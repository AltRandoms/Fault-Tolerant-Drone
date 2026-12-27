import { COUNT, blendPose, blendView, smooth } from "/scene/journey.js";
import { BLADE_HEIGHT, FEET, MOTOR_NAMES, MOTOR_PLACES } from "/scene/drone.js";
import { calm } from "/panels/layout.js";
import { faded, rgb, tone, type } from "/panels/theme.js";
import { add, createModel, paintsFor, spun, turn } from "/scene/model.js";
import { arrowMesh, discMesh, wallMesh } from "/scene/shapes.js";
import { createTerrain } from "/scene/terrain.js";
import { cross, dot, limit, minus, unit } from "/scene/vectors.js";
import { createRenderer, dropped, flatten, multiply, place, stretch } from "/scene/renderer.js";

const VIEW_ANGLE = (42 * Math.PI) / 180;
const LEVEL = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const AXES = ["axis-x", "axis-y", "axis-z"];
const AXIS_COLORS = AXES.map(rgb);
const AREA = rgb("amber");
const REACHED = rgb("green");
const AIMED = [...AREA, 0.9];
const FAINT_AIM = [...AREA, 0.22];
const WAYPOINT = [...rgb("soft"), 0.75];
const FAINT_WAYPOINT = [...rgb("soft"), 0.2];
const LAND = rgb("tone-ground");
const TOUCH = matchMedia("(pointer: coarse)").matches;
const DIRECTED = ["Ridge", "Cliff"];
const RIDGE_WIDTH = 0.4;
const PICKED = rgb("blue");
const COMPASS = { size: 26, inset: 42, letter: 8, smallest: 420 };
const GLIDE = 200;
const STEER = 500;
const JUMP = 3;
const CATCH_UP = 160;
const CLOSE_UP = 16;
const LONGEST_FRAME = 50;
const IN_THE_WAY = 0.8;
const BEHIND = { pitch: 0.26, sizes: 1.15, raised: 0.12 };
const OVERHEAD = { pitch: 1.47, farther: 1.6, glide: 260 };
const EDGE = 20;
const GRAVITY = 9.81;
const PIECE_LIFE = 6;
const AREA_HALF = 1;
const NEW_RADIUS = 2;
const LOWEST = -8;
const WORKING_DISTANCE = 24;
const WISPS = 380;
const SMALLEST_AIR = 9;

const ring = ([side, forward, height]) => Array.from({ length: 33 }, (_, step) => [side + Math.cos((step * Math.PI) / 16), forward + Math.sin((step * Math.PI) / 16), height]);

export function createViewport(canvas, labels, actions) {
  const renderer = createRenderer(canvas);
  if (!renderer) return null;
  const pen = labels.getContext("2d");
  const model = createModel(renderer);
  const arrows = [0, 1, 2].map((axis) => renderer.mesh(arrowMesh(axis)));
  const disc = renderer.mesh(discMesh());
  const wall = renderer.mesh(wallMesh());
  const views = Object.fromEntries(Object.entries(actions.views).map(([name, view]) => [name, { ...view, middle: [...view.middle] }]));
  const FLAT = { terrain: createTerrain(), hills: null };
  const lands = {};
  let { terrain, hills } = FLAT;
  let tall = 1;
  let where = "sandbox";
  let camera = views[where];
  let trip = null;
  let steer = null;
  let trail = null;
  let shownPoses = [];
  let fade = 1;
  let scene = null;
  let lens = null;
  let grab = null;
  const fingers = new Map();
  let hover = null;
  let ghost = null;
  let stamp = null;
  let dirty = true;
  let framed = { start: [0, 0, 0], offset: [0, 0, 0] };
  const followed = (spot) => add(spot, framed.offset, 1 / (1 + Math.hypot(...minus(spot, framed.start)) / 6));
  const covered = { from: [0, 0, 0, 0], to: [0, 0, 0, 0], since: -GLIDE };

  const ground = (x, y) => tall * terrain.at(x, y);
  const landOf = (place) => lands[place] || FLAT;
  const above = ([x, y, height, ...others]) => [x, y, height + landOf("sandbox").terrain.at(x, y), ...others];
  const below = ([x, y, level, ...others]) => [x, y, level - landOf("sandbox").terrain.at(x, y), ...others];

  function layLand(share) {
    const land = landOf(where);
    if (!trip?.moves || trip.land === land) [{ terrain, hills }, tall] = [land, 1];
    else if (share < 0.5) [{ terrain, hills }, tall] = [trip.land, trip.tall * (1 - smooth(share * 2))];
    else [{ terrain, hills }, tall] = [land, smooth(share * 2 - 1)];
  }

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
      camera.middle[2] + camera.distance * Math.sin(camera.pitch),
    ];
    eye[2] = Math.max(ground(eye[0], eye[1]) + 0.15, eye[2]);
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

  function onTerrain(x, y, height) {
    if (terrain.flat) return onLevel(x, y, height);
    const ray = rayAt(x, y);
    const gap = (distance) => {
      const spot = add(lens.eye, ray, distance);
      return spot[2] - ground(spot[0], spot[1]) - height;
    };
    const side = Math.sign(gap(0));
    let far = 0.25;
    while (far < 150 && Math.sign(gap(far)) === side) far += 0.25;
    if (far >= 150) return null;
    let near = far - 0.25;
    for (let again = 0; again < 12; again++) {
      const middle = (near + far) / 2;
      if (Math.sign(gap(middle)) === side) near = middle; else far = middle;
    }
    return add(lens.eye, ray, far);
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
    const [x, y, level] = drone.spot;
    const near = Math.max(0, 1 - (level - ground(x, y)) / (3 * lift));
    const feet = MOTOR_PLACES.flatMap(([side, ahead]) => [[side, ahead, FEET], [side, ahead, BLADE_HEIGHT]]);
    const settled = level + lift * near;
    const sunk = feet.map((point) => add(drone.spot, turn(drone.axes, point), scale)).map((foot) => ground(foot[0], foot[1]) - foot[2] + level - settled);
    return [x, y, settled + Math.max(0, ...sunk)];
  }

  function gizmoSpot() {
    const { selected, editable, areas, drone } = scene;
    if (!editable) return null;
    if (selected.kind === "area" && areas[selected.index]) return areas[selected.index].slice(0, 3);
    if (selected.kind === "drone" && scene.tool !== "ground") return posed(drone);
    const piece = scene.pieces[selected.index];
    if (selected.kind === "piece" && piece) return onGround(piece);
    return null;
  }

  const onGround = ([, x, y]) => [x, y, ground(x, y)];
  const pieceEnd = ([, x, y, size, , way]) => [x + size * Math.sin((way * Math.PI) / 180), y + size * Math.cos((way * Math.PI) / 180)];
  const movesUp = () => scene.selected.kind !== "piece" || scene.pieces[scene.selected.index][0] !== "Flat";
  const editingLand = () => scene.editable && (scene.tool === "ground" || (scene.tool === "select" && ["ground", "piece"].includes(scene.selected.kind)));

  function outlineOf([kind, x, y, size, , way]) {
    const [sine, cosine] = [Math.sin((way * Math.PI) / 180), Math.cos((way * Math.PI) / 180)];
    return Array.from({ length: 49 }, (_, step) => {
      const angle = (step / 48) * Math.PI * 2;
      const [beside, ahead] = [size * Math.sin(angle) * (kind === "Ridge" ? RIDGE_WIDTH : 1), size * Math.cos(angle)];
      const spot = [x + beside * cosine + ahead * sine, y - beside * sine + ahead * cosine];
      return [...spot, ground(...spot) + 0.06];
    });
  }

  function hitPiece(x, y) {
    const near = (spot, most) => { const at = onScreen(spot); return at && Math.hypot(at[0] - x, at[1] - y) < most ? at[3] : null; };
    const { selected, pieces } = scene;
    const piece = selected.kind === "piece" && pieces[selected.index];
    if (piece) {
      const end = pieceEnd(piece);
      if (near([...end, ground(...end)], TOUCH ? 24 : 12) !== null) return { kind: "end", index: selected.index };
      const rim = DIRECTED.includes(piece[0]) ? [] : outlineOf(piece).map(onScreen);
      for (let step = 1; step < rim.length; step++) if (rim[step - 1] && rim[step] && gapToLine([x, y], rim[step - 1], rim[step]) < 7) return { kind: "end", index: selected.index };
    }
    return pieces.map((each, index) => ({ kind: "piece", index, depth: near(onGround(each), TOUCH ? 24 : 14) })).filter(({ depth }) => depth !== null).sort((a, b) => a.depth - b.depth)[0] || null;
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
      const gaps = LEVEL.map((way, axis) => {
        if (axis === 2 && !movesUp()) return Infinity;
        const [from, to] = [0.25, 1].map((share) => onScreen(add(spot, way, size * share)));
        return from && to && Math.hypot(to[0] - start[0], to[1] - start[1]) > 14 ? gapToLine([x, y], from, to) : Infinity;
      });
      const best = gaps.indexOf(Math.min(...gaps));
      if (gaps[best] < 9) return { kind: "axis", axis: best, of: scene.selected };
    }
    if (editingLand()) {
      const piece = hitPiece(x, y);
      if (piece || scene.tool === "ground") return piece;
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
    const body = onScreen(middle);
    const fromBody = body ? Math.hypot(body[0] - x, body[1] - y) : Infinity;
    MOTOR_PLACES.forEach(([side, ahead], index) => {
      const at = onScreen(add(middle, turn(drone.axes, [side, ahead, 0.02]), scene.look.size));
      if (at && Math.hypot(at[0] - x, at[1] - y) < Math.min(fromBody, Math.max(9, 0.034 * scene.look.size * at[2]))) hits.push({ kind: "motor", index, depth: at[3] - 0.05 });
    });
    if (fromBody < Math.max(14, 0.115 * scene.look.size * body[2])) hits.push({ kind: "drone", depth: body[3] });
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
    const flat = onTerrain(x, y, height) || onTerrain(x, y, 0);
    if (!flat || Math.max(Math.abs(flat[0]), Math.abs(flat[1])) > EDGE + 4) return null;
    return above([...inArena([flat[0], flat[1], height]), NEW_RADIUS]);
  }

  function pieceUnder(x, y) {
    const spot = onTerrain(x, y, 0);
    if (!spot || Math.max(Math.abs(spot[0]), Math.abs(spot[1])) > EDGE + 1) return null;
    return [scene.brush.kind, limit(spot[0], -EDGE, EDGE), limit(spot[1], -EDGE, EDGE), scene.brush.size, scene.brush.height, scene.brush.turn];
  }

  function pulled([kind, x, y, size, height, way], spot) {
    const [dx, dy] = [spot[0] - x, spot[1] - y];
    const turned = DIRECTED.includes(kind) ? (Math.round((Math.atan2(dx, dy) * 36) / Math.PI) * 5 + 360) % 360 : way;
    return [kind, x, y, limit(Math.hypot(dx, dy), ...scene.pieceSizes), height, turned];
  }

  function beginPiece(hit, x, y) {
    const { index } = hit.kind === "axis" ? hit.of : hit;
    const piece = [...scene.pieces[index]];
    const from = onGround(piece);
    if (hit.kind === "end") {
      const spot = onTerrain(x, y, 0) || onLevel(x, y, from[2]) || [...pieceEnd(piece), from[2]];
      const [dx, dy] = [spot[0] - piece[1], spot[1] - piece[2]];
      const share = piece[3] / (Math.hypot(dx, dy) || 1);
      const end = DIRECTED.includes(piece[0]) ? pieceEnd(piece) : [piece[1] + dx * share, piece[2] + dy * share];
      return { mode: "end", index, piece, level: spot[2], offset: [end[0] - spot[0], end[1] - spot[1]], x, y };
    }
    const axis = hit.kind === "axis" ? hit.axis : null;
    return { mode: "piece", index, piece, from, axis, start: axis === null ? onLevel(x, y, from[2]) : alongAxis(x, y, from, axis), x, y };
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
    const high = below(from)[2];
    const start = axis === null ? onTerrain(x, y, high) : alongAxis(x, y, from, axis);
    return { mode: "move", high, isArea, index, from, axis, start, moved: false };
  }

  const crowded = () => where === "train" || where === "compare";
  const able = () => scene && !trip?.moves && where in actions.views && !where.startsWith("menu");

  const zoom = (times) => { steer = null; camera.distance = limit(camera.distance * times, 0.8, 90); dirty = true; };

  function slide(dx, dy) {
    const share = 1 / onScreen(camera.middle)[2];
    const before = camera.middle;
    if (!trail) steer = null;
    camera.middle = add(add(camera.middle, lens.right, -dx * share), lens.up, dy * share);
    camera.middle[2] = Math.max(LOWEST, camera.middle[2]);
    if (trail) [trail.lead, trail.hold] = [trail.lead, trail.hold].map((away) => add(away, minus(camera.middle, before)));
  }

  function steerTo(view, time = STEER) {
    steer = { from: { ...camera, distance: camera.distance / (trail?.scale || 1), middle: [...camera.middle] }, to: { ...view, middle: [...view.middle] }, since: performance.now(), time: calm() ? 0 : time };
    dirty = true;
  }

  function guide(now) {
    if (!crowded() || trip?.moves) { steer = trail = null; return; }
    const steered = Boolean(steer);
    if (steer) {
      const share = steer.time ? limit((now - steer.since) / steer.time, 0, 1) : 1;
      Object.assign(camera, blendView(steer.from, steer.to, smooth(share)));
      steer = share < 1 ? steer : null;
      dirty = true;
    }
    const index = actions.crowd.followed();
    if (index === null || !shownPoses[index]) { trail = null; return; }
    const { spot } = shownPoses[index];
    if (trail?.index !== index) trail = { index, spot, lead: minus(camera.middle, spot), hold: [0, 0, 0], at: now, nose: null, scale: 1 };
    if (Math.hypot(...minus(spot, trail.spot)) > JUMP) trail.lead = add(trail.lead, minus(trail.spot, spot));
    const passed = Math.min(now - trail.at, LONGEST_FRAME);
    const share = calm() ? 1 : 1 - Math.exp(-passed / CATCH_UP);
    trail.lead = add(trail.lead, minus(trail.hold, trail.lead), share);
    camera.middle = add(spot, trail.lead);
    Object.assign(trail, { spot, at: now });
    if (Math.hypot(...minus(trail.lead, trail.hold)) > 0.01) dirty = true;
    const facing = actions.crowd.heading();
    if (facing === null) {
      if (trail.nose !== null) Object.assign(trail, { nose: null, hold: [0, 0, 0], scale: 1 });
      return;
    }
    const { nose } = facing;
    if (trail.nose === null) Object.assign(trail, { rest: 0, lift: camera.pitch - BEHIND.pitch, liftRest: 0, over: 0, hold: [0, 0, BEHIND.raised * shownPoses[index].size] });
    const cut = actions.crowd.cut();
    if (trail.nose === null || cut !== trail.cut) trail.beside = camera.yaw - nose - Math.round((camera.yaw - nose) / (2 * Math.PI)) * 2 * Math.PI;
    trail.beside += (trail.rest - trail.beside) * share;
    [trail.nose, trail.cut] = [nose, cut];
    camera.yaw = nose + trail.beside;
    trail.over += (Number(facing.spinning) - trail.over) * (calm() ? 1 : 1 - Math.exp(-passed / OVERHEAD.glide));
    trail.lift += (trail.liftRest - trail.lift) * share;
    camera.pitch = limit(BEHIND.pitch + (OVERHEAD.pitch - BEHIND.pitch) * trail.over + trail.lift, -0.35, 1.5);
    const scale = 1 + (OVERHEAD.farther - 1) * trail.over;
    camera.distance *= steered ? scale : scale / trail.scale;
    trail.scale = scale;
    if (Math.max(Math.abs(trail.rest - trail.beside), Math.abs(trail.liftRest - trail.lift), Math.abs(facing.spinning - trail.over)) > 0.005) dirty = true;
  }

  function droneUnder(x, y) {
    const near = shownPoses.map(({ spot, size }, index) => {
      const at = size > 0.05 && onScreen(spot);
      const away = at ? Math.hypot(at[0] - x, at[1] - y) : Infinity;
      return { index, away: away < Math.max(TOUCH ? 26 : 16, 0.17 * size * (at?.[2] || 0)) ? away : Infinity };
    });
    const best = near.reduce((a, b) => (b.away < a.away ? b : a), { index: null, away: Infinity });
    return best.index;
  }

  function pinched() {
    const [[ax, ay], [bx, by]] = [...fingers.values()];
    return { middle: [(ax + bx) / 2, (ay + by) / 2], apart: Math.max(20, Math.hypot(ax - bx, ay - by)) };
  }

  canvas.onpointerdown = (event) => {
    if (!able()) return;
    const [x, y] = pointer(event);
    if (event.pointerType === "touch") {
      fingers.set(event.pointerId, [x, y]);
      if (fingers.size > 1) {
        canvas.setPointerCapture(event.pointerId);
        if (grab?.mode === "edge" || grab?.moved) actions.settle();
        ghost = null;
        grab = { mode: "pinch", ...pinched() };
        return;
      }
    }
    document.activeElement?.blur();
    canvas.setPointerCapture(event.pointerId);
    if (event.button !== 0) { grab = { mode: "pan", x, y }; return; }
    if (where !== "sandbox") { grab = { mode: "orbit", x, y, click: true }; return; }
    if (scene.tool === "area") {
      const area = areaUnder(x, y);
      grab = area ? { mode: "new", area, x, y } : { mode: "orbit", x, y };
      return;
    }
    const hit = hitTest(x, y);
    if (!hit && scene.tool === "ground") {
      const piece = event.pointerType !== "touch" || fingers.size < 2 ? pieceUnder(x, y) : null;
      grab = piece ? { mode: "stamp", piece, x, y } : { mode: "orbit", x, y };
      ghost = null;
      dirty = true;
      return;
    }
    if (["piece", "end"].includes(hit?.kind) || hit?.of?.kind === "piece") {
      if (hit.kind === "piece") actions.select({ kind: "piece", index: hit.index });
      grab = beginPiece(hit, x, y);
      return;
    }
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
    if (fingers.has(event.pointerId)) fingers.set(event.pointerId, [x, y]);
    if (!grab) {
      if (where !== "sandbox") {
        const index = droneUnder(x, y);
        if (index !== (hover?.index ?? null)) { hover = index === null ? null : { kind: "crowd", index }; dirty = true; }
        canvas.style.cursor = hover ? "pointer" : "default";
        return;
      }
      ghost = scene.tool === "area" ? areaUnder(x, y) : null;
      stamp = null;
      const next = scene.tool === "area" ? null : hitTest(x, y);
      const changed = JSON.stringify([next?.kind, next?.index, next?.axis]) !== JSON.stringify([hover?.kind, hover?.index, hover?.axis]);
      hover = next;
      if (scene.tool === "ground" && !next && event.pointerType !== "touch") stamp = pieceUnder(x, y);
      if (changed || scene.tool !== "select") dirty = true;
      canvas.style.cursor = scene.tool === "area" || (scene.tool === "ground" && !hover && stamp) ? "crosshair" : !hover ? "default" : hover.kind === "motor" || !scene.editable ? "pointer" : ["edge", "end"].includes(hover.kind) ? "ew-resize" : "move";
      return;
    }
    dirty = true;
    if (grab.mode === "pinch") {
      if (fingers.size < 2) return;
      const next = pinched();
      zoom(grab.apart / next.apart);
      slide(next.middle[0] - grab.middle[0], next.middle[1] - grab.middle[1]);
      Object.assign(grab, next);
      return;
    }
    const [dx, dy] = [x - grab.x, y - grab.y];
    if (grab.mode === "orbit") {
      if (grab.click && Math.hypot(dx, dy) < 4) return;
      grab.click = false;
      steer = null;
      camera.yaw -= dx * 0.006;
      if (trail && trail.nose !== null) { trail.beside -= dx * 0.006; trail.rest -= dx * 0.006; trail.lift += dy * 0.006; trail.liftRest = limit(trail.liftRest + dy * 0.006, -1.4, 1.2); }
      camera.pitch = limit(camera.pitch + dy * 0.006, -0.35, 1.5);
      Object.assign(grab, { x, y });
    } else if (grab.mode === "pan") {
      slide(dx, dy);
      Object.assign(grab, { x, y });
    } else if (grab.mode === "new") {
      const flat = onLevel(x, y, grab.area[2]);
      if (flat && Math.hypot(dx, dy) > 6) grab.area[3] = limit(Math.hypot(flat[0] - grab.area[0], flat[1] - grab.area[1]), 0.5, 6);
      ghost = grab.area;
    } else if (grab.mode === "edge") {
      const [side, forward, height] = scene.areas[grab.index];
      const flat = onLevel(x, y, height);
      if (flat) actions.resizeArea(grab.index, limit(Math.hypot(flat[0] - side, flat[1] - forward), 0.5, 6));
    } else if (grab.mode === "stamp") {
      const spot = onLevel(x, y, ground(grab.piece[1], grab.piece[2]));
      if (spot && Math.hypot(dx, dy) > 6) grab.piece = pulled(grab.piece, spot);
    } else if (grab.mode === "end") {
      const spot = onLevel(x, y, grab.level);
      if (!spot || (!grab.moved && Math.hypot(dx, dy) < 3)) return;
      grab.moved = true;
      actions.changePiece(grab.index, pulled(grab.piece, [spot[0] + grab.offset[0], spot[1] + grab.offset[1]]));
    } else if (grab.mode === "piece") {
      if (!grab.moved && Math.hypot(dx, dy) < 4) return;
      const now = grab.axis === null ? onLevel(x, y, grab.from[2]) : alongAxis(x, y, grab.from, grab.axis);
      if (now === null || grab.start === null) return;
      grab.moved = true;
      const [kind, side, forward, size, height, way] = grab.piece;
      const [right, ahead, up] = grab.axis === null ? minus(now, grab.start) : LEVEL[grab.axis].map((share) => share * (now - grab.start));
      const change = grab.axis === 2 ? (kind === "Dip" ? -up : up) : 0;
      actions.changePiece(grab.index, [kind, limit(side + right, -EDGE, EDGE), limit(forward + ahead, -EDGE, EDGE), size, limit(height + change, ...scene.pieceHeights), way]);
    } else if (grab.mode === "move") {
      if (!grab.moved && Math.hypot(dx, dy) < 4) return;
      if (!grab.moved && !grab.isArea) actions.liftDrone(grab.from);
      grab.moved = true;
      const now = grab.axis === null ? onTerrain(x, y, grab.high) : alongAxis(x, y, grab.from, grab.axis);
      if (now === null || grab.start === null) return;
      const goal = grab.axis === null ? add(grab.from, minus(now, grab.start)) : add(grab.from, LEVEL[grab.axis], now - grab.start);
      const spot = inArena([goal[0], goal[1], grab.axis === 2 ? grab.high + now - grab.start : grab.high]);
      if (grab.isArea) actions.moveArea(grab.index, spot);
      else actions.moveDrone(spot);
    }
  };

  canvas.onpointerup = canvas.onpointercancel = (event) => {
    fingers.delete(event.pointerId);
    if (!grab || (grab.mode === "pinch" && fingers.size)) return;
    const done = grab;
    grab = null;
    dirty = true;
    if (where !== "sandbox") {
      if (done.click && event.type === "pointerup") actions.crowd.pick(droneUnder(...pointer(event)));
      return;
    }
    if (done.mode === "pinch") return;
    if (event.type === "pointercancel") { actions.settle(); return; }
    if (done.mode === "stamp") { stamp = null; actions.addPiece(done.piece); }
    if (done.mode === "new") { ghost = null; actions.addArea(below(done.area)); }
    if (done.mode === "orbit" && done.click) actions.select({ kind: scene.selected.kind === "piece" ? "ground" : "drone" });
    if (done.mode === "edge" || done.moved) actions.settle();
  };
  canvas.onpointerleave = () => { if (!grab) { hover = ghost = stamp = null; dirty = true; } };
  canvas.ondblclick = (event) => {
    if (!able()) return;
    if (crowded()) {
      const index = droneUnder(...pointer(event));
      if (index !== null) actions.crowd.isolate(index);
      return;
    }
    if (scene.tool !== "select") return;
    const hit = hitTest(...pointer(event));
    if (hit?.kind === "motor") actions.toggleMotor(hit.index);
  };
  canvas.oncontextmenu = (event) => event.preventDefault();
  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (!able()) return;
    zoom(Math.exp(event.deltaY * 0.001));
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
      const ring = (level, share, wide, lies = false) => {
        const at = (angle) => {
          const [x, y] = [side + radius * Math.cos(angle), forward + radius * Math.sin(angle)];
          return [x, y, lies ? ground(x, y) + level : level];
        };
        for (let step = 0; step < 48; step++) {
          const [a, b] = [step, step + 1].map((at) => (at / 48) * Math.PI * 2);
          strokes.push([at(a), at(b), [...color, share], wide]);
        }
      };
      ring(height, passed ? 0.45 : 0.9, picked ? 1.7 : 1.1);
      ring(terrain.flat ? 0.01 : 0.05, 0.28, 1, true);
      strokes.push([[side, forward, ground(side, forward)], middle, [...color, 0.35], 1]);
    });
  }

  const placing = () => (grab?.mode === "stamp" ? grab.piece : stamp);

  function drawPieces(strokes) {
    if (!editingLand()) return;
    const draft = placing();
    [...scene.pieces.map((piece, index) => ({ piece, index })), ...(draft ? [{ piece: draft, index: -1 }] : [])].forEach(({ piece, index }) => {
      const picked = index === -1 || (scene.selected.kind === "piece" && scene.selected.index === index);
      const color = picked ? PICKED : LAND;
      const rim = outlineOf(piece);
      rim.slice(1).forEach((spot, at) => strokes.push([rim[at], spot, [...color, picked ? 0.95 : 0.5], picked ? 1.7 : 1.1]));
      if (!picked || !DIRECTED.includes(piece[0])) return;
      const end = pieceEnd(piece);
      const line = Array.from({ length: 13 }, (_, step) => [0, 1].map((axis) => piece[axis + 1] + ((end[axis] - piece[axis + 1]) * step) / 12)).map((spot) => [...spot, ground(...spot) + 0.06]);
      line.slice(1).forEach((spot, at) => strokes.push([line[at], spot, [...color, 0.7], 1.1]));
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

  function drawBroken(drone) {
    if (!scene.effects.pieces) return;
    const scale = scene.look.size;
    drone.breaks.forEach(({ motor, age, from }) => {
      if (age < 0 || age > PIECE_LIFE) return;
      [0, 1].forEach((half) => {
        const way = 0.9 + motor * 1.7 + half * Math.PI;
        const [x, y] = MOTOR_PLACES[motor];
        const origin = add(from.spot, turn(from.axes, [x, y, BLADE_HEIGHT]), scale);
        const speed = add(turn(from.axes, [2.4 * Math.cos(way), 2.4 * Math.sin(way), 1.6 + half * 0.7]), from.speed);
        const at = (time) => [origin[0] + speed[0] * time, origin[1] + speed[1] * time, origin[2] + speed[2] * time - (GRAVITY * time * time) / 2];
        const floor = ([x, y]) => ground(x, y) + 0.012;
        let landing = 0;
        while (landing < age && at(landing)[2] >= floor(at(landing))) landing += 0.01;
        const time = Math.min(age, landing);
        const spot = at(time);
        spot[2] = Math.max(floor(spot), spot[2]);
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
    arrows.forEach((arrow, axis) => (axis < 2 || movesUp()) && renderer.draw(arrow, stretch(size, size, size, spot), { color: [...(axis === active ? rgb("ink") : AXIS_COLORS[axis]), 1], side: "both" }));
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
    if (ghost) write(`${below(ghost)[2].toFixed(1)} m high, ${ghost[3].toFixed(1)} m radius`, onScreen(ghost.slice(0, 3)), tone("blue-light"), -16);
    if (ghost && hills && terrain.steepness(ghost[0], ghost[1]) > hills.steepest) write("Too steep to land here", onScreen([ghost[0], ghost[1], ground(ghost[0], ghost[1])]), tone("red"), 14);
    drawNames();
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

  function drawNames() {
    if (!editingLand()) return;
    const dot = (spot, color, size) => {
      const at = onScreen(spot);
      if (!at) return;
      pen.beginPath();
      pen.arc(at[0], at[1], size, 0, Math.PI * 2);
      pen.fillStyle = color;
      pen.fill();
      pen.lineWidth = 1.5;
      pen.strokeStyle = tone("field");
      pen.stroke();
    };
    scene.pieces.forEach((piece, index) => {
      const picked = scene.selected.kind === "piece" && scene.selected.index === index;
      dot(onGround(piece), tone(picked ? "blue-light" : "tone-ground"), picked ? 4 : 5);
      if (picked) dot([...pieceEnd(piece), ground(...pieceEnd(piece))], tone("blue-light"), TOUCH ? 8 : 5);
      if (picked || hover?.kind === "piece" && hover.index === index) write(piece[0], onScreen(onGround(piece)), tone(picked ? "blue-light" : "ink"), 18);
    });
    const draft = placing();
    if (draft) write(`${draft[0]}, ${draft[3].toFixed(1)} m`, onScreen(onGround(draft)), tone("blue-light"), -16);
  }

  function drawMarks() {
    pen.font = type(400, "data");
    const near = lens.eye[0] < 0 ? -EDGE : EDGE;
    const front = lens.eye[1] < 0 ? -EDGE : EDGE;
    [-20, -10, 0, 10, 20].forEach((mark) => {
      [[mark, front, 0], [near, mark, 0]].map(above).forEach((spot, along) => {
        if (along && mark === front) return;
        const at = onScreen(spot);
        if (at && at[2] > 9 && !(at[0] < lens.seen[0] + 110 && at[1] > lens.seen[1] + lens.seen[3] - 110)) write(`${mark} m`, at, tone("quiet"), 14);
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
      return blendPose(trip.poses[index] || { ...first, ...(wanted[index] && { drone: wanted[index].drone }), size: 0 }, wanted[index] || { ...(wanted[0] || trip.poses[index]), size: 0 }, own);
    });
    if (trip.moves) {
      const eased = smooth(share);
      camera = blendView(trip.view, views[where], eased);
      trip.cover = trip.from.map((value, side) => value + (covered.to[side] - value) * eased);
    }
    return share;
  }

  function clearTheWay() {
    const kept = crowded() && !trip?.moves ? actions.crowd.followed() : null;
    if (kept === null) return;
    shownPoses = shownPoses.map((pose, index) => {
      const share = index === kept || !pose.size ? 1 : limit(Math.hypot(...minus(pose.spot, lens.eye)) / (pose.size * IN_THE_WAY) - 1, 0, 1);
      return share < 1 ? { ...pose, size: pose.size * share } : pose;
    });
  }

  function drawCrowd() {
    const now = performance.now();
    const share = trip ? travelled(now) : 1;
    if (!trip) shownPoses = wantedPoses(now);
    guide(now);
    const picked = crowded() && !trip?.moves ? actions.crowd.picked() : null;
    layLand(share);
    aim();
    clearTheWay();
    renderer.begin(lens.matrix, lens.eye, { middle: camera.middle, lens: lens.rays });
    drawHills();
    const alive = shownPoses.filter((pose) => pose.size > 0.05);
    const chosen = alive.length > 1 && shownPoses[picked]?.size > 0.05 ? shownPoses[picked] : null;
    renderer.once(true);
    alive.forEach(({ spot, size }) => renderer.draw(disc, stretch(size * 0.16, size * 0.16, 1, [spot[0], spot[1], ground(spot[0], spot[1]) + (tall && hills ? 0.05 : 0.01)]), { color: [0, 0, 0, 0.42], side: "both" }));
    renderer.once(false);
    renderer.depth(true);
    const solid = ({ drone, axes, spot, size, accent }) => {
      renderer.paints(paintsFor(accent));
      const parts = model.parts({ ...drone, axes }, spot, size);
      parts.forEach(({ mesh, model: pose, burnt }) => renderer.draw(mesh, pose, { burnt }));
      return parts;
    };
    alive.filter((pose) => pose !== chosen).forEach(solid);
    if (chosen) {
      renderer.mark(true);
      const parts = solid(chosen).filter(({ blade }) => !blade);
      renderer.once(true);
      parts.forEach(({ mesh, model: pose }) => renderer.draw(mesh, pose, { color: [...PICKED, 1], push: 2 / (onScreen(chosen.spot)?.[2] || 100), side: "back" }));
      renderer.once(false);
    }
    const strokes = alive.map(({ spot }) => [[spot[0], spot[1], ground(spot[0], spot[1])], spot, [1, 1, 1, 0.16], 1]);
    alive.forEach(({ goal: aimed, spot }) => {
      if (!aimed) return;
      const [side, forward] = aimed;
      const edge = ring(aimed);
      edge.slice(1).forEach((point, step) => strokes.push([edge[step], point, AIMED, 1.6]));
      strokes.push([[side, forward, 0], aimed, FAINT_AIM, 1], [spot, aimed, FAINT_AIM, 1]);
    });
    if (crowded() && !trip?.moves) {
      actions.crowd.trails().forEach(({ points, now: time, flown, ahead }) => points.forEach((point, at) => {
        if (at) strokes.push([points[at - 1].spot, point.spot, point.time <= time ? flown : ahead, point.time <= time ? 1.7 : 1.1]);
      }));
      actions.crowd.areas().forEach((area) => {
        const rim = ring(area);
        rim.slice(1).forEach((point, step) => strokes.push([rim[step], point, WAYPOINT, 1.4]));
        strokes.push([[area[0], area[1], ground(area[0], area[1])], area, FAINT_WAYPOINT, 1]);
      });
    }
    fade = !trip?.moves ? 1 : where === "sandbox" ? limit(share * 2 - 1, 0, 1) : trip.left === "sandbox" ? limit(1 - share * 3, 0, 1) : 0;
    const extras = [];
    if (trip?.moves && scene && fade > 0 && (where === "sandbox" || trip.left === "sandbox")) { drawPath(extras); drawAreas(extras); }
    renderer.lines([...strokes, ...fading(extras)]);
    if (scene?.effects.blur !== false) alive.forEach(({ drone, axes, spot, size }) => model.blur({ ...drone, axes }, spot, size, disc));
    renderer.depth(false, true);
    clearLabels();
    fade = 1;
    if (!trip?.moves && crowded()) { actions.crowd.areas().forEach((area, index) => write(String(index + 1), onScreen(area), tone("ink"))); drawTags(picked); drawNumbers(picked); drawMarks(); }
    if (share >= 1) { trip = null; camera = views[where]; }
  }

  function drawTags(picked) {
    shownPoses.forEach(({ spot, size, tag }, index) => {
      const at = tag && size > 0.05 && index !== picked && index !== hover?.index && onScreen(add(spot, [0, 0, 0.16 * size]));
      if (!at) return;
      pen.beginPath();
      pen.arc(at[0], at[1] - 7, 4, 0, 2 * Math.PI);
      pen.lineWidth = 2;
      pen.strokeStyle = faded("field", 0.85);
      pen.stroke();
      pen.fillStyle = tag;
      pen.fill();
    });
  }

  function drawNumbers(picked) {
    [...new Set([picked, hover?.index ?? null])].filter((index) => index !== null && shownPoses[index]).forEach((index) => {
      const { spot, size, gone, safe, name, word } = shownPoses[index];
      if (size < 0.05 && !(gone && index === picked)) return;
      const at = onScreen(add(spot, [0, 0, 0.14 * size]));
      write(`${name || `Drone ${index + 1}`}${gone || safe ? ` ${word || (gone ? "crashed" : "landed")}` : ""}`, at, tone(gone ? "red" : safe ? "green" : index === picked ? "blue-light" : "ink"), -12);
    });
  }

  function drawHills() {
    if (!hills || !tall) return;
    renderer.depth(true);
    renderer.terrain(hills.mesh, { tall, steepest: hills.steepest });
    renderer.depth(true, false);
  }

  function draw() {
    if (where !== "sandbox" || trip) { drawCrowd(); return; }
    layLand(1);
    aim();
    const { drone, accent, selected } = scene;
    const scale = scene.look.size;
    const middle = posed(drone);
    renderer.begin(lens.matrix, lens.eye, { middle: camera.middle, lens: lens.rays });
    drawHills();
    const [side, forward] = middle;
    const shadow = terrain.flat ? flatten : dropped(terrain.slope(side, forward), [side, forward, ground(side, forward) + 0.05]);
    renderer.paints(paintsFor(accent));
    const parts = model.parts(drone, middle, scale);
    if (hills) {
      renderer.depth(false, false);
      renderer.mark(true);
      renderer.mark(false);
      renderer.once(true);
      parts.forEach(({ mesh, model: pose }) => renderer.draw(mesh, pose, { color: [0.75, 0.8, 0.86, 0.3], side: "both" }));
      renderer.once(false);
      renderer.depth(true, false);
    }
    renderer.once(true);
    parts.forEach(({ mesh, model: pose }) => renderer.draw(mesh, multiply(shadow, pose), { color: [0, 0, 0, 0.5], side: "both" }));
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
    drawBroken(drone);
    strokes.push([[side, forward, ground(side, forward)], middle, [1, 1, 1, 0.2], 1]);
    drawPath(strokes);
    drawAreas(strokes);
    drawPieces(strokes);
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
    get travelling() { return Boolean(trip); },
    refresh() { dirty = true; },
    approachTo() {
      const pose = shownPoses[actions.crowd.picked()];
      if (crowded() && pose) steerTo({ ...camera, middle: pose.spot, distance: Math.min(camera.distance, CLOSE_UP) });
    },
    chase() { steerTo({ ...camera, distance: BEHIND.sizes * (shownPoses[actions.crowd.picked()]?.size || CLOSE_UP / 3) }); },
    approach() { if (camera.distance > CLOSE_UP) steerTo({ ...camera, distance: CLOSE_UP }); },
    wholeCrowd() { if (crowded()) steerTo(actions.views[where]); },
    travel(next, time = 0) {
      const moves = next !== where;
      const from = hidden();
      if (time) trip = { since: performance.now(), time, moves: moves || Boolean(trip?.moves), left: moves ? where : trip?.left, tall, land: Object.values(lands).find((land) => land.terrain === terrain) || FLAT, poses: shownPoses.map((pose) => ({ ...pose })), view: { ...camera, middle: [...camera.middle] }, from, cover: from };
      else trip = null;
      where = next;
      if (!trip?.moves) camera = views[where];
      grab = hover = ghost = stamp = null;
      canvas.style.cursor = "default";
      dirty = true;
    },
    cover(sides, glide = true) {
      if (sides.every((side, axis) => side === covered.to[axis])) return;
      covered.from = glide ? hidden() : sides;
      covered.to = sides;
      covered.since = performance.now() - (glide ? 0 : GLIDE);
      dirty = true;
    },
    get motorUnderPointer() { return hover?.kind === "motor" ? hover.index : null; },
    blow(air) { if (scene) { scene.air = air; dirty = true; } },
    letGo() { grab = ghost = stamp = null; dirty = true; },
    get busy() { return Boolean(grab); },
    get seen() { return lens?.seen; },
    groundAt: (x, y, place = "sandbox") => landOf(place).terrain.at(x, y),
    steepness: (x, y) => landOf("sandbox").terrain.steepness(x, y),
    shape(facts, place = "sandbox") {
      const old = lands[place];
      const made = createTerrain(facts);
      lands[place] = { terrain: made, hills: made.flat ? null : { mesh: renderer.mesh(made.numbers()), steepest: facts.steepest } };
      if (trip && trip.land === old) trip.land = lands[place];
      if (old?.hills) renderer.drop(old.hills.mesh);
      if (!trip) layLand(1);
      dirty = true;
    },
    update(next, follow) {
      const { middle } = views.sandbox;
      if (scene && follow) views.sandbox.middle = add(middle, minus(followed(next.drone.spot), followed(scene.drone.spot)));
      views.sandbox.middle[2] = Math.max(LOWEST, views.sandbox.middle[2]);
      scene = { ...next, areas: next.areas.map(above) };
      dirty = true;
    },
    focus() {
      const { selected, areas, drone } = scene;
      const area = selected.kind === "area" && areas[selected.index];
      const piece = selected.kind === "piece" && scene.pieces[selected.index];
      if (piece) { views.sandbox.middle = onGround(piece); views.sandbox.distance = Math.max(10, piece[3] * 4); dirty = true; return; }
      views.sandbox.middle = area ? area.slice(0, 3) : [...drone.spot];
      views.sandbox.distance = area ? Math.max(6, area[3] * 5) : scene.look.size * 0.95;
      dirty = true;
    },
    zoom(times) { if (able()) zoom(times); },
    stepBack() {
      if (views.sandbox.distance >= WORKING_DISTANCE) return;
      views.sandbox.distance = WORKING_DISTANCE;
      views.sandbox.pitch = Math.max(0.6, views.sandbox.pitch);
      const { middle } = views.sandbox;
      views.sandbox.middle = [middle[0], middle[1], ground(middle[0], middle[1])];
      dirty = true;
    },
    showAll(points, beside = 0) {
      const range = [0, 1, 2].map((axis) => [Math.min(...points.map((point) => point[axis])), Math.max(...points.map((point) => point[axis]))]);
      views.sandbox.middle = range.map(([low, high]) => (low + high) / 2);
      aim();
      const [left, top, edge, bottom] = covered.to;
      const [wide, high] = [canvas.clientWidth - left - edge, canvas.clientHeight - top - bottom].map((size) => Math.max(80, size));
      const reach = high / 2 / Math.tan(VIEW_ANGLE / 2);
      const [halfWide, halfHigh] = [wide - beside, high].map((size) => Math.max(30, size / 2 - Math.min(70, size * 0.17)) / reach);
      const needed = points.map((point) => {
        const away = minus(point, views.sandbox.middle);
        return Math.max(Math.abs(dot(away, lens.right)) / halfWide, Math.abs(dot(away, lens.up)) / halfHigh) - dot(away, lens.ahead);
      });
      views.sandbox.distance = limit(Math.max(...needed), scene.look.size * 2.2, 90);
      views.sandbox.middle = add(views.sandbox.middle, lens.right, (-beside / 2 / reach) * views.sandbox.distance);
      framed = { start: points[0], offset: minus(views.sandbox.middle, points[0]) };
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
