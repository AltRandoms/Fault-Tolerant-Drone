export const MOTOR_NAMES = ["Front right", "Front left", "Back left", "Back right"];
export const MOTOR_PLACES = [[0.124, 0.124], [-0.124, 0.124], [-0.124, -0.124], [0.124, -0.124]];
export const FEET = -0.066;
export const BLADE_REACH = 0.108;
export const BLADE_HEIGHT = 0.041;
export const PAINTS = { white: 0, accent: 1, dark: 2, glass: 3, metal: 4 };

const { white, accent, dark, glass, metal } = PAINTS;
const CREASE = Math.cos((38 * Math.PI) / 180);

const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const middleOf = (ring) => [0, 1, 2].map((axis) => ring.reduce((sum, point) => sum + point[axis], 0) / ring.length);

function solid(triangles) {
  const volume = triangles.reduce((sum, { points: [a, b, c] }) => sum + dot(a, cross(b, c)), 0);
  const faces = triangles.map(({ points: [a, b, c], paint }) => {
    const points = volume < 0 ? [a, c, b] : [a, b, c];
    const area = cross(minus(points[1], points[0]), minus(points[2], points[0]));
    const size = Math.hypot(...area);
    return { points, paint, area, normal: area.map((value) => value / (size || 1)), size };
  }).filter(({ size }) => size > 1e-12);
  const touching = new Map();
  const name = (point) => point.map((value) => Math.round(value * 1e6)).join();
  faces.forEach((face) => face.points.forEach((point) => {
    const key = name(point);
    if (!touching.has(key)) touching.set(key, []);
    touching.get(key).push(face);
  }));
  return faces.flatMap(({ points, paint, normal }) => points.flatMap((point) => {
    const sum = [0, 0, 0];
    touching.get(name(point)).forEach((other) => {
      if (dot(other.normal, normal) > CREASE) other.area.forEach((value, axis) => { sum[axis] += value; });
    });
    const size = Math.hypot(...sum) || 1;
    return [...point, ...sum.map((value) => value / size), paint];
  }));
}

function loft(rings, paint = white) {
  const paintAt = typeof paint === "function" ? paint : () => paint;
  const triangles = [];
  for (let level = 1; level < rings.length; level++) {
    rings[level].forEach((point, index) => {
      const next = (index + 1) % rings[level].length;
      const color = paintAt(level - 1, index);
      const [a, b, c] = [rings[level - 1][index], rings[level - 1][next], rings[level][next]];
      triangles.push({ points: [a, b, c], paint: color }, { points: [a, c, point], paint: color });
    });
  }
  [[rings[0], false, 0], [rings[rings.length - 1], true, rings.length - 2]].forEach(([ring, flip, level]) => {
    const center = middleOf(ring);
    ring.forEach((point, index) => {
      const next = ring[(index + 1) % ring.length];
      triangles.push({ points: flip ? [center, point, next] : [center, next, point], paint: paintAt(level, index) });
    });
  });
  return solid(triangles);
}

function turned(profile, paint, place = [0, 0, 0], along = "z", count = 28) {
  return loft(profile.map(([radius, height]) => Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    const [a, b] = [radius * Math.cos(angle), radius * Math.sin(angle)];
    const point = along === "z" ? [a, b, height] : [a, height, b];
    return point.map((value, axis) => value + place[axis]);
  })), paint);
}

function smoothRows(rows, steps) {
  const out = [];
  for (let index = 0; index < rows.length - 1; index++) {
    const [a, b, c, d] = [rows[Math.max(0, index - 1)], rows[index], rows[index + 1], rows[Math.min(rows.length - 1, index + 2)]];
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      out.push(b.map((value, key) => value + 0.5 * t * (c[key] - a[key] + t * (2 * a[key] - 5 * value + 4 * c[key] - d[key] + t * (3 * (value - c[key]) + d[key] - a[key])))));
    }
  }
  return [...out, rows[rows.length - 1]];
}

function rounded(rows, count, power) {
  const bend = (value) => Math.sign(value) * Math.abs(value) ** (2 / power);
  return rows.map(([y, half, top, bottom, x = 0]) => Array.from({ length: count }, (_, index) => {
    const angle = ((index + 0.5) / count) * Math.PI * 2;
    const [side, up] = [bend(Math.cos(angle)), bend(Math.sin(angle))];
    return [x + half * side, y, up > 0 ? top * up : bottom * -up];
  }));
}

function tube(stations, paint, count = 20) {
  return loft(stations.map(({ at, side, up, wide, tall }) => Array.from({ length: count }, (_, index) => {
    const angle = (index / count) * Math.PI * 2;
    return at.map((value, axis) => value + side[axis] * wide * Math.cos(angle) + up[axis] * tall * Math.sin(angle));
  })), paint);
}

function hull() {
  const steps = 4;
  const count = 40;
  const rows = smoothRows([
    [-0.1, 0.011, 0.009, -0.005], [-0.094, 0.021, 0.015, -0.011], [-0.078, 0.029, 0.021, -0.017],
    [-0.045, 0.036, 0.026, -0.021], [-0.005, 0.04, 0.029, -0.023], [0.035, 0.041, 0.028, -0.022],
    [0.065, 0.037, 0.023, -0.019], [0.086, 0.029, 0.016, -0.014], [0.1, 0.019, 0.009, -0.009], [0.105, 0.01, 0.004, -0.005],
  ], steps);
  return loft(rounded(rows, count, 2.5), (level, index) => {
    const fromTop = Math.abs(index + 0.5 - count / 4);
    if (level >= 25 && level < 32 && fromTop < 6) return glass;
    if (level >= 7 && level < 22 && fromTop > 3 && fromTop < 5) return accent;
    return white;
  });
}

function arm([x, y]) {
  const root = [Math.sign(x) * 0.042, Math.sign(y) * 0.052];
  const length = Math.hypot(x - root[0], y - root[1]);
  const ahead = [(x - root[0]) / length, (y - root[1]) / length];
  const station = (distance, wide, tall) => ({ at: [root[0] + ahead[0] * distance, root[1] + ahead[1] * distance, 0], side: [-ahead[1], ahead[0], 0], up: [0, 0, 1], wide, tall });
  return [
    ...turned([[0.012, -0.0145], [0.0145, -0.012], [0.0145, 0.012], [0.012, 0.0145]], white, [...root, 0]),
    ...turned([[0.0055, 0.0145], [0.0055, 0.0158], [0.0045, 0.0165]], metal, [...root, 0], "z", 18),
    ...tube([station(0.004, 0.0105, 0.0085), station(0.03, 0.0095, 0.0075), station(length - 0.012, 0.0075, 0.006)], white),
  ];
}

function leg([x, y]) {
  const lean = [Math.sign(x) * 0.006, Math.sign(y) * 0.004];
  const station = (z, wide, tall) => {
    const down = (-0.012 - z) / 0.05;
    return { at: [x + lean[0] * down, y + lean[1] * down, z], side: [1, 0, 0], up: [0, 1, 0], wide, tall };
  };
  return [
    ...tube([station(-0.012, 0.0075, 0.0085), station(-0.03, 0.005, 0.0065), station(-0.059, 0.0038, 0.005)], white),
    ...tube([station(-0.0585, 0.0052, 0.0064), station(-0.064, 0.0052, 0.0064), station(FEET, 0.004, 0.005)], dark),
  ];
}

function camera() {
  const head = rounded([[0.056, 0.009, 0.007, -0.007], [0.058, 0.0125, 0.0105, -0.0105], [0.079, 0.0125, 0.0105, -0.0105], [0.081, 0.011, 0.009, -0.009]], 28, 4)
    .map((ring) => ring.map(([x, y, z]) => [x, y, z - 0.0375]));
  return [
    ...turned([[0.0075, -0.0285], [0.0075, -0.0245], [0.012, -0.021], [0.012, -0.012]], metal, [0, 0.066, 0]),
    ...loft(head, white),
    ...turned([[0.0085, 0.08], [0.0085, 0.0845], [0.0075, 0.0855]], dark, [0, 0, -0.0375], "y"),
    ...turned([[0.0055, 0.0852], [0.0045, 0.0864], [0.002, 0.087]], glass, [0, 0, -0.0375], "y"),
  ];
}

const pod = turned([[0.013, -0.0165], [0.0168, -0.012], [0.0178, 0], [0.0178, 0.0065], [0.0165, 0.0085]], white);
const band = turned([[0.0172, 0.0085], [0.0172, 0.0115]], accent);
const motor = [
  ...turned([[0.0105, 0.0115], [0.0105, 0.0145]], dark),
  ...turned([[0.0145, 0.0145], [0.0153, 0.0155], [0.0153, 0.0265], [0.0125, 0.0305], [0.006, 0.0315]], metal),
  ...turned([[0.0026, 0.031], [0.0026, 0.0365]], dark, [0, 0, 0], "z", 14),
];
const hub = turned([[0.0065, 0.0365], [0.0075, 0.0375], [0.0075, 0.0435], [0.004, 0.0465]], white, [0, 0, 0], "z", 20);

function blade(way) {
  const rows = smoothRows([[0.005, 0.004, 24], [0.016, 0.0065, 24], [0.034, 0.0115, 19], [0.062, 0.0105, 13], [0.09, 0.0085, 9], [0.103, 0.0065, 7], [BLADE_REACH, 0.0025, 7]], 3);
  return loft(rows.map(([out, half, pitch]) => {
    const angle = (way * pitch * Math.PI) / 180;
    return Array.from({ length: 12 }, (_, index) => {
      const turn = (index / 12) * Math.PI * 2;
      const [chord, thick] = [half * Math.cos(turn), Math.min(0.0011, half * 0.4) * Math.sin(turn)];
      return [out, chord * Math.cos(angle) - thick * Math.sin(angle), chord * Math.sin(angle) + thick * Math.cos(angle)];
    });
  }), (level) => (level >= 12 && level < 15 ? accent : white));
}

export const PARTS = {
  body: [...hull(), ...MOTOR_PLACES.flatMap(arm), ...MOTOR_PLACES.flatMap(leg), ...camera()],
  pod: [...pod, ...band],
  motor,
  hub,
  bladeLeft: blade(1),
  bladeRight: blade(-1),
};

export function propellerTurns(flight, slowed = 4) {
  const turns = [[0, 0, 0, 0]];
  for (let frame = 1; frame < flight.time.length; frame++) {
    const passed = flight.time[frame] - flight.time[frame - 1];
    turns.push(turns[frame - 1].map((angle, index) => angle + slowed * Math.PI * 2 * passed * Math.sqrt(Math.max(0, flight.power[frame - 1][index]))));
  }
  return turns;
}
