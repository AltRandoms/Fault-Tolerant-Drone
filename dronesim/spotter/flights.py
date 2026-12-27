import math
import random
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass

import numpy as np

from dronesim.engine.damage import OPPOSITE
from dronesim.engine.drone import Drone, Failure, Start
from dronesim.engine.quick_drone import fly_quick
from dronesim.engine.sensors import Sensors
from dronesim.engine.typical_drone import FRONT_SHARE, SIZE, motor_places
from dronesim.engine.wear import Wear
from dronesim.engine.wind import Wind
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.pilots.recovery import staged_recovery
from dronesim.pilots.route import Route

DT = 0.005
EVERY = 2
SECONDS = 6.0
TICKS = round(SECONDS / DT / EVERY) + 1
CONTROL_DELAY = 0.01
TYPICAL = Drone(motor_places=motor_places(SIZE, FRONT_SHARE))


@dataclass(frozen=True)
class World:
    start: Start
    route: tuple
    land: bool
    failure: Failure
    wear: Wear
    wind: Wind
    sensors: Sensors
    told_after: float | None
    jitter: float


def in_pairs(rows):
    rows = np.asarray(rows, dtype=np.float32)
    ticks = rows[::EVERY].copy()
    ticks[1:] = (ticks[1:] + rows[EVERY - 1 :: EVERY][: len(ticks) - 1]) / 2
    return ticks


class Recorder:
    def __init__(self, steer):
        self.steer = steer
        self.rows = []

    def __call__(self, time, state):
        command = self.steer(time, state)
        self.rows.append([*state[3:13], *command])
        return command


def lean(chance, most):
    angle, way = math.radians(chance.uniform(0, most)) / 2, chance.uniform(0, 2 * math.pi)
    return (math.cos(angle), math.sin(angle) * math.cos(way), math.sin(angle) * math.sin(way), 0.0)


def random_failure(chance):
    kind = chance.random()
    first = chance.uniform(0.3, SECONDS - 1)
    if kind < 0.35:
        return Failure()
    if kind < 0.7:
        return Failure((chance.randrange(4),), first)
    if kind < 0.87:
        motors = chance.choice(OPPOSITE)
    else:
        motors = tuple(chance.sample(range(4), 2 if kind < 0.94 else chance.choice((3, 4))))
    together = chance.random() < 0.5
    return Failure(motors, tuple(first if together else chance.uniform(first, SECONDS - 0.5) for _ in motors))


def random_world(seed):
    chance = random.Random(seed)
    around = lambda most: chance.uniform(-most, most)
    wild = chance.random() < 0.3
    start = Start(
        position=(around(10), around(10), chance.uniform(6, 25)),
        velocity=tuple(around(4 if wild else 1) for _ in range(3)),
        attitude=lean(chance, 60 if wild else 10),
        turning=tuple(around(4 if wild else 0.3) for _ in range(3)),
    )
    route = tuple((around(18), around(18), chance.uniform(4, 28), 1.5) for _ in range(chance.randrange(4)))
    failure = random_failure(chance)
    worn = chance.random() < 0.4
    wind = Wind(
        chance.choice((0, 1.5, chance.uniform(0, 12))),
        chance.uniform(0, 360),
        chance.uniform(0.5, 2),
        chance.randrange(2**31),
        chance.uniform(3, 12) if chance.random() < 0.2 else 0.0,
        chance.uniform(0, SECONDS - 1),
    )
    recoverable = len(failure.motors) == 1 or failure.motors in OPPOSITE and failure.time[0] == failure.time[1]
    return World(
        start=start,
        route=route or (start.position,),
        land=chance.random() < 0.15,
        failure=failure,
        wear=Wear(tuple(chance.uniform(0, 0.95) if chance.random() < 0.5 else 0.0 for _ in range(4))) if worn else Wear(),
        wind=wind,
        sensors=Sensors(chance.uniform(0.5, 2), chance.randrange(2**32)),
        told_after=chance.choice((0.0, chance.uniform(0, 0.4))) if recoverable and chance.random() < 0.4 else None,
        jitter=chance.uniform(0, 0.08) if chance.random() < 0.4 else 0.0,
    )


def with_jitter(steer, size, seed):
    chance = random.Random(seed)
    if not size:
        return steer
    return lambda time, state: [min(1.0, max(0.0, power + chance.gauss(0, size))) for power in steer(time, state)]


def pilot_for(world, drone):
    route = Route(world.route, world.land)
    if world.told_after is None:
        return pid_autopilot(drone, route, land=world.land, face_travel=True).steer
    failure = Failure(world.failure.motors, min(time for time in world.failure.times))
    options = {"land": world.land, "control_delay": CONTROL_DELAY, "face_travel": True}
    return staged_recovery(drone, route, [failure], world.told_after, **options)


def record(seed, drone=TYPICAL):
    world = random_world(seed)
    recorder = Recorder(with_jitter(pilot_for(world, drone), world.jitter, seed))
    flight = fly_quick(
        *(drone, world.start, recorder, SECONDS, world.failure),
        **{"wear": world.wear, "wind": world.wind, "sensors": world.sensors, "control_delay": CONTROL_DELAY},
    )
    rows = in_pairs(recorder.rows)
    seen = np.zeros((TICKS, rows.shape[1]), dtype=np.float32)
    seen[: len(rows)] = rows
    return seen, len(rows), world.failure.times


def fly_many(seeds, workers=12):
    with ProcessPoolExecutor(workers) as pool:
        flights = list(pool.map(record, seeds, chunksize=50))
    seen, lengths, breaks = zip(*flights)
    return np.stack(seen), np.array(lengths), np.array(breaks, dtype=np.float32)
