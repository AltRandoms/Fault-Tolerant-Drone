import ctypes
import json
import math
import os
import sys
import threading
import time
from pathlib import Path

import torch

from dronesim.training.hardware import GIGABYTE, load
from dronesim.training.phases import PHASES
from dronesim.training.ppo import PPO, Settings
from dronesim.training.run import SETTINGS, read_plan

MEASURED = 3
TICKS_TRIED = 50
TESTING_SHARE = 1 / 3
FEWEST_TESTS = 4
NEARLY = 1.05


def memory_used(device):
    if device == "cuda":
        return torch.cuda.max_memory_reserved() / GIGABYTE
    if sys.platform != "win32":
        import resource

        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024 / GIGABYTE

    class Counters(ctypes.Structure):
        _fields_ = [("size", ctypes.c_ulong), ("faults", ctypes.c_ulong)] + [
            (name, ctypes.c_size_t) for name in ("peak", "now", "a", "b", "c", "d", "pages", "peak_pages")
        ]

    counters = Counters(size=ctypes.sizeof(Counters))
    kernel = ctypes.windll.kernel32
    kernel.GetCurrentProcess.restype = ctypes.c_void_p
    kernel.K32GetProcessMemoryInfo(ctypes.c_void_p(kernel.GetCurrentProcess()), ctypes.byref(counters), counters.size)
    return counters.peak / GIGABYTE


def clocked(work, times, device):
    started = time.perf_counter()
    for _ in range(times):
        work()
    if device == "cuda":
        torch.cuda.synchronize()
    return (time.perf_counter() - started) / times


def measure(phase, drones, device):
    learner = PPO(phase.task(drones, device, 0), Settings(drones=drones, **SETTINGS, **phase.settings))

    def one_round():
        learner.improve(learner.practice()[0])

    one_round()
    return clocked(one_round, MEASURED, device)


def measure_test(phase, device):
    exam = phase.exam(device)
    longer = sum(task.steps for task in exam.tasks) / (len(exam.tasks) * TICKS_TRIED)
    for task in exam.tasks:
        task.steps = TICKS_TRIED
    policy = lambda seen: torch.zeros(len(seen), 4, device=device)
    exam.fly(policy)
    return clocked(lambda: exam.fly(policy), 1, device) * longer


def rounds_between_tests(rounds, round_time, test_time):
    wanted = math.ceil(test_time / (round_time * TESTING_SHARE) / 10) * 10
    return max(10, min(wanted, rounds // FEWEST_TESTS // 10 * 10))


def best_plan(rounds_needed, speeds, test_time, memory):
    options = []
    for speed in speeds:
        rounds = rounds_needed[speed["drones"]]
        every = rounds_between_tests(rounds, speed["round"], test_time)
        tests = 1 + math.ceil(rounds / every)
        if speed["memory"] <= memory:
            seconds = rounds * speed["round"] + tests * test_time
            options.append({"plan": {"drones": speed["drones"], "rounds": rounds, "every": every}, "seconds": seconds, "memory": speed["memory"]})
    soonest = min((option["seconds"] for option in options), default=0)
    return next((option for option in options if option["seconds"] <= soonest * NEARLY), None)


def main():
    folder = Path(sys.argv[1])
    threading.Thread(target=lambda: (sys.stdin.read(), os._exit(0)), daemon=True).start()
    hardware = load(folder / "hardware.json")
    device = hardware.use()
    phase = PHASES[read_plan(folder).phase]

    def tell(**line):
        with open(folder / "speed.jsonl", "a") as file:
            file.write(json.dumps(line) + "\n")

    tell(test=measure_test(phase, device))
    for drones in phase.rounds_needed:
        try:
            speed = measure(phase, drones, device)
        except torch.OutOfMemoryError:
            break
        tell(drones=drones, round=speed, memory=memory_used(device))
        if memory_used(device) > hardware.memory:
            break
    tell(done=True)
    sys.stdout.flush()
    os._exit(0)


if __name__ == "__main__":
    main()
