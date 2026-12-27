import math

import torch

from dronesim.engine.drone import FullPhysics, body_axes, rk4, with_unit_attitude
from dronesim.engine.sensors import POSITION_ERROR, SPEED_ERROR, TILT_ERROR, TURNING_ERROR, tilted
from dronesim.engine.typical_drone import GRAVITY
from dronesim.engine.wind import Wind, WindField
from dronesim.spotter.flights import TYPICAL
from dronesim.training.replay import replayed
from dronesim.training.tasks import Task

ACCELERATION_ERROR = 0.5
CALM_DAY = 1.5
WIND_LASTS = 600.0
ARENA, CEILING = 20.0, 30.0


class Hover(Task):
    actions, steps = 4, 1000
    dt, physics_steps = 0.005, 2
    tick = dt * physics_steps
    remembered, signals, now = 20, 16, 7
    seen = remembered * signals + now
    known = 28
    far_sight, near_sight = 5.0, 1.0
    power_range = 0.4
    away, moving, turning = 2.0, 2.0, 3.0
    most_tilt = math.radians(60)
    full_reward = 0.1
    home = 10.0

    def __init__(self, count, device, seed, heights=(4.0, 16.0), fixed=False):
        self.heights, self.fixed = heights, fixed
        self.hover = TYPICAL.mass * GRAVITY / (4 * TYPICAL.max_motor_thrust)
        self.physics = FullPhysics([TYPICAL] * count, device, torch.float32)
        self.working = torch.ones(count, 4, device=device)
        ways = torch.rand(count, generator=torch.Generator().manual_seed(seed)).tolist()
        winds = [Wind(CALM_DAY, 360 * way, seed=seed * count + index) for index, way in enumerate(ways)]
        winds = winds[:1] * count if fixed else winds
        self.air = WindField(winds, device, torch.float32)
        super().__init__(count, device, seed)
        spot, self.goal = self.fresh_places()
        self.began = self.fresh_time()
        self.state[:, :3] += spot
        self.waiting = torch.full((count, 4), self.hover, device=device)
        self.memory = self.first_memory()
        self.advance = replayed(self.fly, self.state, self.waiting, self.began)

    def noise(self, columns, size):
        return torch.randn(self.count, columns, device=self.device, generator=self.chance) * size

    def fresh_time(self):
        if self.fixed:
            return torch.zeros(self.count, device=self.device)
        return torch.rand(self.count, device=self.device, generator=self.chance) * WIND_LASTS

    def fresh_goal(self):
        low, high = self.heights
        goal = torch.zeros(self.count, 3, device=self.device)
        goal[:, 2:] = (low + high) / 2 + self.around((high - low) / 2)
        return goal

    def fresh_spot(self):
        if self.fixed:
            return torch.tensor([[0, 0, self.home]], device=self.device).expand(self.count, 3)
        return self.fresh_goal()

    def fresh_places(self):
        spot = self.fresh_spot()
        return spot, spot

    def fresh(self):
        if self.fixed:
            level = torch.zeros(self.count, 17, device=self.device)
            level[:, 6], level[:, 13:] = 1, self.hover**0.5
            return level
        lean, way, heading = self.around(self.most_tilt), self.around(math.pi), self.around(math.pi)
        side, flat = (lean / 2).sin(), (heading / 2).cos()
        x, y, turned = side * way.cos(), side * way.sin(), (heading / 2).sin()
        level = (lean / 2).cos()
        attitude = torch.cat(
            [flat * level, flat * x - turned * y, flat * y + turned * x, turned * level], dim=1
        )
        motors = (self.hover + self.around(0.2, 4)).sqrt()
        return torch.cat(
            [self.around(self.away, 3), self.around(self.moving, 3), attitude, self.around(self.turning, 3), motors], dim=1
        )

    def fly(self, state, command, time):
        for step in range(self.physics_steps):
            middle = state[:, :3] + state[:, 3:6] * self.dt / 2
            wind = self.air.at(time + (step + 0.5) * self.dt, middle)
            state = rk4(lambda now: self.physics.motion(now, command, self.working, wind), state, self.dt)
            state = with_unit_attitude(state)
        return state

    def as_command(self, power):
        return (power - self.hover) / self.power_range

    def reading(self, push):
        attitude = torch.stack(tilted(self.state[:, 6:10].unbind(1), self.noise(3, TILT_ERROR).unbind(1)), dim=1)
        axes = body_axes(attitude)
        velocity = self.state[:, 3:6] + self.noise(3, SPEED_ERROR)
        felt = push + self.noise(3, ACCELERATION_ERROR)
        body = (axes.mT @ torch.stack([velocity, felt], dim=2)).mT.flatten(1)
        turning = self.state[:, 10:13] + self.noise(3, TURNING_ERROR)
        self.place = self.state[:, :3] + self.noise(3, POSITION_ERROR)
        self.axes = axes
        return torch.cat([body[:, :3] / 2, body[:, 3:] / GRAVITY, axes[:, 2], (turning / 3).asinh(), self.as_command(self.waiting)], dim=1)

    def first_memory(self):
        upward = self.state.new_tensor([0, 0, GRAVITY]).expand(self.count, 3)
        return self.reading(upward)[:, None].expand(-1, self.remembered, -1).clone()

    def toward_goal(self, place, axes):
        away = self.goal - place
        off = away.norm(dim=1, keepdim=True)
        views = [away / off.clamp(min=sight) * 2.5 for sight in (self.far_sight, self.near_sight)]
        return (axes.mT @ torch.stack(views, dim=2)).mT.flatten(1)

    def sees(self):
        return torch.cat([self.memory.flatten(1), self.toward_goal(self.place, self.axes), self.place[:, 2:] / 10], dim=1)

    def knows(self):
        axes = body_axes(self.state[:, 6:10])
        air = self.air.at(self.began + self.age * self.tick, self.state[:, :3])[:, :3]
        moving = torch.stack([self.state[:, 3:6] / 2, air / 2], dim=2)
        motors = self.as_command(self.state[:, 13:] ** 2)
        return torch.cat(
            [
                self.toward_goal(self.state[:, :3], axes), (axes.mT @ moving).flatten(1), axes[:, 2],
                self.state[:, 10:13] / 3, motors, self.as_command(self.waiting), self.state[:, 2:3] / 10,
                (self.goal - self.state[:, :3]).norm(dim=1, keepdim=True),
            ],
            dim=1,
        )

    def restart(self, rows):
        super().restart(rows)
        spot, goal = self.fresh_places()
        began = self.fresh_time()
        self.goal = torch.where(rows[:, None], goal, self.goal)
        self.began = torch.where(rows, began, self.began)
        self.state[:, :3] += spot * rows[:, None]
        self.waiting = torch.where(rows[:, None], self.hover, self.waiting)
        kept = self.place, self.axes
        fresh = self.first_memory()
        self.memory = torch.where(rows[:, None, None], fresh, self.memory)
        self.place = torch.where(rows[:, None], self.place, kept[0])
        self.axes = torch.where(rows[:, None, None], self.axes, kept[1])

    def step(self, action):
        outcome = super().step(action)
        anywhere = torch.randint(self.steps, (self.count,), device=self.device, generator=self.chance)
        self.age = torch.where(outcome.failed, anywhere, self.age)
        return outcome

    def off(self):
        return (self.state[:, :3] - self.goal).norm(dim=1)

    def outside(self):
        height = self.state[:, 2]
        return (height <= 0) | (height > CEILING) | (self.state[:, :2].abs() > ARENA).any(dim=1)

    def placed(self, before, off):
        return 0.5 / (1 + 4 * off**2) + 0.5 * (1 - off / 10).clamp(min=0)

    def worth(self, before, power, change):
        turning = 0.02 * self.state[:, 10:13].square().sum(dim=1).clamp(max=20)
        return self.placed(before, self.off()) - turning - self.effort(power, change)

    def effort(self, power, change):
        return 0.1 * self.as_command(power).square().mean(dim=1) + 0.1 * (change / self.power_range).square().mean(dim=1)

    def move(self, action):
        power = (self.hover + self.power_range * action).clamp(0, 1)
        speed, before = self.state[:, 3:6], self.off()
        self.state = self.advance(self.state, self.waiting, self.began + self.age * self.tick)
        change, self.waiting = power - self.waiting, power
        push = (self.state[:, 3:6] - speed) / self.tick
        push = torch.cat([push[:, :2], push[:, 2:] + GRAVITY], dim=1)
        self.memory = torch.cat([self.memory[:, 1:], self.reading(push)[:, None]], dim=1)
        return self.full_reward * self.worth(before, power, change), self.outside()
