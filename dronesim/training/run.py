import json
import os
import sys
import threading
import time
from dataclasses import asdict, dataclass
from pathlib import Path

import torch

from dronesim.training.hardware import load
from dronesim.training.phases import PHASES
from dronesim.training.ppo import PPO, Settings


START = "start.pt"
SAVE_EVERY = 25
TRIES = 100
SETTINGS = {"patience": 0.995, "width": 128}


@dataclass(frozen=True)
class Plan:
    drones: int = 4096
    rounds: int = 200
    every: int = 20
    seed: int = 0
    phase: str = "hover"
    worlds: str = "random"


def read_plan(folder):
    return Plan(**json.loads((folder / "plan.json").read_text()))


def read_log(folder):
    try:
        lines = (folder / "log.jsonl").read_text().splitlines()
    except FileNotFoundError:
        return []
    return [json.loads(line) for line in lines if line.endswith("}")]


def replace_file(path, write):
    draft = path.with_suffix(".draft")
    write(draft)
    for left in reversed(range(TRIES)):
        try:
            return os.replace(draft, path)
        except PermissionError:
            if not left:
                raise
            time.sleep(0.02)


def claim(folder):
    file = open(folder / "in-use", "a")
    try:
        if os.name == "nt":
            import msvcrt
            file.seek(0)
            msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        file.close()
        return None
    return file


def read_policy(path, device):
    try:
        return torch.load(path, map_location=device, weights_only=True)
    except Exception as problem:
        raise SystemExit("This run's saved file is missing or damaged. Start over to train again.") from problem


class Run:
    def __init__(self, folder, device=None):
        self.folder = folder
        self.plan = read_plan(folder)
        self.device = device or ("cuda" if torch.cuda.is_available() else "cpu")
        phase = PHASES[self.plan.phase]
        settings = Settings(drones=self.plan.drones, rounds=self.plan.rounds, **SETTINGS, **phase.settings)
        self.done, saved = 0, None
        if (folder / "latest.pt").exists():
            saved = read_policy(folder / "latest.pt", self.device)
            self.done = saved["done"]
        self.log_only(lambda line: saved and line["round"] <= self.done)
        seed = self.plan.seed + 10_000 * self.done
        self.task = phase.task(self.plan.drones, self.device, seed, fixed=self.plan.worlds == "fixed")
        self.learner = PPO(self.task, settings, seed)
        self.parts = {
            "policy": self.learner.policy, "coach": self.learner.coach,
            "learner": self.learner.learner, "coach_learner": self.learner.coach_learner,
        }
        for name, part in self.parts.items():
            if saved:
                part.load_state_dict(saved[name])
        if phase.after and not saved:
            self.learner.policy.load_state_dict(read_policy(folder / START, self.device))
            if phase.boldness:
                self.learner.policy.dare(phase.boldness)
        self.exam = phase.exam(self.device)

    def log_only(self, wanted):
        lines = [json.dumps(line) for line in read_log(self.folder) if wanted(line)]
        replace_file(self.folder / "log.jsonl", lambda path: path.write_text("".join(f"{line}\n" for line in lines)))

    def log(self, **line):
        with open(self.folder / "log.jsonl", "a") as file:
            file.write(json.dumps(line) + "\n")

    def keep(self):
        parts = {name: part.state_dict() for name, part in self.parts.items()}
        replace_file(self.folder / "latest.pt", lambda path: torch.save({"done": self.done, **parts}, path))

    def test(self):
        marks, replay = self.exam.fly(self.learner.policy)
        name = f"round-{self.done:04d}"
        replace_file(self.folder / f"{name}.pt", lambda path: torch.save(self.learner.policy.state_dict(), path))
        replace_file(self.folder / f"{name}.flights", lambda path: path.write_bytes(replay))
        self.log(kind="test", round=self.done, passed=marks.passed, **asdict(marks))

    def train(self, stop):
        if self.done == 0:
            self.test()

        def report(number, reward):
            self.done = number
            ended, failed = self.task.count_endings()
            crashed = failed / ended if ended else None
            self.log(kind="round", round=number, score=100 * reward / self.task.full_reward, crashed=crashed)
            if number % self.plan.every == 0 or number == self.plan.rounds:
                self.test()
                self.keep()
            elif number % SAVE_EVERY == 0:
                self.keep()
            return not stop.is_set()

        self.learner.train(report, self.done)
        self.keep()


def main():
    folder, stop = Path(sys.argv[1]), threading.Event()
    claimed = claim(folder)
    if not claimed:
        raise SystemExit("This run is already being trained.")

    def listen():
        sys.stdin.read()
        stop.set()

    threading.Thread(target=listen, daemon=True).start()
    Run(folder, load(folder / "hardware.json").use()).train(stop)
    claimed.close()


if __name__ == "__main__":
    main()
