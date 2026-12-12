// EMBERWAKE shade and torches: the hunter that gives wrong turns their
// stakes, and the checkpoints that forgive them. The shade pathfinds with
// BFS one cell per two keeper steps, so the keeper is always faster; a
// touch costs time and knocks the keeper back to the last lit torch, and
// the shade dissolves to its spawn and lies dormant a while, so it can
// never camp a respawn point or re-intercept the same corridor forever.
// Torchlight repels it: lit torches and their neighbouring cells are
// ground the shade will not cross.

import { SHADE_TOUCH_PENALTY } from './config.js';
import { findPath, neighbours, cellKey } from './maze.js';

export const SHADE_DORMANT_STEPS = 12; // keeper steps of quiet after a touch

export function createShade(maze) {
  const spawn = maze.shadeSpawn || { x: maze.exit.x, y: maze.exit.y };
  return {
    active: !!maze.shadeSpawn,
    x: spawn.x,
    y: spawn.y,
    fx: spawn.x,
    fy: spawn.y,
    spawnX: spawn.x,
    spawnY: spawn.y,
    stepsSinceMove: 0,
    graceSteps: 0, // keeper steps of safety after a touch or a shield pop
    dormantSteps: 0, // keeper steps the dissolved shade stays at its spawn
  };
}

export function resetShadeToSpawn(shade, dormantSteps) {
  shade.x = shade.spawnX;
  shade.y = shade.spawnY;
  shade.fx = shade.spawnX;
  shade.fy = shade.spawnY;
  shade.stepsSinceMove = 0;
  shade.dormantSteps = dormantSteps ?? SHADE_DORMANT_STEPS;
}

// One keeper step of shade time: dormancy and touch-grace tick down.
export function tickShadeTimers(shade) {
  if (!shade || !shade.active) return;
  if (shade.dormantSteps > 0) shade.dormantSteps--;
  if (shade.graceSteps > 0) shade.graceSteps--;
}

// Cells torchlight keeps the shade out of: every lit torch and the cells
// beside it. The keeper's own cell stays enterable in the path search so
// the shade still loiters at the edge of the light.
function torchlightBarred(maze, keeper, blocked) {
  const barred = new Set(blocked);
  for (const torch of maze.torches || []) {
    if (!torch.lit) continue;
    barred.add(cellKey(torch.x, torch.y));
    for (const n of neighbours(maze, torch.x, torch.y, null)) barred.add(cellKey(n.x, n.y));
  }
  barred.delete(cellKey(keeper.x, keeper.y));
  return barred;
}

// Advance the shade one cell along its shortest path to the keeper. Called
// every second keeper step. Blocked cells (shut gates, flooded tide) bar
// the shade exactly as they bar the keeper, and torchlight bars it more.
export function stepShadeTowardKeeper(maze, shade, keeper, blocked) {
  if (!shade.active || shade.dormantSteps > 0) return false;
  const path = findPath(maze, { x: shade.x, y: shade.y }, keeper, torchlightBarred(maze, keeper, blocked));
  if (!path || path.length < 2) return false;
  shade.x = path[1].x;
  shade.y = path[1].y;
  return true;
}

export function shadeDistance(maze, shade, keeper, blocked) {
  if (!shade.active) return Infinity;
  const path = findPath(maze, { x: shade.x, y: shade.y }, keeper, blocked);
  return path ? path.length - 1 : Infinity;
}

export function shadeTouchesKeeper(shade, keeper) {
  return shade.active && shade.graceSteps <= 0 && shade.x === keeper.x && shade.y === keeper.y;
}

// The keeper steps onto the shade's cell: in a corridor the keeper can
// slip past — the shade startles aside to the neighbouring cell farthest
// from the keeper. Only a shade with nowhere to slip (cornered with the
// keeper in a dead end) makes the touch land. Returns 'slipped', 'touch'
// or 'none' (no encounter this step).
export function resolveShadeEncounter(maze, shade, keeper, blocked) {
  if (!shadeTouchesKeeper(shade, keeper)) return 'none';
  const barred = torchlightBarred(maze, keeper, blocked);
  const candidates = neighbours(maze, shade.x, shade.y, barred)
    .filter((n) => !(n.x === keeper.x && n.y === keeper.y));
  if (candidates.length === 0) return 'touch';
  let best = candidates[0];
  let bestDist = -1;
  for (const cand of candidates) {
    const path = findPath(maze, cand, keeper, blocked);
    const d = path ? path.length - 1 : 99;
    if (d > bestDist) {
      bestDist = d;
      best = cand;
    }
  }
  shade.x = best.x;
  shade.y = best.y;
  shade.graceSteps = 2; // a breath of safety after slipping past
  return 'slipped';
}

// What a touch costs: the shield absorbs one touch whole (and the shade
// dissolves); unshielded, the keeper pays 10 seconds and wakes at the
// last lit torch.
export function shadeTouchOutcome(hasShield) {
  if (hasShield) return { penalty: 0, knockback: false, shieldSpent: true };
  return { penalty: SHADE_TOUCH_PENALTY, knockback: true, shieldSpent: false };
}

// --- Torches ---------------------------------------------------------------

export function findTorch(maze, x, y) {
  return (maze.torches || []).find((t) => t.x === x && t.y === y) || null;
}

// Light a torch: it becomes the keeper's respawn point and burns a small
// circle of the vault onto the chart. Returns true when newly lit.
export function lightTorch(torch) {
  if (!torch || torch.lit) return false;
  torch.lit = true;
  return true;
}

// Where a knocked-back keeper wakes: the last lit torch, else the start.
// Torches sit on the true route, so the wake point is always reachable.
export function respawnPoint(maze, lastLitTorch) {
  if (lastLitTorch) return { x: lastLitTorch.x, y: lastLitTorch.y };
  return { x: maze.start.x, y: maze.start.y };
}

export function torchKey(torch) {
  return cellKey(torch.x, torch.y);
}
