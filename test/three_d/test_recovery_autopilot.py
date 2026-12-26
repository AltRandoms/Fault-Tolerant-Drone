from types import SimpleNamespace

import pytest
import torch

from dronesim.typical_drone import FRONT_SHARE, max_motor_speed, motor_places, motor_thrust
from dronesim.wind import Wind
from full_drone import Drone, Failure, Start
from pid_autopilot import pid_autopilot
from quick_full_drone import fly_quick
from recovery_autopilot import recovery_autopilot


def typical(lift=433, front=FRONT_SHARE):
    return Drone(
        motor_places=motor_places(0.35, front),
        max_motor_thrust=motor_thrust(lift),
        max_motor_speed=max_motor_speed(lift),
    )


def fly(drone, control, duration, failure):
    flight = fly_quick(drone, Start(), control.steer, duration, failure)
    states = torch.tensor(flight.states, dtype=torch.float64)
    return SimpleNamespace(
        position=states[:, 0:3],
        turning=states[:, 10:13],
        motor_power=torch.tensor(flight.powers),
        landed=flight.impact is not None,
    )


def recover(drone, motors, late=0.0, target=(0, 0, 10), duration=9):
    failure = Failure(motors, 1)
    return fly(drone, recovery_autopilot(drone, target, failure, late), duration, failure)


@pytest.mark.parametrize("motor", [0, 1, 2, 3])
def test_survives_losing_any_one_motor(motor):
    flight = recover(typical(), (motor,))
    assert not flight.landed
    assert flight.position[:, 2].min() > 5
    assert flight.position[:, :2].norm(dim=1).max() < 5
    assert flight.position[-1].tolist() == pytest.approx([0, 0, 10], abs=0.5)
    assert flight.turning[-1, 2].abs() > 15


@pytest.mark.parametrize("motors", [(0, 2), (1, 3)])
def test_survives_losing_two_opposite_motors_with_spare_lift(motors):
    flight = recover(typical(lift=500), motors)
    assert flight.position[:, 2].min() > 5
    assert flight.position[-1].tolist() == pytest.approx([0, 0, 10], abs=0.5)
    assert flight.motor_power[300:, list(motors)].max() == 0


def test_can_still_travel_while_spinning():
    flight = recover(typical(lift=500), (1,), target=(3, -2, 11), duration=12)
    assert flight.position[-1].tolist() == pytest.approx([3, -2, 11], abs=0.3)


def test_flies_like_the_ordinary_autopilot_until_the_failure_is_noticed():
    drone, failure = typical(), Failure((2,), 1)
    controls = (recovery_autopilot(drone, (2, 0, 10), failure, 0.2), pid_autopilot(drone, (2, 0, 10)))
    recovering, ordinary = (fly(drone, control, 1.5, failure) for control in controls)
    assert torch.equal(recovering.position[:240], ordinary.position[:240])
    assert not torch.allclose(recovering.motor_power[245], ordinary.motor_power[245])


def test_noticing_too_late_is_a_crash():
    assert recover(typical(), (1,), late=0.3).landed


def test_holds_its_place_in_wind_after_losing_a_front_motor():
    failure, drone = Failure((1,), 1), typical()
    steer = recovery_autopilot(drone, (0, 0, 10), failure).steer
    flight = fly_quick(drone, Start(), steer, 35, failure, wind=Wind(12, 0, 0))
    assert flight.impact is None
    assert max(abs(value) for value in flight.states[-1][:2]) < 0.6


def test_settles_quickly_in_calm_air():
    failure, drone = Failure((2,), 1), typical()
    steer = recovery_autopilot(drone, (0, 0, 10), failure, 0.05).steer
    states = fly_quick(drone, Start(), steer, 14, failure).states
    assert max(max(map(abs, state[:2])) for state in states[1900:]) < 0.1
