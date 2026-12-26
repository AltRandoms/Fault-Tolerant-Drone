import math

import torch

MAX_DOWN_SPEED = 1.5
MAX_SIDE_SPEED = 1.0
MAX_TILT = 20.0
MAX_TUMBLE = 2.0
MAX_SPIN = 5.5
TILTED, TOO_STEEP = "tilted too far", "ground too steep"
PROBLEMS = ("too fast downward", "sliding sideways", TILTED, "tumbling", "spinning too fast")
LIMITS = (MAX_DOWN_SPEED, MAX_SIDE_SPEED, MAX_TILT, MAX_TUMBLE, MAX_SPIN)


def landing_problems(down_speed, side_speed=0.0, tilt=0.0, tumble=0.0, spin=0.0, slope=0.0, lean=0.0):
    measured = (down_speed, abs(side_speed), abs((tilt + 180) % 360 - 180), abs(tumble), abs(spin))
    problems = [problem for value, limit, problem in zip(measured, LIMITS, PROBLEMS) if not value <= limit]
    if slope <= MAX_TILT:
        return problems
    return [problem for problem in problems if problem != TILTED or lean > MAX_TILT] + [TOO_STEEP]


def describe_landing(*measured):
    return "Crash" if landing_problems(*measured) else "Controlled landing"


def touchdown(impact, normal=None):
    if normal is None:
        normal = impact.new_tensor([[0, 0, 1]]).expand(len(impact), 3)
    speed = impact[:, 3:6]
    down = -(speed * normal).sum(dim=1)
    side = (speed + down[:, None] * normal).norm(dim=1)
    attitude = impact[:, 6:10] / impact[:, 6:10].norm(dim=1, keepdim=True)
    w, x, y, z = attitude.unbind(dim=1)
    up = torch.stack([2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)], dim=1)
    turning = impact[:, 10:13]
    spin = (up * turning).sum(dim=1, keepdim=True)
    tumble = (turning - spin * up).norm(dim=1)
    top = torch.stack([2 * (x * z + w * y), 2 * (y * z - w * x), up[:, 2]], dim=1)
    tilt = (top * normal).sum(dim=1).clamp(-1, 1).acos().rad2deg()
    return torch.stack([down, side, tilt, tumble, spin[:, 0].abs() / (2 * math.pi)], dim=1)


def landed_well(impact, normal=None, slope=None):
    well = (touchdown(impact, normal) <= impact.new_tensor(LIMITS)).all(dim=1)
    if slope is None:
        slope = impact.new_zeros(len(impact)) if normal is None else normal[:, 2].clamp(-1, 1).acos().rad2deg()
    return well & (slope <= MAX_TILT)
