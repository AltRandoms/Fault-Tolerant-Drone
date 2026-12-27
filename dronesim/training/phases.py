from dataclasses import dataclass

from dronesim.training.exams import CLOSE_ENOUGH, EXAMS, MUST_HOLD, MUST_LAND, MUST_REACH, MUST_RECOVER, FailuresExam, HoverExam, TargetsExam
from dronesim.training.failures import Failures
from dronesim.training.hover import Hover
from dronesim.training.targets import AREAS, Targets


@dataclass(frozen=True)
class Phase:
    task: type
    exam: type
    rounds: int
    every: int
    rounds_needed: dict
    settings: dict
    test: dict
    after: str | None = None
    boldness: float | None = None


PHASES = {
    "hover": Phase(
        Hover, HoverExam, 200, 20, {256: 300, 1024: 150, 4096: 150, 16384: 150}, {},
        {"flights": EXAMS, "close": CLOSE_ENOUGH, "hold": MUST_HOLD},
    ),
    "targets": Phase(
        Targets, TargetsExam, 400, 50, {4096: 400, 16384: 400}, {"fastest_rate": 3e-3},
        {"flights": EXAMS, "areas": AREAS, "reach": MUST_REACH, "hold": MUST_HOLD}, after="hover",
    ),
    "failures": Phase(
        Failures, FailuresExam, 1500, 250, {4096: 1500, 16384: 1500}, {"fastest_rate": 1e-2},
        {"flights": EXAMS, "areas": AREAS, "reach": MUST_REACH, "hold": MUST_HOLD, "recover": MUST_RECOVER, "land": MUST_LAND},
        after="targets", boldness=0.5,
    ),
}
