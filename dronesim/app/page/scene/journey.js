import { add } from "/scene/model.js";

export const COUNT = 36;

const mix = (from, to, share) => from + (to - from) * share;
const mixed = (from, to, share) => from.map((value, index) => mix(value, to[index], share));
const across = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const unit = (a) => a.map((value) => value / (Math.hypot(...a) || 1));
const flip = (rows) => [0, 1, 2].map((column) => rows.map((row) => row[column]));

export const smooth = (share) => (share < 0.5 ? 4 * share ** 3 : 1 - (2 - 2 * share) ** 3 / 2);

function mixedAxes(from, to, share) {
  if (share <= 0) return from;
  if (share >= 1) return to;
  const [ahead, , above] = flip(from.map((row, index) => mixed(row, to[index], share)));
  if (Math.hypot(...above) < 0.05 || Math.hypot(...ahead) < 0.05) return share < 0.5 ? from : to;
  const up = unit(above);
  const front = unit(add(ahead, up, -across(ahead, up)));
  const side = [up[1] * front[2] - up[2] * front[1], up[2] * front[0] - up[0] * front[2], up[0] * front[1] - up[1] * front[0]];
  return flip([front, side, up]);
}

export function blendPose(from, to, share) {
  return {
    drone: share > 0 ? to.drone : from.drone,
    spot: mixed(from.spot, to.spot, share),
    size: mix(from.size, to.size, share),
    accent: mixed(from.accent, to.accent, share),
    axes: mixedAxes(from.axes, to.axes, share),
    goal: to.size ? to.goal : null,
    gone: to.gone,
    safe: to.safe,
    name: to.name,
    word: to.word,
    tag: to.tag,
  };
}

export function blendView(from, to, share) {
  const around = Math.PI * 2;
  const apart = ((((to.yaw - from.yaw + Math.PI) % around) + around) % around) - Math.PI;
  return {
    yaw: from.yaw + apart * share,
    pitch: mix(from.pitch, to.pitch, share),
    distance: from.distance * (to.distance / from.distance) ** share,
    middle: mixed(from.middle, to.middle, share),
  };
}
