import { calm, recall, remember } from "/panels/layout.js";

const SAVED = "drone-section";
const PLACES = ["sandbox", "train", "compare"];
const LEAVE = { duration: 200, easing: "cubic-bezier(0.7, 0, 0.84, 0)", fill: "both" };
const ENTER = { duration: 300, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "both" };
const EDGES = { right: "translateX(calc(100% + var(--rail)))", bottom: "translateY(100%)" };
const SWAP = { duration: 200, easing: "ease-out", fill: "both" };
const [FROM_MENU, BETWEEN, PEEK] = [850, 700, 650];

export function createSections({ menu, toolbar, switcher, thumb, pages }, { viewport, cover, enter, mayGo }) {
  const saved = recall(SAVED).open;
  let open = null;
  let peeked = PLACES.includes(saved) ? saved : "sandbox";
  let moving = null;
  let running = [];
  const choices = [...menu.querySelectorAll("[data-go]")];
  const choice = (name) => choices.find((button) => button.dataset.go === name);
  const tab = (name) => switcher.querySelector(`[data-go="${name}"]`);
  const play = (node, frames, timing) => running.push(node.animate(frames, timing));

  function mark() {
    choices.forEach((button) => button.classList.toggle("lit", button.dataset.go === peeked));
    switcher.querySelectorAll("[data-go]").forEach((button) => {
      if (button.dataset.go === open) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const now = tab(open);
    if (!now?.offsetWidth) return;
    thumb.style.width = `${now.offsetWidth}px`;
    thumb.style.transform = `translateX(${now.offsetLeft}px)`;
  }

  function settle() {
    clearTimeout(moving);
    moving = null;
    running.forEach((animation) => animation.cancel());
    running = [];
    Object.entries(pages).forEach(([name, page]) => {
      page.classList.toggle("on", name === open);
      page.inert = name !== open;
    });
    toolbar.inert = open === "menu";
    toolbar.classList.toggle("away", open === "menu");
  }

  function slide(page, into, late) {
    page.querySelectorAll("[data-from]").forEach((part, index) => {
      const hidden = part.dataset.from === "fade" ? { opacity: 0 } : { transform: EDGES[part.dataset.from] };
      if (into) play(part, [hidden, {}], { ...ENTER, delay: late + index * 30 });
      else play(part, [{}, hidden], LEAVE);
    });
  }

  function swap(from, into) {
    const parts = (page) => [...page.querySelectorAll("[data-from]")];
    parts(from).forEach((part) => play(part, [{ opacity: 0 }, { opacity: 0 }], SWAP));
    parts(into).forEach((part) => {
      if (part.dataset.from === "fade") play(part, [{ opacity: 0 }, {}], SWAP);
      else [...part.children].forEach((child) => play(child, [{ opacity: 0 }, {}], SWAP));
    });
  }

  function go(next, instant = false) {
    if (next === open || !(next in pages) || (open && !mayGo(open, () => go(next, instant)))) return;
    const from = open;
    if (from) settle();
    open = next;
    if (next === "menu") {
      peeked = from || peeked;
    } else {
      peeked = next;
      remember(SAVED, { open: next });
    }
    toolbar.querySelectorAll("[data-for]").forEach((part) => { part.hidden = part.dataset.for !== (next === "menu" ? from : next); });
    pages[next].classList.add("on");
    const time = !from || instant || calm() ? 0 : from === "menu" || next === "menu" ? FROM_MENU : BETWEEN;
    viewport.travel(next === "menu" ? `menu-${peeked}` : next, time);
    enter(next, from);
    viewport.cover(cover(next), false);
    mark();
    if (time) {
      pages[from].inert = true;
      toolbar.classList.remove("away");
      if (from === "menu") {
        play(menu, [{}, { opacity: 0, transform: "translateX(-32px)" }], LEAVE);
        play(toolbar, [{ transform: "translateY(-100%)" }, {}], { ...ENTER, delay: 350 });
      } else if (next === "menu") slide(pages[from], false);
      else swap(pages[from], pages[next]);
      if (next === "menu") {
        play(menu, [{ opacity: 0, transform: "translateX(-32px)" }, {}], { ...ENTER, delay: 350 });
        play(toolbar, [{}, { transform: "translateY(-100%)" }], LEAVE);
      } else if (from === "menu") slide(pages[next], true, time - 380);
      moving = setTimeout(() => { settle(); focus(); }, time + 20);
    } else {
      settle();
      focus();
    }
  }

  function focus() {
    if (open === "menu") choice(peeked).focus({ preventScroll: true });
    else if (document.body.classList.contains("tabbing")) tab(open).focus({ preventScroll: true });
  }

  function peek(name) {
    if (open !== "menu" || peeked === name || moving || !PLACES.includes(name)) return;
    peeked = name;
    mark();
    viewport.travel(`menu-${name}`, calm() ? 0 : PEEK);
  }

  choices.forEach((button) => {
    button.onclick = () => go(button.dataset.go);
    button.onpointerenter = button.onfocus = () => peek(button.dataset.go);
  });
  switcher.addEventListener("click", (event) => {
    const button = event.target.closest("[data-go]");
    if (button) go(button.dataset.go);
  });
  addEventListener("resize", () => { mark(); if (open) viewport.cover(cover(open), false); });

  return {
    get open() { return open; },
    go,
    mark,
    start: () => go(PLACES.includes(saved) ? saved : "menu", true),
    key(event) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      const picked = PLACES[Number(event.key) - 1];
      if (picked) go(picked);
      else if (step) choice(PLACES[(PLACES.indexOf(peeked) + step + PLACES.length) % PLACES.length]).focus();
      else return;
      event.preventDefault();
    },
  };
}
