def delay_steps(control_delay, dt):
    try:
        steps = round(control_delay / dt)
    except (OverflowError, TypeError, ValueError):
        steps = -1
    if steps < 0 or abs(steps * dt - control_delay) > 1e-9:
        raise ValueError(f"control_delay must be a whole number of time steps ({dt} s each)")
    return steps


def clearances(starts, grounds):
    return [start.position[2] - ground.height_at(*start.position[:2]) for start, ground in zip(starts, grounds)]


def check_flight(drones, heights, dt, *others):
    if any(drone.motor_delay != 0 and drone.motor_delay < 2 * dt for drone in drones):
        raise ValueError(f"motor_delay must be 0 or at least two time steps ({2 * dt} s)")
    if any(height <= 0 for height in heights):
        raise ValueError("Every drone must start above the ground")
    if any(len(items) != len(drones) for items in (heights, *others)):
        raise ValueError("Every drone needs one start, failure, wear, wind, sensor and ground setting")
