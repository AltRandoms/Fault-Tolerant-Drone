import math
import operator
from dataclasses import dataclass

import torch

POSITION_ERROR, SPEED_ERROR, TILT_ERROR, TURNING_ERROR = 0.02, 0.05, 0.01, 0.05
SIZES = [size for size in (POSITION_ERROR, SPEED_ERROR, TILT_ERROR, TURNING_ERROR) for _ in range(3)]
LARGEST = 2**32


@dataclass(frozen=True)
class Sensors:
    error: float = 0.0
    seed: int = 0

    def __post_init__(self):
        try:
            usable = math.isfinite(self.error) and self.error >= 0
            seed = operator.index(self.seed)
        except (OverflowError, TypeError):
            usable = False
        if not usable:
            raise ValueError("Sensor error must be a number, 0 or more, and its seed a whole number")
        if not 0 <= seed < LARGEST:
            raise ValueError("The sensor seed must be from 0 to 4294967295")
        object.__setattr__(self, "seed", seed)


def scramble(value):
    for _ in range(2):
        value = (((value >> 16) ^ value) * 0x45D9F3B) % LARGEST
    return (value >> 16) ^ value


def reading_key(seed, index):
    return scramble((scramble(seed ^ 0x5BD1E995) + scramble(index ^ 0x2545F491)) % LARGEST)


def tilted(attitude, turn):
    w, x, y, z = attitude
    a, b, c = (part / 2 for part in turn)
    turned = (w - x * a - y * b - z * c, x + w * a + y * c - z * b, y + w * b + z * a - x * c, z + w * c + x * b - y * a)
    length = sum(part * part for part in turned) ** 0.5
    return [part / length for part in turned]


def sense(sensors, index, state):
    if sensors.error == 0:
        return list(state)
    key = reading_key(sensors.seed, index)
    chances = [(scramble((key + channel * 0x9E3779B9) % LARGEST) + 0.5) / LARGEST for channel in range(12)]
    errors = []
    for a, b in zip(chances[:6], chances[6:]):
        size = math.sqrt(-2 * math.log(a))
        errors += [size * math.cos(2 * math.pi * b), size * math.sin(2 * math.pi * b)]
    errors = [sensors.error * size * error for size, error in zip(SIZES, errors)]
    return [
        *(value + error for value, error in zip(state[:6], errors[:6])),
        *tilted(state[6:10], errors[6:9]),
        *(value + error for value, error in zip(state[10:13], errors[9:])),
        *state[13:],
    ]


class SensorField:
    def __init__(self, sensors, device="cpu"):
        self.perfect = all(sensor.error == 0 for sensor in sensors)
        errors = torch.tensor([sensor.error for sensor in sensors], dtype=torch.float64, device=device)
        self.sizes = errors[:, None] * torch.tensor(SIZES, dtype=torch.float64, device=device)
        self.seeds = torch.tensor([sensor.seed for sensor in sensors], dtype=torch.int64, device=device)
        self.channels = torch.arange(12, device=device) * 0x9E3779B9

    def read(self, index, state):
        if self.perfect:
            return state.clone()
        keys = reading_key(self.seeds, index)
        chances = (scramble((keys[:, None] + self.channels) % LARGEST).double() + 0.5) / LARGEST
        size, angle = (-2 * chances[:, :6].log()).sqrt(), 2 * math.pi * chances[:, 6:]
        errors = torch.stack([size * angle.cos(), size * angle.sin()], dim=2).flatten(1) * self.sizes
        attitude = torch.stack(tilted(state[:, 6:10].unbind(1), errors[:, 6:9].unbind(1)), dim=1)
        noisy = torch.cat(
            [state[:, :6] + errors[:, :6], attitude, state[:, 10:13] + errors[:, 9:], state[:, 13:]], dim=1
        )
        return torch.where(self.sizes[:, :1] == 0, state, noisy)
