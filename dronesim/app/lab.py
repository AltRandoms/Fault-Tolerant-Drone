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
