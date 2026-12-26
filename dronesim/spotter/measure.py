import torch

from dronesim.spotter.network import first_alarms

TICK = 0.01
ENOUGH = 0.3
MOST_WRONG = 0.002
RULES = [(threshold, hold) for hold in (1, 2, 3, 5, 8) for threshold in (0.5, 0.7, 0.8, 0.9, 0.95, 0.98, 0.99, 0.995, 0.998, 0.999)]


def judge(chances, flights, threshold, hold, kept=None):
    ticks = torch.arange(chances.shape[1], device=chances.device)
    flying = (ticks < flights["lengths"][:, None])[:, :, None]
    alarms = first_alarms(chances * flying, threshold, hold)
    kept = slice(None) if kept is None else kept
    alarms, breaks, lengths = alarms[kept], flights["breaks"][kept], flights["lengths"][kept]
    called = alarms >= 0
    late = alarms * TICK - breaks
    right = called & (late >= -1e-6)
    ends = (lengths[:, None] - 1) * TICK
    fair = breaks < ends - ENOUGH
    healthy = breaks.isinf().all(dim=1)
    wrong = called & ~right
    delays = late[right & fair]
    share = lambda hits: hits.float().mean().item() if len(hits) else float("nan")
    return {
        "flights": len(alarms),
        "breaks": int(fair.sum()),
        "found": share(right[fair]),
        "wrong": share(wrong.any(dim=1)),
        "healthy": int(healthy.sum()),
        "wrong_when_healthy": share(wrong[healthy].any(dim=1)),
        "typical_delay": delays.median().item() if len(delays) else float("nan"),
        "slow_delay": delays.quantile(0.95).item() if len(delays) else float("nan"),
    }


def score(spotter, flights, kept=None):
    return judge(spotter.chances(flights["seen"]), flights, spotter.threshold, spotter.hold, kept)


def choose_rule(spotter, flights):
    chances = spotter.chances(flights["seen"])
    results = [(judge(chances, flights, *rule), rule) for rule in RULES]
    safe = [(result, rule) for result, rule in results if result["wrong"] <= MOST_WRONG and result["found"] > 0.95]
    if not safe:
        return min(results, key=lambda item: item[0]["wrong"] + 1 - item[0]["found"])[1]
    return min(safe, key=lambda item: (round(item[0]["typical_delay"], 2), item[0]["wrong"]))[1]


def describe(result):
    return (
        f"{result['breaks']} breaks: found {result['found']:.1%}, typically after {result['typical_delay'] * 1000:.0f} ms, "
        f"95% within {result['slow_delay'] * 1000:.0f} ms. Wrong alarm in {result['wrong']:.2%} of {result['flights']} flights "
        f"({result['wrong_when_healthy']:.2%} of {result['healthy']} healthy ones)"
    )
