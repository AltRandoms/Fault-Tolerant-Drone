import { make } from "/panels/fields.js";
import { MOTOR_NAMES } from "/scene/drone.js";

export function createReadout(root) {
  const meters = [1, 0, 2, 3].map((motor) => {
    const value = make("output", {});
    const meter = make("div", { className: "gauge" }, make("span", { textContent: MOTOR_NAMES[motor] }), value, make("i", {}));
    meter.style.setProperty("--tone", `var(--motor-${motor})`);
    return { motor, value, meter };
  });
  const lines = ["Height", "Speed", "Tilt", "Spin"].map((name) => ({ name, value: make("dd", {}) }));
  const heading = make("h2", {});
  root.append(heading, make("dl", {}, ...lines.flatMap(({ name, value }) => [make("dt", { textContent: name }), value])), make("div", { className: "gauges" }, ...meters.map(({ meter }) => meter)));

  return {
    show(title, facts) {
      root.hidden = !title;
      if (!title) return;
      const { height, speed, tilt, spin, power, broken } = facts;
      heading.textContent = title;
      [`${height.toFixed(1)} m`, `${speed.toFixed(1)} m/s`, `${tilt.toFixed(0)}°`, `${Math.abs(spin).toFixed(1)} turns/s`].forEach((text, at) => { lines[at].value.textContent = text; });
      meters.forEach(({ motor, value, meter }) => {
        value.textContent = broken[motor] ? "Broken" : `${Math.round(power[motor] * 100)}%`;
        meter.classList.toggle("broken", broken[motor]);
        meter.style.setProperty("--share", broken[motor] ? 0 : power[motor]);
      });
    },
  };
}
