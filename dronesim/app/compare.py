import json

import numpy as np

from dronesim.compare.flights import FRAMES, REPLAY, fly, packed
from dronesim.compare.policy import read_weights
from dronesim.compare.worlds import FAILURES, LAST_SEED, STRONGEST_WIND, make_world
from dronesim.training.hover import CALM_DAY

PILOTS = ("ordinary", "recovery", "targets", "failures")
TRAINED = ("targets", "failures")
ABOUT = json.dumps({
    "seed": {"low": 0, "high": LAST_SEED, "step": 1},
    "wind": {"low": 0, "high": STRONGEST_WIND, "step": 0.5, "unit": "m/s", "usual": CALM_DAY},
    "failures": FAILURES, "replay": {**REPLAY, "drones": len(PILOTS)},
}).encode()


def nobody():
    return {"outcome": None, "ended": 0, "reached": [], "away": None, "series": {}, "code": 0, "frames": np.zeros((FRAMES + 1, REPLAY["numbers"]))}


def run(values, policies):
    seed = values["seed"]
    world = make_world(seed, values.get("failure", "Any"), values.get("wind", CALM_DAY))
    flights = []
    for pilot in PILOTS:
        if pilot not in TRAINED:
            flights.append({"ready": True, **fly(world, seed, pilot)})
        elif policies[pilot] is None:
            flights.append({"ready": False, **nobody()})
        else:
            path, passed = policies[pilot]
            flights.append({"ready": True, "round": int(path.stem.split("-")[1]), "passed": passed, **fly(world, seed, pilot, read_weights(path))})
    frames = packed(flights)
    return json.dumps({
        "seed": seed, "start": world.start, "areas": world.areas, "lost": world.failure.motors, "breaksAt": world.breaks_at,
        "wind": [world.wind.speed, world.wind.direction], "pilots": dict(zip(PILOTS, flights)), "frames": frames,
    }, separators=(",", ":")).encode()
