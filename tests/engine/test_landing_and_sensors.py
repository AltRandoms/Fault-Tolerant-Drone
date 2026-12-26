import math
import random
import statistics
from dataclasses import replace

import pytest
import torch

from dronesim.engine.damage import HoverPower
from dronesim.engine.landing import describe_landing, landed_well, landing_problems, touchdown
from dronesim.engine.sensors import SIZES, Sensors, SensorField, sense
from dronesim.engine.wear import Wear
from dronesim.engine.wind import Wind
from dronesim.engine.drone import GRAVITY, Drone, Failure, Start, fly
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.engine.quick_drone import axes_of, fly_quick
from dronesim.pilots.recovery import recovery_autopilot
from typical import typical

REALISTIC = {"sensors": Sensors(1, 3), "control_delay": 0.01}


def rows(*states):
    return torch.tensor(states, dtype=torch.float64)


def random_impact(chance):
    parts = [chance.gauss(0, 1) for _ in range(4)]
    length = math.sqrt(sum(part**2 for part in parts))
    speeds = [chance.uniform(-2, 2) for _ in range(3)]
    return [0, 0, 0, *speeds, *(part / length for part in parts), *(chance.uniform(-9, 9) for _ in range(3))]


def test_touchdown_measures_match_a_separate_calculation():
    chance = random.Random(1)
    for impact in (random_impact(chance) for _ in range(50)):
        axes = axes_of(*impact[6:10])
        x, y, z = (sum(axes[row][part] * impact[10 + part] for part in range(3)) for row in range(3))
        tilt = math.degrees(math.acos(max(-1, min(1, axes[2][2]))))
        expected = [-impact[5], math.hypot(*impact[3:5]), tilt, math.hypot(x, y), abs(z) / (2 * math.pi)]
        assert touchdown(rows(impact))[0].tolist() == pytest.approx(expected, abs=1e-9)
        assert landed_well(rows(impact))[0].item() == (describe_landing(*expected) == "Controlled landing")


def test_a_steady_spin_can_land_but_tumbling_cannot():
    level, down = [1, 0, 0, 0], [0, 0, 0, 0, 0, -1]
    spinning, tumbling, still = ([*down, *level, *turning] for turning in ((0, 0, 25), (3, 0, 0), (0, 0, 0)))
    assert landed_well(rows(spinning, tumbling, still)).tolist() == [True, False, True]
    assert landing_problems(1, 0, 0, 3) == ["tumbling"]
    assert landing_problems(3, 2, 40, 3, 9) == list(landing_problems(9, 9, 90, 9, 9))


def test_flights_that_never_land_do_not_count_as_landings():
    assert not landed_well(torch.full((2, 13), float("nan"), dtype=torch.float64)).any()


@pytest.mark.parametrize("mass", [0.6, 0.7, 0.78])
@pytest.mark.parametrize("lost", [(1,), (2,), (0, 2)])
def test_hover_power_agrees_with_damaged_flights(mass, lost):
    drone, failure = replace(typical(), mass=mass), Failure(lost, 1)
    flight = fly_quick(drone, Start((0, 0, 30)), recovery_autopilot(drone, (0, 0, 30), failure).steer, 22, failure)
    average = [statistics.fmean(power[motor] for power in flight.powers[-400:]) for motor in range(4)]
    pair = (1, 3) if 0 in lost or 2 in lost else (0, 2)
    used = statistics.fmean(average[motor] for motor in pair)
    strength = rows([0 if motor in lost else 1 for motor in range(4)])
    needed = HoverPower([drone]).needed(strength).item()
    if len(lost) == 2:
        assert needed == pytest.approx(used, rel=0.02)
    else:
        assert 0.8 * used < needed < used


def test_which_damage_is_too_much():
    judge = HoverPower([typical()] * 6)
    strength = rows([1, 1, 1, 1], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 1], [1, 0, 0, 1], [0, 0, 0, 0])
    assert judge.too_damaged(strength).tolist() == [False, False, False, True, True, True]
    assert judge.needed(strength)[0].item() == pytest.approx(0.28 * 0.78 / 0.433 , rel=0.03)
    worn = judge.needed(strength * 0.8)
    assert worn[1] > judge.needed(strength)[1] and math.isinf(worn[4])


@pytest.mark.parametrize(
    "strength, best",
    [
        ((1, 0, 1, 1), 0.685),
        ((1, 0, 0.64, 1), 0.843),
        ((0.64, 0, 0.64, 0.8), 1.070),
        ((1, 1, 0, 1), 0.651),
        ((0.8, 0.8, 0, 0.64), 0.897),
        ((0, 1, 0, 1), 0.946),
        ((0, 1, 0, 0.64), 1.155),
    ],
)
def test_hover_power_matches_the_best_possible_steady_spin(strength, best):
    assert HoverPower([typical()]).needed(rows(strength)).item() == pytest.approx(best, rel=0.02)


def test_unknown_strength_counts_as_too_damaged():
    assert HoverPower([typical()]).too_damaged(rows([math.nan] * 4)).item()


def test_sensor_errors_have_the_right_size_and_no_pattern():
    state = [1, 2, 10, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0.5, 0.6, 0.7, 0.8]
    readings = [sense(Sensors(1, seed), index, state) for seed in range(40) for index in range(150)]
    errors = [
        [*(row[i] - state[i] for i in range(6)), *(2 * row[i] for i in (7, 8, 9)), *row[10:13]] for row in readings
    ]
    columns = list(zip(*errors))
    for column, size in zip(columns, SIZES):
        assert statistics.fmean(column) == pytest.approx(0, abs=0.05 * size)
        assert statistics.pstdev(column) == pytest.approx(size, rel=0.04)
        assert abs(statistics.correlation(column[:-1], column[1:])) < 0.05
    for first in range(12):
        for second in range(first):
            assert abs(statistics.correlation(columns[first], columns[second])) < 0.06
    assert all(row[13:] == state[13:] for row in readings)


def test_quick_and_batched_sensors_read_the_same():
    chance = random.Random(4)
    states = [[*random_impact(chance), 0.1, 0.2, 0.3, 0.4] for _ in range(20)]
    sensors = [Sensors(chance.choice((0, 1, 3)), chance.randrange(2**32)) for _ in states]
    batch = SensorField(sensors).read(77, rows(*states))
    for row, (sensor, state) in enumerate(zip(sensors, states)):
        assert sense(sensor, 77, state) == pytest.approx(batch[row].tolist(), abs=1e-12)


@pytest.mark.parametrize("settings", [{"error": -1}, {"error": math.nan}, {"error": "1"}, {"seed": -1}, {"seed": 1.5}, {"seed": 2**32}, {"error": 10**400}])
def test_impossible_sensors_are_refused(settings):
    with pytest.raises(ValueError, match="[Ss]ensor"):
        Sensors(**settings)


@pytest.mark.parametrize("motor_delay", [0, 0.03])
def test_commands_arrive_exactly_two_steps_late(motor_delay):
    drone = Drone(motor_delay=motor_delay)
    change = lambda from_time: lambda time, state: [0.8 if time >= from_time - 1e-9 else 0.4] * 4
    late = fly_quick(drone, Start(), change(0.1), 0.5, control_delay=0.01)
    shifted = fly_quick(drone, Start(), change(0.11), 0.5)
    assert late.states == shifted.states


@pytest.mark.parametrize("delay", [-0.01, 0.007, math.inf, math.nan, None, "1"])
def test_impossible_control_delays_are_refused(delay):
    with pytest.raises(ValueError, match="control_delay"):
        fly_quick(Drone(), Start(), lambda time, state: [0.5] * 4, 0.1, control_delay=delay)


@pytest.mark.parametrize("lost", [(), (1,), (0, 2)])
def test_quick_and_batched_flights_match_with_delay_and_sensor_error(lost):
    drone, failure = typical(), Failure(lost, 0.3)
    wind, wear = Wind(6, 40, seed=2), Wear((0.1, 0.2, 0, 0.3))
    pilots = [recovery_autopilot(drone, (1, 1, 9), failure) for _ in range(2)]
    quick = fly_quick(drone, Start(), pilots[0].steer, 1.5, failure, wear=wear, wind=wind, **REALISTIC)
    batch = fly([drone], [Start()], pilots[1], 1.5, [failure], wears=[wear], winds=[wind], sensors=[REALISTIC["sensors"]], control_delay=0.01)
    states = rows(*quick.states)
    assert torch.allclose(states[:, :3], batch.position[:, 0], atol=1e-6)
    assert torch.allclose(states[:, 10:13], batch.turning[:, 0], atol=1e-5)


def test_one_drones_sensors_do_not_change_another():
    power = lambda time, state: 0.45 - 0.05 * state[:, 5:6].expand(-1, 4)
    together = fly([Drone()] * 2, [Start()] * 2, power, 0.5, sensors=[Sensors(1, 5), Sensors()])
    alone = fly([Drone()], [Start()], power, 0.5)
    assert torch.equal(together.position[:, 1:], alone.position)
    assert not torch.equal(together.position[:, :1], alone.position)


@pytest.mark.parametrize("lost, wind", [((), 0), ((), 5), ((1,), 0), ((2,), 0), ((0, 2), 0)])
def test_the_autopilots_can_land_gently(lost, wind):
    drone, failure = typical(), Failure(lost, 1)
    steer = recovery_autopilot(drone, (0, 0, 10), failure, land=True, control_delay=0.01).steer
    flight = fly_quick(drone, Start(), steer, 20, failure, wind=Wind(wind, 90, seed=1), **REALISTIC)
    assert flight.impact is not None
    assert landing_problems(*touchdown(rows(flight.impact))[0].tolist()) == []


@pytest.mark.parametrize("side, height", [(5, 1), (10, 2), (15, 3)])
def test_landing_waits_until_the_drone_stops_sliding(side, height):
    drone, target = typical(), (side, 0, 10)
    flight = fly_quick(drone, Start((0, 0, height)), pid_autopilot(drone, target, land=True).steer, 20, **REALISTIC)
    assert landing_problems(*touchdown(rows(flight.impact))[0].tolist()) == []
    assert math.dist(flight.impact[:2], target[:2]) < 0.6


def test_landing_from_the_top_of_the_arena_takes_less_than_20_seconds():
    drone, failure = typical(), Failure((2,), 1)
    steer = recovery_autopilot(drone, (0, 0, 30), failure, land=True, control_delay=0.01).steer
    flight = fly_quick(drone, Start((0, 0, 30)), steer, 25, failure, **REALISTIC)
    assert landing_problems(*touchdown(rows(flight.impact))[0].tolist()) == []
    assert flight.impact_time - failure.time < 20


@pytest.mark.parametrize("height", [8, 10])
def test_a_late_noticed_front_failure_recovers_before_descending(height):
    drone, failure = typical(), Failure((1,), 1)
    steer = recovery_autopilot(drone, (0, 0, height), failure, 0.05, land=True, control_delay=0.01).steer
    flight = fly_quick(drone, Start((0, 0, height)), steer, 20, failure, **REALISTIC)
    assert landing_problems(*touchdown(rows(flight.impact))[0].tolist()) == []


def test_forecasting_keeps_a_noisy_two_motor_drone_in_the_air():
    drone, failure = typical(), Failure((0, 2), 1)
    steer = recovery_autopilot(drone, (0, 0, 30), failure, control_delay=0.01).steer
    flight = fly_quick(drone, Start((0, 0, 30)), steer, 12, failure, sensors=Sensors(3, 1), control_delay=0.01)
    assert min(state[2] for state in flight.states) > 20


def test_a_reused_command_list_is_still_delayed():
    buffer = [0.0] * 4

    def steer(time, state):
        buffer[:] = [0.4 + time] * 4
        return buffer

    late = fly_quick(Drone(), Start(), steer, 0.3, control_delay=0.05)
    fresh = fly_quick(Drone(), Start(), lambda time, state: [0.4 + time] * 4, 0.3, control_delay=0.05)
    assert late.states == fresh.states


def test_perfect_sensors_read_the_same_beside_noisy_ones():
    state = rows([0, 0, 10, 0, 0, 0, 1.1, 0.2, 0, 0, 0, 0, 0, 0, 0, 0, 0])
    beside = SensorField([Sensors(), Sensors(1)]).read(5, state.expand(2, -1))
    assert torch.equal(beside[:1], state)


def test_missing_sensors_mean_perfect_sensors():
    power = lambda time, state: [0.5] * 4
    assert fly_quick(Drone(), Start(), power, 0.1, sensors=None).states == fly_quick(Drone(), Start(), power, 0.1).states


def test_healthy_hover_stays_steady_with_realistic_control():
    drone = typical()
    flight = fly_quick(drone, Start(), pid_autopilot(drone, (0, 0, 10)).steer, 10, **REALISTIC)
    assert max(math.dist(state[:3], (0, 0, 10)) for state in flight.states) < 0.1


def test_hover_judge_uses_the_same_gravity():
    from dronesim.engine import damage

    assert damage.GRAVITY == GRAVITY
