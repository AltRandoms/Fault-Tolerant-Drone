import { createFields, make } from "/panels/fields.js";
import { ICONS } from "/panels/icons.js";
import { calm, recall, remember } from "/panels/layout.js";
import { faded, tone, type } from "/panels/theme.js";
import { createReplay, idle } from "/scene/crowd.js";

const SAVED = "drone-training";
const SAVED_HARDWARE = "drone-hardware";
const PAUSE_BETWEEN = 500;
const AGAIN = 450;
const PADDING = { left: 40, right: 16, top: 18, bottom: 22 };
const BUSY = ["starting", "training", "pausing"];
const PHASES = [
  { name: "Hover", text: "Every flight starts off its spot, tilted, turning and moving, on a calm day. The policy has to steady itself, go to its spot and stay there." },
  { name: "Targets", text: "It will fly to places over flat ground, and keep practicing hovering so it doesn't forget." },
  { name: "Failures", text: "Motors will quit at random moments. The policy is never told that it happened, or which motor it was." },
];
const WORDS = {
  none: ["Not trained yet", "Train"],
  starting: ["Getting ready", "Pause"],
  training: ["Learning to hover", "Pause"],
  pausing: ["Saving", "Pause"],
  paused: ["Paused", "Continue"],
  stopped: ["Training stopped", "Continue"],
  finished: ["Finished", "Train again"],
};
const HELP = {
  Round: "In each round the drones fly a little, then the policy learns from it",
  Score: "100 means on its spot the whole time with no wasted effort",
  Crashed: "Practice flights that hit the ground or left the arena, out of those that ended this round",
  Practiced: "Flying time of all the drones added up",
  "Held its spot": "Share of the latest test flights that stayed on their spot",
};

const spell = (seconds) => (seconds < 90 ? `${Math.max(5, Math.round(seconds / 5) * 5)} seconds` : `${Math.round(seconds / 60)} minutes`);
const percent = (share) => `${Math.floor(share * 100 + 1e-6)}%`;

export function createTrain({ page, primary, over, phases, about, machine, fields, card, status, note, watching, newest, graph, lamp }, { viewport, accent, refreshSwitch }) {
  const pen = graph.getContext("2d");
  let facts = null;
  let run = { status: "none" };
  let plan = null;
  let hardware = null;
  let fitted = null;
  let phase = 0;
  let watched = null;
  let replay = null;
  let shown = "";
  let opened = false;
  let began = 0;
  let pointed = null;
  let timer = null;
  let asking = false;
  let problem = "";
  const outputs = {};
  const kit = createFields(() => keep());
  const machineKit = createFields(() => keep());

  const busy = () => BUSY.includes(run.status);
  const measuring = () => run.fit?.status === "measuring";
  const deviceOf = (name) => facts.hardware.devices.find((item) => item.device === name);
  const tests = () => run.tests || [];
  const passed = () => Boolean(tests().at(-1)?.passed);
  const watchedTest = () => tests().find((test) => test.round === watched) || tests().at(-1);
  const keep = () => { remember(SAVED, plan); remember(SAVED_HARDWARE, hardware); };

  card.append(...Object.keys(HELP).flatMap((name) => {
    outputs[name] = make("dd", {});
    const label = make("dt", { textContent: name });
    label.dataset.tip = HELP[name];
    return [label, outputs[name]];
  }));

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
    const auto = make("button", { type: "button", id: "auto", onclick: () => ask(measuring() ? { do: "stop_fit" } : { do: "fit", hardware }) });
    machine.replaceChildren(
      machineKit.row("Runs on", picker, { target: picker, help: "A graphics card is faster with many drones" }),
      field("Memory limit", "memory", { low: least, high: most, step: 0.5, unit: "GB" }, fallback, hardware.device === "processor" ? "Auto set stays under this" : "Training can't use more than this"),
      field("Processor threads", "cores", { low: 1, high: cores, step: 1 }, usual.cores, "Matters most when training on the processor. All of them is often slower than half"),
      make("div", { className: "actions" }, auto),
      make("p", { className: "message", id: "fit-note", role: "status" }),
    );
  }

  function fitWords() {
    const answer = run.fit;
    if (measuring()) return answer.done ? `Testing the speed, ${answer.done} of ${answer.of} done.` : "Getting ready to test the speed.";
    if (answer?.status === "failed") return answer.problem;
    if (fitted) return `Set for the ${deviceOf(fitted.device).name}. A full run takes about ${spell(fitted.seconds)} and ${fitted.memory.toFixed(1)} GB.`;
    const card = facts.hardware.devices.find((item) => item.device !== "processor");
    if (card && hardware.device === "processor") return `This computer also has the ${card.name}, which is usually faster. Auto set only tests the one chosen above.`;
    return "Tests this hardware, then sets the drones, rounds and tests that should finish soonest.";
  }

  function change(changes) {
    fitted = null;
    plan = { ...plan, ...changes };
    keep();
    kit.refresh();
    words();
  }

  function buildFields() {
    const back = (key) => ({ text: String(facts.usual[key].toLocaleString("en")), needed: () => plan[key] !== facts.usual[key], run: () => change({ [key]: facts.usual[key] }) });
    const picker = make("select", { id: "drones", onchange: () => change({ drones: Number(picker.value) }) }, ...facts.drones.map((count) => make("option", { value: count, textContent: count.toLocaleString("en") })));
    kit.watch(() => { picker.value = plan.drones; });
    fields.replaceChildren(
      kit.row("Drones at once", picker, { target: picker, back: back("drones"), help: "More drones try more things in each round" }),
      ...facts.limits.map((limit) => {
        const { box, input } = kit.number({ ...limit, get: () => plan[limit.key], set: (value) => change({ [limit.key]: value }) });
        const help = { rounds: "How long the run lasts", every: "Saves the policy and gives it a test", seed: "The same seed gives the same starting policy and practice worlds" }[limit.key];
        return kit.row(limit.label, box, { target: input, back: back(limit.key), help });
      }),
      make("p", { className: "message", id: "plan-note" }),
    );
  }

  function drawPhases() {
    phases.replaceChildren(...PHASES.map(({ name }, index) => {
      const state = index ? "In development" : passed() ? "Passed" : tests().length ? "Not passed yet" : "";
      const button = make("button", { type: "button", className: "item", innerHTML: index ? ICONS.lock : ICONS.train, onclick: () => { phase = index; drawPhases(); } }, make("span", { className: "text", textContent: `${index + 1}. ${name}` }), make("small", { textContent: state }));
      button.setAttribute("aria-pressed", phase === index);
      return make("div", { className: `branch${index ? " later" : ""}` }, button);
    }));
    const { settling, close, needed, flights } = facts.test;
    const goal = `To pass, it must stay within ${close} m of its spot from second ${settling} until the ${facts.replay.seconds}-second flight ends, in ${needed * 100}% of ${flights.toLocaleString("en")} flights it never practiced.`;
    about.replaceChildren(make("p", { className: "message", textContent: PHASES[phase].text }), make("p", { className: "message", textContent: phase ? "This phase is still in development." : goal }));
  }

  function words() {
    if (!facts) return;
    const [now, action] = WORDS[run.status];
    const rounds = run.score?.length || 0;
    const test = tests().at(-1);
    primary.querySelector("span").textContent = action;
    primary.querySelector("svg").outerHTML = ICONS[busy() ? "pause" : "play"];
    primary.disabled = measuring() || run.status === "pausing" || run.status === "starting" || asking;
    over.disabled = measuring() || busy() || run.status === "none" || asking;
    status.textContent = problem || now;
    lamp.className = `lamp ${problem || run.status === "stopped" ? "crashed" : run.status === "training" ? "flying" : run.status === "finished" && passed() ? "landed" : ""}`;
    note.textContent = problem ? "" : run.status === "stopped" ? run.problem
      : replay ? `${facts.replay.drones} test flights shown` : run.status === "none" ? `The drones wait on the ground${facts.hardware.devices.length > 1 ? "" : ". Without an NVIDIA graphics card this is slower"}` : "";
    const chosen = watchedTest();
    watching.textContent = !chosen ? "" : chosen.round ? `Flown by round ${chosen.round}` : "Flown by the untrained policy";
    newest.hidden = watched === null;
    const [last, crash] = [run.score?.at(-1), run.crashed?.filter((share) => share !== null).at(-1)];
    outputs.Round.textContent = run.plan ? `${rounds} of ${run.plan.rounds}` : "–";
    outputs.Score.textContent = last === undefined ? "–" : Math.max(0, last).toFixed(0);
    outputs.Crashed.textContent = crash === undefined ? "–" : percent(crash);
    outputs.Practiced.textContent = rounds ? `${(rounds * run.plan.drones * facts.practice).toFixed(1)} h` : "–";
    outputs["Held its spot"].textContent = test ? percent(test.held) : "–";
    [...fields.querySelectorAll(".row"), ...machine.querySelectorAll(".row")].forEach((row) => { row.inert = busy() || measuring(); });
    const auto = machine.querySelector("#auto");
    auto.textContent = measuring() ? "Cancel" : "Auto set";
    auto.disabled = busy() || asking;
    machine.querySelector("#fit-note").textContent = fitWords();
    const waiting = run.plan && Object.keys(plan).some((key) => plan[key] !== run.plan[key]);
    fields.querySelector("#plan-note").textContent = busy() ? "Pause to change these." : waiting && run.status !== "finished" ? "Changes count when you start over. Continue keeps this run's settings." : "";
    graph.setAttribute("aria-valuemax", tests().length ? tests().length - 1 : 0);
    graph.setAttribute("aria-valuenow", chosen ? tests().indexOf(chosen) : 0);
    graph.setAttribute("aria-valuetext", chosen ? `Round ${chosen.round}, score ${Math.max(0, chosen.score).toFixed(0)}, ${percent(chosen.held)} held their spot` : "No tests yet");
    refreshSwitch(busy());
  }

  function accept(answer) {
    if (measuring() && answer.fit?.status === "done") {
      change(answer.fit.plan);
      fitted = answer.fit;
    }
    const before = JSON.stringify([run.status, tests().length, run.run]);
    if (answer.run !== run.run) watched = null;
    if (busy() || !answer.plan || BUSY.includes(answer.status)) plan = { ...plan, ...(BUSY.includes(answer.status) ? answer.plan : {}) };
    run = answer;
    if (JSON.stringify([run.status, tests().length, run.run]) !== before) drawPhases();
    kit.refresh();
    words();
    draw();
    load();
  }

  async function load() {
    if (!opened) return;
    const test = watchedTest();
    const key = test ? `${run.run}/${test.round}` : "";
    if (key === shown) return;
    shown = key;
    if (!test) { swap(null); return; }
    try {
      const response = await fetch(`/training/flights/${encodeURIComponent(run.run)}/${test.round}`);
      if (!response.ok) throw new Error("Missing");
      const numbers = await response.arrayBuffer();
      if (shown === key) swap(createReplay(numbers, facts.replay));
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
    asking = Boolean(request);
    if (request) words();
    clearTimeout(timer);
    try {
      const response = await fetch("/training", request ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request) } : {});
      const answer = await response.json();
      asking = false;
      problem = response.ok ? "" : answer.error;
      if (response.ok) accept(answer);
      else words();
      if (busy() || measuring() || !response.ok) timer = setTimeout(ask, page.classList.contains("on") ? 1000 : 3000);
    } catch {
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

  const plot = () => ({ left: PADDING.left, top: PADDING.top, wide: graph.clientWidth - PADDING.left - PADDING.right, tall: graph.clientHeight - PADDING.top - PADDING.bottom });

  function draw() {
    const [width, height, ratio] = [graph.clientWidth, graph.clientHeight, devicePixelRatio || 1];
    if (!plan || !page.classList.contains("on") || width < 80 || height < 40) return;
    const [wide, tall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (graph.width !== wide || graph.height !== tall) Object.assign(graph, { width: wide, height: tall });
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    const box = plot();
    const rounds = (run.plan || plan).rounds;
    const x = (round) => box.left + (round / rounds) * box.wide;
    const y = (score) => box.top + (1 - Math.max(0, Math.min(100, score)) / 100) * box.tall;
    pen.font = type(400, "data");
    pen.textBaseline = "middle";
    pen.lineWidth = 1;
    [0, 50, 100].forEach((score) => {
      pen.strokeStyle = tone("line");
      pen.beginPath(); pen.moveTo(box.left, y(score)); pen.lineTo(box.left + box.wide, y(score)); pen.stroke();
      pen.fillStyle = tone("quiet");
      pen.textAlign = "right";
      pen.fillText(score, box.left - 8, y(score));
    });
    pen.font = type(400);
    pen.textAlign = "left";
    pen.fillText("Score", 4, 7);
    pen.textAlign = "right";
    pen.fillText("Round", box.left + box.wide + 12, height - PADDING.bottom / 2);
    if (!run.score?.length && !tests().length) {
      pen.textAlign = "center";
      pen.fillText(busy() ? "The first round is on its way." : "No rounds yet. Press Train to start.", box.left + box.wide / 2, box.top + box.tall / 2);
    }
    pen.font = type(400, "data");
    const step = [5, 10, 20, 50, 100, 200, 500].find((size) => (rounds / size) * 44 <= box.wide) || rounds;
    pen.textAlign = "center";
    for (let round = 0; round <= rounds; round += step) if (x(round) < box.left + box.wide - 44) pen.fillText(round, x(round), height - PADDING.bottom / 2);
    const line = run.score || [];
    pen.strokeStyle = tone("blue");
    pen.lineWidth = 1.75;
    pen.lineJoin = "round";
    pen.beginPath();
    line.forEach((score, index) => pen[index ? "lineTo" : "moveTo"](x(index + 1), y(score)));
    pen.stroke();
    const chosen = watchedTest();
    tests().forEach((test) => {
      const picked = test === chosen;
      pen.beginPath();
      pen.arc(x(test.round), y(test.score), picked ? 5.5 : 4, 0, Math.PI * 2);
      pen.fillStyle = picked ? tone("amber") : tone("field");
      pen.fill();
      pen.strokeStyle = picked ? tone("amber") : tone("blue-light");
      pen.stroke();
    });
    if (pointed === null || !run.plan) return;
    const near = nearest(pointed);
    const words = near ? `Test at round ${near.round}: score ${Math.max(0, near.score).toFixed(0)}, ${percent(near.held)} held their spot` : "";
    if (!words) return;
    pen.font = type(500);
    pen.textAlign = "left";
    const long = pen.measureText(words).width + 16;
    const left = Math.min(Math.max(box.left, x(near.round) - long / 2), box.left + box.wide - long);
    const top = y(near.score) > box.top + box.tall / 2 ? y(near.score) - 34 : y(near.score) + 12;
    pen.fillStyle = faded("raised", 0.96);
    pen.strokeStyle = tone("edge");
    pen.lineWidth = 1;
    pen.beginPath(); pen.roundRect(left, top, long, 22, 4); pen.fill(); pen.stroke();
    pen.fillStyle = tone("ink");
    pen.fillText(words, left + 8, top + 11.5);
  }

  function nearest(event) {
    if (!tests().length) return null;
    const box = plot();
    const round = ((event.clientX - graph.getBoundingClientRect().left - box.left) / box.wide) * run.plan.rounds;
    return tests().reduce((best, test) => (Math.abs(test.round - round) < Math.abs(best.round - round) ? test : best));
  }

  graph.onpointermove = (event) => { pointed = event; draw(); };
  graph.onpointerleave = () => { pointed = null; draw(); };
  graph.onclick = (event) => { const near = nearest(event); if (near) look(near.round); };
  graph.onkeydown = (event) => {
    const list = tests();
    if (!list.length) return;
    const at = list.indexOf(watchedTest());
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: list.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    look(list[Math.max(0, Math.min(list.length - 1, next))].round);
  };
  new ResizeObserver(draw).observe(graph);
  primary.onclick = press;
  over.onclick = () => ask({ do: "start", plan, hardware });
  newest.onclick = () => look(tests().at(-1).round);

  return {
    async setup() {
      facts = await (await fetch("/training/about")).json();
      const saved = recall(SAVED);
      const fits = (key, value) => (key === "drones" ? facts.drones.includes(value) : facts.limits.some((limit) => limit.key === key && value >= limit.low && value <= limit.high));
      plan = Object.fromEntries(Object.entries(facts.usual).map(([key, usual]) => [key, fits(key, saved[key]) ? saved[key] : usual]));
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
    describe: () => `Train, ${PHASES[0].name}`,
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
