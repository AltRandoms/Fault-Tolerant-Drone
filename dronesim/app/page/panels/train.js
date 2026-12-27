import { createFields, make } from "/panels/fields.js";
import { ICONS } from "/panels/icons.js";
import { calm, recall, remember } from "/panels/layout.js";
import { createFeed, createGraph } from "/panels/graph.js";
import { tone } from "/panels/theme.js";
import { createReplay, idle } from "/scene/crowd.js";

const SAVED = "drone-training";
const SAVED_HARDWARE = "drone-hardware";
const PAUSE_BETWEEN = 500;
const AGAIN = 450;
const BUSY = ["starting", "training", "pausing"];
const PHASES = {
  hover: { name: "Hover", learning: "Learning to hover", marks: ["Held"], before: "an untrained policy", goal: ({ close, hold, flights }) => `Stay within ${close} m in ${percent(hold)} of ${flights.toLocaleString("en")} new flights` },
  targets: { name: "Targets", learning: "Learning to fly to areas", marks: ["Reached", "Held", "Time"], before: "the Hover policy", goal: ({ areas, reach, flights }) => `Reach ${areas} areas in ${percent(reach)} of ${flights.toLocaleString("en")} new flights, and still pass Hover` },
};
const LATER = ["Failures"];
const WORDS = {
  none: ["Not trained yet", "Train"],
  starting: ["Getting ready", "Pause"],
  training: ["Learning", "Pause"],
  pausing: ["Saving", "Pause"],
  paused: ["Paused", "Continue"],
  stopped: ["Training stopped", "Continue"],
  finished: ["Finished", "Train again"],
};
const HELP = {
  Round: "Fly a little, then learn from it",
  Score: "100 is perfect",
  Crashed: "Practice flights that ended in a crash",
  Held: "Test flights that stayed on their spot",
  Reached: "Test flights that reached every area",
  Time: "Average time to reach every area",
};
const WINDOW = 40;

const spell = (seconds) => (seconds < 90 ? `${Math.max(5, Math.round(seconds / 5) * 5)} seconds` : `${Math.round(seconds / 60)} minutes`);
const percent = (share) => `${Math.floor(share * 100 + 1e-6)}%`;

export function createTrain({ page, primary, over, phases, machine, fields, card, status, watching, newest, graph, feed: bar, lamp }, { viewport, accent, refreshSwitch }) {
  let facts = null;
  let run = { status: "none" };
  let phase = "hover";
  let plans = {};
  let plan = null;
  let hardware = null;
  let fitted = null;
  let watched = null;
  let replay = null;
  let shown = "";
  let opened = false;
  let began = 0;
  let timer = null;
  let asking = false;
  let problem = "";
  let outputs = {};
  let feed = null;
  const kit = createFields(() => keep());
  const machineKit = createFields(() => keep());

  const busy = () => BUSY.includes(run.status);
  const measuring = () => run.fit?.status === "measuring";
  const deviceOf = (name) => facts.hardware.devices.find((item) => item.device === name);
  const tests = () => run.tests || [];
  const passed = () => Boolean(tests().at(-1)?.passed);
  const watchedTest = () => tests().find((test) => test.round === watched) || tests().at(-1);
  const about = () => facts.phases[phase];
  const keep = () => { plans[phase] = plan; remember(SAVED, { phase, plans }); remember(SAVED_HARDWARE, hardware); };

  function buildCard() {
    outputs = {};
    card.replaceChildren(...["Round", "Score", "Crashed", ...PHASES[phase].marks].flatMap((name) => {
      outputs[name] = make("dd", {});
      const label = make("dt", { textContent: name });
      label.dataset.tip = HELP[name];
      return [label, outputs[name]];
    }));
    const shown = Object.fromEntries(["Score", "Crashed", ...PHASES[phase].marks].map((name) => [name, channels[name]]));
    feed = createFeed(bar, `train-${phase}`, shown, ["Score", PHASES[phase].marks[0]], () => draw());
  }

  function changeHardware(changes) {
    hardware = { ...hardware, ...changes };
    if (changes.device) hardware.memory = changes.device === facts.hardware.usual.device ? facts.hardware.usual.memory : Math.floor(deviceOf(changes.device).memory) / 2;
    fitted = null;
    keep();
    buildHardware();
    machineKit.refresh();
    words();
  }

  function buildHardware() {
    machineKit.clear();
    const { devices, cores, least, usual } = facts.hardware;
    const picker = make("select", { id: "device" }, ...devices.map(({ device, name }) => make("option", { value: device, textContent: name })));
    picker.value = hardware.device;
    picker.onchange = () => changeHardware({ device: picker.value });
    const field = (label, key, limits, back, help) => {
      const { box, input } = machineKit.number({ ...limits, get: () => hardware[key], set: (value) => { hardware = { ...hardware, [key]: value }; fitted = null; keep(); machineKit.refresh(); words(); } });
      return machineKit.row(label, box, { target: input, help, back: { text: String(back), needed: () => hardware[key] !== back, run: () => changeHardware({ [key]: back }) } });
    };
    const most = deviceOf(hardware.device).memory;
    const fallback = hardware.device === usual.device ? usual.memory : Math.floor(most) / 2;
    const auto = make("button", { type: "button", id: "auto", onclick: () => ask(measuring() ? { do: "stop_fit" } : { do: "fit", phase, hardware }) });
    auto.dataset.tip = "Test this hardware and pick the fastest settings";
    machine.replaceChildren(
      machineKit.row("Device", picker, { target: picker, help: "A graphics card is usually faster" }),
      field("Memory limit", "memory", { low: least, high: most, step: 0.5, unit: "GB" }, fallback, "Most memory training may use"),
      field("Threads", "cores", { low: 1, high: cores, step: 1 }, usual.cores, "Processor threads. Half is often fastest"),
      make("div", { className: "actions" }, auto),
      make("p", { className: "message", id: "fit-note", role: "status" }),
    );
  }

  function fitWords() {
    const answer = run.fit;
    if (measuring()) return `Testing ${answer.done || 0} / ${answer.of || "…"}`;
    if (answer?.status === "failed") return answer.problem;
    if (fitted) return `About ${spell(fitted.seconds)}, ${fitted.memory.toFixed(1)} GB`;
    return "";
  }

  function change(changes) {
    fitted = null;
    plan = { ...plan, ...changes };
    keep();
    kit.refresh();
    words();
  }

  function buildFields() {
    const back = (key) => ({ text: about().usual[key].toLocaleString("en"), needed: () => plan[key] !== about().usual[key], run: () => change({ [key]: about().usual[key] }) });
    const picker = make("select", { id: "drones", onchange: () => change({ drones: Number(picker.value) }) }, ...facts.drones.map((count) => make("option", { value: count, textContent: count.toLocaleString("en") })));
    kit.watch(() => { picker.value = plan.drones; });
    fields.replaceChildren(
      kit.row("Drones", picker, { target: picker, back: back("drones"), help: "Practicing at the same time" }),
      ...facts.limits.map((limit) => {
        const { box, input } = kit.number({ ...limit, get: () => plan[limit.key], set: (value) => change({ [limit.key]: value }) });
        const help = { rounds: "Length of the run", every: "Save and test the policy", seed: "Same number, same start" }[limit.key];
        return kit.row(limit.label, box, { target: input, back: back(limit.key), help });
      }),
    );
  }

  function drawPhases() {
    const ready = (key) => run.phases?.[key] || {};
    const ours = Object.entries(PHASES).map(([key, { name, goal }]) => {
      const { open, passed: done } = ready(key);
      const row = make("button", { type: "button", className: "item", innerHTML: open ? ICONS.train : ICONS.lock, onclick: () => choose(key) }, make("span", { className: "text", textContent: name }), make("small", { textContent: run.busy === key ? "Training" : done ? "Passed" : "" }));
      row.setAttribute("aria-pressed", key === phase);
      row.setAttribute("aria-disabled", !open);
      row.dataset.tip = open ? goal(facts.phases[key].test) : "Pass Hover first";
      return make("div", { className: `branch${open ? "" : " later"}` }, row);
    });
    const later = LATER.map((name) => {
      const row = make("div", { className: "item", innerHTML: ICONS.lock }, make("span", { className: "text", textContent: name }));
      row.dataset.tip = "In development";
      return make("div", { className: "branch later" }, row);
    });
    const held = phases.contains(document.activeElement);
    phases.replaceChildren(...ours, ...later);
    if (held) phases.querySelector('[aria-pressed="true"]').focus();
  }

  function choose(next) {
    if (next === phase || !run.phases?.[next]?.open) return;
    phase = next;
    plan = plans[phase];
    run = { status: "none", phases: run.phases, busy: run.busy, ...(run.fit ? { fit: run.fit } : {}) };
    [watched, fitted, problem] = [null, null, ""];
    keep();
    buildCard();
    drawPhases();
    kit.refresh();
    words();
    draw();
    ask();
  }

  function words() {
    if (!facts) return;
    const [said, action] = WORDS[run.status];
    const now = run.status === "training" ? PHASES[phase].learning : said;
    const elsewhere = Boolean(run.busy) && run.busy !== phase;
    const rounds = run.score?.length || 0;
    const test = tests().at(-1);
    primary.querySelector("span").textContent = action;
    primary.querySelector("svg").outerHTML = ICONS[busy() ? "pause" : "play"];
    primary.disabled = measuring() || run.status === "pausing" || run.status === "starting" || asking || elsewhere;
    if (elsewhere) primary.dataset.tip = `${PHASES[run.busy].name} is training`;
    else delete primary.dataset.tip;
    over.disabled = measuring() || busy() || run.status === "none" || asking || elsewhere;
    status.textContent = status.dataset.tip = problem || (run.status === "stopped" ? run.problem : now);
    lamp.className = `lamp ${problem || run.status === "stopped" ? "crashed" : run.status === "training" ? "flying" : run.status === "finished" && passed() ? "landed" : ""}`;
    const chosen = watchedTest();
    watching.textContent = !chosen ? "" : chosen.round ? `Showing round ${chosen.round}` : `Showing ${PHASES[phase].before}`;
    newest.hidden = watched === null;
    const [last, crash] = [run.score?.at(-1), run.crashed?.filter((share) => share !== null).at(-1)];
    outputs.Round.textContent = run.plan ? `${rounds} / ${run.plan.rounds}` : "–";
    outputs.Score.textContent = last === undefined ? "–" : Math.max(0, last).toFixed(0);
    outputs.Crashed.textContent = crash === undefined ? "–" : percent(crash);
    outputs.Held.textContent = test ? percent(test.held) : "–";
    if (outputs.Reached) outputs.Reached.textContent = test ? percent(test.reached) : "–";
    if (outputs.Time) outputs.Time.textContent = test?.seconds ? `${test.seconds.toFixed(1)} s` : "–";
    [...fields.querySelectorAll(".row"), ...machine.querySelectorAll(".row")].forEach((row) => { row.inert = busy() || measuring(); });
    const auto = machine.querySelector("#auto");
    auto.textContent = measuring() ? "Cancel" : "Auto set";
    auto.disabled = Boolean(run.busy) || busy() || asking;
    machine.querySelector("#fit-note").textContent = fitWords();
    graph.setAttribute("aria-valuemax", tests().length ? tests().length - 1 : 0);
    graph.setAttribute("aria-valuenow", chosen ? tests().indexOf(chosen) : 0);
    graph.setAttribute("aria-valuetext", chosen ? `Round ${chosen.round}, score ${Math.max(0, chosen.score).toFixed(0)}, ${percent(chosen.reached ?? chosen.held)} ${chosen.reached === null ? "held their spot" : "reached every area"}` : "No tests yet");
    refreshSwitch(Boolean(run.busy));
  }

  function accept(answer) {
    if (measuring() && answer.fit?.status === "done") {
      if (answer.fit.phase === phase) { change(answer.fit.plan); fitted = answer.fit; }
      else { plans[answer.fit.phase] = { ...plans[answer.fit.phase], ...answer.fit.plan }; keep(); }
    }
    const before = JSON.stringify([run.status, tests().length, run.run, run.phases, run.busy]);
    if (answer.run !== run.run) watched = null;
    if (busy() || !answer.plan || BUSY.includes(answer.status)) plan = { ...plan, ...(BUSY.includes(answer.status) ? answer.plan : {}) };
    run = answer;
    if (JSON.stringify([run.status, tests().length, run.run, run.phases, run.busy]) !== before) drawPhases();
    kit.refresh();
    words();
    draw();
    load();
  }

  async function load() {
    if (!opened) return;
    const test = watchedTest();
    const key = test ? `${phase}/${run.run}/${test.round}` : phase;
    if (key === shown) return;
    shown = key;
    if (!test) { swap(null); return; }
    try {
      const response = await fetch(`/training/flights/${phase}/${encodeURIComponent(run.run)}/${test.round}`);
      if (!response.ok) throw new Error("Missing");
      const numbers = await response.arrayBuffer();
      if (shown === key) swap(createReplay(numbers, about().replay));
    } catch {
      if (shown === key) shown = "";
    }
  }

  function swap(next) {
    replay = next;
    restart();
    words();
  }

  function restart() {
    const time = calm() ? 0 : AGAIN;
    if (viewport.where === "train") viewport.travel("train", time);
    began = performance.now() + time;
  }

  async function ask(request) {
    const asked = phase;
    asking = Boolean(request);
    if (request) words();
    clearTimeout(timer);
    try {
      const response = await fetch(request ? "/training" : `/training/${asked}`, request ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phase: asked, ...request }) } : {});
      const answer = await response.json();
      if (asked !== phase) return;
      asking = false;
      problem = response.ok ? "" : answer.error;
      if (response.ok) accept(answer);
      else words();
      if (run.busy || busy() || measuring() || !response.ok) timer = setTimeout(ask, page.classList.contains("on") ? 1000 : 3000);
    } catch {
      if (asked !== phase) return;
      asking = false;
      problem = "The app has stopped. Start app.py again and this page will reconnect by itself.";
      words();
      timer = setTimeout(ask, 2000);
    }
  }

  function press() {
    if (primary.disabled) return;
    if (busy()) ask({ do: "pause" });
    else if (["paused", "stopped"].includes(run.status)) ask({ do: "resume", hardware });
    else ask({ do: "start", plan, hardware });
  }

  function look(round) {
    watched = round === tests().at(-1)?.round ? null : round;
    words();
    draw();
    load();
  }

  const channels = {
    Score: { unit: "", digits: 0, low: 0, high: 100, tip: HELP.Score },
    Crashed: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Crashed },
    Held: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Held },
    Reached: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Reached },
    Time: { unit: "s", digits: 1, low: 0, high: 20, tip: HELP.Time },
  };
  const floor = (value) => Math.max(0, Math.min(100, value));
  const tested = (key, scale, color) => {
    const real = tests().filter((test) => typeof test[key] === "number");
    return [{ xs: real.map((test) => test.round), ys: real.map((test) => test[key] * scale), color: tone(color), dots: true }];
  };
  const series = {
    Score: () => [{ xs: (run.score || []).map((_, index) => index + 1), ys: (run.score || []).map(floor), color: tone("blue") }],
    Crashed: () => {
      const real = (run.crashed || []).flatMap((share, index) => (share === null ? [] : [[index + 1, share * 100]]));
      return [{ xs: real.map(([round]) => round), ys: real.map(([, share]) => share), color: tone("red") }];
    },
    Held: () => tested("held", 100, "green"),
    Reached: () => tested("reached", 100, "trace-tilt"),
    Time: () => tested("seconds", 1, "trace-spin"),
  };
  const chart = createGraph(graph, (round) => { const near = nearest(round); if (near) look(near.round); });

  function draw() {
    if (!plan || !feed || !page.classList.contains("on")) return;
    const { rounds } = run.plan || plan;
    const done = run.score?.length || 0;
    const span = Math.min(WINDOW, rounds);
    const chosen = watchedTest();
    chart.show({
      lanes: feed.shown.map((name) => ({ name, ...channels[name], lines: series[name]() })),
      live: feed.live,
      from: feed.live ? Math.max(0, done - span) : 0,
      to: feed.live ? Math.max(span, done) : rounds,
      now: Infinity,
      head: chosen ? chosen.round : -1,
      least: 1,
      stamp: (round) => String(Math.round(round)),
      marks: [],
    });
  }

  function nearest(round) {
    return tests().reduce((best, test) => (best && Math.abs(best.round - round) <= Math.abs(test.round - round) ? best : test), null);
  }

  graph.onkeydown = (event) => {
    const list = tests();
    if (!list.length) return;
    const at = list.indexOf(watchedTest());
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    look(list[Math.max(0, Math.min(list.length - 1, next))].round);
  };
  primary.onclick = press;
  over.onclick = () => ask({ do: "start", plan, hardware });
  newest.onclick = () => look(tests().at(-1).round);

  return {
    async setup() {
      facts = await (await fetch("/training/about")).json();
      const saved = recall(SAVED);
      const fits = (key, value) => (key === "drones" ? facts.drones.includes(value) : facts.limits.some((limit) => limit.key === key && value >= limit.low && value <= limit.high));
      phase = Object.hasOwn(PHASES, saved.phase) ? saved.phase : "hover";
      plans = Object.fromEntries(Object.keys(PHASES).map((name) => [name, Object.fromEntries(Object.entries(facts.phases[name].usual).map(([key, usual]) => [key, fits(key, saved.plans?.[name]?.[key]) ? saved.plans[name][key] : usual]))]));
      plan = plans[phase];
      buildCard();
      const { usual, devices, cores, least } = facts.hardware;
      const before = recall(SAVED_HARDWARE);
      const known = devices.find((item) => item.device === before.device);
      hardware = known && before.memory >= least && before.memory <= known.memory && Number.isInteger(before.cores) && before.cores >= 1 && before.cores <= cores ? before : { ...usual };
      buildFields();
      buildHardware();
      drawPhases();
      kit.refresh();
      machineKit.refresh();
      words();
      await ask();
    },
    enter() { opened = true; if (facts) { restart(); load(); ask(); draw(); } },
    draw,
    flip: () => feed?.flip(),
    moving: () => Boolean(replay),
    poses(now) {
      if (!replay) return idle(accent(), 0, 0, true).parked();
      return replay.poses((now - began) / 1000, accent());
    },
    tick(now) {
      if (replay && viewport.where === "train" && now - began > replay.seconds * 1000 + PAUSE_BETWEEN) restart();
    },
  };
}
