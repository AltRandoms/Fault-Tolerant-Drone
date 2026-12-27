import math

import numpy as np
import torch

from dronesim.engine.quick_drone import axes_of
from dronesim.engine.sensors import POSITION_ERROR, SPEED_ERROR, TILT_ERROR, TURNING_ERROR, tilted
from dronesim.engine.typical_drone import GRAVITY
from dronesim.spotter.flights import TYPICAL
from dronesim.training.hover import ACCELERATION_ERROR, Hover

HOVER = TYPICAL.mass * GRAVITY / (4 * TYPICAL.max_motor_thrust)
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

    def think(self, seen):
        *hidden, (weight, bias) = self.weights
        for inner, shift in hidden:
            seen = inner @ seen + shift
            seen = np.where(seen > 0, seen, np.expm1(np.minimum(seen, 0)))
        return weight @ seen + bias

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
        views = [away @ axes / max(off, sight) * 2.5 for sight in (Hover.far_sight, Hover.near_sight)]
        seen = np.concatenate([self.memory.ravel(), *views, place[2:] / 10]).astype(np.float32)
        self.sent = self.waiting.tolist()
        self.waiting = np.clip(HOVER + Hover.power_range * self.think(seen), 0, 1)
