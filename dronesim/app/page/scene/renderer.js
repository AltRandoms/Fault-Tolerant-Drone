const HEAD = "#version 300 es\nprecision highp float;\n";

const LIT = [`${HEAD}
layout(location=0) in vec3 place; layout(location=1) in vec3 normal; layout(location=2) in float paint;
uniform mat4 camera, model; uniform float push; uniform vec3 paints[5];
out vec3 way, spot, color;
void main() {
  way = normalize(mat3(model) * normal);
  vec4 world = model * vec4(place, 1.0);
  world.xyz += way * push;
  spot = world.xyz; color = paints[int(paint + 0.5)];
  gl_Position = camera * world;
}`, `${HEAD}
in vec3 way, spot, color; uniform vec3 eye; uniform vec4 flatColor; uniform float burnt; out vec4 shown;
void main() {
  if (flatColor.a > 0.0) { shown = vec4(flatColor.rgb * flatColor.a, flatColor.a); return; }
  vec3 n = normalize(way), look = normalize(eye - spot);
  vec3 sun = normalize(vec3(0.35, -0.5, 0.85));
  vec3 base = mix(color, vec3(0.05), burnt);
  float key = max(dot(n, sun), 0.0), fill = max(dot(n, look), 0.0);
  float shine = pow(max(dot(n, normalize(sun + look)), 0.0), 40.0) * (1.0 - burnt);
  vec3 sky = mix(vec3(0.20, 0.20, 0.215), vec3(0.42, 0.43, 0.45), n.z * 0.5 + 0.5);
  shown = vec4(pow(base * (sky + 0.62 * key + 0.12 * fill) + 0.16 * shine, vec3(0.92)), 1.0);
}`];

const SKY = [`${HEAD}
layout(location=0) in vec3 place; uniform mat3 lens; out vec3 ray;
void main() { ray = lens * vec3(place.xy, 1.0); gl_Position = vec4(place.xy, 0.0, 1.0); }`, `${HEAD}
in vec3 ray; out vec4 shown;
void main() {
  float up = normalize(ray).z;
  vec3 color = mix(vec3(0.155, 0.180, 0.208), vec3(0.058, 0.068, 0.080), smoothstep(0.0, 0.45, up));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  shown = vec4(color + grain / 255.0, 1.0);
}`];

const PAINT = `float lines(vec2 at, float gap, float wide) {
  vec2 cell = at / gap, soft = max(fwidth(cell), 1e-5);
  vec2 off = abs(fract(cell - 0.5) - 0.5) / soft;
  float seen = clamp(1.0 - 2.5 * max(soft.x, soft.y), 0.0, 1.0);
  return (1.0 - min(min(off.x, off.y) / wide, 1.0)) * seen;
}
vec3 painted(vec2 spot) {
  float inside = step(max(abs(spot.x), abs(spot.y)), 20.0);
  vec3 color = mix(vec3(0.074, 0.085, 0.098), vec3(0.094, 0.109, 0.126), inside);
  float strength = mix(0.35, 1.0, inside);
  color += strength * (vec3(0.036, 0.042, 0.049) * lines(spot, 1.0, 1.0) + vec3(0.105, 0.124, 0.146) * lines(spot, 5.0, 1.2));
  vec2 middleLine = 1.0 - min(abs(spot) / fwidth(spot) / 1.1, 1.0);
  color = mix(color, vec3(0.62, 0.31, 0.28), middleLine.y * inside * 0.8);
  color = mix(color, vec3(0.37, 0.52, 0.32), middleLine.x * inside * 0.8);
  vec2 edge = abs(abs(spot) - 20.0) / fwidth(spot);
  float border = max(edge.x < 1.5 && abs(spot.y) < 20.0 ? 1.0 : 0.0, edge.y < 1.5 && abs(spot.x) < 20.0 ? 1.0 : 0.0);
  color = mix(color, vec3(0.38, 0.55, 0.71), border * 0.6);
  return color;
}
vec3 hazy(vec3 color, float far) { return mix(color, vec3(0.155, 0.180, 0.208), smoothstep(30.0, 190.0, far)); }`;

const GROUND = [`${HEAD}
layout(location=0) in vec3 place; uniform mat4 camera; uniform vec3 middle; out vec2 spot;
void main() { vec3 world = vec3(place.xy * 400.0 + middle.xy, 0.0); spot = world.xy; gl_Position = camera * vec4(world, 1.0); }`, `${HEAD}
in vec2 spot; uniform vec3 eye; out vec4 shown;
${PAINT}
void main() { shown = vec4(hazy(painted(spot), length(spot - eye.xy)), 1.0); }`];

const TERRAIN = [`${HEAD}
layout(location=0) in vec3 place; layout(location=1) in vec3 slope; uniform mat4 camera; uniform float tall; out vec3 spot; out vec2 rise;
void main() { spot = vec3(place.xy, place.z * tall); rise = slope.xy * tall; gl_Position = camera * vec4(spot, 1.0); }`, `${HEAD}
in vec3 spot; in vec2 rise; uniform vec3 eye; uniform float steepest; out vec4 shown;
${PAINT}
void main() {
  vec3 sun = normalize(vec3(0.75, -0.55, 0.8));
  float light = dot(normalize(vec3(-rise, 1.0)), sun) / sun.z;
  vec3 color = painted(spot.xy) + vec3(0.013, 0.015, 0.017) * spot.z;
  color *= clamp(1.0 + 1.3 * (light - 1.0), 0.42, 2.4);
  float slope = length(rise), soft = max(fwidth(slope), 1e-4), apart = (spot.x + spot.y) / 0.8, blur = max(fwidth(apart), 1e-4);
  float steep = smoothstep(steepest - soft, steepest + soft, slope);
  float stripe = (1.0 - smoothstep(1.0, 2.0, abs(fract(apart) - 0.5) / blur)) * clamp(1.4 - 3.0 * blur, 0.0, 1.0);
  float rim = 1.0 - smoothstep(0.2, 1.2, abs(slope - steepest) / soft);
  color = mix(color, vec3(0.27, 0.13, 0.12), 0.4 * steep);
  color = mix(color, vec3(0.72, 0.36, 0.31), max(stripe * steep * 0.32, rim * 0.6));
  shown = vec4(hazy(color, length(spot.xy - eye.xy)), 1.0);
}`];

const LINES = [`${HEAD}
layout(location=0) in vec3 from; layout(location=1) in vec3 to; layout(location=2) in vec2 corner; layout(location=3) in vec4 ink; layout(location=4) in float wide;
uniform mat4 camera; uniform vec2 size; out vec4 color; out float across;
void main() {
  vec4 a = camera * vec4(from, 1.0), b = camera * vec4(to, 1.0);
  const float near = 0.05;
  color = ink; across = corner.y;
  if (a.w < near && b.w < near) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (a.w < near) a = mix(b, a, (b.w - near) / (b.w - a.w));
  if (b.w < near) b = mix(a, b, (a.w - near) / (a.w - b.w));
  vec2 way = (b.xy / b.w - a.xy / a.w) * size;
  way = length(way) > 1e-4 ? normalize(way) : vec2(1.0, 0.0);
  vec4 end = corner.x < 0.0 ? a : b;
  vec2 shift = (vec2(-way.y, way.x) * corner.y + way * corner.x * 0.15) * (wide + 1.0) / size;
  gl_Position = end + vec4(shift * end.w, 0.0, 0.0);
}`, `${HEAD}
in vec4 color; in float across; out vec4 shown;
void main() { float a = color.a * smoothstep(1.0, 0.55, abs(across)); shown = vec4(color.rgb * a, a); }`];

const WIND = [`${HEAD}
uniform mat4 camera; uniform vec3 eye, middle, past[9]; uniform vec2 size; uniform float box, reach, speed, weight; uniform uint layer;
out float across, strength;
const float STEPS = 20.0;
vec4 chance(uint n) {
  uvec4 v = uvec4(n, n * 7u + 3u, n * 13u + 5u, n * 29u + 11u) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> 16u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4(v >> 8u) / 16777216.0;
}
float slower(float height) { return clamp(log(max(height, 0.05) / 0.0457) / 5.388, 0.05, 1.3); }
vec3 airAt(float share) {
  float at = clamp(share, 0.0, 1.0) * 8.0;
  int low = min(int(at), 7);
  return mix(past[low], past[low + 1], at - float(low));
}
vec3 swirl(vec3 spot, float loose) {
  float a = dot(spot, vec3(0.42, 0.23, 0.31)) + loose, b = dot(spot, vec3(-0.27, 0.46, 0.38)) + loose * 0.7;
  float c = dot(spot, vec3(1.05, -0.72, 0.60)) + loose * 1.6;
  vec3 slow = vec3(sin(b) * 0.7, cos(a) * 0.8, sin(a + 0.6 * sin(b)));
  vec3 quick = vec3(cos(c), sin(c * 0.9 + 1.0), sin(c + b)) * 0.28;
  return slow + quick;
}
void main() {
  uint id = uint(gl_InstanceID) + layer * 997u;
  vec4 seed = chance(id), more = chance(id + 4099u);
  float kind = id % 9u == 0u ? 2.0 : id % 3u == 0u ? 1.0 : 0.0;
  float turn = float(gl_VertexID / 2), corner = float(gl_VertexID % 2) * 2.0 - 1.0;
  float high = middle.z + box * 0.7 * (fract(seed.z - middle.z / (box * 0.7) + 0.5) - 0.5);
  float pace = slower(high) * (0.88 + 0.24 * more.x);
  vec2 cell = fract(seed.xy + (past[0].xy * pace - middle.xy) / box + 0.5) - 0.5;
  vec3 head = vec3(middle.xy + cell * box, high);
  float length_ = kind == 1.0 ? 0.05 : (kind == 2.0 ? 1.0 : mix(0.35, 0.9, more.y));
  float rough = clamp(speed * 0.11, 0.12, 1.0) * clamp(box / 18.0, 0.45, 2.0);
  vec4 points[3];
  vec3 here;
  for (int index = 0; index < 3; index++) {
    float share = clamp((turn + float(index) - 1.0) / STEPS, -0.05, 1.05);
    vec3 air = airAt(share * length_);
    vec3 spot = head + (air - past[0]) * pace;
    vec3 carried = spot - vec3(air.xy * 0.45, 0.0);
    vec3 lift = swirl(carried * clamp(22.0 / box, 0.55, 2.0), more.w * 2.2) * rough;
    lift.z *= smoothstep(0.0, 5.0, high);
    spot += lift;
    if (index == 1) here = spot;
    points[index] = camera * vec4(spot, 1.0);
  }
  float share = turn / STEPS;
  float away = length(here - eye);
  vec2 edge = smoothstep(vec2(0.5), vec2(0.34), abs(cell));
  float ends = smoothstep(0.0, 0.22, share) * pow(1.0 - share, 1.2);
  if (kind == 1.0) ends = smoothstep(0.0, 0.4, share) * smoothstep(1.0, 0.5, share);
  vec2 front = here.xy - past[0].xy;
  float gust = sin(dot(front, vec2(0.19, 0.11)) + 1.3 * sin(front.y * 0.13)) * 0.5 + 0.5;
  float seen = weight * (kind == 2.0 ? 0.09 : kind == 1.0 ? 0.80 : 0.78);
  strength = seen * ends * edge.x * edge.y * mix(0.35, 1.0, gust) * mix(0.45, 1.0, more.z);
  strength *= smoothstep(0.2, 5.0, speed) * 0.5 + 0.5;
  strength *= smoothstep(box * 0.02, box * 0.09, away) * smoothstep(box * 1.75, box * 0.6, away);
  strength *= smoothstep(0.02, 0.4, here.z) * smoothstep(0.5, 0.35, abs(high - middle.z) / (box * 0.7));
  across = corner;
  if (min(points[0].w, min(points[1].w, points[2].w)) < 0.05 || strength < 0.002) { strength = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 way = (points[2].xy / points[2].w - points[0].xy / points[0].w) * size;
  way = length(way) > 1e-3 ? normalize(way) : vec2(1.0, 0.0);
  float body = kind == 2.0 ? box * (0.010 + 0.02 * more.y) : 0.009;
  float wide = clamp(body * reach / points[1].w, kind == 1.0 ? 1.7 : mix(1.2, 2.0, more.z), kind == 2.0 ? 40.0 : 3.0);
  wide *= mix(0.45, 1.0, ends);
  gl_Position = points[1] + vec4(vec2(-way.y, way.x) * corner * wide * 2.0 / size * points[1].w, 0.0, 0.0);
}`, `${HEAD}
in float across, strength; out vec4 shown;
void main() {
  float a = strength * pow(max(1.0 - across * across, 0.0), 1.5);
  shown = vec4(vec3(0.82, 0.87, 0.92) * a, a);
}`];

export const multiply = (a, b) => {
  const out = new Float32Array(16);
  for (let column = 0; column < 4; column++) for (let row = 0; row < 4; row++) {
    for (let index = 0; index < 4; index++) out[column * 4 + row] += a[index * 4 + row] * b[column * 4 + index];
  }
  return out;
};

export const place = (axes, spot, scale = 1) => new Float32Array([
  axes[0][0] * scale, axes[1][0] * scale, axes[2][0] * scale, 0,
  axes[0][1] * scale, axes[1][1] * scale, axes[2][1] * scale, 0,
  axes[0][2] * scale, axes[1][2] * scale, axes[2][2] * scale, 0,
  ...spot, 1,
]);

export const stretch = (x, y, z, spot = [0, 0, 0]) => new Float32Array([x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, ...spot, 1]);
export const dropped = ([side, ahead], [x, y, level]) => new Float32Array([1, 0, side, 0, 0, 1, ahead, 0, 0, 0, 0, 0, 0, 0, level - side * x - ahead * y, 1]);
export const flatten = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);

export function hexColor(hex) {
  return [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16) / 255);
}

export function createRenderer(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: true, stencil: true, alpha: false });
  if (!gl) return null;

  function program([vertex, fragment]) {
    const made = gl.createProgram();
    [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]].forEach(([kind, source]) => {
      const shader = gl.createShader(kind);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(made, shader);
    });
    gl.linkProgram(made);
    const at = {};
    for (let index = 0; index < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); index++) {
      const name = gl.getActiveUniform(made, index).name.replace("[0]", "");
      at[name] = gl.getUniformLocation(made, name);
    }
    return { made, at };
  }

  const lit = program(LIT);
  const sky = program(SKY);
  const ground = program(GROUND);
  const terrain = program(TERRAIN);
  const lines = program(LINES);
  const wind = program(WIND);
  const nothing = gl.createVertexArray();

  function arrays(sizes, data) {
    const layout = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const stride = sizes.reduce((sum, size) => sum + size, 0) * 4;
    gl.bindVertexArray(layout);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    let offset = 0;
    sizes.forEach((size, index) => {
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, stride, offset);
      offset += size * 4;
    });
    return { layout, buffer };
  }

  const mesh = (numbers) => ({ ...arrays([3, 3, 1], new Float32Array(numbers)), count: numbers.length / 7 });
  const square = mesh([[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]].flatMap((point) => [...point, 0, 0, 0, 1, 0]));
  const strokes = arrays([3, 3, 2, 4, 1]);
  const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
  let view = null;

  gl.enable(gl.CULL_FACE);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  return {
    gl,
    mesh,
    drop(item) { gl.deleteBuffer(item.buffer); gl.deleteVertexArray(item.layout); },
    begin(camera, eye, { middle, lens, plain } = {}) {
      const ratio = window.devicePixelRatio || 1;
      const [width, height] = [Math.round(canvas.clientWidth * ratio), Math.round(canvas.clientHeight * ratio)];
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      view = { camera, eye, size: [canvas.clientWidth, canvas.clientHeight] };
      gl.viewport(0, 0, width, height);
      gl.clearColor(...(plain || [0.05, 0.06, 0.085]), 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      if (plain) return;
      gl.bindVertexArray(square.layout);
      gl.useProgram(sky.made);
      gl.uniformMatrix3fv(sky.at.lens, false, lens);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.useProgram(ground.made);
      gl.uniformMatrix4fv(ground.at.camera, false, camera);
      gl.uniform3fv(ground.at.eye, eye);
      gl.uniform3fv(ground.at.middle, middle);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    },
    depth(on, write = on) {
      (on ? gl.enable : gl.disable).call(gl, gl.DEPTH_TEST);
      gl.depthMask(write);
    },
    clearDepth() {
      gl.depthMask(true);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    },
    once(on) {
      (on ? gl.enable : gl.disable).call(gl, gl.STENCIL_TEST);
      gl.stencilFunc(gl.EQUAL, 0, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.INCR);
    },
    mark(on) {
      if (on) { gl.clearStencil(0); gl.clear(gl.STENCIL_BUFFER_BIT); }
      (on ? gl.enable : gl.disable).call(gl, gl.STENCIL_TEST);
      gl.stencilFunc(gl.ALWAYS, 1, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    },
    paints(list) {
      gl.useProgram(lit.made);
      gl.uniform3fv(lit.at.paints, list.flat());
    },
    draw(item, model, { color = [0, 0, 0, 0], burnt = 0, push = 0, side = "front" } = {}) {
      gl.useProgram(lit.made);
      (color[3] > 0 && color[3] < 1 ? gl.enable : gl.disable).call(gl, gl.BLEND);
      (side === "both" ? gl.disable : gl.enable).call(gl, gl.CULL_FACE);
      gl.cullFace(side === "back" ? gl.FRONT : gl.BACK);
      gl.uniformMatrix4fv(lit.at.camera, false, view.camera);
      gl.uniformMatrix4fv(lit.at.model, false, model);
      gl.uniform3fv(lit.at.eye, view.eye);
      gl.uniform4fv(lit.at.flatColor, color);
      gl.uniform1f(lit.at.burnt, burnt);
      gl.uniform1f(lit.at.push, push);
      gl.bindVertexArray(item.layout);
      gl.drawArrays(gl.TRIANGLES, 0, item.count);
    },
    terrain(item, { tall, steepest }) {
      gl.useProgram(terrain.made);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(terrain.at.camera, false, view.camera);
      gl.uniform3fv(terrain.at.eye, view.eye);
      gl.uniform1f(terrain.at.tall, tall);
      gl.uniform1f(terrain.at.steepest, Math.tan((steepest * Math.PI) / 180));
      gl.bindVertexArray(item.layout);
      gl.drawArrays(gl.TRIANGLES, 0, item.count);
    },
    wind({ past, speed, weight, layer, box, middle, reach, count }) {
      gl.useProgram(wind.made);
      gl.enable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(wind.at.camera, false, view.camera);
      gl.uniform3fv(wind.at.eye, view.eye);
      gl.uniform3fv(wind.at.middle, middle);
      gl.uniform3fv(wind.at.past, past);
      gl.uniform2fv(wind.at.size, view.size);
      gl.uniform1f(wind.at.weight, weight);
      gl.uniform1ui(wind.at.layer, layer);
      gl.uniform1f(wind.at.box, box);
      gl.uniform1f(wind.at.reach, reach);
      gl.uniform1f(wind.at.speed, speed);
      gl.bindVertexArray(nothing);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 42, count);
    },
    lines(segments) {
      if (!segments.length) return;
      const data = new Float32Array(segments.length * 78);
      let at = 0;
      segments.forEach(([from, to, color, wide]) => CORNERS.forEach((corner) => {
        data.set(from, at); data.set(to, at + 3); data.set(corner, at + 6); data.set(color, at + 8);
        data[at + 12] = wide;
        at += 13;
      }));
      gl.useProgram(lines.made);
      gl.enable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.uniformMatrix4fv(lines.at.camera, false, view.camera);
      gl.uniform2fv(lines.at.size, view.size);
      gl.bindVertexArray(strokes.layout);
      gl.bindBuffer(gl.ARRAY_BUFFER, strokes.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.TRIANGLES, 0, segments.length * 6);
    },
  };
}
