import argparse
import time

import torch

from dronesim.training.ppo import PPO, Settings
from dronesim.training.tasks import TASKS, HoldHeight, Slide

EXAM_SEED = 1_000_000
EXAMS = 4096
CONTROLLERS = 128
FINALISTS = 64


@torch.no_grad()
def exam(task, pilot):
    alive = torch.ones(task.count, dtype=torch.bool, device=task.device)
    total = torch.zeros(task.count, device=task.device)
    for tick in range(task.steps):
        after = task.step(pilot(tick, task.sees()))
        total += after.reward * alive
        alive &= ~after.failed
    return -total, alive


def best_slide(device):
    gains = torch.stack(Slide.best_gains()).to(device, torch.float32)
    return exam(Slide(EXAMS, device, EXAM_SEED), lambda tick, seen: -seen @ gains[tick].T)


def best_height(device):
    strengths = torch.logspace(-1.5, 2.5, CONTROLLERS, device=device)
    pull, brake = (part.flatten() for part in torch.meshgrid(strengths, strengths, indexing="ij"))

    def score(pull, brake, starts, seed):
        task = HoldHeight(len(pull) * starts, device, seed)
        task.state = task.state[:starts].repeat(len(pull), 1)
        pull, brake = pull.repeat_interleave(starts), brake.repeat_interleave(starts)
        costs, alive = exam(task, lambda tick, seen: (-pull * seen[:, 0] - brake * seen[:, 1])[:, None])
        return costs.view(-1, starts), alive.view(-1, starts)

    first = torch.cat([score(pull, brake, 4, EXAM_SEED + 1 + again)[0] for again in range(8)], dim=1).mean(1)
    finalists = first.topk(FINALISTS, largest=False).indices
    best = finalists[score(pull[finalists], brake[finalists], 1024, EXAM_SEED + 100)[0].mean(1).argmin()]
    edges = (strengths[0], strengths[-1])
    if pull[best] in edges or brake[best] in edges:
        raise RuntimeError("The best controller is at the edge of the search, so a better one may lie outside it")
    costs, alive = score(pull[best : best + 1], brake[best : best + 1], EXAMS, EXAM_SEED)
    return costs[0], alive[0]


KNOWN = {"slide": ("best possible", best_slide), "height": (f"best of {CONTROLLERS**2} ordinary controllers", best_height)}


def main():
    options = argparse.ArgumentParser(description="Check our PPO on tasks with a known good answer")
    options.add_argument("--task", choices=TASKS, nargs="+", default=list(TASKS))
    options.add_argument("--seeds", type=int, nargs="+", default=[0, 1, 2, 3, 4])
    options.add_argument("--rounds", type=int, default=Settings.rounds)
    options.add_argument("--every", type=int, default=0, help="also test every so many rounds")
    chosen = options.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    settings = Settings(rounds=chosen.rounds)
    for name in chosen.task:
        words, known = KNOWN[name]
        target = known(device)[0].mean().item()
        print(f"{name}: {words} costs {target:.3f}")

        def tested(policy):
            costs, alive = exam(TASKS[name](EXAMS, device, EXAM_SEED), lambda tick, seen: policy(seen))
            return f"costs {costs.mean():.3f}, {costs.mean() / target:.3f} times the known answer, {(~alive).sum()} crashed"

        for seed in chosen.seeds:
            started = time.perf_counter()
            learner = PPO(TASKS[name](settings.drones, device, seed), settings, seed)
            if chosen.every:
                print(f"  round 0: {tested(learner.policy)}")

            def report(number, reward):
                if chosen.every and number % chosen.every == 0:
                    print(f"  round {number}: {tested(learner.policy)}", flush=True)

            policy = learner.train(report)
            print(f"  seed {seed}: {tested(policy)}, {time.perf_counter() - started:.0f} s", flush=True)


if __name__ == "__main__":
    main()
