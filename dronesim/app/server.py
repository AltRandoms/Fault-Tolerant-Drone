import json
import sys
import threading
import webbrowser
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import torch

from dronesim.lessons.two_d.lab import LAB as FLAT_LAB
from dronesim.app.flight_lab import LAB as FULL_LAB
from dronesim.lessons.up_and_down.lab import LAB as VERTICAL_LAB

LABS = {lab.key: lab for lab in (FULL_LAB, FLAT_LAB, VERTICAL_LAB)}
PORT = 8420
PAGE = Path(__file__).parent / "page"
PAGES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    **{
        f"/{name}.js": (f"{name}.js", "text/javascript; charset=utf-8")
        for name in (
            *("app", "data", "drone", "icons", "layout", "menu", "model"),
            *("panels", "picker", "renderer", "timeline", "viewport"),
        )
    },
}


class FlightDesk:
    def __init__(self, size=100):
        self.size = size
        self.lock = threading.Lock()
        self.finished = OrderedDict()

    def run(self, request):
        lab, settings = LABS[request["lab"]], request["settings"]
        key = json.dumps([lab.key, settings], sort_keys=True)
        with self.lock:
            if key not in self.finished:
                self.finished[key] = json.dumps(lab.run(settings)).encode()
            self.finished.move_to_end(key)
            if len(self.finished) > self.size:
                self.finished.popitem(last=False)
            return self.finished[key]


DESK = FlightDesk()


class Server(ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = True
    request_queue_size = 64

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
        if self.path == "/labs":
            self.reply(200, json.dumps([lab.describe() for lab in LABS.values()]).encode())
        elif self.path in PAGES:
            name, kind = PAGES[self.path]
            self.reply(200, (PAGE / name).read_bytes(), kind)
        else:
            self.reply(404, b'{"error": "Not found"}')

    def do_POST(self):
        try:
            if self.path != "/run" or self.headers.get("Content-Type") != "application/json":
                raise ValueError("Unknown request")
            length = int(self.headers.get("Content-Length", 0))
            if length < 0:
                raise ValueError("Unknown request")
            request = json.loads(self.rfile.read(length))
            self.reply(200, DESK.run(request))
        except (AttributeError, KeyError, OverflowError, RecursionError, TypeError, ValueError) as problem:
            self.reply(400, json.dumps({"error": str(problem)}).encode())

    def log_message(self, *details):
        pass


def make_server(port=PORT):
    torch.set_num_threads(1)
    return Server(("127.0.0.1", port), Handler)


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
        print("Stopped")


if __name__ == "__main__":
    main()
