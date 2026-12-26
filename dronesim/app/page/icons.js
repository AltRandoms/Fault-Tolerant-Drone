const line = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const solid = (d) => `<svg viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">${d}</svg>`;

export const ICONS = {
  drone: line('<circle cx="4.5" cy="4.5" r="2.5"/><circle cx="15.5" cy="4.5" r="2.5"/><circle cx="4.5" cy="15.5" r="2.5"/><circle cx="15.5" cy="15.5" r="2.5"/><path d="m6.3 6.3 1.7 1.7m5.7-1.7L12 8m-5.7 5.7L8 12m5.7 1.7L12 12"/><rect x="7.7" y="6.8" width="4.6" height="6.4" rx="2"/>'),
  motors: line('<circle cx="10" cy="10" r="1.7"/><path d="M10 8.3C8.3 6 8.6 3.3 10.6 2.5c1.7 1.7 1.3 4-.6 5.8M11.5 10.9c2.8-.4 4.9 1.3 4.7 3.5-2.3.6-4.1-.9-4.7-3.5M8.5 10.9c-1 2.6-3.6 3.6-5.3 2.2.6-2.3 2.8-3.1 5.3-2.2"/>'),
  pilot: line('<path d="M3 13.5V10a7 7 0 0 1 14 0v3.5"/><rect x="2.5" y="11" width="3.5" height="5" rx="1.3"/><rect x="14" y="11" width="3.5" height="5" rx="1.3"/><path d="M15.7 16c0 1.3-1.5 2-3.7 2"/>'),
  route: line('<circle cx="4.5" cy="15.5" r="2"/><circle cx="15.5" cy="4.5" r="2"/><path d="M6.5 15.5h6a2.75 2.75 0 0 0 0-5.5h-5a2.75 2.75 0 0 1 0-5.5h6"/>'),
  area: line('<ellipse cx="10" cy="7" rx="7" ry="3.2"/><path d="M10 7v10M7.5 17h5"/>'),
  wind: line('<path d="M2.5 7.5h8.3a2.3 2.3 0 1 0-2.2-3M2.5 11h12a2.4 2.4 0 1 1-2.3 3.1M2.5 14.5h5.7"/>'),
  wear: line('<path d="M3.7 15.5a8 8 0 1 1 12.6 0"/><path d="m10 11 3.3-4"/><circle cx="10" cy="11" r="1.2"/>'),
  look: line('<path d="M10 2.5a7.5 7.5 0 1 0 0 15c1.5 0 1.9-1 1.5-2-.6-1.5.3-2.5 1.8-2.5h1.7a2.5 2.5 0 0 0 2.5-2.5c0-4.5-3.3-8-7.5-8"/><path d="M6.5 9.5h.01M9 6h.01M13 6.7h.01"/>'),
  select: solid('<path d="M4.5 2.8 16 10l-5.2 1.2-2.4 5z"/>'),
  play: solid('<path d="M6 3.7v12.6L16.5 10z"/>'),
  pause: solid('<path d="M5 4h3.5v12H5zM11.5 4H15v12h-3.5z"/>'),
  stop: solid('<rect x="5" y="5" width="10" height="10" rx="1"/>'),
  follow: line('<circle cx="10" cy="10" r="5"/><path d="M10 2.5v3M10 14.5v3M2.5 10h3M14.5 10h3"/>'),
  focus: line('<path d="M3 7V4.5A1.5 1.5 0 0 1 4.5 3H7M13 3h2.5A1.5 1.5 0 0 1 17 4.5V7M17 13v2.5a1.5 1.5 0 0 1-1.5 1.5H13M7 17H4.5A1.5 1.5 0 0 1 3 15.5V13"/><circle cx="10" cy="10" r="2"/>'),
  overview: line('<path d="M12 3h5v5M17 3l-5.5 5.5M8 17H3v-5M3 17l5.5-5.5"/>'),
  undo: line('<path d="M7 4 3.5 7.5 7 11"/><path d="M4 7.5h7.5a4.5 4.5 0 0 1 0 9H8"/>'),
  back: line('<path d="M4 4v4h4"/><path d="M4.5 8A6.5 6.5 0 1 1 4 12"/>'),
  panel: line('<rect x="2.5" y="3.5" width="15" height="13" rx="1.5"/><path d="M12 3.5v13"/>'),
  down: line('<path d="m5 7.5 5 5 5-5"/>'),
  minimize: line('<path d="M5 10h10"/>'),
  choose: line('<path d="M3 5.5h8M15.5 5.5H17M3 14.5h1.5M9 14.5h8"/><circle cx="13" cy="5.5" r="2"/><circle cx="6.7" cy="14.5" r="2"/>'),
  menu: line('<path d="M3.5 5.5h13M3.5 10h13M3.5 14.5h13"/>'),
  help: line('<path d="M7 7.4a3 3 0 1 1 4.6 2.5c-1 .65-1.6 1.2-1.6 2.4"/><path stroke-width="2" d="M10 15.6h.01"/>'),
  lock: line('<rect x="4.5" y="9" width="11" height="8" rx="1.7"/><path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>'),
  data: line('<path d="M2.5 10.5H6l2.2-6 3.6 11 2.2-5h3.5"/>'),
};

const picture = (d) => `<svg viewBox="0 0 60 38" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const above = (x, y, turn, lost) => `<g transform="translate(${x} ${y}) rotate(${turn})"><path d="M-6-6 6 6M6-6-6 6"/>${[[-7, -7], [7, -7], [-7, 7], [7, 7]].map(([a, b], at) => `<circle cx="${a}" cy="${b}" r="3.6" ${at === 1 && lost ? lost : ""}/>`).join("")}<path d="M0-8 3.2-1.5V4.5H-3.2V-1.5z" fill="currentColor"/></g>`;
const beside = (y) => `<g transform="translate(30 ${y})"><path d="M-10 0H10M-10-4v4M10-4v4M-15-4h10M5-4h10"/><rect x="-4" y="-2.5" width="8" height="5" rx="2" fill="currentColor"/></g>`;
const faint = (d) => `<path class="faint" d="${d}"/>`;
const ahead = (x, y, turn) => `<path class="nose" transform="translate(${x} ${y}) rotate(${turn})" d="M0-13v-9M-3.5-18.5 0-22l3.5 3.5"/>`;
const mark = (sign, x) => `<text x="${x}" y="24" fill="currentColor" stroke="none" font-size="17" font-weight="600" text-anchor="middle">${sign}</text>`;

export const PICTURES = {
  Autopilot: picture(`<path class="faint" d="M30 1v5M30 32v5M10 19h5M45 19h5"/><circle class="faint" cx="30" cy="19" r="15"/>${above(30, 19, 0)}`),
  "Fixed power": picture('<path class="faint" d="M15 6v26M25 6v26M35 6v26M45 6v26"/><path stroke-width="3" d="M12.5 13h5M22.5 20h5M32.5 16h5M42.5 24h5"/>'),
  "Stay in the air": picture(`${beside(12)}${faint("M30 18v13")}<path d="M12 35h36M27 21l3-3 3 3"/>`),
  Land: picture(`${beside(9)}${faint("M30 15v13")}<path d="M12 35h36M25.5 25l4.5 5 4.5-5"/>`),
  "Where it flies": picture(`${faint("M3 35C5 20 11 15 21 16")}${above(33, 18, 85)}${ahead(33, 18, 85)}`),
  "Straight ahead": picture(`${faint("M3 35C5 22 13 20 26 24")}${above(38, 25, 0)}${ahead(38, 25, 0)}`),
  "Not told": picture(`${above(21, 19, 0, 'class="gone"')}${mark("?", 45)}`),
  "Told which motor": picture(`${above(21, 19, 0, 'class="known"')}${mark("!", 45)}`),
};
