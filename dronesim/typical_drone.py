import math

from dronesim.lab import Slider

GRAVITY = 9.81
MASS = 0.78
SIZE = 0.35
MOTOR_LIFT = 0.433
MOTOR_DELAY = 0.03
SIDE_DRAG_AREA = 0.0083
TOP_DRAG_AREA = 0.033
SPREAD = 0.267
SPIN_TO_TILT = 1.83
FRONT_SHARE = 0.56
TWIST_PER_THRUST = 0.017
PROPELLER_INERTIA = 2e-5
LIFT_PER_SPEED_SQUARED = 8.7e-6
CLIMB_LOSS = 2.3e-4
PROPELLER_DRAG = 6e-5
PROPELLER_RADIUS = 0.11
HOVER_DRAFT = math.sqrt(LIFT_PER_SPEED_SQUARED / (2 * 1.225 * math.pi * PROPELLER_RADIUS**2))
MEASURED_SIZE = 0.34
MEASURED_SPIN_DRAG = (0.7e-4, 0.7e-4, 1.4e-4)

MASS_SLIDER = Slider("mass", "Mass", 0.2, 3, 0.01, MASS, "kg")
LIFT_SLIDER = Slider("lift", "Motor strength, each", 50, 1500, 1, MOTOR_LIFT * 1000, "g of lift")
SIZE_SLIDER = Slider("size", "Size, motor to opposite motor", 200, 600, 10, SIZE * 1000, "mm")
AIR_SLIDER = Slider("air", "Air resistance on the body", 0, 10, 0.5, 1, "× normal")
AIRFLOW_SLIDER = Slider("airflow", "Propeller airflow effects", 0, 2, 0.5, 1, "× normal")


def motor_thrust(lift_grams):
    return lift_grams / 1000 * GRAVITY


def motor_offset(size):
    return size / 2 * math.sin(math.pi / 4)


def tilt_inertia(mass, size):
    return mass * (SPREAD * size) ** 2


def spin_inertia(mass, size):
    return SPIN_TO_TILT * tilt_inertia(mass, size)


def max_motor_speed(lift_grams):
    return math.sqrt(motor_thrust(lift_grams) / LIFT_PER_SPEED_SQUARED)


def motor_places(size, front_share):
    offset = motor_offset(size)
    shift = (2 * front_share - 1) * offset
    return (
        (offset, offset - shift),
        (-offset, offset - shift),
        (-offset, -offset - shift),
        (offset, -offset - shift),
    )


def spin_drag(size):
    scale = (size / MEASURED_SIZE) ** 5
    return tuple(scale * drag for drag in MEASURED_SPIN_DRAG)


def describe_power(mass, lift_grams, motors=4, lost=0, left_lift=None):
    if lost == motors:
        return "No motors are left."
    strength = motors * lift_grams / 1000 / mass
    times = f"{strength:.2f}" if strength < 1.1 else f"{strength:.1f}"
    if strength < 1:
        return f"Too heavy to hover: full power lifts {times} times its weight."
    note = f"Hovers at {100 / strength:.0f}% power. Full power lifts {times} times its weight."
    if lost:
        left = motors - lost
        left_lift = left * lift_grams if left_lift is None else left_lift
        if left_lift / 1000 <= mass:
            return f"{note} After the failure, what's left can't hold it up."
        needed = 100000 * mass / left_lift
        name = f"{left} motors need" if left > 1 else "motor needs"
        note += f" After the failure, the remaining {name} at least {needed:.0f}%."
    return note
