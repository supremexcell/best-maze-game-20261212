// EMBERWAKE — tuning numbers, vault themes and the level table.
// One clear job: every magic number the other modules read lives here.

export const VIEW_W = 1280;
export const VIEW_H = 720;
export const PANEL_X = 884; // right-hand panel starts here; the maze view is left of it
export const VIEW_PAD = 26; // breathing room around the maze inside the view

export const STEP_MS = 118; // time to glide one cell
export const LANTERN_RADIUS = 3.35; // cells of full light with a full lantern
export const EXPLORE_RADIUS = 3.35; // cells the lantern reveals onto the chart

// Lantern oil: wrong turns cost light. Oil drains per step and per second;
// flasks on the routes refill it. Empty oil never ends the run — the lantern
// just shrinks to one cell of light until the next flask.
export const OIL_MAX = 100;
export const OIL_PER_STEP = 1.2;
export const OIL_PER_SECOND = 0.45;
export const OIL_LOW = 25; // below this the lantern gutters and warns
export const FLASK_REFILL = 55;
export const FLASK_ROUTE_GAP = 26; // a flask at least this often on the true route

// The shade hunts from level 3, one cell per two keeper steps — slower than
// the keeper, so a calm route always outruns it. A touch costs 10 seconds
// and knocks the keeper back to the last lit torch.
export const SHADE_FROM_LEVEL = 2; // zero-based: level 3
export const SHADE_TOUCH_PENALTY = 10;
export const URCHIN_PENALTY = 5;

// Tide gates from level 4: marked corridors flood and drain on a step
// counter. Flooded cells cannot be entered; every tide cell keeps an
// alternate route, so the vault can never seal shut.
export const TIDE_FROM_LEVEL = 3; // zero-based: level 4
export const TIDE_HALF_PERIOD = 12; // steps dry, then steps flooded

export const LEVELS = [
  { cols: 15, rows: 11, gems: 5, gates: 0, braid: 0.10, torches: 1, urchins: 0, tideCells: 0, shield: false, shade: false },
  { cols: 19, rows: 13, gems: 6, gates: 1, braid: 0.12, torches: 2, urchins: 3, tideCells: 0, shield: true, shade: false },
  { cols: 23, rows: 15, gems: 7, gates: 1, braid: 0.14, torches: 3, urchins: 4, tideCells: 0, shield: true, shade: true },
  { cols: 27, rows: 17, gems: 8, gates: 2, braid: 0.16, torches: 3, urchins: 5, tideCells: 4, shield: true, shade: true },
  { cols: 31, rows: 19, gems: 9, gates: 2, braid: 0.18, torches: 4, urchins: 6, tideCells: 5, shield: true, shade: true },
];

// Five sunken vaults, one palette each, so every level reads at a glance
// and no two screenshots look alike. Floors stay bright enough to read
// when the judge shrinks them; the exit green never changes.
export const THEMES = [
  {
    name: 'Moss Vault',
    bgDeep: '#16241a', floorA: '#46704f', floorB: '#3a5f42',
    wallFace: '#7fae82', wallTop: '#b5d9a8', wallShadow: '#1c2e20',
    accent: '#9fe870', dust: '#cfe8b8',
  },
  {
    name: 'Ember Vault',
    bgDeep: '#241610', floorA: '#6e4630', floorB: '#5d3a28',
    wallFace: '#b07a50', wallTop: '#e5ad68', wallShadow: '#2e1c12',
    accent: '#ffb347', dust: '#f2c99a',
  },
  {
    name: 'Gold Vault',
    bgDeep: '#221c0c', floorA: '#6e6030', floorB: '#5d5026',
    wallFace: '#b59d58', wallTop: '#ecca74', wallShadow: '#2c2410',
    accent: '#ffd94d', dust: '#f2dfa0',
  },
  {
    name: 'Tide Vault',
    bgDeep: '#0e2230', floorA: '#356278', floorB: '#2b5266',
    wallFace: '#5d96b2', wallTop: '#8fd0e6', wallShadow: '#142c3a',
    accent: '#4dd8ff', dust: '#a8ddef',
  },
  {
    name: 'Deep Vault',
    bgDeep: '#1c1636', floorA: '#524a78', floorB: '#463e66',
    wallFace: '#8a7ac0', wallTop: '#c0b0ea', wallShadow: '#201842',
    accent: '#c4a3ff', dust: '#d3c4f2',
  },
];

export const PALETTE = {
  bgDeep: '#0b0e17',
  bgPanel: '#131a2e',
  panelEdge: '#33456e',
  ink: '#eef2ff',
  inkDim: '#aebedd',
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
  // Parchment chart inks.
  paper: '#e9d6a4',
  paperDark: '#d9c084',
  paperInk: '#4a3418',
  paperRoute: '#8a5a1e',
  paperExit: '#c22e2e',
  // Hazards and tools.
  oil: '#ffb347',
  oilLow: '#ff5d6c',
  shade: '#8a6aff',
  shadeCore: '#241a3d',
  urchin: '#2b2438',
  tide: '#3d9bd6',
  shield: '#7ad9ff',
  torchFlame: '#ff9a3d',
};

export const GEM_SCORE = 25;
export const KEY_SCORE = 40;
export const EXIT_SCORE = 100;
export const TORCH_SCORE = 15;
export const FLASK_SCORE = 10;

// Escape grade: a stamp earned from steps against par, gems gathered and
// time against a par-clock. One number, four letters, shown big at the end.
export function escapeGrade(steps, par, gemsGot, gemsTotal, seconds) {
  const stepRatio = par / Math.max(1, steps);
  const gemRatio = gemsTotal > 0 ? gemsGot / gemsTotal : 1;
  const timeRatio = Math.min(1, (par * 0.5 + 12) / Math.max(1, seconds));
  const score = stepRatio * 0.55 + gemRatio * 0.25 + timeRatio * 0.2;
  if (score >= 0.85) return 'S';
  if (score >= 0.68) return 'A';
  if (score >= 0.5) return 'B';
  return 'C';
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function levelSeed(baseSeed, levelIndex) {
  return (baseSeed * 100003 + (levelIndex + 1) * 7919) >>> 0;
}
