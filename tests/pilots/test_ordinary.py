import math
from dataclasses import replace

import pytest

from dronesim.engine.wind import Wind
from dronesim.engine.drone import Drone, Failure, Start, body_axes, fly
from dronesim.pilots.ordinary import pid_autopilot
from dronesim.engine.quick_drone import fly_quick

FRONT_HEAVY = Drone(motor_places=((0.124, 0.109), (-0.124, 0.109), (-0.124, -0.139), (0.124, -0.139)))


def test_flies_to_a_target_and_faces_the_same_way():
    flight = fly([Drone()], [Start()], pid_autopilot(Drone(), (3, -2, 12)), 10)
    assert flight.position[-1, 0].tolist() == pytest.approx([3, -2, 12], abs=0.05)
    assert flight.turning[-1, 0].abs().max() < 0.01


@pytest.mark.parametrize("place", [(12, 0, 10), (-9, 9, 10), (0, -12, 10)])
def test_can_point_its_front_where_it_flies(place):
    flight = fly([Drone()], [Start()], pid_autopilot(Drone(), place, face_travel=True), 10)
    ahead = body_axes(flight.attitude[-1])[0, :, 1].tolist()
    far = math.hypot(*place[:2])
    assert ahead == pytest.approx([place[0] / far, place[1] / far, 0], abs=0.15)
    assert flight.position[-1, 0].tolist() == pytest.approx(place, abs=0.1)


def test_recovers_from_a_steep_lean_in_any_direction():
    for axis in ((1, 0, 0), (0, 1, 0), (0.6, -0.8, 0)):
        half = math.radians(80) / 2
        attitude = (math.cos(half), *(math.sin(half) * part for part in axis))
        flight = fly([Drone()], [Start(attitude=attitude)], pid_autopilot(Drone(), (0, 0, 10)), 8)
        assert flight.position[-1, 0].tolist() == pytest.approx([0, 0, 10], abs=0.1)


def test_a_front_heavy_drone_works_its_front_motors_harder():
    flight = fly([FRONT_HEAVY], [Start()], pid_autopilot(FRONT_HEAVY, (0, 0, 10)), 2)
    power = flight.motor_power[-1, 0]
    assert (power[:2].sum() / power.sum()).item() == pytest.approx(0.56, abs=0.002)
    assert body_axes(flight.attitude[-1, 0])[2, 2] > 0.9999


def test_memory_removes_a_steady_height_error():
    heavier = Drone(mass=0.85)
    flight = fly([heavier], [Start()], pid_autopilot(Drone(), (0, 0, 10)), 12)
    assert flight.position[-1, 0, 2].item() == pytest.approx(10, abs=0.02)


@pytest.mark.parametrize("motors", [(0,), (1,), (2,), (3,), (0, 2)])
def test_the_ordinary_autopilot_cannot_survive_a_failure(motors):
    control = pid_autopilot(FRONT_HEAVY, (0, 0, 10))
    flight = fly([FRONT_HEAVY], [Start()], control, 6, [Failure(motors, 1)])
    assert not flight.impact_time.isnan().any()


def windy_miss(wind, duration, target=(0, 0, 10), drone=FRONT_HEAVY):
    flight = fly_quick(drone, Start(), pid_autopilot(drone, target).steer, duration, wind=wind)
    assert flight.impact is None
    return [math.dist(state[:3], target) for state in flight.states]


def test_holds_its_place_in_strong_steady_wind():
    assert max(windy_miss(Wind(14, 30, 0), 20)[-1000:]) < 0.1


def test_holds_its_place_in_gusts():
    for seed in range(4):
        misses = windy_miss(Wind(10, 60, 1, seed), 20)[2000:]
        assert sum(misses) / len(misses) < 0.6


def test_lands_low_without_flipping_when_motors_are_instant():
    drone = replace(FRONT_HEAVY, motor_delay=0)
    assert windy_miss(Wind(), 10, (0, 0, 4), drone)[-1] < 0.1
