import math

import numpy as np
import torch

from dronesim.engine.quick_drone import axes_of
from dronesim.engine.sensors import POSITION_ERROR, SPEED_ERROR, TILT_ERROR, TURNING_ERROR, tilted
from dronesim.engine.typical_drone import GRAVITY
from dronesim.spotter.flights import TYPICAL
from dronesim.training.hover import ACCELERATION_ERROR, Hover

HOVER = TYPICAL.mass * GRAVITY / (4 * TYPICAL.max_motor_thrust)
EVERY = 4
READING = 16
SENSES = {
    "Speed": (range(0, 3), (0, 0, 0)),
    "Felt force": (range(3, 6), (0, 0, 1)),
    "Tilt": (range(6, 9), (0, 0, 1)),
    "Spin": (range(9, 12), (0, 0, 0)),
    "Last power": (range(12, 16), (0, 0, 0, 0)),
}
ERRORS = np.repeat([TILT_ERROR, SPEED_ERROR, ACCELERATION_ERROR, TURNING_ERROR, POSITION_ERROR], 3)


def read_weights(path):
    saved = torch.load(path, map_location="cpu", weights_only=True)
    return [(saved[f"network.{place}.weight"].numpy(), saved[f"network.{place}.bias"].numpy()) for place in (0, 2, 4)]


class PolicyPilot:
    def __init__(self, weights, route, seed):
        self.weights, self.route = weights, route
        self.errors = np.random.default_rng(seed)
        self.waiting = np.full(4, HOVER)
        self.sent = self.speed = self.memory = None
        self.steps = 0
        self.seen, self.values = [], []

    def think(self, seen):
        *hidden, (weight, bias) = self.weights
        for inner, shift in hidden:
            seen = seen @ inner.T + shift
            seen = np.where(seen > 0, seen, np.expm1(np.minimum(seen, 0)))
        return seen @ weight.T + bias

    def power(self, seen):
        return np.clip(HOVER + Hover.power_range * self.think(seen), 0, 1)

    def influence(self):
        seen = np.array(self.seen)
        asked = self.power(seen)
        start = Hover.remembered * READING
        groups = {name: ([frame * READING + place for frame in range(Hover.remembered) for place in places], np.tile(calm, Hover.remembered)) for name, (places, calm) in SENSES.items()}
        groups |= {"Area": (range(start, start + 6), 0), "Height": ([start + 6], 1)}
        changes = {}
        for name, (places, calm) in groups.items():
            without = seen.copy()
            without[:, list(places)] = calm
            changes[name] = np.abs(self.power(without) - asked).mean(axis=1)
        return changes

    def steer(self, time, state):
        if self.steps % Hover.physics_steps == 0:
            self.decide(time, state)
        self.steps += 1
        return self.sent

    def decide(self, time, state):
        turn, speed_error, push_error, spin_error, place_error = (self.errors.standard_normal(15) * ERRORS).reshape(5, 3)
        axes = np.array(axes_of(*tilted(state[6:10], turn)))
        speed = np.array(state[3:6])
        push = np.zeros(3) if self.speed is None else (speed - self.speed) / Hover.tick
        push[2] += GRAVITY
        self.speed = speed
        place = np.array(state[:3]) + place_error
        reading = np.concatenate([
            (speed + speed_error) @ axes / 2, (push + push_error) @ axes / GRAVITY, axes[2],
            np.arcsinh((np.array(state[10:13]) + spin_error) / 3), (self.waiting - HOVER) / Hover.power_range,
        ])
        self.memory = np.tile(reading, (Hover.remembered, 1)) if self.memory is None else np.vstack([self.memory[1:], reading])
        away = np.array(self.route.follow(time, state)) - place
        off = math.hypot(*away)
        place[2] -= self.route.ground.height_at(*state[:2])
        views = [away @ axes / max(off, sight) * 2.5 for sight in (Hover.far_sight, Hover.near_sight)]
        seen = np.concatenate([self.memory.ravel(), *views, place[2:] / 10]).astype(np.float32)
        if self.steps % (EVERY * Hover.physics_steps) == 0:
            felt = np.linalg.norm(push + push_error) / GRAVITY
            tilt = math.degrees(math.acos(max(-1.0, min(1.0, axes[2, 2]))))
            spin = abs(state[12] + spin_error[2]) / (2 * math.pi)
            self.seen.append(seen)
            self.values.append((np.linalg.norm(speed + speed_error), felt, tilt, spin, 100 * self.waiting.mean(), off, place[2]))
        self.sent = self.waiting.tolist()
        self.waiting = self.power(seen)
