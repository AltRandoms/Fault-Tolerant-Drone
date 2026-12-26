import { MOTOR_NAMES, propellerTurns } from "/drone.js";
import { createData } from "/data.js";
import { ICONS } from "/icons.js";
import { calm, createLayout, recall, remember, startTooltips } from "/layout.js";
import { createMenu } from "/menu.js";
import { MOTOR_KEYS, createPanels, groupOf, make } from "/panels.js";
import { hexColor } from "/renderer.js";
import { METRICS, createTimeline } from "/timeline.js";
import { createViewport } from "/viewport.js";

const ACCENTS = { Red: "#e0312a", Blue: "#1f7fe8", Orange: "#f08a13", Green: "#25a65a" };
const SAVED = "drone-sandbox";
const COMFORT = "drone-comfort";
const GROUND_ROUGHNESS = 0.0457;
const SETTLE_TIME = 0.45;
const PATH_POINTS = 1200;
const element = (id) => document.getElementById(id);

document.querySelectorAll("[data-icon]").forEach((node) => node.insertAdjacentHTML("afterbegin", ICONS[node.dataset.icon]));
let layout = null;
let lab = null;
let result = null;
let lastPath = null;
let clock = 0;
let playing = false;
let previous = 0;
let calculating = false;
let wanted = null;
let retry = null;
let settled = null;
let history = [];
let undone = [];
let metric = "Height";
let followNext = true;
let wasLocked = false;
let warning = null;
let notice = "";
let waitingLong = false;
let drift = [0, 0, 0];
const comfort = { calm: false, strong: false, large: false };
const loose = new Map();
const caches = new WeakMap();

const app = {
  values: {},
  selected: { kind: "drone" },
  tool: "select",
  follow: true,
  look: { accent: "Red", size: 3 },
  accents: ACCENTS,

  locked: () => Boolean(result) && (playing || clock > 0),
  blocked(text = "Editing is locked during a flight. Press Esc to go back to the start.") {
    notice = text;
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
    element("undo").disabled = false;
  },
  setLook(changes) {
    app.look = { ...app.look, ...changes };
    save();
    panels.refresh();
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
    if (tool === "area" && app.locked()) { app.blocked(); return; }
    app.tool = tool;
    ["select", "area"].forEach((name) => element(`tool-${name}`).setAttribute("aria-pressed", name === tool));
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
    const changing = chosen.filter((motor) => app.breaks(motor) !== broken);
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
      moveTo(Math.min(clock, ...motors.map((motor) => app.values[`${MOTOR_KEYS[motor]}_time`])));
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
    if (app.values.route.length >= setting("route").most) return;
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
    app.selected = app.values.route.length > 1 ? { kind: "area", index: Math.max(0, index - 1) } : { kind: "route" };
    app.set({ route: app.values.route.filter((_, at) => at !== index) });
  },
  reorderArea(from, to) {
    const route = [...app.values.route];
    route.splice(to, 0, ...route.splice(from, 1));
    app.selected = { kind: "area", index: to };
    app.set({ route });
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
const setting = (key) => lab.settings.find((item) => item.key === key);
const defaults = () => Object.fromEntries(lab.settings.map((item) => [item.key, item.default]));
const lastTime = () => result.time[result.time.length - 1];
const frameOf = (flight, time) => Math.min(flight.time.length - 1, Math.max(0, Math.floor(time / flight.time[1] + 1e-6)));
const spotAt = (flight, frame) => [flight.side[frame], flight.forward[frame], flight.height[frame]];

const viewport = createViewport(element("scene"), element("labels"), app);
const timeline = createTimeline(element("timeline"), (time) => moveTo(time));
const panels = createPanels({ items: element("items"), title: element("details-title"), search: element("search"), fields: element("fields"), groups: element("groups"), details: element("details") }, app);
const data = createData(element("data"), make, (motor) => app.openMotor(motor));
startTooltips(element("tip"));
const comfortSwitch = (label, key) => ({ label, get: () => comfort[key], set: (on) => setComfort({ [key]: on }) });
const menu = createMenu({ root: element("menu"), button: element("menu-button"), name: element("scenario"), help: element("help-page") }, {
  useScenario: (name) => useScenario(lab.presets[name]),
  reset: () => useScenario({}, false),
  views: [
    { label: "Show the whole flight", keys: "Home", run: () => fitView() },
    { label: "Zoom to the selection", keys: "F", run: () => viewport.focus() },
  ],
  switches: {
    view: [
      { label: "Follow the drone", keys: "C", get: () => app.follow, set: (on) => { setFollow(on); save(); } },
      { label: "Live data", keys: "L", get: () => data.open, set: () => data.toggle() },
      { label: "Graph", keys: "G", get: () => layout.graphOpen, set: (on) => layout.open("graph", on) },
      { label: "Sidebar", keys: "S", get: () => layout.sideOpen, set: (on) => layout.open("side", on) },
    ],
    comfort: [comfortSwitch("Less motion", "calm"), comfortSwitch("Stronger contrast", "strong"), comfortSwitch("Larger text", "large")],
  },
});

function save() {
  remember(SAVED, { values: app.values, look: app.look, follow: app.follow, metric });
}

function usable(item, value) {
  if (item.type === "slider") return Number.isFinite(value) && value >= item.low && value <= item.high;
  if (item.type === "choice") return item.options.includes(value);
  return Array.isArray(value) && value.length <= item.most && value.every((area) => Array.isArray(area) && area.length === item.limits.length && area.every((number, at) => Number.isFinite(number) && number >= item.limits[at][0] && number <= item.limits[at][1]));
}

function showScenario() {
  const now = JSON.stringify(app.values);
  const match = Object.entries(lab.presets).find(([, changes]) => JSON.stringify({ ...defaults(), ...changes }) === now);
  menu.current(match ? match[0] : "Custom");
}

function setComfort(changes) {
  Object.assign(comfort, changes);
  Object.entries(comfort).forEach(([name, on]) => document.body.classList.toggle(name, on));
  remember(COMFORT, comfort);
  layout?.apply(false);
  show();
}

function useScenario(changes, play = true) {
  app.values = { ...defaults(), ...changes };
  if (["area", "motor"].includes(app.selected.kind)) app.selected = { kind: groupOf(app.selected.kind) };
  app.settle();
  showScenario();
  panels.refresh();
  moveTo(0);
  run({ play, fit: true });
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
  element("undo").disabled = !history.length;
  save();
  showScenario();
  panels.refresh();
  run();
  show();
}

const undo = () => travel(history, undone);
const redo = () => travel(undone, history);

function run({ play = false, fit = false } = {}) {
  clearTimeout(retry);
  wanted = { values: { ...app.values }, play: play || Boolean(wanted?.play), fit: fit || Boolean(wanted?.fit) };
  if (!calculating) calculate();
}

async function calculate() {
  calculating = true;
  while (wanted) {
    const job = wanted;
    wanted = null;
    const slow = setTimeout(() => { waitingLong = true; element("status").textContent = "Calculating the flight"; show(); }, 300);
    try {
      const response = await fetch("/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lab: lab.key, settings: job.values }) });
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error);
      accept(answer, job);
    } catch (problem) {
      if (wanted) { wanted.play ||= job.play; wanted.fit ||= job.fit; continue; }
      if (problem instanceof TypeError) {
        element("status").textContent = "The app has stopped. Start app.py again and this page will reconnect by itself.";
        retry = setTimeout(() => run(job), 2000);
      } else {
        element("status").textContent = `That flight could not run: ${problem.message}`;
      }
    } finally {
      clearTimeout(slow);
      waitingLong = false;
    }
  }
  calculating = false;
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

function describe() {
  const { impactTime, impactSpeed, outcome, problems, power_note: note } = result;
  const lowest = Math.min(...result.height);
  const strong = impactTime === null
    ? `Still flying after ${lastTime().toFixed(0)} s, never below ${lowest.toFixed(1)} m`
    : `${outcome} after ${impactTime.toFixed(1)} s at ${impactSpeed.toFixed(1)} m/s${problems.length ? `: ${problems.join(", ")}` : ""}`;
  element("status").textContent = element("status").dataset.tip = strong;
  element("lamp").className = impactTime === null ? "flying" : outcome === "Crash" ? "crashed" : "landed";
  element("note").textContent = element("note").dataset.tip = note;
}

function cached(flight, name, build) {
  if (!caches.has(flight)) caches.set(flight, {});
  const cache = caches.get(flight);
  return (cache[name] ??= build());
}

function pathOf(flight) {
  return cached(flight, "path", () => {
    const end = flight.impactTime === null ? flight.time.length - 1 : Math.min(flight.time.length - 1, frameOf(flight, flight.impactTime) + 1);
    const every = Math.max(1, Math.ceil(end / PATH_POINTS));
    const frames = Array.from({ length: Math.floor(end / every) + 1 }, (_, index) => index * every);
    if (frames[frames.length - 1] !== end) frames.push(end);
    return frames.map((frame) => ({ frame, spot: spotAt(flight, frame) }));
  });
}

function eventsOf(flight) {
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

function airOf(flight) {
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

function snappedAt(flight, frame) {
  if (flight.outcome !== "Crash" || flight.time[frame] < flight.impactTime) return [];
  return [0, 1, 2, 3].filter((motor) => !flight.failed.includes(motor));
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

function settledAxes(flight, axes, time) {
  if (flight.impactTime === null || time <= flight.impactTime) return axes;
  const share = Math.min(1, (time - flight.impactTime) / SETTLE_TIME) ** 2;
  const [x, y, z] = axes.map((row) => row[2]);
  const flat = Math.hypot(x, y);
  if (flat < 1e-6) return axes;
  const angle = share * (z >= 0 ? Math.atan2(flat, z) : -Math.atan2(flat, -z));
  const [along, across] = [y / flat, -x / flat];
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const turn = [
    [c + along * along * (1 - c), along * across * (1 - c), across * s],
    [along * across * (1 - c), c + across * across * (1 - c), -along * s],
    [-across * s, along * s, c],
  ];
  return turn.map((row) => [0, 1, 2].map((column) => row.reduce((sum, value, index) => sum + value * axes[index][column], 0)));
}

function between(flight, time) {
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

function show() {
  if (!result || !viewport) return;
  const { values, selected } = app;
  const frame = frameOf(result, clock);
  const waiting = !app.locked();
  if (waiting === wasLocked) {
    wasLocked = !waiting;
    if (wasLocked && app.tool === "area") app.setTool("select");
    document.body.classList.toggle("locked", wasLocked);
    element("tool-area").disabled = wasLocked;
    panels.refresh();
  }
  const now = between(result, clock);
  const spot = waiting ? [values.start_side, values.start_forward, values.height] : now.spot;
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
    accent: hexColor(ACCENTS[app.look.accent]),
    areas: values.mode === "Autopilot" ? values.route : [],
    reached: result.reached.map((when) => when !== null && when <= clock),
    selected,
    editable: waiting,
    tool: app.tool,
    newHeight: values.route.length ? values.route[values.route.length - 1][2] : values.height,
    look: { size: app.look.size * (values.size / 350) },
    events: eventsOf(result).filter((event) => event.inScene && (waiting ? event.time === result.impactTime : event.time <= clock)),
    planned: waiting ? MOTOR_KEYS.flatMap((key, motor) => (values[`${key}_state`] === "Breaks" ? [{ motor, text: app.motorState(motor) }] : [])) : [],
    air: airNow(),
  }, app.follow && followNext);
  followNext = true;
  timeline.update({ flight: result, clock, metric, events: eventsOf(result), motor: selected.kind === "motor" ? selected.index : null });
  data.update(result, frame);
  panels.picture({
    accent: hexColor(ACCENTS[app.look.accent]),
    broken: [0, 1, 2, 3].filter(app.breaks),
    states: [0, 1, 2, 3].map(app.motorState),
    wear: MOTOR_KEYS.map((key) => values[`${key}_wear`] / 100),
    turns: now.turns,
    power: result.power[frame],
  });
  element("clock").textContent = `${clock.toFixed(2)} s of ${lastTime().toFixed(0)} s`;
  element("stop").disabled = waiting;
  element("hint").classList.toggle("warn", Boolean(warning && !waiting));
  element("hint").textContent = warning && !waiting ? notice
    : waitingLong && !waiting ? "Working out what happens next" : app.tool === "area" ? "Click to add an area, or drag to set its size. Press 1 when you are done."
    : selected.kind === "motor" ? "Double-click a motor to break or repair it."
      : waiting ? "Drag the drone or an arrow to move it. Drag empty space to look around, scroll to zoom." : "";
}

function fitView() {
  const route = app.values.mode === "Autopilot" ? app.values.route.map((area) => area.slice(0, 3)) : [];
  viewport.showAll([[app.values.start_side, app.values.start_forward, app.values.height], ...route]);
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

function moveTo(time) {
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
  if (result && !app.locked() && !calm()) {
    const wind = airOf(result).winds[0];
    if (Math.hypot(...wind) >= 0.3) {
      drift = drift.map((value, axis) => value + wind[axis] * passed);
      viewport.blow(airNow());
    }
  }
  previous = now;
  viewport.paint();
  requestAnimationFrame(tick);
}

function setFollow(value) {
  app.follow = value;
  element("follow").setAttribute("aria-pressed", value);
}

element("tool-select").onclick = () => app.setTool("select");
element("tool-area").onclick = () => app.setTool("area");
element("play").onclick = togglePlay;
element("stop").onclick = () => moveTo(0);
element("follow").onclick = () => { setFollow(!app.follow); save(); };
element("overview").onclick = fitView;
element("undo").onclick = undo;
element("metric").onchange = (event) => { metric = event.target.value; save(); show(); };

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

let helpWasOpen = false;
element("help").onpointerdown = () => { helpWasOpen = menu.open; };
element("help").onclick = () => { if (!helpWasOpen) menu.show("Help"); helpWasOpen = false; };

document.addEventListener("keydown", (event) => {
  if (event.key === "Tab") document.body.classList.add("tabbing");
  if (menu.open) return;
  const typing = event.target.closest("input, select");
  if ((event.ctrlKey || event.metaKey) && /^[zy]$/i.test(event.key) && !typing) {
    event.preventDefault();
    if (event.shiftKey || event.key.toLowerCase() === "y") redo();
    else undo();
    return;
  }
  if (event.ctrlKey || event.altKey || event.metaKey || typing) return;
  if (event.key === " " && event.target.closest("button, summary")) return;
  const { selected } = app;
  const corner = { Numpad7: 1, Numpad9: 0, Numpad1: 2, Numpad3: 3 }[event.code];
  if (corner !== undefined && !event.shiftKey) { event.preventDefault(); app.toggleMotor(corner); return; }
  const actions = {
    " ": togglePlay,
    Escape: () => (app.tool === "area" ? app.setTool("select") : moveTo(0)),
    ArrowLeft: () => moveTo(clock - (event.shiftKey ? 1 : 0.05)),
    ArrowRight: () => moveTo(clock + (event.shiftKey ? 1 : 0.05)),
    ",": () => jump(-1),
    ".": () => jump(1),
    "[": () => changePace(-1),
    "]": () => changePace(1),
    r: () => { if (result) { moveTo(0); togglePlay(); } },
    c: () => element("follow").click(),
    g: () => layout.open("graph"),
    l: () => data.toggle(),
    "?": () => menu.show("Help"),
    1: () => app.setTool("select"),
    2: () => app.setTool("area"),
    f: () => viewport.focus(),
    Home: fitView,
    s: () => layout.open("side"),
    b: () => {
      const motor = viewport.motorUnderPointer ?? (selected.kind === "motor" ? selected.index : null);
      if (motor !== null) app.toggleMotor(motor);
    },
    Delete: () => { if (selected.kind === "area") app.removeArea(selected.index); },
  };
  const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (action) { event.preventDefault(); action(); }
});

function arrange({ right, bottom, glide }) {
  viewport?.cover(right, bottom, glide);
  data.fit(element("work").clientWidth - right, element("work").clientHeight - bottom);
  if (lab) panels.marks();
}

async function open() {
  if (!viewport) {
    element("stage").replaceChildren(make("p", { className: "failed", textContent: "This browser can't draw the 3D scene. Turn on hardware acceleration in its settings, then reload." }));
    return;
  }
  try {
    lab = (await (await fetch("/labs")).json()).find((item) => item.key === "three_d");
  } catch {
    element("status").textContent = "The app isn't running. Start app.py, then reload this page.";
    return;
  }
  const wishes = recall(COMFORT);
  setComfort(Object.fromEntries(Object.keys(comfort).map((name) => [name, wishes[name] === true])));
  const saved = recall(SAVED);
  const kept = lab.settings.filter((item) => usable(item, saved.values?.[item.key])).map((item) => [item.key, saved.values[item.key]]);
  app.values = { ...defaults(), ...(saved.values ? Object.fromEntries(kept) : lab.presets["Fly a route"]) };
  if (ACCENTS[saved.look?.accent]) app.look.accent = saved.look.accent;
  if (saved.look?.size >= 1 && saved.look.size <= 8) app.look.size = saved.look.size;
  if (METRICS[saved.metric]) metric = saved.metric;
  settled = JSON.stringify(app.values);
  element("undo").disabled = true;
  element("metric").replaceChildren(...Object.keys(METRICS).map((name) => make("option", { value: name, textContent: name })));
  element("metric").value = metric;
  menu.fill(Object.keys(lab.presets));
  setFollow(saved.follow !== false);
  app.setTool("select");
  panels.setup(lab.settings);
  layout = createLayout({
    work: element("work"),
    side: element("side"),
    handles: { side: element("side-handle"), outliner: element("outliner-handle"), graph: element("graph-handle") },
    toggles: { side: [element("side-toggle")], outliner: [element("outliner-toggle")], graph: [element("graph-toggle")] },
    onChange: arrange,
  });
  layout.apply(false);
  showScenario();
  panels.refresh();
  run();
  requestAnimationFrame(tick);
}

open();
