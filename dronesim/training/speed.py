import time

import torch

from dronesim.training.ppo import PPO, Settings
from dronesim.training.tasks import HoldHeight

COUNTS = (1024, 4096, 16384, 65536)


def clocked(work, device, seconds=2.0):
    def finish():
        if device == "cuda":
            torch.cuda.synchronize()

    for _ in range(3):
        work()
    finish()
    started, times = time.perf_counter(), 0
    while time.perf_counter() - started < seconds:
        work()
        finish()
        times += 1
    return (time.perf_counter() - started) / times


@torch.no_grad()
def flying(task):
    power = torch.full((task.count, 4), task.hover, device=task.device)
    return lambda: task.advance(task.state, power)


def main():
    device = "cuda" if torch.cuda.is_available() else "cpu"
    print(f"On {torch.cuda.get_device_name() if device == 'cuda' else 'the processor'}")
    for count in COUNTS:
        task = HoldHeight(count, device, 0)
        spent = clocked(flying(task), device)
        rate = count * task.physics_steps / spent
        learner = PPO(HoldHeight(count, device, 0), Settings(drones=count))
        practicing = clocked(learner.practice, device)
        practice = learner.practice()[0]
        learning = clocked(lambda: learner.improve(practice), device)
        print(
            f"{count:6} drones: {rate / 1e6:5.1f} million physics steps a second, "
            f"{rate * task.dt:7.0f} times real time. One round: {practicing:.2f} s flying, {learning:.2f} s learning",
            flush=True,
        )


if __name__ == "__main__":
    main()
