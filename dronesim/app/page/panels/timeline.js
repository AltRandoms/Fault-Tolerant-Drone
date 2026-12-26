import { MOTOR_NAMES } from "/scene/drone.js";
import { grown } from "/panels/layout.js";

export const MOTOR_COLORS = ["#f2b134", "#4da3ff", "#5fd38d", "#ea7fd0"];
const ORDER = [1, 0, 2, 3];

export const METRICS = {
  Height: { unit: "m", low: 0, series: (flight) => [flight.height] },
  Speed: { unit: "m/s", low: 0, series: (flight) => [flight.sideSpeed.map((speed, frame) => Math.hypot(speed, flight.upSpeed[frame]))] },
  Climb: { unit: "m/s", series: (flight) => [flight.upSpeed] },
  Tilt: { unit: "°", low: 0, series: (flight) => [flight.tilt] },
  Spin: { unit: "turns/s", series: (flight) => [flight.spin] },
  "Motor power": { unit: "%", low: 0, high: 100, motors: true, series: (flight) => [0, 1, 2, 3].map((motor) => flight.effort.map((row) => row[motor] * 100)) },
  "Failure spotter": { unit: "%", low: 0, high: 100, motors: true, series: (flight) => [0, 1, 2, 3].map((motor) => flight.spotter.chances.map((row) => row[motor] * 100)) },
  "Wind speed": { unit: "m/s", low: 0, series: (flight) => [flight.wind.map((wind) => Math.hypot(...wind))] },
};

const PADDING = { left: 46, right: 16, top: 22, bottom: 20 };
const font = () => `${12 * grown()}px "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`;

function niceStep(span, count) {
  const rough = span / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  return [1, 2, 5, 10].map((share) => share * power).find((step) => step >= rough);
}

export function createTimeline(canvas, seek) {
  const pen = canvas.getContext("2d");
  let state = null;
  let cache = {};
  let over = null;
  let dragging = false;

  const plot = () => ({ left: PADDING.left, top: PADDING.top, wide: canvas.clientWidth - PADDING.left - PADDING.right, tall: canvas.clientHeight - PADDING.top - PADDING.bottom });

  function prepared() {
    const { flight, metric } = state;
    const rows = Math.max(1, Math.min(8, Math.round(plot().tall / 26)));
    if (cache.flight === flight && cache.metric === metric && cache.rows === rows) return cache;
    const kind = METRICS[metric];
    const series = kind.series(flight);
    let low = kind.low ?? Infinity;
    let high = kind.high ?? -Infinity;
    series.forEach((list) => list.forEach((value) => { low = Math.min(low, value); high = Math.max(high, value); }));
    if (high - low < 1) { high += 0.5; if (kind.low === undefined) low -= 0.5; }
    const step = niceStep(high - low, rows);
    cache = { flight, metric, rows, series, low: Math.floor(low / step + 1e-9) * step, high: Math.ceil(high / step - 1e-9) * step, step };
    return cache;
  }

  const frameAt = (time) => Math.min(state.flight.time.length - 1, Math.max(0, Math.floor(time / state.flight.time[1] + 1e-6)));

  function timeAt(event) {
    const { left, wide } = plot();
    const end = state.flight.time[state.flight.time.length - 1];
    return Math.min(end, Math.max(0, ((event.clientX - canvas.getBoundingClientRect().left - left) / wide) * end));
  }

  canvas.onpointerdown = (event) => {
    if (!state?.flight) return;
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
    seek(timeAt(event));
  };
  canvas.onpointermove = (event) => {
    if (!state?.flight) return;
    over = timeAt(event);
    if (dragging) seek(over);
    else draw();
  };
  canvas.onpointerup = canvas.onpointercancel = () => { dragging = false; };
  canvas.onpointerleave = () => { over = null; if (state?.flight) draw(); };
  new ResizeObserver(() => { if (state?.flight) draw(); }).observe(canvas);

  function draw() {
    const ratio = window.devicePixelRatio || 1;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    const [pixelsWide, pixelsTall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (canvas.width !== pixelsWide || canvas.height !== pixelsTall) Object.assign(canvas, { width: pixelsWide, height: pixelsTall });
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    const { flight, clock, metric, events, motor } = state;
    const { series, low, high, step } = prepared();
    const { left, top, wide, tall } = plot();
    if (wide < 40 || tall < 12) return;
    const end = flight.time[flight.time.length - 1];
    const x = (time) => left + (time / end) * wide;
    const y = (value) => top + tall - ((value - low) / (high - low)) * tall;
    pen.font = font();
    pen.textBaseline = "middle";
    pen.lineWidth = 1;

    pen.textAlign = "right";
    for (let mark = low; mark <= high + step / 2; mark += step) {
      const line = Math.round(y(mark)) + 0.5;
      pen.strokeStyle = Math.abs(mark) < 1e-9 && low < 0 ? "#46566a" : "#222b37";
      pen.beginPath(); pen.moveTo(left, line); pen.lineTo(left + wide, line); pen.stroke();
      pen.fillStyle = "#93a1b2";
      pen.fillText(Number(mark.toFixed(2)), left - 7, line);
    }
    pen.textAlign = "center";
    const gap = niceStep(end, Math.max(2, wide / 90));
    for (let mark = 0; mark <= end + 1e-6; mark += gap) pen.fillText(`${Number(mark.toFixed(1))} s`, Math.max(left + 8, Math.min(x(mark), left + wide - 6)), top + tall + 11);

    const many = METRICS[metric].motors;
    ORDER.slice(0, series.length).forEach((slot) => {
      const index = many ? slot : 0;
      const list = series[index];
      pen.strokeStyle = many ? MOTOR_COLORS[index] : "#62adff";
      pen.globalAlpha = many && motor !== null && motor !== index ? 0.25 : 1;
      pen.lineWidth = 1.5;
      pen.beginPath();
      const every = Math.max(1, Math.floor(list.length / wide));
      for (let frame = 0; frame < list.length; frame += every) {
        const spot = [x(flight.time[frame]), y(list[frame])];
        if (frame) pen.lineTo(...spot); else pen.moveTo(...spot);
      }
      pen.stroke();
      if (!many) {
        pen.lineTo(x(end), y(Math.max(low, Math.min(high, 0))));
        pen.lineTo(x(0), y(Math.max(low, Math.min(high, 0))));
        pen.fillStyle = "rgba(98, 173, 255, 0.10)";
        pen.fill();
      }
      pen.globalAlpha = 1;
    });

    const taken = [];
    const rank = (event) => (event.end ? 2 : event.inScene ? 1 : 0);
    [...events].sort((a, b) => rank(b) - rank(a)).forEach(({ time, text, end: last }) => {
      const color = last && text === "Crash" ? "#ff8a78" : "#ffbe66";
      const at = Math.round(x(time)) + 0.5;
      pen.strokeStyle = color;
      pen.globalAlpha = 0.7;
      pen.lineWidth = 1;
      pen.beginPath(); pen.moveTo(at, top - 4); pen.lineTo(at, top + tall); pen.stroke();
      pen.globalAlpha = 1;
      const size = pen.measureText(text).width;
      const middle = Math.min(left + wide - size / 2, Math.max(left + size / 2, at));
      const span = [middle - size / 2 - 4, middle + size / 2 + 4];
      const line = [10, top + 8].find((level) => !taken.some(([from, to, used]) => used === level && span[0] < to && span[1] > from));
      if (!line || (line !== 10 && tall < 40)) return;
      taken.push([...span, line]);
      pen.fillStyle = color;
      pen.fillText(text, middle, line);
    });

    const head = x(clock);
    pen.strokeStyle = "#ffffff";
    pen.lineWidth = 1.5;
    pen.beginPath(); pen.moveTo(head, top - 6); pen.lineTo(head, top + tall); pen.stroke();
    pen.fillStyle = "#ffffff";
    pen.beginPath(); pen.moveTo(head - 5, top - 8); pen.lineTo(head + 5, top - 8); pen.lineTo(head, top - 1); pen.fill();

    if (over !== null) {
      const frame = frameAt(over);
      const { unit } = METRICS[metric];
      const texts = many
        ? ORDER.map((index) => `${MOTOR_NAMES[index]} ${series[index][frame].toFixed(0)}%`)
        : [`${series[0][frame].toFixed(1)}${unit === "°" ? "" : " "}${unit}`];
      const lines = [`${over.toFixed(2)} s`, ...texts];
      const box = Math.max(...lines.map((line) => pen.measureText(line).width)) + 14;
      const at = x(over) + box + 12 > width ? x(over) - box - 8 : x(over) + 8;
      const tallBox = lines.length * 16 + 6;
      const from = Math.max(1, Math.min(top, height - tallBox - 1));
      pen.fillStyle = "rgba(38, 47, 60, 0.97)";
      pen.fillRect(at, from, box, tallBox);
      pen.textAlign = "left";
      lines.forEach((line, index) => {
        pen.fillStyle = index === 0 ? "#a9b6c5" : many ? MOTOR_COLORS[ORDER[index - 1]] : "#ffffff";
        pen.fillText(line, at + 7, from + 11 + index * 16);
      });
      pen.strokeStyle = "rgba(255, 255, 255, 0.35)";
      pen.lineWidth = 1;
      pen.beginPath(); pen.moveTo(x(over), top); pen.lineTo(x(over), top + tall); pen.stroke();
    }
  }

  return {
    update(next) {
      state = next;
      const end = next.flight.time[next.flight.time.length - 1];
      canvas.setAttribute("aria-valuemax", end.toFixed(1));
      canvas.setAttribute("aria-valuenow", next.clock.toFixed(2));
      canvas.setAttribute("aria-valuetext", `${next.clock.toFixed(2)} seconds`);
      draw();
    },
  };
}
