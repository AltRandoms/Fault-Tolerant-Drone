import { airOf, between, eventsOf, frameOf, pathOf, settledAxes, snappedAt, spotAt } from "/flight.js";
import { createData } from "/panels/data.js";
import { make } from "/panels/fields.js";
import { ICONS, SHAPES } from "/panels/icons.js";
import { calm, createLayout, recall, remember, shape, startTooltips } from "/panels/layout.js";
import { createCompare } from "/panels/compare.js";
import { createMenu } from "/panels/menu.js";
import { MOTOR_KEYS, createPanels, groupOf } from "/panels/settings.js";
import { hexColor } from "/scene/renderer.js";
import { createSections } from "/panels/sections.js";
import { fontsReady } from "/panels/theme.js";
import { createTimeline } from "/panels/timeline.js";
import { createTrain } from "/panels/train.js";
import { VIEWS, idle } from "/scene/crowd.js";
import { createViewport } from "/scene/viewport.js";

const ACCENTS = { Red: "#e0312a", Blue: "#1f7fe8", Orange: "#f08a13", Green: "#25a65a" };
const TOUCH = matchMedia("(pointer: coarse)").matches;
const SAVED = "drone-sandbox";
const GROUND = ["ground", "ground_height", "ground_size", "ground_seed"];
const BRUSHES = { Hill: { size: 9, height: 2 }, Dip: { size: 9, height: 2 }, Ridge: { size: 9, height: 3 }, Cliff: { size: 9, height: 3 }, Plateau: { size: 6, height: 3 }, Flat: { size: 4, height: 1 } };
const GONE = "The app has stopped. Start app.py again and this page will reconnect by itself.";
const REPEATING = ["ArrowLeft", "ArrowRight", "+", "=", "-", ",", ".", "[", "]"];
const TOOLS = ["select", "area", "ground"];
const COMFORT = "drone-comfort";
const element = (id) => document.getElementById(id);

document.querySelectorAll("[data-icon]").forEach((node) => node.insertAdjacentHTML("afterbegin", ICONS[node.dataset.icon]));
let layout = null;
let sandbox = null;
let result = null;
let lastPath = null;
let clock = 0;
let playing = false;
let previous = 0;
let calculating = false;
let wanted = null;
let underway = null;
let retry = null;
let settled = null;
let history = [];
let undone = [];
let followNext = true;
let wasLocked = false;
let warning = null;
let notice = "";
let waitingLong = false;
let drift = [0, 0, 0];
let land = "";
let flownOver = "";
let shaping = null;
let hiddenEdges = { right: 0, bottom: 0 };
const comfort = { calm: false, strong: false, large: false };
const effects = { wind: true, path: true, blur: true, pieces: true };
const loose = new Map();

const app = {
  values: {},
  selected: { kind: "drone" },
  tool: "select",
  follow: true,
  look: { accent: "Red", size: 3 },
  accents: ACCENTS,
  views: VIEWS,
  gentle: 1,
  steepest: 20,
  brush: "Hill",
  moving: (where) => (where === "train" ? train.moving() : where === "compare" ? compare.moving() : where !== "sandbox" && !calm()),
  poses(where, now) {
    if (where === "train") return train.poses();
    if (where === "compare") return compare.poses();
    const waiting = idle(accent(), 7, now / 1000, calm());
    return where === "menu-train" ? waiting.many() : where === "menu-compare" ? waiting.four(compare.colors) : waiting.one();
  },

  crowd: {
    picked: () => crowd().picked(),
    followed: () => crowd().followed(),
    heading: () => crowd().heading(),
    cut: () => crowd().cut(),
    pick: (index) => crowd().pick(index),
    isolate: (index) => crowd().isolate(index),
    trails: () => crowd().trails(),
    areas: () => crowd().areas(),
  },

  locked: () => Boolean(result) && (playing || clock > 0),
  blocked(text = "Locked while flying. Press Esc.") {
    notice = text;
    element("alert").textContent = "";
    setTimeout(() => { element("alert").textContent = text; }, 50);
    clearTimeout(warning);
    warning = setTimeout(() => { warning = null; show(); }, 2600);
    show();
  },
  set(changes, dragging = false, live = false) {
    if (app.locked() && !live) { app.blocked(); return; }
    app.values = { ...app.values, ...changes };
    if (!dragging) app.settle();
    showScenario();
    panels.refresh();
    run();
    show();
  },
  settle() {
    const now = JSON.stringify(app.values);
    if (now === settled) return;
    history = [...history.slice(-99), settled];
    undone = [];
    settled = now;
    lastPath = null;
    save();
    showHistory();
  },
  setLook(changes) {
    app.look = { ...app.look, ...changes };
    save();
    panels.refresh();
    train.refreshLook();
    show();
  },
  select(target) {
    app.selected = target;
    panels.clearSearch();
    panels.refresh();
    show();
  },
  sideOpen: () => layout?.sideOpen ?? true,
  openGroup(group) {
    const same = app.selected.kind === group && !element("search").value;
    if (same && layout.sideOpen) { layout.open("side", false); return; }
    if (!same) app.select({ kind: group });
    layout.open("side", true);
  },
  stop: () => moveTo(0),
  setTool(tool) {
    if (tool !== "select" && app.locked()) { app.blocked(); return; }
    if (tool === "area" && !flownByRoute()) { app.blocked("Areas are ignored in Manual"); return; }
    letGo();
    app.tool = tool;
    TOOLS.forEach((name) => element(`tool-${name}`).setAttribute("aria-pressed", name === tool));
    element("brushes").hidden = tool !== "ground";
    document.body.classList.toggle("shaping", tool === "ground");
    if (tool === "ground" && !["ground", "piece"].includes(app.selected.kind)) app.select({ kind: "ground" });
    if (tool === "ground") viewport.stepBack();
    if (tool === "ground" && layout && shape() === "sheet") layout.open("side", false);
    show();
  },
  planned: (motor) => app.values[`${MOTOR_KEYS[motor]}_state`] === "Breaks",
  breaks(motor) {
    if (!app.locked()) return app.planned(motor);
    return loose.has(motor) || (result.failedAt[motor] !== null && clock >= result.failedAt[motor] - 1e-9);
  },
  motorState(motor) {
    const key = MOTOR_KEYS[motor];
    const planned = app.planned(motor) && `${app.values[`${key}_time`]} s`;
    if (app.locked() && app.breaks(motor)) {
      const worn = !loose.has(motor) && (!planned || result.failedAt[motor] < app.values[`${key}_time`] - 1e-9);
      return worn ? `Wore out at ${result.failedAt[motor].toFixed(1)} s` : `Broke at ${planned}`;
    }
    return planned ? `Breaks at ${planned}` : app.values[`${key}_wear`] ? `${app.values[`${key}_wear`]}% worn` : "Works";
  },
  openMotor(motor) {
    app.select({ kind: "motor", index: motor });
    layout.open("side", true);
  },
  toggleMotor(motor) { app.setMotors([motor], !app.breaks(motor)); },
  setMotors(chosen, broken) {
    const flying = app.locked();
    const changing = chosen.filter((motor) => app.breaks(motor) !== broken || (!broken && app.planned(motor)));
    const motors = changing.filter((motor) => broken || app.planned(motor));
    if (!motors.length) {
      if (changing.length) app.blocked("That motor wore out by itself. Press Esc, then lower its wear.");
      return;
    }
    if (flying && broken && clock >= Math.min(lastTime(), result.impactTime ?? Infinity)) {
      app.blocked("This flight is over. Press Esc to go back to the start.");
      return;
    }
    const changes = {};
    if (flying && !broken) {
      const first = Math.min(...motors.map((motor) => app.values[`${MOTOR_KEYS[motor]}_time`]));
      if (first <= clock) moveTo(first);
    } else if (flying) {
      clock = Math.floor(clock * 100 + 1e-6) / 100;
      motors.forEach((motor) => loose.set(motor, 0));
    }
    motors.forEach((motor) => {
      changes[`${MOTOR_KEYS[motor]}_state`] = broken ? "Breaks" : "Works";
      if (flying && broken) changes[`${MOTOR_KEYS[motor]}_time`] = clock;
      if (!broken) changes[`${MOTOR_KEYS[motor]}_time`] = setting(`${MOTOR_KEYS[motor]}_time`).default;
    });
    app.set(changes, false, true);
  },
  addArea(area) {
    if (app.locked()) { app.blocked(); return; }
    const { most } = setting("route");
    if (app.values.route.length >= most) { app.blocked(`${most} areas at most`); return; }
    app.set({ route: [...app.values.route, area.map((value) => round(value, 0.1))] });
    app.select({ kind: "area", index: app.values.route.length - 1 });
  },
  moveArea(index, spot) {
    app.set({ route: app.values.route.map((area, at) => (at === index ? [...spot.map((value) => round(value, 0.1)), area[3]] : area)) }, true);
  },
  resizeArea(index, radius) {
    app.set({ route: app.values.route.map((area, at) => (at === index ? [...area.slice(0, 3), round(radius, 0.1)] : area)) }, true);
  },
  removeArea(index) {
    if (app.locked()) { app.blocked(); return; }
    letGo();
    app.selected = app.values.route.length > 1 ? { kind: "area", index: Math.max(0, index - 1) } : { kind: "route" };
    app.set({ route: app.values.route.filter((_, at) => at !== index) });
  },
  reorderArea(from, to) {
    const route = [...app.values.route];
    route.splice(to, 0, ...route.splice(from, 1));
    app.selected = { kind: "area", index: to };
    app.set({ route });
  },
  setBrush(kind) {
    app.brush = kind;
    [...element("brushes").children].forEach((button) => button.setAttribute("aria-pressed", button.dataset.brush === kind));
    if (app.tool !== "ground") app.setTool("ground");
    show();
  },
  addPiece(piece) {
    if (app.locked()) { app.blocked(); return; }
    const { ground_pieces: pieces } = app.values;
    if (pieces.length >= setting("ground_pieces").most) { app.blocked(`${pieces.length} shapes at most`); return; }
    app.selected = { kind: "piece", index: pieces.length };
    app.set({ ground_pieces: [...pieces, tidied(piece)] });
  },
  changePiece(index, piece, dragging = true) {
    app.set({ ground_pieces: app.values.ground_pieces.map((old, at) => (at === index ? tidied(piece) : old)) }, dragging);
  },
  copyPiece(index) {
    const [kind, side, forward, ...others] = app.values.ground_pieces[index];
    app.addPiece([kind, ...freeSpot(side, forward), ...others]);
  },
  removePiece(index) {
    if (app.locked()) { app.blocked(); return; }
    letGo();
    app.selected = { kind: "ground" };
    app.set({ ground_pieces: app.values.ground_pieces.filter((_, at) => at !== index) });
  },
  steepBelow: ([side, forward]) => viewport.steepness(side, forward),
  flattenBelow([side, forward, , radius]) {
    const chosen = app.selected;
    app.addPiece(["Flat", side, forward, Math.max(4, radius + 2), 1, 0]);
    app.select(chosen);
  },
  liftDrone(spot) {
    app.moveDrone(spot);
  },
  moveDrone(spot) {
    followNext = false;
    const [side, forward, height] = spot.map((value) => round(value, 0.1));
    app.set({ start_side: side, start_forward: forward, height: Math.max(1, height) }, true);
  },
};

const round = (value, step) => Number((Math.round(value / step) * step).toFixed(2));
function freeSpot(side, forward) {
  const free = ([x, y]) => Math.max(Math.abs(x), Math.abs(y)) <= 20 && app.values.ground_pieces.every((piece) => Math.hypot(piece[1] - x, piece[2] - y) > 2);
  const around = [0, 3, 6, 9, 12].flatMap((far) => [[far, 0], [0, -far], [-far, 0], [0, far]]).map(([x, y]) => [side + x, forward + y]);
  return around.find(free) || [side, forward];
}
const tidied = ([kind, ...numbers]) => [kind, ...numbers.map((value) => round(value, 0.1))];
const setting = (key) => sandbox.settings.find((item) => item.key === key);
const defaults = () => Object.fromEntries(sandbox.settings.map((item) => [item.key, item.default]));
const onGround = ([side, forward, height]) => [side, forward, height + viewport.groundAt(side, forward)];
const flownByRoute = () => app.values.mode === "Autopilot";
const lastTime = () => result.time[result.time.length - 1];

const crowd = () => (viewport.where === "compare" ? compare : train).crowd;
const accent = () => hexColor(ACCENTS[app.look.accent]);
const viewport = createViewport(element("scene"), element("labels"), app);
const timeline = createTimeline(element("timeline"), element("feed"), (time) => moveTo(time));
const panels = createPanels({ items: element("items"), title: element("details-title"), search: element("search"), fields: element("fields"), groups: element("groups"), details: element("details") }, app);
const data = createData(element("data"), make, (motor) => app.openMotor(motor));
startTooltips(element("tip"));
const train = createTrain({
  page: element("train"), primary: element("train-play"), over: element("train-over"), phases: element("phases"), groups: element("train-groups"), details: element("train-details"), title: element("train-title"), sheets: element("train-sheets"), card: element("train-card"),
  status: element("train-status"), watching: element("watching"), feed: element("train-feed"), newest: element("newest"), graph: element("train-graph"), lamp: element("train-lamp"),
  play: element("replay-play"), pace: element("replay-pace"), solo: element("train-solo"), follow: element("train-follow"), chase: element("train-chase"), readout: element("train-drone"), overview: element("train-overview"), finish: element("finish"),
}, {
  viewport, accent, accents: ACCENTS, style: () => app.look, setStyle: (changes) => app.setLook(changes), showPath: () => effects.path,
  refreshSwitch: (state) => { element("busy").hidden = !state; element("busy").className = state; },
  namePhase: (name) => menu.title("train", name), openSide: (open) => layout.open("side", open), sideOpen: () => layout?.sideOpen ?? true,
});
const compare = createCompare({
  page: element("compare"), play: element("compare-play"), stop: element("compare-stop"), pace: element("compare-pace"), dice: element("compare-dice"), last: element("compare-last"),
  solo: element("compare-solo"), follow: element("compare-follow"), chase: element("compare-chase"), overview: element("compare-overview"), keepIt: element("compare-save"), film: element("compare-film"), scenes: [element("scene"), element("labels")], list: element("pilots"), everyone: element("compare-everyone"),
  table: element("compare-table"), readout: element("compare-drone"), sheet: element("compare-fields"), status: element("compare-status"), lamp: element("compare-lamp"), clock: element("compare-clock"),
  feed: element("compare-feed"), graph: element("compare-graph"),
}, { viewport, showPath: () => effects.path, nameWorld: (name) => menu.title("compare", name), makeRoom: () => { if (sections.open === "compare") viewport.cover(hiddenBy("compare")); } });
const sections = createSections({
  menu: element("home"), toolbar: element("toolbar"), switcher: element("modes"), thumb: element("thumb"),
  pages: { menu: element("home"), sandbox: element("sandbox"), train: element("train"), compare: element("compare") },
}, {
  viewport,
  cover: hiddenBy,
  mayGo: (from, go) => from !== "train" || train.mayLeave(go),
  enter(next, from) {
    if (from === "sandbox") { stayPaused(); setPlaying(false); }
    if (from === "train") train.leave();
    if (from === "compare") compare.leave();
    menu.close();
    menu.enter(next);
    if (next !== "menu") layout?.apply(false);
    if (next === "train") train.enter();
    if (next === "compare") compare.enter();
  },
});
const comfortSwitch = (label, key) => ({ label, get: () => comfort[key], set: (on) => setComfort({ [key]: on }) });
const effectSwitch = (label, key, only) => ({ label, get: () => effects[key], set: (on) => { effects[key] = on; keepComfort(); }, only });
const menu = createMenu({ root: element("menu"), button: element("menu-button"), name: element("scenario"), help: element("help-page") }, {
  useScenario: (name) => useScenario(sandbox.presets[name]),
  reset: () => useScenario({}, false),
  views: [
    { label: "Show the whole flight", keys: "Home", run: () => fitView(), only: "sandbox" },
    { label: "Zoom to the selection", keys: "F", run: () => viewport.focus(), only: "sandbox" },
    { label: "Show every drone", keys: "Home", run: () => train.watch.showAll(), only: "train" },
    { label: "Show the whole arena", keys: "Home", run: () => compare.watch.showAll(), only: "compare" },
    { label: "Save this flight", keys: "K", run: () => compare.keepFlight(), only: "compare" },
    { label: "Record a video", keys: "M", run: () => compare.takeFilm(), only: "compare" },
  ],
  switches: {
    view: [
      { label: "Follow the drone", keys: "C", get: () => app.follow, set: (on) => { setFollow(on); save(); }, only: "sandbox" },
      { label: "Show only one drone", keys: "I", get: () => train.watch.get().solo, set: (on) => train.watch.set({ solo: on }), only: "train" },
      { label: "Follow one drone", keys: "C", get: () => train.watch.get().follow, set: (on) => train.watch.set({ follow: on }), only: "train" },
      { label: "Chase one drone", keys: "V", get: () => train.watch.get().chase, set: (on) => train.watch.set({ chase: on }), only: "train" },
      { label: "Show only one pilot", keys: "I", get: () => compare.watch.solo.get(), set: () => compare.watch.solo.flip(), only: "compare" },
      { label: "Follow one pilot", keys: "C", get: () => compare.watch.get().follow, set: (on) => compare.watch.set({ follow: on }), only: "compare" },
      { label: "Chase one pilot", keys: "V", get: () => compare.watch.get().chase, set: (on) => compare.watch.set({ chase: on }), only: "compare" },
      { label: "Live data", keys: "L", get: () => data.open, set: () => data.toggle(), only: "sandbox" },
      { label: "Failure spotter", keys: "N", get: () => data.spotting, set: (on) => data.spot(on), only: "sandbox" },
      { label: "Graph", keys: "G", get: () => layout.graphOpen, set: (on) => layout.open("graph", on) },
      { label: "Sidebar", keys: "S", get: () => layout.sideOpen, set: (on) => layout.open("side", on) },
    ],
    comfort: [comfortSwitch("Less motion", "calm"), comfortSwitch("Stronger contrast", "strong"), comfortSwitch("Larger text", "large")],
    effects: [effectSwitch("Wind", "wind", "sandbox"), effectSwitch("Flight path", "path"), effectSwitch("Propeller blur", "blur"), effectSwitch("Broken pieces", "pieces", "sandbox")],
  },
});

function save() {
  if (settled === null) return;
  remember(SAVED, { values: app.values, look: app.look, follow: app.follow });
}

function usable(item, value) {
  if (item.type === "slider") return Number.isFinite(value) && value >= item.low && value <= item.high;
  if (item.type === "choice") return item.options.includes(value);
  if (item.type === "pieces") return Array.isArray(value);
  return Array.isArray(value) && value.length <= item.most;
}

function kept(item, value) {
  const within = (numbers) => numbers.length === item.limits.length && numbers.every((number, at) => Number.isFinite(number) && number >= item.limits[at][0] && number <= item.limits[at][1]);
  if (item.type === "pieces") return value.filter((piece) => Array.isArray(piece) && item.options.includes(piece[0]) && within(piece.slice(1))).slice(0, item.most);
  if (item.type !== "areas") return value;
  return value.filter((area) => Array.isArray(area) && within(area));
}

function showScenario() {
  const now = JSON.stringify(app.values);
  const match = Object.entries(sandbox.presets).find(([, changes]) => JSON.stringify({ ...defaults(), ...changes }) === now);
  menu.current(match ? match[0] : "Custom");
}

function setComfort(changes) {
  Object.assign(comfort, changes);
  Object.entries(comfort).forEach(([name, on]) => document.body.classList.toggle(name, on));
  layout?.apply(false);
  sections.mark();
  train.draw();
  compare.draw();
  keepComfort();
}

function keepComfort() {
  remember(COMFORT, { ...comfort, effects });
  viewport.refresh();
  show();
}

function useScenario(changes, play = true) {
  app.values = { ...defaults(), ...changes };
  if (["area", "motor", "piece"].includes(app.selected.kind)) app.selected = { kind: groupOf(app.selected.kind) };
  app.settle();
  showScenario();
  panels.refresh();
  moveTo(0);
  run({ play, fit: true });
}

function showHistory() {
  element("undo").disabled = !history.length;
  element("redo").disabled = !undone.length;
}

function travel(from, to) {
  if (!from.length) return;
  const before = app.values;
  to.push(settled);
  settled = from.pop();
  app.values = JSON.parse(settled);
  if (app.locked()) {
    const changed = Object.keys(before).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(app.values[key]));
    const motors = MOTOR_KEYS.filter((key) => changed.some((name) => name === `${key}_state` || name === `${key}_time`));
    const onlyMotors = changed.every((name) => /_(state|time)$/.test(name) && MOTOR_KEYS.some((key) => name.startsWith(key)));
    moveTo(onlyMotors ? Math.min(clock, ...motors.flatMap((key) => [before, app.values].filter((set) => set[`${key}_state`] === "Breaks").map((set) => set[`${key}_time`]))) : 0);
  }
  if (app.selected.kind === "area" && app.selected.index >= app.values.route.length) app.selected = { kind: "route" };
  if (app.selected.kind === "piece" && app.selected.index >= app.values.ground_pieces.length) app.selected = { kind: "ground" };
  showHistory();
  save();
  showScenario();
  panels.refresh();
  run();
  show();
}

const letGo = () => { viewport.letGo(); app.settle(); };
const undo = () => { letGo(); travel(history, undone); };
const redo = () => { letGo(); travel(undone, history); };

function run({ play = false, fit = false } = {}) {
  clearTimeout(retry);
  wanted = { values: { ...app.values }, play: play || Boolean(wanted?.play), fit: fit || Boolean(wanted?.fit) };
  shapeLand().catch(() => {});
  if (!calculating) calculate();
}

function shapeLand() {
  shaping ??= (async () => {
    try {
      for (let ground = await groundFor(app.values); ground; ground = await groundFor(app.values)) {
        land = ground.key;
        app.gentle = ground.facts.gentle;
        app.steepest = ground.facts.steepest;
        viewport.shape(ground.facts);
        panels.refresh();
        if (result) show();
      }
    } finally {
      shaping = null;
    }
  })();
  return shaping;
}

async function send(path, values) {
  const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(values) }).catch(() => { throw new Error(GONE); });
  const answer = await response.json().catch(() => { throw new Error("the app sent an answer this page can't read"); });
  if (!response.ok) throw new Error(answer.error);
  return answer;
}

async function groundFor(values) {
  const key = JSON.stringify([values.ground === "Flat" ? "Flat" : GROUND.map((name) => values[name]), values.ground_pieces]);
  return key === land ? null : { key, facts: await send("/ground", Object.fromEntries([...GROUND, "ground_pieces"].map((name) => [name, values[name]]))) };
}

async function calculate() {
  calculating = true;
  while (wanted) {
    const job = wanted;
    wanted = null;
    underway = job;
    const slow = setTimeout(() => { waitingLong = true; say("Calculating"); show(); }, 300);
    try {
      const [answer] = await Promise.all([send("/run", job.values), shapeLand()]);
      accept(answer, job);
      if (land !== flownOver) { flownOver = land; lastPath = null; show(); }
    } catch (problem) {
      if (wanted) { wanted.play ||= job.play; wanted.fit ||= job.fit; continue; }
      if (problem.message === GONE) {
        say(GONE, "crashed");
        retry = setTimeout(() => run(job), 2000);
      } else {
        say(`That flight could not run: ${problem.message}`, "crashed");
      }
    } finally {
      clearTimeout(slow);
      waitingLong = false;
    }
  }
  calculating = false;
  underway = null;
  show();
}

function accept(answer, job) {
  const first = !result;
  if (result && !viewport.busy && !lastPath) lastPath = pathOf(result);
  if (first || job.fit) lastPath = null;
  result = answer;
  if (job.play) clock = 0;
  clock = Math.min(clock, lastTime());
  if (job.play) setPlaying(true);
  describe();
  if (first || job.fit) {
    followNext = false;
    show();
    fitView();
  }
  show();
}

function say(text, lamp = "", note = "") {
  element("status").textContent = text;
  element("status").dataset.tip = note || text;
  element("lamp").className = `lamp ${lamp}`;
}

function describe() {
  const { impactTime, impactSpeed, outcome, problems, power_note: note } = result;
  const reasons = problems.map((problem) => (problem === "ground too steep" ? `ground too steep, ${result.slope.toFixed(0)}°` : problem));
  const strong = impactTime === null
    ? "Still flying"
    : `${outcome}, ${problems.includes("ground too steep") ? `${result.slope.toFixed(0)}° slope` : `${impactSpeed.toFixed(1)} m/s`}`;
  say(strong, impactTime === null ? "flying" : outcome === "Crash" ? "crashed" : "landed", [reasons.length ? `${reasons.join(", ")}.` : "", note].filter(Boolean).join(" "));
}

function airNow() {
  const { winds, travel } = airOf(result);
  const at = (time) => {
    if (time <= 0) return winds[0].map((value) => value * time);
    const frame = frameOf(result, time);
    return travel[frame].map((value, axis) => value + winds[frame][axis] * (time - result.time[frame]));
  };
  const from = calm() ? at(clock).map((value) => -value) : drift;
  return { speed: Math.hypot(...winds[frameOf(result, clock)]), travel: (ago) => at(clock - ago).map((value, axis) => value + from[axis]) };
}

function breaksAt(flight, frame) {
  const snapped = snappedAt(flight, frame);
  const early = [...loose.keys()].filter((motor) => !flight.failed.includes(motor));
  return [...flight.failed, ...early, ...snapped].map((motor) => {
    const crash = snapped.includes(motor);
    const time = crash ? flight.impactTime : early.includes(motor) ? clock : flight.failedAt[motor];
    const start = Math.max(1, frameOf(flight, time));
    const [now, before] = [spotAt(flight, start), spotAt(flight, start - 1)];
    return { motor, age: flight.time[frame] - time + (loose.get(motor) || 0), from: { spot: now, axes: flight.axes[start], speed: now.map((value, axis) => (crash ? 0 : (value - before[axis]) / flight.time[1])) } };
  });
}

function show() {
  if (!result || !viewport) return;
  const { values, selected } = app;
  const frame = frameOf(result, clock);
  const waiting = !app.locked();
  if (waiting === wasLocked) {
    wasLocked = !waiting;
    if (wasLocked && app.tool !== "select") app.setTool("select");
    document.body.classList.toggle("locked", wasLocked);
    element("tool-ground").disabled = wasLocked;
    panels.refresh();
  }
  element("tool-area").disabled = wasLocked || !flownByRoute();
  if (app.tool === "area" && !flownByRoute()) { app.setTool("select"); return; }
  const now = between(result, clock);
  const spot = waiting ? onGround([values.start_side, values.start_forward, values.height]) : now.spot;
  viewport.update({
    drone: {
      spot,
      axes: settledAxes(result, now.axes, clock),
      power: result.power[frame],
      turns: now.turns,
      failed: waiting ? [] : [0, 1, 2, 3].filter(app.breaks),
      snapped: snappedAt(result, frame),
      wear: result.ages?.[frame],
      breaks: breaksAt(result, frame),
    },
    path: pathOf(result),
    lastPath,
    frame,
    accent: accent(),
    areas: values.mode === "Autopilot" ? values.route : [],
    reached: result.reached.map((when) => when !== null && when <= clock),
    pieces: values.ground_pieces,
    pieceSizes: setting("ground_pieces").limits[2],
    pieceHeights: setting("ground_pieces").limits[3],
    brush: { kind: app.brush, ...BRUSHES[app.brush], turn: 0 },
    selected,
    editable: waiting,
    tool: app.tool,
    newHeight: values.route.length ? values.route[values.route.length - 1][2] : values.height,
    look: { size: app.look.size * (values.size / 350) },
    events: eventsOf(result).filter((event) => event.inScene && (waiting ? event.time === result.impactTime : event.time <= clock)),
    planned: waiting ? MOTOR_KEYS.flatMap((key, motor) => (values[`${key}_state`] === "Breaks" ? [{ motor, text: app.motorState(motor) }] : [])) : [],
    air: airNow(),
    effects,
  }, app.follow && followNext && !(waiting && viewport.busy));
  followNext = true;
  timeline.update({ flight: result, clock, events: eventsOf(result), motor: selected.kind === "motor" ? selected.index : null });
  data.update(result, frame);
  panels.picture({
    accent: accent(),
    broken: [0, 1, 2, 3].filter(app.breaks),
    states: [0, 1, 2, 3].map(app.motorState),
    wear: MOTOR_KEYS.map((key) => values[`${key}_wear`] / 100),
    turns: now.turns,
    power: result.power[frame],
  });
  element("clock").textContent = `${clock.toFixed(2)} / ${lastTime().toFixed(0)} s`;
  element("stop").disabled = waiting;
  element("hint").classList.toggle("warn", Boolean(warning));
  element("hint").textContent = warning ? notice
    : waitingLong && !waiting ? "Calculating" : app.tool === "area" ? `${TOUCH ? "Tap" : "Click"} or drag to add an area`
    : app.tool === "ground" ? `${TOUCH ? "Tap" : "Click"} or drag to add a ${app.brush === "Flat" ? "flat spot" : app.brush.toLowerCase()}`
    : selected.kind === "motor" ? "Double-click to break or repair" : "";
  element("hint").hidden = !element("hint").textContent;
}

function fitView() {
  const route = app.values.mode === "Autopilot" ? app.values.route.flatMap(([side, forward, height, radius]) => [[-radius, 0], [radius, 0], [0, -radius], [0, radius]].map(([x, y]) => [...onGround([side, forward, height]).map((value, axis) => value + [x, y, 0][axis])])) : [];
  const end = result ? spotAt(result, result.time.length - 1) : [0, 0, 99];
  const near = Math.max(Math.abs(end[0]), Math.abs(end[1])) <= 30 && end[2] <= 40;
  viewport.showAll([onGround([app.values.start_side, app.values.start_forward, app.values.height]), ...route, ...(near ? [end] : [])], data.beside);
}

function setPlaying(value) {
  playing = value;
  const ended = result && clock >= lastTime();
  element("play-word").textContent = playing ? "Pause" : ended ? "Replay" : "Play";
  element("play").querySelector("svg").outerHTML = ICONS[playing ? "pause" : "play"];
}

function togglePlay() {
  if (!result) return;
  if (!playing && clock >= lastTime()) moveTo(0);
  setPlaying(!playing);
  show();
}

function stayPaused() {
  [wanted, underway].filter(Boolean).forEach((job) => { job.play = false; });
}

function moveTo(time) {
  stayPaused();
  if (!result) return;
  const flown = clock > 0 && time <= 0 && !calm() ? airNow().travel(0) : null;
  clock = Math.min(lastTime(), Math.max(0, time));
  if (flown) drift = flown;
  loose.clear();
  clearTimeout(warning);
  warning = null;
  setPlaying(false);
  show();
}

function tick(now) {
  const passed = Math.min((now - previous) / 1000, 0.1);
  if (loose.size && (!playing || calculating) && Math.min(...loose.values()) < 7) {
    loose.forEach((age, motor) => loose.set(motor, age + passed));
    show();
  }
  if (playing && result && !calculating) {
    clock = Math.min(lastTime(), clock + passed * Number(element("pace").value));
    if (clock >= lastTime()) setPlaying(false);
    show();
  }
  if (result && effects.wind && !app.locked() && !calm()) {
    const wind = airOf(result).winds[0];
    if (Math.hypot(...wind) >= 0.3) {
      drift = drift.map((value, axis) => value + wind[axis] * passed);
      viewport.blow(airNow());
    }
  }
  previous = now;
  train.tick(now);
  compare.tick(now);
  viewport.paint();
  compare.filmed();
  requestAnimationFrame(tick);
}

function setFollow(value) {
  app.follow = value;
  element("follow").setAttribute("aria-pressed", value);
}

element("tool-select").onclick = () => app.setTool("select");
element("tool-area").onclick = () => app.setTool(app.tool === "area" ? "select" : "area");
element("tool-ground").onclick = () => app.setTool(app.tool === "ground" ? "select" : "ground");
element("brushes").replaceChildren(...Object.keys(BRUSHES).map((kind) => {
  const button = make("button", { type: "button", innerHTML: SHAPES[kind], onclick: ({ detail }) => { app.setBrush(kind); if (!detail) app.addPiece([kind, ...freeSpot(0, 0), BRUSHES[kind].size, BRUSHES[kind].height, 0]); } }, make("span", { textContent: kind }));
  button.dataset.brush = kind;
  button.setAttribute("aria-pressed", kind === app.brush);
  return button;
}));
element("play").onclick = togglePlay;
element("stop").onclick = () => moveTo(0);
element("follow").onclick = () => { setFollow(!app.follow); save(); };
element("overview").onclick = fitView;
element("undo").onclick = undo;
element("redo").onclick = redo;

function changePace(way) {
  const pace = element("pace");
  pace.selectedIndex = Math.max(0, Math.min(pace.options.length - 1, pace.selectedIndex + way));
}

function jump(way) {
  if (!result) return;
  const times = eventsOf(result).map((event) => event.time);
  const next = way > 0 ? times.find((time) => time > clock + 0.006) : times.reverse().find((time) => time < clock - 0.006);
  moveTo(next ?? (way > 0 ? lastTime() : 0));
}

document.addEventListener("click", (event) => { if (event.detail > 0 && document.activeElement?.matches("button, summary") && !event.target.closest("#menu")) document.activeElement.blur(); });
document.addEventListener("pointerdown", () => document.body.classList.remove("tabbing"), true);
document.addEventListener("change", (event) => { if (event.target.matches("select")) event.target.blur(); });


document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") document.body.classList.add("tabbing");
  if (menu.open) return;
  if (sections.open === "menu" && !event.ctrlKey && !event.altKey && !event.metaKey) sections.key(event);
  if (!["sandbox", "train", "compare"].includes(sections.open)) return;
  const sandboxed = sections.open === "sandbox";
  const typing = event.target.closest("input, select");
  if (sandboxed && (event.ctrlKey || event.metaKey) && /^[zy]$/i.test(event.key) && !typing) {
    event.preventDefault();
    if (event.shiftKey || event.key.toLowerCase() === "y") redo();
    else undo();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || typing) return;
  if (event.key === " " && event.target.closest("button, summary")) return;
  const { selected } = app;
  const corner = { Numpad7: 1, Numpad9: 0, Numpad1: 2, Numpad3: 3 }[event.code];
  if (sandboxed && corner !== undefined && !event.shiftKey) { event.preventDefault(); if (!event.repeat) app.toggleMotor(corner); return; }
  const shared = {
    g: () => layout.open("graph"),
    s: () => layout.open("side"),
    "?": () => menu.show("Help"),
    "+": () => viewport.zoom(1 / 1.2),
    "=": () => viewport.zoom(1 / 1.2),
    "-": () => viewport.zoom(1.2),
  };
  const scrub = (way) => compare.scrub(compare.clock + way * (event.shiftKey ? 1 : 0.05));
  const actions = sections.open === "train" ? { ...shared, ...train.keys } : !sandboxed ? { ...shared, ...compare.keys, ArrowLeft: () => scrub(-1), ArrowRight: () => scrub(1) } : {
    ...shared,
    " ": togglePlay,
    Escape: () => (app.tool !== "select" ? app.setTool("select") : moveTo(0)),
    ArrowLeft: () => moveTo(clock - (event.shiftKey ? 1 : 0.05)),
    ArrowRight: () => moveTo(clock + (event.shiftKey ? 1 : 0.05)),
    ",": () => jump(-1),
    ".": () => jump(1),
    "[": () => changePace(-1),
    "]": () => changePace(1),
    r: () => { if (result) { moveTo(0); togglePlay(); } },
    c: () => element("follow").click(),
    t: () => timeline.flip(),
    l: () => data.toggle(),
    n: () => data.spot(!data.spotting),
    1: () => app.setTool("select"),
    2: () => app.setTool("area"),
    3: () => app.setTool("ground"),
    f: () => viewport.focus(),
    Home: fitView,
    b: () => {
      const motor = viewport.motorUnderPointer ?? (selected.kind === "motor" ? selected.index : null);
      if (motor !== null) app.toggleMotor(motor);
    },
    Delete: () => { if (selected.kind === "area") app.removeArea(selected.index); if (selected.kind === "piece") app.removePiece(selected.index); },
  };
  const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (!action) return;
  event.preventDefault();
  if (!event.repeat || REPEATING.includes(event.key)) action();
});

function hiddenBy(section) {
  const top = element("toolbar").offsetHeight;
  if (section === "menu") return innerWidth <= 860 ? [0, 0, 0, innerHeight * 0.56] : [Math.min(570, innerWidth * 0.44), 0, 0, 0];
  return [section === "compare" ? compare.beside(element("work").clientWidth - hiddenEdges.right) : 0, top, hiddenEdges.right, hiddenEdges.bottom];
}

function arrange({ right, bottom, glide }) {
  hiddenEdges = { right, bottom };
  if (sections.open && sections.open !== "menu") viewport.cover(hiddenBy(sections.open), glide);
  sections.mark();
  train.marks();
  train.draw();
  compare.draw();
  data.fit(element("work").clientWidth - right, element("work").clientHeight - bottom);
  if (sandbox) panels.marks();
}

function trouble(text) {
  element("trouble").textContent = text;
  element("trouble").hidden = !text;
}

element("scene").addEventListener("webglcontextlost", (event) => {
  event.preventDefault();
  trouble("The graphics card stopped drawing. Reload this page if the scene doesn't come back.");
});
element("scene").addEventListener("webglcontextrestored", () => location.reload());

function stuck(problem) {
  console.error(problem);
  element("stage").replaceChildren(make("p", { className: "failed", textContent: "The page couldn't start. Stop app.py with Ctrl+C, start it again, then reload this page." }));
  say("The page couldn't start", "crashed", String(problem?.message || problem));
}

async function open() {
  if (!viewport) {
    element("stage").replaceChildren(make("p", { className: "failed", textContent: "This browser can't draw the 3D scene. Turn on hardware acceleration in its settings, then reload." }));
    return;
  }
  try {
    sandbox = await (await fetch("/sandbox")).json();
  } catch {
    trouble("The app isn't running. Start app.py and this page will connect by itself.");
    setTimeout(() => open().catch(stuck), 2000);
    return;
  }
  trouble("");
  const wishes = recall(COMFORT);
  Object.keys(effects).forEach((name) => { effects[name] = wishes.effects?.[name] !== false; });
  setComfort(Object.fromEntries(Object.keys(comfort).map((name) => [name, wishes[name] === true])));
  const saved = recall(SAVED);
  const own = sandbox.settings.filter((item) => usable(item, saved.values?.[item.key])).map((item) => [item.key, kept(item, saved.values[item.key])]);
  app.values = { ...defaults(), ...(saved.values ? Object.fromEntries(own) : sandbox.presets["Fly a route"]) };
  if (Object.hasOwn(ACCENTS, saved.look?.accent)) app.look.accent = saved.look.accent;
  if (saved.look?.size >= 1 && saved.look.size <= 8) app.look.size = saved.look.size;
  settled = JSON.stringify(app.values);
  showHistory();
  menu.fill(Object.keys(sandbox.presets));
  setFollow(saved.follow !== false);
  app.setTool("select");
  panels.setup(sandbox.settings);
  layout = createLayout({
    work: element("work"),
    sides: [element("side"), element("train-side"), element("compare-side")],
    handles: { side: [element("side-handle"), element("train-side-handle"), element("compare-side-handle")], outliner: [element("outliner-handle"), element("phases-handle"), element("pilots-handle")], graph: [element("graph-handle"), element("progress-handle"), element("compare-handle")] },
    toggles: { side: [element("side-toggle"), element("train-side-toggle"), element("compare-side-toggle")], outliner: [element("outliner-toggle"), element("phases-toggle"), element("pilots-toggle")], graph: [element("graph-toggle"), element("progress-toggle"), element("compare-toggle")] },
    onChange: arrange,
    lanes: () => ({ train, compare }[sections.open] || timeline).lanes,
  });
  layout.apply(false);
  showScenario();
  sections.start();
  fontsReady.then(() => { layout.apply(false); sections.mark(); train.draw(); compare.draw(); show(); });
  panels.refresh();
  run();
  requestAnimationFrame(tick);
  await train.setup();
}

open().catch(stuck);
