import math

import torch

MAX_DOWN_SPEED = 1.5
MAX_SIDE_SPEED = 1.0
MAX_TILT = 20.0
MAX_TUMBLE = 2.0
MAX_SPIN = 5.5
PROBLEMS = ("too fast downward", "sliding sideways", "tilted too far", "tumbling", "spinning too fast")
LIMITS = (MAX_DOWN_SPEED, MAX_SIDE_SPEED, MAX_TILT, MAX_TUMBLE, MAX_SPIN)


def landing_problems(down_speed, side_speed=0.0, tilt=0.0, tumble=0.0, spin=0.0):
    measured = (down_speed, abs(side_speed), abs((tilt + 180) % 360 - 180), abs(tumble), abs(spin))
    return [problem for value, limit, problem in zip(measured, LIMITS, PROBLEMS) if not value <= limit]


def describe_landing(*measured):
    return "Crash" if landing_problems(*measured) else "Controlled landing"


def touchdown(impact):
    down, side = -impact[:, 5], torch.hypot(impact[:, 3], impact[:, 4])
    attitude = impact[:, 6:10] / impact[:, 6:10].norm(dim=1, keepdim=True)
    w, x, y, z = attitude.unbind(dim=1)
    up = torch.stack([2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], dim=1)
    turning = impact[:, 10:13]
    spin = (up * turning).sum(dim=1, keepdim=True)
    tumble = (turning - spin * up).norm(dim=1)
    tilt = up[:, 2].clamp(-1, 1).acos().rad2deg()
    return torch.stack([down, side, tilt, tumble, spin[:, 0].abs() / (2 * math.pi)], dim=1)


def landed_well(impact):
    return (touchdown(impact) <= impact.new_tensor(LIMITS)).all(dim=1)
