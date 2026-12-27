import json
import threading
from dataclasses import replace

import numpy as np
import pytest
import torch

from dronesim.app.trainer import DRONES, LIMITS
from dronesim.engine.drone import Start, fly
from dronesim.engine.wind import Wind
from dronesim.spotter.flights import TYPICAL
from dronesim.training import run as running
from dronesim.training.hover import CALM_DAY, Hover
from dronesim.training.exams import EVERY, EXAM_SEED, EXAMS, SHOWN, HoverExam
from dronesim.training.phases import PHASES


def straight(task):
    return torch.zeros(task.count, task.actions)


def test_hover_practice_flies_the_same_physics_as_the_sandbox():
    task = Hover(3, "cpu", 0)
    task.began = torch.zeros(3)
    ways = torch.rand(3, generator=torch.Generator().manual_seed(0)).tolist()
    winds = [Wind(CALM_DAY, 360 * way, seed=index) for index, way in enumerate(ways)]
    starts = [Start(*(tuple(row[part].tolist()) for part in (slice(3), slice(3, 6), slice(6, 10), slice(10, 13)))) for row in task.state]
    levels = [task.hover + 0.1 * tick % 0.2 for tick in range(50)]

    def control(time, state):
        return torch.full((3, 4), levels[min(49, int(time / task.tick + 1e-6))], dtype=torch.float64)

    task.waiting[:] = levels[0]
    task.state[:, 13:] = levels[0] ** 0.5
    flight = fly([TYPICAL] * 3, starts, control, 0.5, winds=winds, control_delay=0.01)
    for level in levels:
        task.move(torch.full((3, 4), (level - task.hover) / task.power_range))
        task.age += 1
    assert torch.allclose(task.state[:, :3].double(), flight.position[-1], atol=1e-3)
    assert torch.allclose(task.state[:, 3:6].double(), flight.velocity[-1], atol=2e-3)
    assert torch.allclose(task.state[:, 10:13].double(), flight.turning[-1], atol=5e-3)


def test_the_policy_cannot_see_the_motors_or_the_wind():
    task = Hover(8, "cpu", 0)
    task.move(straight(task))
    seen, known = task.sees(), task.knows()
    task.state[:, 13:] *= 0.5
    task.began += 100
    assert torch.equal(task.sees(), seen)
    assert not torch.equal(task.knows(), known)


def test_the_policy_sees_far_and_near_goals_clearly():
    task = Hover(1, "cpu", 0)
    axes = torch.eye(3)[None]
    views = [task.toward_goal(task.goal - torch.tensor([[away, 0, 0]]), axes)[0] for away in (0.2, 0.4, 3.0, 4.0)]
    slight, more, far, farther = [(view[0].item(), view[3].item()) for view in views]
    assert more[1] - slight[1] > 4 * (more[0] - slight[0]) and farther[0] > far[0] and farther[1] == far[1]


def test_a_command_takes_one_tick_to_arrive():
    first, second = Hover(4, "cpu", 0), Hover(4, "cpu", 0)
    first.move(straight(first))
    second.move(straight(second) + 1)
    assert torch.equal(first.state, second.state)
    first.move(straight(first))
    second.move(straight(second))
    assert not torch.equal(first.state, second.state)


def test_a_restart_only_changes_the_drones_that_ended():
    task = Hover(4, "cpu", 0)
    for _ in range(3):
        task.move(straight(task))
    before = [part.clone() for part in (task.state, task.memory, task.goal, task.waiting, task.place, task.began)]
    task.restart(torch.tensor([True, False, True, False]))
    after = (task.state, task.memory, task.goal, task.waiting, task.place, task.began)
    for old, new in zip(before, after):
        assert torch.equal(old[[1, 3]], new[[1, 3]])
    assert not torch.equal(before[0][[0, 2]], task.state[[0, 2]])
    assert (task.off() <= 3**0.5 * 3).all() and task.age.tolist()[::2] == [0, 0]


def test_being_on_the_spot_is_worth_more_and_the_ground_ends_the_flight():
    task = Hover(2, "cpu", 0)
    task.state[:, 3:6] = task.state[:, 10:13] = 0
    task.state[:, 6:10] = torch.tensor([1.0, 0, 0, 0])
    task.state[0, :3], task.state[1, :3] = task.goal[0], task.goal[1] + 2
    reward, failed = task.move(straight(task))
    assert reward[0] > reward[1] and not failed.any()
    task.state[1, 2] = 0.001
    task.state[1, 5] = -5
    assert task.move(straight(task))[1].tolist() == [False, True]


@pytest.fixture
def short(monkeypatch):
    monkeypatch.setattr(Hover, "steps", 40)
    small = replace(PHASES["hover"], exam=lambda device: HoverExam(device, 20))
    monkeypatch.setitem(PHASES, "hover", small)


def test_every_exam_is_the_same_and_can_be_replayed(short):
    exam = HoverExam("cpu", 20)
    policy = lambda seen: torch.zeros(len(seen), 4)
    first, second = exam.fly(policy), exam.fly(policy)
    assert first == second
    numbers = np.frombuffer(first[1], np.int16)
    frames = numbers[SHOWN:].reshape(-1, SHOWN, 11)
    assert len(frames) == 40 // EVERY + 1
    assert (abs(frames[0, :, 2] / 500 - 10) <= 2.01).all()


def planned(folder, **changes):
    folder.mkdir()
    (folder / "plan.json").write_text(json.dumps({"drones": 16, "rounds": 4, "every": 2, "seed": 3, **changes}))
    return folder


def test_a_run_saves_tests_and_finishes(short, tmp_path):
    folder = planned(tmp_path / "run")
    running.Run(folder, "cpu").train(threading.Event())
    log = running.read_log(folder)
    assert [line["round"] for line in log if line["kind"] == "round"] == [1, 2, 3, 4]
    assert [line["round"] for line in log if line["kind"] == "test"] == [0, 2, 4]
    assert len(list(folder.glob("*.flights"))) == 3


def test_a_paused_run_goes_on_where_it_stopped(short, tmp_path):
    folder, stop = planned(tmp_path / "run"), threading.Event()
    stop.set()
    first = running.Run(folder, "cpu")
    first.train(stop)
    assert first.done == 1
    running.Run(folder, "cpu").log(kind="round", round=2, score=0, crashed=None)
    second = running.Run(folder, "cpu")
    assert second.done == 1
    for name, value in first.learner.policy.state_dict().items():
        assert torch.equal(second.learner.policy.state_dict()[name], value)
    second.train(threading.Event())
    assert [line["round"] for line in running.read_log(folder) if line["kind"] == "round"] == [1, 2, 3, 4]


def test_practice_never_gets_the_seed_of_the_exam():
    limits = {item.key: item.high for item in LIMITS}
    highest = limits["seed"] + 10_000 * limits["rounds"]
    assert highest < EXAM_SEED
    assert (highest + 1) * max(DRONES) < EXAM_SEED * (EXAMS + SHOWN)


def test_pausing_before_the_first_round_still_tests_the_first_policy(short, tmp_path):
    folder, stop = planned(tmp_path / "run"), threading.Event()
    stop.set()
    running.Run(folder, "cpu").train(stop)
    assert [line["round"] for line in running.read_log(folder)] == [0, 1]


def test_a_run_saves_between_tests(short, tmp_path, monkeypatch):
    monkeypatch.setattr(running, "SAVE_EVERY", 1)
    folder = planned(tmp_path / "run", every=100)
    run = running.Run(folder, "cpu")
    kept = []
    monkeypatch.setattr(run, "keep", lambda: kept.append(run.done))
    run.train(threading.Event())
    assert kept == [1, 2, 3, 4, 4]


def test_a_run_that_never_saved_starts_clean(short, tmp_path):
    folder = planned(tmp_path / "run")
    running.Run(folder, "cpu").test()
    running.Run(folder, "cpu")
    assert running.read_log(folder) == []


def test_a_damaged_save_is_explained(short, tmp_path):
    folder = planned(tmp_path / "run")
    (folder / "latest.pt").write_bytes(b"half a file")
    with pytest.raises(SystemExit, match="Start over"):
        running.Run(folder, "cpu")


def test_saving_waits_while_another_program_reads_the_file(tmp_path, monkeypatch):
    tries, replace_now = [], running.os.replace

    def busy_twice(*paths):
        tries.append(paths)
        if len(tries) < 3:
            raise PermissionError
        replace_now(*paths)

    monkeypatch.setattr(running.os, "replace", busy_twice)
    running.replace_file(tmp_path / "log.jsonl", lambda path: path.write_text("new"))
    assert (tmp_path / "log.jsonl").read_text() == "new" and len(tries) == 3
