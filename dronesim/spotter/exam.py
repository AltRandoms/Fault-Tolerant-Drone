import torch

from dronesim.spotter.flights import random_world
from dronesim.spotter.measure import describe, judge
from dronesim.spotter.network import Spotter
from dronesim.spotter.train import SETS, load

GROUPS = {
    "All flights": lambda world: True,
    "One motor breaks": lambda world: len(world.failure.motors) == 1,
    "Two motors break": lambda world: len(world.failure.motors) == 2,
    "Three or four break": lambda world: len(world.failure.motors) > 2,
    "Pilot told, recovering": lambda world: world.told_after is not None,
    "Pilot not told": lambda world: world.told_after is None,
    "Wind above 6 m/s": lambda world: world.wind.speed > 6,
    "Worn motors": lambda world: max(world.wear.start) > 0,
    "Rough sensors": lambda world: world.sensors.error > 1.5,
}


def main():
    device = "cuda" if torch.cuda.is_available() else "cpu"
    spotter, flights = Spotter.load().to(device), load("test", device)
    first, count = SETS["test"]
    worlds = [random_world(seed) for seed in range(first, first + count)]
    chances = spotter.chances(flights["seen"])
    for name, belongs in GROUPS.items():
        kept = torch.tensor([belongs(world) for world in worlds], device=device)
        print(f"{name}: {describe(judge(chances, flights, spotter.threshold, spotter.hold, kept))}")


if __name__ == "__main__":
    main()
