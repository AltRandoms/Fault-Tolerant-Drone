import { BLADE_HEIGHT, BLADE_REACH, MOTOR_PLACES, PARTS } from "/scene/drone.js";
import { place } from "/scene/renderer.js";

const TURN_WAYS = [1, -1, 1, -1];
const across = (row, point) => row[0] * point[0] + row[1] * point[1] + row[2] * point[2];

export const add = (a, b, share = 1) => a.map((value, index) => value + b[index] * share);
export const turn = (axes, point) => axes.map((row) => across(row, point));

export function spun(axes, angle) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  return axes.map(([x, y, z]) => [x * c + y * s, y * c - x * s, z]);
}

export function createModel(renderer) {
  const meshes = Object.fromEntries(Object.entries(PARTS).map(([name, numbers]) => [name, renderer.mesh(numbers)]));
  const blade = (motor) => (TURN_WAYS[motor] > 0 ? meshes.bladeLeft : meshes.bladeRight);

  function parts(drone, middle, scale) {
    const list = [{ mesh: meshes.body, model: place(drone.axes, middle, scale) }];
    MOTOR_PLACES.forEach(([x, y], motor) => {
      const spot = add(middle, turn(drone.axes, [x, y, 0]), scale);
      const broken = drone.failed.includes(motor);
      list.push({ mesh: meshes.pod, model: place(drone.axes, spot, scale), motor });
      list.push({ mesh: meshes.motor, model: place(drone.axes, spot, scale), motor, burnt: broken ? 0.94 : 0 });
      if (broken || drone.snapped.includes(motor)) return;
      const wear = drone.wear ? Math.min(1, drone.wear[motor]) : 0;
      const wobble = wear > 0.5 ? (wear - 0.5) * 0.12 * Math.sin(drone.turns[motor] * 3) : 0;
      const angle = motor * 0.8 + TURN_WAYS[motor] * drone.turns[motor];
      list.push({ mesh: meshes.hub, model: place(drone.axes, spot, scale), motor });
      const high = add(spot, turn(drone.axes, [0, 0, BLADE_HEIGHT]), scale);
      [0, 1].forEach((half) => {
        const axes = spun(drone.axes, angle + half * Math.PI);
        const bent = axes.map(([a, b, c]) => [(a + c * wobble) * (1 - 0.22 * wear * (half ? 1 : 0.6)), b, c]);
        list.push({ mesh: blade(motor), model: place(bent, high, scale), motor, burnt: 0.72 * wear, blade: true });
      });
    });
    return list;
  }

  function blur(drone, middle, scale, disc) {
    MOTOR_PLACES.forEach(([x, y], motor) => {
      if (drone.failed.includes(motor) || drone.snapped.includes(motor)) return;
      const speed = Math.sqrt(Math.max(0, drone.power[motor]));
      if (speed < 0.05) return;
      const high = add(middle, turn(drone.axes, [x, y, BLADE_HEIGHT]), scale);
      renderer.draw(disc, place(drone.axes, high, scale * BLADE_REACH), { color: [0.88, 0.87, 0.83, 0.03 + 0.10 * speed], side: "both" });
    });
  }

  return { parts, blur, blade };
}

export const paintsFor = (accent) => [[0.84, 0.83, 0.80], accent, [0.135, 0.132, 0.125], [0.045, 0.044, 0.042], [0.52, 0.51, 0.49]];
