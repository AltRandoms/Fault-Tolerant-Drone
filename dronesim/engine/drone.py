import math
from dataclasses import dataclass

import torch

from dronesim.engine.checks import check_flight, clearances, delay_steps
from dronesim.engine.sensors import Sensors, SensorField
from dronesim.engine.terrain import FLAT, TerrainField
from dronesim.engine.typical_drone import GRAVITY, HOVER_DRAFT
from dronesim.engine.wear import REAL_TIME, Wear, remaining_lift, wear_per_hour
from dronesim.engine.wind import Wind, WindField

AIR_DENSITY = 1.225
STEADY_DESCENT = 0.005


def rk4(motion, state, dt):
    start = motion(state)
    middle = motion(state + dt / 2 * start)
    middle_again = motion(state + dt / 2 * middle)
    end = motion(state + dt * middle_again)
    return state + dt / 6 * (start + 2 * middle + 2 * middle_again + end)


def sideways_lift(climb_loss, draft, blades, across_squared):
    hover_draft = (draft * blades) ** 2
    slowed = (across_squared**2 + 4 * hover_draft**2) ** 0.5 + across_squared + 1e-12
    return climb_loss * blades * (draft * blades - hover_draft * (2 / slowed) ** 0.5)


@dataclass(frozen=True)
class Drone:
    mass: float = 0.78
    motor_places: tuple = ((0.124, 0.124), (-0.124, 0.124), (-0.124, -0.124), (0.124, -0.124))
    motor_spins: tuple = (1, -1, 1, -1)
    max_motor_thrust: float = 4.248
    max_motor_speed: float = 700.0
    motor_delay: float = 0.03
    twist_per_thrust: float = 0.017
    propeller_inertia: float = 2e-5
    inertia: tuple = (0.0068, 0.0068, 0.0125)
    drag_areas: tuple = (0.0083, 0.0083, 0.033)
    climb_loss: float = 2.3e-4
    hover_draft: float = HOVER_DRAFT
    propeller_drag: float = 6e-5
    spin_drag: tuple = (0.8e-4, 0.8e-4, 1.6e-4)


@dataclass(frozen=True)
class Start:
    position: tuple = (0.0, 0.0, 10.0)
    velocity: tuple = (0.0, 0.0, 0.0)
    attitude: tuple = (1.0, 0.0, 0.0, 0.0)
    turning: tuple = (0.0, 0.0, 0.0)


@dataclass(frozen=True)
class Failure:
    motors: tuple = ()
    time: float | tuple = 0.0

    def __post_init__(self):
        if len(set(self.motors)) != len(self.motors) or not set(self.motors) <= {0, 1, 2, 3}:
            raise ValueError("A failure lists each motor once, numbered 0 to 3")
        if isinstance(self.time, tuple) and len(self.time) != len(self.motors):
            raise ValueError("A failure needs one time, or one for each motor")

    @property
    def times(self):
        moments = self.time if isinstance(self.time, tuple) else (self.time,) * len(self.motors)
        planned = dict(zip(self.motors, moments))
        return tuple(planned.get(motor, math.inf) for motor in range(4))


@dataclass(frozen=True)
class Flight:
    time: torch.Tensor
    position: torch.Tensor
    velocity: torch.Tensor
    attitude: torch.Tensor
    turning: torch.Tensor
    motor_speed: torch.Tensor
    motor_power: torch.Tensor
    impact: torch.Tensor
    impact_time: torch.Tensor
    wear: torch.Tensor
    wind: torch.Tensor


def body_axes(attitude):
    w, x, y, z = (attitude / attitude.norm(dim=-1, keepdim=True)).unbind(dim=-1)
    rows = [
        1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
        2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
        2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y),
    ]
    return torch.stack(rows, dim=-1).unflatten(-1, (3, 3))


def cross(a, b):
    ax, ay, az = a.unbind(dim=-1)
    bx, by, bz = b.unbind(dim=-1)
    return torch.stack([ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx], dim=-1)


def with_unit_attitude(state):
    attitude = state[:, 6:10] / state[:, 6:10].norm(dim=1, keepdim=True)
    return torch.cat([state[:, :6], attitude, state[:, 10:]], dim=1)


class FullPhysics:
    def __init__(self, drones, device="cpu", dtype=torch.float64):
        def column(name):
            values = [getattr(drone, name) for drone in drones]
            return torch.tensor(values, dtype=dtype, device=device)

        self.mass = column("mass")[:, None]
        places = column("motor_places")
        self.motor_x, self.motor_y = places[..., 0], places[..., 1]
        self.spins = column("motor_spins")
        self.max_motor_speed = column("max_motor_speed")[:, None]
        self.lift = column("max_motor_thrust")[:, None] / self.max_motor_speed**2
        self.twist_per_thrust = column("twist_per_thrust")[:, None]
        self.propeller_inertia = column("propeller_inertia")
        self.inertia = column("inertia")
        self.drag_areas = column("drag_areas")
        self.climb_loss = column("climb_loss")[:, None]
        self.hover_draft = column("hover_draft")[:, None]
        self.propeller_drag = column("propeller_drag")[:, None]
        self.spin_drag = column("spin_drag")
        self.motor_delay = column("motor_delay")[:, None]
        self.instant = self.motor_delay == 0
        self.gravity = torch.tensor([0, 0, GRAVITY], dtype=dtype, device=device)

    def motor_speed(self, state, command):
        return torch.where(self.instant, command.clamp(0, 1).sqrt(), state[:, 13:])

    def set_motors(self, state, command, working):
        motor_speed = self.motor_speed(state, command) * working
        gained = (self.spins * (motor_speed - state[:, 13:])).sum(dim=1) * self.max_motor_speed[:, 0]
        inertia = self.inertia[:, 2] + self.propeller_inertia * working.sum(dim=1)
        spin = state[:, 12] - self.propeller_inertia * gained / inertia
        return torch.cat([state[:, :12], spin[:, None], motor_speed], dim=1)

    def forces(self, state, command, working, wind=None):
        if wind is None:
            wind = state.new_zeros(len(state), 5)
        velocity, attitude, turning = state[:, 3:6] - wind[:, :3], state[:, 6:10], state[:, 10:13]
        axes = body_axes(attitude)
        rise = axes[:, 2, 2:] * (axes[:, :2, :2].mT @ wind[:, 3:, None])[:, :, 0]
        motor_speed = self.motor_speed(state, command)
        delay = torch.where(self.instant, 1.0, self.motor_delay)
        motor_change = (command.clamp(0, 1).sqrt() - motor_speed) / delay * working

        through_air = self.spins * motor_speed * self.max_motor_speed + turning[:, 2:]
        pull = self.lift * through_air * through_air.abs() * working
        body_velocity = (axes.mT @ velocity[:, :, None])[:, :, 0]
        blades = through_air.abs() * working
        tipping, nodding = turning[:, :1] - rise[:, 1:], turning[:, 1:2] + rise[:, :1]
        upward = body_velocity[:, 2:] + tipping * self.motor_y - nodding * self.motor_x
        upward = torch.maximum(upward, -STEADY_DESCENT * blades)
        ahead = body_velocity[:, :1] - turning[:, 2:] * self.motor_y
        across = body_velocity[:, 1:2] + turning[:, 2:] * self.motor_x
        thrust = pull * self.spins - self.climb_loss * blades * upward
        thrust = thrust + sideways_lift(self.climb_loss, self.hover_draft, blades, ahead**2 + across**2)
        speed = velocity.norm(dim=1, keepdim=True)
        body_force = -0.5 * AIR_DENSITY * self.drag_areas * speed * body_velocity
        sideways = self.propeller_drag * blades.sum(dim=1, keepdim=True) * body_velocity[:, :2]
        lift = thrust.sum(dim=1)
        body_force = torch.cat(
            [body_force[:, :2] - sideways, (body_force[:, 2] + lift)[:, None]], dim=1
        )
        acceleration = (axes @ body_force[:, :, None])[:, :, 0] / self.mass
        acceleration = acceleration - self.gravity

        propeller_momentum = self.propeller_inertia * (through_air * working).sum(dim=1)
        propeller_change = self.propeller_inertia * (
            self.spins * motor_change * self.max_motor_speed * working
        ).sum(dim=1)
        momentum = self.inertia * turning
        momentum = torch.stack([momentum[:, 0], momentum[:, 1], momentum[:, 2] + propeller_momentum], dim=1)
        torque = torch.stack(
            [
                (self.motor_y * thrust).sum(dim=1),
                -(self.motor_x * thrust).sum(dim=1),
                -(self.twist_per_thrust * pull).sum(dim=1) - propeller_change,
            ],
            dim=1,
        )
        torque = torque - self.spin_drag * turning.norm(dim=1, keepdim=True) * turning
        torque = torque - cross(turning, momentum)
        carried = self.propeller_inertia * working.sum(dim=1)
        inertia = torch.stack(
            [self.inertia[:, 0], self.inertia[:, 1], self.inertia[:, 2] + carried], dim=1
        )
        return acceleration, torque / inertia, motor_change

    def motion(self, state, command, working, wind=None):
        acceleration, turning_change, motor_change = self.forces(state, command, working, wind)
        w, x, y, z = state[:, 6:10].unbind(dim=1)
        p, q, r = state[:, 10:13].unbind(dim=1)
        attitude_change = 0.5 * torch.stack(
            [
                -x * p - y * q - z * r,
                w * p + y * r - z * q,
                w * q + z * p - x * r,
                w * r + x * q - y * p,
            ],
            dim=1,
        )
        return torch.cat(
            [state[:, 3:6], acceleration, attitude_change, turning_change, motor_change], dim=1
        )


def fly(
    drones,
    starts,
    control,
    duration,
    failures=None,
    dt=0.005,
    step=rk4,
    device="cpu",
    wears=None,
    winds=None,
    sensors=None,
    control_delay=0.0,
    grounds=None,
):
    count = len(drones)
    failures = [Failure()] * count if failures is None else failures
    wears = [Wear()] * count if wears is None else wears
    winds = [Wind()] * count if winds is None else [wind or Wind() for wind in winds]
    sensors = [Sensors()] * count if sensors is None else [sensor or Sensors() for sensor in sensors]
    grounds = [FLAT] * count if grounds is None else [ground or FLAT for ground in grounds]
    check_flight(drones, clearances(starts, grounds), dt, failures, wears, winds, sensors, grounds)
    land = TerrainField(grounds, device)
    field = WindField(winds, device)
    readings = SensorField(sensors, device)
    waiting = delay_steps(control_delay, dt)
    physics = FullPhysics(drones, device)
    body = [[*start.position, *start.velocity, *start.attitude, *start.turning] for start in starts]
    state = torch.zeros(count, 17, dtype=torch.float64, device=device)
    state[:, :13] = torch.tensor(body, dtype=torch.float64, device=device)
    failure_times = torch.tensor(
        [failure.times for failure in failures], dtype=torch.float64, device=device
    )

    def wear_column(name):
        return torch.tensor([getattr(wear, name) for wear in wears], dtype=torch.float64, device=device)

    wear, breaking = wear_column("start"), wear_column("breaking")
    fast = wear_column("hours_per_second")[:, None] * dt
    slow = fast.clamp(max=REAL_TIME * dt)

    def working_motors(time):
        quit = (time >= failure_times - 1e-9) | (wear >= breaking)
        return (~quit).to(torch.float64)

    def air_during_step(time, state):
        middle = state[:, :3] + state[:, 3:6] * dt / 2
        above = middle[:, 2] - land.height_at(middle)
        return field.at(time + dt / 2, torch.cat([middle[:, :2], above[:, None]], dim=1))

    working = working_motors(0.0)
    queue = [control(0.0, readings.read(0, state)).clamp(0, 1)] * (waiting + 1)
    command = queue[0] * remaining_lift(wear)
    state[:, 13:] = command.clamp(0, 1).sqrt() * working
    landed = torch.zeros(count, dtype=torch.bool, device=device)
    impact = torch.full((count, 13), float("nan"), dtype=torch.float64, device=device)
    impact_time = torch.full((count,), float("nan"), dtype=torch.float64, device=device)
    states = [state]
    powers = [state[:, 13:] ** 2]
    wear_history = [wear]
    wind = air_during_step(0.0, state)
    wind_history = [wind]
    step_count = round(duration / dt)

    for index in range(step_count):
        moved = step(lambda current: physics.motion(current, command, working, wind), state, dt)
        moved = with_unit_attitude(moved)

        above = moved[:, 2] - land.height_at(moved)
        touching = ~landed & (above <= 0)
        if touching.any():
            before = state[:, 2] - land.height_at(state)
            fraction = torch.where(touching, before / (before - above), 0)
            crossing = with_unit_attitude(state + fraction[:, None] * (moved - state))
            impact = torch.where(touching[:, None], crossing[:, :13], impact)
            impact_time = torch.where(touching, (index + fraction) * dt, impact_time)
            resting = torch.zeros_like(state)
            resting[:, :2] = crossing[:, :2]
            resting[:, 2] = land.height_at(crossing)
            resting[:, 6:10] = crossing[:, 6:10]
            moved = torch.where(touching[:, None], resting, moved)
        moved = torch.where(landed[:, None], state, moved)
        landed = landed | touching
        state = moved

        now = (index + 1) * dt
        aging = torch.where(working.all(dim=1, keepdim=True), fast, slow)
        wear = (wear + aging * wear_per_hour(state[:, 13:])).clamp(max=1)
        working = working_motors(now) * ~landed[:, None]
        state = torch.cat([state[:, :13], state[:, 13:] * working], dim=1)
        queue = [*queue[1:], control(now, readings.read(index + 1, state)).clamp(0, 1)]
        command = queue[0] * remaining_lift(wear)
        state = physics.set_motors(state, command, working)
        states.append(state)
        powers.append(state[:, 13:] ** 2)
        wear_history.append(wear)
        wind = air_during_step(now, state)
        wind_history.append(wind)

    history = torch.stack(states)
    return Flight(
        time=torch.arange(step_count + 1, dtype=torch.float64, device=device) * dt,
        position=history[:, :, 0:3],
        velocity=history[:, :, 3:6],
        attitude=history[:, :, 6:10],
        turning=history[:, :, 10:13],
        motor_speed=history[:, :, 13:],
        motor_power=torch.stack(powers),
        impact=impact,
        impact_time=impact_time,
        wear=torch.stack(wear_history),
        wind=torch.stack(wind_history),
    )
