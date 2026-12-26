import math

import pytest
import torch

from dronesim.engine.drone import AIR_DENSITY, GRAVITY, Drone, Failure, Start, fly

NO_AIR = {"drag_areas": (0, 0, 0), "spin_drag": (0, 0, 0), "climb_loss": 0, "propeller_drag": 0}
IDEAL = Drone(mass=1.0, max_motor_thrust=GRAVITY, motor_delay=0, propeller_inertia=0, **NO_AIR)
AIRY = Drone(mass=1.0, max_motor_thrust=GRAVITY, motor_delay=0, climb_loss=0, propeller_drag=0)


def constant(*rows):
    values = torch.tensor(rows, dtype=torch.float64)
    return lambda time, state: values


def up(flight):
    return flight.position[:, 0, 2], flight.velocity[:, 0, 2]


def leaning(degrees):
    half = math.radians(degrees) / 2
    return (math.cos(half), 0, math.sin(half), 0)


def test_light_and_heavy_drones_fall_together():
    drones = [Drone(mass=mass, motor_delay=0, **NO_AIR) for mass in (0.5, 2)]
    flight = fly(drones, [Start()] * 2, constant([0] * 4, [0] * 4), 1)
    expected = 10 - GRAVITY * flight.time**2 / 2
    assert torch.allclose(flight.position[:, 0, 2], expected)
    assert torch.allclose(flight.position[:, 1, 2], expected)


def test_a_balanced_drone_keeps_falling_at_the_same_speed():
    height, speed = up(fly([IDEAL], [Start(velocity=(0, 0, -2))], constant([0.25] * 4), 3))
    assert torch.allclose(speed, torch.full_like(speed, -2))
    assert height[-1].item() == pytest.approx(4)


@pytest.mark.parametrize("newtons, mass, speed", [(12, 1, 2.19), (12, 2, -3.81)])
def test_extra_push_becomes_the_expected_speed(newtons, mass, speed):
    drone = Drone(mass=mass, max_motor_thrust=GRAVITY, motor_delay=0, **NO_AIR)
    _, speeds = up(fly([drone], [Start()], constant([newtons / 4 / GRAVITY] * 4), 1))
    assert speeds[-1].item() == pytest.approx(speed)


def test_impact_time_and_speed():
    flight = fly([IDEAL], [Start()], constant([0] * 4), 2)
    assert flight.impact_time.item() == pytest.approx(math.sqrt(2 * 10 / GRAVITY), abs=1e-4)
    assert -flight.impact[0, 5].item() == pytest.approx(math.sqrt(2 * 10 * GRAVITY), abs=1e-3)


def test_motors_stay_between_zero_and_full_power():
    flight = fly([IDEAL] * 2, [Start()] * 2, constant([5] * 4, [-5] * 4), 1)
    assert flight.velocity[-1, 0, 2].item() == pytest.approx(3 * GRAVITY)
    assert flight.velocity[-1, 1, 2].item() == pytest.approx(-GRAVITY)


def test_a_thrown_drone_follows_the_known_curve():
    flight = fly([IDEAL], [Start((0, 0, 20), (4, -3, 5))], constant([0] * 4), 2)
    assert torch.allclose(flight.position[:, 0, 0], 4 * flight.time)
    assert torch.allclose(flight.position[:, 0, 1], -3 * flight.time)
    assert torch.allclose(flight.position[:, 0, 2], 20 + 5 * flight.time - GRAVITY * flight.time**2 / 2)


def test_tilted_thrust_splits_into_side_and_up():
    flight = fly([IDEAL], [Start(attitude=leaning(30))], constant([0.25] * 4), 1)
    assert flight.velocity[-1, 0, 0].item() == pytest.approx(GRAVITY * math.sin(math.radians(30)))
    assert flight.velocity[-1, 0, 2].item() == pytest.approx(GRAVITY * (math.cos(math.radians(30)) - 1))


def test_stronger_left_motors_tilt_the_drone_right_at_the_known_rate():
    flight = fly([IDEAL], [Start((0, 0, 50))], constant([0.25, 0.26, 0.26, 0.25]), 1)
    twist = 2 * 0.01 * IDEAL.max_motor_thrust * IDEAL.motor_places[0][0]
    assert torch.allclose(flight.turning[:, 0, 1], twist / IDEAL.inertia[1] * flight.time)
    assert flight.position[-1, 0, 0] > 0


def test_equal_power_does_not_stop_a_turning_drone():
    flight = fly([IDEAL], [Start((0, 0, 100), turning=(0, 2, 0))], constant([0.25] * 4), 2)
    assert torch.allclose(flight.turning[:, 0, 1], torch.full_like(flight.turning[:, 0, 1], 2))


def test_left_and_right_are_mirror_images():
    starts = [Start((0, 0, 50), (way, 0, 0), leaning(12 * way)) for way in (1, -1)]
    flight = fly([Drone()] * 2, starts, constant([0.45, 0.47, 0.47, 0.45], [0.47, 0.45, 0.45, 0.47]), 1.5)
    assert torch.allclose(flight.position[:, 0, 0], -flight.position[:, 1, 0])
    assert torch.allclose(flight.position[:, 0, 1:], flight.position[:, 1, 1:], atol=1e-9)


def test_air_limits_how_fast_a_drone_can_fall():
    top_speed = math.sqrt(2 * AIRY.mass * GRAVITY / (AIR_DENSITY * AIRY.drag_areas[2]))
    flight = fly([AIRY], [Start((0, 0, 1000))], constant([0] * 4), 20)
    expected = -top_speed * torch.tanh(GRAVITY * flight.time / top_speed)
    assert torch.allclose(up(flight)[1], expected, atol=1e-6)


def test_side_drag_matches_the_known_slowdown():
    flight = fly([AIRY], [Start(velocity=(8, 0, 0))], constant([0.25] * 4), 2)
    rate = AIR_DENSITY * AIRY.drag_areas[0] / (2 * AIRY.mass)
    assert torch.allclose(flight.velocity[:, 0, 0], 8 / (1 + rate * 8 * flight.time))


def test_motors_reach_63_percent_of_the_change_after_one_delay():
    start_motors = lambda time, state: torch.full((1, 4), 1.0 if time > 0 else 0.0, dtype=torch.float64)
    flight = fly([Drone(motor_delay=0.1)], [Start()], start_motors, 0.105)
    speed = flight.motor_speed[-1, 0]
    assert torch.allclose(speed, torch.full_like(speed, 1 - math.exp(-1)), atol=1e-6)


def test_motor_delay_does_not_change_a_steady_hover():
    drone = Drone(mass=1.0, max_motor_thrust=GRAVITY, motor_delay=0.15)
    height, _ = up(fly([drone], [Start()], constant([0.25] * 4), 5))
    assert torch.allclose(height, torch.full_like(height, 10))


def test_losing_one_side_tips_the_drone_toward_that_side():
    flight = fly([Drone()], [Start((0, 0, 50))], constant([0.45] * 4), 1, [Failure((1, 2), 0.5)])
    assert flight.turning[100, 0, 1].abs() < 1e-9
    assert flight.turning[-1, 0, 1] < -1


def test_smaller_steps_shrink_the_error_at_the_expected_rate():
    drone = Drone(motor_delay=0.2, climb_loss=0, propeller_drag=0)

    def finish(dt):
        start = Start((0, 0, 100), (6, 0, 0), turning=(0, 6, 1))
        flight = fly([drone], [start], constant([0.45, 0.47, 0.47, 0.45]), 2, dt=dt)
        return torch.cat([flight.position[-1, 0], flight.velocity[-1, 0], flight.turning[-1, 0]])

    exact = finish(0.0025)
    ratio = (finish(0.04) - exact).norm() / (finish(0.02) - exact).norm()
    assert ratio.item() == pytest.approx(16, rel=0.15)
