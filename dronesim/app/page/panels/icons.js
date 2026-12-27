const icon = (d, fill) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${fill}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const line = (d) => icon(d, "none");
const outline = (d) => icon(d, "none").replace('stroke-width="1.75"', 'stroke-width="1.3"');
const solid = (d) => icon(d, "currentColor");

const little = (x, y, size) => `<g transform="translate(${x} ${y}) scale(${size})"><path d="M-5-2.4 5 2.4M5-2.4-5 2.4"/><ellipse cx="-6" cy="-3" rx="3.4" ry="1.6"/><ellipse cx="6" cy="-3" rx="3.4" ry="1.6"/><ellipse cx="-6" cy="3" rx="3.4" ry="1.6"/><ellipse cx="6" cy="3" rx="3.4" ry="1.6"/><path class="face" d="m0-2 3.4 2L0 2l-3.4-2z"/></g>`;
const thin = (d) => outline(d).replace('stroke-width="1.3"', 'stroke-width="1.1"');

export const ICONS = {
  home: line('<path d="M4 11.5 12 5l8 6.5V20h-5.5v-5h-5v5H4z"/>'),
  sandbox: thin(`${little(12, 9, 1)}<path d="m12 15 8 3-8 3-8-3z"/>`),
  train: thin([6, 12, 18].flatMap((y) => [little(6.5, y, 0.5), little(17.5, y, 0.5)]).join("")),
  compare: thin(`${little(5.8, 8, 0.56)}${little(18.2, 15, 0.56)}<path d="M12 3.5v17M2.5 20h6.6M14.9 20h6.6"/>`),
  drone: outline('<path class="face" d="m12 8.7 4.3 2.1-4.3 2.1-4.3-2.1z"/><path d="m7.7 10.8 4.3 2.1 4.3-2.1v2.4L12 15.3l-4.3-2.1zM12 12.9v2.4M8.6 10.4 6 8.2M15.4 10.4 18 8.2M8.6 13.7 6 16M15.4 13.7 18 16"/><ellipse cx="5.4" cy="7" rx="3.7" ry="1.7"/><ellipse cx="18.6" cy="7" rx="3.7" ry="1.7"/><ellipse cx="5.4" cy="17.2" rx="3.7" ry="1.7"/><ellipse cx="18.6" cy="17.2" rx="3.7" ry="1.7"/>'),
  motors: outline('<ellipse class="face" cx="12" cy="12" rx="5" ry="2.2"/><path d="M7 12v6.3c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V12M12 12V6.5"/><path d="M12 6.5C9 3.6 4.5 3.4 2.5 5.2c2.2 1.8 6.5 2.3 9.5 1.3M12 6.5c3 2.9 7.5 3.1 9.5 1.3-2.2-1.8-6.5-2.3-9.5-1.3"/>'),
  pilot: outline('<path class="face" d="m12 11.5 8.5 3.7L12 19l-8.5-3.8z"/><path d="M3.5 15.2v2.3L12 21.3l8.5-3.8v-2.3M12 19v2.3M12 15.2V8.6"/><circle cx="12" cy="5.6" r="3"/>'),
  route: outline('<ellipse class="face" cx="6.5" cy="18.5" rx="4" ry="2"/><ellipse class="face" cx="17.5" cy="5.5" rx="4" ry="2"/><path d="M6.5 18.5c0-7 11-5 11-13"/>'),
  area: outline('<ellipse class="face" cx="12" cy="6.5" rx="8.5" ry="3.5"/><path d="M12 6.5v12.3"/><ellipse cx="12" cy="18.8" rx="4.5" ry="1.9"/>'),
  ground: outline('<path class="face" d="M2.5 15.5C6 15 7 8 10 8s3.5 4.5 5.5 4.5S18.5 10.5 21.5 10.5V16L12 21z"/><path d="M2.5 15.5 12 21l9.5-5M12 21v-8.5"/>'),
  wind: outline('<path d="M4 3v18M4 5.2l3.3-1M4 11.8l3.3 1"/><ellipse class="face" cx="7.3" cy="8.5" rx="1.7" ry="4.3"/><path d="M7.3 4.2 20 7.5M7.3 12.8 20 12M12 5.4c1 1.6 1 5.5 0 7.1"/><ellipse cx="20" cy="9.75" rx="1" ry="2.25"/>'),
  wear: outline('<ellipse class="face" cx="12" cy="5" rx="6.5" ry="2.2"/><path d="M5.5 5c0 4.2 5.5 4.8 5.5 7s-5.5 2.8-5.5 7M18.5 5c0 4.2-5.5 4.8-5.5 7s5.5 2.8 5.5 7"/><path d="M5.5 19c0 1.2 2.9 2.2 6.5 2.2s6.5-1 6.5-2.2"/><path d="M9 18.2 12 16l3 2.2"/>'),
  look: outline('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12c0 1.9 3.8 3.4 8.5 3.4s8.5-1.5 8.5-3.4"/><path class="face" d="M12 3.5c-2.3 0-4.1 3.8-4.1 8.5s1.8 8.5 4.1 8.5C7.3 20.5 3.5 16.7 3.5 12S7.3 3.5 12 3.5z"/>'),
  select: line('<path d="M13.97 15.76a3 3 0 0 1 1.8-1.8l5.71-2.08a1 1 0 0 0-.1-1.8l-17-7a1 1 0 0 0-1.3 1.3l7 17a1 1 0 0 0 1.86-.04z"/>'),
  play: solid('<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"/>'),
  pause: solid('<rect x="14" y="3" width="5" height="18" rx="1"/><rect x="5" y="3" width="5" height="18" rx="1"/>'),
  stop: solid('<rect width="18" height="18" x="3" y="3" rx="2"/>'),
  follow: line('<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="3"/>'),
  chase: line('<path d="m22 8-6 4 6 4z"/><rect x="2" y="6" width="14" height="12" rx="2"/>'),
  solo: line('<path d="M2.06 12.35a1 1 0 0 1 0-.7 10.75 10.75 0 0 1 19.88 0 1 1 0 0 1 0 .7 10.75 10.75 0 0 1-19.88 0"/><circle cx="12" cy="12" r="3"/>'),
  unseen: line('<path d="M10.73 5.08a10.74 10.74 0 0 1 11.2 6.57 1 1 0 0 1 0 .7 10.8 10.8 0 0 1-1.44 2.49"/><path d="M14.08 14.16a3 3 0 0 1-4.24-4.24"/><path d="M17.48 17.5a10.75 10.75 0 0 1-15.42-5.15 1 1 0 0 1 0-.7 10.75 10.75 0 0 1 4.45-5.14"/><path d="m2 2 20 20"/>'),
  close: line('<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'),
  done: line('<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>'),
  warn: line('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16h.01"/>'),
  training: outline('<path d="M4 7h7M17 7h3M4 17h3M13 17h7"/><circle class="face" cx="14" cy="7" r="3"/><circle class="face" cx="10" cy="17" r="3"/>'),
  save: line('<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>'),
  film: line('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5" fill="currentColor"/>'),
  dice: line('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01"/>'),
  overview: line('<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>'),
  undo: line('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/>'),
  redo: line('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5 5.5 5.5 0 0 0 9.5 20H13"/>'),
  back: line('<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>'),
  panel: line('<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M15 3v18"/>'),
  down: line('<path d="m6 9 6 6 6-6"/>'),
  minimize: line('<path d="M5 12h14"/>'),
  choose: line('<path d="M10 5H3"/><path d="M12 19H3"/><path d="M14 3v4"/><path d="M16 17v4"/><path d="M21 12h-9"/><path d="M21 19h-5"/><path d="M21 5h-7"/><path d="M8 10v4"/><path d="M8 12H3"/>'),
  menu: line('<path d="M4 5h16"/><path d="M4 12h16"/><path d="M4 19h16"/>'),
  lock: line('<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>'),
  data: line('<path d="M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2"/>'),
};

const picture = (d) => `<svg viewBox="0 0 60 38" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const above = (x, y, turn, lost) => `<g transform="translate(${x} ${y}) rotate(${turn})"><path d="M-6-6 6 6M6-6-6 6"/>${[[-7, -7], [7, -7], [-7, 7], [7, 7]].map(([a, b], at) => `<circle cx="${a}" cy="${b}" r="3.6" ${at === 1 && lost ? lost : ""}/>`).join("")}<path d="M0-8 3.2-1.5V4.5H-3.2V-1.5z" fill="currentColor"/></g>`;
const beside = (y) => `<g transform="translate(30 ${y})"><path d="M-10 0H10M-10-4v4M10-4v4M-15-4h10M5-4h10"/><rect x="-4" y="-2.5" width="8" height="5" rx="2" fill="currentColor"/></g>`;
const faint = (d) => `<path class="faint" d="${d}"/>`;
const ahead = (x, y, turn) => `<path class="nose" transform="translate(${x} ${y}) rotate(${turn})" d="M0-13v-9M-3.5-18.5 0-22l3.5 3.5"/>`;
const mark = (sign, x) => `<text x="${x}" y="24" fill="currentColor" stroke="none" font-size="17" font-weight="600" text-anchor="middle">${sign}</text>`;

export const SHAPES = {
  Hill: picture('<path d="M4 30h6c9 0 10-18 20-18s11 18 20 18h6"/>'),
  Dip: picture('<path d="M4 12h6c9 0 10 17 20 17s11-17 20-17h6"/>'),
  Ridge: picture('<path d="M6 31 26 11 54 21"/><path d="M26 11 38 31 54 21"/><path d="M6 31h32"/>'),
  Cliff: picture('<path d="M4 12h27l3 18h22"/><path class="faint" d="M9 12v18M18 12v18M27 12v18"/>'),
  Plateau: picture('<path d="M4 30h8l6-16h24l6 16h8"/>'),
  Flat: picture('<path d="M4 16c5-6 9 6 14 6h24c5 0 9-12 14-6"/><path class="faint" d="M18 28h24"/>'),
};

export const PICTURES = {
  Autopilot: picture(`<path class="faint" d="M30 1v5M30 32v5M10 19h5M45 19h5"/><circle class="faint" cx="30" cy="19" r="15"/>${above(30, 19, 0)}`),
  "Fixed power": picture('<path class="faint" d="M15 6v26M25 6v26M35 6v26M45 6v26"/><path stroke-width="3" d="M12.5 13h5M22.5 20h5M32.5 16h5M42.5 24h5"/>'),
  "Stay in the air": picture(`${beside(12)}${faint("M30 18v13")}<path d="M12 35h36M27 21l3-3 3 3"/>`),
  Land: picture(`${beside(9)}${faint("M30 15v13")}<path d="M12 35h36M25.5 25l4.5 5 4.5-5"/>`),
  "Where it flies": picture(`${faint("M3 35C5 20 11 15 21 16")}${above(33, 18, 85)}${ahead(33, 18, 85)}`),
  "Straight ahead": picture(`${faint("M3 35C5 22 13 20 26 24")}${above(38, 25, 0)}${ahead(38, 25, 0)}`),
  Flat: picture('<path d="M4 25h52"/><path class="faint" d="M10 31h40"/>'),
  Hills: picture('<path d="M4 29c8 0 9-14 18-14s9 10 16 10 8-7 18-7"/><path class="faint" d="M10 34h40"/>'),
  Ridges: picture('<path d="M4 29 17 11l8 13 10-15 9 14 4-5 8 11"/><path class="faint" d="M10 34h40"/>'),
  Rough: picture('<path d="M4 28l4-3 3 2 5-9 4 3 4-6 5 8 3-3 5 6 5-4 4 3 5-7 5 5"/><path class="faint" d="M10 34h40"/>'),
  Cliffs: picture('<path d="M4 29h9l2-7h10l2-8h12l2 9h8l2 6h5"/><path class="faint" d="M10 34h40"/>'),
  Mixed: picture('<path d="M4 28h10c6 0 7-10 12-10s4 5 7 5l6-13 5 10 3-3 3 6 3-2 3 4"/><path class="faint" d="M10 34h40"/>'),
  "Not told": picture(`${above(21, 19, 0, 'class="gone"')}${mark("?", 45)}`),
  "Told which motor": picture(`${above(21, 19, 0, 'class="known"')}${mark("!", 45)}`),
};
