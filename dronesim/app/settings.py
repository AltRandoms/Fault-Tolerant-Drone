import math
from dataclasses import dataclass

from dronesim.engine.terrain import KINDS, PIECES
from dronesim.engine.typical_drone import FRONT_SHARE, MASS, MOTOR_DELAY, MOTOR_LIFT, SIZE


@dataclass(frozen=True)
class Slider:
    key: str
    label: str
    low: float
    high: float
    step: float
    default: float
    unit: str = ""
    group: str = "Drone"
    only_when: tuple = ()
    only_above_zero: tuple = ()
    not_when: tuple = ()
    wraps: bool = False

    def clean(self, value):
        value = float(value)
        if not math.isfinite(value):
            raise ValueError(f"{self.label} must be a number")
        return min(self.high, max(self.low, value))

    def describe(self):
        return {**vars(self), "type": "slider"}


@dataclass(frozen=True)
class Choice:
    key: str
    label: str
    options: tuple
    default: str
    group: str = "Drone"
    only_when: tuple = ()
    only_above_zero: tuple = ()
    not_when: tuple = ()

    def clean(self, value):
        if value not in self.options:
            raise ValueError(f"{self.label} has no option called {value}")
        return value

    def describe(self):
        return {**vars(self), "type": "choice"}


@dataclass(frozen=True)
class Areas:
    key: str
    label: str
    limits: tuple
    most: int
    default: tuple = ()
    group: str = "Route"
    only_when: tuple = ()
    only_above_zero: tuple = ()
    not_when: tuple = ()

    def clean(self, value):
        if not isinstance(value, (list, tuple)) or len(value) > self.most:
            raise ValueError(f"{self.label} must be a list of up to {self.most} areas")
        return [self.clean_area(area) for area in value]

    def clean_area(self, area):
        if not isinstance(area, (list, tuple)) or len(area) != len(self.limits):
            raise ValueError(f"Each area needs {len(self.limits)} numbers")
        numbers = [float(number) for number in area]
        if not all(map(math.isfinite, numbers)):
            raise ValueError("Each area needs real numbers")
        return [min(high, max(low, number)) for number, (low, high) in zip(numbers, self.limits)]

    def describe(self):
        return {**vars(self), "type": "areas"}


@dataclass(frozen=True)
class Pieces:
    key: str
    label: str
    options: tuple
    limits: tuple
    most: int
    default: tuple = ()
    group: str = "Terrain"
    only_when: tuple = ()
    only_above_zero: tuple = ()
    not_when: tuple = ()

    def clean(self, value):
        if not isinstance(value, (list, tuple)) or len(value) > self.most:
            raise ValueError(f"{self.label} must be a list of up to {self.most} shapes")
        return [self.clean_piece(piece) for piece in value]

    def clean_piece(self, piece):
        if not isinstance(piece, (list, tuple)) or len(piece) != 1 + len(self.limits):
            raise ValueError(f"Each shape needs a kind and {len(self.limits)} numbers")
        kind, numbers = piece[0], [float(number) for number in piece[1:]]
        if kind not in self.options:
            raise ValueError(f"There is no shape called {kind}")
        if not all(map(math.isfinite, numbers)):
            raise ValueError("Each shape needs real numbers")
        numbers[-1] %= 360
        return [kind, *(min(high, max(low, number)) for number, (low, high) in zip(numbers, self.limits))]

    def describe(self):
        return {**vars(self), "type": "pieces"}


MOTORS = ("front_right", "front_left", "back_left", "back_right")
MOTOR_NAMES = tuple(name.replace("_", " ").capitalize() for name in MOTORS)

PILOT = ("mode", "Autopilot")
HANDS = ("mode", "Fixed power")
TOLD = ("told", "Told which motor")
QUITS = ("quits", "On")
FLAT = ("ground", "Flat")

SETTINGS = (
    Slider("mass", "Mass", 0.2, 3, 0.01, MASS, "kg"),
    Slider("lift", "Motor strength, each", 50, 1500, 1, MOTOR_LIFT * 1000, "g of lift"),
    Slider("size", "Size, motor to opposite motor", 200, 600, 10, SIZE * 1000, "mm"),
    Slider("front", "Weight carried by the front", 40, 65, 1, round(FRONT_SHARE * 100), "%"),
    Slider("air", "Air resistance on the body", 0, 10, 0.5, 1, "× normal"),
    Slider("airflow", "Propeller airflow effects", 0, 2, 0.5, 1, "× normal"),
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
    Choice("ground", "Terrain shape", KINDS, "Flat", "Terrain"),
    Slider("ground_height", "Height range", 0.5, 8, 0.5, 4, "m", "Terrain", not_when=FLAT),
    Slider("ground_size", "Hill spacing", 6, 30, 1, 16, "m", "Terrain", not_when=FLAT),
    Slider("ground_seed", "Terrain seed", 0, 9999, 1, 1, "", "Terrain", not_when=FLAT),
    Pieces("ground_pieces", "Added shapes", PIECES, ((-20, 20), (-20, 20), (1.5, 15), (0.5, 8), (0, 355)), 24),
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
    "Land on hills": {"goal": "Land", "ground": "Hills", "ground_seed": 4, "route": [[8, 8, 8, 2]]},
    "Mixed landscape": {"ground": "Mixed", "ground_height": 5, "ground_seed": 3, "route": LOOP},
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


def cleaned(values):
    return {item.key: item.clean(values.get(item.key, item.default)) for item in SETTINGS}


def describe():
    return {"settings": [item.describe() for item in SETTINGS], "presets": PRESETS}
