import math

from dronesim.engine.checks import check_flight
from dronesim.engine.propellers import sideways_lift
from dronesim.engine.quick_steps import QuickFlight, motor_target, step
from dronesim.lessons.two_d.drone import AIR_DENSITY, GRAVITY, STEADY_DESCENT, Failure


def make_motion(drone):
    rate = 0 if drone.motor_delay == 0 else 1 / drone.motor_delay
    side_air = 0.5 * AIR_DENSITY * drone.side_drag_area
    top_air = 0.5 * AIR_DENSITY * drone.top_drag_area
    strength, mass = drone.max_motor_thrust, drone.mass

    def motion(state, target, working):
        _, _, side_speed, up_speed, tilt, tilt_speed, a, b, c, d = state
        sine, cosine = math.sin(tilt), math.cos(tilt)
        speed = math.sqrt(side_speed * side_speed + up_speed * up_speed)
        along_body = side_speed * cosine - up_speed * sine
        through_body = side_speed * sine + up_speed * cosine
        side = drone.motor_offset * tilt_speed
        lifts = []
        turning_total = 0.0
        for motor, on, swing in zip((a, b, c, d), working, (-side, side, side, -side)):
            turning = motor * drone.max_motor_speed * on
            upward = max(through_body + swing, -STEADY_DESCENT * turning)
            extra = sideways_lift(drone.climb_loss, drone.hover_draft, turning, along_body * along_body)
            lifts.append(motor * motor * strength * on - drone.climb_loss * turning * upward + extra)
            turning_total += turning
        right, left = lifts[0] + lifts[3], lifts[1] + lifts[2]
        along = -(side_air * speed + drone.propeller_drag * turning_total) * along_body
        push = left + right - top_air * speed * through_body
        twist = (left - right) * drone.motor_offset - drone.tilt_drag * tilt_speed
        return [
            side_speed,
            up_speed,
            (push * sine + along * cosine) / mass,
            (push * cosine - along * sine) / mass - GRAVITY,
            tilt_speed,
            twist / drone.tilt_inertia,
            *((goal - now) * rate * on for goal, now, on in zip(target, state[6:], working)),
        ]

    return motion


def fly_quick(drone, start, steer, duration, failure=Failure(), dt=0.005):
    check_flight([drone], [start.height], dt)
    motion = make_motion(drone)
    failed_from = failure.time - 1e-9
    everything = [1, 1, 1, 1]
    remaining = [0 if motor in failure.motors else 1 for motor in range(4)]

    working = remaining if 0 >= failed_from else everything
    body = [start.side, start.height, start.side_speed, start.up_speed, start.tilt, start.tilt_speed]
    state = [*body, 0.0, 0.0, 0.0, 0.0]
    target = [motor_target(command) for command in steer(0.0, state)]
    state[6:] = [goal * on for goal, on in zip(target, working)]
    states = [state]
    powers = [[speed**2 for speed in state[6:]]]
    impact = impact_time = None
    count = round(duration / dt)

    for index in range(count):
        moved = step(lambda current: motion(current, target, working), state, dt)
        if moved[1] <= 0:
            fraction = state[1] / (state[1] - moved[1])
            crossing = [a + fraction * (b - a) for a, b in zip(state, moved)]
            impact, impact_time = crossing[:6], (index + fraction) * dt
            resting = [crossing[0], 0.0, 0.0, 0.0, crossing[4], *[0.0] * 5]
            states.extend([resting] * (count - index))
            powers.extend([[0.0] * 4] * (count - index))
            break
        now = (index + 1) * dt
        if now >= failed_from:
            working = remaining
        state = [*moved[:6], *(speed * on for speed, on in zip(moved[6:], working))]
        target = [motor_target(command) for command in steer(now, state)]
        if drone.motor_delay == 0:
            state[6:] = [goal * on for goal, on in zip(target, working)]
        states.append(state)
        powers.append([speed**2 for speed in state[6:]])

    return QuickFlight([index * dt for index in range(count + 1)], states, powers, impact, impact_time)
