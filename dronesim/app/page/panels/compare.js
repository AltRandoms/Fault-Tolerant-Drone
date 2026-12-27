import { createFields, make } from "/panels/fields.js";
import { createFilm } from "/panels/film.js";
import { createFeed, createGraph } from "/panels/graph.js";
import { ICONS } from "/panels/icons.js";
import { calm, recall, remember } from "/panels/layout.js";
import { createReadout } from "/panels/readout.js";
import { rgb, tone } from "/panels/theme.js";
import { createReplay } from "/scene/crowd.js";
import { MOTOR_NAMES } from "/scene/drone.js";

const SAVED = "drone-compare";
const PILOTS = [
  { key: "ordinary", name: "Autopilot", about: "Fixed rules. Not told that a motor failed" },
  { key: "recovery", name: "Recovery autopilot", about: "Fixed rules. Told which motor failed" },
  { key: "targets", name: "Targets policy", about: "Learned to fly, but never practiced failures" },
  { key: "failures", name: "Failures policy", about: "Practiced failures. Not told that a motor failed" },
].map((pilot, index) => ({ ...pilot, index, color: `pilot-${index}` }));
const HELP = {
  Result: "Recovered: within 5 m of its area at the end. Landed: a soft landing",
  Areas: "Areas reached before a motor broke",
  Time: "Time to reach all four areas",
  "Off by": "Distance from its area. Sideways only once it is down",
};
const CHANNELS = {
  Height: { unit: "m", low: 0, span: 10 },
  Speed: { unit: "m/s", low: 0, span: 5 },
  Distance: { unit: "m", low: 0, span: 10, tip: "Distance from the area it is flying to" },
  Tilt: { unit: "°", low: 0, span: 20 },
  Spin: { unit: "turns/s", span: 2 },
  Power: { unit: "%", low: 0, high: 100, tip: "Average power of the four motors" },
};
const SIZES = { low: 1, high: 8, step: 0.5, unit: "×" };
const SIZE = 5;
const WINDOW = 10;
const READ_EVERY = 80;
const KEPT = 12;
const ROOM = 420;
const RETRY_AFTER = 2000;
const SLOW = 250;
const SAID = 2600;
const WISHES = ["seed", "failure", "wind", "ground"];
const GONE = "The app has stopped. Start app.py again and this page will reconnect by itself.";
const pause = (time) => new Promise((resolve) => setTimeout(resolve, time));

export function createCompare({ page, play, stop, pace, dice, last, solo, follow, chase, overview, keepIt, film: filmIt, scenes, list, everyone, table, readout, sheet, status, lamp, clock: counter, feed: bar, graph }, { viewport, showPath, nameWorld, makeRoom }) {
  const saved = recall(SAVED);
  const colors = PILOTS.map(({ color }) => rgb(color));
  const hidden = new Set(Array.isArray(saved.hidden) ? saved.hidden.filter((index) => PILOTS[index]) : []);
  const view = { size: saved.size >= SIZES.low && saved.size <= SIZES.high ? saved.size : SIZE, picked: null, follow: false, chase: false };
  const answers = new Map();
  const refused = new Map();
  let about = null;
  let world = null;
  let upcoming = null;
  let past = [];
  let flown = null;
  let replay = null;
  let length = 0;
  let trails = [];
  let clock = 0;
  let playing = false;
  let cued = false;
  let ahead = null;
  let kept = [];
  let notice = "";
  let noticed = 0;
  let opened = false;
  let working = false;
  let problem = "";
  let waiting = false;
  let cut = 0;
  let before = 0;
  let readAt = 0;
  const reading = createReadout(readout);
  const kit = createFields(() => fly());
  const chart = createGraph(graph, (time) => moveTo(time));
  const feed = createFeed(bar, "compare", CHANNELS, ["Height", "Distance"], () => draw());

  const pilotOf = (index) => flown?.pilots[PILOTS[index].key];
  const ready = (index) => Boolean(pilotOf(index)?.ready);
  const visible = (index) => ready(index) && !hidden.has(index);
  const end = () => length;
  const over = () => Boolean(replay) && clock > 0 && clock >= end();
  const wholeView = () => { const [left, top, wide, high] = viewport.seen; return [0, top, left + wide, high]; };
  const keyOf = (wish) => JSON.stringify(wish && WISHES.map((name) => wish[name]));
  const film = createFilm(scenes, wholeView, () => marks());
  const keep = () => remember(SAVED, { ...world, hidden: [...hidden], size: view.size });
  const anySeed = () => Math.floor(Math.random() * (about.seed.high + 1));

  const rows = PILOTS.map(({ name, index, color, about: tip }) => {
    const note = make("small", {});
    const item = make("button", { type: "button", className: "item", onclick: () => pick(view.picked === index ? null : index), ondblclick: () => only(index) }, make("i", { className: "dot" }), make("span", { className: "text", textContent: name }), note);
    const eye = make("button", { type: "button", className: "icon small", onclick: () => toggle(index) });
    eye.dataset.keys = index + 1;
    const branch = make("div", { className: "branch pilot" }, item, eye);
    branch.style.setProperty("--tone", `var(--${color})`);
    item.dataset.tip = tip;
    return { branch, item, eye, note, tip };
  });
  list.replaceChildren(...rows.map(({ branch }) => branch));

  const cells = PILOTS.map(({ name, index, color }) => {
    const [result, areas, time, away] = [make("td", {}), make("td", {}), make("td", {}), make("td", {})];
    const line = make("tr", {}, make("th", { scope: "row" }, make("i", { className: "dot" }), name), result, areas, time, away);
    line.style.setProperty("--tone", `var(--${color})`);
    line.onclick = () => pick(view.picked === index ? null : index);
    return { line, result, areas, time, away };
  });
  const heads = Object.entries(HELP).map(([textContent, tip]) => {
    const head = make("th", { scope: "col", textContent });
    head.dataset.tip = tip;
    return head;
  });
  table.replaceChildren(make("thead", {}, make("tr", {}, make("th", { scope: "col" }, make("span", { className: "unseen", textContent: "Pilot" })), ...heads)), make("tbody", {}, ...cells.map(({ line }) => line)));

  const saves = make("div", { className: "saves" });
  const shelf = make("details", { open: true, hidden: true }, make("summary", { innerHTML: ICONS.down }, "Saved flights"), saves);

  function showShelf() {
    shelf.hidden = !kept.length;
    saves.replaceChildren(...kept.map(({ name, seed, lost, kind, when }) => {
      const about = `${lost.length ? `${lost.length} ${lost.length > 1 ? "motors" : "motor"}` : "No failure"}, ${kind.toLowerCase()}`;
      const open = make("button", { type: "button", className: "item", onclick: () => openSaved(name) }, make("span", { className: "text", textContent: `Seed ${seed}` }), make("small", { textContent: about }));
      open.dataset.tip = `Saved ${new Date(when).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`;
      open.setAttribute("aria-pressed", flown?.saved === name);
      const remove = make("button", { type: "button", className: "icon small", innerHTML: ICONS.close, onclick: () => {
        if (remove.dataset.sure) { askShelf({ remove: name }, "Removed"); return; }
        remove.dataset.sure = "yes";
        remove.textContent = "Remove?";
        remove.className = "sure";
        setTimeout(() => { if (remove.isConnected) showShelf(); }, SAID);
      } });
      remove.setAttribute("aria-label", `Remove the saved flight with seed ${seed}`);
      remove.dataset.tip = "Remove";
      return make("div", { className: "branch pilot" }, open, remove);
    }));
  }

  function say(text) {
    notice = text;
    clearTimeout(noticed);
    noticed = setTimeout(() => { notice = ""; words(); }, SAID);
    words();
  }

  async function askShelf(wish = null, done = "") {
    try {
      const response = await fetch("/compare/saved", wish ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(wish) } : {}).catch(() => { throw new Error(GONE); });
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error);
      kept = answer;
      if (flown?.saved && !kept.some(({ name }) => name === flown.saved)) flown.saved = null;
      if (done) say(done);
    } catch (failed) { if (wish) say(failed.message); }
    showShelf();
    marks();
  }

  async function openSaved(name) {
    try {
      const response = await fetch(`/compare/saved/${name}`).catch(() => { throw new Error(GONE); });
      const answer = await response.json();
      if (!response.ok) throw new Error(answer.error);
      if (flown) past = [...past.slice(-49), flown.wish];
      world = { ...usual(), ...answer.wish };
      answers.set(keyOf(world), { ...answer, wish: { ...world }, saved: name });
      nameWorld(`Seed ${world.seed}`);
      problem = "";
      keep();
      cued = playing || over();
      show();
    } catch (failed) { say(failed.message); }
  }

  const isKept = () => Boolean(flown) && kept.some(({ tag }) => tag === flown.tag);

  function keepFlight() {
    if (!flown) return;
    if (isKept()) say("Already saved");
    else askShelf({ save: flown.tag }, "Flight saved");
  }

  function takeFilm() {
    if (film.on) { film.stop(); setPlaying(false); return; }
    if (!replay) return;
    if (!film.able) { say("This browser can't record video"); return; }
    moveTo(0);
    try { film.start(`drone-seed-${flown.wish.seed}`); } catch { say("The recording didn't start"); return; }
    setPlaying(true);
  }

  function buildSheet() {
    const fold = (name, ...lines) => make("details", { open: true }, make("summary", { innerHTML: ICONS.down }, name), ...lines);
    const seed = kit.number({ ...about.seed, get: () => world.seed, set: (value, dragging) => change({ seed: value }, dragging) });
    const wind = kit.number({ ...about.wind, get: () => world.wind, set: (value, dragging) => change({ wind: value }, dragging) });
    const choice = (key, options) => {
      const box = make("select", { id: `compare-${key}`, onchange: () => change({ [key]: box.value }) }, ...options.map((name) => make("option", { value: name, textContent: name })));
      kit.watch(() => { box.value = world[key]; });
      return kit.row(key === "failure" ? "Failure" : "Terrain", box, { target: box, help: key === "failure" ? "Which motors break" : "The learned pilots only practiced on flat ground", back: { text: options[0], needed: () => world[key] !== options[0], run: () => change({ [key]: options[0] }) } });
    };
    const size = kit.number({ ...SIZES, get: () => view.size, set: (value) => { view.size = value; keep(); kit.refresh(); viewport.refresh(); } });
    sheet.replaceChildren(
      fold("World",
        kit.row("Seed", seed.box, { target: seed.input, help: "The same number always makes the same world" }),
        choice("failure", about.failures),
        choice("ground", about.grounds),
        kit.row("Wind", wind.box, { target: wind.input, help: "The policies only practiced in 1.5 m/s", back: { text: `${about.wind.usual} m/s`, needed: () => world.wind !== about.wind.usual, run: () => change({ wind: about.wind.usual }) } })),
      fold("Watch",
        kit.row("Camera", kit.choice("Camera", [["Free", "free"], ["Follow", "follow"], ["Chase", "chase"]], () => (view.chase ? "chase" : view.follow ? "follow" : "free"), (way) => setView({ follow: way !== "free", chase: way === "chase" }))),
        kit.row("Drawn size", size.box, { target: size.input, help: "Picture only", back: { text: String(SIZE), needed: () => view.size !== SIZE, run: () => { view.size = SIZE; keep(); kit.refresh(); viewport.refresh(); } } })),
      shelf,
    );
    kit.refresh();
  }

  function change(changes, dragging = false) {
    world = { ...world, ...changes };
    kit.refresh();
    if (!dragging) fly();
  }

  function fly() {
    if (!world) return;
    const same = flown && !flown.saved && keyOf(flown.wish) === keyOf(world);
    if (flown?.saved) answers.delete(keyOf(flown.wish));
    if (ahead && ahead.key !== keyOf(world)) ahead.stop.abort();
    keep();
    nameWorld(`Seed ${world.seed}`);
    kit.refresh();
    refused.delete(keyOf(world));
    problem = "";
    if (same) { words(); return; }
    if (flown && keyOf(past.at(-1)) !== keyOf(flown.wish)) past = [...past.slice(-49), flown.wish];
    cued ||= playing || over();
    show();
    work();
  }

  function newWorld() {
    if (!world) return;
    const seed = upcoming ?? anySeed();
    upcoming = null;
    change({ seed });
  }

  function lastWorld() {
    if (!past.length) return;
    const back = past.pop();
    const kept = past;
    world = { ...back };
    fly();
    past = kept;
    words();
  }

  function needed() {
    if (!world) return null;
    const known = (wish) => answers.has(keyOf(wish)) || refused.has(keyOf(wish));
    if (!known(world)) return { ...world };
    if (!opened || document.hidden) return null;
    upcoming ??= anySeed();
    const next = { ...world, seed: upcoming };
    return known(next) ? null : next;
  }

  async function ask(wish, stop) {
    const response = await fetch("/compare", { method: "POST", signal: stop?.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(stop ? { ...wish, early: true } : wish) }).catch(() => { throw new Error(GONE); });
    const answer = await response.json().catch(() => { throw new Error(GONE); });
    if (!response.ok) throw new Error(answer.error);
    return { ...answer, wish };
  }

  async function work() {
    if (working) return;
    working = true;
    for (let wish = needed(); wish; wish = needed()) {
      const stop = keyOf(wish) === keyOf(world) ? null : new AbortController();
      ahead = stop && { key: keyOf(wish), stop };
      const slow = setTimeout(() => { waiting = true; words(); }, SLOW);
      try {
        const answer = await ask(wish, stop);
        answers.set(keyOf(wish), answer);
        if (answers.size > KEPT) answers.delete([...answers.keys()].find((key) => key !== keyOf(world)));
        problem = "";
      } catch (failed) {
        if (stop?.signal.aborted) problem = "";
        else if (failed.message === GONE) {
          problem = GONE;
          words();
          await pause(RETRY_AFTER);
        } else refused.set(keyOf(wish), failed.message);
      }
      clearTimeout(slow);
      waiting = false;
      show();
    }
    working = false;
  }

  function show() {
    const answer = answers.get(keyOf(world));
    problem ||= refused.get(keyOf(world)) || "";
    if (!answer || answer === flown) { words(); return; }
    if (flown && answer.tag === flown.tag) { flown.saved = answer.saved; cued = false; showShelf(); refresh(); return; }
    if (film.on) film.stop();
    flown = answer;
    viewport.shape(flown.ground, "compare");
    const bytes = Uint8Array.from(atob(answer.frames), (letter) => letter.charCodeAt(0));
    replay = createReplay(bytes.buffer, about.replay, (x, y) => viewport.groundAt(x, y, "compare"));
    const endings = Object.values(answer.pilots).filter(({ ready }) => ready).map(({ ended }) => ended ?? Infinity);
    length = Math.min(about.replay.seconds, Math.ceil(Math.max(...endings)) + 1);
    trails = [];
    cut += 1;
    clock = 0;
    if (view.picked !== null && !visible(view.picked)) Object.assign(view, { picked: null, follow: false, chase: false });
    setPlaying(cued && opened && !calm());
    cued = false;
    showShelf();
    refresh();
  }

  function refresh() {
    marks();
    words();
    readings();
    if (opened) makeRoom();
    draw();
    viewport.refresh();
  }

  function toggle(index) {
    if (!ready(index)) return;
    if (hidden.has(index)) hidden.delete(index);
    else hidden.add(index);
    keep();
    if (view.picked === index && hidden.has(index)) pick(null);
    refresh();
  }

  function only(index) {
    if (!ready(index)) return;
    const alone = PILOTS.every((pilot) => visible(pilot.index) === (pilot.index === index));
    hidden.clear();
    if (!alone) PILOTS.forEach((pilot) => { if (pilot.index !== index) hidden.add(pilot.index); });
    keep();
    if (view.picked !== null && !visible(view.picked)) pick(null);
    refresh();
  }

  function showEveryone() {
    hidden.clear();
    keep();
    refresh();
  }

  function setView(changes) {
    const followed = view.follow;
    Object.assign(view, changes);
    if (view.picked === null && (changes.follow || changes.chase)) view.picked = PILOTS.findLast(({ index }) => visible(index))?.index ?? null;
    if (view.picked === null) view.follow = false;
    if (changes.chase) view.follow = view.picked !== null;
    if (!view.follow) view.chase = false;
    if (changes.chase && view.chase) viewport.chase();
    else if (view.follow && !followed) viewport.approach();
    refresh();
  }

  function pick(index) {
    if (index !== null && !visible(index)) { if (!ready(index)) return; hidden.delete(index); keep(); }
    setView({ picked: index });
  }

  function step(way) {
    const shown = PILOTS.map(({ index }) => index).filter(visible);
    if (shown.length) pick(shown[(shown.indexOf(view.picked) + (view.picked === null && way < 0 ? 0 : way) + shown.length) % shown.length]);
  }

  function marks() {
    rows.forEach(({ branch, item, eye, tip }, index) => {
      const pilot = pilotOf(index);
      const on = visible(index);
      branch.classList.toggle("off", Boolean(flown) && !on);
      item.setAttribute("aria-pressed", view.picked === index);
      item.disabled = Boolean(flown) && !ready(index);
      eye.disabled = item.disabled;
      const icon = on ? "solo" : "unseen";
      if (eye.dataset.icon !== icon) { eye.dataset.icon = icon; eye.innerHTML = ICONS[icon]; }
      eye.setAttribute("aria-pressed", on);
      eye.setAttribute("aria-label", `Show ${PILOTS[index].name}`);
      eye.dataset.tip = on ? "Hide" : "Show";
      item.dataset.tip = pilot?.round ? `${tip}. Round ${pilot.round}${pilot.passed ? "" : ", not passed yet"}` : tip;
      cells[index].line.hidden = Boolean(flown) && !on;
      cells[index].line.classList.toggle("lit", view.picked === index);
    });
    table.parentElement.hidden = Boolean(flown) && !PILOTS.some(({ index }) => visible(index));
    everyone.hidden = !flown || PILOTS.every(({ index }) => visible(index) || !ready(index));
    solo.setAttribute("aria-pressed", PILOTS.filter(({ index }) => visible(index)).length === 1);
    follow.setAttribute("aria-pressed", view.follow);
    chase.setAttribute("aria-pressed", view.chase);
    keepIt.disabled = filmIt.disabled = !flown;
    keepIt.setAttribute("aria-pressed", isKept());
    filmIt.setAttribute("aria-pressed", film.on);
    filmIt.classList.toggle("filming", film.on);
    filmIt.dataset.tip = film.on ? "Stop and save the video" : "Record a video from the start";
    kit.refresh();
  }

  function worldWords() {
    const { lost, breaksAt, kind } = flown;
    if (!lost.length) return `${kind}, no failure`;
    const names = lost.map((motor) => MOTOR_NAMES[motor]);
    const [first, ...others] = names;
    return `${kind}, ${[first, ...others].map((name) => name.toLowerCase()).join(" and ")} ${lost.length > 1 ? "break" : "breaks"} at ${breaksAt.toFixed(1)} s`;
  }

  function words() {
    const pending = Boolean(world) && !answers.has(keyOf(world));
    status.textContent = status.dataset.tip = problem || notice || (pending ? (waiting || !flown ? "Calculating" : status.textContent) : flown ? worldWords() : "");
    lamp.className = `lamp ${problem ? "crashed" : pending ? "flying" : ""}`;
    play.disabled = stop.disabled = !replay;
    stop.disabled ||= clock === 0;
    last.disabled = !past.length;
    dice.disabled = !world;
  }

  function outcomeOf(pilot) {
    if (!pilot?.ready) return pilot ? "Not trained yet" : "–";
    return clock >= Math.min(pilot.ended ?? Infinity, end()) ? pilot.outcome : clock ? "Flying" : "–";
  }

  function readings(now = 0) {
    readAt = now;
    counter.textContent = `${clock.toFixed(2)} / ${end().toFixed(0)} s`;
    stop.disabled = !replay || clock === 0;
    const chosen = view.picked === null || !replay ? null : pilotOf(view.picked);
    const moment = (values) => values[Math.min(values.length - 1, Math.floor(clock / about.replay.frame + 1e-6))];
    const at = (table) => table && Object.fromEntries(Object.entries(table).map(([name, values]) => [name, moment(values)]));
    reading.show(chosen && PILOTS[view.picked].name, chosen && replay.facts(view.picked, clock), chosen?.senses ? { senses: at(chosen.senses), matters: at(chosen.matters) } : null, chosen?.asked.map(moment));
    PILOTS.forEach(({ index }) => {
      const pilot = pilotOf(index);
      const { result, areas, time, away } = cells[index];
      const said = outcomeOf(pilot);
      const ending = said === pilot?.outcome;
      result.textContent = said;
      if (ending && pilot.problems.length) result.dataset.tip = `${pilot.problems[0][0].toUpperCase()}${pilot.problems.join(", ").slice(1)}`;
      else delete result.dataset.tip;
      result.className = { Recovered: "good", Landed: "good", Finished: "good", Crashed: "bad", "Left the arena": "bad" }[said] || "";
      rows[index].note.textContent = said === "–" ? "" : said;
      rows[index].note.classList.toggle("spare", Boolean(pilot?.ready));
      const reached = pilot?.reached.filter((when) => when <= clock) || [];
      const series = pilot?.series.Distance;
      areas.textContent = pilot?.ready ? `${reached.length} / ${flown.areas.length}` : "–";
      time.textContent = pilot?.ready && reached.length === flown.areas.length ? `${reached.at(-1).toFixed(1)} s` : "–";
      away.textContent = series ? `${(ending ? pilot.away : moment(series)).toFixed(1)} m` : "–";
    });
    graph.setAttribute("aria-valuemax", end().toFixed(1));
    graph.setAttribute("aria-valuenow", clock.toFixed(2));
    graph.setAttribute("aria-valuetext", `${clock.toFixed(2)} seconds`);
  }

  function lane(name) {
    const lines = PILOTS.filter(({ index }) => visible(index)).map(({ key, index, color }) => {
      const pilot = flown.pilots[key];
      const ys = pilot.series[name];
      pilot.times ||= ys.map((_, frame) => frame * about.replay.frame);
      return { xs: pilot.times, ys, color: tone(color), faint: view.picked !== null && view.picked !== index };
    });
    return { name, digits: 0, ...CHANNELS[name], lines };
  }

  function draw() {
    if (!flown || !page.classList.contains("on")) return;
    const endings = PILOTS.filter(({ index }) => visible(index) && pilotOf(index).ended !== null).map(({ index, color }) => ({ at: pilotOf(index).ended, text: pilotOf(index).outcome, rank: index, color: tone(color) }));
    chart.show({
      lanes: feed.shown.map(lane), live: feed.live, dimAhead: !feed.live && clock > 0,
      from: feed.live ? Math.max(0, clock - WINDOW) : 0,
      to: feed.live ? Math.max(WINDOW, clock) : end(),
      now: feed.live ? clock : end(),
      head: clock,
      stamp: (time, exact) => `${exact ? time.toFixed(2) : Number(time.toFixed(2))} s`,
      marks: [...(flown.lost.length ? [{ at: flown.breaksAt, text: flown.lost.length > 1 ? "2 motors break" : "Motor breaks", rank: 9, color: tone("red") }] : []), ...endings],
    });
  }

  function setPlaying(value) {
    playing = value;
    play.querySelector("span").textContent = playing ? "Pause" : replay && clock >= end() ? "Replay" : "Play";
    play.querySelector("svg").outerHTML = ICONS[playing ? "pause" : "play"];
  }

  function togglePlay() {
    if (!replay) return;
    if (!playing && clock >= end()) moveTo(0);
    setPlaying(!playing);
  }

  function moveTo(time) {
    if (!replay) return;
    clock = Math.max(0, Math.min(end(), time));
    cut += 1;
    setPlaying(false);
    readings();
    draw();
    viewport.refresh();
  }

  function changePace(way) {
    pace.selectedIndex = Math.max(0, Math.min(pace.options.length - 1, pace.selectedIndex + way));
  }

  const usual = () => ({ seed: 0, failure: about.failures[0], wind: about.wind.usual, ground: about.grounds[0] });

  async function learn() {
    for (;;) {
      try {
        const response = await fetch("/compare/about");
        if (response.ok) return await response.json();
      } catch {}
      problem = GONE;
      words();
      await pause(RETRY_AFTER);
    }
  }

  async function begin() {
    about = await learn();
    problem = "";
    const within = (value, { low, high }) => Number.isFinite(value) && value >= low && value <= high;
    world = {
      seed: Number.isInteger(saved.seed) && within(saved.seed, about.seed) ? saved.seed : anySeed(),
      failure: about.failures.includes(saved.failure) ? saved.failure : about.failures[0],
      wind: within(saved.wind, about.wind) ? saved.wind : about.wind.usual,
      ground: about.grounds.includes(saved.ground) ? saved.ground : about.grounds[0],
    };
    buildSheet();
    askShelf();
    fly();
  }

  keepIt.onclick = keepFlight;
  filmIt.onclick = takeFilm;
  play.onclick = togglePlay;
  stop.onclick = () => moveTo(0);
  dice.onclick = newWorld;
  last.onclick = lastWorld;
  solo.onclick = () => only(view.picked ?? PILOTS.findLast(({ index }) => visible(index))?.index ?? PILOTS.length - 1);
  everyone.onclick = showEveryone;
  follow.onclick = () => setView({ follow: !view.follow });
  chase.onclick = () => setView({ chase: !view.chase });
  overview.onclick = () => { pick(null); viewport.wholeCrowd(); };
  document.addEventListener("visibilitychange", () => {
    film.hold(document.hidden);
    if (opened && world && !document.hidden) work();
  });
  marks();
  readings();
  words();

  return {
    get lanes() { return feed.shown.length; },
    beside(wide) {
      const card = view.follow ? table.parentElement.parentElement.getBoundingClientRect().right : 0;
      return wide - card > ROOM ? card : 0;
    },
    draw,
    enter() {
      opened = true;
      if (!about) begin();
      else { answers.clear(); refused.clear(); if (flown?.saved) answers.set(keyOf(flown.wish), flown); askShelf(); work(); }
      refresh();
    },
    leave() { opened = false; film.stop(); setPlaying(false); },
    keepFlight,
    takeFilm,
    watch: { get: () => view, set: setView, showAll: () => overview.click(), solo: { get: () => PILOTS.filter(({ index }) => visible(index)).length === 1, flip: () => solo.click() } },
    keys: {
      " ": togglePlay,
      r: () => { if (replay) { moveTo(0); togglePlay(); } },
      d: newWorld,
      b: lastWorld,
      ...Object.fromEntries(PILOTS.map(({ index }) => [index + 1, () => toggle(index)])),
      k: keepFlight,
      m: takeFilm,
      i: () => solo.click(),
      c: () => follow.click(),
      v: () => chase.click(),
      ",": () => step(-1),
      ".": () => step(1),
      "[": () => changePace(-1),
      "]": () => changePace(1),
      t: () => feed.flip(),
      f: () => { if (view.picked !== null) viewport.approachTo(); },
      Home: () => overview.click(),
      Escape: () => (view.picked === null ? moveTo(0) : pick(null)),
    },
    scrub: moveTo,
    get clock() { return clock; },
    crowd: {
      picked: () => view.picked,
      followed: () => (view.follow ? view.picked : null),
      cut: () => cut,
      heading: () => (view.chase && replay ? replay.heading(view.picked, clock) : null),
      pick,
      isolate: (index) => { only(index); setView({ picked: index, follow: true }); },
      areas: () => flown?.areas || [],
      trails() {
        if (!replay || !showPath()) return [];
        return PILOTS.filter(({ index }) => visible(index)).map(({ index }) => {
          trails[index] ??= replay.trail(index);
          const strength = view.picked === null || view.picked === index ? 1 : 0.35;
          return { points: trails[index], now: clock, flown: [...colors[index], 0.95 * strength], ahead: [...colors[index], 0.22 * strength] };
        });
      },
    },
    moving: () => playing,
    colors,
    poses() {
      if (!replay) return [];
      return replay.poses(clock, colors, view.size).map((pose, index) => ({ ...pose, goal: null, tag: tone(PILOTS[index].color), name: PILOTS[index].name, word: pilotOf(index).outcome?.toLowerCase(), size: visible(index) ? pose.size : 0 }));
    },
    filmed() {
      if (!film.on || !flown) return;
      film.frame(`Seed ${flown.wish.seed}   ${clock.toFixed(1)} s`, PILOTS.filter(({ index }) => visible(index)).map(({ index, name, color }) => ({ color: tone(color), text: `${name}   ${outcomeOf(pilotOf(index)).replace("–", "")}` })));
    },
    tick(now) {
      const passed = Math.min((now - before) / 1000, 0.1);
      before = now;
      if (film.on) { viewport.refresh(); film.hold(!playing && clock < end()); }
      if (!playing || viewport.where !== "compare" || viewport.travelling) return;
      clock = Math.min(end(), clock + passed * Number(pace.value));
      if (clock >= end()) { setPlaying(false); if (film.on) film.finish(); }
      if (now - readAt > READ_EVERY || !playing) readings(now);
      draw();
    },
  };
}
