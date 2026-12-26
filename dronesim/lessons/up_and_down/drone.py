from dataclasses import dataclass

import torch

from dronesim.engine import rk4
from dronesim.engine.checks import check_flight

GRAVITY = 9.81
AIR_DENSITY = 1.225
STEADY_DESCENT = 0.005


@dataclass(frozen=True)
class Drone:
    mass: float = 1.0
    max_motor_thrust: float = 9.81
    drag_area: float = 0.033
    motor_delay: float = 0.03
    max_motor_speed: float = 700.0
    climb_loss: float = 0.0


@dataclass(frozen=True)
class Flight:
    time: torch.Tensor
    height: torch.Tensor
    speed: torch.Tensor
    motor_power: torch.Tensor
    impact_time: torch.Tensor
    impact_speed: torch.Tensor


class VerticalPhysics:
    def __init__(self, drones, device="cpu"):
        def column(name):
            values = [getattr(drone, name) for drone in drones]
            return torch.tensor(values, dtype=torch.float64, device=device)

        self.mass = column("mass")
        self.max_motor_thrust = column("max_motor_thrust")
        self.drag_area = column("drag_area")
        self.max_motor_speed = column("max_motor_speed")[:, None]
        self.climb_loss = column("climb_loss")[:, None]
        self.motor_delay = column("motor_delay")[:, None]
        self.instant = self.motor_delay == 0

    def motor_speed(self, state, command):
        target = command.clamp(0, 1).sqrt()
        return torch.where(self.instant, target, state[:, 2:])

    def motion(self, state, command):
        speed = state[:, 1]
        motor_speed = self.motor_speed(state, command)
        target = command.clamp(0, 1).sqrt()

        turning = motor_speed * self.max_motor_speed
        upward = torch.maximum(speed[:, None], -STEADY_DESCENT * turning)
        thrust = (motor_speed**2).sum(dim=1) * self.max_motor_thrust
        thrust = thrust - (self.climb_loss * turning * upward).sum(dim=1)
        weight = self.mass * GRAVITY
        drag = -0.5 * AIR_DENSITY * self.drag_area * speed * speed.abs()

        acceleration = (thrust - weight + drag) / self.mass
        delay = torch.where(self.instant, 1.0, self.motor_delay)
        motor_acceleration = (target - motor_speed) / delay
        return torch.cat([speed[:, None], acceleration[:, None], motor_acceleration], dim=1)


def fly(drones, height, speed, control, duration, dt=0.005, step=rk4, device="cpu", hold=True):
    check_flight(drones, height, dt)

    def tensor(values):
        return torch.as_tensor(values, dtype=torch.float64, device=device)

    physics = VerticalPhysics(drones, device)
    position = torch.stack([tensor(height), tensor(speed)], dim=1)
    state = torch.cat([position, torch.zeros(len(drones), 4, dtype=torch.float64, device=device)], dim=1)
    command = control(0.0, state)
    state[:, 2:] = command.clamp(0, 1).sqrt()
    landed = torch.zeros(len(drones), dtype=torch.bool, device=device)
    impact_time = torch.full_like(physics.mass, float("nan"))
    impact_speed = torch.full_like(physics.mass, float("nan"))

    states = [state]
    powers = [state[:, 2:] ** 2]
    step_count = round(duration / dt)

    for index in range(step_count):
        def motion(current):
            return physics.motion(current, command if hold else control(index * dt, current))

        moved = step(motion, state, dt)
        touching = ~landed & (moved[:, 0] <= 0)
        fraction = state[:, 0] / (state[:, 0] - moved[:, 0])
        crossing_speed = state[:, 1] + fraction * (moved[:, 1] - state[:, 1])
        impact_time = torch.where(touching, (index + fraction) * dt, impact_time)
        impact_speed = torch.where(touching, -crossing_speed, impact_speed)
        landed = landed | touching
        state = torch.where(landed[:, None], 0.0, moved)
        command = control((index + 1) * dt, state)
        motor_speed = torch.where(landed[:, None], 0.0, physics.motor_speed(state, command))
        state = torch.cat([state[:, :2], motor_speed], dim=1)
        states.append(state)
        powers.append(motor_speed**2)

    history = torch.stack(states)
    return Flight(
        time=torch.arange(step_count + 1, dtype=torch.float64, device=device) * dt,
        height=history[:, :, 0],
        speed=history[:, :, 1],
        motor_power=torch.stack(powers),
        impact_time=impact_time,
        impact_speed=impact_speed,
    )
