from dataclasses import dataclass

import torch

from dronesim.engine.drone import Drone, FullPhysics, rk4, with_unit_attitude
from dronesim.engine.typical_drone import GRAVITY
from dronesim.training.replay import replayed


@dataclass(frozen=True)
class Outcome:
    seen: torch.Tensor
    known: torch.Tensor
    reward: torch.Tensor
    failed: torch.Tensor
    finished: torch.Tensor


class Task:
    copies = 1

    @property
    def known(self):
        return self.seen

    def knows(self):
        return self.sees()

    def __init__(self, count, device, seed):
        self.count, self.device = count, device
        self.chance = torch.Generator(device).manual_seed(seed)
        self.age = torch.zeros(count, dtype=torch.long, device=device)
        self.endings = torch.zeros(2, dtype=torch.long, device=device)
        self.state = self.fresh()

    def draw(self, chances, *columns):
        drawn = chances(self.count // self.copies, *columns, device=self.device, generator=self.chance)
        return drawn if self.copies == 1 else drawn.repeat(self.copies, *(1 for _ in columns))

    def around(self, most, columns=1):
        return (self.draw(torch.rand, columns) * 2 - 1) * most

    def count_endings(self):
        counts = self.endings.tolist()
        self.endings.zero_()
        return counts

    def stagger(self):
        self.age = torch.randint(self.steps, (self.count,), device=self.device, generator=self.chance)

    def restart(self, rows):
        self.state = torch.where(rows[:, None], self.fresh(), self.state)
        self.age = torch.where(rows, 0, self.age)

    def step(self, action):
        reward, failed = self.move(action)
        self.age = self.age + 1
        finished = failed | (self.age >= self.steps)
        self.endings += torch.stack([finished.sum(), failed.sum()])
        outcome = Outcome(self.sees(), self.knows(), reward, failed, finished)
        self.restart(finished)
        return outcome


class Slide(Task):
    seen, actions, steps = 2, 1, 200
    dt, push = 0.05, 2.0
    off_mark, moving, pushing = 1.0, 0.1, 0.05

    def fresh(self):
        return self.around(1.0, 2)

    def sees(self):
        return self.state

    def move(self, action):
        place, speed = self.state.unbind(1)
        force = action[:, 0]
        cost = self.off_mark * place**2 + self.moving * speed**2 + self.pushing * force**2
        faster = speed + self.push * force * self.dt
        self.state = torch.stack([place + speed * self.dt, faster], dim=1)
        return -cost, torch.zeros_like(cost, dtype=torch.bool)

    @classmethod
    def best_gains(cls):
        moves = torch.tensor([[1.0, cls.dt], [0.0, 1.0]], dtype=torch.float64)
        pushes = torch.tensor([[0.0], [cls.push * cls.dt]], dtype=torch.float64)
        cost = torch.diag(torch.tensor([cls.off_mark, cls.moving], dtype=torch.float64))
        ahead, gains = torch.zeros_like(cost), []
        for _ in range(cls.steps):
            gain = torch.linalg.solve(cls.pushing + pushes.T @ ahead @ pushes, pushes.T @ ahead @ moves)
            ahead = cost + moves.T @ ahead @ (moves - pushes @ gain)
            gains.append(gain)
        return gains[::-1]


class HoldHeight(Task):
    seen, actions, steps = 3, 1, 250
    goal, physics_steps, dt = 10.0, 4, 0.005
    power_range = 0.4
    crash = 20.0

    def __init__(self, count, device, seed):
        drone = Drone()
        self.hover = drone.mass * GRAVITY / (4 * drone.max_motor_thrust)
        self.physics = FullPhysics([drone] * count, device, torch.float32)
        self.working = torch.ones(count, 4, device=device)
        self.still = torch.zeros(count, 5, device=device)
        super().__init__(count, device, seed)
        self.power = self.state[:, 13] ** 2
        self.advance = replayed(self.fly, self.state, self.working)

    def fresh(self):
        state = torch.zeros(self.count, 17, device=self.device)
        state[:, 2:3] = self.goal + self.around(5.0)
        state[:, 5:6] = self.around(2.0)
        state[:, 6] = 1
        state[:, 13:] = self.hover**0.5
        return state

    def fly(self, state, command):
        for _ in range(self.physics_steps):
            state = rk4(lambda now: self.physics.motion(now, command, self.working, self.still), state, self.dt)
            state = with_unit_attitude(state)
        return state

    def sees(self):
        power = (self.power - self.hover) / self.power_range
        return torch.stack([(self.state[:, 2] - self.goal) / 5, self.state[:, 5] / 2, power], dim=1)

    def restart(self, rows):
        super().restart(rows)
        self.power = torch.where(rows, self.hover, self.power)

    def move(self, action):
        power = (self.hover + self.power_range * action[:, 0]).clamp(0, 1)
        change = power - self.power
        self.power = power
        self.state = self.advance(self.state, power[:, None].expand(-1, 4))
        off, climb = self.state[:, 2] - self.goal, self.state[:, 5]
        failed = self.state[:, 2] <= 0
        cost = off.abs().clamp(max=10) + 0.1 * climb.abs() + 2 * change.abs()
        return -(cost + self.crash * failed) / 5, failed


TASKS = {"slide": Slide, "height": HoldHeight}
