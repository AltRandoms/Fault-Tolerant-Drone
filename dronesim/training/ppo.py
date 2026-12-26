from dataclasses import dataclass

import torch
from torch.distributions import kl_divergence
from torch.nn.utils import clip_grad_norm_

from dronesim.training.network import Coach, Policy


@dataclass(frozen=True)
class Settings:
    drones: int = 4096
    ticks: int = 24
    rounds: int = 150
    passes: int = 5
    batches: int = 4
    coach_batches: int = 16
    patience: float = 0.99
    smoothing: float = 0.95
    largest_change: float = 0.2
    wanted_change: float = 0.01
    learning_rate: float = 1e-3
    slowest_rate: float = 1e-5
    fastest_rate: float = 1e-2
    coach_rate: float = 3e-3
    curiosity: float = 0.001
    largest_gradient: float = 1.0
    width: int = 64


@dataclass(frozen=True)
class Practice:
    seen: torch.Tensor
    known: torch.Tensor
    action: torch.Tensor
    chance: torch.Tensor
    middle: torch.Tensor
    boldness: torch.Tensor
    expected: torch.Tensor
    result: torch.Tensor
    surprise: torch.Tensor


def surprises(reward, expected, expected_after, failed, finished, patience, smoothing):
    surprise = reward + patience * expected_after * ~failed - expected
    total = torch.zeros_like(surprise)
    later = torch.zeros_like(surprise[0])
    for tick in reversed(range(len(reward))):
        later = surprise[tick] + later * ~finished[tick] * patience * smoothing
        total[tick] = later
    return total


class PPO:
    def __init__(self, task, settings, seed=0):
        torch.manual_seed(seed)
        self.task, self.settings = task, settings
        self.policy = Policy(task.seen, task.actions, settings.width).to(task.device)
        self.coach = Coach(task.known, settings.width).to(task.device)
        self.learner = torch.optim.Adam(self.policy.parameters(), lr=settings.learning_rate)
        self.coach_learner = torch.optim.Adam(self.coach.parameters(), lr=settings.coach_rate)
        self.fastest = settings.fastest_rate

    @torch.no_grad()
    def practice(self):
        ticks = []
        for _ in range(self.settings.ticks):
            seen, known = self.task.sees(), self.task.knows()
            choices = self.policy.choices(seen)
            action = choices.sample()
            after = self.task.step(action)
            ticks.append((
                seen, known, action, choices.log_prob(action).sum(1), choices.mean, choices.stddev,
                self.coach(known), self.coach(after.known), after.reward, after.failed, after.finished,
            ))
        columns = [torch.stack(column) for column in zip(*ticks)]
        seen, known, action, chance, middle, boldness, expected, expected_after, reward, failed, finished = columns
        surprise = surprises(
            reward, expected, expected_after, failed, finished, self.settings.patience, self.settings.smoothing
        )
        result = expected + surprise
        surprise = (surprise - surprise.mean()) / (surprise.std() + 1e-8)
        kept = (seen, known, action, chance, middle, boldness, expected, result, surprise)
        return Practice(*(column.flatten(0, 1) for column in kept)), reward.mean()

    def step(self, learner, loss):
        learner.zero_grad()
        loss.backward()
        clip_grad_norm_(learner.param_groups[0]["params"], self.settings.largest_gradient)
        learner.step()

    def coach_loss(self, practice, pick):
        return (self.coach(practice.known[pick]) - practice.result[pick]).square().mean()

    def policy_loss(self, practice, pick):
        settings = self.settings
        choices = self.policy.choices(practice.seen[pick])
        chance = choices.log_prob(practice.action[pick]).sum(1)
        likelier = (chance - practice.chance[pick]).exp()
        surprise = practice.surprise[pick]
        limited = likelier.clamp(1 - settings.largest_change, 1 + settings.largest_change)
        gain = torch.minimum(likelier * surprise, limited * surprise).mean()
        before = type(choices)(practice.middle[pick], practice.boldness[pick], validate_args=False)
        change = kl_divergence(before, choices).sum(1).mean().detach()
        return -gain - settings.curiosity * choices.entropy().sum(1).mean(), change

    def adjust_speed(self, change):
        rate = self.learner.param_groups[0]["lr"]
        if change > 2 * self.settings.wanted_change:
            rate = rate / 1.5
        elif change < self.settings.wanted_change / 2:
            rate = rate * 1.5
        self.learner.param_groups[0]["lr"] = max(self.settings.slowest_rate, min(self.fastest, rate))

    def slow_down(self, left):
        self.fastest = self.settings.fastest_rate * left
        self.coach_learner.param_groups[0]["lr"] = self.settings.coach_rate * left

    def shuffled(self, practice, batches):
        for _ in range(self.settings.passes):
            yield from torch.randperm(len(practice.seen), device=self.task.device).chunk(batches)

    def improve(self, practice):
        for pick in self.shuffled(practice, self.settings.batches):
            loss, change = self.policy_loss(practice, pick)
            self.step(self.learner, loss)
            self.adjust_speed(change.item())
        for pick in self.shuffled(practice, self.settings.coach_batches):
            self.step(self.coach_learner, self.coach_loss(practice, pick))

    def train(self, report=None, done=0):
        self.task.stagger()
        for number in range(done + 1, self.settings.rounds + 1):
            self.slow_down(1 - (number - 1) / self.settings.rounds)
            practice, reward = self.practice()
            self.improve(practice)
            if report and report(number, reward.item()) is False:
                break
        return self.policy
