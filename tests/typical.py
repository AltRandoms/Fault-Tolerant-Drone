from dronesim.engine.drone import Drone
from dronesim.engine.typical_drone import FRONT_SHARE, max_motor_speed, motor_places, motor_thrust


def typical(lift=433, front=FRONT_SHARE):
    return Drone(
        motor_places=motor_places(0.35, front),
        max_motor_thrust=motor_thrust(lift),
        max_motor_speed=max_motor_speed(lift),
    )
