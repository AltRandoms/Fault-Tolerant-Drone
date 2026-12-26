from dronesim.engine.checks import check_flight
from dronesim.engine.quick_steps import QuickFlight, motor_target, step
from dronesim.lessons.up_and_down.drone import AIR_DENSITY, GRAVITY, STEADY_DESCENT


def fly_quick(drone, height, speed, steer, duration, dt=0.005):
    check_flight([drone], [height], dt)
    rate = 0 if drone.motor_delay == 0 else 1 / drone.motor_delay
    air = 0.5 * AIR_DENSITY * drone.drag_area

    def motion(state, target):
        speed = state[1]
        thrust = 0.0
        for motor in state[2:]:
            turning = motor * drone.max_motor_speed
            upward = max(speed, -STEADY_DESCENT * turning)
            thrust += motor * motor * drone.max_motor_thrust - drone.climb_loss * turning * upward
        change = (thrust - air * speed * abs(speed)) / drone.mass - GRAVITY
        return [speed, change, *((goal - now) * rate for goal, now in zip(target, state[2:]))]

    state = [height, speed, 0.0, 0.0, 0.0, 0.0]
    target = [motor_target(command) for command in steer(0.0, state)]
    state[2:] = target
    states, powers = [state], [[motor**2 for motor in target]]
    impact = impact_time = None
    count = round(duration / dt)

    for index in range(count):
        moved = step(lambda current: motion(current, target), state, dt)
        if moved[0] <= 0:
            fraction = state[0] / (state[0] - moved[0])
            impact = [0.0, state[1] + fraction * (moved[1] - state[1])]
            impact_time = (index + fraction) * dt
            states.extend([[0.0] * 6] * (count - index))
            powers.extend([[0.0] * 4] * (count - index))
            break
        state = moved
        target = [motor_target(command) for command in steer((index + 1) * dt, state)]
        if drone.motor_delay == 0:
            state = [*state[:2], *target]
        states.append(state)
        powers.append([motor**2 for motor in state[2:]])

    return QuickFlight([index * dt for index in range(count + 1)], states, powers, impact, impact_time)
