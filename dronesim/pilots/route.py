import math

from dronesim.engine.terrain import FLAT

DEFAULT_RADIUS = 1.0
HEIGHT_REACH = 1.0
LANDING_REACH = 1.0


class Route:
    def __init__(self, points, land=False, ground=FLAT):
        self.ground = ground
        self.points = [(*point, DEFAULT_RADIUS)[:4] for point in points]
        self.land = land
        self.restart()

    def restart(self):
        self.next = 0
        self.landing = False
        self.reached = [None] * len(self.points)

    def follow(self, time, state):
        if time == 0:
            self.restart()
        x, y, z = state[:3]
        while self.reached[self.next] is None:
            side, forward, height, radius = self.points[self.next]
            if math.hypot(side - x, forward - y) > radius or abs(height - z) > HEIGHT_REACH:
                break
            self.reached[self.next] = time
            self.next = min(self.next + 1, len(self.points) - 1)
        side, forward, height, _ = self.points[self.next]
        if self.land and self.next == len(self.points) - 1:
            self.landing = self.landing or math.hypot(side - x, forward - y) < LANDING_REACH
        return side, forward, height


def as_route(target, land=False):
    return target if isinstance(target, Route) else Route([target], land)
