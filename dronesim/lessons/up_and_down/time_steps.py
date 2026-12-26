import dataclasses
import sys
from pathlib import Path

import torch

from dronesim.engine import euler, rk4
from dronesim.lessons.replay import open_replay, save_replay
from dronesim.lessons.up_and_down.drone import GRAVITY, Drone, fly

STEPS_PER_SECOND = 50
DURATION = 20.0
TARGET_HEIGHT = 5.0
START_HEIGHT = 6.0
PULL_TOWARD_TARGET = 4.0
REPLAY = Path(__file__).parents[3] / "runs" / "time_steps.html"


def main():
    drone = Drone(drag_area=0, motor_delay=0)

    def control(time, state):
        thrust = drone.mass * GRAVITY + PULL_TOWARD_TARGET * (TARGET_HEIGHT - state[:, 0])
        return (thrust / 4 / drone.max_motor_thrust)[:, None].expand(-1, 4)

    flights = [
        fly([drone], [START_HEIGHT], [0.0], control, DURATION, 1 / STEPS_PER_SECOND, step, hold=False)
        for step in (euler, rk4)
    ]
    names = ["Euler", "RK4"]
    for name, flight in zip(names, flights):
        swing = (flight.height - TARGET_HEIGHT).abs()
        final_swing = swing[-4 * STEPS_PER_SECOND :].max().item()
        print(f"{name}: swing started at {swing[0].item():.2f} m and ended at {final_swing:.2f} m")
    combined = dataclasses.replace(
        flights[0],
        height=torch.cat([flight.height for flight in flights], dim=1),
        speed=torch.cat([flight.speed for flight in flights], dim=1),
        motor_power=torch.cat([flight.motor_power for flight in flights], dim=1),
        impact_time=torch.cat([flight.impact_time for flight in flights]),
        impact_speed=torch.cat([flight.impact_speed for flight in flights]),
    )
    save_replay(combined, names, "The same drone with two time-stepping methods", REPLAY)
    print(f"Replay saved to {REPLAY}")
    if "--no-open" not in sys.argv:
        open_replay(REPLAY)


if __name__ == "__main__":
    main()
