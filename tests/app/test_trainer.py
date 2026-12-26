import json
import threading
import urllib.error
import urllib.request

import pytest

from dronesim.app.server import make_server
from dronesim.app.trainer import Trainer, planned
from dronesim.training.run import Plan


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
    monkeypatch.setattr("dronesim.app.trainer.subprocess.Popen", lambda *_, **__: Asleep())
    return Trainer(tmp_path)


def write(trainer, *lines):
    with open(trainer.folder / "log.jsonl", "a") as file:
        file.writelines(json.dumps(line) + "\n" for line in lines)


def practiced(number):
    return {"kind": "round", "round": number, "score": 5.0, "crashed": 0.5}


def exam_line(number):
    return {"kind": "test", "round": number, "score": 5.0, "held": 1.0, "crashed": 0.0, "passed": True}


def test_a_run_goes_through_every_status(trainer):
    assert trainer.now() == {"status": "none"}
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
    (trainer.folder / "problems.txt").write_text("Traceback\nRuntimeError: out of memory\n")
    trainer.worker.returncode = 1
    assert trainer.now()["status"] == "stopped" and "out of memory" in trainer.now()["problem"]


def test_only_one_run_trains_at_a_time(trainer):
    trainer.start({})
    for again in (lambda: trainer.start({}), trainer.resume):
        with pytest.raises(ValueError):
            again()


def test_starting_over_keeps_the_old_run(trainer):
    trainer.start({"seed": 1})
    trainer.pause()
    old = trainer.folder
    trainer.start({"seed": 2})
    assert old.exists() and trainer.folder != old and trainer.now()["plan"]["seed"] == 2


def test_a_half_written_line_is_ignored(trainer):
    trainer.start({})
    write(trainer, practiced(1))
    with open(trainer.folder / "log.jsonl", "a") as file:
        file.write('{"kind": "round", "ro')
    assert trainer.now()["score"] == [5.0]


def test_plans_are_checked():
    assert planned({}) == Plan()
    assert planned({"rounds": 10**9, "seed": -4}) == Plan(rounds=1000, seed=0)
    for wrong in ({"drones": 7}, {"rounds": "many"}, {"seed": float("nan")}):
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
    for path in ("/training", "/training/about"):
        with urllib.request.urlopen(address + path) as response:
            assert response.status == 200


@pytest.mark.parametrize("path", ["", "x/0", "../0", "a/b/c", "%2e%2e%2f%2e%2e/0", "x/..%2f..%2fsecret"])
def test_only_flights_of_the_shown_run_are_sent(address, path):
    with pytest.raises(urllib.error.HTTPError) as problem:
        urllib.request.urlopen(f"{address}/training/flights/{path}")
    assert problem.value.code == 404


@pytest.mark.parametrize("wish", [{}, [], {"do": "erase"}, {"do": "resume"}, {"do": "start", "plan": {"drones": 5}}, {"do": "start", "plan": 3}])
def test_impossible_wishes_are_refused(address, wish):
    request = urllib.request.Request(address + "/training", json.dumps(wish).encode(), {"Content-Type": "application/json"})
    with pytest.raises(urllib.error.HTTPError) as problem:
        urllib.request.urlopen(request)
    assert problem.value.code == 400
