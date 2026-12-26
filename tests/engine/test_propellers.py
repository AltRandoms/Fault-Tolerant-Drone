import math

import pytest
import torch

from dronesim.engine.propellers import sideways_lift
from dronesim.engine.typical_drone import LIFT_PER_SPEED_SQUARED
from dronesim.engine.drone import GRAVITY, STEADY_DESCENT, Drone, Start
from dronesim.engine.quick_drone import fly_quick, make_motion

EVEN = [1, 1, 1, 1]
HOVER = Drone().mass * GRAVITY / 4 / Drone().max_motor_thrust


def hovering(velocity=(0, 0, 0), turning=(0, 0, 0)):
    return [0, 0, 10, *velocity, 1, 0, 0, 0, *turning, *[HOVER**0.5] * 4]


def change(state, drone=Drone()):
    return make_motion(drone)(state, [HOVER**0.5] * 4, EVEN)


def test_climbing_costs_lift_and_sinking_gains_a_limited_amount():
    blades = HOVER**0.5 * Drone().max_motor_speed
    bare = Drone(drag_areas=(0, 0, 0))
    assert change(hovering())[5] == pytest.approx(0, abs=1e-9)
    loss = 4 * bare.climb_loss * blades * 2 / bare.mass
    assert change(hovering((0, 0, 2)), bare)[5] == pytest.approx(-loss)
    assert change(hovering((0, 0, -2)), bare)[5] == pytest.approx(loss)
    most = 4 * bare.climb_loss * blades * STEADY_DESCENT * blades / bare.mass
    assert change(hovering((0, 0, -9)), bare)[5] == pytest.approx(most)


def test_propellers_slow_down_a_tilting_drone():
    drone = Drone(spin_drag=(0, 0, 0))
    control = lambda time, state: [HOVER] * 4
    flight = fly_quick(drone, Start(turning=(0, 2, 0)), control, 0.2)
    blades = HOVER**0.5 * drone.max_motor_speed
    fade = 4 * drone.climb_loss * blades * 0.124**2 / drone.inertia[1]
    assert flight.states[-1][11] == pytest.approx(2 * math.exp(-fade * 0.2), rel=0.001)


def test_propellers_drag_sideways_in_proportion_to_speed():
    drone = Drone(drag_areas=(0, 0, 0))
    slow, fast = (change(hovering((speed, 0, 0)), drone)[3] for speed in (3, 6))
    assert fast == pytest.approx(2 * slow)
    assert slow == pytest.approx(-4 * 6e-5 * HOVER**0.5 * drone.max_motor_speed * 3 / drone.mass)


def test_climbing_never_gives_out_more_power_than_the_motors_put_in():
    drone = Drone()
    blades = drone.max_motor_speed
    motor_power = drone.twist_per_thrust * drone.max_motor_thrust * blades
    for climb in range(1, 40):
        lift = drone.max_motor_thrust - drone.climb_loss * blades * climb
        assert lift * climb < motor_power


def test_the_steady_climb_speed_balances_lift_loss_and_drag():
    drone = Drone()
    flight = fly_quick(drone, Start(), lambda time, state: [0.7] * 4, 8)
    climb = flight.states[-1][5]
    blades = 0.7**0.5 * drone.max_motor_speed
    lift = 4 * (0.7 * drone.max_motor_thrust - drone.climb_loss * blades * climb)
    drag = 0.5 * 1.225 * drone.drag_areas[2] * climb**2
    assert lift - drag == pytest.approx(drone.mass * GRAVITY, rel=1e-3)
    assert climb < 7


def test_the_default_drone_uses_the_measured_propeller():
    drone = Drone()
    assert drone.max_motor_thrust / drone.max_motor_speed**2 == pytest.approx(LIFT_PER_SPEED_SQUARED, rel=0.01)


def test_sideways_air_lift_follows_glauerts_formula():
    blades, draft, loss = 470.0, Drone().hover_draft, Drone().climb_loss
    hover = draft * blades
    for across in (0, 0.5, 3, 8, 15, 40):
        slower = hover - sideways_lift(loss, draft, blades, across**2) / (loss * blades)
        assert slower == pytest.approx(hover**2 / math.hypot(across, slower), rel=1e-6)


def test_sideways_air_lift_is_close_to_the_measured_hummingbird():
    lift, radius = 0.5 * GRAVITY / 4, 0.10
    blades = math.sqrt(lift / 5.57e-6)
    draft = math.sqrt(5.57e-6 / (2 * 1.225 * math.pi * radius**2))
    assert sideways_lift(2.32e-4, draft, blades, 8**2) == pytest.approx(3.39e-3 * 8**2, rel=0.1)


def test_sideways_air_adds_lift_in_every_direction_but_none_in_hover():
    drone = Drone(drag_areas=(0, 0, 0))
    gains = [change(hovering((8 * math.sin(way), 8 * math.cos(way), 0)), drone)[5] for way in (0, 1, 2.5, 4)]
    assert gains == pytest.approx([gains[0]] * 4)
    assert 0.08 < gains[0] / GRAVITY < 0.15
    assert change(hovering(), drone)[5] == pytest.approx(0, abs=1e-9)


def test_wind_and_flying_give_the_same_extra_lift():
    drone = Drone()
    blown = make_motion(drone)(hovering(), [HOVER**0.5] * 4, EVEN, (6, 0, 0, 0, 0))
    assert blown[5] == pytest.approx(change(hovering((-6, 0, 0)))[5])


def test_extra_lift_stays_small_next_to_the_propellers_own_lift():
    drone = Drone()
    for blades in (100, 300, 470, 700):
        lift = drone.max_motor_thrust * (blades / drone.max_motor_speed) ** 2
        for speed in (0, 2, 8, 20, 60):
            extra = sideways_lift(drone.climb_loss, drone.hover_draft, blades, speed**2)
            assert 0 <= extra < 0.35 * lift


def test_stopped_propellers_get_no_extra_lift():
    assert sideways_lift(2.3e-4, 0.01, 0.0, 0.0) == 0
    still = sideways_lift(2.3e-4, 0.01, torch.zeros(2), torch.tensor([0.0, 100.0]))
    assert torch.equal(still, torch.zeros(2))
