// NEON CIRCUIT drones and charge pads: the hunter that gives wrong

import {
  HUNTER_TOUCH_PENALTY, SENTRY_TOUCH_PENALTY, SENTRY_CONE_RANGE,
  SENTRY_ALARM_STEPS, SENTRY_DORMANT_STEPS,
} from './config.js';
import { findPath, neighbours, cellKey, DIRS } from './maze.js';

export const HUNTER_DORMANT_STEPS = 12; // runner steps of quiet after a touch

// Cells a lit charge pad keeps drones out of: every lit pad and the
function padBarred(maze, runner, blocked) {
  const barred = new Set(blocked);
  for (const pad of maze.pads || []) {
    if (!pad.lit) continue;
    barred.add(cellKey(pad.x, pad.y));
    for (const n of neighbours(maze, pad.x, pad.y, null)) barred.add(cellKey(n.x, n.y));
  }
  barred.delete(cellKey(runner.x, runner.y));
  return barred;
}

// A drone shares the runner's cell: in a corridor the runner can slip
function slipAside(maze, drone, runner, blocked) {
  const barred = padBarred(maze, runner, blocked);
  const candidates = neighbours(maze, drone.x, drone.y, barred)
    .filter((n) => !(n.x === runner.x && n.y === runner.y));
  if (candidates.length === 0) return false;
  let best = candidates[0];
  let bestDist = -1;
  for (const cand of candidates) {
    const path = findPath(maze, cand, runner, blocked);
    const d = path ? path.length - 1 : 99;
    if (d > bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  drone.x = best.x;
  drone.y = best.y;
  drone.graceSteps = 2; // a breath of safety after slipping past
  return true;
}

// --- Hunter drone ----------------------------------------------------------

export function createHunter(maze) {
  const spawn = maze.hunterSpawn || { x: maze.exit.x, y: maze.exit.y };
  return {
    active: !!maze.hunterSpawn,
    x: spawn.x,
    y: spawn.y,
    fx: spawn.x,
    fy: spawn.y,
    spawnX: spawn.x,
    spawnY: spawn.y,
    stepsSinceMove: 0,
    graceSteps: 0, // runner steps of safety after a touch or a shield pop
    dormantSteps: 0, // runner steps the reset hunter stays at its spawn
  };
}

export function resetHunterToSpawn(hunter, dormantSteps) {
  hunter.x = hunter.spawnX;
  hunter.y = hunter.spawnY;
  hunter.fx = hunter.spawnX;
  hunter.fy = hunter.spawnY;
  hunter.stepsSinceMove = 0;
  hunter.dormantSteps = dormantSteps ?? HUNTER_DORMANT_STEPS;
}

// One runner step of hunter time: dormancy and touch-grace tick down.
export function tickHunterTimers(hunter) {
  if (!hunter || !hunter.active) return;
  if (hunter.dormantSteps > 0) hunter.dormantSteps--;
  if (hunter.graceSteps > 0) hunter.graceSteps--;
}

// Advance the hunter one cell along its shortest path to the runner.
export function stepHunterTowardRunner(maze, hunter, runner, blocked) {
  if (!hunter.active || hunter.dormantSteps > 0) return false;
  const path = findPath(maze, { x: hunter.x, y: hunter.y }, runner, padBarred(maze, runner, blocked));
  if (!path || path.length < 2) return false;
  hunter.x = path[1].x;
  hunter.y = path[1].y;
  return true;
}

export function hunterDistance(maze, hunter, runner, blocked) {
  if (!hunter.active) return Infinity;
  const path = findPath(maze, { x: hunter.x, y: hunter.y }, runner, blocked);
  return path ? path.length - 1 : Infinity;
}

export function hunterTouchesRunner(hunter, runner) {
  return hunter.active && hunter.graceSteps <= 0 && hunter.x === runner.x && hunter.y === runner.y;
}

// The runner steps onto the hunter's cell. Returns 'slipped', 'touch'
// or 'none' (no encounter this step).
export function resolveHunterEncounter(maze, hunter, runner, blocked) {
  if (!hunterTouchesRunner(hunter, runner)) return 'none';
  return slipAside(maze, hunter, runner, blocked) ? 'slipped' : 'touch';
}

// What a hunter touch costs: the shield absorbs one touch whole (and
export function hunterTouchOutcome(hasShield) {
  if (hasShield) return { penalty: 0, knockback: false, shieldSpent: true };
  return { penalty: HUNTER_TOUCH_PENALTY, knockback: true, shieldSpent: false };
}

// --- Sentry drones ---------------------------------------------------------

export function createSentries(maze) {
  return (maze.sentryPatrols || []).map((patrol) => {
    const start = patrol.cells[0];
    const next = patrol.cells[1] || start;
    return {
      cells: patrol.cells,
      idx: 0,
      dir: 1,
      x: start.x,
      y: start.y,
      fx: start.x,
      fy: start.y,
      facing: { dx: Math.sign(next.x - start.x), dy: Math.sign(next.y - start.y) },
      mode: 'patrol', // patrol | alarm | dormant
      alarmSteps: 0,
      dormantSteps: 0,
      stepsSinceMove: 0,
      graceSteps: 0,
    };
  });
}

function sentryFaceNext(sentry) {
  const nextIdx = sentry.idx + sentry.dir;
  if (nextIdx < 0 || nextIdx >= sentry.cells.length) return;
  const next = sentry.cells[nextIdx];
  sentry.facing = { dx: Math.sign(next.x - sentry.x), dy: Math.sign(next.y - sentry.y) };
}

// One patrol step: walk the fixed route back and forth, facing the
// way it is about to move. Called every second runner step.
export function stepSentryPatrol(sentry) {
  if (sentry.mode !== 'patrol') return false;
  let nextIdx = sentry.idx + sentry.dir;
  if (nextIdx < 0 || nextIdx >= sentry.cells.length) {
    sentry.dir = -sentry.dir;
    nextIdx = sentry.idx + sentry.dir;
  }
  if (nextIdx < 0 || nextIdx >= sentry.cells.length) return false;
  sentry.idx = nextIdx;
  sentry.x = sentry.cells[nextIdx].x;
  sentry.y = sentry.cells[nextIdx].y;
  sentryFaceNext(sentry);
  return true;
}

// The sentry's vision cone: cells straight ahead up to SENTRY_CONE_RANGE,
export function sentryConeCells(maze, sentry) {
  const cells = [];
  const { dx, dy } = sentry.facing;
  if (dx === 0 && dy === 0) return cells;
  const stepDir = DIRS.find((d) => d.dx === dx && d.dy === dy);
  let cx = sentry.x;
  let cy = sentry.y;
  for (let dist = 1; dist <= SENTRY_CONE_RANGE; dist++) {
    const cell = maze.cells[cy][cx];
    if (cell.walls[stepDir.wall]) break;
    cx += dx;
    cy += dy;
    if (cx < 0 || cy < 0 || cx >= maze.cols || cy >= maze.rows) break;
    cells.push({ x: cx, y: cy, dist });
    if (dist >= 2) {
      for (const perp of [{ dx: dy, dy: dx }, { dx: -dy, dy: -dx }]) {
        const pd = DIRS.find((d) => d.dx === perp.dx && d.dy === perp.dy);
        if (maze.cells[cy][cx].walls[pd.wall]) continue;
        const nx = cx + perp.dx;
        const ny = cy + perp.dy;
        if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
        cells.push({ x: nx, y: ny, dist });
      }
    }
  }
  return cells;
}

export function sentrySeesRunner(maze, sentry, runner) {
  if (sentry.mode !== 'patrol') return false;
  return sentryConeCells(maze, sentry).some((c) => c.x === runner.x && c.y === runner.y);
}

// One runner step of sentry time: alarm and dormancy tick down; an
// expired alarm sends the sentry back to its patrol route.
export function tickSentryTimers(sentry) {
  if (sentry.graceSteps > 0) sentry.graceSteps--;
  if (sentry.mode === 'dormant') {
    sentry.dormantSteps--;
    if (sentry.dormantSteps <= 0) sentry.mode = 'patrol';
  } else if (sentry.mode === 'alarm') {
    sentry.alarmSteps--;
    if (sentry.alarmSteps <= 0) {
      sentry.mode = 'patrol';
      returnToPatrol(sentry);
    }
  }
}

export function raiseSentryAlarm(sentry) {
  sentry.mode = 'alarm';
  sentry.alarmSteps = SENTRY_ALARM_STEPS;
  sentry.stepsSinceMove = 0;
}

// Back to the nearest patrol cell, facing along the route again.
export function returnToPatrol(sentry) {
  let best = 0;
  let bestDist = Infinity;
  sentry.cells.forEach((c, i) => {
    const d = Math.abs(c.x - sentry.x) + Math.abs(c.y - sentry.y);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  });
  sentry.idx = best;
  sentry.x = sentry.cells[best].x;
  sentry.y = sentry.cells[best].y;
  if (sentry.idx >= sentry.cells.length - 1) sentry.dir = -1;
  if (sentry.idx <= 0) sentry.dir = 1;
  sentryFaceNext(sentry);
}

// One alarm-chase step toward the runner (every second runner step,
// same fairness as the hunter: pads repel, slip-past applies).
export function stepSentryChase(maze, sentry, runner, blocked) {
  if (sentry.mode !== 'alarm') return false;
  const path = findPath(maze, { x: sentry.x, y: sentry.y }, runner, padBarred(maze, runner, blocked));
  if (!path || path.length < 2) return false;
  sentry.facing = { dx: Math.sign(path[1].x - sentry.x), dy: Math.sign(path[1].y - sentry.y) };
  sentry.x = path[1].x;
  sentry.y = path[1].y;
  return true;
}

export function sentryTouchesRunner(sentry, runner) {
  return sentry.graceSteps <= 0 && sentry.x === runner.x && sentry.y === runner.y;
}

export function resolveSentryEncounter(maze, sentry, runner, blocked) {
  if (!sentryTouchesRunner(sentry, runner)) return 'none';
  return slipAside(maze, sentry, runner, blocked) ? 'slipped' : 'touch';
}

// What a sentry catch costs: the shield absorbs it whole; unshielded,
export function sentryTouchOutcome(hasShield) {
  if (hasShield) return { penalty: 0, knockback: false, shieldSpent: true };
  return { penalty: SENTRY_TOUCH_PENALTY, knockback: true, shieldSpent: false };
}

export function resetSentryAfterTouch(sentry) {
  returnToPatrol(sentry);
  sentry.mode = 'dormant';
  sentry.dormantSteps = SENTRY_DORMANT_STEPS;
  sentry.graceSteps = 4;
}

// --- Charge pads -----------------------------------------------------------

export function findPad(maze, x, y) {
  return (maze.pads || []).find((t) => t.x === x && t.y === y) || null;
}

// Light a charge pad: it becomes the runner's respawn point and
export function lightPad(pad) {
  if (!pad || pad.lit) return false;
  pad.lit = true;
  return true;
}

// Where a knocked-back runner wakes: the last lit pad, else the start.
// Pads sit on the true route, so the wake point is always reachable.
export function respawnPoint(maze, lastLitPad) {
  if (lastLitPad) return { x: lastLitPad.x, y: lastLitPad.y };
  return { x: maze.start.x, y: maze.start.y };
}
