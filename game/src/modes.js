// NEON CIRCUIT v4 modes: achievements and the daily seed. Pure logic —

export const ACHIEVEMENTS = [
  { id: 'first-escape', name: 'First Escape', desc: 'Clear any sector', test: (s) => (s.sectorsCleared || 0) >= 1 },
  { id: 'ghost-runner', name: 'Ghost Runner', desc: 'Clear a sector at or under par', test: (s) => !!s.cleared && s.steps <= s.par },
  { id: 'portal-hopper', name: 'Portal Hopper', desc: 'Use 5 portals in one run', test: (s) => (s.portalUsesRun || 0) >= 5 },
  { id: 'untouchable', name: 'Untouchable', desc: 'Clear a sector with no sentry alarm', test: (s) => !!s.cleared && (s.alarms || 0) === 0 },
  { id: 'shard-collector', name: 'Shard Collector', desc: 'Take every shard in a sector', test: (s) => !!s.cleared && s.shardsTotal > 0 && s.shardsGot >= s.shardsTotal },
  { id: 'overdrive-x3', name: 'Overdrive x3', desc: 'Clear 3 Overdrive sectors in a run', test: (s) => (s.overdriveDepth || 0) >= 3 },
  { id: 'speed-demon', name: 'Speed Demon', desc: 'Earn an S escape grade', test: (s) => !!s.cleared && s.grade === 'S' },
  { id: 'marathon', name: 'Marathon', desc: 'Walk 10,000 steps in a session', test: (s) => (s.totalSteps || 0) >= 10000 },
  { id: 'full-charge', name: 'Full Charge', desc: 'Clear with over 80% battery', test: (s) => !!s.cleared && (s.battery || 0) > 80 },
  { id: 'cartographer', name: 'Cartographer', desc: 'Trace 100% of a sector schematic', test: (s) => !!s.cleared && (s.mapPct || 0) >= 0.999 },
];

export function createAchievementState() {
  return { unlocked: new Set() };
}

export function checkAchievements(state, stats) {
  const fresh = [];
  for (const ach of ACHIEVEMENTS) {
    if (state.unlocked.has(ach.id)) continue;
    if (ach.test(stats)) {
      state.unlocked.add(ach.id);
      fresh.push(ach);
    }
  }
  return fresh;
}

export function dailySeedFor(dateStr) {
  let h = 2166136261;
  for (let i = 0; i < dateStr.length; i++) {
    h ^= dateStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function todayUTC(date = new Date()) {
  return date.toISOString().slice(0, 10);
}
