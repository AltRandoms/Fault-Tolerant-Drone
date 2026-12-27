import math

import torch
from torch import nn
from torch.distributions import Normal


def layers(inputs, outputs, width, last_size):
    network = nn.Sequential(
        nn.Linear(inputs, width), nn.ELU(), nn.Linear(width, width), nn.ELU(), nn.Linear(width, outputs)
    )
    for layer, size in zip(network[::2], (2**0.5, 2**0.5, last_size)):
        nn.init.orthogonal_(layer.weight, size)
        nn.init.zeros_(layer.bias)
    return network


class Policy(nn.Module):
    def __init__(self, seen, actions, width=64, boldness=0.5):
        super().__init__()
        self.network = layers(seen, actions, width, 0.01)
        self.boldness = nn.Parameter(torch.full((actions,), boldness).log())

    def forward(self, seen):
        return self.network(seen)

    def dare(self, boldness):
        self.boldness.data.fill_(math.log(boldness))

    def choices(self, seen):
        return Normal(self(seen), self.boldness.clamp(-5, 1).exp(), validate_args=False)


class Coach(nn.Module):
    def __init__(self, seen, width=64):
        super().__init__()
        self.network = layers(seen, 1, width, 1.0)

    def forward(self, seen):
        return self.network(seen)[..., 0]
