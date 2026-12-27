import { createFields, make } from "/panels/fields.js";
import { ICONS } from "/panels/icons.js";
import { calm, recall, remember } from "/panels/layout.js";
import { createFeed, createGraph } from "/panels/graph.js";
import { tone } from "/panels/theme.js";
import { SIZE, createReplay, idle } from "/scene/crowd.js";
import { MOTOR_NAMES } from "/scene/drone.js";
import { COUNT } from "/scene/journey.js";

const SAVED = "drone-training";
const SAVED_HARDWARE = "drone-hardware";
const SAVED_VIEW = "drone-watching";
const SAVED_NEWS = "drone-news";
const TITLE = document.title;
const PAUSE_BETWEEN = 0.5;
const AGAIN = 450;
const BUSY = ["starting", "training", "pausing"];
const PHASES = {
  hover: { name: "Hover", learning: "Learning to hover", marks: ["Held"], before: "Untrained policy", failing: (test, { hold }) => `${percent(test.held)} of test flights held their spot. It needs ${percent(hold)}.`, passing: (test) => `Held its spot in ${percent(test.held)} of test flights.`, next: "targets", goal: ({ close, hold, flights }) => `Stay within ${close} m in ${percent(hold)} of ${flights.toLocaleString("en")} new flights` },
  targets: { name: "Targets", next: "failures", learning: "Learning to fly to areas", marks: ["Reached", "Held", "Time"], before: "Hover policy", failing: (test, { reach, hold }) => (test.reached < reach ? `${percent(test.reached)} of test flights reached every area. It needs ${percent(reach)}.` : `It reached the areas, but only ${percent(test.held)} still hovered well. It needs ${percent(hold)}.`), passing: (test) => `Reached every area in ${percent(test.reached)} of test flights.`, goal: ({ areas, reach, flights }) => `Reach ${areas} areas in ${percent(reach)} of ${flights.toLocaleString("en")} new flights, and still pass Hover` },
  failures: { name: "Failures", learning: "Learning to survive failures", marks: ["Recovered", "Landed", "Reached", "Held"], before: "Targets policy", failing: (test, needs) => shortfall(test, needs), passing: (test) => `Recovered from ${percent(test.recovered)} of single failures, and landed ${percent(test.landed)} of double ones.`, goal: ({ recover, land, flights }) => `Survive ${percent(recover)} of single failures and land ${percent(land)} of double ones, in ${flights.toLocaleString("en")} new flights` },
};
const NEEDS = [["recovered", "recover", "recovered from one lost motor"], ["landed", "land", "landed on two motors"], ["reached", "reach", "reached every area"], ["held", "hold", "held their spot"]];
const shortfall = (test, needs) => {
  const [key, need, words] = NEEDS.find(([key, need]) => test[key] < needs[need]) || NEEDS[0];
  return `${percent(test[key])} of test flights ${words}. It needs ${percent(needs[need])}.`;
};
const WORDS = {
  none: ["Not trained yet", "Train"],
  starting: ["Getting ready", "Pause"],
  training: ["Learning", "Pause"],
  pausing: ["Finishing this round", "Pause"],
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
  Recovered: "One lost motor: flying again, within 5 m of its area",
  Landed: "Two lost motors: a soft landing within 20 s",
  "Time left": "At the speed of this run so far",
};
const GROUPS = {
  training: { name: "Training", icon: "training", tone: "var(--tone-drone)" },
  look: { name: "Look", icon: "look", tone: "var(--tone-look)" },
};
const SIZES = { low: 1, high: 8, step: 0.5, unit: "×" };
const WINDOW = 40;
const WINDOW_SHARE = 0.1;
const READ_EVERY = 80;
const RETRIES = 5;
const IDLE = 3000;
const RETRY_AFTER = 2000;
const SHARES = { Held: "held", Reached: "reached", Recovered: "recovered", Landed: "landed" };
const GOALS = { Held: "hold", Reached: "reach", Recovered: "recover", Landed: "land" };

const spell = (seconds) => (seconds < 90 ? `${Math.max(5, Math.round(seconds / 5) * 5)} seconds` : `${Math.round(seconds / 60)} minutes`);
const percent = (share) => `${Math.floor(share * 100 + 1e-6)}%`;

export function createTrain({ page, primary, over, phases, groups, details, title, sheets, card, status, watching, newest, graph, feed: bar, lamp, play, pace, solo, follow, chase, overview, finish, readout }, { viewport, accent, accents, style, setStyle, showPath, refreshSwitch, namePhase, openSide, sideOpen }) {
  let facts = null;
  let run = { status: "none" };
  let phase = "hover";
  let plans = {};
  let plan = null;
  let hardware = null;
  let fitted = null;
  let watched = null;
  let points = [];
  let current = null;
  let replay = null;
  let shown = "";
  let opened = false;
  let clock = 0;
  let rest = 0;
  let playing = false;
  let halted = false;
  let cued = false;
  let before = 0;
  let mark = null;
  let news = recall(SAVED_NEWS);
  let told = "";
  let other = null;
  let interrupted = "";
  let leaving = false;
  let question = null;
  let questions = 0;
  let asks = 0;
  let gone = true;
  let excused = false;
  let path = null;
  let readAt = 0;
  const kept = recall(SAVED_VIEW);
  const view = { size: kept.size >= SIZES.low && kept.size <= SIZES.high ? kept.size : SIZE, group: Object.hasOwn(GROUPS, kept.group) ? kept.group : "training", picked: null, solo: false, follow: false, chase: false };
  const [fields, machine, looks] = [make("div"), make("div"), make("div")];
  let timer = null;
  let asking = false;
  let fetching = false;
  let loaded = "";
  let misses = 0;
  let cut = 0;
  let problem = "";
  let outputs = {};
  let feed = null;
  const kit = createFields(() => keep());
  const machineKit = createFields(() => keep());
  const lookKit = createFields(() => keepView());

  const busy = () => BUSY.includes(run.status);
  const measuring = () => run.fit?.status === "measuring";
  const deviceOf = (name) => facts.hardware.devices.find((item) => item.device === name);
  const tests = () => run.tests || [];
  const verdict = (now) => now?.tests?.findLast((test) => test.passed) || now?.tests?.at(-1);
  const passed = () => Boolean(verdict(run)?.passed);
  const recorded = () => points.filter((point) => point.recorded);
  const find = (round) => recorded().find((point) => point.round === round);
  const watchedPoint = () => find(watched ?? current) || recorded().at(-1);
  const about = () => facts.phases[phase];
  const count = () => replay?.shown ?? COUNT;
  const keepView = () => remember(SAVED_VIEW, { size: view.size, group: view.group });
  const keep = () => { plans[phase] = plan; remember(SAVED, { phase, plans }); remember(SAVED_HARDWARE, hardware); };

  function buildCard() {
    outputs = {};
    card.replaceChildren(...["Round", "Time left", "Score", "Crashed", ...PHASES[phase].marks].flatMap((name) => {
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
      kit.row("Worlds", kit.choice("Worlds", [["Random", "random"], ["Fixed", "fixed"]], () => plan.worlds, (worlds) => change({ worlds })), { help: "Fixed: always the same start and wind. Areas still change" }),
    );
  }

  function buildSheets() {
    const fold = (name, content) => make("details", { open: true }, make("summary", { innerHTML: ICONS.down }, name), content);
    const sheet = { training: make("div", {}, fold("Run", fields), fold("Hardware", machine)), look: make("div", {}, looks) };
    sheets.replaceChildren(...Object.values(sheet));
    groups.replaceChildren(...Object.entries(GROUPS).map(([group, { name, icon, tone }]) => {
      const button = make("button", { className: "icon", type: "button", innerHTML: ICONS[icon], onclick: () => {
        const shut = view.group === group && sideOpen();
        view.group = group;
        keepView();
        openSide(!shut);
        marks();
      } });
      button.dataset.group = group;
      button.dataset.tip = name;
      button.setAttribute("aria-label", name);
      button.style.setProperty("--tone", tone);
      return button;
    }));
    marks();
  }

  function marks() {
    if (!facts) return;
    const { name, icon, tone } = GROUPS[view.group];
    details.style.setProperty("--tone", tone);
    title.replaceChildren(make("span", { className: "glyph", innerHTML: ICONS[icon] }), name);
    [...groups.children].forEach((button) => button.setAttribute("aria-pressed", sideOpen() && button.dataset.group === view.group));
    [...sheets.children].forEach((node, index) => { node.hidden = Object.keys(GROUPS)[index] !== view.group; });
  }

  function buildLooks() {
    lookKit.clear();
    const drawn = lookKit.number({ ...SIZES, get: () => view.size, set: (size) => setView({ size }) });
    const which = lookKit.number({ low: 1, high: count(), step: 1, get: () => (view.picked === null ? "" : view.picked + 1), set: (number) => setView({ picked: number - 1 }) });
    const fold = (name, ...rows) => make("details", { open: true }, make("summary", { innerHTML: ICONS.down }, name), ...rows);
    looks.replaceChildren(
      fold("Drones",
        lookKit.row("Accent color", lookKit.swatches(accents, () => style().accent, (name) => setStyle({ accent: name }))),
        lookKit.row("Drawn size", drawn.box, { target: drawn.input, help: "Picture only", back: { text: String(SIZE), needed: () => view.size !== SIZE, run: () => setView({ size: SIZE }) } })),
      fold("Watch",
        lookKit.row("Show", lookKit.choice("Drones to show", [["All", false], ["One", true]], () => view.solo, (on) => setView({ solo: on })), { help: "Show every drone, or only one" }),
        lookKit.row("Camera", lookKit.choice("Camera", [["Free", "free"], ["Follow", "follow"], ["Chase", "chase"]], () => (view.chase ? "chase" : view.follow ? "follow" : "free"), (way) => setView({ follow: way !== "free", chase: way === "chase" })), { help: "Chase: from behind, looking where the drone faces" }),
        lookKit.row("Drone", which.box, { target: which.input, help: "Or click one in the scene" })),
    );
    lookKit.refresh();
  }

  function setView(changes) {
    const followed = view.follow;
    const old = view.picked;
    Object.assign(view, changes);
    if (view.picked === null) {
      if (changes.solo || changes.follow || changes.chase) view.picked = 0;
      else view.solo = view.follow = false;
    }
    if (changes.chase) view.follow = true;
    if (!view.follow) view.chase = false;
    if (view.picked !== old) path = null;
    if (changes.chase) viewport.chase();
    else if (view.follow && !followed) viewport.approach();
    if ("size" in changes) keepView();
    viewButtons();
  }

  function viewButtons() {
    solo.setAttribute("aria-pressed", view.solo);
    follow.setAttribute("aria-pressed", view.follow);
    chase.setAttribute("aria-pressed", view.chase);
    readings();
    lookKit.refresh();
    viewport.refresh();
  }

  const meters = [1, 0, 2, 3].map((motor) => {
    const value = make("output", {});
    const meter = make("div", { className: "gauge" }, make("span", { textContent: MOTOR_NAMES[motor] }), value, make("i", {}));
    meter.style.setProperty("--tone", `var(--motor-${motor})`);
    return { motor, value, meter };
  });
  const readouts = ["Height", "Speed", "Tilt", "Spin"].map((name) => ({ name, value: make("dd", {}) }));
  const heading = make("h2", {});
  readout.append(heading, make("dl", {}, ...readouts.flatMap(({ name, value }) => [make("dt", { textContent: name }), value])), make("div", { className: "gauges" }, ...meters.map(({ meter }) => meter)));

  function readings(now = 0) {
    readAt = now;
    readout.hidden = view.picked === null || !replay;
    if (readout.hidden) return;
    const { height, speed, tilt, spin, power, broken } = replay.facts(view.picked, clock);
    heading.textContent = `Drone ${view.picked + 1}`;
    [`${height.toFixed(1)} m`, `${speed.toFixed(1)} m/s`, `${tilt.toFixed(0)}°`, `${Math.abs(spin).toFixed(1)} turns/s`].forEach((text, at) => { readouts[at].value.textContent = text; });
    meters.forEach(({ motor, value, meter }) => {
      value.textContent = broken[motor] ? "Broken" : `${Math.round(power[motor] * 100)}%`;
      meter.classList.toggle("broken", broken[motor]);
      meter.style.setProperty("--share", broken[motor] ? 0 : power[motor]);
    });
  }

  const release = () => setView({ picked: null });
  const showAll = () => { release(); viewport.wholeCrowd(); };
  const step = (way) => setView({ picked: view.picked === null ? 0 : (view.picked + way + count()) % count() });

  function timeLeft() {
    const rounds = run.score?.length || 0;
    if (run.status !== "training") {
      if (run.run) mark = null;
      return "";
    }
    if (mark?.run !== run.run) mark = { run: run.run, rounds, at: performance.now() };
    const done = rounds - mark.rounds;
    if (done < 5) return "–";
    const seconds = ((performance.now() - mark.at) / 1000 / done) * (run.plan.rounds - rounds);
    return seconds < 60 ? "Under 1 min" : `${Math.ceil(seconds / 60)} min`;
  }

  const ended = (now) => ["finished", "stopped"].includes(now?.status) || (now?.status === "paused" && now.phase === interrupted);
  const storyOf = (now) => (ended(now) ? `${now.run} ${now.status} ${now.score?.length || 0}` : "");
  const untold = () => [run, other].find((now) => storyOf(now) && news[now.phase] !== storyOf(now));

  function hear(key, story) {
    news = { ...news, [key]: story };
    remember(SAVED_NEWS, news);
  }

  function dismiss() {
    if (question) { question = null; words(); return; }
    const now = untold();
    if (now) hear(now.phase, storyOf(now));
    words();
  }

  async function checkOn(key) {
    const answer = await fetch(`/training/${key}`).then((response) => response.json()).catch(() => null);
    if (!answer || key === phase) return;
    other = answer;
    words();
  }

  function closer() {
    const close = make("button", { type: "button", className: "icon small", innerHTML: ICONS.close, onclick: dismiss });
    close.setAttribute("aria-label", "Close");
    return close;
  }

  function tellFinish() {
    const now = untold();
    const story = question ? `question ${question.id}` : now ? `${phase} ${now.phase} ${storyOf(now)} ${now.tests?.length}` : "";
    if (story === told) {
      if (question) finish.querySelector("p").textContent = question.text();
      return;
    }
    told = story;
    if (finish.contains(document.activeElement)) primary.focus({ preventScroll: true });
    finish.hidden = !story;
    if (!story) { finish.replaceChildren(); return; }
    const button = (textContent, onclick, main) => make("button", { type: "button", textContent, className: main ? "main" : "", onclick });
    const message = (kind, icon, title, text, ...actions) => {
      finish.className = kind;
      finish.replaceChildren(make("div", { className: "title", innerHTML: ICONS[icon] }, make("h2", { textContent: title }), closer()), make("p", { textContent: text }), make("div", { className: "actions" }, ...actions));
    };
    if (question) {
      message("short", "warn", question.title, question.text(), ...question.answers.map(([label, answer], at) => button(label, () => { dismiss(); answer?.(); }, !at)));
      return;
    }
    const { name, passing, failing, next } = PHASES[now.phase];
    const [test, stopped, here] = [verdict(now), now.status === "stopped", now === run];
    const good = Boolean(test?.passed);
    const visit = here ? [] : [button(`Open ${name}`, () => choose(now.phase), true)];
    const watch = here && test && !stopped ? [button("Watch flight", () => { dismiss(); look(test.round, true); }, good && !next)] : [];
    const onward = here && good && !stopped && next ? [button(`Go to ${PHASES[next].name}`, () => { dismiss(); choose(next); }, true)] : [];
    if (now.status === "paused") {
      message("short", "warn", `${name} paused`, `Saved at ${reached(now)} when you left Train.`, ...(here ? [button("Continue", () => { dismiss(); press(); }, true)] : visit));
      return;
    }
    const again = here && (stopped || !good) ? [button(stopped ? "Continue" : "Train again", () => { dismiss(); press(); }, true)] : [];
    message(
      stopped ? "bad" : good ? "good" : "short", good && !stopped ? "done" : "warn",
      stopped ? `${name} stopped` : good ? `${name} passed` : `${name} not passed`,
      stopped ? now.problem : !test ? "" : good ? passing(test) : `${failing(test, facts.phases[now.phase].test)} More rounds may help.`,
      ...visit, ...onward, ...again, ...watch,
    );
  }

  function flightWords() {
    play.innerHTML = ICONS[playing ? "pause" : "play"];
    play.disabled = !replay;
    viewport.refresh();
  }

  function replayNow() {
    halted = false;
    if (replay) restart();
  }

  function togglePlay() {
    if (!replay) return;
    if (!playing && clock >= replay.seconds) { replayNow(); return; }
    playing = !playing;
    halted = !playing;
    flightWords();
  }

  function changePace(way) {
    pace.selectedIndex = Math.max(0, Math.min(pace.options.length - 1, pace.selectedIndex + way));
  }

  function drawPhases() {
    const ready = (key) => run.phases?.[key] || {};
    const ours = Object.entries(PHASES).map(([key, { name, goal }]) => {
      const { open = key === "hover", passed: done } = ready(key);
      const row = make("button", { type: "button", className: "item", innerHTML: open ? ICONS.train : ICONS.lock, onclick: () => choose(key) }, make("span", { className: "text", textContent: name }), make("small", { textContent: run.busy === key ? "Training" : done ? "Passed" : "" }));
      row.setAttribute("aria-pressed", key === phase);
      row.setAttribute("aria-disabled", !open);
      row.dataset.tip = open ? goal(facts.phases[key].test) : `Pass ${PHASES[facts.phases[key].after]?.name} first`;
      return make("div", { className: `branch${open ? "" : " later"}` }, row);
    });
    const held = phases.contains(document.activeElement);
    phases.replaceChildren(...ours);
    if (held) phases.querySelector('[aria-pressed="true"]').focus();
  }

  function choose(next) {
    if (next === phase || !run.phases?.[next]?.open) return;
    phase = next;
    plan = plans[phase];
    run = { status: "none", phases: run.phases, busy: run.busy, ...(run.fit ? { fit: run.fit } : {}) };
    gather();
    [watched, fitted, problem, other, halted] = [null, null, "", null, false];
    question = null;
    asking = false;
    keep();
    buildCard();
    drawPhases();
    namePhase(PHASES[phase].name);
    kit.refresh();
    words();
    draw();
    ask();
  }

  function words() {
    if (!facts) return;
    const [said, action] = WORDS[run.status];
    const elsewhere = Boolean(run.busy) && run.busy !== phase;
    const rounds = run.score?.length || 0;
    const latest = (key) => points.findLast((point) => typeof point[key] === "number")?.[key];
    const share = (key) => (latest(key) === undefined ? "–" : percent(latest(key)));
    const left = timeLeft();
    const small = card.offsetParent === null;
    const now = run.status !== "training" ? said : small ? [`${rounds} / ${run.plan.rounds}`, left].filter((part) => part && part !== "–").join(", ") : PHASES[phase].learning;
    primary.querySelector("span").textContent = action;
    primary.querySelector("svg").outerHTML = ICONS[busy() ? "pause" : "play"];
    primary.disabled = measuring() || run.status === "pausing" || run.status === "starting" || asking || elsewhere;
    if (elsewhere) primary.dataset.tip = `${PHASES[run.busy].name} is training`;
    else delete primary.dataset.tip;
    over.disabled = measuring() || busy() || run.status === "none" || asking || elsewhere;
    status.textContent = status.dataset.tip = problem || (run.status === "stopped" ? run.problem : now);
    lamp.className = `lamp ${problem || run.status === "stopped" ? "crashed" : run.status === "training" ? "flying" : run.status === "finished" && passed() ? "landed" : ""}`;
    const chosen = watchedPoint();
    watching.textContent = !chosen ? "" : `${chosen.round ? `Round ${chosen.round}` : PHASES[phase].before}${misses && !loaded ? ", couldn't load" : ""}`;
    newest.hidden = watched === null;
    const [last, crash] = [run.score?.at(-1), run.crashed?.filter((share) => share !== null).at(-1)];
    outputs.Round.textContent = run.plan ? `${rounds} / ${run.plan.rounds}` : "–";
    outputs["Time left"].textContent = left;
    outputs["Time left"].hidden = outputs["Time left"].previousSibling.hidden = !left;
    outputs.Score.textContent = last === undefined ? "–" : Math.max(0, last).toFixed(0);
    outputs.Crashed.textContent = crash === undefined ? "–" : percent(crash);
    Object.entries(SHARES).filter(([name]) => outputs[name]).forEach(([name, key]) => { outputs[name].textContent = share(key); });
    if (outputs.Time) outputs.Time.textContent = latest("seconds") === undefined ? "–" : `${latest("seconds").toFixed(1)} s`;
    [...fields.querySelectorAll(".row"), ...machine.querySelectorAll(".row")].forEach((row) => { row.inert = busy() || measuring(); });
    const auto = machine.querySelector("#auto");
    auto.textContent = measuring() ? "Cancel" : "Auto set";
    auto.disabled = Boolean(run.busy) || busy() || asking;
    machine.querySelector("#fit-note").textContent = fitWords();
    graph.setAttribute("aria-valuemax", Math.max(0, recorded().length - 1));
    graph.setAttribute("aria-valuenow", chosen ? recorded().indexOf(chosen) : 0);
    graph.setAttribute("aria-valuetext", chosen ? `Round ${chosen.round}, score ${Math.max(0, chosen.score).toFixed(0)}, ${percent(chosen.recovered ?? chosen.reached ?? chosen.held)} ${typeof chosen.recovered === "number" ? "recovered" : typeof chosen.reached === "number" ? "reached every area" : "held their spot"}` : "No tests yet");
    tellFinish();
    const late = untold();
    refreshSwitch(run.busy ? "busy" : late ? (late.status === "stopped" ? "failed" : late.status === "paused" ? "short" : verdict(late)?.passed ? "done" : "short") : "");
    document.title = run.status === "training" && run.plan ? `${Math.floor((rounds / run.plan.rounds) * 100)}% ${PHASES[phase].name}` : late ? `${{ stopped: "Stopped", paused: "Paused" }[late.status] || "Finished"}: ${PHASES[late.phase].name}` : TITLE;
  }

  function accept(answer) {
    if (measuring() && answer.fit?.status === "done") {
      if (answer.fit.phase === phase) { change(answer.fit.plan); fitted = answer.fit; }
      else { plans[answer.fit.phase] = { ...plans[answer.fit.phase], ...answer.fit.plan }; keep(); }
    }
    const before = JSON.stringify([run.status, tests().length, run.run, run.phases, run.busy]);
    if (answer.run !== run.run) [watched, halted] = [null, false];
    if (BUSY.includes(answer.status) && news[phase]) hear(phase, "");
    if (run.busy && run.busy !== phase && !answer.busy) checkOn(run.busy);
    if (answer.busy) other = null;
    if (answer.busy === interrupted && answer.status === "training") interrupted = "";
    if (run.run !== answer.run || (BUSY.includes(answer.status) && !busy())) question = null;
    if (busy() || !answer.plan || BUSY.includes(answer.status)) plan = { ...plan, ...(BUSY.includes(answer.status) ? answer.plan : {}) };
    run = answer;
    gather();
    if (JSON.stringify([run.status, tests().length, run.run, run.phases, run.busy]) !== before) drawPhases();
    kit.refresh();
    words();
    draw();
    load();
    if (leaving && answer.busy && answer.status !== "pausing") pauseOnLeaving();
  }

  function gather() {
    const known = tests().map((test) => ({ ...test, test: true, recorded: true }));
    const rounds = new Set(known.map(({ round }) => round));
    points = [...known, ...(run.quick || []).filter(({ round }) => !rounds.has(round))].sort((a, b) => a.round - b.round);
  }

  const keyOf = (point) => (point ? `${phase}/${run.run}/${point.round}` : phase);

  function missed(key) {
    const cue = cued;
    swap(null, "");
    [shown, cued] = ["", cue];
    misses += 1;
    words();
    if (misses <= RETRIES) setTimeout(() => { if (!shown && keyOf(watchedPoint()) === key) load(); }, RETRY_AFTER);
  }

  async function load() {
    if (!opened) return;
    const watching = watched === null && busy() && replay && clock < replay.seconds && loaded.startsWith(`${phase}/${run.run}/`);
    if (!watching || !find(current)) current = recorded().at(-1)?.round ?? null;
    const point = watchedPoint();
    const key = keyOf(point);
    if (key === shown) return;
    shown = key;
    if (!point) { swap(null, key); return; }
    if (fetching) return;
    fetching = true;
    try {
      const response = await fetch(`/training/flights/${phase}/${encodeURIComponent(run.run)}/${point.round}`);
      if (!response.ok) throw new Error("Missing");
      const numbers = await response.arrayBuffer();
      if (shown === key) { swap(createReplay(numbers, about().replay), key); misses = 0; }
    } catch {
      if (shown === key) missed(key);
    }
    fetching = false;
    if (shown && shown !== key) { shown = ""; load(); }
  }

  function swap(next, key) {
    const many = count();
    [replay, loaded] = [next, key];
    cut += 1;
    path = null;
    if (view.picked !== null && view.picked >= count()) Object.assign(view, { picked: null, solo: false, follow: false, chase: false });
    if (many !== count()) buildLooks();
    if (replay && !halted && (busy() || cued)) restart();
    else {
      playing = false;
      clock = replay && !halted ? replay.seconds : 0;
      blend();
    }
    cued = false;
    viewButtons();
    flightWords();
    words();
  }

  function blend() {
    if (viewport.where === "train" && !viewport.travelling) viewport.travel("train", calm() ? 0 : AGAIN);
  }

  function next() {
    if (watched !== null || current === recorded().at(-1)?.round) restart();
    else if (!fetching) load();
  }

  function restart() {
    [clock, rest, playing] = [0, 0, true];
    cut += 1;
    blend();
    flightWords();
  }

  async function ask(request) {
    if (!request && asking) return;
    const asked = phase;
    asks += 1;
    const turn = asks;
    const late = () => asked !== phase || turn !== asks;
    asking = Boolean(request);
    if (request) words();
    clearTimeout(timer);
    try {
      const response = await fetch(request ? "/training" : `/training/${asked}`, request ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ phase: asked, ...request }) } : {});
      const answer = await response.json();
      if (late()) return;
      asking = false;
      problem = response.ok ? "" : answer.error;
      if (response.ok) accept(answer);
      else words();
      const active = run.busy || busy() || measuring() || !response.ok;
      if (active || (!gone && !document.hidden)) timer = setTimeout(ask, active && page.classList.contains("on") ? 1000 : IDLE);
    } catch {
      if (late()) return;
      asking = false;
      if (gone && request?.do === "pause") leaving = true;
      problem = "The app has stopped. Start app.py again and this page will reconnect by itself.";
      words();
      timer = setTimeout(ask, 2000);
    }
  }

  const begin = () => ask({ do: "start", plan, hardware });

  const reached = (now) => `round ${now.score.length} of ${now.plan.rounds.toLocaleString("en")}`;
  const clips = (count) => `${count} recording${count === 1 ? "" : "s"}`;

  function startOver() {
    if (!facts) return;
    const unfinished = ["paused", "stopped"].includes(run.status) && Boolean(run.score?.length);
    const count = recorded().filter(({ test }) => !test).length;
    if (!unfinished && !count) { begin(); return; }
    question = {
      id: questions += 1,
      title: "Start a new run?",
      text: () => [unfinished && `This one is at ${reached(run)}. It stays saved, but Train shows only the newest run.`, count && `Its ${clips(count)} will be deleted.`].filter(Boolean).join(" "),
      answers: [unfinished ? ["Continue this run", press] : ["Keep recordings"], ["Start new run", begin]],
    };
    words();
  }

  function mayLeave(go) {
    if (excused || !run.recordings) { excused = false; return true; }
    question = {
      id: questions += 1,
      title: "Leave Train?",
      text: () => `${run.busy ? "Training will finish this round and pause. " : ""}Your ${clips(run.recordings)} will be deleted. What it learned and the test flights stay saved.`,
      answers: [["Stay"], ["Leave", () => { excused = true; go(); }]],
    };
    words();
    return false;
  }

  async function discard() {
    [watched, current] = [null, null];
    run = { ...run, recordings: 0, quick: run.quick?.map((point) => ({ ...point, recorded: false })) };
    gather();
    await fetch("/training", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "discard", phase }) }).catch(() => null);
    if (!run.busy) ask();
  }

  function pauseOnLeaving() {
    leaving = false;
    interrupted = run.busy || phase;
    ask({ do: "pause" });
  }

  function press() {
    if (!facts || primary.disabled) return;
    if (busy()) ask({ do: "pause" });
    else if (["paused", "stopped"].includes(run.status)) ask({ do: "resume", hardware });
    else startOver();
  }

  function look(round, again = false) {
    misses = 0;
    if (round === watchedPoint()?.round && loaded === keyOf(watchedPoint())) { if (again || !playing) replayNow(); return; }
    watched = round === recorded().at(-1)?.round ? null : round;
    if (watched === null) current = round;
    [cued, halted] = [true, false];
    words();
    draw();
    load();
  }

  const channels = {
    Score: { unit: "", digits: 0, low: 0, high: 100, tip: HELP.Score },
    Crashed: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Crashed },
    Held: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Held },
    Reached: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Reached },
    Recovered: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Recovered },
    Landed: { unit: "%", digits: 0, low: 0, high: 100, tip: HELP.Landed },
    Time: { unit: "s", digits: 1, low: 0, high: 20, tip: HELP.Time },
  };
  const floor = (value) => Math.max(0, Math.min(100, value));
  const tested = (key, scale, color) => {
    const real = points.filter((point) => typeof point[key] === "number");
    return [{ xs: real.map((test) => test.round), ys: real.map((test) => (scale === 100 ? Math.floor(test[key] * 100 + 1e-6) : test[key])), color: tone(color), dots: real.map((point) => Boolean(point.test)) }];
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
    Recovered: () => tested("recovered", 100, "trace-speed"),
    Landed: () => tested("landed", 100, "trace-wind"),
  };
  const chart = createGraph(graph, (round) => { const near = nearest(round); if (near) look(near.round); });

  function draw() {
    if (!plan || !feed || !page.classList.contains("on")) return;
    const { rounds } = run.plan || plan;
    const done = run.score?.length || 0;
    const span = Math.min(Math.max(WINDOW, Math.round(rounds * WINDOW_SHARE)), rounds);
    const chosen = watchedPoint();
    chart.show({
      lanes: feed.shown.map((name) => ({ name, ...channels[name], goal: 100 * (about().test[GOALS[name]] || 0), lines: series[name]() })),
      live: feed.live,
      from: feed.live ? Math.max(0, done - span) : 0,
      to: feed.live ? Math.max(span, done) : rounds,
      now: done,
      head: chosen ? chosen.round : -1,
      least: 1,
      stamp: (round) => String(Math.round(round)),
      marks: [],
    });
  }

  function nearest(round) {
    return recorded().reduce((best, test) => (best && Math.abs(best.round - round) <= Math.abs(test.round - round) ? best : test), null);
  }

  graph.onkeydown = (event) => {
    const list = recorded();
    if (!list.length) return;
    const at = list.indexOf(watchedPoint());
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    look(list[Math.max(0, Math.min(list.length - 1, next))].round);
  };
  document.addEventListener("visibilitychange", () => { if (facts && !gone && !document.hidden) ask(); });
  primary.onclick = press;
  over.onclick = startOver;
  newest.onclick = () => look(recorded().at(-1).round);
  play.onclick = togglePlay;
  solo.onclick = () => setView({ solo: !view.solo });
  follow.onclick = () => setView({ follow: !view.follow });
  chase.onclick = () => setView({ chase: !view.chase });
  overview.onclick = showAll;

  async function learnFacts() {
    for (;;) {
      try {
        const response = await fetch("/training/about");
        if (response.ok) return await response.json();
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER));
    }
  }

  return {
    async setup() {
      facts = await learnFacts();
      const saved = recall(SAVED);
      const fits = (key, value) => (key === "drones" ? facts.drones.includes(value) : key === "worlds" ? facts.worlds.includes(value) : facts.limits.some((limit) => limit.key === key && value >= limit.low && value <= limit.high));
      phase = Object.hasOwn(PHASES, saved.phase) ? saved.phase : "hover";
      plans = Object.fromEntries(Object.keys(PHASES).map((name) => [name, Object.fromEntries(Object.entries(facts.phases[name].usual).map(([key, usual]) => [key, fits(key, saved.plans?.[name]?.[key]) ? saved.plans[name][key] : usual]))]));
      plan = plans[phase];
      buildCard();
      buildSheets();
      buildLooks();
      namePhase(PHASES[phase].name);
      const { usual, devices, cores, least } = facts.hardware;
      const before = recall(SAVED_HARDWARE);
      const known = devices.find((item) => item.device === before.device);
      hardware = known && before.memory >= least && before.memory <= known.memory && Number.isInteger(before.cores) && before.cores >= 1 && before.cores <= cores ? before : { ...usual };
      buildFields();
      buildHardware();
      drawPhases();
      kit.refresh();
      machineKit.refresh();
      flightWords();
      words();
      await ask();
    },
    mayLeave,
    get lanes() { return feed?.shown.length || 1; },
    leave() {
      gone = true;
      leaving = asking;
      if (!asking && (run.busy || busy())) pauseOnLeaving();
      discard();
    },
    enter() { opened = true; [leaving, gone] = [false, false]; if (facts) { load(); ask(); draw(); marks(); } },
    marks,
    refreshLook: () => { lookKit.refresh(); viewport.refresh(); },
    keys: {
      " ": togglePlay,
      r: replayNow,
      i: () => solo.click(),
      c: () => follow.click(),
      v: () => chase.click(),
      ",": () => step(-1),
      ".": () => step(1),
      "[": () => changePace(-1),
      "]": () => changePace(1),
      t: () => feed?.flip(),
      f: () => { if (view.picked !== null) viewport.approachTo(); },
      Home: showAll,
      Escape: () => (question || untold() ? dismiss() : release()),
    },
    watch: { get: () => view, set: setView, showAll },
    crowd: {
      picked: () => view.picked,
      followed: () => (view.follow ? view.picked : null),
      cut: () => cut,
      heading: () => (view.chase && replay ? replay.heading(view.picked, clock) : null),
      pick: (index) => { if (index !== null || !(view.solo || view.follow)) setView({ picked: index }); },
      isolate: (index) => setView({ picked: index, solo: true, follow: true }),
      trail() {
        if (!replay || view.picked === null || !showPath()) return null;
        path ??= replay.trail(view.picked);
        return { points: path, now: clock, accent: accent() };
      },
    },
    draw,
    moving: () => Boolean(replay) && playing,
    poses() {
      const poses = replay ? replay.poses(clock, accent(), view.size) : idle(accent(), 0, 0, true).parked(view.size);
      return view.solo ? poses.map((pose, index) => (index === view.picked ? pose : { ...pose, size: 0, goal: null })) : poses;
    },
    tick(now) {
      if (playing && now - readAt > READ_EVERY) readings(now);
      const passed = Math.min((now - before) / 1000, 0.1);
      before = now;
      if (!replay || !playing || viewport.where !== "train" || viewport.travelling) return;
      if (clock < replay.seconds) clock = Math.min(replay.seconds, clock + passed * Number(pace.value));
      else if (busy()) { rest += passed; if (rest > PAUSE_BETWEEN) next(); }
      else { playing = false; flightWords(); }
    },
  };
}
