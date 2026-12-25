import math
import random
from dataclasses import dataclass

LIFE_HOURS = 100.0
RATED_LIFT = 0.5
LOAD_POWER = 3
MOST_LIFT_LOST = 0.36
BREAKING_SHAPE = 3.0
BREAKING_SCALE = 0.9
NEVER = (math.inf,) * 4
REAL_TIME = 1 / 3600


@dataclass(frozen=True)
class Wear:
    start: tuple = (0.0, 0.0, 0.0, 0.0)
    hours_per_second: float = 0.0
    breaking: tuple = NEVER

    def __post_init__(self):
        if len(self.start) != 4 or len(self.breaking) != 4:
            raise ValueError("Every drone needs a wear value and a breaking point for each motor")
        if not all(0 <= wear <= 1 for wear in self.start):
            raise ValueError("Wear must be between 0 and 1")
        if not 0 <= self.hours_per_second < math.inf:
            raise ValueError("Wear speed must be 0 or more")
        if not all(point >= 0 for point in self.breaking):
            raise ValueError("Breaking points must be 0 or more")


def wear_per_hour(motor_speed):
    lift = motor_speed**2 / RATED_LIFT
    turns = lift**0.5
    return turns * lift**LOAD_POWER / LIFE_HOURS


def remaining_lift(wear):
    return 1 - MOST_LIFT_LOST * wear


def breaking_points(seed, start=(0.0, 0.0, 0.0, 0.0)):
    Wear(start)
    chance = random.Random(seed)
    points = []
    for wear in start:
        survived = (wear / BREAKING_SCALE) ** BREAKING_SHAPE
        risk = survived + chance.expovariate(1)
        points.append(min(1.0, BREAKING_SCALE * risk ** (1 / BREAKING_SHAPE)))
    return tuple(points)
