from dataclasses import dataclass

import torch

from dronesim.training.hover import Hover

EXAM_SEED = 1_000_000_000
EXAMS = 1000
SHOWN = 36
SHOWN_HEIGHT = 10.0
SETTLING = 5.0
CLOSE_ENOUGH = 0.5
NEEDED = 0.95
EVERY = 4
PLACES = 500
SHARES = 32767


@dataclass(frozen=True)
class Marks:
    score: float
    held: float
    crashed: float

    @property
    def passed(self):
        return self.held >= NEEDED


class HoverExam:
    def __init__(self, device, count=EXAMS):
        self.task = Hover(count + SHOWN, device, EXAM_SEED)

    def begin(self):
        task = self.task
        task.chance.manual_seed(EXAM_SEED)
        task.restart(torch.ones(task.count, dtype=torch.bool, device=task.device))
        moved = SHOWN_HEIGHT - task.goal[:SHOWN, 2]
        task.goal[:SHOWN, 2] += moved
        task.state[:SHOWN, 2] += moved
        task.place[:SHOWN, 2] += moved

    @torch.no_grad()
    def fly(self, policy):
        self.begin()
        task = self.task
        alive = torch.ones(task.count, dtype=torch.bool, device=task.device)
        close = alive.clone()
        total = torch.zeros(task.count, device=task.device)
        ended = torch.full((SHOWN,), -1, device=task.device)
        frames = [self.frame()]
        for tick in range(task.steps):
            reward, failed = task.move(policy(task.sees()))
            task.age += 1
            ended = torch.where(alive[:SHOWN] & failed[:SHOWN], (tick + 1) // EVERY, ended)
            alive &= ~failed
            total += reward * alive
            if (tick + 1) * task.tick > SETTLING:
                close &= task.off() < CLOSE_ENOUGH
            if (tick + 1) % EVERY == 0:
                frames.append(self.frame())
        tested = slice(SHOWN, None)
        marks = Marks(
            score=(100 * total[tested].mean() / (task.steps * task.full_reward)).item(),
            held=(alive & close)[tested].float().mean().item(),
            crashed=(~alive)[tested].float().mean().item(),
        )
        return marks, self.packed(frames, ended)

    def frame(self):
        state = self.task.state[:SHOWN]
        place = (state[:, :3] - self.task.goal[:SHOWN] * state.new_tensor([1, 1, 0])) * PLACES
        shares = torch.cat([state[:, 6:10], state[:, 13:] ** 2], dim=1) * SHARES
        return torch.cat([place, shares], dim=1).round().clamp(-SHARES, SHARES)

    def packed(self, frames, ended):
        numbers = torch.cat([ended.float(), torch.stack(frames).flatten()])
        return numbers.to(torch.int16).cpu().numpy().tobytes()


def describe_replay():
    return {
        "drones": SHOWN, "height": SHOWN_HEIGHT, "places": PLACES, "shares": SHARES,
        "frame": EVERY * Hover.tick, "seconds": Hover.steps * Hover.tick,
    }
