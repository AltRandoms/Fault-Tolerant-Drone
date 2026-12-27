import json
import threading
import time
import urllib.error
import urllib.request
from dataclasses import asdict

import pytest

from dronesim.app.server import make_server
from dronesim.app.trainer import Trainer, planned
from dronesim.training import hardware
from dronesim.training.fit import best_plan
from dronesim.training.phases import PHASES
from dronesim.training.run import START, Plan, Run, claim

ROUNDS_NEEDED = PHASES["hover"].rounds_needed


class Asleep:
    returncode = None

    def __init__(self):
        self.stdin = self

    def poll(self):
        return self.returncode

    def close(self):
        self.returncode = 0

    def wait(self):
        pass


@pytest.fixture
def trainer(tmp_path, monkeypatch):
    hardware.found()
    monkeypatch.setattr("dronesim.app.trainer.subprocess.Popen", lambda *_, **__: Asleep())
    return Trainer(tmp_path)


def write(trainer, *lines):
    with open(trainer.folder() / "log.jsonl", "a") as file:
        file.writelines(json.dumps(line) + "\n" for line in lines)


def practiced(number):
    return {"kind": "round", "round": number, "score": 5.0, "crashed": 0.5}


def exam_line(number):
    return {"kind": "test", "round": number, "score": 5.0, "held": 1.0, "crashed": 0.0, "passed": True}


def test_a_run_goes_through_every_status(trainer):
    assert trainer.now()["status"] == "none"
    assert trainer.ask({"do": "start", "plan": {"rounds": 20}})["status"] == "starting"
    write(trainer, exam_line(0), practiced(1))
    assert trainer.now()["status"] == "training"
    assert trainer.ask({"do": "pause"})["status"] == "paused"
    assert trainer.ask({"do": "resume"})["status"] == "starting"
    write(trainer, practiced(20), exam_line(20))
    trainer.worker.returncode = 0
    assert trainer.now()["status"] == "finished"
    assert [test["round"] for test in trainer.now()["tests"]] == [0, 20]


def test_a_run_that_breaks_says_why(trainer):
    trainer.start({})
    (trainer.folder() / "problems.txt").write_text("Traceback\nRuntimeError: out of memory\n")
    trainer.worker.returncode = 1
    assert trainer.now()["status"] == "stopped" and "out of memory" in trainer.now()["problem"]


def test_a_graphics_card_fault_is_explained(trainer):
    trainer.start({})
    lines = ["Traceback", "torch.AcceleratorError: CUDA error: an illegal memory access was encountered", "Returning 700 from cuStreamSynchronize"]
    (trainer.folder() / "problems.txt").write_text("\n".join(lines))
    trainer.worker.returncode = 1
    assert "graphics card" in trainer.now()["problem"]


def test_only_one_run_trains_at_a_time(trainer):
    trainer.start({})
    for again in (lambda: trainer.start({}), trainer.resume):
        with pytest.raises(ValueError):
            again()


def test_starting_over_keeps_the_old_run(trainer):
    trainer.start({"seed": 1})
    trainer.pause()
    old = trainer.folder()
    trainer.start({"seed": 2})
    assert old.exists() and trainer.folder() != old and trainer.now()["plan"]["seed"] == 2


def test_targets_opens_once_hover_has_passed_and_starts_from_that_policy(trainer):
    assert not trainer.now("targets")["phases"]["targets"]["open"]
    trainer.start({"rounds": 20})
    hover = trainer.folder()
    write(trainer, exam_line(10), {**exam_line(20), "passed": False})
    (hover / "round-0010.pt").write_text("good")
    (hover / "round-0020.pt").write_text("worse")
    assert trainer.now()["phases"] == {"hover": {"open": True, "passed": True}, "targets": {"open": True, "passed": False}, "failures": {"open": False, "passed": False}}
    trainer.pause()
    answer = trainer.ask({"do": "start", "phase": "targets"})
    assert answer["status"] == "starting" and answer["plan"]["rounds"] == PHASES["targets"].rounds
    assert (trainer.folder("targets") / START).read_text() == "good"
    assert trainer.now("hover")["status"] == "finished" and trainer.now("hover")["busy"] == "targets"
    with pytest.raises(ValueError):
        trainer.start({})


def test_a_half_written_line_is_ignored(trainer):
    trainer.start({})
    write(trainer, practiced(1))
    with open(trainer.folder() / "log.jsonl", "a") as file:
        file.write('{"kind": "round", "ro')
    assert trainer.now()["score"] == [5.0]


def test_plans_are_checked():
    assert planned({}) == Plan()
    assert planned({"rounds": 10**9, "seed": -4}) == Plan(rounds=5000, seed=0)
    assert planned({"worlds": "fixed"}).worlds == "fixed"
    for wrong in ({"worlds": "mine"}, {"drones": 7}, {"rounds": "many"}, {"seed": float("nan")}):
        with pytest.raises(ValueError):
            planned(wrong)


@pytest.fixture
def address(tmp_path):
    (tmp_path / "secret.flights").write_text("no")
    server = make_server(0, tmp_path / "runs")
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


def test_the_app_answers_about_training(address):
    for path in ("/training/hover", "/training/targets", "/training/about"):
        with urllib.request.urlopen(address + path) as response:
            assert response.status == 200


@pytest.mark.parametrize("path", ["", "hover/x/0", "../0", "hover/../0", "a/b/c", "hover/a/b/c", "%2e%2e%2f%2e%2e/x/0", "hover/x/..%2f..%2fsecret"])
def test_only_flights_of_the_shown_run_are_sent(address, path):
    with pytest.raises(urllib.error.HTTPError) as problem:
        urllib.request.urlopen(f"{address}/training/flights/{path}")
    assert problem.value.code == 404


@pytest.mark.parametrize("wish", [{}, [], {"do": "erase"}, {"do": "resume"}, {"do": "start", "plan": {"drones": 5}}, {"do": "start", "plan": 3}, {"do": "start", "phase": "../hover"}, {"do": "start", "phase": "targets"}])
def test_impossible_wishes_are_refused(address, wish):
    request = urllib.request.Request(address + "/training", json.dumps(wish).encode(), {"Content-Type": "application/json"})
    with pytest.raises(urllib.error.HTTPError) as problem:
        urllib.request.urlopen(request)
    assert problem.value.code == 400


ROUND_TIMES = {256: 0.38, 1024: 0.43, 4096: 0.37, 16384: 0.39}


def speeds(**changes):
    return [{"drones": drones, "round": ROUND_TIMES[drones], "memory": drones / 8192, **changes} for drones in ROUNDS_NEEDED]


def test_auto_set_picks_the_soonest_plan_that_fits_in_memory():
    assert best_plan(ROUNDS_NEEDED, speeds(), 3, 16)["plan"]["drones"] == 4096
    assert best_plan(ROUNDS_NEEDED, speeds(), 3, 0.2)["plan"]["drones"] == 1024
    assert best_plan(ROUNDS_NEEDED, speeds(memory=9), 3, 1) is None
    slow = [{**speed, "round": speed["drones"] / 1000} for speed in speeds()]
    assert best_plan(ROUNDS_NEEDED, slow, 3, 16)["plan"]["drones"] == 256


@pytest.mark.parametrize("test_time", [0.01, 3, 500])
def test_auto_set_always_gives_a_plan_the_app_accepts(test_time):
    for memory in (0.1, 1, 16):
        plan = best_plan(ROUNDS_NEEDED, speeds(), test_time, memory)["plan"]
        assert {**asdict(planned(plan)), **plan} == asdict(planned(plan))
        assert plan["rounds"] / plan["every"] >= 4


def test_the_speed_test_reports_and_can_be_cancelled(trainer):
    assert trainer.ask({"do": "fit"})["fit"] == {"status": "measuring", "done": 0, "of": len(ROUNDS_NEEDED) + 1}
    with pytest.raises(ValueError):
        trainer.start({})
    lines = [{"test": 3}, *speeds(), {"done": True}]
    (trainer.gauge_folder / "speed.jsonl").write_text("".join(json.dumps(line) + "\n" for line in lines))
    assert trainer.now()["fit"]["status"] == "done"
    assert "fit" not in trainer.ask({"do": "stop_fit"})
    trainer.start({})


def test_a_speed_test_that_breaks_says_why(trainer):
    trainer.fit({})
    (trainer.gauge_folder / "problems.txt").write_text("Traceback\ntorch.OutOfMemoryError: CUDA out of memory\n")
    trainer.gauge.returncode = 1
    assert "memory" in trainer.now()["fit"]["problem"]


def test_hardware_choices_stay_inside_this_computer():
    first = hardware.found()["devices"][0]
    assert hardware.chosen({}) == hardware.usual()
    assert hardware.chosen({"memory": 10**6, "cores": 10**6}) == hardware.Hardware(first["device"], first["memory"], hardware.found()["cores"])
    assert hardware.chosen({"memory": -1, "cores": 0}).cores == 1
    for wrong in ({"device": "toaster"}, {"memory": float("nan")}, {"cores": "all"}):
        with pytest.raises(ValueError):
            hardware.chosen(wrong)


def test_the_hardware_is_saved_with_the_run(trainer):
    trainer.start({}, {"device": "processor", "memory": 4, "cores": 2})
    saved = hardware.load(trainer.folder() / "hardware.json")
    assert saved == hardware.Hardware("processor", 4, 2)
    assert saved.surroundings["CUDA_VISIBLE_DEVICES"] == ""


def test_a_run_still_being_saved_by_an_older_app_is_not_trained_twice(trainer):
    trainer.ask({"do": "start"})
    trainer.ask({"do": "pause"})
    held = claim(trainer.folder())
    with pytest.raises(ValueError, match="still being saved"):
        trainer.ask({"do": "resume"})
    held.close()
    assert trainer.ask({"do": "resume"})["status"] == "starting"


def test_recordings_show_up_and_can_be_discarded(trainer):
    trainer.ask({"do": "start"})
    folder = trainer.folder()
    write(trainer, exam_line(0), *(practiced(number) for number in range(1, 21)))
    clips = trainer.recorded(folder)
    clips.mkdir(parents=True)
    (clips / "0010.flights").write_bytes(b"flight")
    quick = ({"round": number, "score": 5.0, "held": 0.5} for number in (10, 11, 30))
    (folder / "quick-7.jsonl").write_text("".join(json.dumps(line) + "\n" for line in quick))
    now = trainer.now()
    assert [(line["round"], line["recorded"]) for line in now["quick"]] == [(10, True), (11, False)]
    assert now["recordings"] == 1 and trainer.flights("hover", folder.name, "10") == (b"flight", False)
    now = trainer.ask({"do": "discard"})
    assert now["recordings"] == 0 and not any(line["recorded"] for line in now["quick"]) and len(now["quick"]) == 2


def test_a_new_run_clears_the_recordings_of_the_last_one(trainer):
    trainer.ask({"do": "start"})
    trainer.recorded(trainer.folder()).mkdir(parents=True)
    trainer.ask({"do": "pause"})
    trainer.ask({"do": "start"})
    assert trainer.now()["recordings"] == 0 and not list(trainer.recordings.glob("*/*"))


def test_a_discarded_folder_does_not_stop_the_training(tmp_path, monkeypatch):
    monkeypatch.setattr("dronesim.training.hover.Hover.steps", 40)
    (tmp_path / "plan.json").write_text(json.dumps(asdict(Plan(drones=16, rounds=2))))
    run = Run(tmp_path, "cpu", tmp_path / "gone")
    run.record()
    assert not (tmp_path / "gone").exists()


class Finishing(Asleep):
    def __init__(self):
        super().__init__()
        self.done = threading.Event()

    def close(self):
        pass

    def wait(self):
        self.done.wait(5)
        self.returncode = 0


def leave_while_saving(trainer, monkeypatch):
    monkeypatch.setattr("dronesim.app.trainer.subprocess.Popen", lambda *_, **__: Finishing())
    trainer.ask({"do": "start"})
    write(trainer, practiced(1))
    left = trainer.ask({"do": "discard"})
    late = trainer.recorded(trainer.folder())
    late.mkdir(parents=True)
    (late / "0001.flights").write_bytes(b"late")
    return left


def test_leaving_pauses_and_clears_recordings_that_come_late(trainer, monkeypatch):
    assert leave_while_saving(trainer, monkeypatch)["status"] == "pausing"
    trainer.worker.done.set()
    for _ in range(100):
        if not trainer.now()["recordings"]:
            break
        time.sleep(0.02)
    assert trainer.now()["recordings"] == 0 and trainer.now()["status"] == "paused"


def test_continuing_right_after_leaving_keeps_the_new_recordings(trainer, monkeypatch):
    leave_while_saving(trainer, monkeypatch)
    before = trainer.worker
    before.returncode = 0
    trainer.ask({"do": "resume"})
    assert trainer.now()["recordings"] == 0
    fresh = trainer.recorded(trainer.folder())
    fresh.mkdir(parents=True, exist_ok=True)
    (fresh / "0002.flights").write_bytes(b"new")
    before.done.set()
    time.sleep(0.1)
    assert trainer.now()["recordings"] == 1
