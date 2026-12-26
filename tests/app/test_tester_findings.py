import http.client
import math
import threading

import pytest
import torch

from dronesim.app import server as app
from dronesim.lessons.two_d import drone as flat_drone
from dronesim.engine import drone as full_drone
from dronesim.lessons.up_and_down import drone as vertical_drone
from dronesim.engine.typical_drone import describe_power, max_motor_speed, motor_places, motor_thrust, spin_inertia, tilt_inertia


def constant(*power):
    values = torch.tensor([power], dtype=torch.float64)
    return lambda time, state: values


def full(start, control, duration, drone=full_drone.Drone(), **options):
    return full_drone.fly([drone], [full_drone.Start(**start)], control, duration, **options)


@pytest.mark.parametrize("height", [0, -1])
def test_every_model_refuses_to_start_on_the_ground(height):
    power = constant(1, 1, 1, 1)
    with pytest.raises(ValueError, match="above the ground"):
        vertical_drone.fly([vertical_drone.Drone()], [height], [0], power, 1)
    with pytest.raises(ValueError, match="above the ground"):
        flat_drone.fly([flat_drone.Drone()], [flat_drone.Start(height=height)], power, 1)
    with pytest.raises(ValueError, match="above the ground"):
        full({"position": (0, 0, height)}, power, 1)


def test_every_model_asks_the_controller_once_per_step():
    calls = []

    def control(time, state):
        calls.append(time)
        return torch.full((1, 4), 0.5, dtype=torch.float64)

    vertical_drone.fly([vertical_drone.Drone()], [10], [0], control, 0.1)
    assert len(calls) == 21
    calls.clear()
    flat_drone.fly([flat_drone.Drone()], [flat_drone.Start()], control, 0.1)
    assert len(calls) == 21
    calls.clear()
    full({}, control, 0.1)
    assert len(calls) == 21


def test_instant_motors_report_their_new_speed():
    seen = []

    def control(time, state):
        seen.append(state[0, -1].item())
        return torch.full((1, 4), 0.81 if time > 0.02 else 0.25, dtype=torch.float64)

    vertical_drone.fly([vertical_drone.Drone(motor_delay=0)], [10], [0], control, 0.1)
    flat_drone.fly([flat_drone.Drone(motor_delay=0)], [flat_drone.Start()], control, 0.1)
    flight = full({}, control, 0.1, full_drone.Drone(motor_delay=0))
    assert [seen[20], seen[41], seen[62]] == pytest.approx([0.9] * 3)
    assert flight.motor_speed[-1, 0, 0].item() == pytest.approx(0.9)


def test_instant_motors_still_push_back_on_the_body():
    def spin(delay):
        drone = full_drone.Drone(motor_delay=delay, twist_per_thrust=0, spin_drag=(0, 0, 0))
        control = lambda time, state: constant(*((1, 0, 1, 0) if time else (0.25,) * 4))(time, state)
        return full({"position": (0, 0, 100)}, control, 0.5, drone).turning[-1, 0, 2].item()

    assert spin(0) == pytest.approx(spin(0.01), abs=0.01)
    assert spin(0) < -2


def test_a_very_short_motor_delay_is_refused():
    with pytest.raises(ValueError, match="motor_delay"):
        full({}, constant(0.5, 0.5, 0.5, 0.5), 1, full_drone.Drone(motor_delay=0.006))


def test_a_failed_motor_reports_no_speed():
    seen = []

    def control(time, state):
        seen.append(state[0, 14].item())
        return torch.full((1, 4), 0.5, dtype=torch.float64)

    failure = full_drone.Failure((1,), 0.1)
    flight = full({}, control, 0.3, failures=[failure])
    assert flight.motor_speed[19, 0, 1] > 0.7
    assert flight.motor_speed[20:, 0, 1].abs().max() == 0
    assert seen[20] == 0 and seen[-1] == 0


def test_the_landing_attitude_has_length_one():
    flight = full({"position": (0, 0, 1), "turning": (25, 10, 20)}, constant(0, 0, 0, 0), 1)
    assert flight.impact[0, 6:10].norm().item() == pytest.approx(1, abs=1e-12)
    assert flight.attitude[-1, 0].norm().item() == pytest.approx(1, abs=1e-12)


def test_a_light_strong_drone_is_accurate_and_direction_does_not_matter():
    drone = full_drone.Drone(
        mass=0.2,
        motor_places=motor_places(0.2, 0.5),
        max_motor_thrust=motor_thrust(1500),
        max_motor_speed=max_motor_speed(1500),
        inertia=(tilt_inertia(0.2, 0.2),) * 2 + (spin_inertia(0.2, 0.2),),
        drag_areas=(0, 0, 0),
        spin_drag=(0, 0, 0),
        climb_loss=0,
        propeller_drag=0,
    )
    power = constant(1, 1, 1, 0.5)
    flight = full({"position": (0, 0, 30)}, power, 2, drone)
    assert flight.position[-1, 0, 2].item() == pytest.approx(20.32, abs=0.1)
    half = math.radians(70) / 2
    turned = full(
        {"position": (0, 0, 30), "attitude": (math.cos(half), 0, 0, math.sin(half))}, power, 2, drone
    )
    assert turned.position[-1, 0, 2].item() == pytest.approx(flight.position[-1, 0, 2].item(), abs=1e-6)


def test_each_drone_needs_its_own_failure():
    drones, starts = [full_drone.Drone()] * 2, [full_drone.Start()] * 2
    with pytest.raises(ValueError, match="one"):
        full_drone.fly(drones, starts, constant(0, 0, 0, 0), 1, [full_drone.Failure((1,))])


@pytest.mark.parametrize("start, target", [(10, 30), (1, 10), (10, 16)])
def test_the_3d_autopilot_can_climb_a_long_way(start, target):
    result = app.LABS["three_d"].run({"height": start, "route": [[4, 4, target, 1]]})
    assert result["impactTime"] is None
    assert result["height"][-1] == pytest.approx(target, abs=0.5)
    assert max(result["tilt"]) < 45


def test_slow_motors_matter_when_they_start_switched_off():
    lab = app.LABS["up_and_down"]
    quick, slow = (
        lab.run({"motor_start": "Off", "delay": delay, "power": 60})["height"][400] for delay in (0.03, 0.4)
    )
    assert slow < quick - 0.2


def test_the_power_note_mentions_the_remaining_motors():
    assert "remaining 2 motors need at least 90%" in describe_power(0.78, 433, lost=2)
    assert "can't hold it up" in describe_power(1.2, 433, lost=2)
    assert "0.99" in describe_power(1.75, 433)


@pytest.mark.parametrize(
    "body", ['{"lab":"two_d","settings":{"mass":1' + "0" * 400 + "}}", "[" * 100000]
)
def test_the_app_answers_impossible_requests(body):
    server = app.make_server(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        connection = http.client.HTTPConnection(*server.server_address, timeout=10)
        connection.request("POST", "/run", body, {"Content-Type": "application/json"})
        assert connection.getresponse().status == 400
    finally:
        server.shutdown()
        server.server_close()
