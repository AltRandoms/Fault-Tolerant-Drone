import argparse
import time
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional

from dronesim.spotter.flights import DT, EVERY, fly_many
from dronesim.spotter.measure import choose_rule, describe, score
from dronesim.spotter.network import Spotter, signals, windows

STORE = Path(__file__).parents[2] / "runs" / "spotter"
SETS = {"train": (10_000_000, 20000), "check": (20_000_000, 3000), "test": (30_000_000, 4000)}
BATCH = 4096


def load(name, device):
    first, count = SETS[name]
    file = STORE / f"{name}-{count}.npz"
    if not file.exists():
        print(f"Flying {count} {name} flights")
        STORE.mkdir(parents=True, exist_ok=True)
        rows, lengths, breaks = fly_many(range(first, first + count))
        np.savez(file, rows=rows, lengths=lengths, breaks=breaks)
    saved = np.load(file)
    rows, lengths, breaks = (torch.as_tensor(saved[key], device=device) for key in ("rows", "lengths", "breaks"))
    times = torch.arange(rows.shape[1], device=device) * DT * EVERY
    broken = (times[None, :, None] >= breaks[:, None, :] - 1e-6).float()
    return {"seen": signals(rows), "broken": broken, "lengths": lengths, "breaks": breaks}


def train(flights, history, steps, device, seed=0):
    torch.manual_seed(seed)
    seen, broken, lengths = flights["seen"], flights["broken"], flights["lengths"]
    real = torch.arange(seen.shape[1], device=device) < lengths[:, None]
    spotter = Spotter(history).to(device)
    spotter.middle[:], spotter.spread[:] = seen[real].mean(0), seen[real].std(0)
    flight, tick = real.nonzero(as_tuple=True)
    learner = torch.optim.AdamW(spotter.parameters(), lr=2e-3, weight_decay=1e-4)
    slowing = torch.optim.lr_scheduler.OneCycleLR(learner, 4e-3, total_steps=steps)
    for _ in range(steps):
        pick = torch.randint(len(flight), (BATCH,), device=device)
        a, b = flight[pick], tick[pick]
        loss = functional.binary_cross_entropy_with_logits(spotter(windows(seen, a, b, history)), broken[a, b])
        learner.zero_grad()
        loss.backward()
        learner.step()
        slowing.step()
    return spotter.eval(), loss.item()


def main():
    options = argparse.ArgumentParser(description="Teach the failure spotter")
    options.add_argument("--history", type=int, nargs="+", default=[20], help="ticks of 10 ms")
    options.add_argument("--steps", type=int, default=20000)
    options.add_argument("--seed", type=int, default=0)
    options.add_argument("--save", action="store_true")
    chosen = options.parse_args()
    device = "cuda" if torch.cuda.is_available() else "cpu"
    flights = {name: load(name, device) for name in ("train", "check")}
    for history in chosen.history:
        started = time.perf_counter()
        spotter, loss = train(flights["train"], history, chosen.steps, device, chosen.seed)
        spotter.threshold, spotter.hold = choose_rule(spotter, flights["check"])
        spent = time.perf_counter() - started
        print(f"{history * 10} ms of history, {spent:.0f} s, loss {loss:.4f}, alarm above {spotter.threshold} for {spotter.hold} ticks")
        print("  " + describe(score(spotter, flights["check"])))
        if chosen.save:
            spotter.save()


if __name__ == "__main__":
    main()
