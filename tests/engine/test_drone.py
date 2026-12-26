import math

import pytest
import torch

from dronesim.engine.drone import GRAVITY, Drone, Failure, FullPhysics, Start, body_axes, fly

NO_AIRFLOW = {"climb_loss": 0, "propeller_drag": 0}
BARE = Drone(motor_delay=0, drag_areas=(0, 0, 0), spin_drag=(0, 0, 0), **NO_AIRFLOW)
PAPER = Drone(
    mass=0.5,
    motor_places=((0.17, 0), (0, 0.17), (-0.17, 0), (0, -0.17)),
    motor_spins=(-1, 1, -1, 1),
    max_motor_thrust=6.41e-6 * 1200**2,
    max_motor_speed=1200,
    motor_delay=0,
    twist_per_thrust=1.1e-7 / 6.41e-6,
    propeller_inertia=1.5e-5,
    inertia=(2.7e-3, 2.7e-3, 5.2e-3),
    drag_areas=(0, 0, 0),
    spin_drag=(0.7e-4, 0.7e-4, 1.4e-4),
    **NO_AIRFLOW,
)


def constant(*rows):
    values = torch.tensor(rows, dtype=torch.float64)
    return lambda time, state: values.to(state.device)


def paper_power(*speeds):
    return [(speed / 1200) ** 2 for speed in speeds]


def leaning(degrees, axis=(0, 1, 0)):
    half = math.radians(degrees) / 2
    return (math.cos(half), *(math.sin(half) * part for part in axis))


def world_momentum(drone, flight):
    propellers = drone.propeller_inertia * (
        flight.motor_speed[:, 0] * drone.max_motor_speed * torch.tensor(drone.motor_spins)
        + flight.turning[:, 0, 2:]
    ).sum(dim=1)
    momentum = flight.turning[:, 0] * torch.tensor(drone.inertia, dtype=torch.float64)
    momentum = momentum + torch.stack([torch.zeros_like(propellers)] * 2 + [propellers], dim=1)
    return (body_axes(flight.attitude[:, 0]) @ momentum[:, :, None])[:, :, 0]


def test_matches_the_published_spin_after_losing_two_opposite_motors():
    start = Start(position=(0, 0, 500))
    flight = fly([PAPER], [start], constant(paper_power(643, 0, 643, 0)), 15, [Failure((1, 3))])
    assert flight.turning[-1, 0].tolist() == pytest.approx([0, 0, 24.5], abs=0.1)
    climb = (flight.velocity[-1, 0, 2] - flight.velocity[-200, 0, 2]) / (199 * 0.005)
    assert climb.item() == pytest.approx(0, abs=0.03)


def test_matches_the_published_hover_after_losing_one_motor():
    physics = FullPhysics([PAPER])
    turning = torch.tensor([0.2, 4.3, 19.5], dtype=torch.float64)
    upward = turning / turning.norm()
    state = torch.zeros(1, 17, dtype=torch.float64)
    state[0, 6] = 1
    state[0, 10:13] = turning
    command = torch.tensor([paper_power(585, 362, 585, 0)], dtype=torch.float64)
    working = torch.tensor([[1, 1, 1, 0]], dtype=torch.float64)
    acceleration, turning_change, _ = physics.forces(state, command, working)
    thrust = acceleration[0, 2] + GRAVITY
    assert (thrust * upward[2]).item() == pytest.approx(GRAVITY, rel=0.01)
    assert turning_change.abs().max().item() < 3


def test_free_tumbling_keeps_its_momentum_and_energy():
    drone = Drone(max_motor_thrust=0, drag_areas=(0, 0, 0), spin_drag=(0, 0, 0), inertia=(0.004, 0.007, 0.0125), **NO_AIRFLOW)
    flight = fly([drone], [Start((0, 0, 500), turning=(6, 1, 4))], constant([0.3, 0.1, 0.4, 0.2]), 5)
    momentum = world_momentum(drone, flight)
    assert torch.allclose(momentum, momentum[:1].expand_as(momentum), atol=1e-6)
    turning = flight.turning[:, 0]
    energy = (turning**2 * torch.tensor([0.004, 0.007, 0.0125 + 8e-5])).sum(dim=1) / 2
    assert torch.allclose(energy, energy[:1].expand_as(energy), rtol=1e-6)


def test_speeding_up_propellers_turns_the_body_the_other_way():
    drone = Drone(max_motor_thrust=0, drag_areas=(0, 0, 0), spin_drag=(0, 0, 0))
    ramp = lambda time, state: torch.tensor([[0.8, 0, 0.8, 0]] if time > 0.1 else [[0.0] * 4], dtype=torch.float64)
    flight = fly([drone], [Start((0, 0, 500))], ramp, 1)
    assert flight.turning[-1, 0, 2] < 0
    momentum = world_momentum(drone, flight)
    assert torch.allclose(momentum, torch.zeros_like(momentum), atol=1e-9)


def test_unequal_diagonals_spin_the_drone_without_tilting_it():
    flight = fly([BARE], [Start()], constant([0.5, 0.4, 0.5, 0.4]), 0.5)
    assert flight.turning[-1, 0, 2] < 0
    assert flight.turning[:, 0, :2].abs().max() < 1e-12


@pytest.mark.parametrize("motor, spin", [(0, 1), (1, -1), (2, 1), (3, -1)])
def test_losing_a_motor_spins_the_body_the_way_that_motor_turned(motor, spin):
    flight = fly([Drone()], [Start((0, 0, 50))], constant([0.45] * 4), 0.3, [Failure((motor,))])
    assert flight.turning[-1, 0, 2] * spin > 0


def test_turning_the_whole_flight_turns_the_result():
    drone = Drone()
    power = [0.44, 0.47, 0.46, 0.45]
    quarter = 3
    plain = fly([drone], [Start((0, 0, 50), (2, 1, 0))], constant(power), 1)
    turned_power = [power[(index + quarter) % 4] for index in range(4)]
    turned = fly(
        [Drone(motor_spins=(-1, 1, -1, 1))], [Start((0, 0, 50), (-1, 2, 0))], constant(turned_power), 1
    )
    assert torch.allclose(turned.position[:, 0, 0], -plain.position[:, 0, 1])
    assert torch.allclose(turned.position[:, 0, 1], plain.position[:, 0, 0])


def test_air_never_adds_energy():
    still = Drone(propeller_inertia=0, max_motor_thrust=0)
    flight = fly([still], [Start((0, 0, 300), (6, -3, 5), turning=(8, 5, 6))], constant([0] * 4), 3)
    movement = still.mass * (flight.velocity[:, 0] ** 2).sum(dim=1) / 2
    turning = (flight.turning[:, 0] ** 2 * torch.tensor(still.inertia)).sum(dim=1) / 2
    energy = movement + turning + still.mass * GRAVITY * flight.position[:, 0, 2]
    assert (energy.diff() <= 1e-9).all()


def test_smaller_steps_agree_during_a_fast_spin():
    def finish(dt):
        start = Start((0, 0, 100), turning=(3, 2, 25))
        flight = fly([Drone()], [start], constant([0.8, 0, 0.8, 0.2]), 2, [Failure((1,))], dt=dt)
        return flight.position[-1, 0]

    assert torch.allclose(finish(0.005), finish(0.00125), atol=0.002)


def test_flying_together_matches_flying_alone():
    drones = [Drone(mass=0.7), Drone(mass=0.9)]
    starts = [Start(turning=(1, 0, 2)), Start(velocity=(1, 2, 0))]
    powers = [[0.4, 0.45, 0.5, 0.45], [0.6] * 4]
    failures = [Failure((1,), 0.5), Failure()]
    together = fly(drones, starts, constant(*powers), 1, failures)
    for index in range(2):
        alone = fly([drones[index]], [starts[index]], constant(powers[index]), 1, [failures[index]])
        assert torch.allclose(together.position[:, index], alone.position[:, 0])
        assert torch.allclose(together.attitude[:, index], alone.attitude[:, 0])


@pytest.mark.skipif(not torch.cuda.is_available(), reason="needs a GPU")
def test_the_gpu_gives_the_same_flight():
    start = Start(turning=(1, 2, 3))
    cpu, gpu = (
        fly([Drone()], [start], constant([0.4, 0.45, 0.5, 0.45]), 0.5, device=device).position.cpu()
        for device in ("cpu", "cuda")
    )
    assert torch.allclose(cpu, gpu)
