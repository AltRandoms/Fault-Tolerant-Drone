import random
import statistics

import pytest
import torch

from dronesim.engine.wear import LIFE_HOURS, MOST_LIFT_LOST, NEVER, Wear, breaking_points, remaining_lift, wear_per_hour
from dronesim.engine.drone import GRAVITY, Drone, Failure, Start, fly
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.engine.quick_drone import fly_quick

HOVER = Drone().mass * GRAVITY / 4 / Drone().max_motor_thrust


def hours_to_reach(wear, motor_speed):
    slowing = (1 - MOST_LIFT_LOST * wear) ** -2.5 - 1
    return slowing / (2.5 * MOST_LIFT_LOST * wear_per_hour(motor_speed))


def constant(*power):
    return lambda time, state: list(power)


def test_a_motor_at_its_rated_lift_lasts_its_rated_life():
    assert wear_per_hour(0.5**0.5) * LIFE_HOURS == pytest.approx(1)
    assert wear_per_hour(1.0) / wear_per_hour(0.5**0.5) == pytest.approx(2**3.5)
    assert wear_per_hour(0.0) == 0


def test_wear_adds_up_over_a_flight():
    wear = Wear(hours_per_second=10)
    flight = fly_quick(Drone(), Start(), constant(*[HOVER] * 4), 2, wear=wear)
    assert len(set(flight.wear[-1])) == 1
    assert hours_to_reach(flight.wear[-1][0], HOVER**0.5) == pytest.approx(20, rel=0.005)


def test_a_worn_motor_lifts_less_for_the_same_command():
    wear = Wear(start=(0.0, 0.5, 1.0, 0.0))
    flight = fly_quick(Drone(), Start(), constant(*[0.6] * 4), 0.5, wear=wear)
    assert flight.powers[-1] == pytest.approx([0.6, 0.6 * 0.82, 0.6 * 0.64, 0.6])


def test_a_motor_quits_at_its_breaking_point_and_stays_off():
    wear = Wear(hours_per_second=20, breaking=(9, 0.2, 9, 9))
    flight = fly_quick(Drone(), Start((0, 0, 50)), constant(*[HOVER] * 4), 3, wear=wear)
    quit = next(index for index, ages in enumerate(flight.wear) if ages[1] >= 0.2)
    assert flight.time[quit] == pytest.approx(hours_to_reach(0.2, HOVER**0.5) / 20, abs=0.006)
    assert all(power[1] > 0 for power in flight.powers[:quit])
    assert all(power[1] == 0 for power in flight.powers[quit:])
    assert flight.wear[-1][1] == flight.wear[quit][1]


def test_wear_returns_to_real_time_once_a_motor_fails():
    wear = Wear(hours_per_second=4)
    flight = fly_quick(Drone(), Start((0, 0, 50)), constant(1, 1, 1, 1), 3, Failure((0,), 1), wear=wear)
    before, after = flight.wear[200][1], flight.wear[-1][1]
    assert before > 0.2
    assert 0 < after - before < 0.001


def test_a_failure_from_wear_matches_a_failure_at_the_same_moment():
    wear = Wear(start=(0, 0, 0.5, 0), breaking=(9, 9, 0.5, 9))
    worn = fly_quick(Drone(), Start(), constant(*[HOVER] * 4), 1, wear=wear)
    failed = fly_quick(Drone(), Start(), constant(*[HOVER] * 4), 1, Failure((2,), 0))
    assert worn.states == failed.states


def test_breaking_points_repeat_for_a_seed_and_are_never_already_passed():
    assert breaking_points(4) == breaking_points(4) != breaking_points(5)
    for seed in range(300):
        assert all(point > 0.6 for point in breaking_points(seed, (0.6,) * 4))
        assert all(0 < point <= 1 for point in breaking_points(seed))


def test_the_risk_of_quitting_grows_with_wear():
    points = [point for seed in range(5000) for point in breaking_points(seed)]

    def risk(low, high):
        reached = [point for point in points if point > low]
        return sum(point <= high for point in reached) / len(reached)

    risks = [risk(low / 10, (low + 1) / 10) for low in range(9)]
    assert risks == sorted(risks)
    assert statistics.median(points) == pytest.approx(0.9 * 0.6931**(1 / 3), abs=0.01)


def test_wear_stops_at_its_limit():
    wear = Wear(hours_per_second=500)
    flight = fly_quick(Drone(), Start(), constant(1, 1, 1, 1), 2, wear=wear)
    assert flight.wear[-1] == [1.0] * 4
    assert flight.powers[-1] == pytest.approx([remaining_lift(1)] * 4)


def test_the_ordinary_autopilot_copes_with_one_worn_motor():
    drone = Drone()
    steer = pid_autopilot(drone, (0, 0, 10)).steer
    flight = fly_quick(drone, Start(), steer, 8, wear=Wear(start=(0, 1, 0, 0)))
    assert flight.states[-1][:3] == pytest.approx([0, 0, 10], abs=0.3)


@pytest.mark.parametrize("seed", range(6))
def test_quick_wear_matches_the_batched_physics(seed):
    chance = random.Random(seed)
    drones = [Drone(motor_delay=(0, 0.03, 0.1)[(seed + row) % 3]) for row in range(3)]
    wears = [
        Wear(start, chance.uniform(0, 80), breaking_points(chance.random(), start) if row else NEVER)
        for row in range(3)
        for start in [tuple(chance.uniform(0, 0.9) for _ in range(4))]
    ]
    starts = [Start((0, 0, height)) for height in (3, 10, 20)]
    power = [chance.uniform(0.2, 1.1) for _ in range(4)]
    failures = [Failure(), Failure((1,), 0.7), Failure()]
    command = torch.tensor([power] * 3, dtype=torch.float64)
    batch = fly(drones, starts, lambda time, state: command, 2, failures, wears=wears)
    for row in range(3):
        quick = fly_quick(drones[row], starts[row], constant(*power), 2, failures[row], wear=wears[row])
        assert torch.allclose(torch.tensor(quick.wear, dtype=torch.float64), batch.wear[:, row], atol=1e-9)
        assert torch.allclose(
            torch.tensor(quick.powers, dtype=torch.float64), batch.motor_power[:, row], atol=1e-9
        )
        position = torch.tensor([state[:3] for state in quick.states], dtype=torch.float64)
        assert torch.allclose(position, batch.position[:, row], atol=1e-7)


@pytest.mark.parametrize(
    "settings",
    [
        {"start": (0, 0, 0)},
        {"start": (0, 0, 0, 1.5)},
        {"start": (0, 0, 0, float("nan"))},
        {"hours_per_second": -1},
        {"hours_per_second": float("nan")},
        {"breaking": (float("nan"),) * 4},
    ],
)
def test_impossible_wear_is_refused(settings):
    with pytest.raises(ValueError):
        Wear(**settings)


def test_the_ordinary_autopilot_holds_height_when_every_motor_is_worn():
    steer = pid_autopilot(Drone(), (0, 0, 10)).steer
    flight = fly_quick(Drone(), Start(), steer, 12, wear=Wear(start=(1, 1, 1, 1)))
    assert flight.states[-1][2] == pytest.approx(10, abs=0.2)


def test_an_autopilot_forgets_its_last_flight():
    steer = pid_autopilot(Drone(), (0, 0, 10)).steer
    first = fly_quick(Drone(), Start(), steer, 2)
    fly_quick(Drone(), Start(), steer, 6, wear=Wear(start=(0, 1, 0, 0)))
    assert fly_quick(Drone(), Start(), steer, 2).states == first.states


def test_an_autopilot_refuses_to_fly_two_drones():
    with pytest.raises(ValueError, match="one drone"):
        fly([Drone()] * 2, [Start()] * 2, pid_autopilot(Drone(), (0, 0, 10)), 0.1)


def test_a_controller_cannot_change_the_flight_by_editing_its_state():
    def meddling(time, state):
        state[:] = [99.0] * len(state)
        return [HOVER] * 4

    def batched_meddling(time, state):
        state[:] = 99.0
        return torch.full((1, 4), HOVER, dtype=torch.float64)

    honest = fly_quick(Drone(), Start(), constant(*[HOVER] * 4), 0.2)
    assert fly_quick(Drone(), Start(), meddling, 0.2).states == honest.states
    batch = fly([Drone()], [Start()], batched_meddling, 0.2)
    assert batch.position[-1, 0].tolist() == pytest.approx(honest.states[-1][:3])


def test_breaking_points_refuse_impossible_wear():
    with pytest.raises(ValueError):
        breaking_points(1, (0, 0, 0, -1))
