import { add } from "/scene/model.js";

export const minus = (a, b) => add(a, b, -1);
export const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => a.map((value) => value / (Math.hypot(...a) || 1));
export const limit = (value, low, high) => Math.min(high, Math.max(low, value));
