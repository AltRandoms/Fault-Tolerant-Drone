import { ICONS } from "/panels/icons.js";

const UNITS = { "hours per second": "h/s", "g of lift": "g", "m/s extra": "m/s", "× normal": "×", "× typical": "×" };

export function make(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function tidy(value, step) {
  return Number((Math.round(value / step) * step).toFixed((String(step).split(".")[1] || "").length));
}

let nextId = 0;

export const GONE = "The app has stopped. Start app.py again and this page will reconnect by itself.";

export function stepThrough(select, way) {
  select.selectedIndex = Math.max(0, Math.min(select.options.length - 1, select.selectedIndex + way));
}

export function groupButtons(groups, press) {
  return Object.entries(groups).map(([group, { name, icon, tone }]) => {
    const button = make("button", { className: "icon", type: "button", innerHTML: ICONS[icon], onclick: () => press(group) });
    button.dataset.group = group;
    button.dataset.tip = name;
    button.setAttribute("aria-label", name);
    button.style.setProperty("--tone", tone);
    return button;
  });
}

export function createFields(settle) {
  let refreshers = [];
  const watch = (update) => refreshers.push(update);
  const refresh = () => refreshers.forEach((update) => update());

  function number({ low, high, step, unit = "", wraps, axis, name, get, set }) {
    const input = make("input", { type: "number", min: low, max: high, step: "any", id: `field-${nextId++}` });
    if (name) input.setAttribute("aria-label", name);
    const box = make("div", { className: axis ? "number axis" : "number" }, input);
    if (axis) box.style.setProperty("--axis", axis);
    if (unit) box.append(make("span", { textContent: UNITS[unit] || unit }));
    const keep = (value) => Math.min(high, Math.max(low, tidy(wraps ? ((value % 360) + 360) % 360 : value, step)));
    const held = () => (get() === "" ? low : get());
    let grab = null;
    input.onpointerdown = (event) => {
      if (event.button !== 0 || document.activeElement === input) return;
      event.preventDefault();
      grab = { x: event.clientX, y: event.clientY, from: held(), moved: false, touch: event.pointerType === "touch" };
      input.setPointerCapture(event.pointerId);
    };
    input.onpointermove = (event) => {
      if (!grab) return;
      const across = event.clientX - grab.x;
      if (!grab.moved && (Math.abs(across) < (grab.touch ? 8 : 3) || (grab.touch && Math.abs(event.clientY - grab.y) > Math.abs(across)))) return;
      grab.moved = true;
      set(keep(grab.from + (across / Math.max(120, box.clientWidth)) * (high - low) * (axis ? 0.35 : 1)), true);
    };
    input.onpointerup = () => {
      const done = grab;
      grab = null;
      if (!done) return;
      if (done.moved) settle();
      else { input.focus(); input.select(); }
    };
    input.onpointercancel = () => { if (grab?.moved) { set(grab.from, true); settle(); } grab = null; };
    input.onchange = () => {
      if (input.value === "") refresh();
      else { set(keep(Number(input.value)), false); input.value = get(); }
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") input.blur();
      if (event.key === "Escape") { input.value = get(); input.blur(); event.stopPropagation(); }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        set(keep(held() + (event.key === "ArrowUp" ? step : -step)), false);
        input.value = get();
      }
    };
    watch(() => {
      if (document.activeElement !== input) input.value = get();
      box.style.setProperty("--share", (held() - low) / (high - low));
    });
    return { box, input };
  }

  function choice(label, options, get, set) {
    const buttons = options.map(([name, value]) => make("button", { type: "button", textContent: name, onclick: () => set(value) }));
    watch(() => buttons.forEach((button, index) => button.setAttribute("aria-pressed", options[index][1] === get())));
    const group = make("div", { className: "switch" }, ...buttons);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    return group;
  }

  function swatches(colors, get, set) {
    return make("div", { className: "swatches" }, ...Object.entries(colors).map(([name, color]) => {
      const button = make("button", { type: "button", onclick: () => set(name) });
      button.style.setProperty("--swatch", color);
      button.setAttribute("aria-label", `${name} accents`);
      button.dataset.tip = name;
      watch(() => button.setAttribute("aria-pressed", get() === name));
      return button;
    }));
  }

  function row(label, control, { target, back, visible, help } = {}) {
    const name = target ? make("label", { htmlFor: target.id, textContent: label }) : make("span", { className: "label", textContent: label });
    if (help && help !== label) name.dataset.tip = help;
    const undo = back ? make("button", { className: "icon small back", type: "button", innerHTML: ICONS.back, onclick: back.run }) : make("span");
    if (back) {
      undo.setAttribute("aria-label", `${label}: back to ${back.text}`);
      undo.dataset.tip = `Back to ${back.text}`;
    }
    const node = make("div", { className: "row" }, name, control, undo);
    watch(() => {
      if (visible) node.hidden = !visible();
      if (back) undo.style.visibility = back.needed() ? "visible" : "hidden";
    });
    return node;
  }

  return { number, choice, swatches, row, watch, refresh, clear() { refreshers = []; } };
}
