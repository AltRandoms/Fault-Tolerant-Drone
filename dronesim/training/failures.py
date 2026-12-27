import torch

from dronesim.engine.damage import OPPOSITE, HoverPower
from dronesim.engine.landing import LIMITS, landed_well, touchdown
from dronesim.spotter.flights import TYPICAL
from dronesim.training.targets import Targets

ONE_LOST = [[float(motor != lost) for motor in range(4)] for lost in range(4)]
TWO_LOST = [[float(motor not in pair) for motor in range(4)] for pair in OPPOSITE]


class Failures(Targets):
    known = Targets.known + 6
    calm_start, latest = 0.5, 5.0
    fastest_spin, steadier = 30.0, 0.3
    shortest_after, longest_after = 2.0, 28.0
    staying_alive = 0.4
    soft_landing, any_landing = 20.0, 8.0
    sinking = 1.0

    def __init__(self, count, device, seed, staying=0.25, healthy=0.2, two_lost=0.35, spinning=0.3, front=0.55, cut_short=True, **places):
        self.two_lost, self.front, self.cut_short = two_lost, front, cut_short
        part = torch.randperm(count, generator=torch.Generator().manual_seed(seed)).to(device) / count
        self.breaking, self.already = part >= healthy, part >= 1 - spinning
        self.kinds = torch.tensor(ONE_LOST + TWO_LOST, device=device)
        self.too_damaged = HoverPower([TYPICAL] * len(self.kinds), device).too_damaged(self.kinds.double())
        self.spin_ways = ((1 - self.kinds) * self.kinds.new_tensor(TYPICAL.motor_spins)).sum(dim=1).sign()
        self.flown = torch.zeros(count, dtype=torch.long, device=device)
        self.broken = torch.zeros(count, dtype=torch.bool, device=device)
        self.landed = self.broken.clone()
        super().__init__(count, device, seed, staying, **places)
        self.kind, self.breaks_at = self.drawn

    def fresh_failures(self):
        luck, which, when, side = self.around(0.5, 4).add(0.5).unbind(1)
        one = 2 * (which >= self.front) + (side >= 0.5)
        kind = torch.where(luck < self.two_lost, len(ONE_LOST) + (side >= 0.5), one)
        ticks = ((self.calm_start + when * (self.latest - self.calm_start)) / self.tick).long()
        return kind, torch.where(self.already, 0, torch.where(self.breaking, ticks, -1))

    def fresh(self):
        state = super().fresh()
        kind, breaks_at = self.fresh_failures()
        spin = self.around(0.5)[:, 0] + 0.5
        already = state.clone()
        already[:, [7, 8, 10, 11]] *= self.steadier
        already[:, 6:10] /= already[:, 6:10].norm(dim=1, keepdim=True)
        already[:, 12] = self.spin_ways[kind] * spin * self.fastest_spin
        self.drawn = kind, breaks_at
        return torch.where(self.already[:, None], already, state)

    @property
    def doomed(self):
        return self.broken & self.too_damaged[self.kind]

    def restart(self, rows):
        super().restart(rows)
        kind, breaks_at = self.drawn
        self.kind = torch.where(rows, kind, self.kind)
        self.breaks_at = torch.where(rows, breaks_at, self.breaks_at)
        self.flown = torch.where(rows, 0, self.flown)
        self.broken = self.broken & ~rows
        self.working.copy_(torch.where(rows[:, None], 1.0, self.working))

    def knows(self):
        return torch.cat([super().knows(), self.working, self.broken[:, None], self.doomed[:, None]], dim=1)

    def worth(self, before, power, change):
        speed, turning = self.state[:, 3:6], self.state[:, 10:13]
        off = self.off()
        near = 0.3 / (1 + 4 * off**2) + 0.7 * (1 - off / 20).clamp(min=0)
        descent = 1 / (1 + (speed[:, 2] + self.sinking).square()) * 1 / (1 + speed[:, :2].square().sum(dim=1) / 2)
        kept = torch.where(self.doomed, descent, near)
        tumbling = 0.01 * turning[:, :2].square().sum(dim=1).clamp(max=20)
        damaged = self.staying_alive + (1 - self.staying_alive) * kept - tumbling - self.effort(power, change) / 2
        return torch.where(self.broken, damaged, super().worth(before, power, change))

    def move(self, action):
        breaking = ~self.broken & (self.flown == self.breaks_at)
        self.broken = self.broken | breaking
        if self.cut_short:
            left = self.shortest_after + (self.around(0.5)[:, 0] + 0.5) ** 2 * (self.longest_after - self.shortest_after)
            age = torch.where(breaking, self.steps - (left / self.tick).long(), self.age)
            self.began = self.began + (self.age - age) * self.tick
            self.age = age
        self.working.copy_(torch.where(self.broken[:, None], self.kinds[self.kind], self.working))
        self.left = torch.where(self.broken, 0, self.left)
        self.flown = self.flown + 1
        reward, failed = super().move(action)
        down = self.doomed & (self.state[:, 2] <= 0) & (self.state[:, :2].abs() <= 20).all(dim=1)
        self.landed = down & landed_well(self.state)
        gentle = (self.state.new_tensor(LIMITS) / touchdown(self.state).clamp(min=1e-3)).clamp(0, 1).prod(dim=1)
        return reward + down * self.any_landing * gentle + self.landed * self.soft_landing, failed

    def step(self, action):
        outcome = super().step(action)
        self.endings[1] -= self.landed.sum()
        return outcome
