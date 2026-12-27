from dataclasses import dataclass

import torch

from dronesim.training.hover import Hover
from dronesim.training.targets import Targets

EXAM_SEED = 1_000_000_000
EXAMS = 1000
SHOWN = 36
SHOWN_HEIGHT = 10.0
SETTLING = 5.0
CLOSE_ENOUGH = 0.5
MUST_HOLD = 0.95
MUST_REACH = 0.99
EVERY = 4
PLACES = 500
SHARES = 32767


@dataclass(frozen=True)
class Marks:
    score: float
    crashed: float
    held: float
    reached: float | None = None
    seconds: float | None = None

    @property
    def passed(self):
        return self.held >= MUST_HOLD and (self.reached is None or self.reached >= MUST_REACH)


class HoverExam:
    numbers = 11

    def __init__(self, device, count=EXAMS):
        self.task = self.make_task(count + SHOWN, device)
        self.tasks = [self.task]

    def make_task(self, count, device):
        return Hover(count, device, EXAM_SEED)

    def begin(self):
        task = self.task
        task.chance.manual_seed(EXAM_SEED)
        task.restart(torch.ones(task.count, dtype=torch.bool, device=task.device))
        self.good = torch.ones(task.count, dtype=torch.bool, device=task.device)
        self.arrange()

    def arrange(self):
        task = self.task
        moved = SHOWN_HEIGHT - task.goal[:SHOWN, 2]
        task.goal[:SHOWN, 2] += moved
        task.state[:SHOWN, 2] += moved
        task.place[:SHOWN, 2] += moved

    @torch.no_grad()
    def fly(self, policy):
        self.begin()
        task = self.task
        alive = torch.ones(task.count, dtype=torch.bool, device=task.device)
        total = torch.zeros(task.count, device=task.device)
        ended = torch.full((SHOWN,), -1, device=task.device)
        frames = [self.frame()]
        for tick in range(task.steps):
            reward, failed = task.move(policy(task.sees()))
            task.age += 1
            ended = torch.where(alive[:SHOWN] & failed[:SHOWN], (tick + 1) // EVERY, ended)
            alive &= ~failed
            total += reward * alive
            self.watch((tick + 1) * task.tick)
            if (tick + 1) % EVERY == 0:
                frames.append(self.frame())
        tested = slice(SHOWN, None)
        share = lambda flights: flights[tested].float().mean().item()
        score = (100 * total[tested].mean() / (task.steps * task.full_reward)).item()
        return self.marks(policy, score, share(~alive), share(alive & self.good)), self.packed(frames, ended)

    def watch(self, time):
        if time > SETTLING:
            self.good &= self.task.off() < CLOSE_ENOUGH

    def marks(self, policy, score, crashed, good):
        return Marks(score, crashed, good)

    def frame(self):
        state = self.task.state[:SHOWN]
        place = (state[:, :3] - self.task.goal[:SHOWN] * state.new_tensor([1, 1, 0])) * PLACES
        shares = torch.cat([state[:, 6:10], state[:, 13:] ** 2], dim=1) * SHARES
        return torch.cat([place, shares], dim=1).round().clamp(-SHARES, SHARES)

    def packed(self, frames, ended):
        numbers = torch.cat([ended.float(), torch.stack(frames).flatten()])
        return numbers.to(torch.int16).cpu().numpy().tobytes()


class TargetsExam(HoverExam):
    numbers = 14

    def __init__(self, device, count=EXAMS):
        super().__init__(device, count)
        self.hovering = HoverExam(device, count)
        self.tasks += self.hovering.tasks

    def make_task(self, count, device):
        return Targets(count, device, EXAM_SEED, staying=0)

    def arrange(self):
        self.good[:] = False
        self.took = torch.zeros(self.task.count, device=self.task.device)

    def watch(self, time):
        arrived = self.task.inside() & (self.task.left == 0) & ~self.good
        self.took = torch.where(arrived, time, self.took)
        self.good |= arrived

    def marks(self, policy, score, crashed, good):
        times = self.took[SHOWN:][self.good[SHOWN:]]
        seconds = times.mean().item() if len(times) else None
        return Marks(score, crashed, self.hovering.fly(policy)[0].held, good, seconds)

    def frame(self):
        task = self.task
        places = torch.cat([task.state[:SHOWN, :3], task.goal[:SHOWN]], dim=1) * PLACES
        shares = torch.cat([task.state[:SHOWN, 6:10], task.state[:SHOWN, 13:] ** 2], dim=1) * SHARES
        return torch.cat([places[:, :3], shares, places[:, 3:]], dim=1).round().clamp(-SHARES, SHARES)


def describe_replay(exam, task):
    return {
        "drones": SHOWN, "places": PLACES, "shares": SHARES, "numbers": exam.numbers,
        "frame": EVERY * task.tick, "seconds": task.steps * task.tick,
    }
