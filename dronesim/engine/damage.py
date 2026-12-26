import torch

from dronesim.engine.typical_drone import GRAVITY

MOST_HOVER_POWER = 0.9
TWO_MOTOR_COST = 1.05
THREE_MOTOR_COST = 0.74
LOST_CORNER_COST = 0.73
OPPOSITE = ((0, 2), (1, 3))


class HoverPower:
    def __init__(self, drones, device="cpu"):
        def column(values):
            return torch.tensor(values, dtype=torch.float64, device=device)

        self.weight = column([drone.mass * GRAVITY for drone in drones])
        self.max_thrust = column([[drone.max_motor_thrust] for drone in drones])
        effects = [
            [[1] * 4, [y for _, y in drone.motor_places], [x for x, _ in drone.motor_places], drone.motor_spins]
            for drone in drones
        ]
        self.shares = torch.linalg.inv(column(effects))[:, :, 0]

    def needed(self, strength):
        thrust = self.max_thrust * strength
        healthy = (self.shares * self.weight[:, None] / thrust).amax(dim=1)
        spinning = []
        for pair, others in (OPPOSITE, OPPOSITE[::-1]):
            working = (strength[:, pair] > 0).all(dim=1)
            average = torch.where(working, thrust[:, pair].mean(dim=1), 0.0)
            lost_share = (self.shares[:, others] * (strength[:, others] == 0)).sum(dim=1)
            three = THREE_MOTOR_COST + LOST_CORNER_COST * (lost_share - 0.25)
            third = (strength[:, others] > 0).any(dim=1)
            spinning.append(torch.where(third, three, TWO_MOTOR_COST) * self.weight / (2 * average))
        spinning = torch.minimum(*spinning)
        return torch.where((strength > 0).all(dim=1), healthy, spinning)

    def too_damaged(self, strength):
        return ~(self.needed(strength) <= MOST_HOVER_POWER)
