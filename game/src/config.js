// Lantern Deep — tuning numbers, palette and level table.
// One clear job: every magic number the other modules read lives here.

export const VIEW_W = 1280;
export const VIEW_H = 720;
export const PANEL_X = 884; // right-hand panel starts here; the maze view is left of it
export const VIEW_PAD = 26; // breathing room around the maze inside the view

export const STEP_MS = 118; // time to glide one cell
export const LANTERN_RADIUS = 3.35; // cells of full light around the explorer
export const EXPLORE_RADIUS = 3.35; // cells the lantern reveals onto the map

export const LEVELS = [
  { cols: 15, rows: 11, gems: 5, gates: 0, braid: 0.10 },
  { cols: 19, rows: 13, gems: 6, gates: 1, braid: 0.12 },
  { cols: 23, rows: 15, gems: 7, gates: 1, braid: 0.14 },
  { cols: 27, rows: 17, gems: 8, gates: 2, braid: 0.16 },
  { cols: 31, rows: 19, gems: 9, gates: 2, braid: 0.18 },
];

export const PALETTE = {
  bgDeep: '#0b0e17',
  bgPanel: '#11182a',
  panelEdge: '#2b3a5f',
  floorA: '#2e3a5c',
  floorB: '#263254',
  floorSeen: '#2c3757',
  wallFace: '#5d71a3',
  wallTop: '#8ba0c9',
  wallShadow: '#141b2e',
  fog: '#05070d',
  fogSeen: 'rgba(5,8,16,0.46)',
  ink: '#eef2ff',
  inkDim: '#9fb0d8',
  amber: '#ffb347',
  amberSoft: '#ffd28a',
  exit: '#52ffa8',
  exitCore: '#d8ffe9',
  gem: '#4dd8ff',
  gemAlt: '#ff7ad9',
  key: '#ffd94d',
  gate: '#ff7847',
  danger: '#ff5d6c',
  good: '#7dff9a',
};

export const GEM_SCORE = 25;
export const KEY_SCORE = 40;
export const EXIT_SCORE = 100;

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function levelSeed(baseSeed, levelIndex) {
  return (baseSeed * 100003 + (levelIndex + 1) * 7919) >>> 0;
}
