import http.client
import json
import threading

import pytest

from dronesim.app import server as app
from dronesim.app.trainer import Trainer


def running(runs):
    server = app.make_server(port=0, runs=runs)
    thread = threading.Thread(target=lambda: (server.serve_forever(), server.server_close()))
    thread.start()
    return server, thread, f"http://127.0.0.1:{server.server_port}"


@pytest.fixture
def opened(monkeypatch):
    pages = []
    monkeypatch.setattr(app.webbrowser, "open", pages.append)
    return pages


def test_starting_again_opens_the_same_version(tmp_path, opened):
    server, thread, address = running(tmp_path)
    assert app.open_server(address, server.server_port, tmp_path) is None
    assert opened == [address] and thread.is_alive()
    app.ask_running(address, "/quit", b"{}")
    thread.join(10)
    assert not thread.is_alive()


def test_starting_again_replaces_an_older_version(tmp_path, opened, monkeypatch):
    server, thread, address = running(tmp_path)
    ask = app.ask_running
    monkeypatch.setattr(app, "ask_running", lambda *wish: {**ask(*wish), "version": "older"})
    fresh = app.open_server(address, server.server_port, tmp_path)
    thread.join(10)
    assert fresh.server_port == server.server_port and not thread.is_alive() and not opened
    fresh.server_close()


def test_an_older_version_that_is_training_is_left_alone(tmp_path, opened, monkeypatch, capsys):
    server, thread, address = running(tmp_path)
    monkeypatch.setattr(app, "ask_running", lambda *wish: {"version": "older", "busy": True})
    assert app.open_server(address, server.server_port, tmp_path) is None
    assert thread.is_alive() and not opened and "Pause it there first" in capsys.readouterr().out
    server.shutdown()
    thread.join(10)


@pytest.mark.parametrize("answer", [OSError(), http.client.BadStatusLine("SSH"), {"name": "other"}, [], {"version": "3.1"}])
def test_a_program_that_cannot_be_replaced_is_never_opened(answer, tmp_path, opened, monkeypatch, capsys):
    server, thread, address = running(tmp_path)

    def reply(*wish):
        if isinstance(answer, Exception):
            raise answer
        return answer

    monkeypatch.setattr(app, "ask_running", reply)
    assert app.open_server(address, server.server_port, tmp_path) is None
    assert not opened and "Ctrl+C" in capsys.readouterr().out
    server.shutdown()
    thread.join(10)


def test_unchanged_pages_are_not_sent_twice_and_the_connection_stays_open(tmp_path):
    server, thread, _ = running(tmp_path)
    line = http.client.HTTPConnection("127.0.0.1", server.server_port)
    line.request("GET", "/app.js")
    first = line.getresponse()
    assert len(first.read()) > 1000
    assert first.headers.get_all("Cache-Control") == ["no-cache"]
    socket = line.sock
    line.request("GET", "/app.js", headers={"If-None-Match": first.headers["ETag"]})
    second = line.getresponse()
    assert second.status == 304 and second.read() == b"" and line.sock is socket
    line.request("POST", "/nowhere", "x" * 500)
    assert line.getresponse().status == 400
    line.close()
    server.shutdown()
    thread.join(10)


def test_the_page_asks_for_every_script_at_once():
    body = app.PAGES["/"][0].decode()
    assert all(f'rel="modulepreload" href="{path}"' in body for path in app.PAGES if path.endswith(".js"))


def test_smaller_answers_keep_the_numbers():
    numbers = [index / 7 for index in range(500)]
    small = json.loads(app.compact({"height": numbers, "ages": None, "outcome": "Crash", "failed": [1]}))
    assert small["height"] == pytest.approx(numbers, abs=1e-6)
    assert small["ages"] is None and small["outcome"] == "Crash" and small["failed"] == [1]


def test_training_progress_is_only_read_again_when_it_changes(tmp_path, monkeypatch):
    from dronesim.app import trainer as module

    folder = tmp_path / "hover" / "run"
    folder.mkdir(parents=True)
    (folder / "plan.json").write_text("{}")
    line = json.dumps({"kind": "round", "round": 1, "score": 5, "crashed": 0})
    (folder / "log.jsonl").write_text(line + "\n")
    reads = []
    read = module.read_log
    monkeypatch.setattr(module, "read_log", lambda place: reads.append(place) or read(place))
    trainer = Trainer(tmp_path)
    assert trainer.now()["score"] == trainer.now()["score"] == [5]
    assert len(reads) == 1
    with open(folder / "log.jsonl", "a") as log:
        log.write(line + "\n")
    assert trainer.now()["score"] == [5, 5] and len(reads) == 2


@pytest.mark.parametrize(("host", "status"), [("127.0.0.1", 200), ("localhost:8420", 200), ("evil.example", 403), ("", 403), ("127.0.0.1.evil.example", 403)])
def test_only_its_own_address_gets_an_answer(host, status, tmp_path):
    server, thread, _ = running(tmp_path)
    connection = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
    connection.request("GET", "/version", headers={"Host": host})
    assert connection.getresponse().status == status
    connection.close()
    server.shutdown()
    thread.join(10)
