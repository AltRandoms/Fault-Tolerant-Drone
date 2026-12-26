from dataclasses import dataclass

import torch

from dronesim.engine import rk4
from dronesim.engine.checks import check_flight
from dronesim.engine.propellers import sideways_lift
from dronesim.engine.typical_drone import HOVER_DRAFT

GRAVITY = 9.81
AIR_DENSITY = 1.225
STEADY_DESCENT = 0.005
RIGHT_MOTORS = (0, 3)
LEFT_MOTORS = (1, 2)


@dataclass(frozen=True)
class Drone:
    mass: float = 1.0
    max_motor_thrust: float = 9.81
    motor_delay: float = 0.03
    max_motor_speed: float = 700.0
    climb_loss: float = 0.0
    hover_draft: float = HOVER_DRAFT
    propeller_drag: float = 0.0
    motor_offset: float = 0.113
    tilt_inertia: float = 0.01
    top_drag_area: float = 0.033
    side_drag_area: float = 0.015
    tilt_drag: float = 0.0015


@dataclass(frozen=True)
class Start:
    side: float = 0.0
    height: float = 10.0
    side_speed: float = 0.0
    up_speed: float = 0.0
    tilt: float = 0.0
    tilt_speed: float = 0.0


@dataclass(frozen=True)
class Failure:
    motors: tuple = ()
    time: float = 0.0


@dataclass(frozen=True)
class Flight:
    time: torch.Tensor
    side: torch.Tensor
    height: torch.Tensor
    side_speed: torch.Tensor
    up_speed: torch.Tensor
    tilt: torch.Tensor
    tilt_speed: torch.Tensor
    motor_power: torch.Tensor
    impact: torch.Tensor
    impact_time: torch.Tensor


class FlatPhysics:
    def __init__(self, drones, device="cpu"):
        def column(name):
            values = [getattr(drone, name) for drone in drones]
            return torch.tensor(values, dtype=torch.float64, device=device)

        self.mass = column("mass")
        self.max_motor_thrust = column("max_motor_thrust")
        self.motor_offset = column("motor_offset")
        self.tilt_inertia = column("tilt_inertia")
        self.top_drag_area = column("top_drag_area")
        self.side_drag_area = column("side_drag_area")
        self.tilt_drag = column("tilt_drag")
        self.max_motor_speed = column("max_motor_speed")[:, None]
        self.climb_loss = column("climb_loss")[:, None]
        self.hover_draft = column("hover_draft")[:, None]
        self.propeller_drag = column("propeller_drag")
        self.motor_delay = column("motor_delay")[:, None]
        self.instant = self.motor_delay == 0

    def motor_speed(self, state, command):
        return torch.where(self.instant, command.clamp(0, 1).sqrt(), state[:, 6:])

    def motion(self, state, command, working):
        side_speed, up_speed, tilt, tilt_speed = state[:, 2:6].unbind(dim=1)
        motor_speed = self.motor_speed(state, command)
        sine, cosine = tilt.sin(), tilt.cos()

        along_body = side_speed * cosine - up_speed * sine
        through_body = side_speed * sine + up_speed * cosine
        side = (self.motor_offset * tilt_speed)[:, None]
        upward = through_body[:, None] + torch.cat([-side, side, side, -side], dim=1)
        turning = motor_speed * self.max_motor_speed * working
        upward = torch.maximum(upward, -STEADY_DESCENT * turning)
        motor_thrust = motor_speed**2 * working * self.max_motor_thrust[:, None]
        motor_thrust = motor_thrust - self.climb_loss * turning * upward
        across = along_body[:, None] ** 2
        motor_thrust = motor_thrust + sideways_lift(self.climb_loss, self.hover_draft, turning, across)
        right = motor_thrust[:, RIGHT_MOTORS].sum(dim=1)
        left = motor_thrust[:, LEFT_MOTORS].sum(dim=1)

        air = 0.5 * AIR_DENSITY * torch.hypot(side_speed, up_speed)
        drag_along = -air * self.side_drag_area * along_body
        drag_along = drag_along - self.propeller_drag * turning.sum(dim=1) * along_body
        drag_through = -air * self.top_drag_area * through_body

        push = left + right + drag_through
        side_force = push * sine + drag_along * cosine
        up_force = push * cosine - drag_along * sine - self.mass * GRAVITY
        twist = (left - right) * self.motor_offset - self.tilt_drag * tilt_speed

        delay = torch.where(self.instant, 1.0, self.motor_delay)
        motor_change = (command.clamp(0, 1).sqrt() - motor_speed) / delay * working
        body_change = torch.stack(
            [
                side_speed,
                up_speed,
                side_force / self.mass,
                up_force / self.mass,
                tilt_speed,
                twist / self.tilt_inertia,
            ],
            dim=1,
        )
        return torch.cat([body_change, motor_change], dim=1)


def fly(drones, starts, control, duration, failures=None, dt=0.005, step=rk4, device="cpu"):
    failures = failures or [Failure()] * len(drones)
    check_flight(drones, [start.height for start in starts], dt, failures)

    physics = FlatPhysics(drones, device)
    fields = ("side", "height", "side_speed", "up_speed", "tilt", "tilt_speed")
    body = [[getattr(start, field) for field in fields] for start in starts]
    state = torch.zeros(len(drones), 10, dtype=torch.float64, device=device)
    state[:, :6] = torch.tensor(body, dtype=torch.float64, device=device)

    def working_motors(time):
        working = torch.ones(len(drones), 4, dtype=torch.float64, device=device)
        for index, failure in enumerate(failures):
            if time >= failure.time - 1e-9:
                working[index, list(failure.motors)] = 0
        return working

    working = working_motors(0.0)
    command = control(0.0, state)
    state[:, 6:] = command.clamp(0, 1).sqrt() * working
    landed = torch.zeros(len(drones), dtype=torch.bool, device=device)
    impact = torch.full((len(drones), 6), float("nan"), dtype=torch.float64, device=device)
    impact_time = torch.full_like(physics.mass, float("nan"))
    states = [state]
    powers = [state[:, 6:] ** 2]
    step_count = round(duration / dt)

    for index in range(step_count):
        moved = step(lambda current: physics.motion(current, command, working), state, dt)
        touching = ~landed & (moved[:, 1] <= 0)
        fraction = state[:, 1] / (state[:, 1] - moved[:, 1])
        crossing = state + fraction[:, None] * (moved - state)
        impact = torch.where(touching[:, None], crossing[:, :6], impact)
        impact_time = torch.where(touching, (index + fraction) * dt, impact_time)

        resting = torch.zeros_like(state)
        resting[:, 0] = torch.where(touching, crossing[:, 0], state[:, 0])
        resting[:, 4] = torch.where(touching, crossing[:, 4], state[:, 4])
        landed = landed | touching
        state = torch.where(landed[:, None], resting, moved)

        now = (index + 1) * dt
        working = working_motors(now) * ~landed[:, None]
        state = torch.cat([state[:, :6], state[:, 6:] * working], dim=1)
        command = control(now, state)
        motor_speed = physics.motor_speed(state, command) * working
        state = torch.cat([state[:, :6], motor_speed], dim=1)
        states.append(state)
        powers.append(motor_speed**2)

    history = torch.stack(states)
    return Flight(
        time=torch.arange(step_count + 1, dtype=torch.float64, device=device) * dt,
        side=history[:, :, 0],
        height=history[:, :, 1],
        side_speed=history[:, :, 2],
        up_speed=history[:, :, 3],
        tilt=history[:, :, 4],
        tilt_speed=history[:, :, 5],
        motor_power=torch.stack(powers),
        impact=impact,
        impact_time=impact_time,
    )
