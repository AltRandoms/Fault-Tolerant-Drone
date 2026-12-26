import sys
from pathlib import Path

import torch

from dronesim.lessons.replay import open_replay, save_replay
from dronesim.lessons.up_and_down.drone import Drone, fly

DURATION = 4.0
REPLAY = Path(__file__).parents[3] / "runs" / "try_it.html"

FLIGHTS = [
    {
        "name": "Motors off",
        "drone": Drone(mass=1.0, drag_area=0.033, motor_delay=0.03),
        "power": [0.00, 0.00, 0.00, 0.00],
        "height": 10.0,
        "speed": 0.0,
    },
    {
        "name": "Balanced, already falling",
        "drone": Drone(mass=1.0, drag_area=0.033, motor_delay=0.03),
        "power": [0.25, 0.25, 0.25, 0.25],
        "height": 10.0,
        "speed": -2.0,
    },
    {
        "name": "Two motors hovering",
        "drone": Drone(mass=1.0, drag_area=0.033, motor_delay=0.03),
        "power": [0.50, 0.00, 0.50, 0.00],
        "height": 10.0,
        "speed": 0.0,
    },
    {
        "name": "Your drone",
        "drone": Drone(mass=1.0, drag_area=0.033, motor_delay=0.03),
        "power": [0.27, 0.27, 0.27, 0.27],
        "height": 10.0,
        "speed": 0.0,
    },
]


def main():
    power = torch.tensor([flight["power"] for flight in FLIGHTS], dtype=torch.float64)
    result = fly(
        drones=[flight["drone"] for flight in FLIGHTS],
        height=[flight["height"] for flight in FLIGHTS],
        speed=[flight["speed"] for flight in FLIGHTS],
        control=lambda time, state: power,
        duration=DURATION,
    )
    names = [flight["name"] for flight in FLIGHTS]
    for index, name in enumerate(names):
        if result.impact_time[index].isnan():
            height = result.height[-1, index].item()
            speed = result.speed[-1, index].item()
            print(f"{name}: {height:.2f} m high, moving at {speed:+.2f} m/s after {DURATION:g} s")
        else:
            impact_time = result.impact_time[index].item()
            impact_speed = result.impact_speed[index].item()
            print(f"{name}: hit the ground after {impact_time:.2f} s at {impact_speed:.2f} m/s")
    save_replay(result, names, "Up-and-down flight", REPLAY)
    print(f"Replay saved to {REPLAY}")
    if "--no-open" not in sys.argv:
        open_replay(REPLAY)


if __name__ == "__main__":
    main()
