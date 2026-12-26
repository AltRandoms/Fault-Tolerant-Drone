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
from dronesim.training.hover import Hover
from dronesim.training.hover_exam import HoverExam
from dronesim.training.ppo import PPO, Settings
from dronesim.training.run import SETTINGS

ROUNDS_NEEDED = {256: 300, 1024: 150, 4096: 150, 16384: 150}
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


def measure(drones, device):
    learner = PPO(Hover(drones, device, 0), Settings(drones=drones, **SETTINGS))

    def one_round():
        learner.improve(learner.practice()[0])

    one_round()
    return clocked(one_round, MEASURED, device)


def measure_test(device):
    exam = HoverExam(device)
    exam.task.steps = TICKS_TRIED
    policy = lambda seen: torch.zeros(len(seen), 4, device=device)
    exam.fly(policy)
    return clocked(lambda: exam.fly(policy), 1, device) * Hover.steps / TICKS_TRIED


def rounds_between_tests(rounds, round_time, test_time):
    wanted = math.ceil(test_time / (round_time * TESTING_SHARE) / 10) * 10
    return max(10, min(wanted, rounds // FEWEST_TESTS // 10 * 10))


def best_plan(speeds, test_time, memory):
    options = []
    for speed in speeds:
        rounds = ROUNDS_NEEDED[speed["drones"]]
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

    def tell(**line):
        with open(folder / "speed.jsonl", "a") as file:
            file.write(json.dumps(line) + "\n")

    tell(test=measure_test(device))
    for drones in ROUNDS_NEEDED:
        try:
            speed = measure(drones, device)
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
