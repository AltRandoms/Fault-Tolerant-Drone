import math

import pytest
import torch

from dronesim.engine import euler, rk4
from dronesim.lessons.up_and_down.drone import AIR_DENSITY, GRAVITY, Drone, fly


def simple(mass=1.0):
    return Drone(mass=mass, drag_area=0, motor_delay=0)


def constant(power):
    values = torch.tensor(power, dtype=torch.float64)
    return lambda time, state: values.to(state.device)


def swing(time, state):
    thrust = GRAVITY + 4 * (5 - state[:, 0])
    return (thrust / 4 / 9.81)[:, None].expand(-1, 4)


def swing_error(step, dt):
    flight = fly([simple()], [6.0], [0.0], swing, duration=2.0, dt=dt, step=step, hold=False)
    return abs(flight.height[-1, 0].item() - (5 + math.cos(4.0)))


def test_light_and_heavy_drones_fall_together():
    flight = fly([simple(1), simple(2)], [10, 10], [0, 0], constant([[0] * 4] * 2), duration=1)
    expected = 10 - GRAVITY * flight.time**2 / 2
    assert torch.allclose(flight.height[:, 0], expected)
    assert torch.allclose(flight.height[:, 1], expected)


def test_balanced_drone_keeps_falling_at_the_same_speed():
    flight = fly([simple()], [10], [-2], constant([[0.25] * 4]), duration=3)
    assert torch.allclose(flight.speed, torch.full_like(flight.speed, -2))
    assert flight.height[-1, 0].item() == pytest.approx(4)


@pytest.mark.parametrize("power", [[0.25] * 4, [0.5, 0, 0.5, 0]])
def test_four_or_two_motors_can_hover(power):
    flight = fly([simple()], [10], [0], constant([power]), duration=5)
    assert torch.allclose(flight.height, torch.full_like(flight.height, 10))


def test_twelve_newtons_lifts_a_one_kilogram_drone():
    flight = fly([simple()], [10], [0], constant([[12 / 4 / 9.81] * 4]), duration=1)
    assert flight.speed[-1, 0].item() == pytest.approx(2.19)


def test_the_same_thrust_cannot_lift_a_two_kilogram_drone():
    flight = fly([simple(2)], [10], [0], constant([[12 / 4 / 9.81] * 4]), duration=1)
    assert flight.speed[-1, 0].item() == pytest.approx(-3.81)


def test_impact_time_and_speed():
    flight = fly([simple()], [10], [0], constant([[0] * 4]), duration=2)
    assert flight.impact_time.item() == pytest.approx(math.sqrt(2 * 10 / GRAVITY), abs=1e-4)
    assert flight.impact_speed.item() == pytest.approx(math.sqrt(2 * 10 * GRAVITY), abs=1e-3)
    assert flight.height[-1, 0].item() == 0


def test_motors_stay_between_zero_and_full_power():
    flight = fly([simple(), simple()], [10, 10], [0, 0], constant([[5] * 4, [-5] * 4]), duration=1)
    assert flight.speed[-1, 0].item() == pytest.approx(3 * GRAVITY)
    assert flight.speed[-1, 1].item() == pytest.approx(-GRAVITY)


def test_falling_does_not_create_energy():
    flight = fly([simple()], [10], [0], constant([[0] * 4]), duration=1)
    energy = GRAVITY * flight.height + flight.speed**2 / 2
    assert torch.allclose(energy, energy[:1].expand_as(energy))


def test_rk4_keeps_the_swing_steady_while_euler_grows_it():
    sizes = {}
    for step in (euler, rk4):
        flight = fly([simple()], [6], [0], swing, duration=20, dt=0.02, step=step, hold=False)
        sizes[step] = (flight.height[-200:] - 5).abs().max().item()
    assert sizes[rk4] == pytest.approx(1, abs=0.001)
    assert sizes[euler] > 2


def test_smaller_steps_shrink_the_error_at_the_expected_rate():
    assert swing_error(euler, 0.01) / swing_error(euler, 0.005) == pytest.approx(2, rel=0.1)
    assert swing_error(rk4, 0.1) / swing_error(rk4, 0.05) == pytest.approx(16, rel=0.15)


def test_flying_together_matches_flying_alone():
    drones = [simple(0.8), simple(1.0), simple(1.7)]
    powers = [[0.3] * 4, [0.1] * 4, [0.4] * 4]
    together = fly(drones, [5, 6, 7], [1, 0, -1], constant(powers), duration=1)
    for index, start in enumerate([(5, 1), (6, 0), (7, -1)]):
        alone = fly([drones[index]], [start[0]], [start[1]], constant([powers[index]]), duration=1)
        assert torch.allclose(together.height[:, index], alone.height[:, 0])


@pytest.mark.skipif(not torch.cuda.is_available(), reason="needs a GPU")
def test_gpu_matches_cpu():
    results = [
        fly([simple()], [10], [0], constant([[0.3] * 4]), duration=0.5, device=device).height.cpu()
        for device in ("cpu", "cuda")
    ]
    assert torch.allclose(*results)


def test_air_limits_how_fast_a_drone_can_fall():
    drone = Drone(motor_delay=0)
    top_speed = math.sqrt(2 * drone.mass * GRAVITY / (AIR_DENSITY * drone.drag_area))
    flight = fly([drone], [1000], [0], constant([[0] * 4]), duration=20)
    expected = -top_speed * torch.tanh(GRAVITY * flight.time / top_speed)
    assert torch.allclose(flight.speed[:, 0], expected, atol=1e-6)
    assert -flight.speed[-1, 0].item() == pytest.approx(top_speed, rel=0.001)


def test_air_slows_the_impact_by_the_expected_amount():
    drone = Drone()
    top_speed = math.sqrt(2 * drone.mass * GRAVITY / (AIR_DENSITY * drone.drag_area))
    flight = fly([drone], [10], [0], constant([[0] * 4]), duration=2)
    expected = top_speed * math.sqrt(1 - math.exp(-2 * GRAVITY * 10 / top_speed**2))
    assert flight.impact_speed.item() == pytest.approx(expected, abs=1e-3)


def test_heavy_drones_fall_faster_through_air():
    flight = fly([Drone(mass=1), Drone(mass=2)], [10, 10], [0, 0], constant([[0] * 4] * 2), duration=2)
    assert flight.impact_time[1] < flight.impact_time[0]


@pytest.mark.parametrize("speed", [5, -5])
def test_air_always_slows_a_balanced_drone(speed):
    flight = fly([Drone()], [50], [speed], constant([[0.25] * 4]), duration=3)
    assert (flight.speed.abs().diff(dim=0) < 0).all()
    assert (flight.speed * speed > 0).all()


def test_air_only_removes_energy():
    flight = fly([Drone()], [100], [10], constant([[0] * 4]), duration=3)
    energy = GRAVITY * flight.height + flight.speed**2 / 2
    assert (energy.diff(dim=0) <= 1e-9).all()


def test_motors_reach_63_percent_of_the_change_after_one_delay():
    def start_motors(time, state):
        return torch.full_like(state[:, 2:], 1.0 if time > 0 else 0.0)

    drone = Drone(motor_delay=0.1)
    flight = fly([drone], [10], [0], start_motors, duration=0.105)
    motor_speed = flight.motor_power[-1, 0].sqrt()
    assert torch.allclose(motor_speed, torch.full_like(motor_speed, 1 - math.exp(-1)), atol=1e-6)


def test_motor_delay_does_not_change_a_steady_hover():
    flight = fly([Drone(motor_delay=0.15)], [10], [0], constant([[0.25] * 4]), duration=5)
    assert torch.allclose(flight.height, torch.full_like(flight.height, 10))


def test_slower_motors_fall_further_before_stopping():
    def brake(time, state):
        power = 0.0 if time < 0.8 - 1e-9 else 0.25 - 0.25 * state[:, 1:2]
        return power * torch.ones_like(state[:, 2:])

    drones = [Drone(motor_delay=delay) for delay in (0, 0.03, 0.15)]
    lowest = fly(drones, [20] * 3, [0] * 3, brake, duration=4).height.min(dim=0).values
    assert lowest[0] > lowest[1] > lowest[2]


def test_a_delay_shorter_than_one_step_is_rejected():
    with pytest.raises(ValueError, match="motor_delay"):
        fly([Drone(motor_delay=0.001)], [10], [0], constant([[0.25] * 4]), duration=1)
