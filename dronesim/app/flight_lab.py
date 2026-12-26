import math

import torch

from dronesim.engine.damage import MOST_HOVER_POWER, HoverPower
from dronesim.app.drone_sliders import AIRFLOW_SLIDER, AIR_SLIDER, LIFT_SLIDER, MASS_SLIDER, SIZE_SLIDER
from dronesim.app.lab import Areas, Choice, Lab, Slider
from dronesim.engine.landing import describe_landing, landing_problems, touchdown
from dronesim.engine.sensors import Sensors
from dronesim.engine.typical_drone import (
    CLIMB_LOSS,
    FRONT_SHARE,
    MOTOR_DELAY,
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
from dronesim.engine.drone import Drone, Failure, Start
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.engine.quick_drone import axes_of, fly_quick
from dronesim.pilots.recovery import staged_recovery
from dronesim.pilots.route import Route

MOTORS = ("front_right", "front_left", "back_left", "back_right")
MOTOR_NAMES = tuple(name.replace("_", " ").capitalize() for name in MOTORS)
MOST_FRAMES = 4000

PILOT = ("mode", "Autopilot")
HANDS = ("mode", "Fixed power")
TOLD = ("told", "Told which motor")
QUITS = ("quits", "On")

SETTINGS = (
    MASS_SLIDER,
    LIFT_SLIDER,
    SIZE_SLIDER,
    Slider("front", "Weight carried by the front", 40, 65, 1, round(FRONT_SHARE * 100), "%"),
    AIR_SLIDER,
    AIRFLOW_SLIDER,
    Slider("delay", "Motor delay", 0, 0.3, 0.01, MOTOR_DELAY, "s", "Drone", PILOT),
    Slider("start_side", "Starting side", -20, 20, 0.1, 0, "m", "Start"),
    Slider("start_forward", "Starting forward", -20, 20, 0.1, 0, "m", "Start"),
    Slider("height", "Starting height", 1, 30, 0.1, 10, "m", "Start"),
    Slider("lean_side", "Lean sideways (right is positive)", -180, 180, 5, 0, "°", "Start"),
    Slider("lean_forward", "Lean forward", -90, 90, 5, 0, "°", "Start"),
    Slider("spin", "Spin (counterclockwise is positive)", -5, 5, 0.1, 0, "turns/s", "Start"),
    Choice("mode", "Control", ("Autopilot", "Fixed power"), "Autopilot", "Flying"),
    Choice("goal", "Autopilot's goal", ("Stay in the air", "Land"), "Stay in the air", "Flying", PILOT),
    Choice("facing", "Faces", ("Where it flies", "Straight ahead"), "Where it flies", "Flying", PILOT),
    Slider("duration", "Flight length", 5, 60, 1, 20, "s", "Flying"),
    Areas("route", "Route", ((-20, 20), (-20, 20), (1, 30), (0.5, 6)), 12, only_when=PILOT),
    Slider("front_left", "Front left motor", 0, 100, 0.5, 50, "%", "Flying", HANDS),
    Slider("front_right", "Front right motor", 0, 100, 0.5, 50, "%", "Flying", HANDS),
    Slider("back_left", "Back left motor", 0, 100, 0.5, 40, "%", "Flying", HANDS),
    Slider("back_right", "Back right motor", 0, 100, 0.5, 40, "%", "Flying", HANDS),
    *(
        Choice(f"{motor}_state", f"{name} motor", ("Works", "Breaks"), "Works", "Failure")
        for motor, name in zip(MOTORS, MOTOR_NAMES)
    ),
    *(
        Slider(f"{motor}_time", f"{name} breaks at", 0, 60, 0.01, 2, "s", "Failure", (f"{motor}_state", "Breaks"))
        for motor, name in zip(MOTORS, MOTOR_NAMES)
    ),
    Choice("told", "Autopilot after a failure", ("Not told", "Told which motor"), "Not told", "Failure", PILOT),
    Slider("notice", "Time to notice the failure", 0, 1, 0.01, 0, "s", "Failure", TOLD),
    Slider("control_delay", "Control delay", 0, 50, 5, 10, "ms", "Sensors and delay", PILOT),
    Slider("sensor_error", "Sensor error", 0, 5, 0.5, 1, "× typical", "Sensors and delay", PILOT),
    Slider("wind", "Wind speed, 10 m up", 0, 20, 0.5, 0, "m/s", "Wind"),
    Slider("sudden", "Sudden 2-second gust", 0, 20, 0.5, 0, "m/s extra", "Wind"),
    Slider("sudden_time", "Sudden gust starts", 0, 30, 0.1, 2, "s", "Wind", only_above_zero=("sudden",)),
    Slider(
        "wind_way",
        "Pushes toward (0 is forward, 90 is right)",
        *(0, 355, 5, 90, "°", "Wind"),
        only_above_zero=("wind", "sudden"),
        wraps=True,
    ),
    Slider("gustiness", "Strength of natural gusts", 0, 3, 0.5, 1, "× typical", "Wind", only_above_zero=("wind",)),
    Slider("wind_seed", "Gust pattern number", 1, 100, 1, 1, "", "Wind", only_above_zero=("gustiness",)),
    Slider("wear_speed", "Wear speed, until a motor fails", 0, 50, 1, 0, "hours per second", "Wear"),
    *(
        Slider(f"{motor}_wear", f"{name} wear at the start", 0, 95, 1, 0, "%", "Wear")
        for motor, name in zip(MOTORS, MOTOR_NAMES)
    ),
    Choice("quits", "Worn motors can fail", ("On", "Off"), "On", "Wear"),
    Slider("luck", "Random seed", 1, 100, 1, 1, "", "Wear", QUITS),
)



def breaking(*motors):
    return {f"{motor}_state": "Breaks" for motor in motors}


TOLD_PILOT = {"told": "Told which motor"}
OPPOSITE = breaking("front_right", "back_left")
LOOP = [[-8, 6, 8, 2], [0, 14, 12, 2], [9, 5, 6, 2], [0, 0, 10, 1]]

PRESETS = {
    "Fly a route": {"route": LOOP},
    "Hover": {},
    "Start tilted": {"lean_side": 60, "lean_forward": 45},
    "Land": {"goal": "Land"},
    "Lose one motor": breaking("front_left"),
    "Lose two opposite": OPPOSITE,
    "Lose one side": breaking("front_left", "back_left"),
    "Lose every motor": breaking(*MOTORS),
    "Recover from one": {**breaking("front_left"), **TOLD_PILOT},
    "Recover from two": {**OPPOSITE, **TOLD_PILOT, "lift": 500},
    "Recover on a route": {
        **breaking("front_left"),
        **TOLD_PILOT,
        "route": LOOP,
        "front_left_time": 4,
        "duration": 40,
    },
    "Land on two motors": {**OPPOSITE, **TOLD_PILOT, "goal": "Land", "route": [[10, 8, 14, 2]]},
    "Calm day": {"wind": 1.5},
    "Windy day": {"wind": 8},
    "Sudden gust": {"wind": 3, "sudden": 12},
    "Recover in wind": {**breaking("front_left"), **TOLD_PILOT, "wind": 8},
    "One weak motor": {"front_left_wear": 95, "quits": "Off", "route": [[4, 4, 10, 1]]},
    "Wear out": {"front_left_wear": 80, "wear_speed": 3, "luck": 7},
    "Turn on the spot": {
        "mode": "Fixed power",
        "front": 50,
        "front_left": 50,
        "back_right": 50,
        "front_right": 40,
        "back_left": 40,
    },
    "Spinning top": {
        **OPPOSITE,
        "mode": "Fixed power",
        "front": 50,
        "front_right_time": 0,
        "back_left_time": 0,
        "front_left": 98,
        "back_right": 98,
    },
}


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


def simulate(values):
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
        position=(values["start_side"], values["start_forward"], values["height"]),
        attitude=starting_attitude(values["lean_side"], values["lean_forward"]),
        turning=(0, 0, values["spin"] * 2 * math.pi),
    )
    points = values["route"] or [start.position]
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
        route = Route(points, land)
        if heard:
            steer = staged_recovery(drone, route, heard, values["notice"], land=land, control_delay=delay, face_travel=travel)
        elif values["mode"] == "Autopilot":
            steer = pid_autopilot(drone, route, land=land, face_travel=travel).steer
        else:
            power = [values[motor] / 100 for motor in MOTORS]
            steer = lambda time, state: power
        flight = fly_quick(drone, start, steer, values["duration"], failure, wear=wear, wind=wind, **realism)
        return flight, quit_times(flight, failure, wear), route.reached

    heard = []
    flight, times, reached = fly(heard)
    while told:
        steps = failure_steps(times)
        if len(steps) <= len(heard) or not can_recover(steps[len(heard)]):
            break
        heard = steps[: len(heard) + 1]
        flight, times, reached = fly(heard)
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
        "height": [state[2] for state in states],
        "sideSpeed": [math.hypot(state[3], state[4]) for state in states],
        "upSpeed": [state[5] for state in states],
        "tilt": [lean_of(rows) for rows in axes],
        "axes": axes,
        "spin": [state[12] / (2 * math.pi) for state in states],
        "power": powers,
        "failed": list(lost),
        "failedAt": times,
        "failureTime": min((time for time in times if time is not None), default=0.0),
        "effort": [
            [lift / remaining_lift(age) for lift, age in zip(lifts, now)]
            for lifts, now in zip(powers, ages)
        ],
        "wear": flight.wear[-1],
        "ages": [[round(age, 3) for age in now] for now in ages] if max(flight.wear[-1]) > 0 else None,
        "wind": [air[:3] for air in flight.wind[::every]],
        "impactTime": flight.impact_time,
        "impactSpeed": None,
        "power_note": note,
        "problems": [],
        "reached": [],
        "outcome": "Still flying",
    }
    if values["mode"] == "Autopilot" and values["route"]:
        result["reached"] = reached
    if flight.impact:
        measured = touchdown(torch.tensor([flight.impact], dtype=torch.float64))[0].tolist()
        result["impactSpeed"] = math.hypot(*flight.impact[3:6])
        result["outcome"] = describe_landing(*measured)
        result["problems"] = landing_problems(*measured)
    return result


LAB = Lab("three_d", "3D flight", SETTINGS, simulate, PRESETS)
