import { grown } from "/panels/layout.js";

const FACES = ['400 14px "IBM Plex Sans"', '500 14px "IBM Plex Sans"', '600 14px "IBM Plex Sans"', '400 14px "IBM Plex Mono"', '500 14px "IBM Plex Mono"'];
const known = new Map();

export function tone(name) {
  const key = `${name} ${document.body.classList.contains("strong")}`;
  if (!known.has(key)) known.set(key, getComputedStyle(document.body).getPropertyValue(`--${name}`).trim());
  return known.get(key);
}

export const rgb = (name) => [1, 3, 5].map((start) => parseInt(tone(name).slice(start, start + 2), 16) / 255);
export const faded = (name, share) => `rgba(${rgb(name).map((value) => Math.round(value * 255)).join(", ")}, ${share})`;
export const motorTone = (motor) => tone(`motor-${motor}`);
export const type = (weight = 400, face = "text", size = 12) => `${weight} ${size * grown()}px ${tone(face)}`;
export const fontsReady = Promise.allSettled(FACES.map((face) => document.fonts.load(face)));
