import hashlib
import http.client
import json
import sys
import threading
import time
import urllib.request
import webbrowser
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import numpy as np
import torch

from dronesim.app import compare, sandbox, settings
from dronesim.app.trainer import RUNS, Trainer
from dronesim.training.phases import PHASES

PORT = 8420
LONGEST_REQUEST = 1_000_000
PAGE = Path(__file__).parent / "page"
KINDS = {".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2"}
SOURCES = [file for file in sorted(PAGE.parents[1].rglob("*")) if file.suffix in (*KINDS, ".py", ".pt")]
LOCAL = ("127.0.0.1", "localhost")
JSON = {"Content-Type": "application/json"}


def fingerprint(*parts):
    return hashlib.sha256(b"".join(parts)).hexdigest()[:16]


def load_pages():
    bodies = {f"/{file.relative_to(PAGE).as_posix()}": file.read_bytes() for file in PAGE.rglob("*") if file.suffix in KINDS}
    links = "".join(f'<link rel="modulepreload" href="{path}">\n' for path in sorted(bodies) if path.endswith(".js"))
    kinds = {path: f"{KINDS[Path(path).suffix]}; charset=utf-8" for path in bodies}
    bodies["/index.html"] = bodies["/index.html"].replace(b"</head>", links.encode() + b"</head>")
    pages = {path: (body, kinds[path], f'"{fingerprint(body)}"') for path, body in bodies.items()}
    pages["/"] = pages.pop("/index.html")
    return pages


def compact(result):
    long = {key: np.round(value, 6).tolist() for key, value in result.items() if isinstance(value, list) and len(value) > 100}
    return json.dumps({**result, **long}, separators=(",", ":")).encode()


PAGES = load_pages()
SETTINGS = json.dumps(settings.describe()).encode()
VERSION = fingerprint(*(file.read_bytes() for file in SOURCES))


class FlightDesk:
    def __init__(self, make, size=40):
        self.make, self.size = make, size
        self.lock = threading.Lock()
        self.finished = OrderedDict()
        self.counting = threading.Lock()
        self.wanted, self.early = 0, False

    def run(self, values, *others, early=False):
        key = json.dumps([values, others], sort_keys=True, default=str)
        self.count(0 if early else 1)
        try:
            with self.lock:
                if key not in self.finished:
                    self.early = early
                    self.finished[key] = self.make(values, *others)
                self.finished.move_to_end(key)
                if len(self.finished) > self.size:
                    self.finished.popitem(last=False)
                return self.finished[key]
        finally:
            self.count(0 if early else -1)

    def count(self, change):
        with self.counting:
            self.wanted += change

    def unwanted(self):
        return self.early and self.wanted > 0

    def bodies(self):
        with self.lock:
            return list(self.finished.values())


DESK = FlightDesk(lambda values: compact(sandbox.run(values)))
WORLDS = FlightDesk(lambda values, policies: compare.run(values, policies, WORLDS.unwanted), 20)


class Server(ThreadingHTTPServer):
    allow_reuse_address = False
    daemon_threads = True
    request_queue_size = 64

    def __init__(self, address, runs):
        self.trainer = Trainer(runs)
        self.shelf = compare.Shelf(runs)
        super().__init__(address, Handler)
        self.trainer.discard()

    def server_close(self):
        self.trainer.close()
        super().server_close()

    def handle_error(self, request, client_address):
        if not isinstance(sys.exception(), ConnectionError):
            super().handle_error(request, client_address)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    disable_nagle_algorithm = True
    timeout = 60

    def reply(self, status, body, kind="application/json", **headers):
        self.send_response(status)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        for name, value in {"Cache_Control": "no-store", **headers}.items():
            self.send_header(name.replace("_", "-"), value)
        self.end_headers()
        self.wfile.write(body)

    def parse_request(self):
        if not super().parse_request():
            return False
        if urlsplit(f"//{self.headers.get('Host', '')}").hostname in LOCAL:
            return True
        self.close_connection = True
        self.reply(403, b'{"error": "Open the app at its own address"}', Connection="close")
        return False

    def do_GET(self):
        trainer = self.server.trainer
        if self.path == "/sandbox":
            self.reply(200, SETTINGS)
        elif self.path == "/compare/about":
            self.reply(200, compare.ABOUT)
        elif self.path == "/compare/saved":
            self.reply(200, json.dumps(self.server.shelf.flights()).encode())
        elif self.path.startswith("/compare/saved/"):
            self.send_saved(self.path.removeprefix("/compare/saved/"))
        elif self.path == "/version":
            self.reply(200, json.dumps({"version": VERSION, "busy": trainer.working or trainer.measuring}).encode())
        elif self.path == "/training/about":
            self.reply(200, json.dumps(trainer.describe()).encode())
        elif self.path.removeprefix("/training/") in PHASES:
            self.reply(200, json.dumps(trainer.now(self.path.removeprefix("/training/"))).encode())
        elif self.path.startswith("/training/flights/"):
            self.send_flights(unquote(self.path).split("/")[3:])
        elif self.path in PAGES:
            self.send_page(*PAGES[self.path])
        else:
            self.reply(404, b'{"error": "Not found"}')

    def send_page(self, body, kind, tag):
        same = self.headers.get("If-None-Match") == tag
        self.reply(304 if same else 200, b"" if same else body, kind, ETag=tag, Cache_Control="no-cache")

    def send_saved(self, name):
        try:
            self.reply(200, self.server.shelf.read(name))
        except (OSError, ValueError):
            self.reply(404, b'{"error": "This saved flight is gone"}')

    def keep_flight(self, wish):
        shelf = self.server.shelf
        if "remove" in wish:
            shelf.remove(wish["remove"])
        else:
            shelf.save(wish["save"], WORLDS.bodies())
        self.reply(200, json.dumps(shelf.flights()).encode())

    def send_flights(self, names):
        try:
            phase, run, number = names
            body, saved = self.server.trainer.flights(phase, run, number)
            self.reply(200, body, "application/octet-stream", Cache_Control="private, max-age=604800, immutable" if saved else "no-store")
        except (OSError, ValueError):
            self.reply(404, b'{"error": "Not found"}')

    def do_POST(self):
        try:
            if self.path not in ("/run", "/ground", "/compare", "/compare/saved", "/training", "/quit") or self.headers.get("Content-Type") != "application/json":
                raise ValueError("Unknown request")
            length = int(self.headers.get("Content-Length", 0))
            if not 0 <= length <= LONGEST_REQUEST:
                raise ValueError("Unknown request")
            wish = json.loads(self.rfile.read(length))
            if self.path == "/quit":
                self.reply(200, b"{}")
                threading.Thread(target=self.server.shutdown).start()
            elif self.path == "/run":
                self.reply(200, DESK.run(wish))
            elif self.path == "/compare":
                early = wish.pop("early", False) is True
                self.reply(200, WORLDS.run(wish, self.server.trainer.policies(compare.TRAINED), early=early))
            elif self.path == "/compare/saved":
                self.keep_flight(wish)
            elif self.path == "/ground":
                self.reply(200, json.dumps(sandbox.describe_ground(wish)).encode())
            else:
                self.reply(200, json.dumps(self.server.trainer.ask(wish)).encode())
        except (AttributeError, KeyError, OSError, OverflowError, RecursionError, TypeError, ValueError) as problem:
            said = str(problem) if isinstance(problem, (OSError, ValueError)) else "The app didn't understand that request"
            self.reply(400, json.dumps({"error": said}).encode(), Connection="close")

    def log_message(self, *details):
        pass


def make_server(port=PORT, runs=RUNS):
    torch.set_num_threads(1)
    return Server(("127.0.0.1", port), runs)


def ask_running(address, path, body=None):
    with urllib.request.urlopen(urllib.request.Request(address + path, body, JSON), timeout=3) as response:
        return json.load(response)


def open_server(address, port=PORT, runs=RUNS):
    try:
        return make_server(port, runs)
    except OSError:
        pass
    try:
        running = ask_running(address, "/version")
        version, busy = running["version"], running["busy"]
    except (OSError, ValueError, KeyError, TypeError, http.client.HTTPException):
        print(f"Something else is using {address}, probably an older copy of this app.")
        print("Press Ctrl+C in the window where it runs, then start this again.")
        return None
    if version == VERSION:
        print(f"The app is already running, so I'm opening {address}")
        webbrowser.open(address)
        return None
    if busy:
        print("An older copy of the app is still training. Pause it there first, then start this again.")
        return None
    print("Replacing the older copy that was still running")
    ask_running(address, "/quit", b"{}")
    for _ in range(100):
        try:
            return make_server(port, runs)
        except OSError:
            time.sleep(0.1)
    print("The older copy didn't stop. Close its window, then start this again.")
    return None


def main():
    address = f"http://127.0.0.1:{PORT}"
    server = open_server(address)
    if not server:
        return
    print(f"Drone app running at {address}")
    print("Press Ctrl+C here to stop it")
    if "--no-open" not in sys.argv:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        print("Stopped")
