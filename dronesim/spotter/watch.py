from functools import lru_cache

import torch

from dronesim.spotter.flights import DT, EVERY, in_pairs
from dronesim.spotter.network import Spotter, first_alarms, signals


@lru_cache(maxsize=1)
def trained():
    return Spotter.load()


def watch(rows):
    spotter = trained()
    chances = spotter.chances(signals(torch.from_numpy(in_pairs(rows)))[None])
    alarms = first_alarms(chances, spotter.threshold, spotter.hold)[0].tolist()
    return chances[0].tolist(), [None if tick < 0 else round(tick * DT * EVERY, 3) for tick in alarms]
