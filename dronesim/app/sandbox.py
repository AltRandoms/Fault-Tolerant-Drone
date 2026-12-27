import math
from itertools import takewhile

import torch

from dronesim.app.settings import MOTORS, SETTINGS, cleaned
from dronesim.engine.damage import MOST_HOVER_POWER, HoverPower
from dronesim.engine.drone import Drone, Failure, Start
from dronesim.engine.landing import MAX_TILT, describe_landing, landing_problems, touchdown
from dronesim.engine.quick_drone import axes_of, fly_quick
from dronesim.engine.sensors import Sensors
from dronesim.engine.terrain import GAP, REACH, Piece, Terrain
from dronesim.engine.typical_drone import (
    CLIMB_LOSS,
    PROPELLER_DRAG,
    PROPELLER_INERTIA,
    SIDE_DRAG_AREA,
    TOP_DRAG_AREA,
    TWIST_PER_THRUST,
    describe_power,
    max_motor_speed,
    motor_places,
    motor_thrust,
    spin_drag,
    spin_inertia,
    tilt_inertia,
)
from dronesim.engine.wear import NEVER, Wear, breaking_points, remaining_lift
from dronesim.engine.wind import Wind
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.pilots.recovery import staged_recovery
from dronesim.pilots.route import Route
from dronesim.spotter.flights import DT, EVERY, Recorder
from dronesim.spotter.watch import watch

MOST_FRAMES = 4000
PRACTICED = ("mass", "lift", "size", "front", "air", "airflow", "delay", "mode", "control_delay")
USUAL = {item.key: item.default for item in SETTINGS if item.key in PRACTICED}


def starting_attitude(lean_side, lean_forward):
    side, forward = math.radians(lean_side) / 2, -math.radians(lean_forward) / 2
    return (
        math.cos(side) * math.cos(forward),
        math.cos(side) * math.sin(forward),
        math.sin(side) * math.cos(forward),
        -math.sin(side) * math.sin(forward),
    )


def lean_of(axes):
    return math.degrees(math.acos(max(-1.0, min(1.0, axes[2][2]))))


def can_recover(failure):
    return len(failure.motors) == 1 or failure.motors in ((0, 2), (1, 3))


def wear_of(values):
    start = tuple(values[f"{motor}_wear"] / 100 for motor in MOTORS)
    quits = values["quits"] == "On"
    return Wear(start, values["wear_speed"], breaking_points(int(values["luck"]), start) if quits else NEVER)


def quit_times(flight, failure, wear):
    times = [None if math.isinf(moment) else moment for moment in failure.times]
    for motor, point in enumerate(wear.breaking):
        worn_out = next((time for time, ages in zip(flight.time, flight.wear) if ages[motor] >= point), None)
        if worn_out is not None and (times[motor] is None or worn_out < times[motor]):
            times[motor] = worn_out
    end = flight.time[-1] if flight.impact_time is None else flight.impact_time
    return [None if time is None or time > end else time for time in times]


def failure_steps(times):
    moments = sorted({time for time in times if time is not None})
    lost = [tuple(motor for motor in range(4) if times[motor] is not None and times[motor] <= moment) for moment in moments]
    return [Failure(motors, moment) for motors, moment in zip(lost, moments)]


def foreseen(failure, duration):
    steps = failure_steps([time if time <= duration else None for time in failure.times])
    return list(takewhile(can_recover, steps))


def describe_damage(drone, strengths, lost):
    if not lost:
        return ""
    if len(lost) == 4:
        return " After the failure, no motors are left."
    left = [0.0 if motor in lost else part for motor, part in enumerate(strengths)]
    needed = HoverPower([drone]).needed(torch.tensor([left], dtype=torch.float64)).item()
    if math.isinf(needed):
        return " After the failure, the motors that are left can't keep it balanced."
    if needed > 1:
        return " After the failure, the motors that are left can't hold it up."
    note = f" After the failure, it needs at least {100 * needed:.0f}% power to hover."
    return note + (" That's too damaged, so it should land." if needed > MOST_HOVER_POWER else "")


def describe_lift(values, flight, lost, drone):
    strengths = [remaining_lift(age) for age in flight.wear[-1]]
    average = values["lift"] * sum(strengths) / 4
    note = describe_power(values["mass"], average) + describe_damage(drone, strengths, lost)
    if max(flight.wear[-1]) == 0:
        return note
    names = ("front right", "front left", "back left", "back right")
    order = (1, 0, 2, 3)
    ages = ", ".join(f"{names[motor]} {100 * flight.wear[-1][motor]:.0f}%" for motor in order)
    return f"Wear at the end: {ages}. {note}"


def spotted(rows, times):
    chances, alarms = watch(rows)
    ticks = [min(len(chances) - 1, int(time / (DT * EVERY) + 1e-6)) for time in times]
    return {"chances": [[round(chance, 3) for chance in chances[tick]] for tick in ticks], "alarms": alarms}


def ground_of(values):
    pieces = tuple(Piece(*piece) for piece in values["ground_pieces"])
    return Terrain(values["ground"], values["ground_height"], values["ground_size"], int(values["ground_seed"]), pieces)


def describe_ground(values):
    return describe_land(ground_of(cleaned(values)))


def describe_land(ground):
    heights = [] if ground.flat else [round(1000 * height) for row in ground.rows for height in row]
    return {"heights": heights, "gap": GAP, "reach": REACH, "steepest": MAX_TILT, "gentle": ground.gentle_share(MAX_TILT)}


def run(values):
    values = cleaned(values)
    ground = ground_of(values)

    def lifted(place):
        side, forward, height, *others = place
        return (side, forward, height + ground.height_at(side, forward), *others)

    mass, size, air = values["mass"], values["size"] / 1000, values["air"]
    drone = Drone(
        mass=mass,
        motor_places=motor_places(size, values["front"] / 100),
        max_motor_thrust=motor_thrust(values["lift"]),
        max_motor_speed=max_motor_speed(values["lift"]),
        motor_delay=values["delay"],
        twist_per_thrust=TWIST_PER_THRUST,
        propeller_inertia=PROPELLER_INERTIA,
        inertia=(tilt_inertia(mass, size), tilt_inertia(mass, size), spin_inertia(mass, size)),
        drag_areas=tuple(air * area for area in (SIDE_DRAG_AREA, SIDE_DRAG_AREA, TOP_DRAG_AREA)),
        climb_loss=CLIMB_LOSS * values["airflow"],
        propeller_drag=PROPELLER_DRAG * values["airflow"],
        spin_drag=tuple(air * drag for drag in spin_drag(size)),
    )
    start = Start(
        position=lifted((values["start_side"], values["start_forward"], values["height"])),
        attitude=starting_attitude(values["lean_side"], values["lean_forward"]),
        turning=(0, 0, values["spin"] * 2 * math.pi),
    )
    points = [lifted(area) for area in values["route"]] or [start.position]
    broken = tuple(index for index, motor in enumerate(MOTORS) if values[f"{motor}_state"] == "Breaks")
    failure = Failure(broken, tuple(values[f"{MOTORS[motor]}_time"] for motor in broken))
    wear = wear_of(values)
    wind = Wind(
        values["wind"],
        values["wind_way"],
        values["gustiness"],
        int(values["wind_seed"]),
        values["sudden"],
        values["sudden_time"],
    )
    land = values["goal"] == "Land"
    delay = values["control_delay"] / 1000
    realism = {"sensors": Sensors(values["sensor_error"], 1), "control_delay": delay}
    travel = values["facing"] == "Where it flies"
    told = values["mode"] == "Autopilot" and values["told"] == "Told which motor"

    def fly(heard):
        route = Route(points, land, ground)
        if heard:
            steer = staged_recovery(drone, route, heard, values["notice"], land=land, control_delay=delay, face_travel=travel)
        elif values["mode"] == "Autopilot":
            steer = pid_autopilot(drone, route, land=land, face_travel=travel).steer
        else:
            power = [values[motor] / 100 for motor in MOTORS]
            steer = lambda time, state: power
        recorder = Recorder(steer)
        flight = fly_quick(drone, start, recorder, values["duration"], failure, wear=wear, wind=wind, ground=ground, **realism)
        return flight, quit_times(flight, failure, wear), route.reached, recorder.rows

    heard = foreseen(failure, values["duration"]) if told else []
    flight, times, reached, rows = fly(heard)
    happened = [guess for guess, step in takewhile(lambda pair: pair[0] == pair[1], zip(heard, failure_steps(times)))]
    if happened != heard:
        heard = happened
        flight, times, reached, rows = fly(heard)
    while told:
        steps = failure_steps(times)
        if len(steps) <= len(heard) or not can_recover(steps[len(heard)]):
            break
        heard = steps[: len(heard) + 1]
        flight, times, reached, rows = fly(heard)
    lost = tuple(motor for motor in range(4) if times[motor] is not None)
    note = describe_lift(values, flight, lost, drone)
    if told and lost and not heard:
        note += " The recovery autopilot can't handle this failure, so the ordinary one keeps flying."
    elif told and len(failure_steps(times)) > len(heard):
        note += " The recovery autopilot can't handle the later failure."

    every = max(1, math.ceil((len(flight.time) - 1) / MOST_FRAMES))
    ages = flight.wear[::every]
    states, powers = flight.states[::every], flight.powers[::every]
    axes = [axes_of(*state[6:10]) for state in states]
    result = {
        "time": flight.time[::every],
        "side": [state[0] for state in states],
        "forward": [state[1] for state in states],
        "height": [state[2] - ground.height_at(*state[:2]) for state in states],
        "altitude": [state[2] for state in states],
        "sideSpeed": [math.hypot(state[3], state[4]) for state in states],
        "upSpeed": [state[5] for state in states],
        "tilt": [lean_of(rows) for rows in axes],
        "axes": axes,
        "spin": [state[12] / (2 * math.pi) for state in states],
        "power": powers,
        "failed": list(lost),
        "failedAt": times,
        "effort": [
            [lift / remaining_lift(age) for lift, age in zip(lifts, now)]
            for lifts, now in zip(powers, ages)
        ],
        "wear": flight.wear[-1],
        "ages": [[round(age, 3) for age in now] for now in ages] if max(flight.wear[-1]) > 0 else None,
        "wind": [air[:3] for air in flight.wind[::every]],
        "spotter": {
            **spotted(rows, flight.time[::every]),
            "practiced": all(values[key] == usual for key, usual in USUAL.items()),
        },
        "impactTime": flight.impact_time,
        "impactSpeed": None,
        "slope": None,
        "normal": (0, 0, 1),
        "power_note": note,
        "problems": [],
        "reached": [],
        "outcome": "Still flying",
    }
    if values["mode"] == "Autopilot" and values["route"]:
        result["reached"] = reached
    if flight.impact:
        normal = ground.normal_at(*flight.impact[:2])
        impact, facing = torch.tensor([flight.impact], dtype=torch.float64), torch.tensor([normal], dtype=torch.float64)
        slope = ground.steepness_at(*flight.impact[:2])
        measured = [*touchdown(impact, facing)[0].tolist(), slope, touchdown(impact)[0, 2].item()]
        result["normal"], result["slope"] = normal, slope
        result["impactSpeed"] = math.hypot(*flight.impact[3:6])
        result["outcome"] = describe_landing(*measured)
        result["problems"] = landing_problems(*measured)
    return result
