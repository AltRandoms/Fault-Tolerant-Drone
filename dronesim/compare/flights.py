import base64
import math
from bisect import bisect_right

import numpy as np
import torch

from dronesim.compare.policy import SENSES, PolicyPilot
from dronesim.compare.worlds import HeldRoute
from dronesim.engine.drone import Start
from dronesim.engine.landing import landing_problems, touchdown
from dronesim.engine.quick_drone import axes_of, fly_quick
from dronesim.engine.sensors import Sensors
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.pilots.recovery import recovery_autopilot
from dronesim.spotter.flights import TYPICAL
from dronesim.training.exams import BROKEN, EVERY, LAND_WITHIN, MOST_STRAYED, PLACES, SHARES, FailuresExam
from dronesim.training.hover import ARENA, CEILING, Hover

DT = Hover.dt
SECONDS = FailuresExam.longest * Hover.tick
STRIDE = EVERY * Hover.physics_steps
FRAME = STRIDE * DT
FRAMES = round(SECONDS / FRAME)
LAST_SECONDS = 2.0
SENSED = (*SENSES, "Area", "Height")
REPLAY = {"places": PLACES, "shares": SHARES, "numbers": FailuresExam.numbers, "frame": FRAME, "seconds": SECONDS}


def fly(world, seed, pilot, weights=None):
    route = HeldRoute(world)
    sensors, delay, learned = Sensors(1, seed), Hover.tick, None
    if pilot == "ordinary":
        steer = pid_autopilot(TYPICAL, route).steer
    elif pilot == "recovery":
        steer = recovery_autopilot(TYPICAL, route, world.failure, land=world.doomed, control_delay=delay).steer
    else:
        learned = PolicyPilot(weights, route, seed)
        steer, sensors, delay = learned.steer, Sensors(), 0.0
    asked = []

    def watched(time, state):
        command = steer(time, state)
        asked.append(command)
        return command

    flight = fly_quick(TYPICAL, Start(world.start), watched, SECONDS, world.failure, DT, wind=world.wind, sensors=sensors, control_delay=delay, ground=world.ground)
    told = describe(world, flight, route.reached)
    frames = len(told["series"]["Height"])
    told["asked"] = np.round(100 * np.clip(until(asked[::STRIDE], frames), 0, 1).T).astype(int).tolist()
    if learned:
        told["senses"] = {name: np.round(values, 2).tolist() for name, values in zip(SENSED, until(learned.values, frames).T)}
        told["matters"] = {name: np.round(until(values, frames), 3).tolist() for name, values in learned.influence().items()}
    return told


def until(values, frames):
    values = np.asarray(values)[:frames]
    return np.concatenate([values, np.repeat(values[-1:], frames - len(values), axis=0)])


def left_the_arena(states):
    places = np.abs(states[:, :3])
    outside = np.flatnonzero((places[:, :2] > ARENA).any(axis=1) | (states[:, 2] > CEILING))
    return outside[0] * DT if len(outside) else math.inf


def ending(world, flight, states):
    left, down = left_the_arena(states), math.inf if flight.impact_time is None else flight.impact_time
    if left < down:
        return "Left the arena", float(left), []
    if down == math.inf:
        return None, None, []
    impact, spot = torch.tensor([flight.impact], dtype=torch.float64), flight.impact[:2]
    normal = torch.tensor([world.ground.normal_at(*spot)], dtype=torch.float64)
    problems = landing_problems(*touchdown(impact, normal)[0].tolist(), world.ground.steepness_at(*spot), touchdown(impact)[0, 2].item())
    late = world.breaks_at is None or down - world.breaks_at > LAND_WITHIN
    return "Crashed" if problems else "Landed late" if world.doomed and late else "Landed", down, problems


def describe(world, flight, reached):
    states, powers = np.array(flight.states), np.array(flight.powers)
    outcome, ended, problems = ending(world, flight, states)
    reached = [time for time in reached if time is not None and (ended is None or time <= ended)]
    last = FRAMES if ended is None else min(FRAMES, math.ceil(ended / FRAME))
    states, powers = states[::STRIDE], powers[::STRIDE]
    times = np.arange(FRAMES + 1) * FRAME
    goals = np.array([world.areas[min(bisect_right(reached, time), len(world.areas) - 1)] for time in times])
    away = np.linalg.norm(states[:, :3] - goals, axis=1)
    if outcome is None:
        near = (away[times >= SECONDS - LAST_SECONDS] <= MOST_STRAYED).all()
        done = len(reached) == len(world.areas)
        outcome = ("Recovered" if near else "Strayed") if world.failure.motors else "Finished" if done else "Unfinished"
    if world.failure.motors:
        powers[np.ix_(times >= world.breaks_at - 1e-9, world.failure.motors)] = BROKEN
    floor = np.array([world.ground.height_at(*state[:2]) for state in states])
    axes = np.array([axes_of(*state[6:10])[2][2] for state in states])
    series = {
        "Height": states[:, 2] - floor, "Speed": np.linalg.norm(states[:, 3:6], axis=1), "Distance": away,
        "Tilt": np.degrees(np.arccos(axes.clip(-1, 1))), "Spin": states[:, 12] / (2 * math.pi), "Power": 100 * powers.clip(0).sum(axis=1) / 4,
    }
    safe = outcome in ("Landed", "Landed late")
    gap = away[last] if ended is None or outcome == "Left the arena" else np.linalg.norm((states[last, :3] - goals[last])[:2])
    code = -1 if ended is None else -last - 2 if safe else last
    return {
        "outcome": outcome, "ended": ended, "problems": problems, "reached": reached, "away": float(gap),
        "series": {name: np.round(values[: last + 1], 2).tolist() for name, values in series.items()},
        "code": code, "frames": np.hstack([states[:, :3] * PLACES, states[:, 6:10] * SHARES, powers * SHARES, goals * PLACES]),
    }


def packed(flights):
    frames = np.stack([flight.pop("frames") for flight in flights], axis=1)
    numbers = np.concatenate([[flight.pop("code") for flight in flights], frames.ravel()])
    return base64.b64encode(numbers.round().clip(-SHARES, SHARES).astype("<i2").tobytes()).decode()
