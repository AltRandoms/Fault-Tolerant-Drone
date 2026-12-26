import json
import subprocess
import sys
import threading
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

import torch

from dronesim.app.settings import Slider
from dronesim.training.hover_exam import CLOSE_ENOUGH, EXAMS, NEEDED, SETTLING, describe_replay
from dronesim.training.run import Plan, read_log, read_plan

CODE = Path(__file__).parents[2]
RUNS = CODE / "runs"
USUAL = Plan()
DRONES = (1024, 4096, 16384)
LIMITS = (
    Slider("rounds", "Rounds", 20, 1000, 20, USUAL.rounds),
    Slider("every", "Test every", 10, 100, 10, USUAL.every, "rounds"),
    Slider("seed", "Seed", 0, 9999, 1, USUAL.seed),
)
HIDDEN = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}


def planned(values):
    drones = int(values.get("drones", USUAL.drones))
    if drones not in DRONES:
        raise ValueError("That number of drones can't be chosen")
    return Plan(drones, **{item.key: round(item.clean(values.get(item.key, item.default))) for item in LIMITS})


class Trainer:
    def __init__(self, runs=RUNS):
        self.runs = Path(runs) / "hover"
        self.lock = threading.Lock()
        self.worker = None
        self.told_to_stop = False
        self.lines_before = 0

    @property
    def folder(self):
        return max((path.parent for path in self.runs.glob("*/plan.json")), default=None)

    @property
    def working(self):
        return self.worker is not None and self.worker.poll() is None

    def launch(self, folder):
        self.told_to_stop = False
        self.lines_before = len(read_log(folder))
        with open(folder / "problems.txt", "w") as problems:
            self.worker = subprocess.Popen(
                [sys.executable, "-m", "dronesim.training.run", str(folder)],
                **{"stdin": subprocess.PIPE, "stdout": problems, "stderr": problems, "cwd": CODE, **HIDDEN},
            )

    def start(self, values):
        plan = planned(values)
        with self.lock:
            if self.working:
                raise ValueError("Training is already running")
            folder = self.runs / datetime.now().strftime("%Y-%m-%d %H-%M-%S-%f")
            folder.mkdir(parents=True)
            (folder / "plan.json").write_text(json.dumps(asdict(plan)))
            self.launch(folder)

    def resume(self):
        with self.lock:
            if self.working or not self.folder:
                raise ValueError("There is no paused training to go on with")
            self.launch(self.folder)

    def pause(self):
        with self.lock:
            if self.working and not self.told_to_stop:
                self.told_to_stop = True
                self.worker.stdin.close()

    def close(self):
        self.pause()
        if self.worker:
            self.worker.wait()

    def ask(self, request):
        wish = request["do"]
        if wish == "start":
            self.start(request.get("plan", {}))
        elif wish == "resume":
            self.resume()
        elif wish == "pause":
            self.pause()
        else:
            raise ValueError("Unknown request")
        return self.now()

    def status(self, folder, plan, log):
        if self.working:
            if self.told_to_stop:
                return "pausing"
            return "training" if len(log) > self.lines_before else "starting"
        if self.worker and self.worker.returncode:
            return "stopped"
        return "finished" if any(line["round"] >= plan.rounds and line["kind"] == "test" for line in log) else "paused"

    def now(self):
        folder = self.folder
        if not folder:
            return {"status": "none"}
        plan, log = read_plan(folder), read_log(folder)
        status = self.status(folder, plan, log)
        answer = {"status": status, "run": folder.name, "plan": asdict(plan)}
        if status == "stopped":
            words = (folder / "problems.txt").read_text(errors="replace").strip().splitlines()
            answer["problem"] = words[-1] if words else "It ended without saying why"
        rounds = [line for line in log if line["kind"] == "round"]
        answer["score"] = [round(line["score"], 1) for line in rounds]
        answer["crashed"] = [line["crashed"] for line in rounds]
        answer["tests"] = [{key: line[key] for key in ("round", "score", "held", "crashed", "passed")} for line in log if line["kind"] == "test"]
        return answer

    def flights(self, run, number):
        folder = self.folder
        if not folder or folder.name != run:
            raise FileNotFoundError(run)
        return (folder / f"round-{int(number):04d}.flights").read_bytes()

    def describe(self):
        return {
            "limits": [item.describe() for item in LIMITS],
            "drones": DRONES,
            "usual": asdict(USUAL),
            "replay": describe_replay(),
            "test": {"flights": EXAMS, "settling": SETTLING, "close": CLOSE_ENOUGH, "needed": NEEDED},
            "graphics_card": torch.cuda.is_available(),
            "practice": 24 * 0.01 / 3600,
        }
