import { MOTOR_NAMES, propellerTurns } from "/scene/drone.js";

const SETTLE_TIME = 0.45;
const PATH_POINTS = 1200;
const GROUND_ROUGHNESS = 0.0457;
const caches = new WeakMap();

export const frameOf = (flight, time) => Math.min(flight.time.length - 1, Math.max(0, Math.floor(time / flight.time[1] + 1e-6)));
export const spotAt = (flight, frame) => [flight.side[frame], flight.forward[frame], flight.altitude[frame]];

function cached(flight, name, build) {
  if (!caches.has(flight)) caches.set(flight, {});
  const cache = caches.get(flight);
  return (cache[name] ??= build());
}

export function pathOf(flight) {
  return cached(flight, "path", () => {
    const end = flight.impactTime === null ? flight.time.length - 1 : Math.min(flight.time.length - 1, frameOf(flight, flight.impactTime) + 1);
    const every = Math.max(1, Math.ceil(end / PATH_POINTS));
    const frames = Array.from({ length: Math.floor(end / every) + 1 }, (_, index) => index * every);
    if (frames[frames.length - 1] !== end) frames.push(end);
    return frames.map((frame) => ({ frame, spot: spotAt(flight, frame) }));
  });
}

export function eventsOf(flight) {
  return cached(flight, "events", () => {
    const events = [];
    const times = new Map();
    flight.failed.forEach((motor) => times.set(flight.failedAt[motor], [...(times.get(flight.failedAt[motor]) || []), motor]));
    times.forEach((motors, time) => events.push({ time, text: motors.length === 1 ? `${MOTOR_NAMES[motors[0]]} breaks` : `${motors.length} motors break`, inScene: true }));
    flight.reached.forEach((time, index) => { if (time !== null) events.push({ time, text: `Area ${index + 1}` }); });
    if (flight.impactTime !== null) events.push({ time: flight.impactTime, text: flight.outcome === "Crash" ? "Crash" : "Landed", inScene: true, end: true });
    return events.sort((a, b) => a.time - b.time).map((event) => ({ ...event, spot: spotAt(flight, frameOf(flight, event.time)) }));
  });
}

export function airOf(flight) {
  return cached(flight, "air", () => {
    let steady = [0, 0, 0];
    let total = [0, 0, 0];
    const winds = [];
    const travel = [];
    flight.wind.forEach((wind, frame) => {
      const height = flight.height[frame];
      if (frame === 0 || height > 0.5) {
        const share = Math.max(0.2, Math.log(Math.max(height, 0.1) / GROUND_ROUGHNESS) / Math.log(10 / GROUND_ROUGHNESS));
        steady = wind.map((value) => value / share);
      }
      winds.push(steady);
      travel.push(total);
      total = total.map((value, axis) => value + steady[axis] * flight.time[1]);
    });
    return { winds, travel };
  });
}

export function snappedAt(flight, frame) {
  if (flight.outcome !== "Crash" || flight.time[frame] < flight.impactTime) return [];
  return [0, 1, 2, 3].filter((motor) => !flight.failed.includes(motor));
}

export function settledAxes(flight, axes, time) {
  if (flight.impactTime === null || time <= flight.impactTime) return axes;
  const share = Math.min(1, (time - flight.impactTime) / SETTLE_TIME) ** 2;
  const up = axes.map((row) => row[2]);
  const rest = flight.normal;
  const over = [up[1] * rest[2] - up[2] * rest[1], up[2] * rest[0] - up[0] * rest[2], up[0] * rest[1] - up[1] * rest[0]];
  const flat = Math.hypot(...over);
  if (flat < 1e-6) return axes;
  const upright = up.reduce((sum, value, index) => sum + value * rest[index], 0);
  const angle = share * (upright >= 0 ? Math.atan2(flat, upright) : -Math.atan2(flat, -upright));
  const [a, b, e] = over.map((value) => value / flat);
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turn = [
    [c + a * a * (1 - c), a * b * (1 - c) - e * s, a * e * (1 - c) + b * s],
    [a * b * (1 - c) + e * s, c + b * b * (1 - c), b * e * (1 - c) - a * s],
    [a * e * (1 - c) - b * s, b * e * (1 - c) + a * s, c + e * e * (1 - c)],
  ];
  return turn.map((row) => [0, 1, 2].map((column) => row.reduce((sum, value, index) => sum + value * axes[index][column], 0)));
}

export function between(flight, time) {
  const frame = frameOf(flight, time);
  const next = Math.min(frame + 1, flight.time.length - 1);
  const share = next === frame ? 0 : Math.min(1, Math.max(0, (time - flight.time[frame]) / flight.time[1]));
  const mix = (a, b) => a + (b - a) * share;
  const turns = cached(flight, "turns", () => propellerTurns(flight));
  const row = (index) => flight.axes[frame][index].map((value, column) => mix(value, flight.axes[next][index][column]));
  const long = (v) => { const size = Math.hypot(...v) || 1; return v.map((value) => value / size); };
  const first = long(row(0));
  const second = row(1);
  const lean = second.reduce((sum, value, index) => sum + value * first[index], 0);
  const across = long(second.map((value, index) => value - lean * first[index]));
  const [a, b] = [first, across];
  const third = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  return {
    spot: spotAt(flight, frame).map((value, axis) => mix(value, spotAt(flight, next)[axis])),
    axes: share ? [first, across, third] : flight.axes[frame],
    turns: turns[frame].map((value, motor) => mix(value, turns[next][motor])),
  };
}
