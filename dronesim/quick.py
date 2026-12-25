from dataclasses import dataclass

import torch


@dataclass(frozen=True)
class QuickFlight:
    time: list
    states: list
    powers: list
    impact: list
    impact_time: float
    wear: list = None
    wind: list = None


def for_batch(steer, remembers=False):
    def control(time, state):
        if remembers and len(state) > 1:
            raise ValueError("This autopilot has a memory, so it can only fly one drone")
        rows = [steer(time, row) for row in state.tolist()]
        return torch.tensor(rows, dtype=state.dtype, device=state.device)

    control.steer = steer
    return control


def step(motion, state, dt):
    half = dt / 2
    a = motion(state)
    b = motion([value + half * change for value, change in zip(state, a)])
    c = motion([value + half * change for value, change in zip(state, b)])
    d = motion([value + dt * change for value, change in zip(state, c)])
    sixth = dt / 6
    return [v + sixth * (p + 2 * q + 2 * r + s) for v, p, q, r, s in zip(state, a, b, c, d)]


def motor_target(command):
    return max(0.0, min(1.0, command)) ** 0.5
