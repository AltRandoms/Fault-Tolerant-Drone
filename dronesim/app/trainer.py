import json
import shutil
import subprocess
import sys
import threading
import time
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from dronesim.app.settings import Slider
from dronesim.training import hardware
from dronesim.training.exams import describe_replay
from dronesim.training.fit import best_plan
from dronesim.training.phases import PHASES
from dronesim.training.run import START, Plan, claim, read_log, read_plan, read_quick, replace_file

CODE = Path(__file__).parents[2]
RUNS = CODE / "runs"
USUAL = Plan()
DRONES = tuple(PHASES[USUAL.phase].rounds_needed)
MARKS = ("round", "score", "crashed", "passed", "held", "reached", "seconds", "recovered", "landed")
WORLDS = ("random", "fixed")
LIMITS = (
    Slider("rounds", "Rounds", 20, 5000, 10, USUAL.rounds),
    Slider("every", "Test every", 10, 500, 10, USUAL.every, "rounds"),
    Slider("seed", "Seed", 0, 9999, 1, USUAL.seed),
)


def last_words(folder):
    words = (folder / "problems.txt").read_text(errors="replace").strip().splitlines()
    said = "\n".join(words[-12:])
    if "OutOfMemoryError" in said:
        return "It ran out of memory. Raise the memory limit or choose fewer drones"
    if "CUDA error" in said:
        return "The graphics card had a fault. Continue goes on from the last save"
    return words[-1] if words else "It ended without saying why"


def known_phase(name):
    if name not in PHASES:
        raise ValueError("That phase doesn't exist yet")
    return name


def planned(values, phase=USUAL.phase):
    drones = int(values.get("drones", USUAL.drones))
    if drones not in DRONES:
        raise ValueError("That number of drones can't be chosen")
    worlds = values.get("worlds", USUAL.worlds)
    if worlds not in WORLDS:
        raise ValueError("Worlds can be random or fixed")
    usual = {"rounds": PHASES[phase].rounds, "every": PHASES[phase].every}
    chosen = {item.key: round(item.clean(values.get(item.key, usual.get(item.key, item.default)))) for item in LIMITS}
    return Plan(drones, phase=phase, worlds=worlds, **chosen)


class Trainer:
    def __init__(self, runs=RUNS):
        self.runs = Path(runs)
        self.lock = threading.Lock()
        self.worker = None
        self.practicing = None
        self.told_to_stop = False
        self.lines_before = 0
        self.gauge = None
        self.fitted = None
        self.gauge_folder = Path(runs) / "speed"
        self.remembered = {}
        self.recordings = Path(runs) / "recordings"
        self.leftovers = False

    def folders(self, phase):
        return sorted((path.parent for path in (self.runs / phase).glob("*/plan.json")), reverse=True)

    def folder(self, phase=USUAL.phase):
        return next(iter(self.folders(phase)), None)

    def passed_policy(self, phase):
        for folder in self.folders(phase):
            passed = [test["round"] for test in self.progress(folder)[2]["tests"] if test["passed"]]
            for number in reversed(passed):
                if (folder / f"round-{number:04d}.pt").exists():
                    return folder / f"round-{number:04d}.pt"
        return None

    def policies(self, phases):
        return {phase: self.best_policy(phase) for phase in phases}

    def best_policy(self, phase):
        passed = self.passed_policy(phase)
        if passed:
            return passed, True
        saved = [path for folder in self.folders(phase) for path in sorted(folder.glob("round-*.pt"))[:0:-1]]
        return (saved[0], False) if saved else None

    def unlocked(self, phase):
        after = PHASES[phase].after
        return after is None or self.passed_policy(after) is not None

    @property
    def working(self):
        return self.worker is not None and self.worker.poll() is None

    @property
    def measuring(self):
        return self.gauge is not None and self.gauge.poll() is None

    def open_worker(self, module, folder, machine, *extra):
        machine.save(folder / "hardware.json")
        with open(folder / "problems.txt", "w") as problems:
            return subprocess.Popen(
                [sys.executable, "-m", f"dronesim.training.{module}", str(folder), *map(str, extra)],
                **{"stdin": subprocess.PIPE, "stdout": problems, "stderr": problems, "cwd": CODE},
                **{"env": machine.surroundings, **hardware.QUIET},
            )

    def check_free(self):
        if self.working:
            raise ValueError("Training is already running")
        if self.measuring:
            raise ValueError("The speed test is still running")

    def launch(self, folder, machine):
        if self.leftovers:
            self.discard()
        self.told_to_stop = False
        self.lines_before = len(read_log(folder))
        self.practicing = folder.parent.name
        self.worker = self.open_worker("run", folder, machine, self.recorded(folder))

    def recorded(self, folder):
        return self.recordings / folder.parent.name / folder.name

    def leave(self):
        self.pause()
        with self.lock:
            self.discard()
            self.leftovers = self.working
            if self.leftovers:
                threading.Thread(target=self.clean_up, args=(self.worker,), daemon=True).start()

    def clean_up(self, worker):
        worker.wait()
        with self.lock:
            if self.leftovers and self.worker is worker:
                self.discard()

    def discard(self, phase=None):
        self.leftovers = False
        unwanted = self.recordings / phase if phase else self.recordings
        for _ in range(20):
            shutil.rmtree(unwanted, ignore_errors=True)
            if not unwanted.exists():
                return
            time.sleep(0.05)

    def fit(self, values, phase=USUAL.phase):
        machine = hardware.chosen(values)
        with self.lock:
            self.check_free()
            shutil.rmtree(self.gauge_folder, ignore_errors=True)
            self.gauge_folder.mkdir(parents=True)
            (self.gauge_folder / "plan.json").write_text(json.dumps({"phase": phase}))
            self.fitted = machine, phase
            self.gauge = self.open_worker("fit", self.gauge_folder, machine)

    def stop_fit(self):
        with self.lock:
            if self.measuring:
                self.gauge.stdin.close()
                self.gauge.wait()
            self.fitted = None

    def fit_now(self):
        if not self.fitted:
            return {}
        machine, phase = self.fitted
        try:
            text = (self.gauge_folder / "speed.jsonl").read_text()
        except FileNotFoundError:
            text = ""
        lines = [json.loads(line) for line in text.splitlines() if line.endswith("}")]
        speeds = [line for line in lines if "drones" in line]
        if lines and lines[-1].get("done"):
            best = best_plan(PHASES[phase].rounds_needed, speeds, lines[0]["test"], machine.memory)
            if best:
                return {"fit": {"status": "done", "phase": phase, "device": machine.device, **best}}
            return {"fit": {"status": "failed", "problem": "This needs more memory. Raise the memory limit and try again."}}
        if self.measuring:
            return {"fit": {"status": "measuring", "done": len(lines), "of": len(PHASES[phase].rounds_needed) + 1}}
        return {"fit": {"status": "failed", "problem": last_words(self.gauge_folder)}}

    def start(self, values, machine=None, phase=USUAL.phase):
        plan, machine = planned(values, phase), hardware.chosen(machine or {})
        with self.lock:
            self.check_free()
            after = PHASES[phase].after
            begun = after and self.passed_policy(after)
            if after and not begun:
                raise ValueError(f"Pass {after.capitalize()} first")
            folder = self.runs / phase / datetime.now().strftime("%Y-%m-%d %H-%M-%S-%f")
            folder.mkdir(parents=True)
            if begun:
                shutil.copyfile(begun, folder / START)
            replace_file(folder / "plan.json", lambda path: path.write_text(json.dumps(asdict(plan))))
            self.discard(phase)
            self.launch(folder, machine)

    def resume(self, machine=None, phase=USUAL.phase):
        machine = hardware.chosen(machine or {})
        with self.lock:
            self.check_free()
            folder = self.folder(phase)
            if not folder:
                raise ValueError("There is no paused training to go on with")
            unused = claim(folder)
            if not unused:
                raise ValueError("The last round is still being saved. Try again in a minute")
            unused.close()
            self.launch(folder, machine)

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
            self.discard()

    def ask(self, request):
        wish, phase = request["do"], known_phase(request.get("phase", USUAL.phase))
        if wish == "start":
            self.start(request.get("plan", {}), request.get("hardware"), phase)
        elif wish == "resume":
            self.resume(request.get("hardware"), phase)
        elif wish == "pause":
            self.pause()
        elif wish == "discard":
            self.leave()
        elif wish == "fit":
            self.fit(request.get("hardware") or {}, phase)
        elif wish == "stop_fit":
            self.stop_fit()
        else:
            raise ValueError("Unknown request")
        return self.now(phase)

    def status(self, folder, plan, log):
        ours = self.practicing == folder.parent.name
        if ours and self.working:
            self.lines_before = min(self.lines_before, len(log))
            if self.told_to_stop:
                return "pausing"
            return "training" if len(log) > self.lines_before else "starting"
        if ours and self.worker and self.worker.returncode:
            return "stopped"
        return "finished" if any(line["round"] >= plan.rounds and line["kind"] == "test" for line in log) else "paused"

    def progress(self, folder):
        try:
            facts = (folder / "log.jsonl").stat()
            key = (facts.st_mtime_ns, facts.st_size)
        except FileNotFoundError:
            key = (0, 0)
        remembered, known = self.remembered.get(folder, (None, None))
        if remembered != key:
            log = read_log(folder)
            known = read_plan(folder), log, self.history(log)
            self.remembered[folder] = key, known
        return known

    @staticmethod
    def history(log):
        rounds = [line for line in log if line["kind"] == "round"]
        tests = [line for line in log if line["kind"] == "test"]
        return {
            "score": [round(line["score"], 1) for line in rounds],
            "crashed": [line["crashed"] for line in rounds],
            "tests": [{key: line.get(key) for key in MARKS} for line in tests],
        }

    def now(self, phase=USUAL.phase):
        folder = self.folder(known_phase(phase))
        phases = {name: {"open": self.unlocked(name), "passed": self.passed_policy(name) is not None} for name in PHASES}
        shared = {"phase": phase, "phases": phases, "busy": self.practicing if self.working else None, **self.fit_now()}
        shared["recordings"] = sum(1 for _ in self.recordings.glob("*/*/*.flights"))
        if not folder:
            return {"status": "none", **shared}
        plan, log, history = self.progress(folder)
        status = self.status(folder, plan, log)
        answer = {"status": status, "run": folder.name, "plan": asdict(plan), **shared}
        if status == "stopped":
            answer["problem"] = last_words(folder)
        return {**answer, **history, "quick": self.quick(folder, len(history["score"]))}

    def quick(self, folder, rounds):
        kept = {int(path.stem) for path in self.recorded(folder).glob("*.flights")}
        found = read_quick(folder)
        return [{**found[number], "recorded": number in kept} for number in sorted(found) if number <= rounds]

    def flights(self, phase, run, number):
        folder = self.folder(known_phase(phase))
        if not folder or folder.name != run:
            raise FileNotFoundError(run)
        saved = folder / f"round-{int(number):04d}.flights"
        return (saved if saved.exists() else self.recorded(folder) / f"{int(number):04d}.flights").read_bytes(), saved.exists()

    def describe(self):
        return {
            "limits": [item.describe() for item in LIMITS],
            "drones": DRONES,
            "worlds": WORLDS,
            "phases": {
                name: {
                    "usual": {**asdict(USUAL), "rounds": phase.rounds, "every": phase.every, "phase": name},
                    "replay": describe_replay(phase.exam, phase.task), "test": phase.test, "after": phase.after,
                }
                for name, phase in PHASES.items()
            },
            "hardware": {**hardware.found(), "usual": asdict(hardware.usual()), "least": hardware.LEAST_MEMORY},
        }
