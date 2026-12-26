import math
import operator
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import torch

KINDS = ("Flat", "Hills", "Ridges", "Rough")
GAP = 0.5
REACH = 32.0
ARENA = 20.0
FULL_UNTIL = 22.0
SHORTEST_WAVE = 3.0
WAVES = 24
CREST = 0.15


@dataclass(frozen=True)
class Terrain:
    kind: str = "Flat"
    height: float = 3.0
    size: float = 16.0
    seed: int = 0

    def __post_init__(self):
        if self.kind not in KINDS:
            raise ValueError(f"There is no terrain called {self.kind}")
        if not (math.isfinite(self.height) and self.height >= 0):
            raise ValueError("The terrain height must be 0 or more")
        if not (math.isfinite(self.size) and self.size >= SHORTEST_WAVE):
            raise ValueError(f"The hill size must be at least {SHORTEST_WAVE:.0f} m")
        try:
            seed = operator.index(self.seed)
        except TypeError:
            seed = -1
        if seed < 0:
            raise ValueError("The terrain seed must be a whole number, 0 or more")
        object.__setattr__(self, "seed", seed)

    @property
    def flat(self):
        return self.kind == "Flat" or self.height == 0

    @property
    def rows(self):
        return height_rows(self)

    def height_at(self, x, y):
        return 0.0 if self.flat else blend(self.rows, x, y)[0]

    def normal_at(self, x, y):
        if self.flat:
            return (0.0, 0.0, 1.0)
        _, slope_x, slope_y = blend(self.rows, x, y)
        long = math.sqrt(1 + slope_x**2 + slope_y**2)
        return (-slope_x / long, -slope_y / long, 1 / long)

    def gentle_share(self, steepest):
        if self.flat:
            return 1.0
        middle = np.arange(-ARENA + GAP / 2, ARENA, GAP)
        slopes = [math.degrees(math.acos(self.normal_at(x, y)[2])) for x in middle for y in middle]
        return sum(slope <= steepest for slope in slopes) / len(slopes)


FLAT = Terrain()


def waves(chance, lengths, across, along):
    total = np.zeros_like(across)
    ways, phases = chance.uniform(0, 2 * math.pi, (2, len(lengths)))
    for length, way, phase in zip(lengths, ways, phases):
        rate = 2 * math.pi / length
        total += np.cos(rate * (across * math.cos(way) + along * math.sin(way)) + phase)
    return total / math.sqrt(len(lengths) / 2)


def shape(terrain, across, along):
    chance = np.random.default_rng(terrain.seed)
    size = terrain.size
    hills = waves(chance, size * chance.uniform(0.8, 1.8, WAVES), across, along)
    if terrain.kind == "Ridges":
        return -np.sqrt(hills**2 + CREST**2)
    if terrain.kind == "Rough":
        for smaller in (2, 4):
            lengths = np.maximum(SHORTEST_WAVE, size / smaller * chance.uniform(0.8, 1.8, WAVES))
            hills = hills + waves(chance, lengths, across, along) / smaller**1.2
    return hills


@lru_cache(maxsize=64)
def height_grid(terrain):
    line = np.linspace(-REACH, REACH, round(2 * REACH / GAP) + 1)
    along, across = np.meshgrid(line, line, indexing="ij")
    if terrain.flat:
        return np.zeros_like(across)
    heights = shape(terrain, across, along)
    edge = np.maximum(abs(across), abs(along))
    inside = heights[edge <= ARENA]
    heights = (heights - inside.min()) / (inside.max() - inside.min())
    share = np.clip((REACH - edge) / (REACH - FULL_UNTIL), 0, 1)
    return np.clip(heights, 0, 1.5) * share**2 * (3 - 2 * share) * terrain.height


@lru_cache(maxsize=64)
def height_rows(terrain):
    return height_grid(terrain).tolist()


def blend(rows, x, y):
    across, along = (x + REACH) / GAP, (y + REACH) / GAP
    most = len(rows) - 1
    if not (0 <= across < most and 0 <= along < most):
        return 0.0, 0.0, 0.0
    column, row = int(across), int(along)
    right, up = across - column, along - row
    near, far = rows[row], rows[row + 1]
    a, b, c, d = near[column], near[column + 1], far[column], far[column + 1]
    low, high = a + (b - a) * right, c + (d - c) * right
    return low + (high - low) * up, ((b - a) * (1 - up) + (d - c) * up) / GAP, (high - low) / GAP


class TerrainField:
    def __init__(self, terrains, device="cpu", dtype=torch.float64):
        self.flat = all(terrain.flat for terrain in terrains)
        if self.flat:
            return
        places = {terrain: index for index, terrain in enumerate(dict.fromkeys(terrains))}
        grids = np.stack([height_grid(terrain) for terrain in places])
        self.wide = grids.shape[1]
        self.heights = torch.as_tensor(grids, dtype=dtype, device=device).flatten()
        self.first = torch.tensor([places[terrain] * self.wide**2 for terrain in terrains], device=device)

    def height_at(self, position):
        if self.flat:
            return torch.zeros_like(position[:, 0])
        spot = (position[:, :2] + REACH) / GAP
        most = self.wide - 1
        inside = ((spot >= 0) & (spot < most)).all(dim=1)
        spot = torch.where(inside[:, None], spot, 0)
        corner = spot.floor().clamp(0, most - 1)
        right, up = (spot - corner).unbind(dim=1)
        column, row = corner.long().unbind(dim=1)
        first = self.first + row * self.wide + column
        a, b, c, d = (self.heights[first + step] for step in (0, 1, self.wide, self.wide + 1))
        low, high = a + (b - a) * right, c + (d - c) * right
        return (low + (high - low) * up) * inside
