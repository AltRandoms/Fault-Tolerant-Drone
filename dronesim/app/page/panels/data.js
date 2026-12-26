import { MOTOR_NAMES } from "/scene/drone.js";
import { ICONS } from "/panels/icons.js";
import { dragged, grown, recall, remember, short } from "/panels/layout.js";

const SAVED = "drone-data";
const WIDTHS = [184, 620];
const EDGE = 12;
const WAYS = ["forward", "forward right", "right", "back right", "back", "back left", "left", "forward left"];
const plain = (value) => (Math.round(value * 10) / 10 + 0).toFixed(1);

function windWords([x, y, z]) {
  const speed = Math.hypot(x, y, z);
  return speed < 0.1 ? ["0.0", "m/s", ""] : [speed.toFixed(1), "m/s", WAYS[(Math.round(Math.atan2(x, y) / (Math.PI / 4)) + 8) % 8]];
}

const READINGS = {
  Height: (flight, frame) => [flight.height[frame].toFixed(1), "m"],
  Side: (flight, frame) => [plain(flight.side[frame]), "m"],
  Forward: (flight, frame) => [plain(flight.forward[frame]), "m"],
  "Speed across": (flight, frame) => [flight.sideSpeed[frame].toFixed(1), "m/s"],
  Climb: (flight, frame) => [plain(flight.upSpeed[frame]), "m/s"],
  Tilt: (flight, frame) => [flight.tilt[frame].toFixed(1), "°"],
  Spin: (flight, frame) => [plain(flight.spin[frame]), "turns/s"],
  Wind: (flight, frame) => windWords(flight.wind[frame]),
};
const MOTORS = "Motor power";
const SPOTTER = "Failure spotter";
const EVERYTHING = [...Object.keys(READINGS), MOTORS, SPOTTER];
const MISSED_AFTER = 0.5;

const listed = (motors) => {
  const words = motors.map((motor, at) => (at ? MOTOR_NAMES[motor].toLowerCase() : MOTOR_NAMES[motor]));
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
};

const sureness = (chance) => (chance > 0.99 ? "Over 99% sure" : `${Math.round(100 * chance)}% sure`);

function verdict({ spotter, failedAt, time }, frame) {
  const now = time[frame] + 1e-9;
  const by = (times) => [1, 0, 2, 3].filter((motor) => times[motor] !== null && times[motor] <= now);
  const [called, broken] = [by(spotter.alarms), by(failedAt)];
  const wrong = called.filter((motor) => !broken.includes(motor) || spotter.alarms[motor] < failedAt[motor] - 1e-6);
  const missed = broken.filter((motor) => !called.includes(motor) && now - failedAt[motor] > MISSED_AFTER);
  const says = called.length === 4 ? "All motors broke" : called.length ? `${listed(called)} broke` : "All motors work";
  if (wrong.length) return { says, truth: `Wrong about ${listed(wrong).toLowerCase()}`, mood: "wrong" };
  if (missed.length) return { says, truth: `Missed ${listed(missed).toLowerCase()}`, mood: "wrong" };
  if (!called.length) return { says, truth: broken.length ? "Working it out" : sureness(1 - Math.max(...spotter.chances[frame])), mood: "" };
  const slowest = Math.max(...called.map((motor) => spotter.alarms[motor] - failedAt[motor]));
  return { says, truth: `Right, ${Math.max(0, slowest).toFixed(2)} s after the break`, mood: "right" };
}

export function createData(root, make, pick) {
  const saved = recall(SAVED);
  const state = { x: EDGE, y: EDGE, width: 224, open: null, show: EVERYTHING };
  ["x", "y", "width"].forEach((key) => { if (Number.isFinite(saved[key])) state[key] = saved[key]; });
  if (typeof saved.open === "boolean") state.open = saved.open;
  if (Array.isArray(saved.show)) state.show = EVERYTHING.filter((name) => saved.show.includes(name) || (name === SPOTTER && !saved.spotter));
  const keep = () => remember(SAVED, { ...state, spotter: true });
  const room = { wide: Infinity, high: Infinity };
  let latest = null;
  let choosing = false;
  let peeking = false;

  const opened = () => (short() ? peeking : state.open ?? room.wide >= 620);

  const button = (icon, label) => {
    const node = make("button", { className: "icon small", type: "button", innerHTML: ICONS[icon] });
    node.dataset.tip = label;
    node.setAttribute("aria-label", label);
    return node;
  };
  const choose = button("choose", "Choose readings");
  const shrink = button("minimize", "Shrink live data to an icon");
  const chip = button("data", "Show live data");
  chip.className = "icon chip";
  const bar = make("div", { className: "bar" }, make("h2", { textContent: "Live data" }), choose, shrink);
  const list = make("div", { className: "readings" });
  const gauges = make("div", { className: "gauges" });
  const [says, truth, doubt] = [make("b", {}), make("span", {}), make("small", { textContent: "It never practiced with this setup" })];
  const spotter = make("div", { className: "spotter" }, make("h3", { textContent: SPOTTER }), says, truth, doubt);
  const boxes = {};
  const menu = make("fieldset", { className: "choices", hidden: true }, make("legend", { textContent: "Readings to show" }));
  const grip = make("div", { className: "grip", tabIndex: 0 });
  grip.setAttribute("role", "separator");
  grip.setAttribute("aria-label", "Live data width");
  grip.dataset.tip = "Drag to resize";
  const card = make("section", { className: "card" }, bar, menu, list, gauges, spotter, grip);
  card.setAttribute("aria-label", "Live data");
  root.append(card, chip);

  const outputs = Object.keys(READINGS).map((name) => {
    const [value, unit, way] = [make("output", {}), make("small", {}), make("i", {})];
    const row = make("div", { className: "reading" }, make("span", {}, name, way), make("b", {}, value, unit));
    list.append(row);
    return { name, value, unit, way, row };
  });
  const meters = [1, 0, 2, 3].map((motor) => {
    const value = make("output", {});
    const meter = make("button", { className: "gauge", type: "button", onclick: () => pick(motor) }, make("span", { textContent: MOTOR_NAMES[motor] }), value, make("i", {}));
    meter.style.setProperty("--tone", `var(--motor-${motor})`);
    gauges.append(meter);
    return { motor, value, meter };
  });
  EVERYTHING.forEach((name) => {
    const box = make("input", { type: "checkbox", checked: state.show.includes(name) });
    box.onchange = () => pickReading(name, box.checked);
    boxes[name] = box;
    menu.append(make("label", {}, box, name));
  });

  function pickReading(name, on) {
    state.show = EVERYTHING.filter((entry) => (entry === name ? on : state.show.includes(entry)));
    boxes[name].checked = on;
    keep();
    apply();
  }

  function apply() {
    const width = Math.max(WIDTHS[0], Math.min(WIDTHS[1], room.wide - 2 * EDGE, state.width === 224 ? 224 * grown() : state.width));
    card.style.width = `${width}px`;
    outputs.forEach(({ name, row }) => { row.hidden = !state.show.includes(name); });
    gauges.hidden = !state.show.includes(MOTORS);
    spotter.hidden = !state.show.includes(SPOTTER);
    menu.hidden = !choosing;
    choose.setAttribute("aria-pressed", choosing);
    root.classList.toggle("shrunk", !opened());
    card.inert = !opened();
    chip.inert = opened();
    card.style.maxHeight = `${Math.max(120, room.high - 2 * EDGE)}px`;
    const [wide, high] = opened() ? [width, card.offsetHeight] : [40, 40];
    const x = Math.max(EDGE, Math.min(room.wide - wide - EDGE, state.x));
    const y = Math.max(EDGE, Math.min(room.high - high - EDGE, state.y));
    root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    if (latest && opened()) update(...latest);
    return [x, y];
  }

  let travelled = false;
  const open = (value, focus = true) => { travelled = false; if (short()) peeking = value; else state.open = value; keep(); apply(); if (focus) (value ? shrink : chip).focus({ preventScroll: true }); };
  shrink.onclick = () => open(false);
  choose.onclick = () => { choosing = !choosing; apply(); };
  const moving = {
    start: () => { travelled = false; return apply(); },
    move: ([x, y], dx, dy) => { if (Math.hypot(dx, dy) > 3) travelled = true; if (travelled) { Object.assign(state, { x: x + dx, y: y + dy }); apply(); } },
    end: () => { [state.x, state.y] = apply(); keep(); },
  };
  dragged(bar, moving);
  dragged(chip, moving);
  chip.onclick = () => { if (!travelled) open(true); travelled = false; };
  dragged(grip, { start: () => card.offsetWidth, move: (from, dx) => { state.width = from + dx; apply(); }, end: () => { state.width = card.offsetWidth; keep(); } });
  grip.ondblclick = () => { state.width = 224; keep(); apply(); };
  grip.onkeydown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    event.stopPropagation();
    state.width = card.offsetWidth + (event.key === "ArrowRight" ? 20 : -20);
    keep();
    apply();
  };

  function update(flight, frame) {
    latest = [flight, frame];
    if (!opened()) return;
    look(flight, frame);
    outputs.forEach(({ name, value, unit, way }) => { [value.textContent, unit.textContent, way.textContent = ""] = READINGS[name](flight, frame); });
    meters.forEach(({ motor, value, meter }) => {
      const broken = flight.failed.includes(motor) && flight.time[frame] >= flight.failedAt[motor] - 1e-9;
      const share = broken ? 0 : Math.min(1, flight.effort[frame][motor]);
      value.textContent = broken ? "Broken" : `${Math.round(share * 100)}%`;
      meter.classList.toggle("broken", broken);
      meter.style.setProperty("--share", share);
    });
  }

  function look(flight, frame) {
    const { says: words, truth: check, mood } = verdict(flight, frame);
    [says.textContent, truth.textContent] = [words, check];
    spotter.dataset.mood = mood;
    doubt.hidden = flight.spotter.practiced;
  }

  return {
    update,
    get spotting() { return opened() && state.show.includes(SPOTTER); },
    spot(on) {
      if (on && !opened()) open(true, false);
      pickReading(SPOTTER, on);
    },
    get open() { return opened(); },
    get beside() { return opened() && state.x < 60 && room.wide > 700 ? card.offsetWidth + EDGE : 0; },
    toggle: () => open(!opened(), false),
    fit(wide, high) { Object.assign(room, { wide, high }); apply(); },
  };
}
