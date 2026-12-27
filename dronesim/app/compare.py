import hashlib
import json
import re
from datetime import datetime
from pathlib import Path

import numpy as np

from dronesim.app.sandbox import describe_land
from dronesim.compare.flights import FRAMES, REPLAY, fly, packed
from dronesim.compare.policy import read_weights
from dronesim.compare.worlds import FAILURES, GROUNDS, LAST_SEED, STRONGEST_WIND, make_world
from dronesim.training.hover import CALM_DAY

PILOTS = ("ordinary", "recovery", "targets", "failures")
TRAINED = ("targets", "failures")
SAVED = re.compile(r"(\d{8}-\d{6})-(\d+)-([0-3]*)-([a-z]+)-([0-9a-f]{16})")
GONE = "This flight is no longer in memory. Press New world and try again."
ABOUT = json.dumps({
    "seed": {"low": 0, "high": LAST_SEED, "step": 1},
    "wind": {"low": 0, "high": STRONGEST_WIND, "step": 0.5, "unit": "m/s", "usual": CALM_DAY},
    "failures": FAILURES, "grounds": GROUNDS, "replay": {**REPLAY, "drones": len(PILOTS)},
}).encode()


class Interrupted(ValueError):
    pass


def nobody():
    return {"outcome": None, "ended": 0, "problems": [], "reached": [], "away": None, "series": {}, "asked": [], "code": 0, "frames": np.zeros((FRAMES + 1, REPLAY["numbers"]))}


def run(values, policies, unwanted=lambda: False):
    seed = values["seed"]
    world = make_world(seed, values.get("failure", "Any"), values.get("wind", CALM_DAY), values.get("ground", "Any"))
    flights = []
    for pilot in PILOTS:
        if unwanted():
            raise Interrupted("Another world is wanted first")
        if pilot not in TRAINED:
            flights.append({"ready": True, **fly(world, seed, pilot)})
        elif policies[pilot] is None:
            flights.append({"ready": False, **nobody()})
        else:
            path, passed = policies[pilot]
            flights.append({"ready": True, "round": int(path.stem.split("-")[1]), "passed": passed, **fly(world, seed, pilot, read_weights(path))})
    frames = packed(flights)
    answer = {
        "wish": {name: values[name] for name in ("seed", "failure", "wind", "ground") if name in values},
        "start": world.start, "areas": world.areas, "lost": world.failure.motors, "breaksAt": world.breaks_at,
        "wind": [world.wind.speed, world.wind.direction], "kind": world.ground.kind, "ground": describe_land(world.ground),
        "pilots": dict(zip(PILOTS, flights)), "frames": frames,
    }
    tag = hashlib.sha256(json.dumps(answer).encode()).hexdigest()[:16]
    return json.dumps({"tag": tag, **answer}, separators=(",", ":")).encode()


class Shelf:
    def __init__(self, runs):
        self.folder = Path(runs) / "compare"

    def names(self):
        found = (SAVED.fullmatch(path.stem) for path in self.folder.glob("*.json"))
        return sorted((match for match in found if match), key=lambda match: match[0], reverse=True)

    def flights(self):
        return [{"name": name[0], "when": datetime.strptime(name[1], "%Y%m%d-%H%M%S").isoformat(), "seed": int(name[2]), "lost": [int(motor) for motor in name[3]], "kind": name[4].capitalize(), "tag": name[5]} for name in self.names()]

    def path(self, name):
        if not isinstance(name, str) or not SAVED.fullmatch(name):
            raise ValueError("There is no saved flight with that name")
        return self.folder / f"{name}.json"

    def read(self, name):
        return self.path(name).read_bytes()

    def save(self, tag, bodies):
        if any(name[5] == tag for name in self.names()):
            return
        start = f'{{"tag":{json.dumps(tag)},'.encode()
        body = next((body for body in bodies if body.startswith(start)), None)
        if body is None:
            raise ValueError(GONE)
        flight = json.loads(body)
        stamp, lost = datetime.now().strftime("%Y%m%d-%H%M%S"), "".join(map(str, flight["lost"]))
        path = self.path(f"{stamp}-{flight['wish']['seed']}-{lost}-{flight['kind'].lower()}-{tag}")
        self.folder.mkdir(parents=True, exist_ok=True)
        unfinished = path.with_suffix(".part")
        unfinished.write_bytes(body)
        unfinished.replace(path)

    def remove(self, name):
        self.path(name).unlink(missing_ok=True)
