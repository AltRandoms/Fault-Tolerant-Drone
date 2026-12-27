import json

import pytest
import torch

from dronesim.training import run as running
from dronesim.training.exams import BROKEN, SHARES, SHOWN, FailuresExam, Marks
from dronesim.training.failures import Failures
from dronesim.training.hover import Hover
from dronesim.training.network import Policy
from dronesim.training.targets import Targets

HOVERING = [0.0, 0.0, 10.0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]


def straight(task):
    return torch.zeros(task.count, task.actions)


def breaking(count, kind, **settings):
    task = Failures(count, "cpu", 0, **settings)
    task.kind[:] = kind
    task.breaks_at[:] = 0
    return task


def test_motors_quit_at_their_own_moment_and_never_before():
    task = Failures(64, "cpu", 0, healthy=0)
    task.breaks_at[:] = torch.arange(64) % 3
    for tick in range(3):
        task.move(straight(task))
        assert torch.equal(task.broken, task.breaks_at <= tick)
        lost = (task.working == 0).sum(dim=1)
        assert torch.equal(lost > 0, task.broken) and lost.max() <= 2


def test_only_two_lost_motors_mean_landing():
    task = Failures(6, "cpu", 0)
    assert task.too_damaged.tolist() == [False] * 4 + [True] * 2
    assert (task.kinds[:4].sum(dim=1) == 3).all() and (task.kinds[4:].sum(dim=1) == 2).all()


def test_failures_are_mixed_with_healthy_flights():
    task = Failures(20_000, "cpu", 0, healthy=0.2, two_lost=0.4, spinning=0.24)
    share = lambda flights: flights.float().mean().item()
    assert share(task.breaks_at < 0) == pytest.approx(0.2, abs=0.02)
    assert share((task.breaks_at >= 0) & (task.kind >= 4)) == pytest.approx(0.32, abs=0.02)
    later = task.breaks_at[task.breaks_at > 0]
    assert share(task.breaks_at == 0) == pytest.approx(0.24, abs=0.02) and 50 <= later.min() and later.max() <= 500


def test_the_policy_is_never_told():
    assert (Failures.seen, Failures.actions, Failures.tick) == (Hover.seen, Hover.actions, Hover.tick)
    task = breaking(4, 0)
    seen = task.sees()
    task.broken[:] = True
    task.working[:, 0] = 0
    assert torch.equal(task.sees(), seen) and task.knows().shape == (4, task.known)


def test_the_goal_does_not_move_when_a_motor_quits():
    task = breaking(8, 0, staying=0)
    goal = task.goal.clone()
    task.move(straight(task))
    assert torch.equal(task.goal, goal) and (task.left == 0).all()


def test_a_new_flight_starts_with_four_working_motors():
    task = breaking(3, 4)
    task.move(straight(task))
    task.restart(torch.tensor([True, False, True]))
    assert task.broken.tolist() == [False, True, False]
    assert task.working.sum(dim=1).tolist() == [4, 2, 4] and task.flown.tolist() == [0, 1, 0]


@pytest.mark.parametrize("kind, sinking, landed", [(4, 0.5, True), (4, 3.0, False), (0, 0.5, False)])
def test_only_a_soft_landing_on_two_motors_counts(kind, sinking, landed):
    task = breaking(1, kind)
    task.state[0, :13] = torch.tensor(HOVERING)
    task.state[0, 2], task.state[0, 5] = 0.001, -sinking
    reward, failed = task.move(straight(task))
    assert failed.item() and task.landed.item() == landed
    assert (reward.item() > 15) == landed


def test_staying_up_pays_more_than_crashing():
    task = breaking(1, 0)
    task.state[0, :13] = torch.tensor(HOVERING)
    task.state[0, 12] = 28
    task.goal[:] = task.state[:, :3] + 3
    reward, failed = task.move(straight(task))
    assert not failed.item() and reward.item() > 0.02


@pytest.mark.parametrize("make", [Hover, Targets, Failures])
def test_a_fixed_world_starts_every_flight_the_same_way(make):
    task = make(16, "cpu", 5, fixed=True)
    first = task.state[:, :6].clone()
    assert (first == first[0]).all() and first[0, 2] == task.home and (task.began == 0).all()
    task.move(straight(task))
    task.restart(torch.ones(16, dtype=torch.bool))
    assert torch.equal(task.state[:, :6], first)
    places = task.goal[4 if make is Targets else 8 :]
    assert make is Hover or len(places.unique(dim=0)) == len(places)


def test_random_worlds_differ():
    task = Hover(16, "cpu", 5)
    assert len(task.state.unique(dim=0)) == 16 and len(task.began.unique()) == 16


@pytest.mark.parametrize("recovered, landed, passed", [(1, 1, True), (0.5, 1, False), (1, 0.5, False)])
def test_passing_needs_both_kinds_of_failure(recovered, landed, passed):
    assert Marks(80, 0, 1, 1, 12, recovered, landed).passed == passed


def test_the_exam_breaks_every_drone_and_shows_which_motor(monkeypatch):
    for task in (Hover, Targets, Failures):
        monkeypatch.setattr(task, "steps", 40)
    exam = FailuresExam("cpu", 40)
    exam.task.calm_start, exam.task.latest = 0.1, 0.2
    marks, _ = exam.fly(lambda seen: torch.zeros(len(seen), 4))
    assert exam.task.broken.all() and (exam.task.state[:, 2] > 0).any()
    assert marks.landed == 0 and marks.recovered is not None and marks.reached == 0
    shares = exam.frame()[:, 7:11]
    assert torch.equal(shares == BROKEN * SHARES, exam.task.working[:SHOWN] == 0)
    again, _ = exam.fly(lambda seen: torch.zeros(len(seen), 4))
    assert again == marks


def test_some_drones_start_already_broken_and_spinning_the_right_way():
    task = Failures(2000, "cpu", 0, healthy=0, spinning=1)
    task.move(straight(task))
    assert task.broken.all()
    ways = task.state[:, 12].sign() * task.spin_ways[task.kind]
    assert (ways > 0).float().mean() > 0.95
    lost_way = {(motor + 2) % 4: way for motor, way in enumerate(task.spin_ways[:4].tolist())}
    assert all(task.spin_ways[motor] == lost_way[motor] for motor in range(4))


def test_a_failures_run_keeps_the_targets_skills_but_dares_more(tmp_path):
    (tmp_path / "plan.json").write_text(json.dumps({"drones": 8, "rounds": 2, "every": 2, "seed": 3, "phase": "failures", "worlds": "fixed"}))
    before = Policy(Hover.seen, Hover.actions, 128)
    before.dare(0.05)
    torch.save(before.state_dict(), tmp_path / running.START)
    run = running.Run(tmp_path, "cpu")
    now = run.learner.policy
    assert run.task.fixed and all(torch.equal(a, b) for a, b in zip(now.network.parameters(), before.network.parameters()))
    assert torch.allclose(now.boldness.exp(), torch.tensor(0.5))


def test_practice_ends_soon_after_a_failure_so_there_are_more_of_them():
    task = Failures(500, "cpu", 0, healthy=0, spinning=1)
    healthy = Failures(500, "cpu", 0, healthy=1, spinning=0)
    for one in (task, healthy):
        one.move(straight(one))
    left = (task.steps - task.age) * task.tick
    assert 2 <= left.min() and 20 < left.max() <= 28.01 and left.median() < 12 and (healthy.age == 0).all()


@pytest.mark.parametrize("seconds, counts", [(19, True), (21, False)])
def test_the_exam_only_counts_landings_within_twenty_seconds(seconds, counts):
    exam = FailuresExam("cpu", 4)
    exam.begin()
    task = exam.task
    task.landed[:] = True
    task.flown = task.breaks_at + round(seconds / task.tick)
    exam.finish(torch.ones(task.count, dtype=torch.bool), 0)
    assert exam.landed.all() == counts and exam.landed.any() == counts


def test_shortening_a_practice_flight_does_not_make_the_wind_jump():
    task = Failures(500, "cpu", 0, healthy=0, spinning=1)
    clock = task.began + task.age * task.tick
    task.move(straight(task))
    assert torch.allclose(task.began + task.age * task.tick, clock, atol=1e-3)
