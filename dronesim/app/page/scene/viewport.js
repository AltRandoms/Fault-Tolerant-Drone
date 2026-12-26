import { COUNT, blendPose, blendView, smooth } from "/scene/journey.js";
import { BLADE_HEIGHT, FEET, MOTOR_NAMES, MOTOR_PLACES } from "/scene/drone.js";
import { faded, rgb, tone, type } from "/panels/theme.js";
import { add, createModel, paintsFor, spun, turn } from "/scene/model.js";
import { createRenderer, flatten, hexColor, multiply, place, stretch } from "/scene/renderer.js";

const VIEW_ANGLE = (42 * Math.PI) / 180;
const LEVEL = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const AXES = ["axis-x", "axis-y", "axis-z"];
const AXIS_COLORS = AXES.map(rgb);
const AREA = rgb("amber");
const REACHED = rgb("green");
const PICKED = rgb("blue");
const COMPASS = { size: 26, inset: 42, letter: 8, smallest: 420 };
const GLIDE = 200;
const EDGE = 20;
const GRAVITY = 9.81;
const PIECE_LIFE = 6;
const AREA_HALF = 1;
const NEW_RADIUS = 2;
const WISPS = 380;
const SMALLEST_AIR = 9;

const minus = (a, b) => add(a, b, -1);
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => a.map((value) => value / (Math.hypot(...a) || 1));
const limit = (value, low, high) => Math.min(high, Math.max(low, value));

function arrowMesh(axis) {
  const steps = 16;
  const point = (radius, along, step) => {
    const angle = (step / steps) * Math.PI * 2;
    const spot = [along, radius * Math.cos(angle), radius * Math.sin(angle)];
    return [0, 1, 2].map((index) => spot[(index - axis + 3) % 3]);
  };
  const rings = [[0, 0.16], [0.009, 0.16], [0.009, 0.86], [0.032, 0.86], [0, 1]];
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
  const model = createModel(renderer);
  const arrows = [0, 1, 2].map((axis) => renderer.mesh(arrowMesh(axis)));
  const disc = renderer.mesh(discMesh());
  const wall = renderer.mesh(wallMesh());
  const views = Object.fromEntries(Object.entries(actions.views).map(([name, view]) => [name, { ...view, middle: [...view.middle] }]));
  let where = "sandbox";
  let camera = views[where];
  let trip = null;
  let shownPoses = [];
  let fade = 1;
  let scene = null;
  let lens = null;
  let grab = null;
  let hover = null;
  let ghost = null;
  let dirty = true;
  const covered = { from: [0, 0, 0, 0], to: [0, 0, 0, 0], since: -GLIDE };

  function hidden() {
    if (trip?.moves) return trip.cover;
    const share = limit((performance.now() - covered.since) / GLIDE, 0, 1);
    const eased = 1 - (1 - share) ** 3;
    if (share < 1) dirty = true;
    return covered.from.map((value, axis) => value + (covered.to[axis] - value) * eased);
  }

  function aim() {
    const [left, top, edge, bottom] = hidden();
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
    const [wide, high] = [canvas.clientWidth, Math.max(1, canvas.clientHeight)];
    const [seenWide, seenHigh] = [Math.max(80, wide - left - edge), Math.max(80, high - top - bottom)];
    const reach = (tall * seenHigh) / 2;
    const [stretchX, stretchY] = [(2 * reach) / wide, (2 * reach) / high];
    const center = [left + seenWide / 2, top + seenHigh / 2];
    const [slideX, slideY] = [(2 * center[0]) / wide - 1, 1 - (2 * center[1]) / high];
    const [near, far] = [Math.max(0.03, camera.distance * 0.02), 600];
    const flat = new Float32Array([stretchX, 0, 0, 0, 0, stretchY, 0, 0, -slideX, -slideY, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
    lens = {
      eye, ahead, right, up, reach, center, seen: [left, top, seenWide, seenHigh], matrix: multiply(flat, look),
      rays: new Float32Array([
        ...right.map((value) => value / stretchX), ...up.map((value) => value / stretchY),
        ...ahead.map((value, axis) => value - (right[axis] * slideX) / stretchX - (up[axis] * slideY) / stretchY),
      ]),
    };
  }

  function onScreen(point) {
    const away = minus(point, lens.eye);
    const depth = dot(away, lens.ahead);
    if (depth < 0.05) return null;
    return [
      lens.center[0] + (dot(away, lens.right) * lens.reach) / depth,
      lens.center[1] - (dot(away, lens.up) * lens.reach) / depth,
      lens.reach / depth,
      depth,
    ];
  }

  function rayAt(x, y) {
    const side = (x - lens.center[0]) / lens.reach;
    const up = (lens.center[1] - y) / lens.reach;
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
    if (!editable) return null;
    if (selected.kind === "area" && areas[selected.index]) return areas[selected.index].slice(0, 3);
    if (selected.kind === "drone") return posed(drone);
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
    if (scene.editable && selected.kind === "area" && areas[selected.index]) {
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

  const able = () => scene && !trip?.moves && where in actions.views && !where.startsWith("menu");

  canvas.onpointerdown = (event) => {
    if (!able()) return;
    const [x, y] = pointer(event);
    document.activeElement?.blur();
    canvas.setPointerCapture(event.pointerId);
    if (event.button !== 0) { grab = { mode: "pan", x, y }; return; }
    if (where !== "sandbox") { grab = { mode: "orbit", x, y }; return; }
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
      grab = scene.editable ? { ...beginMove(hit, x, y), x, y } : { mode: "orbit", x, y };
    }
  };

  canvas.onpointermove = (event) => {
    if (!able()) return;
    const [x, y] = pointer(event);
    if (!grab) {
      if (where !== "sandbox") return;
      ghost = scene.tool === "area" ? areaUnder(x, y) : null;
      const next = scene.tool === "area" ? null : hitTest(x, y);
      const changed = JSON.stringify([next?.kind, next?.index, next?.axis]) !== JSON.stringify([hover?.kind, hover?.index, hover?.axis]);
      hover = next;
      if (changed || scene.tool === "area") dirty = true;
      canvas.style.cursor = scene.tool === "area" ? "crosshair" : !hover ? "default" : hover.kind === "motor" || !scene.editable ? "pointer" : hover.kind === "edge" ? "ew-resize" : "move";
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
    if (where !== "sandbox") return;
    if (event.type === "pointercancel") { actions.settle(); return; }
    if (done.mode === "new") { ghost = null; actions.addArea(done.area); }
    if (done.mode === "orbit" && done.click) actions.select({ kind: "drone" });
    if (done.mode === "edge" || done.moved) actions.settle();
  };
  canvas.onpointerleave = () => { if (!grab) { hover = ghost = null; dirty = true; } };
  canvas.ondblclick = (event) => {
    if (!able() || where !== "sandbox" || scene.tool !== "select") return;
    const hit = hitTest(...pointer(event));
    if (hit?.kind === "motor") actions.toggleMotor(hit.index);
  };
  canvas.oncontextmenu = (event) => event.preventDefault();
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (!able()) return;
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
      const color = picked ? PICKED : passed ? REACHED : AREA;
      const alpha = (passed ? 0.02 : 0.045) * fade;
      const middle = [side, forward, height];
      renderer.draw(disc, stretch(radius, radius, 1, middle), { color: [...color, alpha], side: "both" });
      renderer.draw(wall, stretch(radius, radius, AREA_HALF, middle), { color: [...color, (picked ? 0.03 : 0.012) * fade], side: "both" });
      const ring = (level, share, wide) => {
        for (let step = 0; step < 48; step++) {
          const [a, b] = [step, step + 1].map((at) => (at / 48) * Math.PI * 2);
          strokes.push([
            [side + radius * Math.cos(a), forward + radius * Math.sin(a), level],
            [side + radius * Math.cos(b), forward + radius * Math.sin(b), level], [...color, share], wide,
          ]);
        }
      };
      ring(height, passed ? 0.45 : 0.9, picked ? 1.7 : 1.1);
      ring(0.01, 0.28, 1);
      strokes.push([[side, forward, 0], middle, [...color, 0.35], 1]);
    });
  }

  function drawPath(strokes) {
    const { path, frame, accent, lastPath } = scene;
    if (!scene.effects.path) return;
    if (lastPath) for (let index = 1; index < lastPath.length; index++) strokes.push([lastPath[index - 1].spot, lastPath[index].spot, [1, 1, 1, 0.16], 1]);
    if (!path) return;
    for (let index = 1; index < path.length; index++) {
      const flown = path[index].frame <= frame;
      strokes.push([path[index - 1].spot, path[index].spot, flown ? [...accent, 0.95] : [1, 1, 1, 0.42], flown ? 1.7 : 1.1]);
    }
  }

  function drawWind() {
    const { travel, speed } = scene.air;
    if (!scene.effects.wind || speed < 0.3) return;
    const box = limit(camera.distance * 1.5, 9, 70);
    const seconds = limit(box / 34, 0.28, 1.1);
    const past = new Float32Array(27);
    for (let index = 0; index < 9; index++) past.set(travel((index / 8) * seconds), index * 3);
    const level = Math.log2(box / SMALLEST_AIR);
    const [low, share] = [Math.floor(level), level - Math.floor(level)];
    [[low, 1 - share], [low + 1, share]].forEach(([step, weight]) => {
      if (weight > 0.01) renderer.wind({ past, speed, weight, layer: step, box: SMALLEST_AIR * 2 ** step, middle: camera.middle, reach: lens.reach, count: Math.round(WISPS * fade) });
    });
  }

  function drawPieces(drone) {
    if (!scene.effects.pieces) return;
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
        const tipped = spun([[1, 0, 0], [0, Math.cos(flip), -Math.sin(flip)], [0, Math.sin(flip), Math.cos(flip)]], angle);
        renderer.draw(model.blade(motor), place(tipped, spot, scale * Math.min(1, (PIECE_LIFE - age) * 2)));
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
    arrows.forEach((arrow, axis) => renderer.draw(arrow, stretch(size, size, size, spot), { color: [...(axis === active ? rgb("ink") : AXIS_COLORS[axis]), 1], side: "both" }));
  }

  function clearLabels() {
    const ratio = window.devicePixelRatio || 1;
    const [width, height] = [labels.clientWidth, labels.clientHeight];
    const [wide, tall] = [Math.round(width * ratio), Math.round(height * ratio)];
    if (labels.width !== wide || labels.height !== tall) Object.assign(labels, { width: wide, height: tall });
    pen.setTransform(ratio, 0, 0, ratio, 0, 0);
    pen.clearRect(0, 0, width, height);
    pen.font = type(500);
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.globalAlpha = fade;
  }

  function write(text, at, color, dy = 0) {
    if (!at) return;
    pen.lineWidth = 3;
    pen.strokeStyle = faded("field", 0.85);
    pen.strokeText(text, at[0], at[1] + dy);
    pen.fillStyle = color;
    pen.fillText(text, at[0], at[1] + dy);
  }

  function drawLabels() {
    scene.areas.forEach(([side, forward, level, radius], index) => {
      const picked = scene.selected.kind === "area" && scene.selected.index === index;
      const rim = Array.from({ length: 24 }, (_, step) => (step / 24) * Math.PI * 2).map((angle) => onScreen([side + radius * Math.cos(angle), forward + radius * Math.sin(angle), level]));
      if (rim.includes(null)) return;
      const lowest = rim.reduce((low, at) => (at[1] > low[1] ? at : low));
      pen.font = type(500, "data");
      write(String(index + 1), lowest, tone(picked ? "blue-light" : scene.reached[index] ? "green" : "amber"), 11);
    });
    pen.font = type(500);
    if (ghost) write(`${ghost[2].toFixed(1)} m high, ${ghost[3].toFixed(1)} m radius`, onScreen(ghost), tone("blue-light"), -16);
    scene.events.forEach(({ text, spot }) => {
      const at = onScreen(spot);
      if (!at) return;
      pen.fillStyle = tone("ink");
      pen.beginPath();
      pen.arc(at[0], at[1], 3.5, 0, Math.PI * 2);
      pen.fill();
      write(text, at, tone("ink"), -14);
    });
    const overMotor = (motor) => onScreen(add(posed(scene.drone), turn(scene.drone.axes, [...MOTOR_PLACES[motor], 0.09]), scene.look.size));
    scene.planned.forEach(({ motor }) => {
      const at = overMotor(motor);
      if (!at) return;
      pen.strokeStyle = tone("red");
      pen.lineWidth = 2;
      pen.beginPath();
      pen.arc(at[0], at[1], Math.max(4, Math.min(16, at[2] * 0.02 * scene.look.size)), 0, Math.PI * 2);
      pen.stroke();
    });
    if (scene.planned.length) {
      const tops = scene.planned.map(({ motor }) => overMotor(motor)).filter(Boolean);
      const text = scene.planned.length === 1 ? scene.planned[0].text : `${scene.planned.length} motors break`;
      if (tops.length) write(text, [tops.reduce((sum, at) => sum + at[0], 0) / tops.length, Math.min(...tops.map((at) => at[1]))], tone("red"), -30);
    }
    const motor = scene.selected.kind === "motor" ? scene.selected.index : hover?.kind === "motor" ? hover.index : null;
    if (motor !== null) {
      const { drone } = scene;
      write(MOTOR_NAMES[motor], onScreen(add(posed(drone), turn(drone.axes, [...MOTOR_PLACES[motor], 0.09]), scene.look.size)), tone("ink"), -8);
    }
    drawMarks();
  }

  function drawMarks() {
    pen.font = type(400, "data");
    const near = lens.eye[0] < 0 ? -EDGE : EDGE;
    const front = lens.eye[1] < 0 ? -EDGE : EDGE;
    [-20, -10, 0, 10, 20].forEach((mark) => {
      [[mark, front, 0], [near, mark, 0]].forEach((spot, along) => {
        if (along && mark === front) return;
        const at = onScreen(spot);
        if (at && at[2] > 9) write(`${mark} m`, at, tone("quiet"), 14);
      });
    });
    drawCompass();
  }

  function drawCompass() {
    const [left, top, wide, high] = lens.seen;
    if (wide < COMPASS.smallest) return;
    const [x, y] = [left + COMPASS.inset, top + high - COMPASS.inset];
    LEVEL.map((way, axis) => ({ axis, depth: dot(way, lens.ahead), tip: [x + dot(way, lens.right) * COMPASS.size, y - dot(way, lens.up) * COMPASS.size] }))
      .sort((a, b) => b.depth - a.depth)
      .forEach(({ axis, tip }) => {
        const [across, down] = [tip[0] - x, tip[1] - y];
        const long = Math.hypot(across, down);
        pen.strokeStyle = pen.fillStyle = tone(AXES[axis]);
        pen.lineWidth = 1.25;
        pen.beginPath(); pen.moveTo(x, y); pen.lineTo(...tip); pen.stroke();
        if (long < COMPASS.letter) return;
        pen.font = type(400, "data");
        const spot = [tip[0] + (across / long) * COMPASS.letter, tip[1] + (down / long) * COMPASS.letter];
        pen.strokeStyle = faded("field", 0.85);
        pen.lineWidth = 3;
        pen.strokeText("XYZ"[axis], ...spot);
        pen.fillText("XYZ"[axis], ...spot);
      });
  }

  const fading = (strokes) => strokes.map(([from, to, [red, green, blue, share], wide]) => [from, to, [red, green, blue, share * fade], wide]);

  function heroPose() {
    const { drone, look, accent } = scene;
    return { drone, axes: drone.axes, spot: posed(drone), size: look.size, accent };
  }

  function wantedPoses(now) {
    return where === "sandbox" ? (scene ? [heroPose()] : []) : actions.poses(where, now);
  }

  function travelled(now) {
    const share = limit((now - trip.since) / trip.time, 0, 1);
    const wanted = wantedPoses(now);
    const first = trip.poses[0] || wanted[0];
    shownPoses = Array.from({ length: Math.max(trip.poses.length, wanted.length) }, (_, index) => {
      const own = smooth(limit((share - (index / COUNT) * 0.25) / 0.75, 0, 1));
      return blendPose(trip.poses[index] || { ...first, ...(wanted[index] && { drone: wanted[index].drone }), size: 0 }, wanted[index] || { ...wanted[0], size: 0 }, own);
    });
    if (trip.moves) {
      const eased = smooth(share);
      camera = blendView(trip.view, views[where], eased);
      trip.cover = trip.from.map((value, side) => value + (covered.to[side] - value) * eased);
    }
    return share;
  }

  function drawCrowd() {
    const now = performance.now();
    const share = trip ? travelled(now) : 1;
    if (!trip) shownPoses = wantedPoses(now);
    aim();
    renderer.begin(lens.matrix, lens.eye, { middle: camera.middle, lens: lens.rays });
    const alive = shownPoses.filter((pose) => pose.size > 0.05);
    renderer.once(true);
    alive.forEach(({ spot, size }) => renderer.draw(disc, stretch(size * 0.16, size * 0.16, 1, [spot[0], spot[1], 0.01]), { color: [0, 0, 0, 0.42], side: "both" }));
    renderer.once(false);
    renderer.depth(true);
    alive.forEach(({ drone, axes, spot, size, accent }) => {
      renderer.paints(paintsFor(accent));
      model.parts({ ...drone, axes }, spot, size).forEach(({ mesh, model: pose, burnt }) => renderer.draw(mesh, pose, { burnt }));
    });
    const strokes = alive.map(({ spot }) => [[spot[0], spot[1], 0], spot, [1, 1, 1, 0.16], 1]);
    fade = !trip?.moves ? 1 : where === "sandbox" ? limit(share * 2 - 1, 0, 1) : trip.left === "sandbox" ? limit(1 - share * 3, 0, 1) : 0;
    const extras = [];
    if (trip?.moves && scene && fade > 0 && (where === "sandbox" || trip.left === "sandbox")) { drawPath(extras); drawAreas(extras); }
    renderer.lines([...strokes, ...fading(extras)]);
    alive.forEach(({ drone, axes, spot, size }) => model.blur({ ...drone, axes }, spot, size, disc));
    renderer.depth(false, true);
    clearLabels();
    fade = 1;
    if (!trip?.moves && where === "train") drawMarks();
    if (share >= 1) { trip = null; camera = views[where]; }
  }

  function draw() {
    if (where !== "sandbox" || trip) { drawCrowd(); return; }
    aim();
    const { drone, accent, selected } = scene;
    const scale = scene.look.size;
    const middle = posed(drone);
    renderer.begin(lens.matrix, lens.eye, { middle: camera.middle, lens: lens.rays });
    renderer.paints(paintsFor(accent));
    const parts = model.parts(drone, middle, scale);
    renderer.once(true);
    parts.forEach(({ mesh, model: pose }) => renderer.draw(mesh, multiply(flatten, pose), { color: [0, 0, 0, 0.5], side: "both" }));
    renderer.once(false);
    renderer.depth(true);
    const strokes = [];
    const outline = 2 / (onScreen(middle)?.[2] || 100);
    const picked = ({ motor, blade }) => !blade && (selected.kind === "drone" ? scene.editable : selected.kind === "motor" && selected.index === motor);
    parts.filter((part) => !picked(part)).forEach(({ mesh, model: pose, burnt }) => renderer.draw(mesh, pose, { burnt }));
    renderer.mark(true);
    parts.filter(picked).forEach(({ mesh, model: pose, burnt }) => renderer.draw(mesh, pose, { burnt }));
    renderer.once(true);
    parts.filter(picked).forEach(({ mesh, model: pose }) => renderer.draw(mesh, pose, { color: [...PICKED, 1], push: outline, side: "back" }));
    renderer.once(false);
    drawPieces(drone);
    strokes.push([[middle[0], middle[1], 0], middle, [1, 1, 1, 0.2], 1]);
    drawPath(strokes);
    drawAreas(strokes);
    renderer.lines(strokes);
    if (scene.effects.blur) model.blur(drone, middle, scale, disc);
    drawWind();
    drawGizmo();
    renderer.depth(false, true);
    clearLabels();
    drawLabels();
    shownPoses = [heroPose()];
  }

  return {
    get camera() { return camera; },
    get where() { return where; },
    travel(next, time = 0) {
      const moves = next !== where;
      const from = hidden();
      if (time) trip = { since: performance.now(), time, moves: moves || Boolean(trip?.moves), left: moves ? where : trip?.left, poses: shownPoses.map((pose) => ({ ...pose })), view: { ...camera, middle: [...camera.middle] }, from, cover: from };
      else trip = null;
      where = next;
      if (!trip?.moves) camera = views[where];
      grab = hover = ghost = null;
      canvas.style.cursor = "default";
      dirty = true;
    },
    cover(sides, glide = true) {
      covered.from = glide ? hidden() : sides;
      covered.to = sides;
      covered.since = performance.now() - (glide ? 0 : GLIDE);
      dirty = true;
    },
    get motorUnderPointer() { return hover?.kind === "motor" ? hover.index : null; },
    blow(air) { if (scene) { scene.air = air; dirty = true; } },
    get busy() { return Boolean(grab); },
    update(next, follow) {
      const { middle } = views.sandbox;
      if (scene && follow) views.sandbox.middle = add(middle, minus(next.drone.spot, scene.drone.spot));
      views.sandbox.middle[2] = Math.max(0, views.sandbox.middle[2]);
      scene = next;
      dirty = true;
    },
    focus() {
      const { selected, areas, drone } = scene;
      const area = selected.kind === "area" && areas[selected.index];
      views.sandbox.middle = area ? area.slice(0, 3) : [...drone.spot];
      views.sandbox.distance = area ? Math.max(6, area[3] * 5) : scene.look.size * 0.95;
      dirty = true;
    },
    showAll(points) {
      const range = [0, 1, 2].map((axis) => [Math.min(...points.map((point) => point[axis])), Math.max(...points.map((point) => point[axis]))]);
      views.sandbox.middle = range.map(([low, high]) => (low + high) / 2);
      views.sandbox.distance = Math.max(scene.look.size * 1.7, 1.75 * Math.hypot(...range.map(([low, high]) => high - low)));
      dirty = true;
    },
    paint() {
      if (!canvas.clientWidth || (where === "sandbox" && !scene)) return;
      if (!dirty && !trip && !actions.moving(where)) return;
      dirty = false;
      draw();
    },
  };
}
