import ctypes
import json
import math
import os
import platform
import re
import subprocess
import sys
from dataclasses import asdict, dataclass
from functools import lru_cache

import torch

GIGABYTE = 2**30
LEAST_MEMORY = 0.5
QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if sys.platform == "win32" else {}
BEHIND = {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS} if sys.platform == "win32" else {}


@dataclass(frozen=True)
class Hardware:
    device: str
    memory: float
    cores: int

    @property
    def graphics(self):
        return self.device != "processor"

    @property
    def surroundings(self):
        card = self.device.removeprefix("card") if self.graphics else ""
        return {**os.environ, "CUDA_DEVICE_ORDER": "PCI_BUS_ID", "CUDA_VISIBLE_DEVICES": card}

    def use(self):
        torch.set_num_threads(self.cores)
        if not self.graphics:
            return "cpu"
        total = torch.cuda.get_device_properties(0).total_memory / GIGABYTE
        torch.cuda.set_per_process_memory_fraction(min(1.0, self.memory / total))
        return "cuda"

    def save(self, path):
        path.write_text(json.dumps(asdict(self)))


def load(path):
    try:
        return Hardware(**json.loads(path.read_text()))
    except FileNotFoundError:
        return usual()


def short(name):
    for extra in ("NVIDIA ", "GeForce ", "(R)", "(TM)", " Processor", " CPU"):
        name = name.replace(extra, "")
    return re.sub(r" (\d+-Core|@ .*)$", "", name).strip()


def total_memory():
    if sys.platform != "win32":
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / GIGABYTE

    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (name, ctypes.c_ulonglong) for name in ("total", "free", "pages", "free_pages", "space", "free_space", "extra")
        ]

    status = Status(length=ctypes.sizeof(Status))
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
    return status.total / GIGABYTE


def processor_name():
    if sys.platform == "win32":
        import winreg

        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as key:
            return winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
    return platform.processor() or "Processor"


def graphics_cards():
    if not torch.cuda.is_available():
        return []
    asked = ["nvidia-smi", "--query-gpu=index,name,memory.total", "--format=csv,noheader,nounits"]
    try:
        answer = subprocess.run(asked, capture_output=True, text=True, timeout=10, check=True, **QUIET).stdout
        rows = [[part.strip() for part in line.split(",")] for line in answer.strip().splitlines()]
        return [{"device": f"card{int(index)}", "name": name, "memory": float(size) / 1024} for index, name, size in rows]
    except (OSError, ValueError, subprocess.SubprocessError):
        return []


@lru_cache(maxsize=1)
def found():
    processor = {"device": "processor", "name": processor_name(), "memory": total_memory()}
    devices = [{**item, "name": short(item["name"]), "memory": round(item["memory"] * 2) / 2} for item in (*graphics_cards(), processor)]
    return {"devices": devices, "cores": os.cpu_count() or 1}


def usual():
    first = found()["devices"][0]
    return Hardware(first["device"], math.floor(first["memory"] * 1.5) / 2, max(1, found()["cores"] // 2))


def chosen(values):
    start = usual()
    name = values.get("device", start.device)
    device = next((item for item in found()["devices"] if item["device"] == name), None)
    if not device:
        raise ValueError("That graphics card or processor isn't in this computer")
    memory, cores = float(values.get("memory", start.memory)), int(values.get("cores", start.cores))
    if not math.isfinite(memory):
        raise ValueError("The memory limit must be a number")
    return Hardware(name, min(device["memory"], max(LEAST_MEMORY, memory)), min(found()["cores"], max(1, cores)))
