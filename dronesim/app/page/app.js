import { MOTOR_NAMES, propellerTurns } from "/drone.js";
import { MOTOR_KEYS, createPanels, make } from "/panels.js";
import { hexColor } from "/renderer.js";
import { METRICS, MOTOR_COLORS, createTimeline } from "/timeline.js";
import { createViewport } from "/viewport.js";

const ACCENTS = { Red: "#e0312a", Blue: "#1f7fe8", Orange: "#f08a13", Green: "#25a65a" };
const SAVED = "drone-sandbox";
const SETTLE_TIME = 0.45;
const PATH_POINTS = 1200;
const element = (id) => document.getElementById(id);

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
let metric = "Height";
let followNext = true;
const caches = new WeakMap();

const app = {
  values: {},
  selected: { kind: "drone" },
  tool: "select",
  follow: true,
  look: { accent: "Red", size: 3 },
  accents: ACCENTS,

  set(changes, dragging = false) {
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
    settled = now;
    lastPath = null;
    remember();
    element("undo").disabled = false;
  },
  setLook(changes) {
    app.look = { ...app.look, ...changes };
    remember();
    panels.refresh();
    show();
  },
  select(target) {
    app.selected = target;
    panels.clearSearch();
    panels.refresh();
    show();
  },
  setTool(tool) {
    app.tool = tool;
    ["select", "area"].forEach((name) => element(`tool-${name}`).setAttribute("aria-pressed", name === tool));
    show();
  },
  toggleMotor(motor) {
    const key = `${MOTOR_KEYS[motor]}_state`;
    app.set({ [key]: app.values[key] === "Breaks" ? "Works" : "Breaks" });
  },
  addArea(area) {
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
    followNext = false;
    clock = 0;
    setPlaying(false);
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
const panels = createPanels({ items: element("items"), title: element("details-title"), search: element("search"), fields: element("fields") }, app);

function remember() {
  try {
    localStorage.setItem(SAVED, JSON.stringify({ values: app.values, look: app.look, follow: app.follow, metric }));
  } catch { return; }
}

function recall() {
  try { return JSON.parse(localStorage.getItem(SAVED)) || {}; } catch { return {}; }
}

function usable(item, value) {
  if (item.type === "slider") return Number.isFinite(value) && value >= item.low && value <= item.high;
  if (item.type === "choice") return item.options.includes(value);
  return Array.isArray(value) && value.length <= item.most && value.every((area) => Array.isArray(area) && area.length === item.limits.length && area.every((number, at) => Number.isFinite(number) && number >= item.limits[at][0] && number <= item.limits[at][1]));
}

function showScenario() {
  const now = JSON.stringify(app.values);
  const match = Object.entries(lab.presets).find(([, changes]) => JSON.stringify({ ...defaults(), ...changes }) === now);
  element("scenario").value = match ? match[0] : "Custom";
}

function useScenario(changes) {
  app.values = { ...defaults(), ...changes };
  if (["area", "motor"].includes(app.selected.kind)) app.selected = { kind: "drone" };
  app.settle();
  showScenario();
  panels.refresh();
  clock = 0;
  run({ play: true, fit: true });
}

function undo() {
  if (!history.length) return;
  settled = history.pop();
  app.values = JSON.parse(settled);
  if (app.selected.kind === "area" && app.selected.index >= app.values.route.length) app.selected = { kind: "route" };
  element("undo").disabled = !history.length;
  remember();
  showScenario();
  panels.refresh();
  run();
  show();
}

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
    const slow = setTimeout(() => { element("status").textContent = "Calculating the flight"; }, 400);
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
    }
  }
  calculating = false;
}

function accept(answer, job) {
  const first = !result;
  if (result && !viewport.busy && !lastPath) lastPath = pathOf(result);
  if (first || job.fit) lastPath = null;
  result = answer;
  if (job.play || playing) clock = 0;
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
  element("status").textContent = strong;
  element("note").textContent = element("note").title = note;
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
    if (flight.impactTime !== null) events.push({ time: flight.impactTime, text: flight.outcome === "Crash" ? "Crash" : "Landed", inScene: true });
    return events.sort((a, b) => a.time - b.time).map((event) => ({ ...event, spot: spotAt(flight, frameOf(flight, event.time)) }));
  });
}

function snappedAt(flight, frame) {
  if (flight.outcome !== "Crash" || flight.time[frame] < flight.impactTime) return [];
  return [0, 1, 2, 3].filter((motor) => !flight.failed.includes(motor));
}

function breaksAt(flight, frame) {
  const snapped = snappedAt(flight, frame);
  return [...flight.failed, ...snapped].map((motor) => {
    const crash = snapped.includes(motor);
    const time = crash ? flight.impactTime : flight.failedAt[motor];
    const start = Math.max(1, frameOf(flight, time));
    const [now, before] = [spotAt(flight, start), spotAt(flight, start - 1)];
    return { motor, age: flight.time[frame] - time, from: { spot: now, axes: flight.axes[start], speed: now.map((value, axis) => (crash ? 0 : (value - before[axis]) / flight.time[1])) } };
  });
}

function settledAxes(flight, frame, time) {
  const axes = flight.axes[frame];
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

function show() {
  if (!result || !viewport) return;
  const { values, selected } = app;
  const frame = frameOf(result, clock);
  const waiting = clock === 0 && !playing;
  const spot = waiting ? [values.start_side, values.start_forward, values.height] : spotAt(result, frame);
  const time = result.time[frame];
  const turns = cached(result, "turns", () => propellerTurns(result));
  viewport.update({
    drone: {
      spot,
      axes: settledAxes(result, frame, clock),
      power: result.power[frame],
      turns: turns[frame],
      failed: result.failed.filter((motor) => time >= result.failedAt[motor] - 1e-9),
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
    planned: waiting ? MOTOR_KEYS.flatMap((key, motor) => (values[`${key}_state`] === "Breaks" ? [{ motor, text: `Breaks at ${values.failure_time} s` }] : [])) : [],
    wind: result.wind[frame],
    time: clock,
  }, app.follow && followNext);
  followNext = true;
  timeline.update({ flight: result, clock, metric, events: eventsOf(result), motor: selected.kind === "motor" ? selected.index : null });
  readings(frame);
  element("clock").textContent = `${clock.toFixed(2)} s of ${lastTime().toFixed(0)} s`;
  element("stop").disabled = waiting;
  element("hint").textContent = app.tool === "area" ? "Click to add an area, or drag to set its size. Press 1 when you are done."
    : selected.kind === "motor" ? "Double-click a motor to break or repair it."
      : waiting ? "Drag the drone or an arrow to move it. Drag empty space to look around, scroll to zoom." : "";
}

const readers = [];
function buildReadings() {
  const reading = (name, text) => {
    const value = make("output", {});
    readers.push((frame) => { value.textContent = text(frame); });
    return make("div", { className: "reading" }, name, value);
  };
  const words = ["forward", "forward right", "right", "back right", "back", "back left", "left", "forward left"];
  const gauges = [1, 0, 2, 3].map((motor) => {
    const value = make("output", {});
    const gauge = make("div", { className: "gauge" }, make("div", {}, MOTOR_NAMES[motor], value), make("i", {}));
    gauge.style.setProperty("--ink-line", MOTOR_COLORS[motor]);
    readers.push((frame) => {
      const broken = result.failed.includes(motor) && result.time[frame] >= result.failedAt[motor] - 1e-9;
      const share = broken ? 0 : result.effort[frame][motor];
      value.textContent = broken ? "Off" : `${Math.round(share * 100)}%`;
      gauge.style.setProperty("--share", Math.min(1, share));
    });
    return gauge;
  });
  element("data").replaceChildren(
    reading("Height", (frame) => `${result.height[frame].toFixed(1)} m`),
    reading("Side", (frame) => `${plain(result.side[frame])} m`),
    reading("Forward", (frame) => `${plain(result.forward[frame])} m`),
    reading("Speed across", (frame) => `${result.sideSpeed[frame].toFixed(1)} m/s`),
    reading("Climb", (frame) => `${plain(result.upSpeed[frame])} m/s`),
    reading("Tilt", (frame) => `${result.tilt[frame].toFixed(0)}°`),
    reading("Spin", (frame) => `${plain(result.spin[frame])} turns/s`),
    reading("Wind", (frame) => {
      const [x, y, z] = result.wind[frame];
      const speed = Math.hypot(x, y, z);
      return speed < 0.1 ? "None" : `${speed.toFixed(1)} m/s ${words[(Math.round(Math.atan2(x, y) / (Math.PI / 4)) + 8) % 8]}`;
    }),
    make("div", { className: "gauges" }, ...gauges),
  );
}

const plain = (value) => (Math.round(value * 10) / 10 + 0).toFixed(1);
const readings = (frame) => readers.forEach((read) => read(frame));

function fitView() {
  const route = app.values.mode === "Autopilot" ? app.values.route.map((area) => area.slice(0, 3)) : [];
  viewport.showAll([[app.values.start_side, app.values.start_forward, app.values.height], ...route]);
}

function setPlaying(value) {
  playing = value;
  const ended = result && clock >= lastTime();
  element("play-word").textContent = playing ? "Pause" : ended ? "Replay" : "Play";
  element("play-icon").setAttribute("d", playing ? "M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" : "M4 2.5v11l9-5.5z");
}

function togglePlay() {
  if (!result) return;
  if (!playing && clock >= lastTime()) clock = 0;
  setPlaying(!playing);
  show();
}

function moveTo(time) {
  if (!result) return;
  clock = Math.min(lastTime(), Math.max(0, time));
  setPlaying(false);
  show();
}

function tick(now) {
  if (playing && result) {
    clock = Math.min(lastTime(), clock + Math.min((now - previous) / 1000, 0.1) * Number(element("pace").value));
    if (clock >= lastTime()) setPlaying(false);
    show();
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
element("follow").onclick = () => { setFollow(!app.follow); remember(); };
element("focus").onclick = () => viewport.focus();
element("overview").onclick = fitView;
element("undo").onclick = undo;
element("reset").onclick = () => useScenario({});
element("scenario").onchange = (event) => { if (lab.presets[event.target.value]) useScenario(lab.presets[event.target.value]); };
element("metric").onchange = (event) => { metric = event.target.value; remember(); show(); };

document.addEventListener("keydown", (event) => {
  const typing = event.target.closest("input, select");
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z" && !typing) { event.preventDefault(); undo(); return; }
  if (event.ctrlKey || event.altKey || event.metaKey || typing) return;
  if (event.key === " " && event.target.closest("button, summary")) return;
  const { selected } = app;
  const actions = {
    " ": togglePlay,
    Escape: () => (app.tool === "area" ? app.setTool("select") : moveTo(0)),
    ArrowLeft: () => moveTo(clock - 0.05),
    ArrowRight: () => moveTo(clock + 0.05),
    1: () => app.setTool("select"),
    2: () => app.setTool("area"),
    f: () => viewport.focus(),
    Home: fitView,
    b: () => { if (selected.kind === "motor") app.toggleMotor(selected.index); },
    Delete: () => { if (selected.kind === "area") app.removeArea(selected.index); },
  };
  const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (action) { event.preventDefault(); action(); }
});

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
  const saved = recall();
  const kept = lab.settings.filter((item) => usable(item, saved.values?.[item.key])).map((item) => [item.key, saved.values[item.key]]);
  app.values = { ...defaults(), ...(saved.values ? Object.fromEntries(kept) : lab.presets["Fly a route"]) };
  if (ACCENTS[saved.look?.accent]) app.look.accent = saved.look.accent;
  if (saved.look?.size >= 1 && saved.look.size <= 8) app.look.size = saved.look.size;
  if (METRICS[saved.metric]) metric = saved.metric;
  settled = JSON.stringify(app.values);
  element("undo").disabled = true;
  element("metric").replaceChildren(...Object.keys(METRICS).map((name) => make("option", { value: name, textContent: name })));
  element("metric").value = metric;
  element("scenario").replaceChildren(make("option", { value: "Custom", textContent: "Custom", hidden: true }), ...Object.keys(lab.presets).map((name) => make("option", { value: name, textContent: name })));
  setFollow(saved.follow !== false);
  app.setTool("select");
  panels.setup(lab.settings);
  buildReadings();
  showScenario();
  panels.refresh();
  run();
  requestAnimationFrame(tick);
}

open();
