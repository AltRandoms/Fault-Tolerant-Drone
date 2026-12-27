import { make } from "/panels/fields.js";
import { MOTOR_NAMES } from "/scene/drone.js";

const SENSES = {
  "Last power": [(value) => `${value.toFixed(0)}%`, "The power it asked for in the last 0.2 s"],
  Spin: [(value) => `${value.toFixed(1)} turns/s`],
  Speed: [(value) => `${value.toFixed(1)} m/s`],
  Tilt: [(value) => `${value.toFixed(0)}°`],
  "Felt force": [(value) => `${value.toFixed(1)} g`, "The push it feels. Hovering is 1 g"],
  Area: [(value) => `${value.toFixed(1)} m`, "How far away its area is"],
  Height: [(value) => `${value.toFixed(1)} m`, "Above the ground"],
};
const FULL = 0.4;

export function createReadout(root) {
  const meters = [1, 0, 2, 3].map((motor) => {
    const value = make("output", {});
    const meter = make("div", { className: "gauge" }, make("span", { textContent: MOTOR_NAMES[motor] }), value, make("i", {}, make("b", { hidden: true })));
    meter.style.setProperty("--tone", `var(--motor-${motor})`);
    return { motor, value, meter };
  });
  const lines = ["Height", "Speed", "Tilt", "Spin"].map((name) => ({ name, value: make("dd", {}) }));
  const heading = make("h2", {});
  const plain = make("dl", {}, ...lines.flatMap(({ name, value }) => [make("dt", { textContent: name }), value]));
  const senses = Object.entries(SENSES).map(([name, [words, tip]]) => {
    const [label, value, bar] = [make("dt", { textContent: name }), make("dd", {}), make("i", {})];
    if (tip) label.dataset.tip = tip;
    return { name, words, label, value, bar };
  });
  const influence = make("span", { textContent: "Influence" });
  influence.dataset.tip = "How much its motor power would change without this sense";
  const mind = make("dl", { className: "senses", hidden: true }, make("span", { textContent: "Senses" }), influence, ...senses.flatMap(({ label, value, bar }) => [label, value, bar]));
  root.append(heading, plain, mind, make("div", { className: "gauges" }, ...meters.map(({ meter }) => meter)));

  return {
    show(title, facts, sensed = null, asked = null) {
      root.hidden = !title;
      if (!title) return;
      const { height, speed, tilt, spin, power, broken } = facts;
      heading.textContent = title;
      [`${height.toFixed(1)} m`, `${speed.toFixed(1)} m/s`, `${tilt.toFixed(0)}°`, `${Math.abs(spin).toFixed(1)} turns/s`].forEach((text, at) => { lines[at].value.textContent = text; });
      plain.hidden = Boolean(sensed);
      mind.hidden = !sensed;
      if (sensed) senses.forEach(({ name, words, value, bar }) => {
        value.textContent = words(sensed.senses[name]);
        bar.style.setProperty("--share", Math.min(1, sensed.matters[name] / FULL));
      });
      meters.forEach(({ motor, value, meter }) => {
        value.textContent = broken[motor] ? "Broken" : `${Math.round(power[motor] * 100)}%`;
        meter.classList.toggle("broken", broken[motor]);
        const mark = meter.querySelector("b");
        mark.hidden = !asked;
        if (asked) mark.style.left = `${asked[motor]}%`;
        meter.style.setProperty("--share", broken[motor] ? 0 : power[motor]);
      });
    },
  };
}
