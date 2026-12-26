import json
import sys
import threading
import webbrowser
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import torch

from dronesim.app import sandbox, settings
from dronesim.app.trainer import RUNS, Trainer

PORT = 8420
PAGE = Path(__file__).parent / "page"
KINDS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2"}
PAGES = {f"/{file.relative_to(PAGE).as_posix()}": file for file in PAGE.rglob("*") if file.suffix in KINDS}
PAGES["/"] = PAGES.pop("/index.html")


class FlightDesk:
    def __init__(self, size=100):
        self.size = size
        self.lock = threading.Lock()
        self.finished = OrderedDict()

    def run(self, values):
        key = json.dumps(values, sort_keys=True)
        with self.lock:
            if key not in self.finished:
                self.finished[key] = json.dumps(sandbox.run(values)).encode()
            self.finished.move_to_end(key)
            if len(self.finished) > self.size:
                self.finished.popitem(last=False)
            return self.finished[key]


DESK = FlightDesk()


class Server(ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, address, runs):
        self.trainer = Trainer(runs)
        super().__init__(address, Handler)

    def server_close(self):
        self.trainer.close()
        super().server_close()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exception(), ConnectionError):
            super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, body, kind="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        trainer = self.server.trainer
        if self.path == "/sandbox":
            self.reply(200, json.dumps(settings.describe()).encode())
        elif self.path == "/training":
            self.reply(200, json.dumps(trainer.now()).encode())
        elif self.path == "/training/about":
            self.reply(200, json.dumps(trainer.describe()).encode())
        elif self.path.startswith("/training/flights/"):
            self.send_flights(unquote(self.path).split("/")[3:])
        elif self.path in PAGES:
            file = PAGES[self.path]
            self.reply(200, file.read_bytes(), f"{KINDS[file.suffix]}; charset=utf-8")
        else:
            self.reply(404, b'{"error": "Not found"}')

    def send_flights(self, names):
        try:
            run, number = names
            self.reply(200, self.server.trainer.flights(run, number), "application/octet-stream")
        except (OSError, ValueError):
            self.reply(404, b'{"error": "Not found"}')

    def do_POST(self):
        try:
            if self.path not in ("/run", "/ground", "/training") or self.headers.get("Content-Type") != "application/json":
                raise ValueError("Unknown request")
            length = int(self.headers.get("Content-Length", 0))
            if length < 0:
                raise ValueError("Unknown request")
            wish = json.loads(self.rfile.read(length))
            if self.path == "/run":
                self.reply(200, DESK.run(wish))
            elif self.path == "/ground":
                self.reply(200, json.dumps(sandbox.describe_ground(wish)).encode())
            else:
                self.reply(200, json.dumps(self.server.trainer.ask(wish)).encode())
        except (AttributeError, KeyError, OverflowError, RecursionError, TypeError, ValueError) as problem:
            self.reply(400, json.dumps({"error": str(problem)}).encode())

    def log_message(self, *details):
        pass


def make_server(port=PORT, runs=RUNS):
    torch.set_num_threads(1)
    return Server(("127.0.0.1", port), runs)


def main():
    address = f"http://127.0.0.1:{PORT}"
    try:
        server = make_server()
    except OSError:
        print(f"The app is probably already running, so I'm opening {address}")
        webbrowser.open(address)
        return
    print(f"Drone app running at {address}")
    print("Press Ctrl+C here to stop it")
    if "--no-open" not in sys.argv:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
        print("Stopped")
