import math
from dataclasses import dataclass, field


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
class Lab:
    key: str
    name: str
    settings: tuple
    simulate: callable
    presets: dict = field(default_factory=dict)

    def run(self, values):
        cleaned = {item.key: item.clean(values.get(item.key, item.default)) for item in self.settings}
        return self.simulate(cleaned)

    def describe(self):
        return {
            "key": self.key,
            "name": self.name,
            "settings": [item.describe() for item in self.settings],
            "presets": self.presets,
        }
