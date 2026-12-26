from pathlib import Path

import torch
from torch import nn

SAVED = Path(__file__).parent / "spotter.pt"
SIGNALS = 13
MOTORS = 4


def signals(rows):
    velocity, attitude, turning, commands = rows.split((3, 4, 3, 4), dim=-1)
    w, x, y, z = (attitude / attitude.norm(dim=-1, keepdim=True).clamp(min=1e-6)).unbind(-1)
    vx, vy, vz = velocity.unbind(-1)
    body = (
        (1 - 2 * (y * y + z * z)) * vx + 2 * (x * y + w * z) * vy + 2 * (x * z - w * y) * vz,
        2 * (x * y - w * z) * vx + (1 - 2 * (x * x + z * z)) * vy + 2 * (y * z + w * x) * vz,
        2 * (x * z + w * y) * vx + 2 * (y * z - w * x) * vy + (1 - 2 * (x * x + y * y)) * vz,
    )
    up = (2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y))
    return torch.cat([torch.stack([*body, *up], dim=-1), turning, commands], dim=-1)


def windows(flights, flight, tick, history):
    ago = torch.arange(history - 1, -1, -1, device=flights.device)
    return flights[flight[:, None], (tick[:, None] - ago).clamp(min=0)]


class Spotter(nn.Module):
    def __init__(self, history=20, width=128, threshold=0.9, hold=3):
        super().__init__()
        self.history, self.width, self.threshold, self.hold = history, width, threshold, hold
        self.register_buffer("middle", torch.zeros(SIGNALS))
        self.register_buffer("spread", torch.ones(SIGNALS))
        self.layers = nn.Sequential(
            nn.Linear(history * SIGNALS, width),
            nn.ReLU(),
            nn.Linear(width, width),
            nn.ReLU(),
            nn.Linear(width, MOTORS),
        )

    def forward(self, seen):
        return self.layers(((seen - self.middle) / self.spread).flatten(1))

    @torch.no_grad()
    def chances(self, flights):
        count, ticks = flights.shape[:2]
        found = []
        for part in torch.arange(count * ticks, device=flights.device).split(65536):
            found.append(self(windows(flights, part // ticks, part % ticks, self.history)).sigmoid())
        return torch.cat(found).view(count, ticks, MOTORS)

    def save(self, path=SAVED):
        shape = {name: getattr(self, name) for name in ("history", "width", "threshold", "hold")}
        torch.save({"shape": shape, "weights": self.state_dict()}, path)

    @classmethod
    def load(cls, path=SAVED):
        saved = torch.load(path, map_location="cpu", weights_only=True)
        spotter = cls(**saved["shape"])
        spotter.load_state_dict(saved["weights"])
        return spotter.eval()


def first_alarms(chances, threshold, hold):
    sure = (chances > threshold).float().cumsum(dim=1)
    before = torch.cat([torch.zeros_like(sure[:, :hold]), sure[:, :-hold]], dim=1)
    alarm = sure - before >= hold - 0.5
    return torch.where(alarm.any(dim=1), alarm.float().argmax(dim=1), -1)
