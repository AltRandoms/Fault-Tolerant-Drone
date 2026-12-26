import json
import math
import random
import threading
import time

import pytest
import torch

from dronesim.app import sandbox, server
from dronesim.app.settings import PRESETS, SETTINGS
from dronesim.engine import drone as full_drone, quick_drone as quick_full_drone
from dronesim.engine.quick_drone import for_batch
from dronesim.pilots.ordinary import pid_autopilot


def random_power(chance):
    plan = [[chance.uniform(-0.2, 1.2) for _ in range(4)] for _ in range(12)]
    return for_batch(lambda time, state: plan[min(11, int(time / 0.25 + 1e-9))])


def assert_same(quick, slow, states, close=1e-9):
    assert torch.allclose(torch.tensor(quick.states, dtype=torch.float64), states, rtol=1e-9, atol=close)
    powers = torch.tensor(quick.powers, dtype=torch.float64)
    assert torch.allclose(powers, slow.motor_power[:, 0], atol=close)
    assert torch.allclose(torch.tensor(quick.time, dtype=torch.float64), slow.time)
    if quick.impact is None:
        assert slow.impact_time.isnan().all()
    else:
        assert quick.impact_time == pytest.approx(slow.impact_time.item(), abs=close)


@pytest.mark.parametrize("seed", range(12))
def test_quick_3d_flights_match_the_batched_physics(seed):
    chance = random.Random(seed)
    around = lambda size: chance.uniform(-size, size)
    drone = full_drone.Drone(
        mass=chance.uniform(0.5, 1.5),
        motor_places=((0.12, 0.10), (-0.12, 0.11), (-0.13, -0.14), (0.12, -0.13)),
        motor_delay=(0, 0.03, 0.1)[seed % 3],
        max_motor_thrust=chance.uniform(3, 8),
        inertia=(0.006, 0.008, 0.013),
        drag_areas=(0.01, 0.02, 0.03),
        spin_drag=(1e-4, 2e-4, 3e-4),
    )
    turn = [around(1) for _ in range(4)]
    length = math.sqrt(sum(part * part for part in turn))
    start = full_drone.Start(
        position=(around(3), around(3), chance.uniform(3, 20)),
        velocity=(around(4), around(4), around(4)),
        attitude=tuple(part / length for part in turn),
        turning=(around(8), around(8), around(15)),
    )
    motors = [(), (1,), (0, 2), (2, 3)][seed % 4]
    failure = full_drone.Failure(motors, tuple(chance.uniform(0, 1) for _ in motors))
    control = random_power(chance) if seed % 2 else pid_autopilot(drone, (1, 2, 8))
    again = control if seed % 2 else pid_autopilot(drone, (1, 2, 8))
    quick = quick_full_drone.fly_quick(drone, start, control.steer, 2, failure)
    slow = full_drone.fly([drone], [start], again, 2, [failure])
    states = torch.cat(
        [slow.position, slow.velocity, slow.attitude, slow.turning, slow.motor_speed], dim=2
    )[:, 0]
    assert_same(quick, slow, states, 1e-9 if seed % 2 else 1e-6)
    if quick.impact:
        assert torch.allclose(torch.tensor(quick.impact, dtype=torch.float64), slow.impact[0], atol=1e-6)


def test_random_settings_always_give_a_usable_flight():
    chance = random.Random(7)
    for _ in range(60):
        settings = {}
        for item in SETTINGS:
            if hasattr(item, "limits"):
                kinds = getattr(item, "options", None)
                settings[item.key] = [[*([chance.choice(kinds)] if kinds else []), *(chance.uniform(*limit) for limit in item.limits)] for _ in range(chance.randrange(5))]
                continue
            options = getattr(item, "options", None) or (item.low, item.high, item.default, item.low + item.step * chance.randrange(round((item.high - item.low) / item.step)))
            settings[item.key] = chance.choice(options)
        json.dumps(sandbox.run(settings), allow_nan=False)


def test_every_example_is_quick_enough_to_drag_a_slider():
    for changes in PRESETS.values():
        started = time.perf_counter()
        sandbox.run(changes)
        assert time.perf_counter() - started < 1.5


def test_repeated_flights_are_remembered_and_never_overlap(monkeypatch):
    active, most, runs = 0, 0, []

    def slow(values):
        nonlocal active, most
        active += 1
        most = max(most, active)
        time.sleep(0.02)
        runs.append(values)
        active -= 1
        return values

    monkeypatch.setattr(sandbox, "run", slow)
    desk = server.FlightDesk(size=3)
    threads = [
        threading.Thread(target=desk.run, args=({"value": index % 3},))
        for index in range(9)
    ]
    [thread.start() for thread in threads]
    [thread.join() for thread in threads]
    assert most == 1 and len(runs) == 3
    desk.run({"value": 9})
    assert len(desk.finished) == 3


@pytest.mark.parametrize("motors, time", [((4,), 0), ((0, 0), 1), ((0, 1), (1.0,))])
def test_impossible_failures_are_refused(motors, time):
    with pytest.raises(ValueError):
        full_drone.Failure(motors, time)
