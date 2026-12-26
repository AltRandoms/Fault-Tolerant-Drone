import math

import numpy as np
import pytest
import torch

from dronesim.app import sandbox
from dronesim.app.settings import PRESETS
from dronesim.spotter.flights import TICKS, in_pairs, random_world, record
from dronesim.spotter.network import Spotter, first_alarms, signals
from dronesim.spotter.train import SETS
from dronesim.spotter.watch import watch


def fly(name, **changes):
    result = sandbox.run({**PRESETS[name], **changes})
    return result["failedAt"], result["spotter"]


@pytest.mark.parametrize("name", [name for name, changes in PRESETS.items() if changes.get("mode") != "Fixed power"])
def test_it_names_the_right_motors_in_every_autopilot_scenario(name):
    broke, spotter = fly(name)
    for truth, alarm in zip(broke, spotter["alarms"]):
        assert (truth is None) == (alarm is None)
        assert truth is None or truth <= alarm < truth + 0.3


@pytest.mark.parametrize("motor", ["front_right", "front_left", "back_left", "back_right"])
def test_it_spots_each_motor_quickly(motor):
    broke, spotter = fly("Hover", **{f"{motor}_state": "Breaks", f"{motor}_time": 3})
    called = [index for index, alarm in enumerate(spotter["alarms"]) if alarm is not None]
    assert called == [index for index, time in enumerate(broke) if time is not None]
    assert spotter["alarms"][called[0]] < 3.1


@pytest.mark.parametrize("seed", range(1, 7))
def test_strong_wind_and_weak_motors_are_not_mistaken_for_a_break(seed):
    _, spotter = fly("Windy day", wind=12, wind_seed=seed, front_left_wear=90, quits="Off")
    assert spotter["alarms"] == [None] * 4


def test_it_only_uses_the_past():
    seen, length, _ = record(11)
    chances = Spotter.load().chances(signals(torch.from_numpy(seen))[None])
    changed = seen.copy()
    changed[100:] = 1
    assert torch.equal(chances[0, :100], Spotter.load().chances(signals(torch.from_numpy(changed))[None])[0, :100])


def test_it_cannot_tell_which_way_the_drone_faces():
    seen, _, _ = record(11)
    rows = torch.from_numpy(seen[:50]).double()
    half = 0.6
    turned = rows.clone()
    x, y = rows[:, 0], rows[:, 1]
    turned[:, 0] = math.cos(2 * half) * x - math.sin(2 * half) * y
    turned[:, 1] = math.sin(2 * half) * x + math.cos(2 * half) * y
    w, a, b, c = rows[:, 3:7].unbind(1)
    cos, sin = math.cos(half), math.sin(half)
    turned[:, 3:7] = torch.stack([cos * w - sin * c, cos * a - sin * b, cos * b + sin * a, cos * c + sin * w], dim=1)
    assert torch.allclose(signals(rows), signals(turned), atol=1e-6)


def test_the_alarm_needs_several_sure_moments_in_a_row():
    chances = torch.tensor([0.1, 0.99, 0.1, 0.99, 0.99, 0.99, 0.1])[None, :, None].expand(1, 7, 4)
    assert first_alarms(chances, 0.9, 1)[0].tolist() == [1] * 4
    assert first_alarms(chances, 0.9, 3)[0].tolist() == [5] * 4
    assert first_alarms(chances, 0.9, 4)[0].tolist() == [-1] * 4


def test_readings_are_averaged_with_the_one_before():
    ticks = in_pairs([[0.0], [2.0], [4.0], [6.0], [10.0]])
    assert ticks[:, 0].tolist() == [0, 3, 8]


def test_the_same_seed_gives_the_same_flight():
    assert random_world(5) == random_world(5) != random_world(6)
    assert np.array_equal(record(5)[0], record(5)[0])
    assert record(5)[0].shape == (TICKS, 14)


def test_practice_and_exam_flights_never_overlap():
    ranges = sorted((first, first + count) for first, count in SETS.values())
    assert all(end <= start for (_, end), (start, _) in zip(ranges, ranges[1:]))


def test_the_app_says_when_the_setup_is_new_to_it():
    assert fly("Hover")[1]["practiced"]
    assert not fly("Hover", mass=1)[1]["practiced"]
    assert not fly("Spinning top")[1]["practiced"]


def test_a_very_short_flight_still_works():
    chances, alarms = watch([[0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0.45, 0.45, 0.45, 0.45]] * 2)
    assert len(chances) == 1 and alarms == [None] * 4
