import { MOTOR_NAMES, MOTOR_PLACES } from "/scene/drone.js";
import { rgb } from "/panels/theme.js";
import { createModel, paintsFor } from "/scene/model.js";
import { createRenderer, multiply, stretch } from "/scene/renderer.js";

const LEVEL = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const EYE = [0, -0.34, 1.15];
const REACH = 0.32;
const BACKDROP = rgb("field");
const BREAKS = rgb("red");
const HOVER = rgb("blue");

function ringMesh(renderer, inner) {
  const numbers = [];
  for (let step = 0; step < 64; step++) {
    const [a, b] = [step, step + 1].map((at) => (at / 64) * Math.PI * 2);
    const [p, q, r, s] = [[a, inner], [a, 1], [b, 1], [b, inner]].map(([angle, size]) => [size * Math.cos(angle), size * Math.sin(angle), 0]);
    [p, q, r, p, r, s].forEach((spot) => numbers.push(...spot, 0, 0, 1, 0));
  }
  return renderer.mesh(numbers);
}

export function createPicker(make, toggle) {
  const canvas = make("canvas", {});
  canvas.setAttribute("aria-hidden", "true");
  const renderer = createRenderer(canvas);
  const corners = ["right top", "left top", "left bottom", "right bottom"];
  let hover = null;
  let last = null;
  const buttons = MOTOR_NAMES.map((name, motor) => {
    const state = make("span", {});
    const button = make("button", { className: `corner ${corners[motor]}`, type: "button", onclick: () => toggle(motor) }, make("strong", { textContent: name }), state);
    const over = (value) => () => { hover = value; if (last) draw(); };
    button.onpointerenter = button.onfocus = over(motor);
    button.onpointerleave = button.onblur = over(null);
    return { button, state };
  });
  const element = make("div", { className: "picker" }, canvas, make("span", { className: "front", textContent: "Front" }), ...[1, 0, 2, 3].map((motor) => buttons[motor].button));
  if (!renderer) return { element, update() {} };

  const model = createModel(renderer);
  const ring = ringMesh(renderer, 0.94);
  const disc = ringMesh(renderer, 0);
  new ResizeObserver(() => { if (last) draw(); }).observe(canvas);

  function draw() {
    const [wide, high] = [canvas.clientWidth, canvas.clientHeight];
    if (!wide || !high) return;
    const far = Math.hypot(...EYE);
    const ahead = EYE.map((value) => -value / far);
    const up = [0, -ahead[2], ahead[1]];
    const look = new Float32Array([1, up[0], -ahead[0], 0, 0, up[1], -ahead[1], 0, 0, up[2], -ahead[2], 0, 0, 0, -far, 1]);
    const tall = far / REACH;
    const lens = new Float32Array([(tall * high) / wide, 0, 0, 0, 0, tall, 0, 0, 0, 0, -3, -1, 0, 0, -4, 0]);
    renderer.begin(multiply(lens, look), EYE, { plain: BACKDROP });
    renderer.paints(paintsFor(last.accent));
    const drone = { axes: LEVEL, failed: last.broken, snapped: [], wear: last.wear, turns: last.turns, power: last.power };
    renderer.depth(true, false);
    MOTOR_PLACES.forEach(([x, y], motor) => {
      const color = last.broken.includes(motor) ? BREAKS : hover === motor ? HOVER : null;
      if (!color) return;
      renderer.draw(disc, stretch(0.112, 0.112, 1, [x, y, 0.02]), { color: [...color, 0.16], side: "both" });
      renderer.draw(ring, stretch(0.112, 0.112, 1, [x, y, 0.02]), { color: [...color, 0.95], side: "both" });
    });
    renderer.depth(true);
    model.parts(drone, [0, 0, 0], 1).forEach(({ mesh, model: pose, burnt }) => renderer.draw(mesh, pose, { burnt }));
    model.blur(drone, [0, 0, 0], 1, disc);
  }

  return {
    element,
    update(next) {
      last = next;
      buttons.forEach(({ button, state }, motor) => {
        const broken = next.broken.includes(motor);
        button.setAttribute("aria-pressed", broken);
        button.setAttribute("aria-label", `${MOTOR_NAMES[motor]} motor breaks`);
        const text = next.states[motor];
        state.classList.toggle("due", text.startsWith("Breaks"));
        if (state.textContent !== text) state.textContent = text;
      });
      if (element.isConnected) draw();
    },
  };
}
