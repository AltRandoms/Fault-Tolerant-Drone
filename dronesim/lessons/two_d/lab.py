import math

from dronesim.lessons.two_d.autopilot import autopilot
from dronesim.app.drone_sliders import AIRFLOW_SLIDER, AIR_SLIDER, LIFT_SLIDER, MASS_SLIDER, SIZE_SLIDER
from dronesim.app.lab import Choice, Lab, Slider
from dronesim.engine.landing import describe_landing
from dronesim.engine.typical_drone import (
    CLIMB_LOSS,
    MOTOR_DELAY,
    PROPELLER_DRAG,
    SIDE_DRAG_AREA,
    TOP_DRAG_AREA,
    describe_power,
    max_motor_speed,
    motor_offset,
    motor_thrust,
    tilt_inertia,
)
from dronesim.lessons.two_d.drone import Drone, Failure, Start
from dronesim.lessons.two_d.quick_drone import fly_quick

FAILURES = {
    "None": (),
    "One left motor": (1,),
    "Two opposite motors": (0, 2),
    "Both left motors": (1, 2),
}

PILOT = ("mode", "Autopilot")
HANDS = ("mode", "Fixed power")

SETTINGS = (
    MASS_SLIDER,
    LIFT_SLIDER,
    SIZE_SLIDER,
    AIR_SLIDER,
    AIRFLOW_SLIDER,
    Slider("delay", "Motor delay", 0, 0.3, 0.01, MOTOR_DELAY, "s", "Drone", PILOT),
    Slider("height", "Starting height", 1, 30, 0.5, 10, "m", "Start"),
    Slider("side_speed", "Sideways speed (right is positive)", -10, 10, 0.5, 0, "m/s", "Start"),
    Slider("tilt", "Tilt (right is positive)", -180, 180, 5, 0, "°", "Start"),
    Choice("mode", "Control", ("Autopilot", "Fixed power"), "Autopilot", "Flying"),
    Slider("target_height", "Target height", 1, 30, 0.5, 10, "m", "Flying", PILOT),
    Slider("target_side", "Target sideways", -15, 15, 0.5, 5, "m", "Flying", PILOT),
    Slider("left", "Left motors", 0, 100, 0.5, 45, "%", "Flying", HANDS),
    Slider("right", "Right motors", 0, 100, 0.5, 45, "%", "Flying", HANDS),
    Choice("failure", "Motors that fail", tuple(FAILURES), "None", "Failure"),
    Slider("failure_time", "Failure time", 0, 6, 0.1, 2, "s", "Failure"),
)

PRESETS = {
    "Fly to a target": {},
    "No one steering": {"mode": "Fixed power", "left": 45.5},
    "Start tilted": {"tilt": 80, "target_side": 0},
    "Slow motors": {"delay": 0.15, "tilt": 30, "target_side": 0},
    "Lose one motor": {"failure": "One left motor", "target_side": 0},
    "Lose two opposite": {"failure": "Two opposite motors", "target_side": 0},
    "Lose one side": {"failure": "Both left motors", "target_side": 0},
    "Strong 1 kg drone": {"mass": 1, "lift": 1000, "size": 320},
}


def simulate(values):
    size = values["size"] / 1000
    drone = Drone(
        mass=values["mass"],
        max_motor_thrust=motor_thrust(values["lift"]),
        motor_offset=motor_offset(size),
        tilt_inertia=tilt_inertia(values["mass"], size),
        motor_delay=values["delay"],
        top_drag_area=TOP_DRAG_AREA * values["air"],
        side_drag_area=SIDE_DRAG_AREA * values["air"],
        tilt_drag=0,
        max_motor_speed=max_motor_speed(values["lift"]),
        climb_loss=CLIMB_LOSS * values["airflow"],
        propeller_drag=PROPELLER_DRAG * values["airflow"],
    )
    start = Start(
        height=values["height"],
        side_speed=values["side_speed"],
        tilt=math.radians(values["tilt"]),
    )
    if values["mode"] == "Autopilot":
        steer = autopilot(drone, values["target_side"], values["target_height"]).steer
    else:
        left, right = values["left"] / 100, values["right"] / 100
        power = [right, left, left, right]
        steer = lambda time, state: power
    failure = Failure(FAILURES[values["failure"]], values["failure_time"])
    flight = fly_quick(drone, start, steer, 8, failure)

    states = flight.states
    result = {
        "time": flight.time,
        "side": [state[0] for state in states],
        "height": [state[1] for state in states],
        "sideSpeed": [state[2] for state in states],
        "upSpeed": [state[3] for state in states],
        "tilt": [math.degrees(state[4]) for state in states],
        "power": flight.powers,
        "failed": list(failure.motors),
        "failureTime": values["failure_time"],
        "impactTime": flight.impact_time,
        "impactSpeed": None,
        "power_note": describe_power(values["mass"], values["lift"], lost=len(failure.motors)),
        "outcome": "Still flying",
    }
    if values["mode"] == "Autopilot":
        result["target"] = [values["target_side"], values["target_height"]]
    if flight.impact:
        side_speed, up_speed, tilt = flight.impact[2:5]
        result["impactSpeed"] = math.hypot(side_speed, up_speed)
        result["outcome"] = describe_landing(-up_speed, side_speed, math.degrees(tilt))
    return result


LAB = Lab("two_d", "2D flight", SETTINGS, simulate, PRESETS)
