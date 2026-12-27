import json
import os
import sys
import threading
import time
from pathlib import Path

import torch
from torch.nn.functional import elu

from dronesim.training.exams import SHOWN
from dronesim.training.phases import PHASES

QUICK_FLIGHTS = 128
TOGETHER = 12
RECORDINGS = 150
LOOK_AGAIN = 200
WAIT = 0.25


def record_every(rounds):
    return max(1, round(rounds / RECORDINGS))


class Discarded(Exception):
    pass


class Crew:
    def __init__(self, policies, keep_going=lambda: True):
        self.keep_going, self.calls, self.count = keep_going, 0, len(policies)
        self.layers = [
            (torch.stack([policy[f"network.{place}.bias"] for policy in policies])[:, None], torch.stack([policy[f"network.{place}.weight"] for policy in policies]).mT)
            for place in (0, 2, 4)
        ]

    def __call__(self, seen):
        self.calls += 1
        if self.calls % LOOK_AGAIN == 0 and not self.keep_going():
            raise Discarded
        numbers = seen.view(self.count, -1, seen.shape[1])
        for place, (bias, weight) in enumerate(self.layers):
            numbers = torch.baddbmm(bias, elu(numbers) if place else numbers, weight)
        return numbers.flatten(0, 1)


def copied(task, copies):
    count = task.count
    for part in (task, task.physics, task.air):
        for name, value in vars(part).items():
            if isinstance(value, torch.Tensor) and value.shape[:1] == (count,):
                setattr(part, name, value.repeat(copies, *(1 for _ in value.shape[1:])))
    task.count, task.copies = count * copies, copies


def record(phase, policies, flights=QUICK_FLIGHTS, keep_going=lambda: True):
    exam = PHASES[phase].exam("cpu", flights)
    size, copies = flights + SHOWN, len(policies)
    copied(exam.task, copies)
    exam.shown = torch.cat([torch.arange(SHOWN) + size * copy for copy in range(copies)])
    total, frames, ended = exam.run(Crew(policies, keep_going))
    for copy in range(copies):
        shown = slice(copy * SHOWN, (copy + 1) * SHOWN)
        yield exam.marks(total, slice(copy * size + SHOWN, (copy + 1) * size)), exam.packed(frames[:, shown], ended[shown])


def spread(items, most):
    if len(items) <= most:
        return items
    return [items[round(place * (len(items) - 1) / (most - 1))] for place in range(most)]


def waiting(folder):
    found = sorted(folder.glob("*.policy"))
    chosen = spread(found, TOGETHER)
    policies = {}
    for path in found:
        mine = path.with_suffix(f".{os.getpid()}")
        try:
            os.replace(path, mine)
        except OSError:
            continue
        if path in chosen:
            policies[int(path.stem)] = torch.load(mine, map_location="cpu", weights_only=True)
        mine.unlink()
    return policies


def keep_recording(phase, folder, log, ended):
    while folder.exists():
        last = ended.is_set()
        policies = waiting(folder)
        if not policies:
            if last:
                return
            time.sleep(WAIT)
            continue
        for number, (marks, flights) in zip(policies, record(phase, list(policies.values()), keep_going=folder.exists)):
            draft = folder / f"{number:04d}.draft"
            draft.write_bytes(flights)
            os.replace(draft, folder / f"{number:04d}.flights")
            with open(log, "a") as file:
                file.write(json.dumps({"round": number, **marks}) + "\n")


def main():
    phase, folder = sys.argv[1], Path(sys.argv[2])
    log = Path(sys.argv[3]) / f"quick-{os.getpid()}.jsonl"
    torch.set_num_threads(1)
    ended = threading.Event()

    def listen():
        sys.stdin.read()
        ended.set()

    threading.Thread(target=listen, daemon=True).start()
    try:
        keep_recording(phase, folder, log, ended)
    except (Discarded, FileNotFoundError):
        pass


if __name__ == "__main__":
    main()
