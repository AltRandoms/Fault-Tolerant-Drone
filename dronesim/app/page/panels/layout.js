const SAVED = "drone-layout";
const RAIL = 52;
const LIMITS = { side: [272, 640], outliner: [90, 900], graph: [70, 420] };
const START = { side: 356, outliner: 252, graph: 200, sideOpen: true, outlinerOpen: true, graphOpen: true };
const SMALL = { ...START, sideOpen: false, outlinerOpen: false };
const SHAPES = { wide: { ...START, sideOpen: innerWidth >= 900 }, sheet: SMALL, short: { ...SMALL, side: 300, graphOpen: false } };
const SHEET = 0.56;
const [AROUND_LANES, LANE] = [48, 27];
const WIDTHS = { snug: 1260, slim: 1120, thin: 860 };
const [HEADER, TALL_HEADER, ROOMY] = [44, 84, 940];
const SMALLEST_VIEW = 260;

export const calm = () => document.body.classList.contains("calm") || matchMedia("(prefers-reduced-motion: reduce)").matches;
export const grown = () => (document.body.classList.contains("large") ? 1.25 : 1);
export const short = () => matchMedia("(max-height: 520px)").matches;
export const shape = () => (short() ? "short" : matchMedia("(max-width: 700px)").matches ? "sheet" : "wide");

export function recall(key) {
  try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
}

export function remember(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { return; }
}

export function dragged(handle, { start, move, end }) {
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || event.target.closest("button, input, label") !== event.currentTarget.closest("button, input, label")) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const from = [event.clientX, event.clientY];
    const kept = start();
    document.body.classList.add("dragging");
    const follow = (next) => move(kept, next.clientX - from[0], next.clientY - from[1]);
    const stop = () => {
      handle.removeEventListener("pointermove", follow);
      ["pointerup", "pointercancel"].forEach((name) => handle.removeEventListener(name, stop));
      document.body.classList.remove("dragging");
      end?.();
    };
    handle.addEventListener("pointermove", follow);
    ["pointerup", "pointercancel"].forEach((name) => handle.addEventListener(name, stop));
  });
}

export function createLayout({ work, sides, handles, toggles, onChange, lanes }) {
  const saved = recall(SAVED);
  const states = Object.fromEntries(Object.entries(SHAPES).map(([name, start]) => {
    const old = (name === "wide" ? saved.wide || saved : saved[name]) || {};
    return [name, { ...start, ...Object.fromEntries(Object.keys(start).filter((key) => typeof old[key] === typeof start[key]).map((key) => [key, old[key]])) }];
  }));
  let form = shape();
  let state = states[form];
  const keep = () => remember(SAVED, states);

  const room = () => ({ side: work.clientWidth - RAIL - SMALLEST_VIEW, outliner: work.clientHeight - 180, graph: work.clientHeight - HEADER - 180 });
  const usual = (key, value) => (key === "outliner" && value === START.outliner && work.clientHeight > 1200 ? 400 : value);
  const least = (key) => (key === "graph" ? Math.max(LIMITS.graph[0], AROUND_LANES + LANE * grown() * lanes()) : LIMITS[key][0]);
  const fit = (key, value) => Math.round(Math.max(least(key), Math.min(LIMITS[key][1], room()[key], usual(key, value))));

  function apply(glide = true) {
    form = shape();
    state = states[form];
    const sheet = form === "sheet";
    const width = sheet ? work.clientWidth - RAIL : Math.min(fit("side", state.side), work.clientWidth - RAIL);
    const graph = fit("graph", state.graph);
    const beside = RAIL + (state.sideOpen && !sheet ? width : 0);
    const header = form !== "short" && work.clientWidth - beside <= ROOMY * grown() ? TALL_HEADER : HEADER;
    const floor = header + (state.graphOpen ? graph : 0);
    const raised = Math.round(work.clientHeight * SHEET);
    const style = document.body.style;
    document.body.classList.toggle("tall", header === TALL_HEADER);
    Object.entries(WIDTHS).forEach(([name, most]) => document.body.classList.toggle(name, innerWidth <= most * grown()));
    style.setProperty("--side", `${width}px`);
    style.setProperty("--cover", `${beside}px`);
    style.setProperty("--sheet", `${raised}px`);
    style.setProperty("--header", `${header}px`);
    style.setProperty("--outliner", `${fit("outliner", state.outliner)}px`);
    style.setProperty("--graph", `${graph}px`);
    style.setProperty("--floor", `${floor}px`);
    [["side", "sideOpen"], ["outliner", "outlinerOpen"], ["graph", "graphOpen"]].forEach(([name, key]) => {
      document.body.classList.toggle(`${name}-closed`, !state[key]);
      toggles[name].forEach((button) => button.setAttribute("aria-expanded", state[key]));
    });
    sides.forEach((side) => { side.inert = !state.sideOpen; });
    onChange({ right: beside, bottom: sheet && state.sideOpen ? raised : floor, glide: glide && !calm() });
    Object.entries(handles).forEach(([key, list]) => {
      const now = { side: width, outliner: fit("outliner", state.outliner), graph }[key];
      Object.entries({ valuemin: least(key), valuemax: Math.max(now, Math.min(LIMITS[key][1], room()[key])), valuenow: now }).forEach(([name, value]) => list.forEach((handle) => handle.setAttribute(`aria-${name}`, Math.round(value))));
    });
  }

  function open(name, value = !state[`${name}Open`]) {
    if (state[`${name}Open`] === value) return;
    state[`${name}Open`] = value;
    keep();
    apply();
  }

  const ways = { side: [-1, 0], outliner: [0, 1], graph: [0, -1] };
  Object.entries(handles).flatMap(([key, list]) => list.map((handle) => [key, handle])).forEach(([key, handle]) => {
    const [x, y] = ways[key];
    dragged(handle, {
      start: () => fit(key, state[key]),
      move: (from, dx, dy) => {
        const wanted = from + dx * x + dy * y;
        const shut = key !== "outliner" && wanted <= LIMITS[key][0] * 0.55;
        state[key] = shut ? from : fit(key, wanted);
        if (key !== "outliner") state[`${key}Open`] = !shut;
        apply(false);
      },
      end: keep,
    });
    handle.ondblclick = () => { state[key] = SHAPES[form][key]; keep(); apply(); };
    handle.onkeydown = (event) => {
      const steps = { ArrowLeft: -x, ArrowRight: x, ArrowUp: -y, ArrowDown: y };
      if (!steps[event.key]) return;
      event.preventDefault();
      event.stopPropagation();
      state[key] = fit(key, state[key] + steps[event.key] * 20);
      keep();
      apply(false);
    };
  });
  Object.entries(toggles).forEach(([name, buttons]) => buttons.forEach((button) => button.addEventListener("click", () => open(name))));
  ["resize", "lanes"].forEach((name) => addEventListener(name, () => apply(false)));

  return { open, apply, get sideOpen() { return state.sideOpen; }, get graphOpen() { return state.graphOpen; } };
}

export function startTooltips(tip) {
  let waiting = null;
  let current = null;
  const hide = () => { clearTimeout(waiting); current = null; tip.classList.remove("shown"); };
  const show = (target) => {
    const { tip: text, keys } = target.dataset;
    tip.replaceChildren(text);
    if (keys) tip.append(Object.assign(document.createElement("kbd"), { textContent: keys }));
    const box = target.getBoundingClientRect();
    const [wide, high] = [tip.offsetWidth, tip.offsetHeight];
    const beside = target.closest(".rail");
    const x = beside ? box.left - wide - 8 : box.left + box.width / 2 - wide / 2;
    const y = beside ? box.top + box.height / 2 - high / 2 : box.bottom + high + 12 > innerHeight ? box.top - high - 8 : box.bottom + 8;
    tip.style.left = `${Math.round(Math.max(6, Math.min(innerWidth - wide - 6, x)))}px`;
    tip.style.top = `${Math.round(Math.max(6, y))}px`;
    tip.classList.add("shown");
  };
  const enter = (event, delay) => {
    const target = event.target.closest?.("[data-tip]");
    if (target === current) return;
    hide();
    if (!target) return;
    current = target;
    waiting = setTimeout(() => { if (target.isConnected) show(target); }, delay);
  };
  document.addEventListener("pointerover", (event) => { if (event.pointerType !== "touch") enter(event, 300); });
  document.addEventListener("focusin", (event) => { if (event.target.matches(":focus-visible")) enter(event, 0); });
  document.addEventListener("focusout", hide);
  document.addEventListener("pointerdown", hide, true);
  document.addEventListener("keydown", hide, true);
}
