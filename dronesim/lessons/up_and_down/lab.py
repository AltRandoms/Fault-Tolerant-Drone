from dronesim.app.drone_sliders import AIRFLOW_SLIDER, AIR_SLIDER, LIFT_SLIDER, MASS_SLIDER
from dronesim.app.lab import Choice, Lab, Slider
from dronesim.engine.landing import describe_landing
from dronesim.engine.typical_drone import (
    CLIMB_LOSS,
    MOTOR_DELAY,
    TOP_DRAG_AREA,
    describe_power,
    max_motor_speed,
    motor_thrust,
)
from dronesim.lessons.up_and_down.quick_drone import fly_quick
from dronesim.lessons.up_and_down.drone import Drone

SETTINGS = (
    MASS_SLIDER,
    LIFT_SLIDER,
    AIR_SLIDER,
    AIRFLOW_SLIDER,
    Choice("motor_start", "Motors at the start", ("Already running", "Off"), "Already running"),
    Slider("delay", "Motor delay", 0, 0.5, 0.01, MOTOR_DELAY, "s", "Drone", ("motor_start", "Off")),
    Slider("height", "Starting height", 1, 30, 0.5, 10, "m", "Start"),
    Slider("speed", "Starting speed (up is positive)", -10, 10, 0.5, 0, "m/s", "Start"),
    Slider("power", "Power per motor", 0, 100, 1, 47, "%", "Flying"),
    Choice("motors", "Working motors", ("Four", "Two"), "Four", "Flying"),
)

PRESETS = {
    "Motors off": {"power": 0},
    "Balanced while falling": {"power": 45, "speed": -2, "air": 0},
    "Parachute": {"power": 0, "air": 10},
    "Two motors, full power": {"power": 100, "motors": "Two"},
    "Two motors, 0.95 kg": {"power": 100, "motors": "Two", "mass": 0.95},
    "Strong 1 kg drone": {"power": 27, "mass": 1, "lift": 1000},
}


def simulate(values):
    drone = Drone(
        mass=values["mass"],
        max_motor_thrust=motor_thrust(values["lift"]),
        drag_area=TOP_DRAG_AREA * values["air"],
        motor_delay=values["delay"],
        max_motor_speed=max_motor_speed(values["lift"]),
        climb_loss=CLIMB_LOSS * values["airflow"],
    )
    running = [1, 1, 1, 1] if values["motors"] == "Four" else [1, 0, 1, 0]
    power = [on * values["power"] / 100 for on in running]
    first = [0.0] * 4 if values["motor_start"] == "Off" else power
    steer = lambda time, state: power if time else first
    flight = fly_quick(drone, values["height"], values["speed"], steer, 6)
    count = len(flight.time)
    impact_speed = -flight.impact[1] if flight.impact else None
    return {
        "time": flight.time,
        "side": [0.0] * count,
        "height": [state[0] for state in flight.states],
        "sideSpeed": [0.0] * count,
        "upSpeed": [state[1] for state in flight.states],
        "tilt": [0.0] * count,
        "power": flight.powers,
        "failed": [index for index, on in enumerate(running) if not on],
        "failureTime": 0.0,
        "impactTime": flight.impact_time,
        "impactSpeed": impact_speed,
        "power_note": describe_power(values["mass"], values["lift"], sum(running)),
        "outcome": describe_landing(impact_speed) if flight.impact else "Still flying",
    }


LAB = Lab("up_and_down", "Up and down", SETTINGS, simulate, PRESETS)
