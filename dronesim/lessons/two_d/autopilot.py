import math

from dronesim.engine.quick_steps import for_batch
from dronesim.lessons.two_d.drone import GRAVITY

HEIGHT_PULL = 4.0
HEIGHT_BRAKE = 4.0
SIDE_PULL = 1.0
SIDE_BRAKE = 1.8
TILT_PULL = 100.0
TILT_BRAKE = 16.0
MAX_TILT = math.radians(25)


def autopilot(drone, target_side, target_height):
    full = 4 * drone.max_motor_thrust

    def steer(time, state):
        side, height, side_speed, up_speed, tilt, tilt_speed = state[:6]

        side_push = SIDE_PULL * (target_side - side) - SIDE_BRAKE * side_speed
        wanted_tilt = max(-MAX_TILT, min(MAX_TILT, math.atan(side_push / GRAVITY)))
        twist = drone.tilt_inertia * (TILT_PULL * (wanted_tilt - tilt) - TILT_BRAKE * tilt_speed)

        climb = HEIGHT_PULL * (target_height - height) - HEIGHT_BRAKE * up_speed
        thrust = drone.mass * (GRAVITY + climb) / max(0.5, math.cos(tilt))
        thrust = max(0.0, min(full, thrust))
        difference = twist / drone.motor_offset

        left = max(0.0, min(1.0, (thrust + difference) / full))
        right = max(0.0, min(1.0, (thrust - difference) / full))
        return [right, left, left, right]

    return for_batch(steer)
