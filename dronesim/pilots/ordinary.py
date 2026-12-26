import math

import torch

from dronesim.engine.quick_drone import axes_of, for_batch
from dronesim.engine.drone import GRAVITY
from dronesim.pilots.route import as_route

SIDE_PULL, SIDE_BRAKE = 1.0, 1.8
WIND_GUESS_RATE, WIND_GUESS_LIMIT = 3.0, 8.0
HEIGHT_PULL, HEIGHT_BRAKE, HEIGHT_MEMORY = 4.0, 4.0, 2.0
MEMORY_RANGE, MEMORY_SPEED, MEMORY_LIMIT = 3.0, 0.2, 7.0
MAX_LEAN = math.tan(math.radians(35))
TILT_PULL, TILT_BRAKE, TILT_MEMORY = 100.0, 16.0, 200.0
TILT_MEMORY_LIMIT = 60.0
TILT_MEMORY_RANGE = 0.5
LANDING_SPEED, TOUCHDOWN_SPEED, SLOWING = 2.5, 0.6, 0.4
WAIT_BELOW, WAIT_SPEED = 3.0, 0.7
TURN_PULL, TURN_BRAKE = 2.25, 3.0
FACING_PULL, FACING_BRAKE, FACING_SPEED, FACING_PUSH, FACING_RANGE = 2.0, 4.0, 2.5, 5.0, 1.5


def motor_mix(drone):
    x = [place[0] for place in drone.motor_places]
    y = [place[1] for place in drone.motor_places]
    twist = [-spin * drone.twist_per_thrust for spin in drone.motor_spins]
    effects = torch.tensor([[1] * 4, y, [-value for value in x], twist], dtype=torch.float64)
    return torch.linalg.inv(effects).tolist()


def landing_speed(height):
    return -max(TOUCHDOWN_SPEED, min(LANDING_SPEED, SLOWING * height))


def turn_left_to(wanted, heading):
    return (wanted - heading + math.pi) % (2 * math.pi) - math.pi


def pid_autopilot(drone, target, dt=0.005, land=False, face_travel=False):
    route = as_route(target, land)
    mix = motor_mix(drone)
    inertia_x, inertia_y, inertia_z = drone.inertia
    pulls = (SIDE_PULL, SIDE_PULL, HEIGHT_PULL)
    brakes = (SIDE_BRAKE, SIDE_BRAKE, HEIGHT_BRAKE)
    memory = [0.0, 0.0, 0.0]
    tilt_memory = [0.0, 0.0]
    expected = [0.0, 0.0]
    speeds = [0.0] * 4
    aim, descending, facing = [0.0, 0.0, 0.0], False, 0.0
    catch_up = 1 - math.exp(-dt / drone.motor_delay) if drone.motor_delay else 1.0

    def guess_wind(velocity, axes, motors):
        lift = sum(speed**2 for speed in speeds) * drone.max_motor_thrust / drone.mass
        lift -= memory[2] / max(0.5, axes[2][2])
        for axis in range(2):
            surprise = velocity[axis] - expected[axis]
            push = -memory[axis] + WIND_GUESS_RATE**2 * surprise * dt
            push = max(-WIND_GUESS_LIMIT, min(WIND_GUESS_LIMIT, push))
            expected[axis] += (lift * axes[axis][2] + push + 2 * WIND_GUESS_RATE * surprise) * dt
            memory[axis] = -push
        for index, power in enumerate(motors):
            speeds[index] += catch_up * (math.sqrt(power) - speeds[index])

    def steer(time, state):
        nonlocal descending, facing
        point = route.follow(time, state)
        if time == 0:
            descending, facing = False, 0.0
            memory[:] = [0.0, 0.0, 0.0]
            expected[:] = state[3:5]
            tilt_memory[:] = [0.0, 0.0]
        aim[:2] = point[:2]
        if not descending:
            descending = land and route.landing
            aim[2] = state[2] if descending else point[2]
        above = aim[2] - route.ground.height_at(*state[:2])
        sliding = above < WAIT_BELOW and math.hypot(state[3], state[4]) > WAIT_SPEED
        climb = landing_speed(above) if descending and not sliding else 0.0
        aim[2] += climb * dt
        position, velocity, turning = state[0:3], state[3:6], state[10:13]
        axes = axes_of(*state[6:10])

        push = []
        for axis in range(3):
            error = aim[axis] - position[axis]
            speed = velocity[axis] - (climb if axis == 2 else 0.0)
            if axis == 2 and abs(error) < MEMORY_RANGE and abs(speed) < MEMORY_SPEED:
                learned = memory[2] + HEIGHT_MEMORY * error * dt
                memory[2] = max(-MEMORY_LIMIT, min(MEMORY_LIMIT, learned))
            push.append(pulls[axis] * error - brakes[axis] * speed + memory[axis])

        upward = max(0.3 * GRAVITY, GRAVITY + push[2])
        needed = max(0.3 * GRAVITY, upward - memory[2])
        limit = MAX_LEAN * needed / max(MAX_LEAN * needed, math.hypot(push[0], push[1]))
        wanted = (push[0] * limit, push[1] * limit, needed)
        ahead, across, above = (
            sum(axes[row][column] * wanted[row] for row in range(3)) for column in range(3)
        )
        flat = max(1e-9, math.hypot(ahead, across))
        lean = math.atan2(flat, above)
        heading = math.atan2(axes[1][0], axes[0][0])

        p, q, r = turning
        lean_x, lean_y = -lean * across / flat, lean * ahead / flat
        if lean < TILT_MEMORY_RANGE:
            for axis, error in enumerate((lean_x, lean_y)):
                change = TILT_MEMORY * error * dt
                limit = TILT_MEMORY_LIMIT
                tilt_memory[axis] = max(-limit, min(limit, tilt_memory[axis] + change))
        turn_x = TILT_PULL * lean_x - TILT_BRAKE * p + tilt_memory[0]
        turn_y = TILT_PULL * lean_y - TILT_BRAKE * q + tilt_memory[1]
        if face_travel:
            ahead_x, ahead_y = aim[0] - position[0], aim[1] - position[1]
            if math.hypot(ahead_x, ahead_y) > FACING_RANGE:
                facing = math.atan2(-ahead_x, ahead_y)
            speed = FACING_PULL * turn_left_to(facing, heading)
            turn_z = FACING_BRAKE * (max(-FACING_SPEED, min(FACING_SPEED, speed)) - r)
            turn_z = max(-FACING_PUSH, min(FACING_PUSH, turn_z))
        else:
            turn_z = -TURN_PULL * heading - TURN_BRAKE * r
        request = (
            drone.mass * upward / max(0.5, axes[2][2]),
            inertia_x * turn_x + (inertia_z - inertia_y) * q * r,
            inertia_y * turn_y + (inertia_x - inertia_z) * p * r,
            inertia_z * turn_z + (inertia_y - inertia_x) * p * q,
        )
        lift = [row[0] * request[0] for row in mix]
        turn = [sum(part * want for part, want in zip(row[1:], request[1:])) for row in mix]
        room = [(drone.max_motor_thrust - part) / up for part, up in zip(turn, lift) if up > 0]
        share = max(0.0, min(1.0, *room))
        motors = [share * up + part for up, part in zip(lift, turn)]
        motors = [max(0.0, min(1.0, thrust / drone.max_motor_thrust)) for thrust in motors]
        if time == 0:
            speeds[:] = [math.sqrt(power) for power in motors]
        guess_wind(velocity, axes, motors)
        return motors

    return for_batch(steer, remembers=True)
