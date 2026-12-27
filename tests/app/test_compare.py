import base64
import json
import threading
import time

import numpy as np
import pytest
import torch

from dronesim.app import compare
from dronesim.app.server import FlightDesk
from dronesim.app.trainer import Trainer
from dronesim.compare import policy
from dronesim.compare.flights import FRAMES, REPLAY, fly
from dronesim.compare.worlds import FIRST_WIND, GROUNDS, LAST_SEED, HeldRoute, make_world
from dronesim.engine.drone import Start
from dronesim.engine.quick_drone import fly_quick
from dronesim.spotter.flights import TYPICAL
from dronesim.training.exams import EXAM_SEED
from dronesim.training.hover import ARENA, CEILING
from dronesim.training.network import Policy
from dronesim.training.targets import Targets

SENSED = Targets(1, "cpu", 1).sees().shape[1]


@pytest.fixture(scope="module")
def saved(tmp_path_factory):
    path = tmp_path_factory.mktemp("policy") / "round-0007.pt"
    torch.manual_seed(3)
    torch.save(Policy(SENSED, 4, 32).state_dict(), path)
    return path


def test_a_seed_always_makes_the_same_world():
    assert make_world(12) == make_world(12)
    assert make_world(12) != make_world(13)
    assert make_world(12, "None").areas == make_world(12, "Two motors", 6.0).areas


def test_every_world_fits_inside_the_arena():
    for seed in range(200):
        world = make_world(seed)
        for side, ahead, height in (world.start, *world.areas):
            assert abs(side) < ARENA and abs(ahead) < ARENA and 0 < height < CEILING
        assert world.breaks_at is None or 2 <= world.breaks_at <= 10


def test_the_worlds_mix_every_kind_of_failure():
    counts = [len(make_world(seed).failure.motors) for seed in range(300)]
    assert {0, 1, 2} == set(counts)
    assert all(len(make_world(seed, "One motor").failure.motors) == 1 for seed in range(20))
    assert {make_world(seed, "Two motors").failure.motors for seed in range(20)} == {(0, 2), (1, 3)}


def test_the_worlds_are_never_the_ones_used_for_practice_or_tests():
    assert FIRST_WIND > EXAM_SEED + 1_000_000


@pytest.mark.parametrize("values", [
    {"seed": -1}, {"seed": LAST_SEED + 1}, {"seed": 1.5}, {"seed": True}, {"seed": "4"},
    {"seed": 4, "failure": "Three"}, {"seed": 4, "wind": 99}, {"seed": 4, "wind": float("nan")}, {"seed": 4, "wind": None},
])
def test_worlds_that_make_no_sense_are_refused(values):
    with pytest.raises(ValueError):
        compare.run(values, dict.fromkeys(compare.TRAINED))


def test_the_route_stops_when_a_motor_breaks():
    world = make_world(4, "One motor")
    route = HeldRoute(world)
    there = (*world.areas[0], *[0] * 10)
    route.follow(0, there)
    held = tuple(route.follow(world.breaks_at, there))
    assert held == tuple(route.follow(world.breaks_at + 5, (*held, *[0] * 10)))


def test_the_quick_network_thinks_like_the_trained_one(saved):
    network = Policy(SENSED, 4, 32)
    network.load_state_dict(torch.load(saved, weights_only=True))
    seen = torch.randn(SENSED)
    quick = policy.PolicyPilot(policy.read_weights(saved), None, 0).think(seen.numpy())
    with torch.no_grad():
        assert quick == pytest.approx(network(seen[None])[0].numpy(), abs=1e-5)


def test_a_policy_flies_exactly_as_it_does_in_training(saved, monkeypatch):
    monkeypatch.setattr(policy, "ERRORS", policy.ERRORS * 0)
    world = make_world(3, "None", 0.0)
    task = Targets(1, "cpu", 1)
    task.noise = lambda count, scale: torch.zeros(1, count)
    task.air.at = lambda time, middle: torch.zeros(1, 5)
    task.state = torch.zeros(1, 17)
    task.state[0, :3], task.state[:, 6] = torch.tensor(world.start), 1
    task.state[:, 13:] = task.hover**0.5
    task.goal, task.waiting = torch.tensor(world.areas[:1]).float(), torch.full((1, 4), task.hover)
    task.memory = task.first_memory()
    network = Policy(SENSED, 4, 32)
    network.load_state_dict(torch.load(saved, weights_only=True))
    path = [task.state[0, :3].clone()]
    with torch.no_grad():
        for _ in range(60):
            task.move(network(task.sees()))
            path.append(task.state[0, :3].clone())
    pilot = policy.PolicyPilot(policy.read_weights(saved), HeldRoute(world), 0)
    flight = fly_quick(TYPICAL, Start(world.start), pilot.steer, 0.6, world.failure, 0.005, wind=world.wind)
    assert np.array(flight.states)[:121:2, :3] == pytest.approx(torch.stack(path).numpy(), abs=2e-3)


def test_everyone_starts_in_the_same_place_and_loses_the_same_motor(saved):
    answer = json.loads(compare.run({"seed": 4, "failure": "One motor"}, {"targets": (saved, True), "failures": (saved, False)}))
    numbers = np.frombuffer(base64.b64decode(answer["frames"]), "<i2")
    count = len(compare.PILOTS)
    frames = numbers[count:].reshape(FRAMES + 1, count, REPLAY["numbers"])
    assert (frames[0, :, :3] == frames[0, 0, :3]).all()
    broken = frames[-1, :, 7:11] < 0
    assert (broken == broken[0]).all() and np.flatnonzero(broken[0]).tolist() == answer["lost"]
    assert answer["pilots"]["ordinary"]["outcome"] == "Crashed"
    assert answer["pilots"]["recovery"]["outcome"] == "Recovered"
    assert answer["pilots"]["failures"]["round"] == 7 and not answer["pilots"]["failures"]["passed"]


def test_the_recovery_autopilot_lands_when_two_motors_break():
    world = make_world(4, "Two motors")
    flight = fly(world, 4, "recovery")
    assert flight["outcome"] == "Landed" and flight["ended"] - world.breaks_at < 20


def test_a_healthy_autopilot_reaches_every_area():
    flight = fly(make_world(8, "None"), 8, "ordinary")
    assert flight["outcome"] == "Finished" and len(flight["reached"]) == 4


def test_policies_that_do_not_exist_yet_are_left_out(tmp_path):
    answer = json.loads(compare.run({"seed": 1}, Trainer(tmp_path).policies(compare.TRAINED)))
    assert [pilot["ready"] for pilot in answer["pilots"].values()] == [True, True, False, False]


def test_the_newest_tested_policy_flies_when_none_has_passed(tmp_path):
    folder = tmp_path / "failures" / "run"
    folder.mkdir(parents=True)
    (folder / "plan.json").write_text("{}")
    for number in (50, 100):
        (folder / f"round-{number:04d}.pt").write_bytes(b"")
    best = Trainer(tmp_path).best_policy("failures")
    assert best is not None and best[0].name == "round-0100.pt" and best[1] is False


def test_terrain_changes_the_ground_and_nothing_else():
    flat, hills = make_world(7, "One motor", 1.5, "Flat"), make_world(7, "One motor", 1.5, "Hills")
    assert flat.ground.flat and not hills.ground.flat
    assert (flat.start, flat.areas, flat.failure, flat.wind) == (hills.start, hills.areas, hills.failure, hills.wind)
    assert {make_world(seed).ground.kind for seed in range(100)} == set(GROUNDS) - {"Any"}


def test_everything_starts_well_above_the_terrain():
    for seed in range(60):
        world = make_world(seed)
        assert all(height - world.ground.height_at(side, ahead) > 5 for side, ahead, height in (world.start, *world.areas))


def test_a_landing_on_a_hill_ends_at_the_ground():
    world = make_world(2, "Two motors", 1.5, "Hills")
    flight = fly(world, 2, "recovery")
    assert flight["ended"] is not None and flight["series"]["Height"][-1] < 0.3
    assert bool(flight["problems"]) == (flight["outcome"] == "Crashed")


def test_a_policy_shows_what_it_senses(saved):
    flight = fly(make_world(5, "None"), 5, "targets", policy.read_weights(saved))
    frames = len(flight["series"]["Height"])
    assert flight["senses"].keys() == flight["matters"].keys() and len(flight["senses"]) == 7
    assert all(len(values) == frames for table in (flight["senses"], flight["matters"]) for values in table.values())
    assert flight["senses"]["Height"][:20] == pytest.approx(flight["series"]["Height"][:20], abs=0.5)
    assert all(0 <= share <= 1 for values in flight["matters"].values() for share in values)
    assert len(flight["asked"]) == 4 and all(len(row) == frames for row in flight["asked"])
    assert "senses" not in fly(make_world(5, "None"), 5, "ordinary")


def test_a_sense_the_network_ignores_has_no_influence(saved):
    weights = [(weight.copy(), bias) for weight, bias in policy.read_weights(saved)]
    weights[0][0][:, -1] = 0
    pilot = policy.PolicyPilot(weights, HeldRoute(make_world(5, "None")), 5)
    fly_quick(TYPICAL, Start((0.0, 0.0, 10.0)), pilot.steer, 0.5)
    changes = pilot.influence()
    assert changes["Height"].max() == 0 and changes["Speed"].max() > 0


def test_flights_are_saved_opened_and_removed(tmp_path):
    shelf = compare.Shelf(tmp_path)
    body = compare.run({"seed": 4, "failure": "Two motors", "ground": "Mixed"}, dict.fromkeys(compare.TRAINED))
    tag = json.loads(body)["tag"]
    shelf.save(tag, [b"{}", body])
    shelf.save(tag, [body])
    [flight] = shelf.flights()
    assert flight["seed"] == 4 and len(flight["lost"]) == 2 and flight["kind"] == "Mixed"
    assert shelf.read(flight["name"]) == body
    shelf.remove(flight["name"])
    assert shelf.flights() == []
    with pytest.raises(ValueError):
        shelf.save(tag, [])


@pytest.mark.parametrize("name", ["../secret", "..\\secret", "/etc/passwd", "", None, 4, "20261226-000000-4--flat-0123456789abcdef/../x"])
def test_only_saved_flights_can_be_opened_or_removed(name, tmp_path):
    shelf = compare.Shelf(tmp_path)
    for touch in (shelf.read, shelf.remove):
        with pytest.raises(ValueError):
            touch(name)


def test_an_early_world_steps_aside_for_the_wanted_one():
    desk = None
    started = threading.Event()

    def make(value):
        started.set()
        for _ in range(200):
            if desk.unwanted():
                raise compare.Interrupted("later")
            time.sleep(0.01)
            if value == "wanted":
                return value
        return value

    desk = FlightDesk(make)
    stopped = []

    def early():
        try:
            desk.run("early", early=True)
        except compare.Interrupted:
            stopped.append(True)

    thread = threading.Thread(target=early)
    thread.start()
    started.wait(5)
    begun = time.perf_counter()
    assert desk.run("wanted") == "wanted"
    thread.join(5)
    assert stopped and time.perf_counter() - begun < 1
