import math
import random
import statistics
import time

import numpy as np
import pytest
import torch

from dronesim.engine.wear import Wear, breaking_points
from dronesim.engine.wind import Wind, WindField, energy_below, gust_sizes, gust_waves, height_share, wind_at
from dronesim.engine.drone import GRAVITY, Drone, Failure, Start, fly
from dronesim.engine.quick_drone import fly_quick, make_motion

HOVER = Drone().mass * GRAVITY / 4 / Drone().max_motor_thrust


def steady(speed, direction=0.0):
    return Wind(speed, direction, gustiness=0, slower_near_ground=False)


def test_flying_in_steady_wind_is_flying_in_still_air_that_moves():
    push = (6.0, -3.5)
    wind = steady(math.hypot(*push), math.degrees(math.atan2(*push)))
    power = lambda time, state: [0.5, 0.52, 0.47, 0.49]
    windy = fly_quick(Drone(), Start((0, 0, 40), (2, 1, 0)), power, 1.5, wind=wind)
    still = fly_quick(Drone(), Start((0, 0, 40), (2 - push[0], 1 - push[1], 0)), power, 1.5)
    for now, a, b in zip(windy.time, windy.states, still.states):
        assert a[0] == pytest.approx(b[0] + push[0] * now, abs=1e-9)
        assert a[1] == pytest.approx(b[1] + push[1] * now, abs=1e-9)
        assert a[2] == pytest.approx(b[2], abs=1e-9)
        assert a[6:] == pytest.approx(b[6:], abs=1e-9)


@pytest.mark.parametrize("direction, expected", [(0, (0, 5)), (90, (5, 0)), (180, (0, -5)), (270, (-5, 0))])
def test_wind_blows_the_way_it_points(direction, expected):
    assert wind_at(steady(5, direction), 1, (0, 0, 10))[:2] == pytest.approx(expected, abs=1e-12)


def test_wind_is_slower_near_the_ground():
    wind = Wind(10, gustiness=0)
    speeds = [wind_at(wind, 0, (0, 0, height))[1] for height in (0, 0.5, 2, 10, 30)]
    assert speeds == sorted(speeds)
    assert speeds[0] == 0
    assert speeds[3] == pytest.approx(10)
    assert speeds[2] / speeds[3] == pytest.approx(math.log(2 / 0.0457) / math.log(10 / 0.0457))


def test_gust_energy_matches_the_dryden_formulas():
    lengths, strengths = gust_sizes()
    assert lengths == pytest.approx((67.4, 67.4, 10), rel=0.01)
    assert strengths[2] == pytest.approx(0.1 * height_share(6.096))
    for axis in range(3):
        steps = 400000
        width = 200 / steps
        total = 0.0
        for index in range(steps):
            x = (index + 0.5) * width
            curve = 2 / (1 + x * x) if axis == 0 else (1 + 3 * x * x) / (1 + x * x) ** 2
            total += curve / math.pi * width
        assert total == pytest.approx(energy_below(axis, 200), rel=1e-6)
        waves = gust_waves(3)[axis]
        assert sum(size**2 / 2 for _, size, _ in waves) == pytest.approx(strengths[axis] ** 2)


def test_gusts_measured_over_many_seeds_have_the_right_strength_and_reach():
    lengths, strengths = gust_sizes()
    gap = 5.0
    here, there = [], []
    for seed in range(3000):
        wind = Wind(1, 0, seed=seed, slower_near_ground=False)
        here.append(wind_at(wind, 0, (0, 0, 10)))
        there.append(wind_at(wind, gap, (0, 0, 10)))
    shapes = (lambda r: (1 - r / 2) * math.exp(-r), lambda r: math.exp(-r), lambda r: (1 - r / 2) * math.exp(-r))
    for column, axis in ((0, 1), (1, 0), (2, 2)):
        a = [value[column] - (column == 1) for value in here]
        b = [value[column] - (column == 1) for value in there]
        assert statistics.pstdev(a) == pytest.approx(strengths[axis], rel=0.05)
        together = statistics.fmean(x * y for x, y in zip(a, b)) / strengths[axis] ** 2
        assert together == pytest.approx(shapes[column](gap / lengths[axis]), abs=0.05)


def test_a_seed_always_makes_the_same_wind():
    first, again, other = (wind_at(Wind(5, seed=seed), 2, (1, 2, 8)) for seed in (4, 4, 5))
    assert first == again != other


def test_flying_with_the_wind_feels_the_same_gust_for_longer():
    wind = Wind(4, seed=2, slower_near_ground=False)
    riding = [wind_at(wind, now, (0, 4 * now, 10)) for now in (0, 1, 2, 3)]
    assert all(value == pytest.approx(riding[0]) for value in riding)


def test_a_sudden_gust_builds_and_fades():
    wind = Wind(sudden_gust=8, sudden_time=1)
    speeds = [wind_at(wind, now, (0, 0, 10))[1] for now in (0.5, 1, 1.5, 2, 2.5, 3, 4)]
    assert speeds == pytest.approx([0, 0, 4, 8, 4, 0, 0], abs=1e-9)


@pytest.mark.parametrize("seed", range(8))
def test_quick_wind_matches_the_batched_physics(seed):
    chance = random.Random(seed)
    winds = [
        Wind(chance.uniform(0, 15), chance.uniform(0, 360), chance.uniform(0, 2), row, 6, chance.uniform(0, 1))
        for row in range(3)
    ] + [Wind()]
    wears = [Wear(hours_per_second=9, breaking=breaking_points(row)) for row in range(4)]
    starts = [Start((1, 2, height), (chance.uniform(-3, 3), 0, 0)) for height in (2, 8, 15, 10)]
    power = [chance.uniform(0.3, 0.6) for _ in range(4)]
    command = torch.tensor([power] * 4, dtype=torch.float64)
    failures = [Failure(), Failure((1,), 0.7), Failure(), Failure()]
    drones = [Drone(motor_delay=(0, 0.03)[seed % 2])] * 4
    batch = fly(drones, starts, lambda time, state: command, 2, failures, wears=wears, winds=winds)
    for row in range(4):
        steer = lambda time, state: power
        quick = fly_quick(drones[row], starts[row], steer, 2, failures[row], wear=wears[row], wind=winds[row])
        states = torch.tensor(quick.states, dtype=torch.float64)
        assert torch.allclose(states[:, :3], batch.position[:, row], atol=1e-7)
        assert torch.allclose(states[:, 10:13], batch.turning[:, row], atol=1e-6)
        assert torch.allclose(torch.tensor(quick.wind, dtype=torch.float64), batch.wind[:, row], atol=1e-7)


def test_no_wind_changes_nothing():
    field = WindField([Wind()] * 2)
    assert torch.equal(field.at(1.0, torch.ones(2, 3, dtype=torch.float64)), torch.zeros(2, 5, dtype=torch.float64))


def test_smaller_steps_agree_in_gusty_wind():
    power = lambda time, state: [HOVER] * 4
    wind = Wind(12, 40, 1.5, 7, 8, 0.3)
    ends = [fly_quick(Drone(), Start((0, 0, 30)), power, 2, dt=dt, wind=wind).states[-1] for dt in (0.005, 0.00125)]
    assert math.dist(ends[0][:3], ends[1][:3]) < 0.02


@pytest.mark.parametrize("settings", [{"speed": -1}, {"speed": float("nan")}, {"gustiness": -1}, {"direction": math.inf}])
def test_impossible_wind_is_refused(settings):
    with pytest.raises(ValueError):
        Wind(**settings)


def test_gusts_rock_the_drone_as_much_as_the_standard_says():
    rises = [wind_at(Wind(8, seed=seed), 0, (0, 0, 10))[3:] for seed in range(4000)]
    lengths, strengths = gust_sizes()
    length, span = lengths[2], 4 * 0.35 / math.pi
    roll = 0.8 / length * (math.pi * length / (4 * 0.35)) ** (1 / 3) * math.pi / (2 * span)
    steps, pitch = 200000, 0.0
    for index in range(steps):
        rate = (index + 0.5) * 6 / steps
        x = rate * length
        curve = length / math.pi * (1 + 3 * x * x) / (1 + x * x) ** 2
        pitch += rate**2 * curve / (1 + (span * rate) ** 2) * 6 / steps
    for axis, energy in ((0, roll), (1, pitch)):
        measured = statistics.pstdev([pair[axis] for pair in rises])
        assert measured == pytest.approx(8 * strengths[2] * math.sqrt(energy), rel=0.08)


def test_a_rocking_gust_tips_the_drone_away_from_rising_air():
    still = [0, 0, 10, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, *[HOVER**0.5] * 4]
    rising_right = make_motion(Drone())(still, [HOVER**0.5] * 4, [1] * 4, (0, 0, 0, 1, 0))
    rising_ahead = make_motion(Drone())(still, [HOVER**0.5] * 4, [1] * 4, (0, 0, 0, 0, 1))
    assert rising_right[11] < 0 and rising_right[10] == pytest.approx(0, abs=1e-12)
    assert rising_ahead[10] > 0 and rising_ahead[11] == pytest.approx(0, abs=1e-12)


def test_gusts_fade_out_at_the_ground():
    wind = Wind(12, gustiness=2, seed=3, sudden_gust=10)
    assert wind_at(wind, 1, (0, 0, 0)) == pytest.approx([0] * 5)
    assert abs(wind_at(wind, 1, (0, 0, 0.5))[2]) < abs(wind_at(wind, 1, (0, 0, 5))[2])


@pytest.mark.parametrize("seed", [-5, None, 1.5, "abc", [1]])
def test_impossible_seeds_are_refused(seed):
    with pytest.raises(ValueError, match="seed"):
        Wind(5, seed=seed)


def test_seeds_from_other_libraries_work():
    assert Wind(5, seed=np.int64(3)) == Wind(5, seed=3)


@pytest.mark.parametrize("settings", [{"speed": "5"}, {"speed": None}, {"speed": 1e6}])
def test_wind_errors_name_the_problem(settings):
    with pytest.raises(ValueError, match="Wind"):
        Wind(**settings)


def test_missing_and_wrong_wind_lists():
    power = lambda time, state: torch.full((2, 4), HOVER, dtype=torch.float64)
    with pytest.raises(ValueError):
        fly([Drone()] * 2, [Start()] * 2, power, 0.1, winds=[])
    still = fly_quick(Drone(), Start(), lambda time, state: [HOVER] * 4, 0.1, wind=None, wear=None)
    assert still.wind[-1] == (0, 0, 0, 0, 0)


def test_new_gust_patterns_are_quick_to_make():
    start = time.perf_counter()
    WindField([Wind(5, seed=seed) for seed in range(100000, 104096)])
    assert time.perf_counter() - start < 0.25
