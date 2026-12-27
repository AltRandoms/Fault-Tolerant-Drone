import random
from dataclasses import dataclass

from dronesim.engine.damage import OPPOSITE
from dronesim.engine.drone import Failure
from dronesim.engine.wind import Wind
from dronesim.pilots.route import Route
from dronesim.training.hover import CALM_DAY
from dronesim.training.targets import AREAS, Targets

LAST_SEED = 9999
FIRST_WIND = 2_000_000_000
START_REACH = 10.0
HEIGHTS = 10.0, 16.0
BREAKS = 2.0, 10.0
FAILURES = ("Any", "None", "One motor", "Two motors")
NO_FAILURE, ONE_LOST = 0.2, 0.7
STRONGEST_WIND = 12.0


@dataclass(frozen=True)
class World:
    start: tuple
    areas: tuple
    failure: Failure
    wind: Wind

    @property
    def doomed(self):
        return len(self.failure.motors) > 1

    @property
    def breaks_at(self):
        return self.failure.time if self.failure.motors else None


class HeldRoute(Route):
    def __init__(self, world):
        super().__init__(world.areas)
        self.holds_from = float("inf") if world.breaks_at is None else world.breaks_at

    def follow(self, time, state):
        if time < self.holds_from:
            return super().follow(time, state)
        return self.points[self.next][:3]


def make_world(seed, failure="Any", wind=CALM_DAY):
    if type(seed) is not int or not 0 <= seed <= LAST_SEED:
        raise ValueError(f"The seed must be a whole number from 0 to {LAST_SEED}")
    if failure not in FAILURES:
        raise ValueError("That failure can't be chosen")
    if isinstance(wind, bool) or not isinstance(wind, (int, float)) or not 0 <= wind <= STRONGEST_WIND:
        raise ValueError(f"Wind must be from 0 to {STRONGEST_WIND:.0f} m/s")
    luck = random.Random(f"compare {seed}")

    def spot(reach):
        return tuple(round(luck.uniform(low, high), 1) for low, high in ((-reach, reach), (-reach, reach), HEIGHTS))

    start, areas = spot(START_REACH), tuple(spot(Targets.reach) for _ in range(AREAS))
    way, kind, motor = luck.uniform(0, 360), luck.random(), luck.randrange(4)
    moment = round(luck.uniform(*BREAKS), 1)
    if failure == "Any":
        failure = "None" if kind < NO_FAILURE else "One motor" if kind < ONE_LOST else "Two motors"
    lost = {"None": (), "One motor": (motor,), "Two motors": OPPOSITE[motor % 2]}[failure]
    return World(start, areas, Failure(tuple(lost), moment) if lost else Failure(), Wind(wind, way, seed=FIRST_WIND + seed))
