import { MOTOR_NAMES } from "/scene/drone.js";
import { ICONS, PICTURES } from "/panels/icons.js";
import { createPicker } from "/panels/motors.js";

export const MOTOR_KEYS = ["front_right", "front_left", "back_left", "back_right"];
const ON_SCREEN = [1, 0, 2, 3];
const AXES = [["Side", "var(--axis-x)"], ["Forward", "var(--axis-y)"], ["Height", "var(--axis-z)"]];
const START = ["start_side", "start_forward", "height"];
const WEARS = ON_SCREEN.map((motor) => `${MOTOR_KEYS[motor]}_wear`);

export const GROUPS = {
  drone: { name: "Drone", icon: "drone", tone: "var(--tone-drone)" },
  motors: { name: "Motors", icon: "motors", tone: "var(--tone-motors)" },
  pilot: { name: "Pilot", icon: "pilot", tone: "var(--tone-pilot)" },
  route: { name: "Route", icon: "route", tone: "var(--tone-route)" },
  wind: { name: "Wind", icon: "wind", tone: "var(--tone-wind)" },
  wear: { name: "Wear", icon: "wear", tone: "var(--tone-wear)" },
  look: { name: "Look", icon: "look", tone: "var(--tone-look)" },
};
export const groupOf = (kind) => ({ motor: "motors", area: "route" })[kind] || kind;

const SHEETS = {
  drone: [["Start", ["start", "lean_side", "lean_forward", "spin"]], ["Body", ["mass", "size", "front", "air"]]],
  motors: [["Motors that break", ["picker"]], ["Break times", ON_SCREEN.map((motor) => `${MOTOR_KEYS[motor]}_time`)], ["Motors and propellers", ["lift", "airflow", "delay"]]],
  pilot: [
    ["Flying", ["tiles", ...ON_SCREEN.map((motor) => MOTOR_KEYS[motor]), "notice", "duration"]],
    ["Sensors and delay", ["control_delay", "sensor_error"]],
  ],
  wind: [["Wind", ["wind", "wind_way", "gustiness", "wind_seed"]], ["Sudden gust", ["sudden", "sudden_time"]]],
  wear: [["Wear", ["wear_speed", "quits", "luck"]], ["Wear at the start", WEARS]],
  route: [["Route", ["areas"]]],
  look: [["Look", ["accent", "size_drawn"]]],
};

const SHORT = {
  facing: "Faces", lean_side: "Lean sideways", lean_forward: "Lean forward", spin: "Spin", size: "Size", front: "Front weight",
  wind: "Speed, 10 m up", wind_way: "Blows toward", sudden: "Extra speed", sudden_time: "Starts at", gustiness: "Natural gusts",
  wind_seed: "Gust pattern", air: "Air resistance", airflow: "Airflow effects", wear_speed: "Wear speed", lift: "Strength, each", told: "If a motor breaks", notice: "Time to notice", goal: "Goal",
  duration: "Flight length", mode: "Control",
  ...Object.fromEntries(MOTOR_KEYS.flatMap((key, motor) => [[`${key}_wear`, MOTOR_NAMES[motor]], [`${key}_time`, MOTOR_NAMES[motor]], [key, `${MOTOR_NAMES[motor]} power`]])),
};
const TILES = {
  mode: { Autopilot: ["Autopilot", "Flies itself"], "Fixed power": ["Manual", "You set each motor's power, and nothing corrects it"] },
  goal: { "Stay in the air": ["Stay up", "Fly the route, then hold the last place"], Land: ["Land", "Fly the route, then land"] },
  facing: { "Where it flies": ["Route", "The front turns toward the next area"], "Straight ahead": ["Forward", "The front always points forward"] },
  told: { "Not told": ["Unaware", "The autopilot doesn't know a motor broke"], "Told which motor": ["Told", "The recovery autopilot takes over"] },
};
const HELP = {
  size: "Motor to opposite motor", facing: "Which way the front points", lean_side: "Right is positive", lean_forward: "Forward is positive", spin: "Counterclockwise is positive", wind_way: "0° is forward, 90° is right",
  wear_speed: "Counts until a motor fails", front: "50% is balanced", told: "Told: the recovery autopilot takes over",
};
const UNITS = { "hours per second": "h/s", "g of lift": "g", "m/s extra": "m/s", "× normal": "×", "× typical": "×" };

export function make(tag, properties, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

function tidy(value, step) {
  return Number((Math.round(value / step) * step).toFixed((String(step).split(".")[1] || "").length));
}

export function createPanels({ items, title, search, fields, groups, details }, app) {
  let settings = {};
  let refreshers = [];
  let shown = "";
  let nextId = 0;
  const closed = new Set();
  const folded = new Set(["motors"]);
  let shownChoice = "";
  const picker = createPicker(make, (motor) => app.toggleMotor(motor));
  const values = () => app.values;
  const live = (node) => { node.dataset.live = ""; return node; };
  const lock = make("button", { className: "lock", type: "button", innerHTML: ICONS.lock, ariaLabel: "Stop to edit", onclick: () => app.stop() }, make("span", { textContent: "Stop to edit" }));
  lock.dataset.tip = "Settings are locked during a flight";
  lock.dataset.keys = "Esc";
  search.after(lock);

  function number({ low, high, step, unit = "", wraps, axis, name, get, set }) {
    const input = make("input", { type: "number", min: low, max: high, step: "any", id: `field-${nextId++}` });
    if (name) input.setAttribute("aria-label", name);
    const box = make("div", { className: axis ? "number axis" : "number" }, input);
    if (axis) box.style.setProperty("--axis", axis);
    if (unit) box.append(make("span", { textContent: UNITS[unit] || unit }));
    const keep = (value) => Math.min(high, Math.max(low, tidy(wraps ? ((value % 360) + 360) % 360 : value, step)));
    let grab = null;
    input.onpointerdown = (event) => {
      if (event.button !== 0 || document.activeElement === input) return;
      event.preventDefault();
      grab = { x: event.clientX, from: get(), moved: false };
      input.setPointerCapture(event.pointerId);
    };
    input.onpointermove = (event) => {
      if (!grab) return;
      const across = event.clientX - grab.x;
      if (!grab.moved && Math.abs(across) < 3) return;
      grab.moved = true;
      set(keep(grab.from + (across / Math.max(120, box.clientWidth)) * (high - low) * (axis ? 0.35 : 1)), true);
    };
    input.onpointerup = () => {
      const done = grab;
      grab = null;
      if (!done) return;
      if (done.moved) app.settle();
      else { input.focus(); input.select(); }
    };
    input.onpointercancel = () => { if (grab?.moved) app.settle(); grab = null; };
    input.onchange = () => {
      if (input.value === "") refresh();
      else { set(keep(Number(input.value)), false); input.value = get(); }
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") input.blur();
      if (event.key === "Escape") { input.value = get(); input.blur(); event.stopPropagation(); }
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        set(keep(get() + (event.key === "ArrowUp" ? step : -step)), false);
        input.value = get();
      }
    };
    refreshers.push(() => {
      if (document.activeElement !== input) input.value = get();
      box.style.setProperty("--share", (get() - low) / (high - low));
    });
    return { box, input };
  }

  function row(label, control, { target, back, visible, help } = {}) {
    const name = target ? make("label", { htmlFor: target.id, textContent: label }) : make("span", { className: "label", textContent: label });
    if (help && help !== label) name.dataset.tip = help;
    const undo = back ? make("button", { className: "icon small back", type: "button", innerHTML: ICONS.back, onclick: back.run }) : make("span");
    if (back) {
      undo.setAttribute("aria-label", `${label}: back to ${back.text}`);
      undo.dataset.tip = `Back to ${back.text}`;
    }
    const node = make("div", { className: "row" }, name, control, undo);
    refreshers.push(() => {
      if (visible) node.hidden = !visible();
      if (back) undo.style.visibility = back.needed() ? "visible" : "hidden";
    });
    return node;
  }

  function inUse(setting) {
    const [key, needed] = setting.only_when;
    const above = setting.only_above_zero;
    return (!key || (values()[key] === needed && inUse(settings[key]))) &&
      (!above.length || above.some((name) => values()[name] > 0 && inUse(settings[name])));
  }

  function setting(key, label = SHORT[key] || settings[key].label) {
    const item = settings[key];
    const back = { text: item.default + (item.unit ? ` ${item.unit}` : ""), needed: () => values()[key] !== item.default, run: () => app.set({ [key]: item.default }) };
    const options = { back, visible: () => inUse(item), help: HELP[key] || item.label };
    if (item.type === "slider") {
      const { box, input } = number({ ...item, get: () => values()[key], set: (value, dragging) => app.set({ [key]: value }, dragging) });
      return row(label, box, { ...options, target: input });
    }
    const motor = MOTOR_KEYS.findIndex((name) => key === `${name}_state`);
    const choose = (option) => (motor < 0 ? app.set({ [key]: option }) : app.setMotors([motor], option === "Breaks"));
    options.back.run = () => choose(item.default);
    const buttons = item.options.map((option) => make("button", { textContent: option, onclick: () => choose(option) }));
    refreshers.push(() => buttons.forEach((button, index) => button.setAttribute("aria-pressed", item.options[index] === values()[key])));
    const group = make("div", { className: "switch" }, ...buttons);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", item.label);
    const node = row(label, group, options);
    if (motor >= 0) node.dataset.live = "";
    return node;
  }

  function tiles(key) {
    const item = settings[key];
    const buttons = item.options.map((option) => {
      const [name, help] = TILES[key][option];
      const button = make("button", { className: "tile", type: "button", innerHTML: PICTURES[option], onclick: () => app.set({ [key]: option }) }, make("span", { textContent: name }));
      button.dataset.tip = help;
      refreshers.push(() => button.setAttribute("aria-pressed", values()[key] === option));
      return button;
    });
    const group = make("div", { className: "tiles" }, make("span", { className: "label", textContent: SHORT[key] }), ...buttons);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", item.label);
    refreshers.push(() => { group.hidden = !inUse(item); });
    return group;
  }

  function vector(label, limits, get, set, back) {
    const cells = AXES.map(([name, color], axis) => number({
      ...limits[axis], unit: "", axis: color, name: `${label} ${name.toLowerCase()}, meters`,
      get: () => get()[axis], set: (value, dragging) => set(get().map((old, index) => (index === axis ? value : old)), dragging),
    }).box);
    cells.forEach((cell, axis) => { cell.dataset.tip = `${AXES[axis][0]}, in meters`; });
    return row(label, make("div", { className: "vector" }, ...cells), { back, help: "Side, forward and height, in meters" });
  }

  const special = {
    tiles: () => make("div", { className: "tile-grid" }, ...Object.keys(TILES).map(tiles)),
    start: () => vector("Location", START.map((key) => settings[key]), () => START.map((key) => values()[key]),
      (spot, dragging) => app.set(Object.fromEntries(START.map((key, axis) => [key, spot[axis]])), dragging),
      { text: "0, 0, 10", needed: () => START.some((key) => values()[key] !== settings[key].default), run: () => app.set(Object.fromEntries(START.map((key) => [key, settings[key].default]))) }),
    picker: () => {
      const all = (state) => () => app.setMotors([0, 1, 2, 3], state === "Breaks");
      const [repair, destroy] = [make("button", { textContent: "Repair all", onclick: all("Works") }), make("button", { textContent: "Break all", onclick: all("Breaks") })];
      refreshers.push(() => {
        const broken = MOTOR_KEYS.filter((key) => values()[`${key}_state`] === "Breaks").length;
        [repair.disabled, destroy.disabled] = [!app.locked() && broken === 0, !app.locked() && broken === 4];
      });
      return make("div", {}, picker.element, live(make("div", { className: "actions" }, repair, destroy)));
    },
    accent: () => {
      const swatches = Object.entries(app.accents).map(([name, color]) => {
        const button = make("button", { type: "button", onclick: () => app.setLook({ accent: name }) });
        button.style.setProperty("--swatch", color);
        button.setAttribute("aria-label", `${name} accents`);
        button.dataset.tip = name;
        refreshers.push(() => button.setAttribute("aria-pressed", app.look.accent === name));
        return button;
      });
      return live(row("Accent color", make("div", { className: "swatches" }, ...swatches)));
    },
    size_drawn: () => {
      const { box, input } = number({ low: 1, high: 8, step: 0.5, unit: "× real size", get: () => app.look.size, set: (size) => app.setLook({ size }) });
      return live(row("Drawn size", box, { target: input, help: "Only changes the picture, not the physics", back: { text: "3", needed: () => app.look.size !== 3, run: () => app.setLook({ size: 3 }) } }));
    },
    areas: () => {
      const route = values().route;
      const text = values().mode === "Fixed power" ? "Manual control ignores the route. Switch the pilot to Autopilot to fly it."
        : route.length ? "The drone flies through the areas in order, then stays at the last one." : "No areas yet, so the drone holds its starting place.";
      return make("div", {}, make("p", { className: "message", textContent: text }),
        make("div", { className: "actions" }, make("button", { textContent: "Add area", onclick: () => app.setTool("area"), disabled: route.length >= settings.route.most }),
          make("button", { textContent: "Clear route", onclick: () => app.set({ route: [] }), disabled: !route.length })));
    },
  };

  function motorSheet(motor) {
    const key = MOTOR_KEYS[motor];
    return [
      ["Motor", [() => setting(`${key}_state`, "Status"), () => setting(`${key}_time`, "Breaks at"), () => setting(`${key}_wear`, "Wear at the start"), () => setting(key, "Manual power")]],
    ];
  }

  function areaSheet(index) {
    const limits = settings.route.limits.map(([low, high]) => ({ low, high, step: 0.1 }));
    const get = () => values().route[index] || [0, 0, 1, 1];
    const change = (area, dragging) => app.set({ route: values().route.map((old, at) => (at === index ? area : old)) }, dragging);
    return [["Area", [
      () => vector("Location", limits, get, (spot, dragging) => change([...spot, get()[3]], dragging)),
      () => {
        const { box, input } = number({ ...limits[3], unit: "m", get: () => get()[3], set: (radius, dragging) => change([...get().slice(0, 3), radius], dragging) });
        return row("Radius", box, { target: input, help: "The drone moves on once it is inside, within 1 m of the height" });
      },
      () => make("div", { className: "actions" },
        make("button", { textContent: "Earlier", disabled: index === 0, onclick: () => app.reorderArea(index, index - 1) }),
        make("button", { textContent: "Later", disabled: index >= values().route.length - 1, onclick: () => app.reorderArea(index, index + 1) }),
        make("button", { textContent: "Delete area", onclick: () => app.removeArea(index) })),
    ]]];
  }

  function found(query) {
    const words = query.toLowerCase().split(/\s+/);
    const hits = Object.values(settings).filter((item) => item.type !== "areas" && words.every((word) => `${item.label} ${SHORT[item.key] || ""} ${item.group}`.toLowerCase().includes(word)));
    const groups = new Map();
    hits.forEach((item) => groups.set(item.group, [...(groups.get(item.group) || []), () => setting(item.key, item.label)]));
    return [...groups];
  }

  function outline() {
    const { kind, index } = app.selected;
    const now = values();
    if (kind === "motor" && shownChoice !== `${kind} ${index}`) folded.delete("motors");
    const focused = items.contains(document.activeElement);
    const entry = (group, text, target, note, children) => {
      const { icon, tone } = GROUPS[group];
      const button = make("button", { className: "item", type: "button", onclick: () => app.select(target) }, make("span", { className: "glyph", innerHTML: ICONS[target.kind === "area" ? "area" : icon] }), make("span", { className: "text", textContent: text }));
      if (note) button.append(make("small", { textContent: note }));
      button.setAttribute("aria-pressed", kind === target.kind && index === target.index);
      const row = make("div", { className: target.index === undefined ? "branch" : "branch child" });
      row.style.setProperty("--tone", tone);
      if (children?.length) {
        const twist = make("button", { className: "icon twist", type: "button", innerHTML: ICONS.down, onclick: () => { if (!folded.delete(group)) folded.add(group); outline(); } });
        twist.setAttribute("aria-expanded", !folded.has(group));
        twist.setAttribute("aria-label", `${text} list`);
        row.append(twist);
      }
      row.append(button);
      return [row, ...(folded.has(group) ? [] : children || [])];
    };
    const state = (motor) => {
      if (now[`${MOTOR_KEYS[motor]}_state`] === "Breaks") return `Breaks at ${now[`${MOTOR_KEYS[motor]}_time`]} s`;
      return now[`${MOTOR_KEYS[motor]}_wear`] ? `${now[`${MOTOR_KEYS[motor]}_wear`]}% worn` : "";
    };
    const broken = MOTOR_KEYS.filter((key) => now[`${key}_state`] === "Breaks").length;
    items.replaceChildren(
      ...entry("drone", "Drone", { kind: "drone" }, `${now.mass} kg`),
      ...entry("motors", "Motors", { kind: "motors" }, broken ? `${broken} of 4 break` : "All work", ON_SCREEN.flatMap((motor) => entry("motors", MOTOR_NAMES[motor], { kind: "motor", index: motor }, state(motor)))),
      ...entry("pilot", "Pilot", { kind: "pilot" }, now.mode === "Fixed power" ? "Manual" : now.told === "Told which motor" ? "Recovery autopilot" : "Autopilot"),
      ...entry("route", "Route", { kind: "route" }, now.route.length ? `${now.route.length} area${now.route.length > 1 ? "s" : ""}` : "Hold place", now.route.flatMap((area, at) => entry("route", `Area ${at + 1}`, { kind: "area", index: at }, `${area[2]} m high`))),
      ...entry("wind", "Wind", { kind: "wind" }, now.wind || now.sudden ? `${now.wind} m/s${now.sudden ? " and a gust" : ""}` : "Off"),
      ...entry("wear", "Wear", { kind: "wear" }, now.wear_speed ? `${now.wear_speed} h/s` : "Off"),
      ...entry("look", "Look", { kind: "look" }, app.look.accent),
    );
    const chosen = `${kind} ${index}`;
    if (shownChoice !== chosen) showInList(items.querySelector('.item[aria-pressed="true"]'));
    shownChoice = chosen;
    if (focused) items.querySelector('.item[aria-pressed="true"]')?.focus({ preventScroll: true });
    marks();
  }

  function showInList(button) {
    if (!button) return;
    const [list, box] = [items.getBoundingClientRect(), button.getBoundingClientRect()];
    if (box.top < list.top) items.scrollTop += box.top - list.top - 4;
    if (box.bottom > list.bottom) items.scrollTop += box.bottom - list.bottom + 4;
  }

  function marks() {
    const now = values();
    const broken = MOTOR_KEYS.some((key) => now[`${key}_state`] === "Breaks");
    const active = { wind: now.wind || now.sudden, wear: now.wear_speed, motors: broken, route: now.route.length };
    [...groups.children].forEach((button) => {
      const { group } = button.dataset;
      button.setAttribute("aria-pressed", app.sideOpen() && groupOf(app.selected.kind) === group);
      button.classList.toggle("active", Boolean(active[group]));
    });
  }

  function refresh() {
    const { kind, index } = app.selected;
    const query = search.value.trim();
    const key = JSON.stringify([kind, index, query, ["area", "route"].includes(kind) && [values().route.length, values().mode]]);
    outline();
    if (key !== shown) {
      shown = key;
      refreshers = [];
      const names = { motor: `${MOTOR_NAMES[index]} motor`, area: `Area ${index + 1}` };
      const { name: groupName, icon, tone } = GROUPS[groupOf(kind)];
      details.style.setProperty("--tone", tone);
      title.replaceChildren(make("span", { className: "glyph", innerHTML: ICONS[kind === "area" ? "area" : icon] }), query ? "Results" : names[kind] || groupName);
      const sheet = query ? found(query) : kind === "motor" ? motorSheet(index) : kind === "area" ? areaSheet(index) : SHEETS[kind];
      const sections = sheet.map(([name, rows]) => {
        const section = make("details", { open: !closed.has(name) }, make("summary", { innerHTML: ICONS.down }, name),
          ...rows.map((entry) => (typeof entry === "function" ? entry() : special[entry] ? special[entry]() : setting(entry))));
        section.ontoggle = () => (section.open ? closed.delete(name) : closed.add(name));
        return section;
      });
      fields.replaceChildren(...(sections.length ? sections : [make("p", { className: "message", textContent: "No setting has that name. Try a word like wind, mass or delay." })]));
      fields.scrollTop = 0;
    }
    refreshers.forEach((update) => update());
    const locked = app.locked();
    lock.hidden = !locked || kind === "look";
    search.hidden = !lock.hidden;
    fields.querySelectorAll("details").forEach((section) => { section.hidden = [...section.children].slice(1).every((node) => node.hidden); });
    fields.querySelectorAll(".row, .actions, .tiles").forEach((node) => { node.inert = locked && !("live" in node.dataset); });
  }

  groups.replaceChildren(...Object.entries(GROUPS).map(([group, { name, icon, tone }]) => {
    const button = make("button", { className: "icon", type: "button", innerHTML: ICONS[icon], onclick: () => app.openGroup(group) });
    button.dataset.group = group;
    button.dataset.tip = name;
    button.setAttribute("aria-label", name);
    button.style.setProperty("--tone", tone);
    return button;
  }));

  search.oninput = refresh;
  search.onkeydown = (event) => { if (event.key === "Escape") { search.value = ""; refresh(); event.stopPropagation(); } };

  return {
    setup(list) { settings = Object.fromEntries(list.map((item) => [item.key, item])); },
    refresh,
    marks,
    picture: (state) => picker.update(state),
    clearSearch() { search.value = ""; },
  };
}
