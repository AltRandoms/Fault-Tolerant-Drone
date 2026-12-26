import { MOTOR_NAMES } from "/scene/drone.js";
import { createFields, make } from "/panels/fields.js";
import { ICONS, PICTURES, SHAPES } from "/panels/icons.js";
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
  ground: { name: "Terrain", icon: "ground", tone: "var(--tone-ground)" },
  wind: { name: "Wind", icon: "wind", tone: "var(--tone-wind)" },
  wear: { name: "Wear", icon: "wear", tone: "var(--tone-wear)" },
  look: { name: "Look", icon: "look", tone: "var(--tone-look)" },
};
export const groupOf = (kind) => ({ motor: "motors", area: "route", piece: "ground" })[kind] || kind;

const SHEETS = {
  drone: [["Start", ["start", "lean_side", "lean_forward", "spin"]], ["Body", ["mass", "size", "front", "air"]]],
  motors: [["Motors that break", ["picker"]], ["Break times", ON_SCREEN.map((motor) => `${MOTOR_KEYS[motor]}_time`)], ["Motors and propellers", ["lift", "airflow", "delay"]]],
  pilot: [
    ["Flying", ["tiles", ...ON_SCREEN.map((motor) => MOTOR_KEYS[motor]), "notice", "duration"]],
    ["Sensors and delay", ["control_delay", "sensor_error"]],
  ],
  ground: [["Terrain", ["ground_tiles", "ground_height", "ground_size", "ground_seed", "ground_note"]], ["Added by hand", ["pieces"]]],
  wind: [["Wind", ["wind", "wind_way", "gustiness", "wind_seed"]], ["Sudden gust", ["sudden", "sudden_time"]]],
  wear: [["Wear", ["wear_speed", "quits", "luck"]], ["Wear at the start", WEARS]],
  route: [["Route", ["areas"]]],
  look: [["Look", ["accent", "size_drawn"]]],
};

const SHORT = {
  facing: "Faces", lean_side: "Lean sideways", lean_forward: "Lean forward", spin: "Spin", size: "Size", front: "Front weight",
  wind: "Speed, 10 m up", wind_way: "Blows toward", sudden: "Extra speed", sudden_time: "Starts at", gustiness: "Natural gusts",
  wind_seed: "Gust pattern", air: "Air resistance", airflow: "Airflow effects", wear_speed: "Wear speed", lift: "Strength, each", told: "If a motor breaks", notice: "Time to notice", goal: "Goal",
  ground: "Shape", ground_height: "Height range", ground_size: "Spacing", ground_seed: "Seed",
  duration: "Flight length", mode: "Control",
  ...Object.fromEntries(MOTOR_KEYS.flatMap((key, motor) => [[`${key}_wear`, MOTOR_NAMES[motor]], [`${key}_time`, MOTOR_NAMES[motor]], [key, `${MOTOR_NAMES[motor]} power`]])),
};
const TILES = {
  mode: { Autopilot: ["Autopilot", "Flies itself"], "Fixed power": ["Manual", "You set each motor's power, and nothing corrects it"] },
  goal: { "Stay in the air": ["Stay up", "Fly the route, then hold the last place"], Land: ["Land", "Fly the route, then land"] },
  facing: { "Where it flies": ["Route", "The front turns toward the next area"], "Straight ahead": ["Forward", "The front always points forward"] },
  ground: { Flat: ["Flat", "Level ground everywhere"], Hills: ["Hills", "Wide, round hills"], Ridges: ["Ridges", "Long crests with valleys between them"], Rough: ["Rough", "Hills covered in smaller bumps"], Cliffs: ["Cliffs", "Level steps with sheer sides"], Mixed: ["Mixed", "Flat ground, hills, ridges, rough ground and cliffs together"] },
  told: { "Not told": ["Unaware", "The autopilot doesn't know a motor broke"], "Told which motor": ["Told", "The recovery autopilot takes over"] },
};
const HELP = {
  ground_height: "From the lowest to the highest point of the arena", ground_size: "About how far apart the hills or steps are", ground_seed: "The same number always gives the same terrain",
  size: "Motor to opposite motor", facing: "Which way the front points", lean_side: "Right is positive", lean_forward: "Forward is positive", spin: "Counterclockwise is positive", wind_way: "0° is forward, 90° is right",
  wear_speed: "Counts until a motor fails", front: "50% is balanced", told: "Told: the recovery autopilot takes over",
};
export function createPanels({ items, title, search, fields, groups, details }, app) {
  let settings = {};
  let shown = "";
  const closed = new Set();
  const folded = new Set(["motors"]);
  let shownChoice = "";
  const picker = createPicker(make, (motor) => app.toggleMotor(motor));
  const values = () => app.values;
  const kit = createFields(() => app.settle());
  const { number, row } = kit;
  const live = (node) => { node.dataset.live = ""; return node; };
  const lock = make("button", { className: "lock", type: "button", innerHTML: ICONS.lock, ariaLabel: "Stop to edit", onclick: () => app.stop() }, make("span", { textContent: "Stop to edit" }));
  lock.dataset.tip = "Settings are locked during a flight";
  lock.dataset.keys = "Esc";
  search.after(lock);

  function inUse(setting) {
    const [key, needed] = setting.only_when;
    const above = setting.only_above_zero;
    const [other, unwanted] = setting.not_when;
    return (!key || (values()[key] === needed && inUse(settings[key]))) && (!other || values()[other] !== unwanted) &&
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
    kit.watch(() => buttons.forEach((button, index) => button.setAttribute("aria-pressed", item.options[index] === values()[key])));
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
      kit.watch(() => button.setAttribute("aria-pressed", values()[key] === option));
      return button;
    });
    const group = make("div", { className: "tiles" }, make("span", { className: "label", textContent: SHORT[key] }), ...buttons);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", item.label);
    kit.watch(() => { group.hidden = !inUse(item); });
    return group;
  }

  function vector(label, limits, get, set, back) {
    const cells = AXES.map(([name, color], axis) => number({
      ...limits[axis], unit: "", axis: color, name: `${label} ${name.toLowerCase()}, meters`,
      get: () => get()[axis], set: (value, dragging) => set(get().map((old, index) => (index === axis ? value : old)), dragging),
    }).box);
    cells.forEach((cell, axis) => { cell.dataset.tip = `${AXES[axis][0]}, in meters`; });
    return row(label, make("div", { className: "vector" }, ...cells), { back, help: "Side, forward, and height above the ground below, in meters" });
  }

  const special = {
    tiles: () => make("div", { className: "tile-grid" }, ...["mode", "goal", "facing", "told"].map(tiles)),
    start: () => vector("Location", START.map((key) => settings[key]), () => START.map((key) => values()[key]),
      (spot, dragging) => app.set(Object.fromEntries(START.map((key, axis) => [key, spot[axis]])), dragging),
      { text: "0, 0, 10", needed: () => START.some((key) => values()[key] !== settings[key].default), run: () => app.set(Object.fromEntries(START.map((key) => [key, settings[key].default]))) }),
    picker: () => {
      const all = (state) => () => app.setMotors([0, 1, 2, 3], state === "Breaks");
      const [repair, destroy] = [make("button", { textContent: "Repair all", onclick: all("Works") }), make("button", { textContent: "Break all", onclick: all("Breaks") })];
      kit.watch(() => {
        const broken = MOTOR_KEYS.filter((key) => values()[`${key}_state`] === "Breaks").length;
        [repair.disabled, destroy.disabled] = [!app.locked() && broken === 0, !app.locked() && broken === 4];
      });
      return make("div", {}, picker.element, live(make("div", { className: "actions" }, repair, destroy)));
    },
    ground_tiles: () => make("div", { className: "tile-grid lands" }, tiles("ground")),
    ground_note: () => {
      const words = make("p", { className: "message steep" });
      const share = make("span", {});
      words.setAttribute("role", "status");
      words.append(share, make("br", {}), make("i", { ariaHidden: true }), "Striped slopes are too steep.");
      const again = make("div", { className: "actions" }, make("button", { textContent: "New terrain", onclick: () => app.set({ ground_seed: Math.floor(Math.random() * (settings.ground_seed.high + 1)) }) }));
      kit.watch(() => {
        [again.hidden, words.hidden] = [values().ground === "Flat", values().ground === "Flat" && !values().ground_pieces.length];
        share.textContent = `${Math.round(app.gentle * 100)}% of the arena is gentle enough to land on. `;
      });
      return make("div", {}, again, words);
    },
    pieces: () => {
      const words = make("p", { className: "message" });
      const [add, clear] = [make("button", { textContent: "Add shapes", onclick: () => app.setTool("ground") }), make("button", { textContent: "Remove all", onclick: () => app.set({ ground_pieces: [] }) })];
      kit.watch(() => {
        const { length } = values().ground_pieces;
        words.textContent = length ? `${length} of ${settings.ground_pieces.most} shapes. They sit on top of the terrain above.` : "Place hills, ridges, cliffs and flat spots yourself.";
        [add.disabled, clear.disabled] = [length >= settings.ground_pieces.most, !length];
      });
      return make("div", {}, words, make("div", { className: "actions" }, add, clear));
    },
    accent: () => {
      const swatches = Object.entries(app.accents).map(([name, color]) => {
        const button = make("button", { type: "button", onclick: () => app.setLook({ accent: name }) });
        button.style.setProperty("--swatch", color);
        button.setAttribute("aria-label", `${name} accents`);
        button.dataset.tip = name;
        kit.watch(() => button.setAttribute("aria-pressed", app.look.accent === name));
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
      () => vector("Location", limits, () => get().slice(0, 3), (spot, dragging) => change([...spot, get()[3]], dragging)),
      () => {
        const { box, input } = number({ ...limits[3], unit: "m", get: () => get()[3], set: (radius, dragging) => change([...get().slice(0, 3), radius], dragging) });
        return row("Radius", box, { target: input, help: "The drone moves on once it is inside, within 1 m of the height" });
      },
      () => {
        const words = make("p", { className: "message warned" });
        const steep = make("div", {}, words, make("div", { className: "actions" }, make("button", { textContent: "Flatten the ground below", onclick: () => app.flattenBelow(get()) })));
        kit.watch(() => {
          const slope = app.steepBelow(get());
          steep.hidden = slope <= app.steepest;
          words.textContent = `The ground below is ${slope.toFixed(0)}° steep. The drone can only land on ${app.steepest.toFixed(0)}° or less.`;
        });
        return steep;
      },
      () => make("div", { className: "actions" },
        make("button", { textContent: "Earlier", disabled: index === 0, onclick: () => app.reorderArea(index, index - 1) }),
        make("button", { textContent: "Later", disabled: index >= values().route.length - 1, onclick: () => app.reorderArea(index, index + 1) }),
        make("button", { textContent: "Delete area", onclick: () => app.removeArea(index) })),
    ]]];
  }

  function pieceSheet(index) {
    const [sides, forwards, sizes, heights] = settings.ground_pieces.limits.map(([low, high]) => ({ low, high, step: 0.1 }));
    const get = () => values().ground_pieces[index] || ["Hill", 0, 0, 6, 3, 0];
    const change = (at, value, dragging) => app.changePiece(index, get().map((old, place) => (place === at ? value : old)), dragging);
    const field = (name, at, limits, help) => {
      const { box, input } = number({ ...limits, get: () => get()[at], set: (value, dragging) => change(at, value, dragging) });
      return row(name, box, { target: input, help });
    };
    const kind = get()[0];
    const directed = ["Ridge", "Cliff"].includes(kind);
    const shapes = make("div", { className: "tiles" }, make("span", { className: "label", textContent: "Shape" }), ...settings.ground_pieces.options.map((option) => {
      const button = make("button", { className: "tile", type: "button", innerHTML: SHAPES[option], onclick: () => change(0, option, false) }, make("span", { textContent: option }));
      button.setAttribute("aria-pressed", kind === option);
      return button;
    }));
    shapes.setAttribute("role", "group");
    shapes.setAttribute("aria-label", "Shape");
    return [["Shape", [
      () => make("div", { className: "tile-grid lands" }, shapes),
      () => row("Location", make("div", { className: "vector two" }, ...[[1, sides], [2, forwards]].map(([at, limits], axis) => number({ ...limits, axis: AXES[axis][1], name: `Location ${AXES[axis][0].toLowerCase()}, meters`, get: () => get()[at], set: (value, dragging) => change(at, value, dragging) }).box)), { help: "Side and forward, in meters" }),
      () => field(kind === "Ridge" ? "Half length" : "Radius", 3, { ...sizes, unit: "m" }, "From its middle to its edge"),
      ...(kind === "Flat" ? [] : [() => field(kind === "Dip" ? "Depth" : "Height", 4, { ...heights, unit: "m" }, "Compared with the ground around it")]),
      ...(directed ? [() => field("Direction", 5, { low: 0, high: 355, step: 5, unit: "°", wraps: true }, kind === "Cliff" ? "The way the sheer side faces. 0° is forward, 90° is right" : "The way the crest runs. 0° is forward, 90° is right")] : []),
      () => make("div", { className: "actions" },
        make("button", { textContent: "Copy", onclick: () => app.copyPiece(index) }),
        make("button", { textContent: "Delete shape", onclick: () => app.removePiece(index) })),
    ]]];
  }

  const KINDS = { state: "status", time: "breaks at", wear: "wear" };
  function naming({ key }) {
    const motor = MOTOR_KEYS.findIndex((name) => key.startsWith(`${name}_`));
    return motor < 0 ? SHORT[key] : `${MOTOR_NAMES[motor]}, ${KINDS[key.slice(MOTOR_KEYS[motor].length + 1)]}`;
  }

  function found(query) {
    const words = query.toLowerCase().split(/\s+/);
    const hits = Object.values(settings).filter((item) => ["slider", "choice"].includes(item.type) && words.every((word) => `${item.label} ${SHORT[item.key] || ""} ${item.group} ${Object.values(TILES[item.key] || {}).flat().join(" ")}`.toLowerCase().includes(word)));
    const groups = new Map();
    hits.forEach((item) => groups.set(item.group, [...(groups.get(item.group) || []), () => (TILES[item.key] ? make("div", { className: "tile-grid" }, tiles(item.key)) : setting(item.key, naming(item)))]));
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
      ...entry("ground", "Terrain", { kind: "ground" }, now.ground === "Flat" ? (now.ground_pieces.length ? "By hand" : "Flat") : `${now.ground}, ${now.ground_height} m`, now.ground_pieces.flatMap((piece, at) => entry("ground", piece[0], { kind: "piece", index: at }, `${at + 1}`))),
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
    const active = { ground: now.ground !== "Flat" || now.ground_pieces.length, wind: now.wind || now.sudden, wear: now.wear_speed, motors: broken, route: now.route.length };
    [...groups.children].forEach((button) => {
      const { group } = button.dataset;
      button.setAttribute("aria-pressed", app.sideOpen() && groupOf(app.selected.kind) === group);
      button.classList.toggle("active", Boolean(active[group]));
    });
  }

  function refresh() {
    const { kind, index } = app.selected;
    const query = search.value.trim();
    const key = JSON.stringify([kind, index, query, ["area", "route"].includes(kind) && [values().route.length, values().mode], kind === "piece" && values().ground_pieces[index]?.[0]]);
    outline();
    if (key !== shown) {
      shown = key;
      kit.clear();
      const names = { motor: `${MOTOR_NAMES[index]} motor`, area: `Area ${index + 1}`, piece: values().ground_pieces[index]?.[0] };
      const { name: groupName, icon, tone } = GROUPS[groupOf(kind)];
      details.style.setProperty("--tone", tone);
      title.replaceChildren(make("span", { className: "glyph", innerHTML: ICONS[kind === "area" ? "area" : icon] }), query ? "Results" : names[kind] || groupName);
      const sheet = query ? found(query) : kind === "motor" ? motorSheet(index) : kind === "area" ? areaSheet(index) : kind === "piece" ? pieceSheet(index) : SHEETS[kind];
      const sections = sheet.map(([name, rows]) => {
        const cells = rows.map((entry) => (typeof entry === "function" ? entry() : special[entry] ? special[entry]() : setting(entry)));
        if (!query && sheet.length === 1) return make("div", { className: "plain" }, ...cells);
        const section = make("details", { open: !closed.has(name) }, make("summary", { innerHTML: ICONS.down }, name), ...cells);
        section.ontoggle = () => (section.open ? closed.delete(name) : closed.add(name));
        return section;
      });
      fields.replaceChildren(...(sections.length ? sections : [make("p", { className: "message", textContent: "No setting has that name. Try a word like wind, mass or delay." })]));
      fields.scrollTop = 0;
    }
    kit.refresh();
    const locked = app.locked();
    lock.hidden = !locked || kind === "look";
    search.hidden = !lock.hidden;
    fields.querySelectorAll("details").forEach((section) => { section.hidden = [...section.children].slice(1).every((node) => node.hidden || (node.matches(".tile-grid") && [...node.children].every((tile) => tile.hidden))); });
    const all = [...fields.querySelectorAll("details")];
    fields.querySelector(".unused")?.remove();
    if (query && all.length && all.every((section) => section.hidden)) fields.append(make("p", { className: "message unused", textContent: "That setting only counts with another choice, such as a different pilot or more wind." }));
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
