from dataclasses import dataclass

import torch

from dronesim.training.failures import Failures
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
MUST_RECOVER = 0.9
MUST_LAND = 0.9
MOST_STRAYED = 5.0
LAND_WITHIN = 20.0
BROKEN = -1.0
EVERY = 4
PLACES = 500
SHARES = 32767


def share(flights):
    return flights.float().mean().item()


@dataclass(frozen=True)
class Marks:
    score: float
    crashed: float
    held: float
    reached: float | None = None
    seconds: float | None = None
    recovered: float | None = None
    landed: float | None = None

    @property
    def passed(self):
        needed = (self.held, MUST_HOLD), (self.reached, MUST_REACH), (self.recovered, MUST_RECOVER), (self.landed, MUST_LAND)
        return all(share is None or share >= least for share, least in needed)


class HoverExam:
    numbers = 11

    def __init__(self, device, count=EXAMS):
        self.task = self.make_task(count + SHOWN, device)
        self.tasks = [self.task]
        self.shown = torch.arange(SHOWN, device=device)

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
        moved = SHOWN_HEIGHT - task.goal[self.shown, 2]
        for places in (task.goal, task.state, task.place):
            places[self.shown, 2] += moved

    def fly(self, policy):
        total, frames, ended = self.run(policy)
        marks = Marks(**self.marks(total, slice(SHOWN, None)), **self.other_marks(policy))
        return marks, self.packed(frames, ended)

    @torch.no_grad()
    def run(self, policy):
        self.begin()
        task = self.task
        self.alive = alive = torch.ones(task.count, dtype=torch.bool, device=task.device)
        total = torch.zeros(task.count, device=task.device)
        ended = torch.full((len(self.shown),), -1, device=task.device)
        frames = [self.frame()]
        for tick in range(task.steps):
            reward, failed = task.move(policy(task.sees()))
            task.age += 1
            ending = alive & failed
            ended = torch.where(ending[self.shown], self.ending((tick + 1) // EVERY), ended)
            alive &= ~failed
            self.finish(ending, (tick + 1) * task.tick)
            total += reward * alive
            self.watch((tick + 1) * task.tick)
            if (tick + 1) % EVERY == 0:
                frames.append(self.frame())
        return total, torch.stack(frames), ended

    def ending(self, frame):
        return torch.full((len(self.shown),), frame, device=self.task.device)

    def finish(self, ending, time):
        pass

    def watch(self, time):
        if time > SETTLING:
            self.good &= self.task.off() < CLOSE_ENOUGH

    def score(self, total, rows):
        return (100 * total[rows].mean() / (self.task.steps * self.task.full_reward)).item()

    def marks(self, total, rows):
        alive = self.alive[rows]
        return {"score": self.score(total, rows), "crashed": share(~alive), "held": share(alive & self.good[rows])}

    def other_marks(self, policy):
        return {}

    def frame(self):
        state = self.task.state[self.shown]
        place = (state[:, :3] - self.task.goal[self.shown] * state.new_tensor([1, 1, 0])) * PLACES
        shares = torch.cat([state[:, 6:10], state[:, 13:] ** 2], dim=1) * SHARES
        return torch.cat([place, shares], dim=1).round().clamp(-SHARES, SHARES)

    def packed(self, frames, ended):
        numbers = torch.cat([ended.float(), frames.flatten()])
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

    def marks(self, total, rows):
        alive, good = self.alive[rows], self.good[rows]
        times = self.took[rows][good]
        return {
            "score": self.score(total, rows), "crashed": share(~alive), "reached": share(alive & good),
            "seconds": times.mean().item() if len(times) else None,
        }

    def other_marks(self, policy):
        return {"held": self.hovering.fly(policy)[0].held}

    def frame(self):
        task = self.task
        state = task.state[self.shown]
        places = torch.cat([state[:, :3], task.goal[self.shown]], dim=1) * PLACES
        shares = torch.cat([state[:, 6:10], state[:, 13:] ** 2], dim=1) * SHARES
        return torch.cat([places[:, :3], shares, places[:, 3:]], dim=1).round().clamp(-SHARES, SHARES)


class FailuresExam(TargetsExam):
    longest = 3000

    def __init__(self, device, count=EXAMS):
        HoverExam.__init__(self, device, count)
        self.healthy = TargetsExam(device, count)
        self.tasks += self.healthy.tasks

    def make_task(self, count, device):
        task = Failures(count, device, EXAM_SEED, staying=0.5, healthy=0, spinning=0, front=0.5, cut_short=False, heights=(10.0, 16.0))
        task.calm_start, task.latest = 2.0, 10.0
        task.steps = min(self.longest, task.steps * 3 // 2)
        order = torch.randperm(count, generator=torch.Generator().manual_seed(EXAM_SEED)).to(device)
        task.after_first = task.after_first[order]
        return task

    def arrange(self):
        self.landed = torch.zeros_like(self.good)
        self.last_seconds = (self.task.steps - 200) * self.task.tick

    def ending(self, frame):
        return torch.where(self.task.landed[self.shown], -frame - 2, frame)

    def finish(self, ending, time):
        after = (self.task.flown - self.task.breaks_at) * self.task.tick
        self.landed |= ending & self.task.landed & (after <= LAND_WITHIN)

    def watch(self, time):
        near = self.task.off() <= MOST_STRAYED
        self.good &= near | (time <= self.last_seconds)

    def marks(self, total, rows):
        alive, landed = self.alive[rows], self.landed[rows]
        doomed = self.task.too_damaged[self.task.kind][rows]
        return {
            "score": self.score(total, rows), "crashed": share(~alive & ~landed),
            "recovered": share((self.good[rows] & alive)[~doomed]), "landed": share(landed[doomed]),
        }

    def other_marks(self, policy):
        healthy = self.healthy.fly(policy)[0]
        return {"held": healthy.held, "reached": healthy.reached, "seconds": healthy.seconds}

    def frame(self):
        task, frame = self.task, super().frame()
        frame[:, 7:11] = torch.where(task.working[self.shown] > 0, frame[:, 7:11], BROKEN * SHARES)
        return frame


def describe_replay(exam, task):
    return {
        "drones": SHOWN, "places": PLACES, "shares": SHARES, "numbers": exam.numbers,
        "frame": EVERY * task.tick, "seconds": getattr(exam, "longest", task.steps) * task.tick,
    }
