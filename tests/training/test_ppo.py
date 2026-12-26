import pytest
import torch

from dronesim.engine.drone import Drone, Start, fly
from dronesim.training.check import exam
from dronesim.training.ppo import PPO, Practice, Settings, surprises
from dronesim.training.replay import replayed
from dronesim.training.tasks import HoldHeight, Slide

SMALL = Settings(drones=256, rounds=60)


def slow_surprises(reward, expected, expected_after, failed, finished, patience, smoothing):
    ticks, drones = reward.shape
    totals = torch.zeros_like(reward)
    for drone in range(drones):
        for first in range(ticks):
            weight = 1.0
            for tick in range(first, ticks):
                future = 0.0 if failed[tick, drone] else patience * expected_after[tick, drone]
                totals[first, drone] += weight * (reward[tick, drone] + future - expected[tick, drone])
                if finished[tick, drone]:
                    break
                weight *= patience * smoothing
    return totals


def test_surprises_match_their_definition():
    chance = torch.Generator().manual_seed(1)
    reward, expected, after = (torch.randn(12, 7, generator=chance, dtype=torch.float64) for _ in range(3))
    failed = torch.rand(12, 7, generator=chance) < 0.1
    finished = failed | (torch.rand(12, 7, generator=chance) < 0.15)
    values = (reward, expected, after, failed, finished, 0.97, 0.9)
    assert torch.allclose(surprises(*values), slow_surprises(*values))


def test_running_out_of_time_is_not_treated_as_a_crash():
    one, no, yes = torch.ones(1, 1), torch.zeros(1, 1, dtype=torch.bool), torch.ones(1, 1, dtype=torch.bool)
    timeout = surprises(one, 0 * one, 10 * one, no, yes, 0.9, 0.95)
    crash = surprises(one, 0 * one, 10 * one, yes, yes, 0.9, 0.95)
    assert timeout.item() == pytest.approx(10) and crash.item() == pytest.approx(1)


def test_an_action_that_went_well_becomes_likelier():
    learner = PPO(Slide(8, "cpu", 0), SMALL)
    seen, action = torch.zeros(1, 2), torch.tensor([[0.3]])
    choices = learner.policy.choices(seen)
    before = choices.log_prob(action).sum(1).detach()
    middle, boldness = choices.mean.detach(), choices.stddev.detach()
    practice = Practice(seen, seen, action, before, middle, boldness, *[torch.ones(1)] * 3)
    loss, change = learner.policy_loss(practice, torch.tensor([0]))
    assert change.item() == pytest.approx(0, abs=1e-6)
    learner.step(learner.learner, loss)
    assert learner.policy.choices(seen).log_prob(action).item() > before.item()


def test_large_changes_stop_being_rewarded():
    learner = PPO(Slide(8, "cpu", 0), SMALL)
    object.__setattr__(learner.settings, "curiosity", 0.0)
    seen, action = torch.zeros(1, 2), torch.tensor([[0.3]])
    choices = learner.policy.choices(seen)
    much_likelier = choices.log_prob(action).sum(1).detach() - 1
    practice = Practice(seen, seen, action, much_likelier, choices.mean.detach(), choices.stddev.detach(), *[torch.ones(1)] * 3)
    loss, _ = learner.policy_loss(practice, torch.tensor([0]))
    loss.backward()
    assert loss.item() == pytest.approx(-1.2)
    assert all(weight.grad is None or not weight.grad.any() for weight in learner.policy.parameters())


def test_nothing_beats_the_best_slide():
    gains = [gain.float() for gain in Slide.best_gains()]

    def cost(change):
        return exam(Slide(512, "cpu", 3), lambda tick, seen: -seen @ (gains[tick] * change).T)[0]

    best = cost(torch.ones(2))
    for change in ((1.1, 1), (0.9, 1), (1, 1.1), (1, 0.9)):
        assert (cost(torch.tensor(change)) > best - 1e-4).all()


def test_only_finished_drones_restart():
    task = Slide(4, "cpu", 0)
    task.age = torch.tensor([0, 199, 5, 199])
    place, speed = task.state.unbind(1)
    outcome = task.step(torch.zeros(4, 1))
    assert outcome.finished.tolist() == [False, True, False, True] and not outcome.failed.any()
    assert torch.allclose(outcome.seen[:, 0], place + speed * task.dt)
    assert torch.equal(task.state[[0, 2]], outcome.seen[[0, 2]])
    assert not torch.equal(task.state[[1, 3]], outcome.seen[[1, 3]])
    assert task.age.tolist() == [1, 0, 6, 0]


def test_training_flies_the_same_physics_as_the_sandbox():
    task = HoldHeight(3, "cpu", 0)
    starts = [Start(position=(0, 0, row[2].item()), velocity=(0, 0, row[5].item())) for row in task.state]
    power = torch.full((3, 1), 0.2)
    level = task.hover + task.power_range * 0.2
    flight = fly([Drone()] * 3, starts, lambda time, state: torch.full((3, 4), level, dtype=torch.float64), 0.5)
    task.state[:, 13:] = level**0.5
    for _ in range(25):
        task.move(power)
    assert torch.allclose(task.state[:, :3].double(), flight.position[-1], atol=2e-4)
    assert torch.allclose(task.state[:, 3:6].double(), flight.velocity[-1], atol=2e-4)


def test_a_drone_without_power_fails_and_is_charged_once():
    task = HoldHeight(16, "cpu", 0)
    costs, alive = exam(task, lambda tick, seen: torch.full((16, 1), -5.0))
    assert not alive.any() and (costs > HoldHeight.crash / 5).all()


@pytest.mark.skipif(not torch.cuda.is_available(), reason="needs a graphics card")
def test_replayed_physics_is_identical():
    task = HoldHeight(64, "cuda", 0)
    power = torch.rand(64, 4, device="cuda")
    plain = quick = task.state
    for _ in range(20):
        plain, quick = task.fly(plain, power), task.advance(quick, power)
    assert torch.equal(plain, quick)


def test_without_a_graphics_card_nothing_is_recorded():
    assert replayed(torch.sin, torch.zeros(2)) is torch.sin


def test_it_learns_to_slide():
    def cost(policy):
        return exam(Slide(256, "cpu", 99), lambda tick, seen: policy(seen))[0].mean().item()

    learner = PPO(Slide(SMALL.drones, "cpu", 0), SMALL)
    before = cost(learner.policy)
    assert cost(learner.train()) < before / 100


def test_the_same_seed_learns_the_same_policy():
    few = Settings(drones=32, rounds=3)
    first, second = (PPO(Slide(few.drones, "cpu", 5), few, 5).train().state_dict() for _ in range(2))
    assert all(torch.equal(first[name], second[name]) for name in first)
