import math

import numpy as np
import pytest
import torch

from dronesim.app.sandbox import describe_ground, run
from dronesim.app.settings import PRESETS
from dronesim.engine.drone import Failure, Start, fly
from dronesim.engine.landing import describe_landing, landed_well, landing_problems, touchdown
from dronesim.engine.quick_drone import fly_quick
from dronesim.engine.terrain import ARENA, FLAT, GAP, KINDS, PIECES, REACH, Piece, Terrain, TerrainField, slope_grids
from dronesim.engine.wind import Wind
from dronesim.spotter.flights import TYPICAL

UNEVEN = [Terrain(kind, 4, 16, 3) for kind in KINDS if kind != "Flat"]
places = pytest.mark.parametrize("ground", UNEVEN, ids=lambda ground: ground.kind)
EVERYWHERE = [(x * 0.7 - 21, y * 0.7 - 21) for x in range(61) for y in range(61)]


@places
def test_the_highest_and_lowest_points_match_the_setting(ground):
    inside = [ground.height_at(x / 2, y / 2) for x in range(-40, 41) for y in range(-40, 41)]
    assert min(inside) == pytest.approx(0, abs=1e-9)
    assert max(inside) == pytest.approx(4)


@places
def test_the_ground_is_level_far_away(ground):
    for x, y in ((REACH, 0), (0, -REACH - 1), (500, 3), (-1e9, 1e9)):
        assert ground.height_at(x, y) == 0
        assert ground.normal_at(x, y) == (0, 0, 1)


@places
def test_a_seed_always_makes_the_same_ground_and_another_seed_does_not(ground):
    same = Terrain(ground.kind, 4, 16, 3)
    other = Terrain(ground.kind, 4, 16, 4)
    assert same.rows == ground.rows
    assert other.rows != ground.rows


@places
def test_the_normal_matches_the_slope(ground):
    for x, y in ((3, -7.5), (-12, 0.5), (18.5, 18.5)):
        slope_x = (ground.height_at(x + GAP, y) - ground.height_at(x - GAP, y)) / (2 * GAP)
        slope_y = (ground.height_at(x, y + GAP) - ground.height_at(x, y - GAP)) / (2 * GAP)
        nx, ny, nz = ground.normal_at(x, y)
        assert math.hypot(nx, ny, nz) == pytest.approx(1)
        assert (-nx / nz, -ny / nz) == pytest.approx((slope_x, slope_y), abs=1e-5)


def test_both_versions_of_the_ground_agree():
    grounds = [(FLAT, *UNEVEN)[index % 4] for index in range(400)]
    spots = torch.rand(400, 3, dtype=torch.float64, generator=torch.Generator().manual_seed(0)) * 80 - 40
    together = TerrainField(grounds).height_at(spots).tolist()
    alone = [ground.height_at(x, y) for ground, (x, y, _) in zip(grounds, spots.tolist())]
    assert together == pytest.approx(alone, abs=1e-9)


@places
def test_both_versions_of_the_physics_land_in_the_same_place(ground):
    drone = TYPICAL
    start = Start((4.0, -6.0, ground.height_at(4, -6) + 3), (2.0, 1.0, 0.0))
    wind = Wind(6, 40, seed=2)
    slow = fly([drone], [start], lambda time, state: torch.full((1, 4), 0.3, dtype=torch.float64), 3, winds=[wind], grounds=[ground])
    quick = fly_quick(drone, start, lambda time, state: [0.3] * 4, 3, Failure(), wind=wind, ground=ground)
    assert quick.impact is not None
    assert slow.impact_time[0].item() == pytest.approx(quick.impact_time, abs=1e-6)
    assert slow.impact[0].tolist() == pytest.approx(quick.impact, abs=1e-6)
    assert quick.impact[2] == pytest.approx(ground.height_at(*quick.impact[:2]), abs=1e-3)
    assert quick.states[-1][2] == ground.height_at(*quick.states[-1][:2])


def test_landing_is_judged_against_the_slope():
    slope = math.radians(30)
    normal = torch.tensor([[-math.sin(slope), 0, math.cos(slope)]], dtype=torch.float64)
    sideways = torch.tensor([[0, -math.sin(slope), math.cos(slope)]], dtype=torch.float64)
    level = torch.zeros(1, 13, dtype=torch.float64)
    level[0, 5], level[0, 6] = -0.6, 1
    down, side, tilt, *_ = touchdown(level, normal)[0].tolist()
    assert (down, side, tilt) == pytest.approx((0.6 * math.cos(slope), 0.6 * math.sin(slope), 30))
    assert landed_well(level).item() and not landed_well(level, normal).item()
    matching = level.clone()
    matching[0, 6], matching[0, 8] = math.cos(-slope / 2), math.sin(-slope / 2)
    assert touchdown(matching, normal)[0, 2].item() == pytest.approx(0, abs=1e-5)
    assert touchdown(level, sideways)[0, 2].item() == pytest.approx(30)
    matching[0, 7], matching[0, 8] = math.sin(slope / 2), 0
    assert touchdown(matching, sideways)[0, 2].item() == pytest.approx(0, abs=1e-5)


def test_the_ground_is_only_blamed_when_it_is_too_steep():
    assert landing_problems(0.5, 0, 30, 0, 0, 30) == ["ground too steep"]
    assert landing_problems(0.5, 0, 30, 0, 0, 5) == ["tilted too far"]
    assert landing_problems(0.5, 0, 160, 0, 0, 25, 180) == ["tilted too far", "ground too steep"]


def test_no_drone_lands_on_a_striped_slope():
    assert landing_problems(0.5, 0, 0, 0, 0, 25, 25) == ["ground too steep"]
    slope = math.radians(25)
    leaning = torch.zeros(1, 13, dtype=torch.float64)
    leaning[0, 5], leaning[0, 6], leaning[0, 8] = -0.6, math.cos(slope / 2), math.sin(slope / 2)
    normal = torch.tensor([[math.sin(slope), 0, math.cos(slope)]], dtype=torch.float64)
    assert touchdown(leaning, normal)[0, 2].item() == pytest.approx(0, abs=1e-5)
    assert not landed_well(leaning, normal).item()


@pytest.mark.parametrize("size, height", [(1.5, 8), (2, 4), (3, 3)])
def test_a_sharp_crest_is_not_a_landing_place(size, height):
    result = run({"ground_pieces": [["Ridge", 0, 0, size, height, 0]], "goal": "Land", "route": [[0, 0, 4, 1]], "height": 4})
    assert "ground too steep" in result["problems"]


@pytest.mark.parametrize("size", [1.5, 3, 6, 15])
def test_a_cliff_reaches_its_height_and_faces_its_direction(size):
    ground = Terrain("Flat", pieces=(Piece("Cliff", 0, 0, size, 4, 90),))
    assert max(ground.height_at(-x / 4, 0) for x in range(4 * 15)) == pytest.approx(4, abs=0.5)
    assert ground.height_at(1, 0) == pytest.approx(0, abs=0.01)


def test_mixed_ground_always_has_flat_and_steep_parts():
    for seed in range(30):
        right, up = slope_grids(Terrain("Mixed", 5, 16, seed))
        steep = np.degrees(np.arctan(np.hypot(right, up)))[24:-24, 24:-24]
        assert (steep < 5).mean() > 0.12 and (steep > 20).mean() > 0.02


@pytest.mark.parametrize("kind", PIECES)
def test_a_piece_changes_only_the_ground_around_it(kind):
    before, piece = Terrain("Hills", 4, 16, 3), Piece(kind, 4, -3, 6, 3, 40)
    after = Terrain("Hills", 4, 16, 3, (piece,))
    changes = {spot: after.height_at(*spot) - before.height_at(*spot) for spot in EVERYWHERE}
    assert any(abs(change) > 0.1 for change in changes.values())
    assert all(abs(change) < 1e-9 for (x, y), change in changes.items() if math.hypot(x - 4, y + 3) > 6 * math.sqrt(2) + GAP)
    middle = {"Hill": 3, "Plateau": 3, "Dip": -3, "Flat": 0, "Ridge": 3}.get(kind)
    if middle is not None:
        assert after.height_at(4, -3) - before.height_at(4, -3) == pytest.approx(middle, abs=0.05)


def test_a_flat_spot_makes_a_steep_slope_landable():
    steep = Terrain("Hills", 8, 12, 5)
    x, y = min(EVERYWHERE, key=lambda spot: steep.normal_at(*spot)[2])
    level = Terrain("Hills", 8, 12, 5, (Piece("Flat", x, y, 5),))
    assert steep.normal_at(x, y)[2] < math.cos(math.radians(20)) < 0.9999 < level.normal_at(x, y)[2]


@pytest.mark.parametrize("wrong", [["Moon", 0, 0, 5, 3, 0], ["Hill", 0, 0, 5, 3], ["Hill", 0, 0, 5, math.nan, 0], "Hill", [["Hill"], 0, 0, 5, 3, 0]])
def test_impossible_pieces_are_refused(wrong):
    with pytest.raises(ValueError):
        run({"ground_pieces": [wrong]})
    with pytest.raises(ValueError):
        run({"ground_pieces": [["Hill", 0, 0, 5, 3, 0]] * 25})
    assert describe_landing(0.5, 0, 15, 0, 0, 15) == "Controlled landing"


@pytest.mark.parametrize("wrong", [{"kind": "Moon"}, {"height": -1}, {"height": math.inf}, {"size": 1}, {"seed": 1.5}, {"seed": -1}])
def test_impossible_grounds_are_refused(wrong):
    with pytest.raises(ValueError):
        Terrain(**{"kind": "Hills", **wrong})


def test_one_lost_flight_does_not_stop_the_others():
    field = TerrainField([UNEVEN[0]] * 3)
    spots = torch.tensor([[math.nan, 0, 0], [math.inf, 0, 0], [3, 4, 0]], dtype=torch.float64)
    assert field.height_at(spots).tolist() == pytest.approx([0, 0, UNEVEN[0].height_at(3, 4)])


def test_a_drone_cannot_start_inside_a_hill():
    ground = UNEVEN[0]
    x, y = max(EVERYWHERE, key=lambda spot: ground.height_at(*spot))
    with pytest.raises(ValueError, match="above the ground"):
        fly_quick(TYPICAL, Start((x, y, 1.0)), lambda time, state: [0.5] * 4, 1, ground=ground)


def test_the_landing_autopilot_lands_softly_on_hills():
    result = run(PRESETS["Land on hills"])
    assert result["outcome"] == "Controlled landing"
    assert result["impactSpeed"] < 0.8
    assert result["height"][-1] == 0 and result["altitude"][-1] > 0


def test_the_route_is_flown_at_its_height_above_the_ground():
    values = {"ground": "Hills", "ground_height": 8, "route": [[-8, 6, 5, 2], [9, 5, 5, 2]], "sensor_error": 0}
    result = run(values)
    assert None not in result["reached"]
    assert result["height"][-1] == pytest.approx(5, abs=0.1)


def test_flat_ground_changes_nothing():
    assert run({"goal": "Land", "ground": "Flat", "ground_seed": 9}) == run({"goal": "Land"})


def test_the_page_gets_the_same_ground_as_the_physics():
    values = {"ground": "Rough", "ground_seed": 8}
    sent, ground = describe_ground(values), Terrain("Rough", 4, 16, 8)
    wide = round(2 * sent["reach"] / sent["gap"]) + 1
    assert len(sent["heights"]) == wide**2
    x, y = 5.0, -7.5
    index = round((y + sent["reach"]) / sent["gap"]) * wide + round((x + sent["reach"]) / sent["gap"])
    assert sent["heights"][index] / 1000 == pytest.approx(ground.height_at(x, y), abs=0.0006)
    assert 0 < sent["gentle"] < 1 and ARENA == 20
    assert describe_ground({}) == {**describe_ground({}), "heights": [], "gentle": 1}
