import json
import shutil
import subprocess
import sys
import threading
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from dronesim.app.settings import Slider
from dronesim.training import hardware
from dronesim.training.fit import ROUNDS_NEEDED, best_plan
from dronesim.training.hover_exam import CLOSE_ENOUGH, EXAMS, NEEDED, SETTLING, describe_replay
from dronesim.training.run import Plan, read_log, read_plan

CODE = Path(__file__).parents[2]
RUNS = CODE / "runs"
USUAL = Plan()
DRONES = tuple(ROUNDS_NEEDED)
LIMITS = (
    Slider("rounds", "Rounds", 20, 1000, 10, USUAL.rounds),
    Slider("every", "Test every", 10, 100, 10, USUAL.every, "rounds"),
    Slider("seed", "Seed", 0, 9999, 1, USUAL.seed),
)


def last_words(folder):
    words = (folder / "problems.txt").read_text(errors="replace").strip().splitlines()
    problem = words[-1] if words else "It ended without saying why"
    if "OutOfMemoryError" in problem:
        return "It ran out of memory. Raise the memory limit or choose fewer drones"
    return problem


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
        self.gauge = None
        self.fitted = None
        self.gauge_folder = Path(runs) / "speed"
        self.remembered = (None, None)

    @property
    def folder(self):
        return max((path.parent for path in self.runs.glob("*/plan.json")), default=None)

    @property
    def working(self):
        return self.worker is not None and self.worker.poll() is None

    @property
    def measuring(self):
        return self.gauge is not None and self.gauge.poll() is None

    def open_worker(self, module, folder, machine):
        machine.save(folder / "hardware.json")
        with open(folder / "problems.txt", "w") as problems:
            return subprocess.Popen(
                [sys.executable, "-m", f"dronesim.training.{module}", str(folder)],
                **{"stdin": subprocess.PIPE, "stdout": problems, "stderr": problems, "cwd": CODE},
                **{"env": machine.surroundings, **hardware.QUIET},
            )

    def check_free(self):
        if self.working:
            raise ValueError("Training is already running")
        if self.measuring:
            raise ValueError("The speed test is still running")

    def launch(self, folder, machine):
        self.told_to_stop = False
        self.lines_before = len(read_log(folder))
        self.worker = self.open_worker("run", folder, machine)

    def fit(self, values):
        machine = hardware.chosen(values)
        with self.lock:
            self.check_free()
            shutil.rmtree(self.gauge_folder, ignore_errors=True)
            self.gauge_folder.mkdir(parents=True)
            self.fitted = machine
            self.gauge = self.open_worker("fit", self.gauge_folder, machine)

    def stop_fit(self):
        with self.lock:
            if self.measuring:
                self.gauge.stdin.close()
                self.gauge.wait()
            self.fitted = None

    def fit_now(self):
        machine = self.fitted
        if not machine:
            return {}
        try:
            text = (self.gauge_folder / "speed.jsonl").read_text()
        except FileNotFoundError:
            text = ""
        lines = [json.loads(line) for line in text.splitlines() if line.endswith("}")]
        speeds = [line for line in lines if "drones" in line]
        if lines and lines[-1].get("done"):
            best = best_plan(speeds, lines[0]["test"], machine.memory)
            if best:
                return {"fit": {"status": "done", "device": machine.device, **best}}
            return {"fit": {"status": "failed", "problem": "This needs more memory. Raise the memory limit and try again."}}
        if self.measuring:
            return {"fit": {"status": "measuring", "done": len(lines), "of": len(DRONES) + 1}}
        return {"fit": {"status": "failed", "problem": last_words(self.gauge_folder)}}

    def start(self, values, machine=None):
        plan, machine = planned(values), hardware.chosen(machine or {})
        with self.lock:
            self.check_free()
            folder = self.runs / datetime.now().strftime("%Y-%m-%d %H-%M-%S-%f")
            folder.mkdir(parents=True)
            (folder / "plan.json").write_text(json.dumps(asdict(plan)))
            self.launch(folder, machine)

    def resume(self, machine=None):
        machine = hardware.chosen(machine or {})
        with self.lock:
            self.check_free()
            if not self.folder:
                raise ValueError("There is no paused training to go on with")
            self.launch(self.folder, machine)

    def pause(self):
        with self.lock:
            if self.working and not self.told_to_stop:
                self.told_to_stop = True
                self.worker.stdin.close()

    def close(self):
        self.stop_fit()
        self.pause()
        if self.worker:
            self.worker.wait()

    def ask(self, request):
        wish = request["do"]
        if wish == "start":
            self.start(request.get("plan", {}), request.get("hardware"))
        elif wish == "resume":
            self.resume(request.get("hardware"))
        elif wish == "pause":
            self.pause()
        elif wish == "fit":
            self.fit(request.get("hardware") or {})
        elif wish == "stop_fit":
            self.stop_fit()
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

    def progress(self, folder):
        try:
            facts = (folder / "log.jsonl").stat()
            key = (folder, facts.st_mtime_ns, facts.st_size)
        except FileNotFoundError:
            key = (folder, 0, 0)
        remembered, known = self.remembered
        if remembered != key:
            log = read_log(folder)
            known = read_plan(folder), log, self.history(log)
            self.remembered = key, known
        return known

    @staticmethod
    def history(log):
        rounds = [line for line in log if line["kind"] == "round"]
        tests = [line for line in log if line["kind"] == "test"]
        return {
            "score": [round(line["score"], 1) for line in rounds],
            "crashed": [line["crashed"] for line in rounds],
            "tests": [{key: line[key] for key in ("round", "score", "held", "crashed", "passed")} for line in tests],
        }

    def now(self):
        folder = self.folder
        if not folder:
            return {"status": "none", **self.fit_now()}
        plan, log, history = self.progress(folder)
        status = self.status(folder, plan, log)
        answer = {"status": status, "run": folder.name, "plan": asdict(plan), **self.fit_now()}
        if status == "stopped":
            answer["problem"] = last_words(folder)
        return {**answer, **history}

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
            "hardware": {**hardware.found(), "usual": asdict(hardware.usual()), "least": hardware.LEAST_MEMORY},
            "practice": 24 * 0.01 / 3600,
        }
