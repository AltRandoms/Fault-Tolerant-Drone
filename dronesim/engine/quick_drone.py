import math
from dataclasses import dataclass

import torch

from dronesim.engine.checks import check_flight, clearances, delay_steps
from dronesim.engine.drone import AIR_DENSITY, GRAVITY, STEADY_DESCENT, Failure, sideways_lift
from dronesim.engine.sensors import Sensors, sense
from dronesim.engine.terrain import FLAT
from dronesim.engine.wear import REAL_TIME, Wear, remaining_lift, wear_per_hour
from dronesim.engine.wind import Wind, wind_at


@dataclass(frozen=True)
class QuickFlight:
    time: list
    states: list
    powers: list
    impact: list
    impact_time: float
    wear: list = None
    wind: list = None


def for_batch(steer, remembers=False):
    def control(time, state):
        if remembers and len(state) > 1:
            raise ValueError("This autopilot has a memory, so it can only fly one drone")
        rows = [steer(time, row) for row in state.tolist()]
        return torch.tensor(rows, dtype=state.dtype, device=state.device)

    control.steer = steer
    return control


def step(motion, state, dt):
    half = dt / 2
    a = motion(state)
    b = motion([value + half * change for value, change in zip(state, a)])
    c = motion([value + half * change for value, change in zip(state, b)])
    d = motion([value + dt * change for value, change in zip(state, c)])
    sixth = dt / 6
    return [v + sixth * (p + 2 * q + 2 * r + s) for v, p, q, r, s in zip(state, a, b, c, d)]


def motor_target(command):
    return max(0.0, min(1.0, command)) ** 0.5


def axes_of(w, x, y, z):
    length = math.sqrt(w * w + x * x + y * y + z * z)
    w, x, y, z = w / length, x / length, y / length, z / length
    return (
        (1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)),
        (2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)),
        (2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)),
    )


def make_motion(drone):
    top = drone.max_motor_speed
    lift_scale = drone.max_motor_thrust / top**2
    propeller = drone.propeller_inertia
    rate = 0 if drone.motor_delay == 0 else 1 / drone.motor_delay
    inertia_x, inertia_y, inertia_z = drone.inertia
    air_x, air_y, air_z = (0.5 * AIR_DENSITY * area for area in drone.drag_areas)
    drag_x, drag_y, drag_z = drone.spin_drag
    motors = [(*place, spin) for place, spin in zip(drone.motor_places, drone.motor_spins)]
    mass, climb_loss, draft = drone.mass, drone.climb_loss, drone.hover_draft
    propeller_drag, twist = drone.propeller_drag, drone.twist_per_thrust
    sqrt = math.sqrt

    def motion(state, target, working, wind=(0.0, 0.0, 0.0, 0.0, 0.0)):
        _, _, _, speed_x, speed_y, speed_z, w, x, y, z, p, q, r = state[:13]
        vx, vy, vz = speed_x - wind[0], speed_y - wind[1], speed_z - wind[2]
        (xx, xy, xz), (yx, yy, yz), (zx, zy, zz) = axes_of(w, x, y, z)

        ahead = xx * vx + yx * vy + zx * vz
        across = xy * vx + yy * vy + zy * vz
        above = xz * vx + yz * vy + zz * vz
        rise_x = zz * (xx * wind[3] + yx * wind[4])
        rise_y = zz * (xy * wind[3] + yy * wind[4])
        roll, pitch = p - rise_y, q + rise_x

        lift = tip_x = tip_y = pulls = momentum = gained = carried = blades_total = 0.0
        motor_change = []
        for (place_x, place_y, spin), speed, goal, on in zip(motors, state[13:], target, working):
            change = (goal - speed) * rate * on
            motor_change.append(change)
            if on:
                through_air = spin * speed * top + r
                blades = abs(through_air)
                pull = lift_scale * through_air * blades
                upward = above + roll * place_y - pitch * place_x
                slowest = -STEADY_DESCENT * blades
                if upward < slowest:
                    upward = slowest
                hub_x, hub_y = ahead - r * place_y, across + r * place_x
                thrust = pull * spin - climb_loss * blades * upward
                thrust += sideways_lift(climb_loss, draft, blades, hub_x * hub_x + hub_y * hub_y)
                blades_total += blades
                lift += thrust
                tip_x += place_y * thrust
                tip_y -= place_x * thrust
                pulls += pull
                momentum += through_air
                gained += spin * change
                carried += propeller

        speed = sqrt(vx * vx + vy * vy + vz * vz)
        sideways = propeller_drag * blades_total
        push_x = -(air_x * speed + sideways) * ahead
        push_y = -(air_y * speed + sideways) * across
        push_z = lift - air_z * speed * above

        turning = sqrt(p * p + q * q + r * r)
        spin_momentum = inertia_z * r + propeller * momentum
        torque_x = tip_x - drag_x * turning * p - (q * spin_momentum - r * inertia_y * q)
        torque_y = tip_y - drag_y * turning * q - (r * inertia_x * p - p * spin_momentum)
        torque_z = (
            -twist * pulls
            - propeller * gained * top
            - drag_z * turning * r
            - (inertia_y - inertia_x) * p * q
        )
        return [
            speed_x,
            speed_y,
            speed_z,
            (xx * push_x + xy * push_y + xz * push_z) / mass,
            (yx * push_x + yy * push_y + yz * push_z) / mass,
            (zx * push_x + zy * push_y + zz * push_z) / mass - GRAVITY,
            0.5 * (-x * p - y * q - z * r),
            0.5 * (w * p + y * r - z * q),
            0.5 * (w * q + z * p - x * r),
            0.5 * (w * r + x * q - y * p),
            torque_x / inertia_x,
            torque_y / inertia_y,
            torque_z / (inertia_z + carried),
            *motor_change,
        ]

    return motion


def with_unit_attitude(state):
    length = math.sqrt(sum(part * part for part in state[6:10]))
    return [*state[:6], *(part / length for part in state[6:10]), *state[10:]]


def fly_quick(
    drone,
    start,
    steer,
    duration,
    failure=Failure(),
    dt=0.005,
    wear=Wear(),
    wind=Wind(),
    sensors=Sensors(),
    control_delay=0.0,
    ground=FLAT,
):
    wear, wind, sensors, ground = wear or Wear(), wind or Wind(), sensors or Sensors(), ground or FLAT
    waiting = delay_steps(control_delay, dt)
    queue = []
    check_flight([drone], clearances([start], [ground]), dt)
    motion = make_motion(drone)
    instant = drone.motor_delay == 0
    failed_from = [moment - 1e-9 for moment in failure.times]
    worn, breaking = list(wear.start), wear.breaking
    fast = wear.hours_per_second * dt
    slow = min(fast, REAL_TIME * dt)

    def working_motors(time):
        return [
            0 if time >= moment or age >= limit else 1
            for moment, age, limit in zip(failed_from, worn, breaking)
        ]

    def motor_targets(index, state):
        commands = list(steer(index * dt, sense(sensors, index, state)))
        queue[:] = [*queue[1:], commands] if queue else [commands] * (waiting + 1)
        return [motor_target(command) * remaining_lift(age) ** 0.5 for command, age in zip(queue[0], worn)]

    def air_during_step(time, state):
        middle = [place + speed * dt / 2 for place, speed in zip(state[:3], state[3:6])]
        middle[2] -= ground.height_at(*middle[:2])
        return wind_at(wind, time + dt / 2, middle)

    working = working_motors(0.0)
    state = [*start.position, *start.velocity, *start.attitude, *start.turning, 0.0, 0.0, 0.0, 0.0]
    target = motor_targets(0, state)
    state[13:] = [goal * on for goal, on in zip(target, working)]
    states = [state]
    powers = [[speed**2 for speed in state[13:]]]
    wear_history = [worn]
    air = air_during_step(0.0, state)
    wind_history = [air]
    impact = impact_time = None
    count = round(duration / dt)

    for index in range(count):
        moved = with_unit_attitude(step(lambda current: motion(current, target, working, air), state, dt))
        above = moved[2] - ground.height_at(*moved[:2])
        if above <= 0:
            before = state[2] - ground.height_at(*state[:2])
            fraction = before / (before - above)
            crossing = with_unit_attitude([a + fraction * (b - a) for a, b in zip(state, moved)])
            impact, impact_time = crossing[:13], (index + fraction) * dt
            resting = [*crossing[:2], ground.height_at(*crossing[:2]), 0.0, 0.0, 0.0, *crossing[6:10], *[0.0] * 7]
            states.extend([resting] * (count - index))
            powers.extend([[0.0] * 4] * (count - index))
            wear_history.extend([worn] * (count - index))
            wind_history.extend(air_during_step(later * dt, resting) for later in range(index + 1, count + 1))
            break
        now = (index + 1) * dt
        if fast:
            aging = fast if all(working) else slow
            worn = [min(1.0, age + aging * wear_per_hour(speed)) for age, speed in zip(worn, moved[13:])]
        working = working_motors(now)
        state = [*moved[:13], *(speed * on for speed, on in zip(moved[13:], working))]
        target = motor_targets(index + 1, state)
        if instant:
            speeds = [goal * on for goal, on in zip(target, working)]
            gained = sum(
                spin * (new - old) for spin, new, old in zip(drone.motor_spins, speeds, state[13:])
            )
            inertia = drone.inertia[2] + drone.propeller_inertia * sum(working)
            state[12] -= drone.propeller_inertia * gained * drone.max_motor_speed / inertia
            state[13:] = speeds
        states.append(state)
        powers.append([speed**2 for speed in state[13:]])
        wear_history.append(worn)
        air = air_during_step(now, state)
        wind_history.append(air)

    times = [index * dt for index in range(count + 1)]
    return QuickFlight(times, states, powers, impact, impact_time, wear_history, wind_history)
