import json
import webbrowser
from pathlib import Path

TEMPLATE = Path(__file__).with_name("replay.html")
PAGE = Path(__file__).parents[1] / "app" / "page"


def rounded(values):
    return [round(value, 4) for value in values]


def save_replay(flight, names, title, path):
    drones = []
    for index, name in enumerate(names):
        impact_time = flight.impact_time[index].item()
        landed = impact_time == impact_time
        drones.append(
            {
                "name": name,
                "height": rounded(flight.height[:, index].tolist()),
                "speed": rounded(flight.speed[:, index].tolist()),
                "power": [rounded(row) for row in flight.motor_power[:, index].tolist()],
                "impactTime": impact_time if landed else None,
                "impactSpeed": flight.impact_speed[index].item() if landed else None,
            }
        )
    replay = {"title": title, "time": rounded(flight.time.tolist()), "drones": drones}
    data = json.dumps(replay).replace("<", "\\u003c")
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    drawing = "\n".join((PAGE / name).read_text(encoding="utf-8") for name in ("drone.js", "scene.js"))
    page = TEMPLATE.read_text(encoding="utf-8").replace("__SCENE__", drawing)
    path.write_text(page.replace("__REPLAY__", data), encoding="utf-8")
    return path


def open_replay(path):
    webbrowser.open(Path(path).resolve().as_uri())
