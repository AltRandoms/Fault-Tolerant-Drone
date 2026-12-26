import math
import operator
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import torch

KINDS = ("Flat", "Hills", "Ridges", "Rough", "Cliffs", "Mixed")
PIECES = ("Hill", "Dip", "Ridge", "Cliff", "Plateau", "Flat")
GAP = 0.5
REACH = 32.0
ARENA = 20.0
FULL_UNTIL = 22.0
SHORTEST_WAVE = 3.0
WAVES = 24
CREST = 0.15
STEP_HEIGHT = 1.8
STEP_EDGE = 0.2
SITES = 3
SITE_KINDS = ("Flat", "Flat", "Flat", "Hills", "Hills", "Ridges", "Rough", "Rough", "Cliffs")
BORDER = 3.5
RIDGE_WIDTH = 0.4
CLIFF_FACE = 0.75
LOWEST, HIGHEST = -12.0, 24.0


def whole(number):
    try:
        return operator.index(number)
    except TypeError:
        return -1


@dataclass(frozen=True)
class Piece:
    kind: str
    side: float
    forward: float
    size: float = 6.0
    height: float = 3.0
    turn: float = 0.0

    def __post_init__(self):
        if self.kind not in PIECES:
            raise ValueError(f"There is no terrain piece called {self.kind}")
        if not all(map(math.isfinite, (self.side, self.forward, self.size, self.height, self.turn))):
            raise ValueError("A terrain piece needs real numbers")
        if self.size <= 0 or self.height < 0:
            raise ValueError("A terrain piece needs a size above 0 and a height of 0 or more")


@dataclass(frozen=True)
class Terrain:
    kind: str = "Flat"
    height: float = 3.0
    size: float = 16.0
    seed: int = 0
    pieces: tuple = ()

    def __post_init__(self):
        if self.kind not in KINDS:
            raise ValueError(f"There is no terrain called {self.kind}")
        if not (math.isfinite(self.height) and self.height >= 0):
            raise ValueError("The terrain height must be 0 or more")
        if not (math.isfinite(self.size) and self.size >= SHORTEST_WAVE):
            raise ValueError(f"The hill size must be at least {SHORTEST_WAVE:.0f} m")
        if whole(self.seed) < 0:
            raise ValueError("The terrain seed must be a whole number, 0 or more")
        object.__setattr__(self, "seed", whole(self.seed))
        object.__setattr__(self, "pieces", tuple(self.pieces))

    @property
    def flat(self):
        return self.level and not self.pieces

    @property
    def level(self):
        return self.kind == "Flat" or self.height == 0

    @property
    def rows(self):
        return height_rows(self)

    def height_at(self, x, y):
        return 0.0 if self.flat else blend(self.rows, x, y)

    def normal_at(self, x, y):
        if self.flat:
            return (0.0, 0.0, 1.0)
        slope_x, slope_y = (blend(rows, x, y) for rows in slope_rows(self))
        long = math.sqrt(1 + slope_x**2 + slope_y**2)
        return (-slope_x / long, -slope_y / long, 1 / long)

    def steepness_at(self, x, y):
        return 0.0 if self.flat else math.degrees(math.atan(blend(steep_rows(self), x, y)))

    def gentle_share(self, steepest):
        if self.flat:
            return 1.0
        slope = steep_grid(self)
        middles = (slope[1:, 1:] + slope[1:, :-1] + slope[:-1, 1:] + slope[:-1, :-1]) / 4
        edge = round((REACH - ARENA) / GAP)
        return float((middles[edge:-edge, edge:-edge] <= math.tan(math.radians(steepest))).mean())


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
    if terrain.kind == "Cliffs":
        return stepped(hills)
    return hills


def smooth(share):
    share = np.clip(share, 0, 1)
    return share**2 * (3 - 2 * share)


def stepped(hills):
    level = hills / STEP_HEIGHT
    return np.floor(level) + smooth((level - np.floor(level) - 0.5) / STEP_EDGE + 0.5) + 0.15 * level


def mixture(terrain, across, along):
    chance = np.random.default_rng(terrain.seed)
    bend = waves(chance, np.full(WAVES, 18.0), across, along), waves(chance, np.full(WAVES, 18.0), across, along)
    x, y = across + 1.5 * bend[0], along + 1.5 * bend[1]
    wide = 2 * ARENA / SITES
    corners = np.array([(-ARENA + (column + 0.5) * wide, -ARENA + (row + 0.5) * wide) for column in range(SITES) for row in range(SITES)])
    sites = corners + chance.uniform(-0.25, 0.25, corners.shape) * wide
    kinds, levels = chance.permutation(SITE_KINDS), chance.uniform(0, 1.6, len(sites))
    away = np.stack([np.hypot(x - side, y - forward) for side, forward in sites])
    near = np.exp((away.min(axis=0) - away) / (BORDER / 2))
    near /= near.sum(axis=0)
    total = np.zeros_like(across)
    for share, kind, level, seed in zip(near, kinds, levels, chance.integers(2**31, size=len(sites))):
        part = 0 if kind == "Flat" else 0.45 * shape(Terrain(str(kind), 1, terrain.size, int(seed)), across, along)
        total += share * (level + part)
    return total


def add_piece(heights, piece, across, along):
    x, y = across - piece.side, along - piece.forward
    turn = math.radians(piece.turn)
    ahead, beside = x * math.sin(turn) + y * math.cos(turn), x * math.cos(turn) - y * math.sin(turn)
    size, away = piece.size, np.hypot(x, y) / piece.size
    if piece.kind in ("Plateau", "Flat"):
        level = blend(heights, piece.side, piece.forward) + (piece.height if piece.kind == "Plateau" else 0)
        edge = max(0.2, 1.5 / size) if piece.kind == "Plateau" else 0.4
        return heights + (level - heights) * smooth((1 - away) / min(0.9, edge))
    if piece.kind == "Ridge":
        crest = 1 - np.sqrt((beside / (RIDGE_WIDTH * size)) ** 2 + CREST**2) + CREST
        part = np.clip(crest, 0, 1) * smooth((1 - abs(ahead) / size) / 0.6)
    elif piece.kind == "Cliff":
        rise, back = smooth(0.5 - ahead / (2 * CLIFF_FACE)), np.clip((ahead + size) / max(GAP, size - CLIFF_FACE), 0, 1)
        part = rise * back * smooth((1 - abs(beside) / size) / 0.4)
    else:
        part = np.clip(1 - away**2, 0, 1) ** 2 * (-1 if piece.kind == "Dip" else 1)
    return heights + piece.height * part


@lru_cache(maxsize=64)
def height_grid(terrain):
    line = np.linspace(-REACH, REACH, round(2 * REACH / GAP) + 1)
    along, across = np.meshgrid(line, line, indexing="ij")
    heights = np.zeros_like(across)
    edge = np.maximum(abs(across), abs(along))
    if not terrain.level:
        heights = (mixture if terrain.kind == "Mixed" else shape)(terrain, across, along)
        inside = heights[edge <= ARENA]
        heights = np.clip((heights - inside.min()) / (inside.max() - inside.min()), 0, 1.5) * terrain.height
    for piece in terrain.pieces:
        heights = add_piece(heights, piece, across, along)
    return np.clip(heights, LOWEST, HIGHEST) * smooth((REACH - edge) / (REACH - FULL_UNTIL))


@lru_cache(maxsize=64)
def slope_grids(terrain):
    up, right = np.gradient(height_grid(terrain), GAP)
    return right, up


@lru_cache(maxsize=64)
def slope_rows(terrain):
    return tuple(grid.tolist() for grid in slope_grids(terrain))


@lru_cache(maxsize=64)
def height_rows(terrain):
    return height_grid(terrain).tolist()


@lru_cache(maxsize=64)
def steep_grid(terrain):
    heights = height_grid(terrain)
    sides = []
    for axis in (0, 1):
        steps = abs(np.diff(heights, axis=axis)) / GAP
        before, after = ([(1, 0) if side == axis else (0, 0) for side in (0, 1)], [(0, 1) if side == axis else (0, 0) for side in (0, 1)])
        sides.append(np.maximum(np.pad(steps, before), np.pad(steps, after)))
    return np.hypot(*sides)


@lru_cache(maxsize=64)
def steep_rows(terrain):
    return steep_grid(terrain).tolist()


def blend(rows, x, y):
    across, along = (x + REACH) / GAP, (y + REACH) / GAP
    most = len(rows) - 1
    if not (0 <= across < most and 0 <= along < most):
        return 0.0
    column, row = int(across), int(along)
    right, up = across - column, along - row
    near, far = rows[row], rows[row + 1]
    a, b, c, d = near[column], near[column + 1], far[column], far[column + 1]
    low, high = a + (b - a) * right, c + (d - c) * right
    return low + (high - low) * up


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
