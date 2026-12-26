import http.client
import itertools
import json
import math
import re
import threading
import urllib.error
import urllib.request

import pytest

from dronesim.app import sandbox
from dronesim.app.server import PAGES, make_server
from dronesim.app.settings import MOTORS, PRESETS, SETTINGS
from dronesim.engine.landing import describe_landing
from dronesim.engine.typical_drone import (
    GRAVITY,
    MASS,
    MOTOR_LIFT,
    PROPELLER_DRAG,
    SIDE_DRAG_AREA,
    describe_power,
    max_motor_speed,
)
from dronesim.engine.wear import remaining_lift


def hands_on(power):
    return {"mode": "Fixed power", "front": 50, **{motor: power for motor in MOTORS}}


NO_POWER = hands_on(0)


@pytest.fixture(scope="module")
def address():
    server = make_server(port=0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()


def post(address, body):
    request = urllib.request.Request(
        address + "/run", json.dumps(body).encode(), {"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request) as response:
        return json.load(response)


@pytest.mark.parametrize("path", [*PAGES, "/sandbox"])
def test_the_app_serves_its_pages(address, path):
    with urllib.request.urlopen(address + path) as response:
        assert response.status == 200


def test_the_app_cannot_start_twice_on_one_address(address):
    with pytest.raises(OSError):
        make_server(port=int(address.rsplit(":", 1)[1]))


def test_a_flight_runs_through_the_app(address):
    result = post(address, NO_POWER)
    assert result["outcome"] == "Crash"
    assert result["impactSpeed"] == pytest.approx(12.38, abs=0.02)


def test_unknown_choices_are_rejected(address):
    with pytest.raises(urllib.error.HTTPError) as problem:
        post(address, {"goal": "Everything"})
    assert problem.value.code == 400


@pytest.mark.parametrize("name", PRESETS)
def test_presets_only_use_real_settings(name):
    settings = {item.key: item for item in SETTINGS}
    for key, value in PRESETS[name].items():
        assert settings[key].clean(value) == value


def test_losing_both_left_motors_crashes_but_two_opposite_does_not():
    assert run_example("Lose one side", told="Told which motor")["outcome"] == "Crash"
    assert run_example("Recover from two")["outcome"] == "Still flying"


def run(**changes):
    return sandbox.run(changes)


def test_the_typical_drone_hovers_at_the_power_shown():
    assert describe_power(0.78, 433).startswith("Hovers at 45% power")
    result = run(front=50, sensor_error=0)
    assert result["power"][-1] == pytest.approx([0.45] * 4, abs=0.001)


def test_the_typical_drone_reaches_a_realistic_top_speed():
    tilt = math.radians(35)
    push = MASS * GRAVITY * math.tan(tilt)
    lift_share = MASS / (4 * MOTOR_LIFT) / math.cos(tilt)
    blades = 4 * math.sqrt(lift_share) * max_motor_speed(MOTOR_LIFT * 1000)
    body = 0.5 * 1.225 * SIDE_DRAG_AREA
    propellers = PROPELLER_DRAG * blades
    speed = (math.sqrt(propellers**2 + 4 * body * push) - propellers) / (2 * body)
    assert 19 <= speed <= 23


@pytest.mark.parametrize(
    "setting, values, measure, direction",
    [
        ("mass", (0.4, 0.78, 1.5, 3), "impactSpeed", 1),
        ("air", (0, 1, 4, 10), "impactSpeed", -1),
        ("height", (2, 5, 10, 30), "impactSpeed", 1),
        ("lift", (50, 433, 1500), "impactSpeed", 0),
        ("delay", (0, 0.03, 0.5), "impactSpeed", 0),
    ],
)
def test_each_setting_changes_a_fall_the_right_way(setting, values, measure, direction):
    results = [run(**{**NO_POWER, setting: value})[measure] for value in values]
    for before, after in zip(results, results[1:]):
        if direction:
            assert (after - before) * direction > 0
        else:
            assert after == pytest.approx(before)


def test_more_power_and_stronger_motors_climb_higher():
    for setting, values in (("power", (47, 60, 100)), ("lift", (433, 600, 1000))):
        flights = [{"power": 50, setting: value} for value in values]
        heights = [run(**hands_on(flight.pop("power")), duration=5, **flight)["height"][-1] for flight in flights]
        assert heights == sorted(heights) and heights[0] < heights[-1]


def test_landing_grades_follow_the_agreed_limits():
    assert describe_landing(1.5, 1.0, 20) == "Controlled landing"
    assert describe_landing(1.6) == "Crash"
    assert describe_landing(1, 1.1) == "Crash"
    assert describe_landing(1, 0, 21) == "Crash"
    assert describe_landing(1, 0, 360) == "Controlled landing"


def run_example(name, **changes):
    return run(**{**PRESETS[name], **changes})


def test_a_motor_that_wears_out_is_shown_failing_at_that_moment():
    result = run_example("Wear out")
    assert result["failed"] == [1]
    assert 1 < min(filter(None, result["failedAt"])) < 3
    assert result["failedAt"] == [None, min(filter(None, result["failedAt"])), None, None]
    frame = result["time"].index(min(filter(None, result["failedAt"])))
    assert result["power"][frame - 1][1] > 0
    assert result["power"][frame][1] == 0
    assert result["outcome"] == "Crash"
    assert run_example("Wear out", told="Told which motor")["outcome"] == "Still flying"


def test_wear_does_nothing_until_it_is_turned_on():
    assert run(luck=1) == run(luck=50)
    assert run(luck=1)["wear"] == [0, 0, 0, 0]


def test_the_power_note_ignores_motors_that_quit():
    note = run_example("Wear out")["power_note"]
    assert "front left 8" in note
    assert "After the failure, it needs at least 70% power" in note


@pytest.mark.parametrize("scripted, time", [("front_left", 3), ("back_left", 6)])
def test_the_autopilot_is_told_about_whichever_motor_fails_first(scripted, time):
    result = run_example("Wear out", told="Told which motor", **{f"{scripted}_state": "Breaks", f"{scripted}_time": time})
    assert min(filter(None, result["failedAt"])) < 3
    assert min(result["height"][: int(5.9 / 0.005)]) > 5


LATER_BREAK = {"back_right_state": "Breaks", "back_right_time": 6.32}


def test_the_recovery_autopilot_survives_an_opposite_motor_breaking_later():
    result = run_example("Recover from one", **LATER_BREAK)
    assert result["failedAt"] == [None, 2, None, 6.32]
    assert result["outcome"] == "Still flying"
    assert min(result["height"]) > 5


@pytest.mark.parametrize("name", ["Fly a route", "Recover from one", "Recover in wind", "One weak motor", "Land"])
def test_breaking_a_motor_never_changes_what_already_happened(name):
    before, after = run_example(name, duration=8), run_example(name, duration=8, **LATER_BREAK)
    frame = int(6.32 / 0.005) + 1
    for reading in ("side", "forward", "height", "axes"):
        assert before[reading][:frame] == after[reading][:frame]
    assert before["side"] != after["side"]


def test_a_told_pilot_lands_normally_until_the_motor_breaks():
    landing = run_example("Land", told="Told which motor", duration=8)
    broken = run_example("Land", told="Told which motor", duration=8, **LATER_BREAK)
    frame = int(6.32 / 0.005) + 1
    assert landing["height"][:frame] == broken["height"][:frame]
    assert landing["height"][frame] < 2


def test_a_break_planned_after_the_flight_does_not_count():
    result = run(duration=5, front_left_state="Breaks", front_left_time=9)
    assert result["failed"] == [] and "After the failure" not in result["power_note"]


def test_a_later_break_it_cannot_handle_is_explained():
    result = run_example("Recover from one", back_left_state="Breaks", back_left_time=6)
    assert result["outcome"] == "Crash"
    assert "can't handle the later failure" in result["power_note"]


def test_a_failure_after_landing_does_not_count():
    result = run_example("Wear out", back_left_state="Breaks", back_left_time=6)
    assert result["impactTime"] < 6
    assert result["failed"] == [1]
    assert "After the failure, it needs at least" in result["power_note"]


def test_a_worn_motor_is_shown_working_harder():
    last_second = run_example("One weak motor")["effort"][-200:]
    right, left = (sum(effort[motor] for effort in last_second) for motor in (0, 1))
    assert left == pytest.approx(right / remaining_lift(0.95), rel=0.02)


def test_a_worn_motor_never_starts_already_broken():
    for seed in range(1, 11):
        result = run(wear_speed=1, luck=seed, **{f"{motor}_wear": 100 for motor in MOTORS})
        assert 0 not in result["failedAt"]


def test_the_power_note_makes_sense_at_the_edges():
    assert "1.04 times" in describe_power(1, 260)
    assert "No motors are left" in describe_power(0.78, 433, lost=4, left_lift=0)
    assert "No motors are left" in describe_power(5, 433, lost=4, left_lift=0)


def test_the_note_says_when_the_recovery_autopilot_cannot_help():
    note = run(front_left_state="Breaks", back_left_state="Breaks", told="Told which motor")["power_note"]
    assert "can't handle" in note


def test_wind_pushes_the_way_the_slider_says():
    gust = {"gustiness": 0, "wind": 8}
    right, forward = run(wind_way=90, **gust), run(wind_way=0, **gust)
    assert max(right["side"]) > 0.3
    assert abs(right["forward"][-1]) < 0.05
    assert max(forward["forward"]) > 0.3


def test_the_calm_day_barely_moves_the_drone():
    calm = run_example("Calm day")
    assert max(map(math.hypot, calm["side"], calm["forward"])) < 0.3
    assert 0.5 < max(math.hypot(*wind) for wind in calm["wind"]) < 3


def test_recovering_works_in_wind():
    assert run_example("Recover in wind")["outcome"] == "Still flying"


def test_hovering_in_strong_wind_wears_motors_faster():
    stay = {"wear_speed": 5, "quits": "Off"}
    assert sum(run(wind=12, **stay)["wear"]) > sum(run(**stay)["wear"])


def test_it_holds_its_place_in_the_wind_dji_rates_similar_drones_for():
    result = run(wind=12)
    assert result["outcome"] == "Still flying"
    assert max(map(math.hypot, result["side"], result["forward"])) < 6


def test_wind_settings_that_do_nothing_are_hidden_by_rules_that_exist():
    settings = {item.key: item for item in SETTINGS}
    for key in ("sudden_time", "wind_way", "gustiness", "wind_seed"):
        assert settings[key].only_above_zero
        assert all(name in settings for name in settings[key].only_above_zero)
    still = run()
    changed = run(sudden_time=4, wind_way=200, gustiness=3, wind_seed=9)
    assert changed["side"] == still["side"] and changed["height"] == still["height"]


@pytest.mark.parametrize("name", ["Land", "Land on two motors"])
def test_the_landing_examples_land_gently(name):
    result = run_example(name)
    assert result["outcome"] == "Controlled landing"
    assert result["problems"] == []
    assert result["impactTime"] < 20


def test_crashes_say_what_went_wrong():
    assert "too fast downward" in run_example("Lose one side")["problems"]


def test_the_app_says_when_a_drone_is_too_damaged():
    stay = {"told": "Told which motor"}
    assert "too damaged" in run(front_right_state="Breaks", back_left_state="Breaks", **stay)["power_note"]
    assert "too damaged" not in run(front_left_state="Breaks", **stay)["power_note"]


def test_wear_is_sent_over_time_so_the_propellers_can_show_it():
    worn = run(front_left_wear=50)
    assert len(worn["ages"]) == len(worn["time"])
    assert worn["ages"][-1] == pytest.approx(worn["wear"], abs=0.001)
    assert run()["ages"] is None


def test_every_script_the_page_needs_is_served():
    for file in (file for file in PAGES.values() if file.suffix != ".woff2"):
        for needed in re.findall(r'(?:from |src=|href=)"(/[^"]+)"', file.read_text(encoding="utf-8")):
            assert needed in PAGES


def test_the_drone_starts_where_it_is_put():
    result = run(start_side=-7, start_forward=12, height=4)
    assert [result[way][0] for way in ("side", "forward", "height")] == [-7, 12, 4]
    assert [result[way][-1] for way in ("side", "forward", "height")] == pytest.approx([-7, 12, 4], abs=0.3)


def test_the_drone_visits_every_area_in_order():
    route = PRESETS["Fly a route"]["route"]
    result = run_example("Fly a route")
    assert None not in result["reached"]
    assert result["reached"] == sorted(result["reached"])
    for time, (side, forward, height, radius) in zip(result["reached"], route):
        frame = result["time"].index(time)
        assert math.hypot(result["side"][frame] - side, result["forward"][frame] - forward) < radius + 0.1
        assert abs(result["height"][frame] - height) < 1.1


def test_it_finishes_a_route_after_losing_a_motor():
    result = run_example("Recover on a route")
    assert result["failed"] == [1]
    assert None not in result["reached"]
    assert result["outcome"] == "Still flying"


def test_it_lands_in_the_last_area():
    result = run(route=[[6, 0, 8, 1], [6, 9, 8, 1]], goal="Land", duration=30)
    assert result["outcome"] == "Controlled landing"
    assert [result["side"][-1], result["forward"][-1]] == pytest.approx([6, 9], abs=1)


@pytest.mark.parametrize("broken", [group for size in range(5) for group in itertools.combinations(range(4), size)])
def test_any_group_of_motors_can_break(broken):
    states = {f"{MOTORS[motor]}_state": "Breaks" for motor in broken}
    for told in ("Not told", "Told which motor"):
        result = run(told=told, duration=5, **states)
        assert result["failed"] == list(broken)
        assert all(power == 0 for motor in broken for power in result["power"][-1][motor : motor + 1])


@pytest.mark.parametrize("route", ["here", [[1, 2, 3]], [[1, 2, "x", 1]], [[0, 0, float("nan"), 1]], [[0, 0, 5, 1]] * 13])
def test_impossible_routes_are_refused(route):
    with pytest.raises(ValueError):
        run(route=route)


def test_areas_outside_the_arena_are_pulled_back_in():
    settings = {item.key: item for item in SETTINGS}
    assert settings["route"].clean([[99, -99, 0, 50]]) == [[20, -20, 1, 6]]


def test_long_flights_are_thinned_out():
    result = run(duration=60)
    assert result["time"][-1] == pytest.approx(60, abs=0.02)
    assert len(result["time"]) <= 4001
    assert {len(result[key]) for key in ("height", "power", "effort", "axes", "wind")} == {len(result["time"])}


@pytest.mark.parametrize("start, target", [(10, 30), (1, 10), (10, 16)])
def test_the_3d_autopilot_can_climb_a_long_way(start, target):
    result = sandbox.run({"height": start, "route": [[4, 4, target, 1]]})
    assert result["impactTime"] is None
    assert result["height"][-1] == pytest.approx(target, abs=0.5)
    assert max(result["tilt"]) < 45


@pytest.mark.parametrize(
    "body", ['{"mass":1' + "0" * 400 + "}", "[" * 100000]
)
def test_the_app_answers_impossible_requests(body):
    server = make_server(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        connection = http.client.HTTPConnection(*server.server_address, timeout=10)
        connection.request("POST", "/run", body, {"Content-Type": "application/json"})
        assert connection.getresponse().status == 400
    finally:
        server.shutdown()
        server.server_close()


def test_the_power_note_mentions_the_remaining_motors():
    assert "remaining 2 motors need at least 90%" in describe_power(0.78, 433, lost=2)
    assert "can't hold it up" in describe_power(1.2, 433, lost=2)
    assert "0.99" in describe_power(1.75, 433)
