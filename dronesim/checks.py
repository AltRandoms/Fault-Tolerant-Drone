def check_flight(drones, heights, dt, *others):
    if any(drone.motor_delay != 0 and drone.motor_delay < 2 * dt for drone in drones):
        raise ValueError(f"motor_delay must be 0 or at least two time steps ({2 * dt} s)")
    if any(height <= 0 for height in heights):
        raise ValueError("Every drone must start above the ground")
    if any(len(items) != len(drones) for items in (heights, *others)):
        raise ValueError("Every drone needs one start, failure, wear and wind setting")
