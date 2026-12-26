from dronesim.app.lab import Slider
from dronesim.engine.typical_drone import MASS, MOTOR_LIFT, SIZE

MASS_SLIDER = Slider("mass", "Mass", 0.2, 3, 0.01, MASS, "kg")
LIFT_SLIDER = Slider("lift", "Motor strength, each", 50, 1500, 1, MOTOR_LIFT * 1000, "g of lift")
SIZE_SLIDER = Slider("size", "Size, motor to opposite motor", 200, 600, 10, SIZE * 1000, "mm")
AIR_SLIDER = Slider("air", "Air resistance on the body", 0, 10, 0.5, 1, "× normal")
AIRFLOW_SLIDER = Slider("airflow", "Propeller airflow effects", 0, 2, 0.5, 1, "× normal")
