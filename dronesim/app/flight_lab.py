import math

import torch

from dronesim.engine.damage import MOST_HOVER_POWER, HoverPower
from dronesim.app.drone_sliders import AIRFLOW_SLIDER, AIR_SLIDER, LIFT_SLIDER, MASS_SLIDER, SIZE_SLIDER
from dronesim.app.lab import Choice, Lab, Slider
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
from dronesim.pilots.recovery import recovery_autopilot

FAILURES = {
    "None": (),
    "Front left": (1,),
    "Back left": (2,),
    "Two opposite": (0, 2),
    "Both left motors": (1, 2),
}

WORN = {
    "Every motor": (0, 1, 2, 3),
    "Front left": (1,),
    "Front right": (0,),
    "Back left": (2,),
    "Back right": (3,),
}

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
    Slider("height", "Starting height", 1, 30, 0.5, 10, "m", "Start"),
    Slider("lean_side", "Lean sideways (right is positive)", -180, 180, 5, 0, "°", "Start"),
    Slider("lean_forward", "Lean forward", -90, 90, 5, 0, "°", "Start"),
    Slider("spin", "Spin (counterclockwise is positive)", -5, 5, 0.1, 0, "turns/s", "Start"),
    Choice("mode", "Control", ("Autopilot", "Fixed power"), "Autopilot", "Flying"),
    Choice("goal", "Autopilot's goal", ("Stay in the air", "Land"), "Stay in the air", "Flying", PILOT),
    Slider("target_height", "Target height", 1, 30, 0.5, 10, "m", "Flying", PILOT),
    Slider("target_side", "Target sideways", -15, 15, 0.5, 4, "m", "Flying", PILOT),
    Slider("target_forward", "Target forward", -15, 15, 0.5, 4, "m", "Flying", PILOT),
    Slider("front_left", "Front left motor", 0, 100, 0.5, 50, "%", "Flying", HANDS),
    Slider("front_right", "Front right motor", 0, 100, 0.5, 50, "%", "Flying", HANDS),
    Slider("back_left", "Back left motor", 0, 100, 0.5, 40, "%", "Flying", HANDS),
    Slider("back_right", "Back right motor", 0, 100, 0.5, 40, "%", "Flying", HANDS),
    Choice("failure", "Motors that fail", tuple(FAILURES), "None", "Failure"),
    Slider("failure_time", "Failure time", 0, 6, 0.1, 2, "s", "Failure"),
    Choice("told", "Autopilot after a failure", ("Not told", "Told which motor"), "Not told", "Failure", PILOT),
    Slider("notice", "Time to notice the failure", 0, 1, 0.01, 0, "s", "Failure", TOLD),
    Slider("control_delay", "Control delay", 0, 50, 5, 10, "ms", "Sensors and delay", PILOT),
    Slider("sensor_error", "Sensor error", 0, 5, 0.5, 1, "× typical", "Sensors and delay", PILOT),
    Slider("wind", "Wind speed, 10 m up", 0, 20, 0.5, 0, "m/s", "Wind"),
    Slider("sudden", "Sudden 2-second gust", 0, 20, 0.5, 0, "m/s extra", "Wind"),
    Slider("sudden_time", "Sudden gust starts", 0, 6, 0.1, 2, "s", "Wind", only_above_zero=("sudden",)),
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
    Slider("worn", "Wear at the start", 0, 95, 1, 0, "%", "Wear"),
    Choice("worn_motor", "Motors worn at the start", tuple(WORN), "Every motor", "Wear"),
    Choice("quits", "Worn motors can fail", ("On", "Off"), "On", "Wear"),
    Slider("luck", "Random seed", 1, 100, 1, 1, "", "Wear", QUITS),
)

STAY = {"target_side": 0, "target_forward": 0}
SPINNING_TOP = {
    "mode": "Fixed power",
    "front": 50,
    "failure": "Two opposite",
    "failure_time": 0,
    "front_left": 98,
    "back_right": 98,
}

PRESETS = {
    "Fly to a target": {},
    "Start tilted": {**STAY, "lean_side": 60, "lean_forward": 45},
    "Turn on the spot": {
        "mode": "Fixed power",
        "front": 50,
        "front_left": 50,
        "back_right": 50,
        "front_right": 40,
        "back_left": 40,
    },
    "Lose one motor": {**STAY, "failure": "Front left"},
    "Lose two opposite": {**STAY, "failure": "Two opposite"},
    "Recover from one": {**STAY, "failure": "Front left", "told": "Told which motor"},
    "Recover from two": {**STAY, "failure": "Two opposite", "told": "Told which motor", "lift": 500},
    "Land": {**STAY, "goal": "Land"},
    "Land on two motors": {
        **STAY,
        "goal": "Land",
        "failure": "Two opposite",
        "told": "Told which motor",
    },
    "Calm day": {**STAY, "wind": 1.5},
    "Windy day": {**STAY, "wind": 8},
    "Sudden gust": {**STAY, "wind": 3, "sudden": 12},
    "Recover in wind": {**STAY, "wind": 8, "failure": "Front left", "told": "Told which motor"},
    "One weak motor": {"worn": 95, "worn_motor": "Front left", "quits": "Off"},
    "Wear out": {**STAY, "worn": 80, "worn_motor": "Front left", "wear_speed": 3, "luck": 7},
    "Lose one side": {**STAY, "failure": "Both left motors"},
    "Spinning top": SPINNING_TOP,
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
    start = tuple(values["worn"] / 100 * (motor in WORN[values["worn_motor"]]) for motor in range(4))
    quits = values["quits"] == "On"
    return Wear(start, values["wear_speed"], breaking_points(int(values["luck"]), start) if quits else NEVER)


def quit_times(flight, failure, wear):
    times = [failure.time if motor in failure.motors else None for motor in range(4)]
    for motor, point in enumerate(wear.breaking):
        worn_out = next((time for time, ages in zip(flight.time, flight.wear) if ages[motor] >= point), None)
        if worn_out is not None and (times[motor] is None or worn_out < times[motor]):
            times[motor] = worn_out
    landing = math.inf if flight.impact_time is None else flight.impact_time
    return [None if time is None or time > landing else time for time in times]


def first_failure(times):
    first = min((time for time in times if time is not None), default=0.0)
    return Failure(tuple(motor for motor in range(4) if times[motor] == first), first)


def describe_damage(drone, strengths, lost):
    if not lost:
        return ""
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
        position=(0, 0, values["height"]),
        attitude=starting_attitude(values["lean_side"], values["lean_forward"]),
        turning=(0, 0, values["spin"] * 2 * math.pi),
    )
    target = (values["target_side"], values["target_forward"], values["target_height"])
    failure = Failure(FAILURES[values["failure"]], values["failure_time"])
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
    told = values["mode"] == "Autopilot" and values["told"] == "Told which motor"

    def fly(heard):
        if can_recover(heard):
            steer = recovery_autopilot(drone, target, heard, values["notice"], land=land, control_delay=delay).steer
        elif values["mode"] == "Autopilot":
            steer = pid_autopilot(drone, target, land=land).steer
        else:
            names = ("front_right", "front_left", "back_left", "back_right")
            power = [values[name] / 100 for name in names]
            steer = lambda time, state: power
        duration = 20 if land and values["mode"] == "Autopilot" else 8
        flight = fly_quick(drone, start, steer, duration, failure, wear=wear, wind=wind, **realism)
        return flight, quit_times(flight, failure, wear)

    flight, times = fly(Failure())
    heard = first_failure(times)
    if told and can_recover(heard):
        flight, times = fly(heard)
    lost = tuple(motor for motor in range(4) if times[motor] is not None)
    note = describe_lift(values, flight, lost, drone)
    if told and lost and not can_recover(heard):
        note += " The recovery autopilot can't handle this failure, so the ordinary one keeps flying."

    states = flight.states
    axes = [axes_of(*state[6:10]) for state in states]
    result = {
        "time": flight.time,
        "side": [state[0] for state in states],
        "forward": [state[1] for state in states],
        "height": [state[2] for state in states],
        "sideSpeed": [math.hypot(state[3], state[4]) for state in states],
        "upSpeed": [state[5] for state in states],
        "tilt": [lean_of(rows) for rows in axes],
        "axes": axes,
        "spin": [state[12] / (2 * math.pi) for state in states],
        "power": flight.powers,
        "failed": list(lost),
        "failedAt": times,
        "failureTime": first_failure(times).time,
        "effort": [
            [lift / remaining_lift(age) for lift, age in zip(lifts, ages)]
            for lifts, ages in zip(flight.powers, flight.wear)
        ],
        "wear": flight.wear[-1],
        "ages": [[round(age, 3) for age in ages] for ages in flight.wear] if max(flight.wear[-1]) > 0 else None,
        "wind": [air[:3] for air in flight.wind],
        "impactTime": flight.impact_time,
        "impactSpeed": None,
        "power_note": note,
        "problems": [],
        "outcome": "Still flying",
    }
    if values["mode"] == "Autopilot":
        result["target"] = [target[0], target[2], target[1]]
    if flight.impact:
        measured = touchdown(torch.tensor([flight.impact], dtype=torch.float64))[0].tolist()
        result["impactSpeed"] = math.hypot(*flight.impact[3:6])
        result["outcome"] = describe_landing(*measured)
        result["problems"] = landing_problems(*measured)
    return result


LAB = Lab("three_d", "3D flight", SETTINGS, simulate, PRESETS)
