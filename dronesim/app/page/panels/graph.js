import { make } from "/panels/fields.js";
import { grown, recall, remember } from "/panels/layout.js";
import { faded, tone, type } from "/panels/theme.js";

const SAVED = "drone-graph";
const MOST = 4;
const NARROW = 560;
const TOP = 20;
const BOTTOM = 20;
const SPACE = 7;
const AHEAD = 0.5;
const GAP = 10;
const GUTTER = 222;
const FILL = { one: 0.2, many: 0.07 };
const known = new WeakMap();

function niceStep(span, count) {
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((share) => share * power).find((step) => step >= rough * (1 - 1e-9));
}

function lastBefore(xs, x) {
  let [low, high] = [0, xs.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (xs[middle] <= x + 1e-6) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

function extents(ys) {
  if (!known.has(ys)) known.set(ys, ys.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]));
  return known.get(ys);
}

function scaleOf({ lines, low, high, span = 1 }, rows) {
  let [from, to] = low === undefined ? [-span / 2, span / 2] : [low, high ?? low + span];
  lines.forEach(({ ys }) => {
    const [least, most] = extents(ys);
    from = Math.min(from, least);
    to = Math.max(to, most);
  });
  const step = niceStep(to - from, rows);
  return { low: Math.floor(from / step + 1e-6) * step, high: Math.ceil(to / step - 1e-6) * step, step };
}

export function createFeed(root, name, channels, start, onChange) {
  const saved = recall(SAVED)[name] || {};
  const real = Array.isArray(saved.shown) ? [...new Set(saved.shown)].filter((channel) => Object.hasOwn(channels, channel)).slice(0, MOST) : [];
  let shown = real.length ? real : start;
  let live = saved.live === true;
  const chips = Object.entries(channels).map(([channel, { tip }]) => {
    const button = make("button", { type: "button", textContent: channel, onclick: () => toggle(channel) });
    if (tip) button.dataset.tip = tip;
    return button;
  });
  const modes = [["Live", "Draw the graph as it happens"], ["Full", "Show all of it at once"]].map(([word, tip]) => {
    const button = make("button", { type: "button", textContent: word, onclick: () => setLive(word === "Live") });
    button.dataset.tip = tip;
    return button;
  });
  const groups = [make("div", { className: "channels" }, ...chips), make("div", { className: "switch" }, ...modes)];
  ["Channels", "Graph feed"].forEach((label, index) => { groups[index].setAttribute("role", "group"); groups[index].setAttribute("aria-label", label); });
  root.replaceChildren(...groups);

  function mark() {
    chips.forEach((button) => button.setAttribute("aria-pressed", shown.includes(button.textContent)));
    modes.forEach((button) => button.setAttribute("aria-pressed", (button.textContent === "Live") === live));
  }
  function changed() {
    remember(SAVED, { ...recall(SAVED), [name]: { shown, live } });
    mark();
    onChange();
    dispatchEvent(new Event("lanes"));
  }
  function toggle(channel) {
    if (!shown.includes(channel)) shown = [...shown, channel].slice(-MOST);
    else if (shown.length > 1) shown = shown.filter((other) => other !== channel);
    changed();
  }
  function setLive(value) { live = value; changed(); }
  mark();

  return { get live() { return live; }, get shown() { return Object.keys(channels).filter((channel) => shown.includes(channel)); }, flip: () => setLive(!live) };
}

export function createGraph(canvas, pick) {
  const pen = canvas.getContext("2d");
  let view = null;
  let over = null;
  let dragging = false;
  let box = null;

  const reach = () => Math.min(view.to, view.now);
  const placeOf = (event) => Math.max(view.from, Math.min(reach(), view.from + ((event.clientX - canvas.getBoundingClientRect().left - box.left) / box.wide) * (view.to - view.from)));
  const ready = () => Boolean(view && box);

  canvas.onpointerdown = (event) => {
    if (!ready() || event.button) return;
    dragging = !view.live;
    if (dragging) canvas.setPointerCapture(event.pointerId);
    pick(placeOf(event));
  };
  canvas.onpointermove = (event) => {
    if (!ready()) return;
    over = event;
    if (dragging) pick(placeOf(event));
    else draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { dragging = false; };
  canvas.onpointerleave = () => { over = null; draw(); };
  new ResizeObserver(() => draw()).observe(canvas);

  function trace({ xs, ys, color, dots }, x, y, share, base, fill) {
    const last = lastBefore(xs, reach());
    const first = Math.max(0, lastBefore(xs, view.from));
    if (last < 0) return;
    const every = Math.max(1, Math.floor((last - first) / (box.wide * 2)));
    pen.strokeStyle = color;
    const path = new Path2D();
    for (let index = first; index <= last; index += every) path[index === first ? "moveTo" : "lineTo"](x(xs[index]), y(ys[index]));
    path.lineTo(x(xs[last]), y(ys[last]));
    const area = new Path2D(path);
    area.lineTo(x(xs[last]), base);
    area.lineTo(x(xs[first]), base);
    area.closePath();
    const split = view.dimAhead ? Math.max(box.left, x(view.head)) : box.left + box.wide;
    [[box.left, split, 1], [split, box.left + box.wide, AHEAD]].forEach(([from, to, strength]) => {
      if (to <= from) return;
      pen.save();
      const part = new Path2D();
      part.rect(from, 0, to - from, canvas.clientHeight);
      pen.clip(part);
      pen.fillStyle = color;
      pen.globalAlpha = share * strength * fill;
      pen.fill(area);
      pen.globalAlpha = share * strength;
      pen.stroke(path);
      pen.restore();
    });
    if (!dots) return;
    if (reach() > xs[last]) {
      const [from, to, level] = [Math.max(box.left, x(xs[last])), x(reach()), y(ys[last])];
      pen.save();
      pen.fillStyle = color;
      pen.globalAlpha = share * fill * AHEAD;
      pen.fillRect(from, Math.min(level, base), to - from, Math.abs(base - level));
      pen.globalAlpha = share * AHEAD;
      pen.beginPath(); pen.moveTo(from, level); pen.lineTo(to, level); pen.stroke();
      pen.restore();
    }
    for (let index = first; index <= last; index += 1) {
      if (xs[index] < view.from) continue;
      const picked = Math.abs(xs[index] - view.head) < 1e-6;
      if (!dots[index] && !picked) continue;
      pen.fillStyle = picked ? tone("amber") : tone("field");
      pen.strokeStyle = picked ? tone("amber") : color;
      pen.beginPath(); pen.arc(x(xs[index]), y(ys[index]), picked ? 5 : 3.5, 0, Math.PI * 2); pen.fill(); pen.stroke();
    }
  }

  function drawLane(lane, top, tall, x, narrow, spot) {
    const roomy = tall > 48 * grown();
    const card = new Path2D();
    card.roundRect(0.5, Math.round(top) + 0.5, canvas.clientWidth - 1, Math.round(tall) - 1, 4);
    pen.fillStyle = tone("field");
    pen.fill(card);
    if (!narrow) {
      pen.save();
      pen.clip(card);
      pen.fillStyle = tone("raised");
      pen.fillRect(0, top, GUTTER * grown(), tall);
      pen.restore();
    }
    pen.strokeStyle = tone("edge");
    pen.lineWidth = 1;
    pen.stroke(card);
    const [upper, lower] = [top + SPACE + (narrow && roomy ? 13 * grown() : 0), top + tall - SPACE];
    const { low, high, step } = scaleOf(lane, Math.max(1, Math.min(6, Math.floor((lower - upper) / (26 * grown())))));
    const y = (value) => lower - ((value - low) / (high - low)) * (lower - upper);
    pen.font = type(400, "data", 11);
    pen.textAlign = "right";
    pen.lineWidth = 1;
    for (let mark = low; mark <= high + step / 2; mark += step) {
      const line = Math.round(y(mark)) + 0.5;
      pen.strokeStyle = faded("quiet", Math.abs(mark) < 1e-9 ? 0.4 : 0.13);
      pen.beginPath(); pen.moveTo(box.left, line); pen.lineTo(box.left + box.wide, line); pen.stroke();
      pen.fillStyle = tone("quiet");
      pen.fillText(Number(mark.toFixed(2)), box.left - 7, line);
    }
    if (lane.goal) {
      const line = Math.round(y(lane.goal)) + 0.5;
      pen.setLineDash([4, 4]);
      pen.strokeStyle = faded("green", 0.7);
      pen.beginPath(); pen.moveTo(box.left, line); pen.lineTo(box.left + box.wide, line); pen.stroke();
      pen.setLineDash([]);
    }
    pen.lineWidth = 1.6;
    pen.lineJoin = "round";
    lane.lines.forEach((line) => trace(line, x, y, line.faint ? 0.25 : 1, y(Math.max(low, Math.min(high, 0))), lane.lines.length > 1 ? FILL.many : FILL.one));

    const values = lane.lines.map(({ xs, ys, color }) => {
      const at = lastBefore(xs, spot);
      return { color: lane.lines.length > 1 ? color : tone("ink"), at, text: at < 0 ? "–" : (Math.round(ys[at] * 10 ** lane.digits) / 10 ** lane.digits + 0).toFixed(lane.digits) };
    });
    if (over) lane.lines.forEach(({ ys, color }, index) => {
      if (values[index].at < 0) return;
      pen.fillStyle = tone("field");
      pen.strokeStyle = color;
      pen.beginPath(); pen.arc(x(spot), y(ys[values[index].at]), 3, 0, Math.PI * 2); pen.fill(); pen.stroke();
    });

    const level = narrow && roomy ? top + 9 * grown() : top + tall / 2;
    pen.textAlign = "left";
    pen.font = type(500);
    pen.fillStyle = tone("soft");
    pen.fillText(lane.name, narrow ? box.left + 4 : 11, level);
    let edge = narrow ? box.left + box.wide : (GUTTER - 12) * grown();
    pen.textAlign = "right";
    pen.font = type(400);
    pen.fillStyle = tone("quiet");
    pen.fillText(lane.unit, edge, level);
    edge -= pen.measureText(lane.unit).width + (lane.unit === "°" ? 1 : 4);
    pen.font = type(500, "data");
    [...values].reverse().forEach(({ color, text }) => {
      pen.fillStyle = color;
      pen.fillText(text, edge, level);
      edge -= Math.max(pen.measureText("0").width * (values.length > 1 ? 4 : 6), pen.measureText(text).width + 8);
    });
  }

  function drawMarks(x) {
    const taken = [];
    pen.font = type(500);
    pen.textAlign = "center";
    [...view.marks].sort((a, b) => b.rank - a.rank).forEach(({ at, text, color }) => {
      if (at < view.from || at > reach() + 1e-6) return;
      const line = Math.round(x(at)) + 0.5;
      pen.strokeStyle = pen.fillStyle = color;
      pen.lineWidth = 1;
      pen.globalAlpha = 0.5;
      box.cards.forEach(([top, tall]) => { pen.beginPath(); pen.moveTo(line, top + 1); pen.lineTo(line, top + tall - 1); pen.stroke(); });
      pen.globalAlpha = 1;
      const half = pen.measureText(text).width / 2;
      const middle = Math.max(box.left + half, Math.min(box.left + box.wide - half, line));
      if (taken.some((other) => Math.abs(other.middle - middle) < other.half + half + 8)) return;
      taken.push({ middle, half });
      pen.fillText(text, middle, 10);
    });
  }

  function draw() {
    const [width, height, ratio] = [canvas.clientWidth, canvas.clientHeight, devicePixelRatio || 1];
    if (!view || width < 120 || height < 50) { box = null; return; }
    const [wide, tall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== wide || canvas.height !== tall) Object.assign(canvas, { width: wide, height: tall });
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.textBaseline = "middle";
    const narrow = width < NARROW * grown();
    const left = (narrow ? 42 : 268) * grown();
    box = { left, wide: width - left - 14, bottom: height - BOTTOM };
    const x = (value) => left + ((value - view.from) / (view.to - view.from)) * box.wide;
    const spot = over ? placeOf(over) : Math.min(view.head, view.now);
    const count = view.lanes.length;
    const gap = (box.bottom - TOP) / count < 44 ? GAP / 2 : GAP;
    const each = (box.bottom - TOP - gap * (count - 1)) / count;
    box.cards = view.lanes.map((_, index) => [TOP + index * (each + gap), each]);
    view.lanes.forEach((lane, index) => drawLane(lane, ...box.cards[index], x, narrow, spot));
    drawMarks(x);

    pen.font = type(400, "data", 11);
    pen.textAlign = "center";
    const middle = height - BOTTOM / 2;
    const apart = Math.max(view.least || 0, niceStep(view.to - view.from, Math.max(2, box.wide / (84 * grown()))));
    const said = over ? view.stamp(spot, true) : "";
    const half = said ? pen.measureText(said).width / 2 + 6 : 0;
    const saidAt = Math.max(left + half, Math.min(left + box.wide - half, x(spot)));
    pen.fillStyle = tone("quiet");
    for (let mark = Math.ceil(view.from / apart - 1e-6) * apart; mark <= view.to + 1e-6; mark += apart) {
      const words = view.stamp(mark, false);
      const at = Math.min(x(mark), left + box.wide + 8 - pen.measureText(words).width / 2);
      if (!said || Math.abs(at - saidAt) > half + 18) pen.fillText(words, at, middle);
    }
    if (view.head >= view.from && view.head <= view.to) {
      const head = x(view.head);
      pen.strokeStyle = pen.fillStyle = tone("ink");
      pen.lineWidth = 1.4;
      pen.beginPath(); pen.moveTo(head, TOP - 4); pen.lineTo(head, box.bottom); pen.stroke();
      pen.beginPath(); pen.moveTo(head - 5, TOP - 7); pen.lineTo(head + 5, TOP - 7); pen.lineTo(head, TOP); pen.fill();
    }
    if (said) {
      pen.strokeStyle = faded("ink", 0.35);
      pen.lineWidth = 1;
      pen.beginPath(); pen.moveTo(x(spot), TOP); pen.lineTo(x(spot), box.bottom); pen.stroke();
      pen.fillStyle = tone("ink");
      pen.fillText(said, saidAt, middle);
    }
  }

  return { show(next) { view = next; draw(); } };
}
