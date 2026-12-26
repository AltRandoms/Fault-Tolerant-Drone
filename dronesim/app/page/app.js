const element = (id) => document.getElementById(id);
let labs = [];
let lab = null;
let values = {};
let result = null;
let lastResult = null;
let clock = 0;
let playing = false;
let previous = null;
let calculating = false;
let wanted = null;
let beforeDrag = null;
let retry = null;
const visits = {};
const turnsOf = new WeakMap();

const drawScene = createScene(element("scene"), () => draw());

function make(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}

function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { return; }
}

function defaults() {
  return Object.fromEntries(lab.settings.map((setting) => [setting.key, setting.default]));
}

function savedValues() {
  const saved = read("drone-" + lab.key, {});
  const usable = lab.settings.filter(({ key, type, options, low, high }) =>
    type === "slider" ? Number.isFinite(saved[key]) && saved[key] >= low && saved[key] <= high : options.includes(saved[key]));
  return { ...defaults(), ...Object.fromEntries(usable.map(({ key }) => [key, saved[key]])) };
}

function tidy(value, setting) {
  const places = (String(setting.step).split(".")[1] || "").length;
  return Number(Number(value).toFixed(places));
}

function openLab(next) {
  if (lab) visits[lab.key] = { values, result, lastResult, clock, outdated: calculating || Boolean(wanted) };
  lab = next;
  remember("drone-lab", lab.key);
  [...element("labs").children].forEach((button) => button.setAttribute("aria-pressed", button.dataset.key === lab.key));
  element("presets").replaceChildren(...Object.entries(lab.presets).map(([name, changes]) =>
    make("button", { textContent: name, onclick: () => usePreset(changes) })));
  const visit = visits[lab.key];
  beforeDrag = null;
  values = visit ? visit.values : savedValues();
  result = visit ? visit.result : null;
  lastResult = visit ? visit.lastResult : null;
  clock = visit ? visit.clock : 0;
  buildSettings();
  if (result) {
    wanted = null;
    setPlaying(false);
    showResult();
    if (visit.outdated) run();
  } else {
    run({ restart: true });
  }
}

function usePreset(changes) {
  beforeDrag = null;
  values = { ...defaults(), ...changes };
  buildSettings();
  run({ restart: true });
}

function buildSettings() {
  const groups = new Map();
  lab.settings.forEach((setting) => {
    if (!groups.has(setting.group)) groups.set(setting.group, make("section", {}, make("h2", { textContent: setting.group })));
    const id = "setting-" + setting.key;
    const undo = make("button", { className: "undo", textContent: "Undo", title: "Back to " + setting.default });
    undo.setAttribute("aria-label", `Set ${setting.label} back to ${setting.default}`);
    const extras = make("span", { className: "exact" }, undo);
    const name = make("div", { className: "name" }, make("label", { htmlFor: id }, setting.label), extras);
    let input;
    let exact = null;
    const refresh = () => {
      input.value = values[setting.key];
      if (exact) exact.value = values[setting.key];
      undo.style.visibility = values[setting.key] === setting.default ? "hidden" : "visible";
    };
    const change = (value, dragging) => {
      if (dragging && !beforeDrag) beforeDrag = result;
      values[setting.key] = value;
      refresh();
      hideUnused();
      run();
    };
    if (setting.type === "slider") {
      input = make("input", { id, type: "range", min: setting.low, max: setting.high, step: setting.step });
      input.oninput = () => change(Number(input.value), true);
      input.onchange = () => { beforeDrag = null; };
      exact = make("input", { type: "number", min: setting.low, max: setting.high, step: "any" });
      exact.setAttribute("aria-label", "Exact value for " + setting.label);
      exact.onchange = () => {
        let typed = exact.value === "" ? values[setting.key] : tidy(exact.value, setting);
        if (setting.wraps) typed = ((typed % 360) + 360) % 360;
        change(Math.min(setting.high, Math.max(setting.low, typed)));
      };
      extras.append(exact, setting.unit);
    } else {
      input = make("select", { id }, ...setting.options.map((option) => make("option", { value: option, textContent: option })));
      input.onchange = () => change(input.value);
    }
    undo.onclick = () => change(setting.default);
    refresh();
    const row = make("div", { className: "setting" }, name, input);
    row.dataset.key = setting.key;
    groups.get(setting.group).append(row);
  });
  element("settings").replaceChildren(...groups.values());
  hideUnused();
}

function windWords([x, y, z]) {
  const speed = Math.hypot(x, y, z);
  const ways = ["forward", "forward right", "right", "back right", "back", "back left", "left", "forward left"];
  const way = ways[(Math.round(Math.atan2(x, y) / (Math.PI / 4)) + 8) % 8];
  return speed.toFixed(1) + " m/s" + (speed < 0.1 ? "" : " " + way);
}

function hideUnused() {
  const inUse = (setting) => {
    const [key, needed] = setting.only_when;
    const find = (name) => lab.settings.find((item) => item.key === name);
    const above = setting.only_above_zero;
    return (!key || (values[key] === needed && inUse(find(key)))) &&
      (!above.length || above.some((name) => values[name] > 0 && inUse(find(name))));
  };
  lab.settings.forEach((setting) => {
    element("settings").querySelector(`[data-key="${setting.key}"]`).hidden = !inUse(setting);
  });
}

function run({ restart = false } = {}) {
  clearTimeout(retry);
  remember("drone-" + lab.key, values);
  wanted = { lab, values: { ...values }, base: beforeDrag, restart: restart || Boolean(wanted?.restart && wanted.lab === lab) };
  if (!calculating) calculate();
}

async function calculate() {
  calculating = true;
  while (wanted) {
    const job = wanted;
    wanted = null;
    const slow = setTimeout(() => { element("status").textContent = "Calculating the flight"; }, 300);
    try {
      const response = await fetch("/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lab: job.lab.key, settings: job.values }),
      });
      const answer = await response.json();
      clearTimeout(slow);
      if (job.lab !== lab) continue;
      if (!response.ok) throw new Error(answer.error);
      accept(answer, job);
    } catch (problem) {
      clearTimeout(slow);
      if (job.lab !== lab || wanted) continue;
      if (problem instanceof TypeError) {
        element("status").textContent = "The app has stopped. Start app.py again and this page will reconnect by itself.";
        retry = setTimeout(() => run({ restart: job.restart }), 2000);
      } else {
        element("status").textContent = "That flight could not run: " + problem.message;
      }
    }
  }
  calculating = false;
}

function accept(answer, job) {
  const paused = result && !playing && clock > 0 && clock < result.time[result.time.length - 1];
  lastResult = job.base || result;
  result = answer;
  if (job.restart || !paused) {
    clock = 0;
    setPlaying(true);
  }
  showResult();
}

function showResult() {
  element("scrub").max = result.time.length - 1;
  element("to-failure").disabled = !result.failed.length;
  describe();
  compare();
  setPlaying(playing);
  draw();
}

function summarize(flight) {
  const failure = flight.failed.length ? frameOf(flight, flight.failureTime) : 0;
  const impact = flight.impactTime;
  const most = (list) => list.reduce((top, value) => Math.max(top, Math.abs(value)), 0);
  const rows = [
    ["Result", impact === null ? "Still flying" : flight.outcome, null],
    ["Lowest height", flight.height.slice(failure).reduce((low, value) => Math.min(low, value), Infinity), " m"],
    ["Farthest from start", most(flight.side.map((side, frame) => Math.hypot(side - flight.side[0], flight.forward ? flight.forward[frame] - flight.forward[0] : 0))), " m"],
    ["Most tilt", most(flight.tilt), "°"],
  ];
  if (flight.spin) rows.push(["Fastest spin", most(flight.spin), " turns/s"]);
  rows.push(["Highest motor power", most((flight.effort || flight.power).slice(failure).flat()) * 100, "%"]);
  if (flight.wear) rows.push(["Most wear", most(flight.wear) * 100, "%"]);
  rows.push(["Landing speed", impact === null ? "None" : flight.impactSpeed, " m/s"]);
  return rows;
}

function compare() {
  const text = ([, value, unit]) => typeof value === "string" ? value : value.toFixed(unit === "%" || unit === "°" ? 0 : 1) + unit;
  const now = summarize(result);
  const last = lastResult && summarize(lastResult);
  element("compare-names").replaceChildren(make("th", { textContent: "Run" }), ...now.map(([name]) => make("th", { textContent: name })));
  element("compare-now").replaceChildren(make("td", { textContent: "This" }), ...now.map((row) => make("td", { textContent: text(row) })));
  element("compare-last").replaceChildren(make("td", { textContent: "Last" }), ...now.map((row, index) => make("td", { textContent: last ? text(last[index]) : "None" })));
}

function frameOf(flight, time) {
  return Math.min(flight.time.length - 1, Math.floor(time / flight.time[1] + 1e-6));
}

function why() {
  return result.problems?.length ? ". It was " + result.problems.join(", ") : "";
}

function describe() {
  element("power-note").textContent = result.power_note;
  const end = result.time.length - 1;
  element("status").textContent = result.impactTime === null
    ? `Still flying after ${result.time[end].toFixed(0)} s, ${result.height[end].toFixed(1)} m high`
    : `${result.outcome}: reached the ground after ${result.impactTime.toFixed(2)} s at ${result.impactSpeed.toFixed(1)} m/s${why()}`;
}

function frameAt(flight) {
  return frameOf(flight, clock);
}

function turnsAt(flight, frame) {
  if (!turnsOf.has(flight)) turnsOf.set(flight, droneModel.propellerTurns(flight));
  return turnsOf.get(flight)[frame];
}

function failedAt(flight, motor) {
  return flight.failedAt ? flight.failedAt[motor] : flight.failureTime;
}

function snappedAt(flight, frame) {
  if (flight.outcome !== "Crash" || flight.time[frame] < flight.impactTime) return [];
  return [0, 1, 2, 3].filter((motor) => !flight.failed.includes(motor));
}

function breaksAt(flight, frame) {
  const snapped = snappedAt(flight, frame);
  return [...flight.failed, ...snapped].map((motor) => {
    const crash = snapped.includes(motor);
    const time = crash ? flight.impactTime : failedAt(flight, motor);
    const start = Math.max(1, frameOf(flight, time));
    const passed = flight.time[start] - flight.time[start - 1];
    const speed = (list) => (list[start] - list[start - 1]) / passed;
    const lean = (flight.tilt[start] * Math.PI) / 180;
    return {
      motor,
      crash,
      age: flight.time[frame] - time,
      from: {
        middle: [flight.side[start], flight.forward ? flight.forward[start] : 0, flight.height[start]],
        speed: crash ? [0, 0, 0] : [speed(flight.side), flight.forward ? speed(flight.forward) : 0, speed(flight.height)],
        axes: flight.axes ? flight.axes[start] : [[Math.cos(lean), 0, Math.sin(lean)], [0, 1, 0], [-Math.sin(lean), 0, Math.cos(lean)]],
      },
    };
  });
}

function droneAt(flight, color, faded) {
  const frame = frameAt(flight);
  return {
    side: flight.side[frame],
    height: flight.height[frame],
    forward: flight.forward ? flight.forward[frame] : 0,
    axes: flight.axes ? flight.axes[frame] : null,
    tilt: flight.tilt[frame],
    power: flight.power[frame],
    failed: flight.failed.filter((motor) => flight.time[frame] >= failedAt(flight, motor) - 1e-9),
    turns: turnsAt(flight, frame),
    snapped: snappedAt(flight, frame),
    wear: flight.ages ? flight.ages[frame] : null,
    breaks: faded ? [] : breaksAt(flight, frame),
    color,
    faded,
  };
}

function movement(speed, positive, negative) {
  const word = Math.abs(speed) < 0.005 ? "" : speed > 0 ? " " + positive : " " + negative;
  return Math.abs(speed).toFixed(2) + " m/s" + word;
}

function draw() {
  if (!result) return;
  const drone = droneAt(result, "#5ab0ff", false);
  const drones = [drone];
  if (lastResult && element("ghost").checked) drones.unshift(droneAt(lastResult, "#ffb454", true));
  const z = Math.max(6, drone.height - 2);
  const view = { x: drone.side, y: drone.forward, z, focus: Math.max(0.4, drone.height), tall: 16, wide: 20, top: Math.ceil(z + 8), size: 1.5, sideways: lab.key !== "up_and_down" };
  const frame = frameAt(result);
  drawScene(view, drones, result.target, result.wind?.[frame]);

  const tilt = ((((drone.tilt + 180) % 360) + 360) % 360) - 180;
  const lean = Math.abs(tilt) < 0.05 ? "" : tilt > 0 ? " right" : " left";
  const percent = (motors) => motors.map((motor) => Math.round((result.effort || result.power)[frame][motor] * 100) + "%").join("  ");
  const numbers = result.axes ? [
    ["Height", drone.height.toFixed(2) + " m"],
    ["Sideways", drone.side.toFixed(2) + " m"],
    ["Forward", drone.forward.toFixed(2) + " m"],
    ["Speed up/down", movement(result.upSpeed[frame], "up", "down")],
    ["Speed across", result.sideSpeed[frame].toFixed(2) + " m/s"],
    ["Tilt", drone.tilt.toFixed(1) + "°"],
    ["Spin", (Math.round(result.spin[frame] * 100) / 100 + 0).toFixed(2) + " turns/s"],
    ["Wind", windWords(result.wind[frame])],
    ["Front motors", percent([1, 0])],
    ["Back motors", percent([2, 3])],
  ] : [
    ["Height", drone.height.toFixed(2) + " m"],
    ["Sideways", drone.side.toFixed(2) + " m"],
    ["Speed up/down", movement(result.upSpeed[frame], "up", "down")],
    ["Speed sideways", movement(result.sideSpeed[frame], "right", "left")],
    ["Tilt", Math.abs(tilt).toFixed(1) + "°" + lean],
    ["Left motors", percent([1, 2])],
    ["Right motors", percent([0, 3])],
  ];
  fillTable(numbers);
  element("scrub").value = frame;
  element("clock").textContent = result.time[frame].toFixed(2) + " s";
}

function fillTable(numbers) {
  if (element("names").children.length !== numbers.length) {
    element("names").replaceChildren(...numbers.map(() => make("th", {})));
    element("numbers").replaceChildren(...numbers.map(() => make("td", {})));
  }
  numbers.forEach(([name, text], index) => {
    element("names").children[index].textContent = name;
    element("numbers").children[index].textContent = text;
  });
}

function setPlaying(value) {
  playing = value;
  const ended = result && clock >= result.time[result.time.length - 1];
  element("play").textContent = playing ? "Pause" : ended ? "Replay" : "Play";
}

function tick(now) {
  if (playing && result) {
    const end = result.time[result.time.length - 1];
    clock += Math.min((now - previous) / 1000, 0.1) * Number(element("pace").value);
    if (clock >= end) { clock = end; setPlaying(false); }
    draw();
  }
  previous = now;
  requestAnimationFrame(tick);
}

element("play").onclick = () => {
  if (!result) return;
  if (!playing && clock >= result.time[result.time.length - 1]) clock = 0;
  setPlaying(!playing);
};
element("scrub").oninput = (event) => { if (!result) return; clock = result.time[Number(event.target.value)]; setPlaying(false); draw(); };
function moveTo(time) {
  if (!result) return;
  clock = Math.min(result.time[result.time.length - 1], Math.max(0, time));
  setPlaying(false);
  draw();
}

element("to-failure").onclick = () => { if (result?.failed.length) moveTo(result.failureTime); };
document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.target.closest("input, select, button, summary")) return;
  const actions = {
    " ": () => element("play").click(),
    ArrowLeft: () => moveTo(clock - 0.05),
    ArrowRight: () => moveTo(clock + 0.05),
    f: () => element("to-failure").click(),
  };
  const action = actions[event.key.length === 1 ? event.key.toLowerCase() : event.key];
  if (action) { event.preventDefault(); action(); }
});
element("ghost").onchange = draw;
element("reset").onclick = () => usePreset({});

fetch("/labs").then((response) => response.json()).then((list) => {
  labs = list;
  element("labs").replaceChildren(...labs.map((item) => {
    const button = make("button", { textContent: item.name, onclick: () => openLab(item) });
    button.dataset.key = item.key;
    return button;
  }));
  openLab(labs.find((item) => item.key === read("drone-lab")) || labs[0]);
}).catch(() => {
  element("status").textContent = "The app isn't running. Start app.py, then reload this page.";
});
requestAnimationFrame(tick);
