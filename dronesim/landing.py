MAX_DOWN_SPEED = 1.5
MAX_SIDE_SPEED = 1.0
MAX_TILT = 20.0


def describe_landing(down_speed, side_speed=0.0, tilt=0.0):
    gentle = down_speed <= MAX_DOWN_SPEED and abs(side_speed) <= MAX_SIDE_SPEED
    level = abs((tilt + 180) % 360 - 180) <= MAX_TILT
    return "Controlled landing" if gentle and level else "Crash"
