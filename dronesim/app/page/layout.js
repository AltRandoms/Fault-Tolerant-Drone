const SAVED = "drone-layout";
const RAIL = 52;
const LIMITS = { side: [272, 640], outliner: [90, 900], graph: [70, 420] };
const START = { side: 356, outliner: 252, graph: 116, sideOpen: null, outlinerOpen: true, graphOpen: true };
const HEADER = 44;
const SMALLEST_VIEW = 260;

export const calm = () => document.body.classList.contains("calm") || matchMedia("(prefers-reduced-motion: reduce)").matches;
export const grown = () => (document.body.classList.contains("large") ? 1.15 : 1);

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

export function createLayout({ work, side, handles, toggles, onChange }) {
  const saved = recall(SAVED);
  const state = { ...START };
  Object.keys(START).forEach((key) => { if (typeof saved[key] === typeof (START[key] ?? true)) state[key] = saved[key]; });
  state.sideOpen ??= innerWidth >= 900;

  const room = () => ({ side: work.clientWidth - RAIL - SMALLEST_VIEW, outliner: work.clientHeight - 180, graph: work.clientHeight - HEADER - 180 });
  const fit = (key, value) => Math.round(Math.max(LIMITS[key][0], Math.min(LIMITS[key][1], room()[key], value)));

  function apply(glide = true) {
    const width = Math.min(fit("side", state.side), work.clientWidth - RAIL);
    const graph = fit("graph", state.graph);
    const style = document.body.style;
    style.setProperty("--side", `${width}px`);
    style.setProperty("--cover", `${RAIL + (state.sideOpen ? width : 0)}px`);
    style.setProperty("--outliner", `${fit("outliner", state.outliner)}px`);
    style.setProperty("--graph", `${graph}px`);
    style.setProperty("--floor", `${HEADER + (state.graphOpen ? graph : 0)}px`);
    [["side", "sideOpen"], ["outliner", "outlinerOpen"], ["graph", "graphOpen"]].forEach(([name, key]) => {
      document.body.classList.toggle(`${name}-closed`, !state[key]);
      toggles[name].forEach((button) => button.setAttribute("aria-expanded", state[key]));
    });
    side.inert = !state.sideOpen;
    onChange({ right: RAIL + (state.sideOpen ? width : 0), bottom: HEADER + (state.graphOpen ? graph : 0), glide: glide && !calm() });
  }

  function open(name, value = !state[`${name}Open`]) {
    if (state[`${name}Open`] === value) return;
    state[`${name}Open`] = value;
    remember(SAVED, state);
    apply();
  }

  const ways = { side: [-1, 0], outliner: [0, 1], graph: [0, -1] };
  Object.entries(handles).forEach(([key, handle]) => {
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
      end: () => remember(SAVED, state),
    });
    handle.ondblclick = () => { state[key] = START[key]; remember(SAVED, state); apply(); };
    handle.onkeydown = (event) => {
      const steps = { ArrowLeft: -x, ArrowRight: x, ArrowUp: -y, ArrowDown: y };
      if (!steps[event.key]) return;
      event.preventDefault();
      event.stopPropagation();
      state[key] = fit(key, state[key] + steps[event.key] * 20);
      remember(SAVED, state);
      apply(false);
    };
  });
  Object.entries(toggles).forEach(([name, buttons]) => buttons.forEach((button) => button.addEventListener("click", () => open(name))));
  addEventListener("resize", () => apply(false));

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
    const beside = target.closest("#rail");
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
