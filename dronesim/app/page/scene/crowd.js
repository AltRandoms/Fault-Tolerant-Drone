import { FEET } from "/scene/drone.js";
import { COUNT } from "/scene/journey.js";

const LEVEL = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const SIZE = 6;
const ACROSS = 6;
const APART = 6;
const CENTER = 14;
const FLYING = 9;
const GOAL = 11;
const HOVER_POWER = 0.45;
const TURNING = 24;
const TRAIL = 2;
const AROUND = 6;
const SPINNING = 3;
const SETTLED = 1.5;
const STEADY = 0.12;

export const VIEWS = {
  sandbox: { yaw: 0.55, pitch: 0.3, distance: 9, middle: [0, 0, 10] },
  train: { yaw: 0.62, pitch: 0.42, distance: 50, middle: [0, 0, 7] },
  compare: { yaw: 0.62, pitch: 0.4, distance: 46, middle: [0, 0, 8] },
  "menu-sandbox": { yaw: 0.6, pitch: 0.16, distance: 7.5, middle: [0, 0, 10] },
  "menu-train": { yaw: 0.75, pitch: 0.42, distance: 37, middle: [0, 0, 9] },
  "menu-compare": { yaw: 0.6, pitch: 0.24, distance: 17, middle: [0, 0, 10] },
};

const chance = (index) => { const value = Math.sin(index * 127.1 + 311.7) * 43758.5453; return value - Math.floor(value); };
const cell = (index) => (index === 0 ? CENTER : index <= CENTER ? index - 1 : index);
const place = (index) => [cell(index) % ACROSS, Math.floor(cell(index) / ACROSS)].map((step) => (step - (ACROSS - 1) / 2) * APART);
const leaning = (side, ahead) => [[Math.cos(ahead), Math.sin(side) * Math.sin(ahead), Math.cos(side) * Math.sin(ahead)], [0, Math.cos(side), -Math.sin(side)], [-Math.sin(ahead), Math.sin(side) * Math.cos(ahead), Math.cos(side) * Math.cos(ahead)]];

const wrapped = (angle) => angle - Math.round(angle / (2 * Math.PI)) * 2 * Math.PI;

function axesOf(quarters) {
  const long = Math.hypot(...quarters) || 1;
  const [w, x, y, z] = quarters.map((value) => value / long);
  return [
    [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y)],
    [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)],
    [2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)],
  ];
}

const drone = (turns, power, down = false, failed = []) => ({ failed, snapped: down ? [0, 1, 2, 3] : [], turns, power: down ? [0, 0, 0, 0] : power });
const waiting = (index, accent, size) => ({ spot: [...place(index), -FEET * size], axes: LEVEL, size, accent, drone: drone([0, 0, 0, 0], [0, 0, 0, 0]) });
const each = (one, count = COUNT) => Array.from({ length: count }, (_, index) => one(index));

export function idle(accent, size, seconds, still) {
  const time = still ? 0 : seconds;
  const spin = [0, 1, 2, 3].map((motor) => time * TURNING * 0.7 + motor);
  return {
    one: () => [{ spot: [0, 0, 10 + 0.12 * Math.sin(time * 1.1)], axes: leaning(0.03 * Math.sin(time * 0.9), 0.025 * Math.sin(time * 0.7)), size, accent, drone: drone(spin, Array(4).fill(HOVER_POWER)) }],
    four: (accents) => each((index) => {
      const [side, ahead] = [(index % 2) * 2 - 1, Math.floor(index / 2) * 2 - 1];
      return { spot: [side * 2.2, ahead * 2.2, 10 + 0.14 * Math.sin(time * 1.1 + index)], axes: leaning(0.04 * Math.sin(time * 0.9 + index), 0.03 * Math.sin(time * 0.7 + index)), size, accent: accents[index], drone: drone(spin.map((angle) => angle + index), Array(4).fill(HOVER_POWER)) };
    }, accents.length),
    many: () => each((index) => {
      const [pace, start] = [0.8 + chance(index) * 0.6, chance(index + 40) * 6.28];
      return { spot: [...place(index), 9 + 0.35 * Math.sin(time * pace + start)], axes: leaning(0.05 * Math.sin(time * pace + start), 0.05 * Math.cos(time * pace * 0.8 + start)), size: SIZE, accent, drone: drone(spin.map((angle) => angle + index), Array(4).fill(HOVER_POWER)) };
    }),
    parked: (drawn) => each((index) => waiting(index, accent, drawn)),
  };
}

export function createReplay(buffer, about, floor = () => 0) {
  const numbers = new Int16Array(buffer);
  const { drones, places, shares, numbers: wide, frame: gap, seconds } = about;
  const routes = wide > GOAL;
  const [ended, landed] = [[], []];
  numbers.subarray(0, drones).forEach((value, index) => { landed[index] = value < -1; ended[index] = value < -1 ? -value - 2 : value; });
  const spins = each((index) => [0, 1, 2, 3].map((motor) => index + motor), drones);
  let before = 0;

  function row(frame, index) {
    const start = drones + (frame * drones + index) * wide;
    return numbers.subarray(start, start + wide);
  }

  function trail(index) {
    const last = ended[index] < 0 ? Math.round(seconds / gap) : ended[index];
    const [x, y] = routes ? [0, 0] : place(index);
    return Array.from({ length: Math.ceil(last / TRAIL) + 1 }, (_, step) => {
      const frame = Math.min(last, step * TRAIL);
      const [side, forward, height] = row(frame, index);
      return { time: frame * gap, spot: [x + side / places, y + forward / places, height / places] };
    });
  }

  const lastOf = (index) => (ended[index] < 0 ? Math.round(seconds / gap) : ended[index]);
  const headings = new Map();

  function headingsOf(index) {
    if (headings.has(index)) return headings.get(index);
    const last = lastOf(index);
    const noses = [];
    for (let frame = 0; frame <= last; frame += 1) {
      const numbers = row(frame, index);
      const axes = axesOf(Array.from(numbers.subarray(3, 7)));
      const nose = Math.atan2(-axes[0][1], axes[1][1]);
      noses.push(frame ? noses[frame - 1] + wrapped(nose - noses[frame - 1]) : nose);
    }
    const near = (frame) => Math.max(0, Math.min(last, frame));
    const [views, turning, spinning] = [[], [], []];
    noses.forEach((nose, frame) => {
      const [from, to] = [near(frame - AROUND), near(frame + AROUND)];
      const span = Math.max(1, to - from) * gap;
      const rate = (noses[to] - noses[from]) / span;
      const before = frame ? views[frame - 1] : nose;
      spinning.push(Math.abs(rate) > (spinning.at(-1) ? SETTLED : SPINNING));
      views.push(spinning.at(-1) ? before : before + wrapped(nose - before) * (1 - Math.exp(-gap / STEADY)));
      turning.push(rate);
    });
    headings.set(index, { views, turning, spinning });
    return headings.get(index);
  }

  function between(values, time, last) {
    const exact = Math.min(Math.max(0, time) / gap, last);
    const low = Math.floor(exact);
    return values[low] + ((values[low + 1] ?? values[low]) - values[low]) * (exact - low);
  }

  return {
    seconds,
    trail,
    heading(index, time) {
      const [{ views, spinning }, last] = [headingsOf(index), lastOf(index)];
      return { nose: between(views, time, last), spinning: spinning[Math.min(last, Math.floor(Math.max(0, time) / gap))] };
    },
    facts(index, time) {
      const last = lastOf(index);
      const frame = Math.min(Math.floor(Math.max(0, time) / gap), last);
      const [now, before, after] = [frame, Math.max(0, frame - 1), Math.min(last, frame + 1)].map((at) => row(at, index));
      const span = Math.max(1, Math.min(last, frame + 1) - Math.max(0, frame - 1)) * gap;
      const over = frame >= last && ended[index] >= 0;
      const power = [0, 1, 2, 3].map((motor) => now[7 + motor] / shares);
      return {
        height: Math.max(0, now[2] / places - floor(now[0] / places, now[1] / places)),
        speed: over ? 0 : Math.hypot(...[0, 1, 2].map((axis) => (after[axis] - before[axis]) / places)) / span,
        tilt: (Math.acos(Math.max(-1, Math.min(1, axesOf(Array.from(now.subarray(3, 7)))[2][2]))) * 180) / Math.PI,
        spin: over ? 0 : headingsOf(index).turning[frame] / (2 * Math.PI),
        power: power.map((share) => (over ? 0 : Math.max(0, share))),
        broken: power.map((share) => share < 0),
      };
    },
    shown: routes ? Math.min(FLYING, drones) : drones,
    poses(time, accent, size) {
      const passed = Math.max(0, time - before);
      before = time;
      const exact = Math.min(Math.max(0, time) / gap, Math.round(seconds / gap));
      return each((index) => {
        const last = ended[index] < 0 ? Infinity : ended[index];
        const now = Math.min(exact, last);
        const [low, share] = [Math.floor(now), now - Math.floor(now)];
        const from = row(low, index);
        const to = share > 0 ? row(low + 1, index) : from;
        const way = from[3] * to[3] + from[4] * to[4] + from[5] * to[5] + from[6] * to[6] < 0 ? -1 : 1;
        const mixed = Array.from(from, (value, at) => value + ((at > 2 && at < 7 ? way : 1) * to[at] - value) * share);
        const [x, y] = routes ? [0, 0] : place(index);
        const height = mixed[2] / places;
        const over = exact >= last;
        const land = floor(mixed[0] / places, mixed[1] / places);
        const down = over && height - land < 1;
        const failed = [0, 1, 2, 3].filter((motor) => from[7 + motor] < 0);
        const safe = over && landed[index];
        const power = mixed.slice(7, GOAL).map((value) => Math.max(0, value / shares));
        spins[index] = spins[index].map((angle, motor) => angle + passed * TURNING * Math.sqrt(power[motor]));
        const goal = routes && !over && index < FLYING ? Array.from(from.subarray(GOAL), (value) => value / places) : null;
        const unseen = (over && !down) || (routes && index >= FLYING);
        return {
          goal, spot: [x + mixed[0] / places, y + mixed[1] / places, Math.max(land - FEET * size, height)],
          axes: axesOf(mixed.slice(3, 7)), size: unseen ? 0 : size, gone: over && !safe, safe, accent: Array.isArray(accent[0]) ? accent[index] : accent, drone: drone(spins[index], safe ? [0, 0, 0, 0] : power, down && !safe, failed),
        };
      }, drones);
    },
  };
}
