import torch

from dronesim.pilots.route import DEFAULT_RADIUS, HEIGHT_REACH
from dronesim.training.hover import Hover

AREAS = 4


class Targets(Hover):
    steps = 2000
    known = Hover.known + 1
    reach = 15.0
    cruising = 8.0

    def __init__(self, count, device, seed, staying=0.25, **places):
        self.after_first = torch.full((count,), AREAS - 1, device=device)
        self.after_first[: int(count * staying)] = 0
        self.left = self.after_first.clone()
        super().__init__(count, device, seed, **places)

    def fresh_goal(self):
        goal = super().fresh_goal()
        goal[:, :2] = self.around(self.reach, 2)
        return goal

    def fresh_places(self):
        spot, first = self.fresh_spot(), self.fresh_goal()
        return spot, torch.where(self.after_first[:, None] > 0, first, spot)

    def restart(self, rows):
        super().restart(rows)
        self.left = torch.where(rows, self.after_first, self.left)

    def knows(self):
        return torch.cat([super().knows(), self.left[:, None] / AREAS], dim=1)

    def inside(self):
        away = self.state[:, :3] - self.goal
        return (away[:, :2].norm(dim=1) <= DEFAULT_RADIUS) & (away[:, 2].abs() <= HEIGHT_REACH)

    def placed(self, before, off):
        toward = ((before - off) / self.tick / self.cruising).clamp(-1, 1)
        return torch.where(self.left > 0, toward, torch.maximum(toward, super().placed(before, off)))

    def move(self, action):
        reward, failed = super().move(action)
        moving_on = self.inside() & (self.left > 0)
        self.goal = torch.where(moving_on[:, None], self.fresh_goal(), self.goal)
        self.left = self.left - moving_on.long()
        return reward, failed
