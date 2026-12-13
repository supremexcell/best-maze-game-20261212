// NEON CIRCUIT v4 — tuning, sector themes, levels, difficulties, overdrive.

export const VIEW_W = 1280;
export const VIEW_H = 720;
export const PANEL_X = 884; // right-hand panel starts here; the maze view is left of it
export const VIEW_PAD = 26; // breathing room around the maze inside the view

export const STEP_MS = 118; // time to glide one cell at walking pace
export const SPRINT_STEP_MS = 59; // sprint dash: exactly twice walking speed
export const SENSOR_RADIUS = 3.35; // cells of full sensor sweep at full battery
export const EXPLORE_RADIUS = 3.35; // cells the sensors log onto the schematic

export const BATTERY_MAX = 100;
export const BATTERY_PER_STEP = 1.2;
export const BATTERY_PER_SECOND = 0.45;
export const BATTERY_LOW = 25; // below this the sensors gutter and warn
export const CHARGE_REFILL = 55;
export const CHARGE_ROUTE_GAP = 26; // a charge cell at least this often on the true route

export const STAMINA_MAX = 100;
export const STAMINA_DRAIN_PER_SECOND = 34;
export const STAMINA_REGEN_PER_SECOND = 22;

export const HUNTER_TOUCH_PENALTY = 10;
export const SPIKE_PENALTY = 5;

export const SENTRY_TOUCH_PENALTY = 5;
export const SENTRY_CONE_RANGE = 3; // cells of vision straight ahead
export const SENTRY_ALARM_STEPS = 7; // runner steps of chase after an alarm
export const SENTRY_DORMANT_STEPS = 9; // runner steps a caught sentry stays down

export const LASER_HALF_PERIOD = 12; // steps disarmed, then steps armed

export const LEVELS = [
  { cols: 15, rows: 11, shards: 5, gates: 0, braid: 0.10, pads: 1, spikes: 0, laserCells: 0, shield: false, hunter: false, portalPairs: 0, sentries: 0 },
  { cols: 19, rows: 13, shards: 6, gates: 1, braid: 0.12, pads: 2, spikes: 3, laserCells: 0, shield: true, hunter: false, portalPairs: 2, sentries: 0 },
  { cols: 23, rows: 15, shards: 7, gates: 1, braid: 0.14, pads: 3, spikes: 4, laserCells: 0, shield: true, hunter: false, portalPairs: 2, sentries: 1 },
  { cols: 27, rows: 17, shards: 8, gates: 2, braid: 0.16, pads: 3, spikes: 5, laserCells: 4, shield: true, hunter: true, portalPairs: 2, sentries: 1 },
  { cols: 31, rows: 19, shards: 9, gates: 2, braid: 0.18, pads: 4, spikes: 6, laserCells: 5, shield: true, hunter: true, portalPairs: 2, sentries: 2 },
];

export const THEMES = [
  {
    name: 'Boot Sector',
    bgDeep: '#050b1c', floorA: '#0d1b36', floorB: '#0a162c',
    wallFace: '#123a5e', wallTop: '#22d3ee', wallShadow: '#061224',
    accent: '#22d3ee', accentSoft: '#a5f3fc', dust: '#67e8f9',
  },
  {
    name: 'Cache Vault',
    bgDeep: '#16071f', floorA: '#2a1038', floorB: '#220c30',
    wallFace: '#4c1d5e', wallTop: '#e879f9', wallShadow: '#180826',
    accent: '#f471b5', accentSoft: '#fbcfe8', dust: '#f0abfc',
  },
  {
    name: 'Firewall Deep',
    bgDeep: '#0a1a05', floorA: '#16290c', floorB: '#12220a',
    wallFace: '#2e4d14', wallTop: '#a3e635', wallShadow: '#0c1a05',
    accent: '#a3e635', accentSoft: '#d9f99d', dust: '#bef264',
  },
  {
    name: 'Kernel Core',
    bgDeep: '#1c1204', floorA: '#33200a', floorB: '#2a1a08',
    wallFace: '#5e3c10', wallTop: '#fbbf24', wallShadow: '#1e1204',
    accent: '#fbbf24', accentSoft: '#fde68a', dust: '#fcd34d',
  },
  {
    name: 'Overclock Heart',
    bgDeep: '#120826', floorA: '#221040', floorB: '#1c0d36',
    wallFace: '#3d1e6e', wallTop: '#a78bfa', wallShadow: '#140a2c',
    accent: '#a78bfa', accentSoft: '#ddd6fe', dust: '#c4b5fd',
  },
];

export const PALETTE = {
  bgDeep: '#050914',
  bgPanel: '#0a1226',
  panelEdge: '#1e3a5f',
  ink: '#eaf6ff',
  inkDim: '#9db8d9',
  amber: '#fbbf24',
  amberSoft: '#fde68a',
  exit: '#34ffa3',
  exitCore: '#d9ffe9',
  shard: '#22d3ee',
  shardAlt: '#f471b5',
  key: '#fde047',
  gate: '#fb7185',
  danger: '#ff4d6d',
  good: '#4ade80',
  mapBg: '#06101f',
  mapTrace: '#155e75',
  mapWall: '#22d3ee',
  mapRoute: '#f0fdff',
  mapExit: '#34ffa3',
  battery: '#fbbf24',
  batteryLow: '#ff4d6d',
  stamina: '#34d399',
  hunter: '#ff4d6d',
  hunterCore: '#2b0a14',
  sentry: '#fb923c',
  sentryCone: 'rgba(251,146,60,0.20)',
  sentryConeAlarm: 'rgba(255,77,109,0.30)',
  spike: '#94a3b8',
  laser: '#ff2e63',
  shield: '#38bdf8',
  pad: '#fbbf24',
  portalA: '#22d3ee',
  portalB: '#f471b5',
};

export const SHARD_SCORE = 25;
export const KEY_SCORE = 40;
export const EXIT_SCORE = 100;
export const PAD_SCORE = 15;
export const CHARGE_SCORE = 10;
export const PORTAL_BONUS_PER_USE = 15;
export const PORTAL_BONUS_CAP = 45;
export const NO_HIT_BONUS = 40;

export function scoreBreakdown(run) {
  const base = EXIT_SCORE + run.keysGot * KEY_SCORE + run.padsLit * PAD_SCORE + run.chargeGot * CHARGE_SCORE;
  const shards = run.shardsGot * SHARD_SCORE;
  const parClock = run.par * 0.5 + 12;
  const timeBonus = Math.max(0, Math.min(150, Math.round((parClock - run.seconds) * 3)));
  const parBonus = run.steps <= run.par ? 50 : run.steps <= Math.ceil(run.par * 1.15) ? 25 : 0;
  const noHitBonus = run.hits === 0 ? NO_HIT_BONUS : 0;
  const portalBonus = Math.min(PORTAL_BONUS_CAP, run.portalUses * PORTAL_BONUS_PER_USE);
  const subtotal = base + shards + timeBonus + parBonus + noHitBonus + portalBonus;
  const mult = run.mult || 1;
  const total = Math.round(subtotal * mult);
  return { base, shards, timeBonus, parBonus, noHitBonus, portalBonus, subtotal, mult, total };
}

export function escapeGrade(steps, par, shardsGot, shardsTotal, seconds) {
  const stepRatio = par / Math.max(1, steps);
  const shardRatio = shardsTotal > 0 ? shardsGot / shardsTotal : 1;
  const timeRatio = Math.min(1, (par * 0.5 + 12) / Math.max(1, seconds));
  const score = stepRatio * 0.55 + shardRatio * 0.25 + timeRatio * 0.2;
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

export const DIFFICULTIES = [
  { id: 'casual', name: 'CASUAL', battery: 0.7, sensor: 1.18, droneEvery: 3, alarmEvery: 2, sentryDelta: -1, laserHalf: 16, mult: 1 },
  { id: 'standard', name: 'STANDARD', battery: 1, sensor: 1, droneEvery: 2, alarmEvery: 2, sentryDelta: 0, laserHalf: 12, mult: 1.5 },
  { id: 'overclock', name: 'OVERCLOCK', battery: 1.35, sensor: 0.85, droneEvery: 2, alarmEvery: 1, sentryDelta: 1, laserHalf: 9, mult: 2 },
];

export function applyDifficulty(spec, diff) {
  const sentries = Math.max(0, Math.min(3, (spec.sentries || 0) + diff.sentryDelta));
  return { ...spec, sentries };
}

export function overdriveSpec(sector) {
  const depth = Math.max(1, sector - 5);
  return {
    cols: Math.min(41, 31 + depth * 2), rows: Math.min(25, 19 + depth),
    shards: 9 + Math.min(3, depth - 1), gates: sector >= 9 ? 3 : 2,
    braid: 0.18, pads: 4, spikes: Math.min(9, 6 + depth - 1),
    laserCells: Math.min(7, 5 + depth - 1), shield: true, hunter: true,
    portalPairs: 2, sentries: sector >= 8 ? 3 : 2,
  };
}

export function overdriveDrain(sector) {
  return 1 + Math.min(0.3, Math.max(0, sector - 5) * 0.04);
}

export const DAILY_SPEC = { cols: 25, rows: 17, shards: 8, gates: 2, braid: 0.15, pads: 3, spikes: 5, laserCells: 4, shield: true, hunter: true, portalPairs: 2, sentries: 2 };
