import math

import pytest
import torch

from dronesim.lessons.up_and_down import drone as vertical_drone
from dronesim.lessons.two_d.autopilot import autopilot
from dronesim.lessons.two_d.drone import AIR_DENSITY, GRAVITY, Drone, Failure, Start, fly

IDEAL = Drone(motor_delay=0, top_drag_area=0, side_drag_area=0, tilt_drag=0)


def constant(*rows):
    values = torch.tensor(rows, dtype=torch.float64)
    return lambda time, state: values.to(state.device)


def test_a_level_drone_matches_the_up_and_down_drone():
    power = [0.27] * 4
    flat = fly([Drone()], [Start(up_speed=-3)], constant(power), 3)
    vertical = vertical_drone.fly([vertical_drone.Drone()], [10], [-3], constant(power), 3)
    assert torch.allclose(flat.height, vertical.height)
    assert torch.allclose(flat.side, torch.zeros_like(flat.side))
    assert torch.allclose(flat.tilt, torch.zeros_like(flat.tilt))


def test_a_thrown_drone_follows_the_known_curve():
    start = Start(height=20, side_speed=4, up_speed=5)
    flight = fly([IDEAL], [start], constant([0] * 4), 2)
    assert torch.allclose(flight.side[:, 0], 4 * flight.time)
    assert torch.allclose(flight.height[:, 0], 20 + 5 * flight.time - GRAVITY * flight.time**2 / 2)


def test_stronger_left_motors_tilt_the_drone_right_at_the_known_rate():
    flight = fly([IDEAL], [Start(height=50)], constant([0.25, 0.26, 0.26, 0.25]), 1)
    twist = 2 * 0.01 * IDEAL.max_motor_thrust * IDEAL.motor_offset
    expected = twist / IDEAL.tilt_inertia * flight.time**2 / 2
    assert torch.allclose(flight.tilt[:, 0], expected)
    assert flight.side[-1, 0] > 0


def test_equal_power_does_not_stop_a_turning_drone():
    flight = fly([IDEAL], [Start(height=100, tilt_speed=2)], constant([0.25] * 4), 2)
    assert torch.allclose(flight.tilt_speed, torch.full_like(flight.tilt_speed, 2))


def test_tilted_thrust_splits_into_side_and_up():
    tilt = math.radians(30)
    flight = fly([IDEAL], [Start(tilt=tilt)], constant([0.25] * 4), 1)
    assert flight.side_speed[-1, 0].item() == pytest.approx(GRAVITY * math.sin(tilt))
    assert flight.up_speed[-1, 0].item() == pytest.approx(GRAVITY * (math.cos(tilt) - 1))


def test_left_and_right_are_mirror_images():
    flight = fly(
        [Drone()] * 2,
        [Start(side_speed=1, tilt=0.2), Start(side_speed=-1, tilt=-0.2)],
        constant([0.25, 0.27, 0.27, 0.25], [0.27, 0.25, 0.25, 0.27]),
        1.5,
    )
    assert torch.allclose(flight.side[:, 0], -flight.side[:, 1])
    assert torch.allclose(flight.tilt[:, 0], -flight.tilt[:, 1])
    assert torch.allclose(flight.height[:, 0], flight.height[:, 1])


def test_side_drag_matches_the_known_slowdown():
    drone = Drone(motor_delay=0, max_motor_thrust=GRAVITY)
    start = Start(side_speed=8)
    flight = fly([drone], [start], constant([0.25] * 4), 2)
    rate = AIR_DENSITY * drone.side_drag_area / (2 * drone.mass)
    assert torch.allclose(flight.side_speed[:, 0], 8 / (1 + rate * 8 * flight.time))


def test_a_tumbling_drone_never_gains_energy_from_air():
    drone = Drone()
    start = Start(height=200, side_speed=6, up_speed=5, tilt=0.5, tilt_speed=8)
    flight = fly([drone], [start], constant([0] * 4), 4)
    movement = (flight.side_speed**2 + flight.up_speed**2) / 2 * drone.mass
    turning = flight.tilt_speed**2 / 2 * drone.tilt_inertia
    energy = movement + turning + drone.mass * GRAVITY * flight.height
    assert (energy.diff(dim=0) <= 1e-9).all()


def test_losing_opposite_motors_does_not_tilt_a_2d_drone():
    flight = fly([Drone()], [Start(height=50)], constant([0.25] * 4), 1, [Failure((0, 2), 0.5)])
    assert torch.allclose(flight.tilt, torch.zeros_like(flight.tilt))
    assert flight.height[-1, 0] < 50


def test_losing_one_side_tips_the_drone_toward_that_side():
    flight = fly([Drone()], [Start(height=50)], constant([0.25] * 4), 1, [Failure((1, 2), 0.5)])
    assert flight.tilt[100, 0] == 0
    assert flight.tilt[-1, 0] < -1


def test_the_autopilot_levels_out_and_reaches_its_target():
    drone = Drone()
    start = Start(tilt=math.radians(40), side_speed=2)
    flight = fly([drone], [start], autopilot(drone, 4, 8), 12)
    assert flight.side[-1, 0].item() == pytest.approx(4, abs=0.05)
    assert flight.height[-1, 0].item() == pytest.approx(8, abs=0.05)
    assert flight.tilt[-1, 0].item() == pytest.approx(0, abs=0.01)


def test_smaller_steps_shrink_the_error_at_the_expected_rate():
    def final_side(dt):
        start = Start(height=100, side_speed=6, tilt_speed=6)
        return fly([Drone(motor_delay=0.2)], [start], constant([0.3, 0.32, 0.32, 0.3]), 2, dt=dt).side[-1, 0]

    exact = final_side(0.002)
    ratio = (final_side(0.04) - exact) / (final_side(0.02) - exact)
    assert ratio.item() == pytest.approx(16, rel=0.25)


def test_flying_together_matches_flying_alone():
    drones = [Drone(mass=0.8), Drone(mass=1.4)]
    starts = [Start(tilt=0.1), Start(side_speed=2)]
    powers = [[0.3, 0.31, 0.31, 0.3], [0.4] * 4]
    together = fly(drones, starts, constant(*powers), 1)
    for index in range(2):
        alone = fly([drones[index]], [starts[index]], constant(powers[index]), 1)
        assert torch.allclose(together.side[:, index], alone.side[:, 0])
        assert torch.allclose(together.tilt[:, index], alone.tilt[:, 0])


def test_impact_records_speed_and_tilt():
    flight = fly([IDEAL], [Start(side_speed=3, tilt=0.4)], constant([0] * 4), 2)
    assert flight.impact_time.item() == pytest.approx(math.sqrt(20 / GRAVITY), abs=1e-4)
    assert flight.impact[0, 2].item() == pytest.approx(3)
    assert flight.impact[0, 3].item() == pytest.approx(-math.sqrt(20 * GRAVITY), abs=1e-3)
    assert flight.impact[0, 4].item() == pytest.approx(0.4)
