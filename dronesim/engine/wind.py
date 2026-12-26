import math
import operator
import random
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import torch

MEASURED_AT = 10.0
GROUND_ROUGHNESS = 0.0457
FEET = 1 / 0.3048
WAVES = 20
LONGEST, SHORTEST = 0.0005, 6.0
GUST_LENGTH = 2.0
GUSTS_FADE_BELOW = 2.0
DRONE_SIZE = 0.35
STRONGEST = 200.0


@dataclass(frozen=True)
class Wind:
    speed: float = 0.0
    direction: float = 0.0
    gustiness: float = 1.0
    seed: int = 0
    sudden_gust: float = 0.0
    sudden_time: float = 0.0
    slower_near_ground: bool = True

    def __post_init__(self):
        numbers = (self.speed, self.direction, self.gustiness, self.sudden_gust, self.sudden_time)
        try:
            finite = all(math.isfinite(number) for number in numbers)
        except TypeError:
            finite = False
        if not finite:
            raise ValueError("Wind settings must be numbers")
        strengths = (self.speed, self.gustiness, self.sudden_gust)
        if min(strengths) < 0 or max(strengths) > STRONGEST:
            raise ValueError(f"Wind and gust strengths must be from 0 to {STRONGEST:.0f}")
        try:
            seed = operator.index(self.seed)
        except TypeError:
            seed = -1
        if seed < 0:
            raise ValueError("The wind seed must be a whole number, 0 or more")
        object.__setattr__(self, "seed", seed)


def gust_sizes():
    height = MEASURED_AT * FEET
    level = 0.177 + 0.000823 * height
    wide, tall = height / level**1.2 / FEET, height / FEET
    upward = 0.1 * height_share(20 / FEET)
    sideways = upward / level**0.4
    return (wide, wide, tall), (sideways, sideways, upward)


def height_share(height):
    if height <= GROUND_ROUGHNESS:
        return 0.0
    return math.log(height / GROUND_ROUGHNESS) / math.log(MEASURED_AT / GROUND_ROUGHNESS)


def energy_below(axis, turns):
    if axis == 0:
        return 2 / math.pi * math.atan(turns)
    return (2 * math.atan(turns) - turns / (1 + turns**2)) / math.pi


def wave_starts():
    growth = (SHORTEST / LONGEST) ** (1 / WAVES)
    return growth, [LONGEST * growth**index for index in range(WAVES)]


def smoothed(rate):
    return 1 / math.sqrt(1 + (4 * DRONE_SIZE * rate / math.pi) ** 2)


def rocking_strength():
    lengths, strengths = gust_sizes()
    span = 4 * DRONE_SIZE
    energy = 0.8 / lengths[2] * (math.pi * lengths[2] / span) ** (1 / 3) * math.pi**2 / (2 * span)
    return strengths[2] * math.sqrt(energy)


@lru_cache(maxsize=1)
def wave_sizes():
    growth, starts = wave_starts()
    lengths, strengths = gust_sizes()

    def energies(below):
        edges = [0.0, *starts[1:], starts[-1] * growth]
        return [(below(high) - below(low)) / below(edges[-1]) for low, high in zip(edges, edges[1:])]

    curves = [
        (strengths[axis], lambda rate, axis=axis: energy_below(axis, rate * lengths[axis])) for axis in range(3)
    ]
    curves.append((rocking_strength(), lambda rate: math.atan(4 * DRONE_SIZE * rate / math.pi)))
    return [[strength * math.sqrt(2 * share) for share in energies(below)] for strength, below in curves]


@lru_cache(maxsize=1000)
def gust_waves(seed):
    chance = random.Random(seed).random
    growth, starts = wave_starts()
    return tuple(
        tuple((start * growth ** chance(), size, 2 * math.pi * chance()) for start, size in zip(starts, sizes))
        for sizes in wave_sizes()
    )


def many_gust_waves(seeds):
    growth, starts = wave_starts()
    kinds = len(wave_sizes())
    places = {seed: index for index, seed in enumerate(dict.fromkeys(seeds))}
    draws = np.empty((len(places), kinds * WAVES * 2))
    for seed, index in places.items():
        chance = random.Random(seed).random
        draws[index] = [chance() for _ in range(kinds * WAVES * 2)]
    draws = draws[[places[seed] for seed in seeds]].reshape(-1, kinds, WAVES, 2)
    return np.array(starts) * growth ** draws[..., 0], np.array(wave_sizes()), 2 * math.pi * draws[..., 1]


def wind_at(wind, time, position):
    if wind.speed == 0 and wind.sudden_gust == 0:
        return (0.0, 0.0, 0.0, 0.0, 0.0)
    x, y, z = position
    angle = math.radians(wind.direction)
    ahead_x, ahead_y = math.sin(angle), math.cos(angle)
    share = height_share(z) if wind.slower_near_ground else 1.0
    fade = max(0.0, min(1.0, z / GUSTS_FADE_BELOW)) if wind.slower_near_ground else 1.0
    ahead = wind.speed * share
    across = up = rise_ahead = rise_across = 0.0
    if wind.speed and wind.gustiness:
        place = wind.speed * time - x * ahead_x - y * ahead_y
        strength = wind.speed * wind.gustiness * fade
        waves = gust_waves(wind.seed)
        gusts = [
            strength * sum(size * math.cos(rate * place + phase) for rate, size, phase in kind)
            for kind in waves
        ]
        ahead, across, up, rise_across = ahead + gusts[0], *gusts[1:]
        rise_ahead = strength * sum(
            size * rate * smoothed(rate) * math.sin(rate * place + phase) for rate, size, phase in waves[2]
        )
    since = time - wind.sudden_time
    if 0 < since < GUST_LENGTH:
        ahead += wind.sudden_gust * share * (1 - math.cos(2 * math.pi * since / GUST_LENGTH)) / 2
    return (
        ahead * ahead_x + across * ahead_y,
        ahead * ahead_y - across * ahead_x,
        up,
        rise_ahead * ahead_x + rise_across * ahead_y,
        rise_ahead * ahead_y - rise_across * ahead_x,
    )


class WindField:
    def __init__(self, winds, device="cpu"):
        def column(values):
            return torch.tensor(values, dtype=torch.float64, device=device)

        self.still = all(wind.speed == 0 and wind.sudden_gust == 0 for wind in winds)
        self.none = torch.zeros(len(winds), 5, dtype=torch.float64, device=device)
        if self.still:
            return
        self.speed = column([wind.speed for wind in winds])
        angle = column([math.radians(wind.direction) for wind in winds])
        self.ahead_x, self.ahead_y = angle.sin(), angle.cos()
        strengths = [wind.speed * wind.gustiness for wind in winds]
        self.strength = column(strengths)
        self.gust = column([wind.sudden_gust for wind in winds])
        self.gust_time = column([wind.sudden_time for wind in winds])
        self.uniform = torch.tensor([not wind.slower_near_ground for wind in winds], device=device)
        self.gusty = any(strengths)
        if self.gusty:
            seeds = [wind.seed if strength else 0 for wind, strength in zip(winds, strengths)]
            self.rate, self.size, self.phase = (
                torch.as_tensor(part, dtype=torch.float64, device=device) for part in many_gust_waves(seeds)
            )
            self.slope = self.size[2] * self.rate[:, 2]
            self.slope = self.slope / (1 + (4 * DRONE_SIZE * self.rate[:, 2] / math.pi) ** 2).sqrt()

    def turned(self, ahead, across):
        return ahead * self.ahead_x + across * self.ahead_y, ahead * self.ahead_y - across * self.ahead_x

    def at(self, time, position):
        if self.still:
            return self.none
        x, y, z = position.unbind(dim=1)
        above = (z.clamp(min=GROUND_ROUGHNESS) / GROUND_ROUGHNESS).log()
        share = torch.where(self.uniform, 1.0, above / math.log(MEASURED_AT / GROUND_ROUGHNESS))
        since = time - self.gust_time
        pulse = (1 - (2 * math.pi * since / GUST_LENGTH).cos()) / 2 * ((since > 0) & (since < GUST_LENGTH))
        ahead = (self.speed + self.gust * pulse) * share
        across = up = rise_ahead = rise_across = torch.zeros_like(ahead)
        if self.gusty:
            fade = torch.where(self.uniform, 1.0, (z / GUSTS_FADE_BELOW).clamp(0, 1))
            strength = self.strength * fade
            place = self.speed * time - x * self.ahead_x - y * self.ahead_y
            turns = self.rate * place[:, None, None] + self.phase
            waves = (self.size * turns.cos()).sum(dim=2)
            gust, across, up, rise_across = (strength[:, None] * waves).unbind(dim=1)
            ahead = ahead + gust
            rise_ahead = strength * (self.slope * turns[:, 2].sin()).sum(dim=1)
        return torch.stack(
            [*self.turned(ahead, across), up, *self.turned(rise_ahead, rise_across)], dim=1
        )
