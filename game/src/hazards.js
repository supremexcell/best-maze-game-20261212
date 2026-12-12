// EMBERWAKE hazards and tools: lantern oil, urchin beds, tide gates and
// the bubble shield. Pure rules over plain state, so the headless playtest
// can prove every vault stays winnable without a browser.

import {
  OIL_MAX, OIL_PER_STEP, OIL_PER_SECOND, OIL_LOW, FLASK_REFILL,
  LANTERN_RADIUS, TIDE_HALF_PERIOD, URCHIN_PENALTY,
} from './config.js';
import { clamp } from './random.js';

// --- Lantern oil -----------------------------------------------------------

export function freshOil() {
  return OIL_MAX;
}

// One walked cell burns a fixed sip; standing still burns slowly too, so
// dithering in a dead end is never free.
export function drainOilForStep(oil) {
  return clamp(oil - OIL_PER_STEP, 0, OIL_MAX);
}

export function drainOilForTime(oil, dt) {
  return clamp(oil - OIL_PER_SECOND * dt, 0, OIL_MAX);
}

export function refillOil(oil) {
  return clamp(oil + FLASK_REFILL, 0, OIL_MAX);
}

export function oilIsLow(oil) {
  return oil <= OIL_LOW;
}

// Light radius in cells: full lantern at full oil, guttering down to a
// single cell of light on empty. Empty is playable, never a hard fail.
export function lanternRadiusForOil(oil) {
  const frac = clamp(oil / OIL_MAX, 0, 1);
  return 1 + (LANTERN_RADIUS - 1) * Math.pow(frac, 0.65);
}

// Simulate the oil model along a walked route: drain per step and per
// second (at a stated walking pace), refill at flasks the route touches.
// Returns the lowest oil seen and the oil left at the exit; the playtest
// asserts the true route never runs dry.
export function simulateOilOnRoute(route, flasks, secondsPerStep) {
  const flaskAt = new Set(flasks.map((f) => `${f.x},${f.y}`));
  let oil = OIL_MAX;
  let lowest = oil;
  for (let i = 1; i < route.length; i++) {
    oil = drainOilForStep(oil);
    oil = drainOilForTime(oil, secondsPerStep);
    lowest = Math.min(lowest, oil);
    const cell = route[i];
    if (flaskAt.has(`${cell.x},${cell.y}`)) oil = refillOil(oil);
  }
  return { lowest, endOil: oil, completes: lowest > 0 };
}

// --- Tide gates ------------------------------------------------------------

// Tide state is a pure function of the step counter: dry for a stretch,
// flooded for a stretch. The HUD counts down to the next turn of the tide.
export function tideFlooded(steps) {
  return Math.floor(steps / TIDE_HALF_PERIOD) % 2 === 1;
}

export function stepsToTideChange(steps) {
  return TIDE_HALF_PERIOD - (steps % TIDE_HALF_PERIOD);
}

// Cells the tide currently bars. Flooded tide cells join the blocked set
// for movement and pathfinding; placement guarantees an alternate route.
export function floodedCells(maze, steps) {
  const blocked = new Set();
  if (!tideFlooded(steps)) return blocked;
  for (const cell of maze.tideCells || []) blocked.add(`${cell.x},${cell.y}`);
  return blocked;
}

// --- Urchin beds and the bubble shield -------------------------------------

// Stepping on an urchin bed: the shield pops it harmlessly, otherwise the
// keeper pays 5 seconds and bounces back a cell. Either way the bed is
// crushed, so a corridor can always be forced at a price — never sealed.
export function urchinOutcome(hasShield) {
  if (hasShield) return { penalty: 0, bounceBack: false, shieldSpent: true };
  return { penalty: URCHIN_PENALTY, bounceBack: true, shieldSpent: false };
}

export function findUrchin(maze, x, y) {
  return (maze.urchins || []).find((u) => u.x === x && u.y === y && !u.crushed) || null;
}

export function findFlask(maze, x, y) {
  return (maze.flasks || []).find((f) => f.x === x && f.y === y && !f.taken) || null;
}

export function findShieldPickup(maze, x, y) {
  const s = maze.shieldPickup;
  return s && !s.taken && s.x === x && s.y === y ? s : null;
}
