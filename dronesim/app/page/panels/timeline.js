import { createFeed, createGraph } from "/panels/graph.js";
import { motorTone, tone } from "/panels/theme.js";

const WINDOW = 10;
const ORDER = [1, 0, 2, 3];
const one = (read) => (flight) => [read(flight)];
const motors = (read) => (flight) => ORDER.map((motor) => read(flight).map((row) => row[motor] * 100));

const CHANNELS = {
  Height: { unit: "m", digits: 1, low: 0, span: 10, series: one((flight) => flight.height) },
  Speed: { unit: "m/s", digits: 1, low: 0, span: 5, series: one((flight) => flight.sideSpeed.map((speed, frame) => Math.hypot(speed, flight.upSpeed[frame]))) },
  Climb: { unit: "m/s", digits: 1, span: 4, series: one((flight) => flight.upSpeed) },
  Tilt: { unit: "°", digits: 1, low: 0, span: 20, series: one((flight) => flight.tilt) },
  Spin: { unit: "turns/s", digits: 1, span: 2, series: one((flight) => flight.spin) },
  Wind: { unit: "m/s", digits: 1, low: 0, span: 5, series: one((flight) => flight.wind.map((wind) => Math.hypot(...wind))) },
  Motors: { unit: "%", digits: 0, low: 0, high: 100, motors: true, tip: "Power of each motor", series: motors((flight) => flight.effort) },
  Spotter: { unit: "%", digits: 0, low: 0, high: 100, motors: true, tip: "Chance that each motor has failed", series: motors((flight) => flight.spotter.chances) },
};

export function createTimeline(canvas, bar, seek) {
  let state = null;
  let kept = { flight: null, series: {} };
  const graph = createGraph(canvas, seek);
  const feed = createFeed(bar, "flight", CHANNELS, ["Height", "Motors"], () => draw());

  function lane(name) {
    const { flight, motor } = state;
    if (kept.flight !== flight) kept = { flight, series: {} };
    const channel = CHANNELS[name];
    kept.series[name] ||= channel.series(flight);
    const lines = kept.series[name].map((ys, index) => ({
      xs: flight.time, ys, color: channel.motors ? motorTone(ORDER[index]) : tone(`trace-${name.toLowerCase()}`), faint: Boolean(channel.motors) && motor !== null && motor !== ORDER[index],
    }));
    return { name, ...channel, lines };
  }

  function draw() {
    if (!state) return;
    const { flight, clock, events } = state;
    const end = flight.time[flight.time.length - 1];
    const span = Math.min(WINDOW, end);
    graph.show({
      lanes: feed.shown.map(lane),
      live: feed.live,
      dimAhead: !feed.live && clock > 0,
      from: feed.live ? Math.max(0, clock - span) : 0,
      to: feed.live ? Math.max(span, clock) : end,
      now: feed.live ? clock : end,
      head: clock,
      stamp: (time, exact) => `${exact ? time.toFixed(2) : Number(time.toFixed(2))} s`,
      marks: events.map(({ time, text, inScene, end: last }) => ({ at: time, text, rank: last ? 2 : inScene ? 1 : 0, color: tone(!inScene ? "amber" : last && text !== "Crash" ? "green" : "red") })),
    });
  }

  return {
    flip: feed.flip,
    get lanes() { return feed.shown.length; },
    update(next) {
      state = next;
      const end = next.flight.time[next.flight.time.length - 1];
      canvas.setAttribute("aria-valuemax", end.toFixed(1));
      canvas.setAttribute("aria-valuenow", next.clock.toFixed(2));
      canvas.setAttribute("aria-valuetext", `${next.clock.toFixed(2)} seconds`);
      draw();
    },
  };
}
