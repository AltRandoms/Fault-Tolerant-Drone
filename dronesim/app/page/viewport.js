import { BLADE_HEIGHT, BLADE_REACH, FEET, MOTOR_NAMES, MOTOR_PLACES, PARTS } from "/drone.js";
import { createRenderer, flatten, hexColor, multiply, place, stretch } from "/renderer.js";

const VIEW_ANGLE = (42 * Math.PI) / 180;
const LEVEL = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const AXIS_COLORS = [[0.93, 0.27, 0.25], [0.42, 0.78, 0.25], [0.27, 0.53, 0.98]];
const AREA = [0.96, 0.72, 0.1];
const PICKED = [1, 0.62, 0.1];
const TURN_WAYS = [1, -1, 1, -1];
const EDGE = 20;
const GRAVITY = 9.81;
const PIECE_LIFE = 6;
const AREA_HALF = 1;
const NEW_RADIUS = 2;

const add = (a, b, share = 1) => a.map((value, index) => value + b[index] * share);
const minus = (a, b) => add(a, b, -1);
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((value) => value / (Math.hypot(...a) || 1));
const limit = (value, low, high) => Math.min(high, Math.max(low, value));
const turn = (axes, point) => axes.map((row) => dot(row, point));

function arrowMesh(axis) {
  const steps = 16;
  const point = (radius, along, step) => {
    const angle = (step / steps) * Math.PI * 2;
    const spot = [along, radius * Math.cos(angle), radius * Math.sin(angle)];
    return [0, 1, 2].map((index) => spot[(index - axis + 3) % 3]);
  };
  const rings = [[0, 0.16], [0.018, 0.16], [0.018, 0.78], [0.065, 0.78], [0, 1]];
  const numbers = [];
  rings.slice(1).forEach(([radius, along], level) => {
    for (let step = 0; step < steps; step++) {
      const [a, b] = [point(...rings[level], step), point(...rings[level], step + 1)];
      const [c, d] = [point(radius, along, step + 1), point(radius, along, step)];
      [a, b, c, a, c, d].forEach((spot) => numbers.push(...spot, 0, 0, 1, 0));
    }
  });
  return numbers;
}

function discMesh() {
  const numbers = [];
  for (let step = 0; step < 48; step++) {
    const [a, b] = [step, step + 1].map((index) => (index / 48) * Math.PI * 2);
    [[0, 0], [Math.cos(a), Math.sin(a)], [Math.cos(b), Math.sin(b)]].forEach(([x, y]) => numbers.push(x, y, 0, 0, 0, 1, 0));
  }
  return numbers;
}

function wallMesh() {
  const numbers = [];
  for (let step = 0; step < 48; step++) {
    const [[ax, ay], [bx, by]] = [step, step + 1].map((index) => [Math.cos((index / 48) * Math.PI * 2), Math.sin((index / 48) * Math.PI * 2)]);
    [[ax, ay, -1], [bx, by, -1], [bx, by, 1], [ax, ay, -1], [bx, by, 1], [ax, ay, 1]].forEach((spot) => numbers.push(...spot, 0, 0, 1, 0));
  }
  return numbers;
}

export function createViewport(canvas, labels, actions) {
  const renderer = createRenderer(canvas);
  if (!renderer) return null;
  const pen = labels.getContext("2d");
  const meshes = Object.fromEntries(Object.entries(PARTS).map(([name, numbers]) => [name, renderer.mesh(numbers)]));
  const arrows = [0, 1, 2].map((axis) => renderer.mesh(arrowMesh(axis)));
  const disc = renderer.mesh(discMesh());
  const wall = renderer.mesh(wallMesh());
  const camera = { yaw: 0.55, pitch: 0.3, distance: 9, middle: [0, 0, 10] };
  let scene = null;
  let lens = null;
  let grab = null;
  let hover = null;
  let ghost = null;
  let dirty = true;

  function aim() {
    const level = Math.cos(camera.pitch);
    const eye = [
      camera.middle[0] + camera.distance * Math.sin(camera.yaw) * level,
      camera.middle[1] - camera.distance * Math.cos(camera.yaw) * level,
      Math.max(0.15, camera.middle[2] + camera.distance * Math.sin(camera.pitch)),
    ];
    const ahead = unit(minus(camera.middle, eye));
    const right = unit(cross(ahead, [0, 0, 1]));
    const up = cross(right, ahead);
    const back = ahead.map((value) => -value);
    const look = new Float32Array([
      right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0,
      -dot(right, eye), -dot(up, eye), -dot(back, eye), 1,
    ]);
    const tall = 1 / Math.tan(VIEW_ANGLE / 2);
    const shape = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const [near, far] = [Math.max(0.03, camera.distance * 0.02), 600];
    const flat = new Float32Array([tall / shape, 0, 0, 0, 0, tall, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
    lens = { eye, ahead, right, up, tall, shape, matrix: multiply(flat, look) };
  }

  function onScreen(point) {
    const away = minus(point, lens.eye);
    const depth = dot(away, lens.ahead);
    if (depth < 0.05) return null;
    const half = canvas.clientHeight / 2;
    return [
      canvas.clientWidth / 2 + (dot(away, lens.right) * lens.tall * half) / depth,
      half - (dot(away, lens.up) * lens.tall * half) / depth,
      (lens.tall * half) / depth,
      depth,
    ];
  }

  function rayAt(x, y) {
    const half = canvas.clientHeight / 2;
    const side = (x - canvas.clientWidth / 2) / (half * lens.tall);
    const up = (half - y) / (half * lens.tall);
    return unit(add(add(lens.ahead, lens.right, side), lens.up, up));
  }

  function onLevel(x, y, height) {
    const ray = rayAt(x, y);
    const distance = (height - lens.eye[2]) / ray[2];
    if (!(distance > 0) || distance > 150) return null;
    return add(lens.eye, ray, distance);
  }

  function alongAxis(x, y, from, axis) {
    const ray = rayAt(x, y);
    const way = LEVEL[axis];
    const apart = minus(from, lens.eye);
    const slant = dot(ray, way);
    const spread = 1 - slant * slant;
    if (spread < 1e-4) return null;
    return (slant * dot(ray, apart) - dot(way, apart)) / spread;
  }

  const inArena = ([x, y, z]) => [limit(x, -EDGE, EDGE), limit(y, -EDGE, EDGE), limit(z, 1, 30)];

  function posed(drone) {
    const scale = scene.look.size;
    const lift = -FEET * scale;
    const near = Math.max(0, 1 - drone.spot[2] / (3 * lift));
    const feet = MOTOR_PLACES.flatMap(([x, y]) => [[x, y, FEET], [x, y, BLADE_HEIGHT]]);
    const lowest = Math.min(...feet.map((point) => turn(drone.axes, point)[2] * scale));
    const settled = drone.spot[2] + lift * near;
    return [drone.spot[0], drone.spot[1], settled + Math.max(0, -settled - lowest)];
  }

  function gizmoSpot() {
    const { selected, editable, areas, drone } = scene;
    if (selected.kind === "area" && areas[selected.index]) return areas[selected.index].slice(0, 3);
    if (selected.kind === "drone" && editable) return posed(drone);
    return null;
  }

  const gizmoSize = (spot) => 86 / (onScreen(spot)?.[2] || 86);

  function gapToLine([px, py], [ax, ay], [bx, by]) {
    const [dx, dy] = [bx - ax, by - ay];
    const share = limit(((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(px - ax - dx * share, py - ay - dy * share);
  }

  function hitTest(x, y) {
    const spot = gizmoSpot();
    if (spot) {
      const start = onScreen(spot);
      const size = gizmoSize(spot);
      const gaps = LEVEL.map((way) => {
        const [from, to] = [0.25, 1].map((share) => onScreen(add(spot, way, size * share)));
        return from && to && Math.hypot(to[0] - start[0], to[1] - start[1]) > 14 ? gapToLine([x, y], from, to) : Infinity;
      });
      const best = gaps.indexOf(Math.min(...gaps));
      if (gaps[best] < 9) return { kind: "axis", axis: best, of: scene.selected };
    }
    const { areas, drone, selected } = scene;
    if (selected.kind === "area" && areas[selected.index]) {
      const [side, forward, height, radius] = areas[selected.index];
      for (let step = 0; step < 48; step++) {
        const [a, b] = [step, step + 1].map((index) => onScreen([side + radius * Math.cos((index / 48) * Math.PI * 2), forward + radius * Math.sin((index / 48) * Math.PI * 2), height]));
        if (a && b && gapToLine([x, y], a, b) < 7) return { kind: "edge", index: selected.index };
      }
    }
    const hits = [];
    const middle = posed(drone);
    MOTOR_PLACES.forEach(([side, ahead], index) => {
      const at = onScreen(add(middle, turn(drone.axes, [side, ahead, 0.02]), scene.look.size));
      if (at && Math.hypot(at[0] - x, at[1] - y) < Math.max(9, 0.034 * scene.look.size * at[2])) hits.push({ kind: "motor", index, depth: at[3] - 0.05 });
    });
    const body = onScreen(middle);
    if (body && Math.hypot(body[0] - x, body[1] - y) < Math.max(14, 0.115 * scene.look.size * body[2])) hits.push({ kind: "drone", depth: body[3] });
    areas.forEach(([side, forward, height, radius], index) => {
      const at = onScreen([side, forward, height]);
      if (!at) return;
      const flat = onLevel(x, y, height);
      const inside = flat && Math.hypot(flat[0] - side, flat[1] - forward) < radius;
      if (inside || Math.hypot(at[0] - x, at[1] - y) < 12) hits.push({ kind: "area", index, depth: at[3] + 0.3 });
    });
    return hits.sort((a, b) => a.depth - b.depth)[0] || null;
  }

  function areaUnder(x, y) {
    const height = scene.newHeight;
    const flat = onLevel(x, y, height) || onLevel(x, y, 0);
    if (!flat || Math.max(Math.abs(flat[0]), Math.abs(flat[1])) > EDGE + 4) return null;
    return [...inArena([flat[0], flat[1], height]), NEW_RADIUS];
  }

  const pointer = (event) => {
    aim();
    const box = canvas.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };

  function beginMove(hit, x, y) {
    const isArea = hit.kind === "area" || hit.of?.kind === "area";
    const index = hit.kind === "area" ? hit.index : hit.of?.index;
    const from = isArea ? scene.areas[index].slice(0, 3) : [...scene.drone.spot];
    const axis = hit.kind === "axis" ? hit.axis : null;
    const start = axis === null ? onLevel(x, y, from[2]) : alongAxis(x, y, from, axis);
    return { mode: "move", isArea, index, from, axis, start, moved: false };
  }

  canvas.onpointerdown = (event) => {
    if (!scene) return;
    const [x, y] = pointer(event);
    document.activeElement?.blur();
    canvas.setPointerCapture(event.pointerId);
    if (event.button !== 0) { grab = { mode: "pan", x, y }; return; }
    if (scene.tool === "area") {
      const area = areaUnder(x, y);
      grab = area ? { mode: "new", area, x, y } : { mode: "orbit", x, y };
      return;
    }
    const hit = hitTest(x, y);
    if (!hit) grab = { mode: "orbit", x, y, click: true };
    else if (hit.kind === "edge") grab = { mode: "edge", index: hit.index };
    else if (hit.kind === "motor") { actions.select({ kind: "motor", index: hit.index }); grab = { mode: "orbit", x, y }; }
    else {
      if (hit.kind !== "axis") actions.select(hit.kind === "area" ? { kind: "area", index: hit.index } : { kind: "drone" });
      grab = { ...beginMove(hit, x, y), x, y };
    }
  };

  canvas.onpointermove = (event) => {
    if (!scene) return;
    const [x, y] = pointer(event);
    if (!grab) {
      ghost = scene.tool === "area" ? areaUnder(x, y) : null;
      const next = scene.tool === "area" ? null : hitTest(x, y);
      const changed = JSON.stringify([next?.kind, next?.index, next?.axis]) !== JSON.stringify([hover?.kind, hover?.index, hover?.axis]);
      hover = next;
      if (changed || scene.tool === "area") dirty = true;
      canvas.style.cursor = scene.tool === "area" ? "crosshair" : !hover ? "default" : hover.kind === "motor" ? "pointer" : hover.kind === "edge" ? "ew-resize" : "move";
      return;
    }
    dirty = true;
    const [dx, dy] = [x - grab.x, y - grab.y];
    if (grab.mode === "orbit") {
      if (grab.click && Math.hypot(dx, dy) < 4) return;
      grab.click = false;
      camera.yaw -= dx * 0.006;
      camera.pitch = limit(camera.pitch + dy * 0.006, -0.35, 1.5);
      Object.assign(grab, { x, y });
    } else if (grab.mode === "pan") {
      const share = 1 / onScreen(camera.middle)[2];
      camera.middle = add(add(camera.middle, lens.right, -dx * share), lens.up, dy * share);
      camera.middle[2] = Math.max(0, camera.middle[2]);
      Object.assign(grab, { x, y });
    } else if (grab.mode === "new") {
      const flat = onLevel(x, y, grab.area[2]);
      if (flat && Math.hypot(dx, dy) > 6) grab.area[3] = limit(Math.hypot(flat[0] - grab.area[0], flat[1] - grab.area[1]), 0.5, 6);
      ghost = grab.area;
    } else if (grab.mode === "edge") {
      const [side, forward, height] = scene.areas[grab.index];
      const flat = onLevel(x, y, height);
      if (flat) actions.resizeArea(grab.index, limit(Math.hypot(flat[0] - side, flat[1] - forward), 0.5, 6));
    } else if (grab.mode === "move") {
      if (!grab.moved && Math.hypot(dx, dy) < 4) return;
      if (!grab.moved && !grab.isArea) actions.liftDrone(grab.from);
      grab.moved = true;
      const now = grab.axis === null ? onLevel(x, y, grab.from[2]) : alongAxis(x, y, grab.from, grab.axis);
      if (now === null || grab.start === null) return;
      const goal = grab.axis === null ? add(grab.from, minus(now, grab.start)) : add(grab.from, LEVEL[grab.axis], now - grab.start);
      if (grab.isArea) actions.moveArea(grab.index, inArena(goal));
      else actions.moveDrone(inArena(goal));
    }
  };

  canvas.onpointerup = canvas.onpointercancel = (event) => {
    if (!grab) return;
    const done = grab;
    grab = null;
    dirty = true;
    if (event.type === "pointercancel") { actions.settle(); return; }
    if (done.mode === "new") { ghost = null; actions.addArea(done.area); }
    if (done.mode === "orbit" && done.click) actions.select({ kind: "drone" });
    if (done.mode === "edge" || done.moved) actions.settle();
  };
  canvas.onpointerleave = () => { if (!grab) { hover = ghost = null; dirty = true; } };
  canvas.ondblclick = (event) => {
    if (scene?.tool !== "select") return;
    const hit = hitTest(...pointer(event));
    if (hit?.kind === "motor") actions.toggleMotor(hit.index);
  };
  canvas.oncontextmenu = (event) => event.preventDefault();
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    camera.distance = limit(camera.distance * Math.exp(event.deltaY * 0.001), 0.8, 90);
    dirty = true;
  }, { passive: false });
  new ResizeObserver(() => { dirty = true; }).observe(canvas);

  function drawAreas(strokes) {
    const shown = [...scene.areas.map((area, index) => ({ area, index })), ...(ghost ? [{ area: ghost, index: -1 }] : [])];
    renderer.depth(true, false);
    shown.forEach(({ area: [side, forward, height, radius], index }) => {
      const picked = index === -1 || (scene.selected.kind === "area" && scene.selected.index === index);
      const passed = scene.reached[index];
      const color = picked ? PICKED : AREA;
      const alpha = passed ? 0.03 : 0.08;
      const middle = [side, forward, height];
      renderer.draw(disc, stretch(radius, radius, 1, middle), { color: [...color, alpha], side: "both" });
      renderer.draw(wall, stretch(radius, radius, AREA_HALF, middle), { color: [...color, picked ? 0.06 : 0.03], side: "both" });
      const ring = (level, share, wide) => {
        for (let step = 0; step < 48; step++) {
          const [a, b] = [step, step + 1].map((at) => (at / 48) * Math.PI * 2);
          strokes.push([
            [side + radius * Math.cos(a), forward + radius * Math.sin(a), level],
            [side + radius * Math.cos(b), forward + radius * Math.sin(b), level], [...color, share], wide,
          ]);
        }
      };
      ring(height, passed ? 0.45 : 0.95, picked ? 2.5 : 1.6);
      ring(0.01, 0.28, 1);
      strokes.push([[side, forward, 0], middle, [...color, 0.35], 1]);
    });
  }

  function drawPath(strokes) {
    const { path, frame, accent, lastPath } = scene;
    if (lastPath) for (let index = 1; index < lastPath.length; index++) strokes.push([lastPath[index - 1].spot, lastPath[index].spot, [1, 1, 1, 0.16], 1]);
    if (!path) return;
    for (let index = 1; index < path.length; index++) {
      const flown = path[index].frame <= frame;
      strokes.push([path[index - 1].spot, path[index].spot, flown ? [...accent, 0.95] : [1, 1, 1, 0.42], flown ? 2.4 : 1.4]);
    }
  }

  function drawWind(strokes) {
    const { wind, time } = scene;
    const speed = Math.hypot(...wind);
    if (speed < 0.3) return;
    const box = limit(camera.distance * 1.3, 8, 34);
    const long = limit(speed * 0.09, 0.15, 1.8);
    const way = unit(wind);
    for (let index = 0; index < 70; index++) {
      const spot = [0.7549, 0.5698, 0.3247].map((step, axis) => {
        const place = (((index + 1) * step * box + wind[axis] * time - camera.middle[axis] + box / 2) % box + box) % box;
        return place - box / 2 + camera.middle[axis];
      });
      if (spot[2] > 0.1) strokes.push([spot, add(spot, way, long), [0.72, 0.84, 0.95, 0.3], 1.2]);
    }
  }

  function motorAxes(axes, angle) {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    return axes.map(([x, y, z]) => [x * c + y * s, y * c - x * s, z]);
  }

  function droneParts(drone, middle) {
    const scale = scene.look.size;
    const parts = [{ mesh: meshes.body, model: place(drone.axes, middle, scale) }];
    MOTOR_PLACES.forEach(([x, y], motor) => {
      const spot = add(middle, turn(drone.axes, [x, y, 0]), scale);
      const broken = drone.failed.includes(motor);
      parts.push({ mesh: meshes.pod, model: place(drone.axes, spot, scale), motor });
      parts.push({ mesh: meshes.motor, model: place(drone.axes, spot, scale), motor, burnt: broken ? 0.94 : 0 });
      if (broken || drone.snapped.includes(motor)) return;
      const wear = drone.wear ? Math.min(1, drone.wear[motor]) : 0;
      const wobble = wear > 0.5 ? (wear - 0.5) * 0.12 * Math.sin(drone.turns[motor] * 3) : 0;
      const angle = motor * 0.8 + TURN_WAYS[motor] * drone.turns[motor];
      parts.push({ mesh: meshes.hub, model: place(drone.axes, spot, scale), motor });
      const high = add(spot, turn(drone.axes, [0, 0, BLADE_HEIGHT]), scale);
      [0, 1].forEach((half) => {
        const axes = motorAxes(drone.axes, angle + half * Math.PI);
        const bent = axes.map(([a, b, c]) => [(a + c * wobble) * (1 - 0.22 * wear * (half ? 1 : 0.6)), b, c]);
        parts.push({ mesh: TURN_WAYS[motor] > 0 ? meshes.bladeLeft : meshes.bladeRight, model: place(bent, high, scale), motor, burnt: 0.72 * wear, blade: true });
      });
    });
    return parts;
  }

  function drawBlur(drone, middle) {
    const scale = scene.look.size;
    MOTOR_PLACES.forEach(([x, y], motor) => {
      if (drone.failed.includes(motor) || drone.snapped.includes(motor)) return;
      const speed = Math.sqrt(Math.max(0, drone.power[motor]));
      if (speed < 0.05) return;
      const high = add(middle, turn(drone.axes, [x, y, BLADE_HEIGHT]), scale);
      renderer.draw(disc, place(drone.axes, high, scale * BLADE_REACH), { color: [0.9, 0.92, 0.95, 0.04 + 0.13 * speed], side: "both" });
    });
  }

  function drawPieces(drone) {
    const scale = scene.look.size;
    drone.breaks.forEach(({ motor, age, from }) => {
      if (age < 0 || age > PIECE_LIFE) return;
      [0, 1].forEach((half) => {
        const way = 0.9 + motor * 1.7 + half * Math.PI;
        const [x, y] = MOTOR_PLACES[motor];
        const origin = add(from.spot, turn(from.axes, [x, y, BLADE_HEIGHT]), scale);
        const speed = add(turn(from.axes, [2.4 * Math.cos(way), 2.4 * Math.sin(way), 1.6 + half * 0.7]), from.speed);
        const landing = (speed[2] + Math.sqrt(speed[2] ** 2 + 2 * GRAVITY * Math.max(0, origin[2]))) / GRAVITY;
        const time = Math.min(age, landing);
        const spot = [origin[0] + speed[0] * time, origin[1] + speed[1] * time, Math.max(0.012, origin[2] + speed[2] * time - (GRAVITY * time * time) / 2)];
        const angle = (9 + 3 * half + motor) * time;
        const flip = age < landing ? angle * 0.7 : 0;
        const tipped = motorAxes([[1, 0, 0], [0, Math.cos(flip), -Math.sin(flip)], [0, Math.sin(flip), Math.cos(flip)]], angle);
        renderer.draw(TURN_WAYS[motor] > 0 ? meshes.bladeLeft : meshes.bladeRight, place(tipped, spot, scale * Math.min(1, (PIECE_LIFE - age) * 2)));
      });
    });
  }

  function drawGizmo() {
    const spot = gizmoSpot();
    if (!spot || scene.tool === "area") return;
    renderer.clearDepth();
    renderer.depth(true);
    const size = gizmoSize(spot);
    const active = grab?.mode === "move" ? grab.axis : hover?.kind === "axis" ? hover.axis : null;
    arrows.forEach((arrow, axis) => renderer.draw(arrow, stretch(size, size, size, spot), { color: [...(axis === active ? [1, 0.85, 0.2] : AXIS_COLORS[axis]), 1], side: "both" }));
  }

  function drawLabels() {
    const ratio = window.devicePixelRatio || 1;
    const [width, height] = [labels.clientWidth, labels.clientHeight];
    const [wide, tall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (labels.width !== wide || labels.height !== tall) Object.assign(labels, { width: wide, height: tall });
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.font = '600 12px "Segoe UI", Roboto, system-ui, sans-serif';
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    const write = (text, at, color, dy = 0) => {
      if (!at) return;
      pen.lineWidth = 3;
      pen.strokeStyle = "rgba(20, 20, 20, 0.85)";
      pen.strokeText(text, at[0], at[1] + dy);
      pen.fillStyle = color;
      pen.fillText(text, at[0], at[1] + dy);
    };
    scene.areas.forEach(([side, forward, level], index) => {
      const picked = scene.selected.kind === "area" && scene.selected.index === index;
      pen.font = '600 14px "Segoe UI", Roboto, system-ui, sans-serif';
      write(String(index + 1), onScreen([side, forward, level]), picked ? "#ffb52e" : "#f5b81a", picked ? 16 : 0);
    });
    pen.font = '600 12px "Segoe UI", Roboto, system-ui, sans-serif';
    if (ghost) write(`${ghost[2].toFixed(1)} m high, ${ghost[3].toFixed(1)} m radius`, onScreen(ghost), "#ffb52e", -16);
    scene.events.forEach(({ text, spot }) => {
      const at = onScreen(spot);
      if (!at) return;
      pen.fillStyle = "#ffffff";
      pen.beginPath();
      pen.arc(at[0], at[1], 3.5, 0, Math.PI * 2);
      pen.fill();
      write(text, at, "#ffffff", -14);
    });
    scene.planned.forEach(({ motor, text }) => {
      write(text, onScreen(add(posed(scene.drone), turn(scene.drone.axes, [...MOTOR_PLACES[motor], 0.09]), scene.look.size)), "#ffbe66", 7);
    });
    const motor = scene.selected.kind === "motor" ? scene.selected.index : hover?.kind === "motor" ? hover.index : null;
    if (motor !== null) {
      const { drone } = scene;
      write(MOTOR_NAMES[motor], onScreen(add(posed(drone), turn(drone.axes, [...MOTOR_PLACES[motor], 0.09]), scene.look.size)), "#ffffff", -8);
    }
    [-20, -10, 0, 10, 20].forEach((mark) => {
      const at = onScreen([mark, -EDGE, 0]);
      if (at && at[2] > 9) { pen.font = '11px "Segoe UI", Roboto, system-ui, sans-serif'; write(`${mark} m`, at, "#9a9a9a", 14); }
    });
  }

  function draw() {
    aim();
    const { drone, accent, selected } = scene;
    const scale = scene.look.size;
    const middle = posed(drone);
    renderer.begin(lens.matrix, lens.eye, camera.middle);
    renderer.paints([[0.93, 0.935, 0.94], accent, [0.13, 0.135, 0.145], [0.035, 0.045, 0.06], [0.56, 0.57, 0.59]]);
    const parts = droneParts(drone, middle);
    renderer.once(true);
    parts.forEach(({ mesh, model }) => renderer.draw(mesh, multiply(flatten, model), { color: [0, 0, 0, 0.5], side: "both" }));
    renderer.once(false);
    renderer.depth(true);
    const strokes = [];
    const outline = 2 / (onScreen(middle)?.[2] || 100);
    const picked = ({ motor, blade }) => !blade && (selected.kind === "drone" ? scene.editable : selected.kind === "motor" && selected.index === motor);
    parts.filter((part) => !picked(part)).forEach(({ mesh, model, burnt }) => renderer.draw(mesh, model, { burnt }));
    renderer.mark(true);
    parts.filter(picked).forEach(({ mesh, model, burnt }) => renderer.draw(mesh, model, { burnt }));
    renderer.once(true);
    parts.filter(picked).forEach(({ mesh, model }) => renderer.draw(mesh, model, { color: [...PICKED, 1], push: outline, side: "back" }));
    renderer.once(false);
    drawPieces(drone);
    strokes.push([[middle[0], middle[1], 0], middle, [1, 1, 1, 0.2], 1]);
    drawPath(strokes);
    drawAreas(strokes);
    renderer.lines(strokes);
    drawBlur(drone, middle);
    const air = [];
    drawWind(air);
    renderer.lines(air);
    drawGizmo();
    renderer.depth(false, true);
    drawLabels();
  }

  return {
    get camera() { return camera; },
    get busy() { return Boolean(grab); },
    update(next, follow) {
      if (scene && follow) camera.middle = add(camera.middle, minus(next.drone.spot, scene.drone.spot));
      if (camera.middle[2] < 0) camera.middle[2] = 0;
      scene = next;
      dirty = true;
    },
    focus() {
      const { selected, areas, drone } = scene;
      const area = selected.kind === "area" && areas[selected.index];
      camera.middle = area ? area.slice(0, 3) : [...drone.spot];
      camera.distance = area ? Math.max(6, area[3] * 5) : scene.look.size * 0.95;
      dirty = true;
    },
    showAll(points) {
      const range = [0, 1, 2].map((axis) => [Math.min(...points.map((point) => point[axis])), Math.max(...points.map((point) => point[axis]))]);
      camera.middle = range.map(([low, high]) => (low + high) / 2);
      camera.distance = Math.max(scene.look.size * 1.7, 1.75 * Math.hypot(...range.map(([low, high]) => high - low)));
      dirty = true;
    },
    paint() {
      if (!dirty || !scene || !canvas.clientWidth) return;
      dirty = false;
      draw();
    },
  };
}
