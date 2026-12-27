import json
import threading

import pytest
import torch

from dronesim.training import recording
from dronesim.training.exams import FailuresExam, HoverExam, TargetsExam
from dronesim.training.failures import Failures
from dronesim.training.hover import Hover
from dronesim.training.network import Policy
from dronesim.training.targets import Targets


@pytest.fixture
def short(monkeypatch):
    for task in (Hover, Targets, Failures):
        monkeypatch.setattr(task, "steps", 60)


def policies(count):
    torch.manual_seed(1)
    return [Policy(Hover.seen, 4, 128) for _ in range(count)]


@pytest.mark.parametrize("phase, exam", [("hover", HoverExam), ("targets", TargetsExam), ("failures", FailuresExam)])
def test_policies_flown_together_fly_just_like_they_do_alone(short, phase, exam):
    crew = policies(3)
    together = list(recording.record(phase, [policy.state_dict() for policy in crew], flights=20))
    for policy, (marks, flights) in zip(crew, together):
        alone = exam("cpu", 20)
        total, frames, ended = alone.run(policy)
        assert flights == alone.packed(frames, ended)
        expected = alone.marks(total, slice(36, None))
        assert marks.keys() == expected.keys()
        numbers = [name for name, value in expected.items() if value is not None]
        assert [marks[name] for name in numbers] == pytest.approx([expected[name] for name in numbers], rel=1e-3, nan_ok=True)


def test_every_waiting_policy_is_recorded_and_put_away(short, tmp_path):
    folder, ended = tmp_path / "clips", threading.Event()
    folder.mkdir()
    ended.set()
    for number, policy in zip((10, 20), policies(2)):
        torch.save(policy.state_dict(), folder / f"{number:04d}.policy")
    recording.keep_recording("hover", folder, tmp_path / "quick-1.jsonl", ended)
    assert sorted(path.name for path in folder.iterdir()) == ["0010.flights", "0020.flights"]
    lines = [json.loads(line) for line in (tmp_path / "quick-1.jsonl").read_text().splitlines()]
    assert [line["round"] for line in lines] == [10, 20] and "held" in lines[0]


def test_a_recorder_stops_when_its_recordings_are_discarded(short):
    with pytest.raises(recording.Discarded):
        crew = recording.Crew([policy.state_dict() for policy in policies(1)], keep_going=lambda: False)
        for _ in range(recording.LOOK_AGAIN):
            crew(torch.zeros(2, Hover.seen))


def test_when_it_falls_behind_it_picks_rounds_spread_over_the_wait():
    assert recording.spread(list(range(5)), 12) == [0, 1, 2, 3, 4]
    assert recording.spread(list(range(23)), 12) == list(range(0, 23, 2))


@pytest.mark.parametrize("rounds, every", [(20, 1), (400, 3), (1500, 10), (5000, 33)])
def test_a_run_gets_about_150_recordings(rounds, every):
    assert recording.record_every(rounds) == every
