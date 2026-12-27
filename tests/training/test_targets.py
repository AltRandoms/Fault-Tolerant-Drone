import json
import threading
from dataclasses import replace

import numpy as np
import pytest
import torch

from dronesim.training import run as running
from dronesim.training.exams import EVERY, SHOWN, Marks, TargetsExam
from dronesim.training.hover import Hover
from dronesim.training.network import Policy
from dronesim.training.phases import PHASES
from dronesim.training.targets import AREAS, Targets


def straight(task):
    return torch.zeros(task.count, task.actions)


def calm(task):
    task.state[:, 3:6] = task.state[:, 10:13] = 0
    task.state[:, 6:10] = torch.tensor([1.0, 0, 0, 0])


def test_reaching_an_area_gives_the_next_one_until_the_last():
    task = Targets(2, "cpu", 0, staying=0)
    for left in (3, 2, 1, 0, 0):
        assert task.left.tolist() == [left, left]
        calm(task)
        goal = task.goal.clone()
        task.state[0, :3] = goal[0]
        task.state[1, :3] = goal[1] + torch.tensor([0.5, 0.5, -0.5])
        task.move(straight(task))
        assert torch.equal(task.goal, goal) == (left == 0)
    assert task.inside().all()


@pytest.mark.parametrize("away", [(1.1, 0, 0), (0.8, 0.8, 0), (0, 0, 1.1), (0, 0, -1.1)])
def test_passing_nearby_is_not_reaching(away):
    task = Targets(1, "cpu", 0, staying=0)
    calm(task)
    task.state[0, :3] = task.goal[0] + torch.tensor(away)
    task.move(straight(task))
    assert task.left.item() == AREAS - 1


def test_waiting_outside_an_area_earns_nothing_and_flying_away_costs():
    task = Targets(3, "cpu", 0, staying=0)
    far = torch.full((3,), 10.0)
    worth = task.placed(far, far - torch.tensor([0.05, 0.0, -0.05]))
    assert worth[0] > 0 and worth[1] == 0 and torch.isclose(worth[2], -worth[0])


def test_some_drones_keep_practicing_hover():
    task = Targets(8, "cpu", 0)
    assert task.left.tolist() == [0] * 2 + [AREAS - 1] * 6
    assert (task.off()[:2] <= 3**0.5 * task.away).all()
    task.restart(torch.ones(8, dtype=torch.bool))
    assert task.left.tolist() == [0] * 2 + [AREAS - 1] * 6 and (task.off()[:2] <= 3**0.5 * task.away).all()


def test_the_policy_senses_the_same_things_as_in_hover():
    assert (Targets.seen, Targets.actions, Targets.tick) == (Hover.seen, Hover.actions, Hover.tick)
    task = Targets(4, "cpu", 0)
    seen = task.sees()
    task.left += 1
    assert torch.equal(task.sees(), seen) and task.knows().shape == (4, task.known)


@pytest.mark.parametrize("held, reached, passed", [(1, 1, True), (0.95, 0.99, True), (0.94, 1, False), (1, 0.98, False)])
def test_targets_only_passes_if_it_can_still_hover(held, reached, passed):
    assert Marks(80, 0, held, reached).passed == passed


@pytest.fixture
def short(monkeypatch):
    monkeypatch.setattr(Hover, "steps", 40)
    monkeypatch.setattr(Targets, "steps", 40)
    monkeypatch.setitem(PHASES, "targets", replace(PHASES["targets"], exam=lambda device: TargetsExam(device, 20)))


def test_a_targets_run_starts_from_the_hover_policy(short, tmp_path):
    folder = tmp_path / "run"
    folder.mkdir()
    (folder / "plan.json").write_text(json.dumps({"drones": 16, "rounds": 2, "every": 2, "seed": 3, "phase": "targets"}))
    hover = Policy(Hover.seen, Hover.actions, 128)
    torch.save(hover.state_dict(), folder / running.START)
    run = running.Run(folder, "cpu")
    assert all(torch.equal(value, run.learner.policy.state_dict()[name]) for name, value in hover.state_dict().items())
    run.train(threading.Event())
    tests = [line for line in running.read_log(folder) if line["kind"] == "test"]
    assert [line["round"] for line in tests] == [0, 2] and {"reached", "held", "seconds"} <= set(tests[0])
    numbers = np.frombuffer((folder / "round-0000.flights").read_bytes(), np.int16)[SHOWN:].reshape(-1, SHOWN, 14)
    assert len(numbers) == 40 // EVERY + 1 and (abs(numbers[:, :, 11:13]) <= 15 * 500).all()
