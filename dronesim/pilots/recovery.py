import math
from bisect import bisect_left, bisect_right
from dataclasses import replace
from functools import lru_cache

import numpy as np

from dronesim.engine.checks import delay_steps
from dronesim.engine.quick_steps import for_batch, motor_target, step
from dronesim.engine.drone import GRAVITY
from dronesim.pilots.ordinary import landing_speed, pid_autopilot
from dronesim.pilots.route import as_route
from dronesim.engine.quick_drone import axes_of, make_motion, with_unit_attitude

SPIN_STEP = 2.0
FASTEST_SPIN = 40.0
THIRD_MOTOR_SHARE = 0.4
LEAN_COST, TURN_COST, CLIMB_COST, POWER_COST = 10.0, 0.1, 5.0, 1.0
SIDE_PULL, SIDE_BRAKE, SIDE_MEMORY = 0.5, 1.0, 0.1
SIDE_RANGE, SIDE_SPEED, SIDE_WAIT, SIDE_LIMIT = 6.0, 0.3, 1.0, 2.5
MAX_LEAN = math.tan(math.radians(20))
HEIGHT_PULL = 1.0
MAX_CLIMB, MAX_DESCENT = 1.5, 3.0
CAUGHT_SPIN, CAUGHT_SPEED = 0.9, 0.5
TRUST_IN_READING = 0.3
MEMORY_GAIN, MEMORY_LIMIT = 0.5, 0.5


SMALLEST_DELAY = 0.01


def slope(function, values, nudge=1e-6):
    columns = []
    for index in range(len(values)):
        change = np.zeros(len(values))
        change[index] = nudge
        columns.append((function(values + change) - function(values - change)) / (2 * nudge))
    return np.stack(columns, axis=1)


def after_one_step(matrix):
    total = term = np.eye(len(matrix))
    for power in range(1, 19):
        term = term @ matrix / power
        total = total + term
    return total


class SpinModel:
    def __init__(self, drone, failed):
        self.motion = make_motion(replace(drone, motor_delay=max(drone.motor_delay, SMALLEST_DELAY)))
        self.working = [motor for motor in range(4) if motor not in failed]
        self.pair = [motor for motor in self.working if (motor + 2) % 4 in self.working]
        self.on = [1 if motor in self.working else 0 for motor in range(4)]
        self.hover = drone.mass * GRAVITY / drone.max_motor_thrust

    def full_change(self, state, command, spin):
        speeds, target = [0.0] * 4, [0.0] * 4
        for motor, speed, power in zip(self.working, state[5:].tolist(), command.tolist()):
            speeds[motor], target[motor] = speed, max(0.0, min(1.0, power)) ** 0.5
        p, q = state[:2].tolist()
        return self.motion([0.0] * 6 + [1.0, 0.0, 0.0, 0.0, p, q, spin, *speeds], target, self.on)

    def change(self, state, command, spin):
        change = self.full_change(state, command, spin)
        p, q, lean_x, lean_y = state[:4].tolist()
        up = math.sqrt(1 - lean_x**2 - lean_y**2)
        climb = change[3] * lean_x + change[4] * lean_y + (change[5] + GRAVITY) * up - GRAVITY
        motors = [change[13 + motor] for motor in self.working]
        return np.array(
            [change[10], change[11], lean_y * spin - up * q, up * p - lean_x * spin, climb, *motors]
        )

    def balance(self, spin, guess):
        pair = [self.working.index(motor) for motor in self.pair]
        others = [index for index in range(len(self.working)) if index not in pair]

        def errors(values):
            command = values[2:]
            change = self.change(self.steady(values, spin), np.maximum(command, 1e-9), spin)
            shares = [command[index] - THIRD_MOTOR_SHARE * command[pair].mean() for index in others]
            return np.concatenate(
                [
                    1e3 * change[[0, 1, 4]] / [50, 50, 10],
                    2 * values[:2],
                    [command[pair[0]] - command[pair[1]], *shares],
                    30 * np.maximum(0.02 - command, 0),
                ]
            )

        values = guess
        for _ in range(30):
            move = np.linalg.lstsq(slope(errors, values), -errors(values), rcond=None)[0]
            values = values + move * min(1.0, 0.15 / max(1e-12, np.abs(move).max()))
            values = np.concatenate([np.clip(values[:2], -0.6, 0.6), np.clip(values[2:], 1e-4, 3)])
            if np.abs(move).max() < 1e-8:
                break
        return values

    def steady(self, values, spin):
        lean = values[:2]
        turning = lean * spin / math.sqrt(1 - lean @ lean)
        return np.concatenate([turning, lean, [0.0], np.sqrt(np.maximum(values[2:], 1e-9))])

    def linearize(self, state, command, spin):
        a = slope(lambda values: self.change(values, command, spin), state)
        b = slope(lambda values: self.change(state, values, spin), command)
        return a, b, self.change(state, command, spin) - a @ state


@lru_cache(maxsize=64)
def plan_spin_up(drone, failed, dt):
    model = SpinModel(drone, failed)
    way = sum(drone.motor_spins[motor] for motor in failed) / len(failed)
    hover = [model.hover / 2 if motor in model.pair else 0.02 for motor in model.working]
    guess = level = np.array([0.0, 0.0, *hover])
    points = []
    for index in range(round(FASTEST_SPIN / SPIN_STEP), -1, -1):
        spin = way * index * SPIN_STEP
        found = model.balance(spin, guess)
        state, command = model.steady(found, spin), found[2:]
        off_balance = np.abs(model.change(state, command, spin)[:5]).max()
        if off_balance < 0.5 and np.hypot(*found[:2]) < 0.25:
            guess = found
        else:
            state, command = model.steady(level, spin), level[2:]
        faster = model.full_change(state, command, spin)[12] * way
        points.append((state, command, *model.linearize(state, command, spin), np.array(faster)))
    points.reverse()

    def at(spin):
        place = min(spin / SPIN_STEP, len(points) - 1.001)
        low, part = int(place), place - int(place)
        return [a * (1 - part) + b * part for a, b in zip(points[low], points[low + 1])]

    spins = [0.0]
    while len(spins) < 1200:
        faster = float(at(spins[-1])[5])
        if faster < 0.5:
            break
        spins.append(spins[-1] + faster * dt)

    size, inputs = points[0][3].shape
    weights = np.array([TURN_COST] * 2 + [LEAN_COST] * 2 + [CLIMB_COST] + [0.0] * inputs)

    def prepare(spin):
        state, command, a, b, constant, _ = at(spin)
        block = np.zeros((size + 1 + inputs, size + 1 + inputs))
        block[:size, :size], block[:size, size], block[:size, size + 1 :] = a, constant, b
        block = after_one_step(block * dt)
        a, b = block[: size + 1, : size + 1], block[: size + 1, size + 1 :]
        aim = np.hstack([np.eye(size), -state[:, None]])
        effort = np.diag(POWER_COST + 100 * np.maximum(0, 0.05 - command) / 0.05)
        return command, a, b, aim.T @ (weights[:, None] * aim), effort

    def look_back(future, a, b, cost, effort):
        gain = np.linalg.solve(effort + b.T @ future @ b, b.T @ future @ a)
        left = a - b @ gain
        future = cost + gain.T @ effort @ gain + left.T @ future @ left
        return gain, (future + future.T) / 2

    future = np.zeros((size + 1, size + 1))
    _, *steady = prepare(spins[-1])
    for _ in range(600):
        gain, future = look_back(future, *steady)
    plan = []
    for spin in reversed(spins):
        command, *moment = prepare(spin)
        gain, future = look_back(future, *moment)
        plan.append((command.tolist(), gain.tolist()))
    return model.working, model.pair, way, spins, plan[::-1]


class Forecast:
    def __init__(self, drone, failure, dt, control_delay):
        self.motion, self.dt = make_motion(drone), dt
        self.on = [0 if motor in failure.motors else 1 for motor in range(4)]
        self.waiting = delay_steps(control_delay, dt)
        self.forget()

    def forget(self):
        self.sent, self.last = [], None

    def ahead(self, state, command):
        targets = [motor_target(power) for power in command]
        return with_unit_attitude(step(lambda now: self.motion(now, targets, self.on), state, self.dt))

    def improve(self, state):
        if self.last is not None:
            expected = self.ahead(self.last, self.sent[0])
            same_way = sum(a * b for a, b in zip(expected[6:10], state[6:10])) >= 0
            facing = expected[6:10] if same_way else [-part for part in expected[6:10]]
            guess = [*state[:6], *facing, *expected[10:13], *state[13:]]
            trust = TRUST_IN_READING
            state = with_unit_attitude([trust * a + (1 - trust) * b for a, b in zip(state, guess)])
        self.last = state
        for command in self.sent[1:]:
            state = self.ahead(state, command)
        return state

    def remember(self, command):
        self.sent = [*(self.sent or [command] * self.waiting), command][-self.waiting - 1 :]


def recovery_autopilot(drone, target, failure, notice_delay=0.0, dt=0.005, land=False, control_delay=0.0, face_travel=False):
    route = as_route(target, land)
    ordinary = pid_autopilot(drone, route, dt, land, face_travel)
    if not failure.motors:
        return ordinary
    working, pair, way, spins, plan = plan_spin_up(drone, failure.motors, dt)
    shed = 1.0 if len(working) == 2 else 0.5
    memory = waited = 0.0
    side_memory = [0.0, 0.0]
    aim, spot, caught = None, None, False
    forecast = Forecast(drone, failure, dt, control_delay)

    def steer(time, state):
        nonlocal memory, waited, aim, spot, caught
        if time == 0:
            memory = waited = 0.0
            aim, spot, caught = None, None, False
            forecast.forget()
            side_memory[:] = [0.0, 0.0]
        if time < failure.time + notice_delay - 1e-9:
            command = ordinary.steer(time, state)
            forecast.remember(command)
            return command
        state = forecast.improve(state)
        x, y, z, vx, vy, vz = state[:6]
        axes = axes_of(*state[6:10])
        commands, gains = plan[min(bisect_left(spins, state[12] * way), len(spins) - 1)]

        point = route.follow(time, state)
        if land and spot is None:
            near = math.hypot(point[0] - x, point[1] - y) < SIDE_RANGE
            spot = point if near else (x + vx, y + vy, z)
        goal = spot or point
        misses = (goal[0] - x, goal[1] - y)
        waited = waited + dt if math.hypot(vx, vy) < SIDE_SPEED else 0.0
        if math.hypot(*misses) < SIDE_RANGE and waited > SIDE_WAIT:
            for axis, miss in enumerate(misses):
                change = SIDE_MEMORY * miss * dt
                side_memory[axis] = max(-SIDE_LIMIT, min(SIDE_LIMIT, side_memory[axis] + change))
        push_x = SIDE_PULL * misses[0] - SIDE_BRAKE * vx + side_memory[0]
        push_y = SIDE_PULL * misses[1] - SIDE_BRAKE * vy + side_memory[1]
        limit = min(1.0, MAX_LEAN * GRAVITY / max(1e-9, math.hypot(push_x, push_y)))
        wanted = (push_x * limit, push_y * limit, GRAVITY)
        ahead, across, above = (
            sum(axes[row][column] * wanted[row] for row in range(3)) for column in range(3)
        )
        flat = math.hypot(ahead, across)
        lean = math.atan2(flat, above) / max(1e-9, flat)

        if aim is None or not land:
            aim = z if land else point[2]
        if land and not caught and state[12] * way > CAUGHT_SPIN * spins[-1] and vz > -CAUGHT_SPEED:
            aim, caught = z, True
        sinking = landing_speed(aim) if caught else 0.0
        aim += sinking * dt
        error = aim - z
        if abs(error) < 1:
            memory = max(-MEMORY_LIMIT, min(MEMORY_LIMIT, memory + MEMORY_GAIN * error * dt))
        climb = max(-MAX_DESCENT, min(MAX_CLIMB, sinking + HEIGHT_PULL * error + memory))

        speeds = [state[13 + motor] for motor in working]
        current = [state[10], state[11], ahead * lean, across * lean, vz - climb, *speeds, 1.0]
        power = [0.0] * 4
        for motor, command, row in zip(working, commands, gains):
            power[motor] = command - sum(gain * value for gain, value in zip(row, current))
        excess = shed * max(0.0, max(power[motor] for motor in pair) - 1)
        for motor in pair:
            power[motor] -= excess
        command = [max(0.0, min(1.0, value)) for value in power]
        forecast.remember(command)
        return command

    return for_batch(steer, remembers=True)


def staged_recovery(drone, target, failures, notice_delay=0.0, **options):
    route = as_route(target, options.get("land", False))
    pilots = [recovery_autopilot(drone, route, failure, notice_delay, **options).steer for failure in failures]
    starts = [0.0, *(failure.time + notice_delay - 1e-9 for failure in failures[1:])]

    def steer(time, state):
        return pilots[bisect_right(starts, time) - 1](time, state)

    return steer
