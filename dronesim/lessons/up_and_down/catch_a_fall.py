import sys
from pathlib import Path

import torch

from dronesim.lessons.replay import open_replay, save_replay
from dronesim.lessons.up_and_down.drone import Drone, fly

START_HEIGHT = 10.0
MOTORS_RESTART_AT = 0.8
BRAKING = 0.25
DURATION = 4.0
REPLAY = Path(__file__).parents[3] / "runs" / "catch_a_fall.html"

DRONES = {
    "No air, instant motors": Drone(drag_area=0, motor_delay=0),
    "Air, instant motors": Drone(motor_delay=0),
    "Air, normal motors": Drone(motor_delay=0.03),
    "Air, slow motors": Drone(motor_delay=0.15),
}


def control(time, state):
    if time < MOTORS_RESTART_AT - 1e-9:
        return torch.zeros_like(state[:, 2:])
    hover_power = 0.25
    power = hover_power - BRAKING * state[:, 1]
    return power[:, None].expand(-1, 4)


def main():
    count = len(DRONES)
    result = fly(list(DRONES.values()), [START_HEIGHT] * count, [0.0] * count, control, DURATION)
    restart = round(MOTORS_RESTART_AT / 0.005)
    for index, name in enumerate(DRONES):
        if result.impact_time[index].isnan():
            lost = (result.height[restart, index] - result.height[:, index].min()).item()
            print(f"{name}: fell another {lost:.2f} m after its motors restarted")
        else:
            print(f"{name}: hit the ground at {result.impact_speed[index].item():.2f} m/s")
    save_replay(result, list(DRONES), "Catching a fall", REPLAY)
    print(f"Replay saved to {REPLAY}")
    if "--no-open" not in sys.argv:
        open_replay(REPLAY)


if __name__ == "__main__":
    main()
