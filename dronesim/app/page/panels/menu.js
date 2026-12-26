import { ICONS } from "/panels/icons.js";
import { make } from "/panels/fields.js";

const GROUPS = {
  "Fly": ["Hover", "Fly a route", "Land", "Land on hills", "Mixed landscape", "Start tilted", "Turn on the spot", "Spinning top"],
  "Break motors": ["Lose one motor", "Lose two opposite", "Lose one side", "Lose every motor"],
  "Recover": ["Recover from one", "Recover from two", "Recover on a route", "Recover in wind", "Land on two motors"],
  "Wind and wear": ["Calm day", "Windy day", "Sudden gust", "One weak motor", "Wear out"],
};
const PAGES = ["Scenarios", "View", "Accessibility", "Help"];

export function createMenu({ root, button, name, help }, { useScenario, reset, switches, views }) {
  const tabs = {};
  const panes = {};
  const scenarios = {};
  const refreshers = [];
  let page = PAGES[0];
  const side = make("div", { className: "menu-tabs", role: "tablist", ariaLabel: "Menu" });
  const body = make("div", { className: "menu-body" });

  const toggle = ({ label, keys, get, set }) => {
    const control = make("button", { type: "button", className: "menu-row" }, make("span", { textContent: label }));
    control.setAttribute("role", "switch");
    if (keys) control.append(make("kbd", { textContent: keys }));
    control.append(make("i", { className: "knob" }));
    control.onclick = () => { set(!get()); refresh(); };
    refreshers.push(() => control.setAttribute("aria-checked", Boolean(get())));
    return control;
  };
  const action = ({ label, keys, run }) => {
    const control = make("button", { type: "button", className: "menu-row", onclick: () => { root.hidePopover(); run(); } }, make("span", { textContent: label }));
    if (keys) control.append(make("kbd", { textContent: keys }));
    return control;
  };
  const refresh = () => refreshers.forEach((update) => update());

  function turnTo(next, focus = false) {
    page = next;
    PAGES.forEach((title) => {
      tabs[title].setAttribute("aria-selected", title === page);
      tabs[title].tabIndex = title === page ? 0 : -1;
      panes[title].hidden = title !== page;
    });
    body.scrollTop = 0;
    if (focus) tabs[page].focus();
  }

  PAGES.forEach((title) => {
    const tab = make("button", { type: "button", id: `menu-${title}`, textContent: title, onclick: () => turnTo(title) });
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-controls", `pane-${title}`);
    const pane = make("div", { id: `pane-${title}` });
    pane.setAttribute("role", "tabpanel");
    pane.setAttribute("aria-labelledby", tab.id);
    tabs[title] = tab;
    panes[title] = pane;
    side.append(tab);
    body.append(pane);
  });
  const restart = (make("button", { type: "button", className: "menu-reset", textContent: "Reset flight", onclick: () => { root.hidePopover(); reset(); } }));
  root.replaceChildren(side, body, restart);
  panes.View.append(...views.map(action), ...switches.view.map(toggle));
  panes.Accessibility.append(
    make("section", {}, make("h3", { textContent: "Reading" }), ...switches.comfort.map(toggle)),
    make("section", {}, make("h3", { textContent: "Effects" }), ...switches.effects.map(toggle)),
  );
  panes.Help.append(help.content.cloneNode(true));

  side.onkeydown = (event) => {
    const way = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!way || !event.target.matches("[role=tab]")) return;
    event.preventDefault();
    turnTo(PAGES[(PAGES.indexOf(page) + way + PAGES.length) % PAGES.length], true);
  };
  root.addEventListener("beforetoggle", (event) => {
    if (event.newState === "open") refresh();
  });
  root.addEventListener("toggle", (event) => {
    const open = event.newState === "open";
    button.setAttribute("aria-expanded", open);
    if (open) tabs[page].focus({ preventScroll: true });
  });
  button.insertAdjacentHTML("afterbegin", ICONS.menu);
  turnTo(page);

  return {
    get open() { return root.matches(":popover-open"); },
    close() { if (root.matches(":popover-open")) root.hidePopover(); },
    show(title) {
      turnTo(title);
      if (!root.matches(":popover-open")) root.showPopover();
      else tabs[title].focus();
    },
    fill(names) {
      const known = Object.values(GROUPS).flat();
      const rest = names.filter((title) => !known.includes(title));
      const groups = [...Object.entries(GROUPS), ...(rest.length ? [["Other", rest]] : [])];
      panes.Scenarios.replaceChildren(...groups.map(([title, members]) => {
        const buttons = members.filter((member) => names.includes(member)).map((member) => {
          scenarios[member] = make("button", { type: "button", className: "menu-row", textContent: member, onclick: () => { root.hidePopover(); useScenario(member); } });
          return scenarios[member];
        });
        return make("section", {}, make("h3", { textContent: title }), ...buttons);
      }));
    },
    current(title) {
      name.textContent = title;
      button.setAttribute("aria-label", `Menu, ${title}`);
      Object.entries(scenarios).forEach(([member, control]) => control.setAttribute("aria-current", member === title));
    },
  };
}
