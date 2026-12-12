// EMBERWAKE — boot, game state, input and the main loop.
// Movement glides cell to cell; the keyboard steers directly and a mouse
// click pathfinds with A*. Every step burns lantern oil, the shade hunts
// on a two-step clock, torches forgive, and the tide floods on a counter.
// Screenshot modes (?shot=start|play|deep|end) stage deterministic runs
// so the entry's renders show real gameplay.

import {
  LEVELS, STEP_MS, GEM_SCORE, KEY_SCORE, EXIT_SCORE, TORCH_SCORE,
  FLASK_SCORE, OIL_LOW, escapeGrade, levelSeed,
} from './config.js';
import { buildMaze, findPath, findPathAStar, neighbours, cellKey, DIRS } from './maze.js';
import { makeNoise2D, clamp, lerp } from './random.js';
import { ensureAudio, sfx, startMusic, toggleMusic, musicEnabled } from './audio.js';
import { Juice } from './juice.js';
import {
  freshOil, drainOilForStep, drainOilForTime, refillOil, lanternRadiusForOil,
  oilIsLow, tideFlooded, floodedCells, urchinOutcome, findUrchin, findFlask,
  findShieldPickup,
} from './hazards.js';
import {
  createShade, resetShadeToSpawn, stepShadeTowardKeeper, shadeDistance,
  shadeTouchesKeeper, shadeTouchOutcome, resolveShadeEncounter,
  tickShadeTimers, findTorch, lightTorch, respawnPoint,
} from './shade.js';
import { computeLayout, cameraFor, drawWorld, drawPanel, drawTitleOverlay, drawCompleteOverlay, drawPausedOverlay } from './render.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const BASE_SEED = Number(params.get('seed') || 7) || 7;
const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const game = {
  state: 'title',
  level: 0,
  maze: null,
  layout: null,
  cam: { ox: 0, oy: 0 },
  noise: makeNoise2D(1234),
  player: { x: 0, y: 0, fx: 0, fy: 0, fromX: 0, fromY: 0, toX: 0, toY: 0, t: 1, moving: false, face: 1, squash: 0 },
  heldDir: null,
  path: [],
  explored: new Set(),
  trail: [],
  time: 0,
  steps: 0,
  gemsGot: 0,
  keysHeld: 0,
  score: 0,
  totalScore: 0,
  best: {},
  lastGrade: 'C',
  gradePreview: 'C',
  nextIn: 0,
  message: '',
  messageT: 0,
  oil: freshOil(),
  lightRadius: lanternRadiusForOil(freshOil()),
  shield: false,
  shade: null,
  shadeDist: Infinity,
  lastTorch: null,
  lowOilWarned: false,
  shadeWarned: false,
  tideWasFlooded: false,
  bumpCooldown: 0,
  juice: new Juice(reducedMotion),
  frozen: !!SHOT,
};

function say(text) {
  game.message = text;
  game.messageT = 4;
  if (statusEl) statusEl.textContent = text;
}

// Cells barred right now: shut ember gates and flooded tide corridors.
function blockedSet() {
  const blocked = floodedCells(game.maze, game.steps);
  for (const gate of game.maze.gates) {
    if (!gate.open) blocked.add(cellKey(gate.x, gate.y));
  }
  return blocked;
}

function reveal(cx, cy, radius) {
  const { cols, rows } = game.maze;
  const r = Math.ceil(radius);
  for (let y = Math.max(0, cy - r); y <= Math.min(rows - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(cols - 1, cx + r); x++) {
      if (Math.hypot(x - cx, y - cy) <= radius) game.explored.add(cellKey(x, y));
    }
  }
}

function startLevel(index, keepScore) {
  game.level = index;
  const spec = LEVELS[index];
  game.maze = buildMaze(levelSeed(BASE_SEED, index), spec);
  game.noise = makeNoise2D(levelSeed(BASE_SEED, index) ^ 0x5eed);
  game.layout = computeLayout(game.maze);
  const s = game.maze.start;
  game.player = { x: s.x, y: s.y, fx: s.x, fy: s.y, fromX: s.x, fromY: s.y, toX: s.x, toY: s.y, t: 1, moving: false, face: 1, squash: 0 };
  game.path = [];
  game.heldDir = null;
  game.explored = new Set();
  game.trail = [{ x: s.x, y: s.y }];
  game.oil = freshOil();
  game.lightRadius = lanternRadiusForOil(game.oil);
  game.shield = false;
  game.shade = createShade(game.maze);
  game.shadeDist = shadeDistance(game.maze, game.shade, s, blockedSet());
  game.lastTorch = null;
  game.lowOilWarned = false;
  game.shadeWarned = false;
  game.tideWasFlooded = false;
  game.bumpCooldown = 0;
  reveal(s.x, s.y, game.lightRadius);
  game.time = 0;
  game.steps = 0;
  game.gemsGot = 0;
  game.keysHeld = 0;
  if (!keepScore) game.score = 0;
  game.cam = cameraFor(game.maze, game.layout, { x: s.x + 0.5, y: s.y + 0.5 });
  updateGradePreview();
}

// The live grade is a projection, not a snapshot: steps already walked
// plus the shortest remaining route (keys and gates included), so the
// letter in the HUD is the grade the keeper is actually heading for.
function updateGradePreview() {
  if (!game.maze) return;
  let remaining = 0;
  let pos = { x: game.player.x, y: game.player.y };
  const opened = new Set(game.maze.gates.filter((g) => g.open).map((g) => g.id));
  let keysInHand = game.keysHeld;
  const shutExcept = (passId) => {
    const blocked = floodedCells(game.maze, game.steps);
    for (const g of game.maze.gates) {
      if (!opened.has(g.id) && g.id !== passId) blocked.add(cellKey(g.x, g.y));
    }
    return blocked;
  };
  for (const gate of game.maze.gates) {
    if (opened.has(gate.id)) continue;
    const key = game.maze.keys.find((k) => k.id === gate.id);
    if (!key.taken && keysInHand === 0) {
      const leg = findPath(game.maze, pos, key, shutExcept(null));
      if (!leg) break;
      remaining += leg.length - 1;
      pos = key;
      keysInHand++;
    }
    const leg = findPath(game.maze, pos, gate, shutExcept(gate.id));
    if (!leg) break;
    remaining += leg.length - 1;
    pos = gate;
    opened.add(gate.id);
    keysInHand = Math.max(0, keysInHand - 1);
  }
  const finalLeg = findPath(game.maze, pos, game.maze.exit, shutExcept(null));
  if (finalLeg) remaining += finalLeg.length - 1;
  const projectedSteps = game.steps + remaining;
  const projectedTime = game.time + remaining * 0.35;
  game.gradePreview = escapeGrade(
    projectedSteps, game.maze.par, game.gemsGot, game.maze.gems.length, projectedTime,
  );
}

function cellCenterPx(cx, cy) {
  return {
    x: game.cam.ox + (cx + 0.5) * game.layout.tile,
    y: game.cam.oy + (cy + 0.5) * game.layout.tile,
  };
}

function bumpFeedback(message) {
  if (game.bumpCooldown > 0) return;
  game.bumpCooldown = 0.25;
  game.player.squash = 1; // the keeper squashes against the stone
  game.juice.shake(0.22);
  game.juice.freeze(0.03);
  sfx.bump();
  if (message) say(message);
}

function tryStep(dir) {
  const p = game.player;
  if (p.moving) return false;
  const cell = game.maze.cells[p.y][p.x];
  const nx = p.x + dir.dx;
  const ny = p.y + dir.dy;
  if (cell.walls[dir.wall] || nx < 0 || ny < 0 || nx >= game.maze.cols || ny >= game.maze.rows) {
    bumpFeedback();
    return false;
  }
  if (floodedCells(game.maze, game.steps).has(cellKey(nx, ny))) {
    bumpFeedback('The tide floods that way — wait for the drain.');
    return false;
  }
  const gate = game.maze.gates.find((g) => g.x === nx && g.y === ny && !g.open);
  if (gate) {
    if (game.keysHeld > 0) {
      game.keysHeld--;
      gate.open = true;
      const c = cellCenterPx(nx, ny);
      game.juice.burst(c.x, c.y, { count: 22, color: '#ff9a5c', speed: 130 });
      game.juice.ring(c.x, c.y, '#ffb347');
      game.juice.floatText(c.x, c.y - 18, 'GATE OPEN', '#ffd94d');
      game.juice.shake(0.3);
      game.juice.freeze(0.06);
      sfx.gate();
      say('The ember gate swings open.');
    } else {
      bumpFeedback('Locked. The key glints somewhere behind you.');
      sfx.locked();
      return false;
    }
  }
  p.fromX = p.x;
  p.fromY = p.y;
  p.toX = nx;
  p.toY = ny;
  p.t = 0;
  p.moving = true;
  if (dir.dx !== 0) p.face = dir.dx;
  return true;
}

function teleportKeeper(x, y) {
  const p = game.player;
  p.x = x;
  p.y = y;
  p.fx = x;
  p.fy = y;
  p.fromX = x;
  p.fromY = y;
  p.toX = x;
  p.toY = y;
  p.moving = false;
  p.t = 1;
  game.path = [];
  game.trail.push({ x, y });
  reveal(x, y, game.lightRadius);
  game.cam = cameraFor(game.maze, game.layout, { x: x + 0.5, y: y + 0.5 });
}

function arrive() {
  const p = game.player;
  p.x = p.toX;
  p.y = p.toY;
  p.fx = p.x;
  p.fy = p.y;
  p.moving = false;
  game.steps++;
  game.trail.push({ x: p.x, y: p.y });
  if (game.trail.length > 2400) game.trail.splice(0, game.trail.length - 2400);
  game.oil = drainOilForStep(game.oil);
  game.lightRadius = lanternRadiusForOil(game.oil);
  reveal(p.x, p.y, game.lightRadius);
  const feet = cellCenterPx(p.x, p.y);
  game.juice.dust(feet.x, feet.y + game.layout.tile * 0.32);
  sfx.step();

  collectPickups();
  if (game.state !== 'playing') return; // the exit may have ended the run
  turnTideIfNeeded();
  huntShade();
  if (game.state === 'playing') updateGradePreview();
}

function collectPickups() {
  const p = game.player;
  const c = cellCenterPx(p.x, p.y);

  const gem = game.maze.gems.find((g) => g.x === p.x && g.y === p.y && !g.taken);
  if (gem) {
    gem.taken = true;
    game.gemsGot++;
    game.score += GEM_SCORE;
    game.juice.burst(c.x, c.y, { count: 16, color: gem.hue === 0 ? '#4dd8ff' : '#ff7ad9', speed: 110 });
    const recent = game.trail.slice(-7).map((t) => cellCenterPx(t.x, t.y));
    game.juice.sparkleTrail(recent, gem.hue === 0 ? '#4dd8ff' : '#ff7ad9');
    game.juice.floatText(c.x, c.y - 16, `+${GEM_SCORE} GEM`, '#4dd8ff');
    sfx.gem();
    say(`Gem pocketed (${game.gemsGot}/${game.maze.gems.length}).`);
  }
  const key = game.maze.keys.find((k) => k.x === p.x && k.y === p.y && !k.taken);
  if (key) {
    key.taken = true;
    game.keysHeld++;
    game.score += KEY_SCORE;
    game.juice.burst(c.x, c.y, { count: 18, color: '#ffd94d', speed: 120 });
    game.juice.floatText(c.x, c.y - 16, `+${KEY_SCORE} KEY`, '#ffd94d');
    sfx.key();
    say('Key in hand. Now find the ember gate.');
  }
  const flask = findFlask(game.maze, p.x, p.y);
  if (flask) {
    flask.taken = true;
    game.oil = refillOil(game.oil);
    game.lightRadius = lanternRadiusForOil(game.oil);
    game.score += FLASK_SCORE;
    game.juice.burst(c.x, c.y, { count: 14, color: '#ffb347', speed: 90 });
    game.juice.floatText(c.x, c.y - 16, '+OIL', '#ffb347');
    sfx.flask();
    say('Oil flask emptied into the lantern. Light restored.');
  }
  const shieldPickup = findShieldPickup(game.maze, p.x, p.y);
  if (shieldPickup) {
    shieldPickup.taken = true;
    game.shield = true;
    game.juice.ring(c.x, c.y, '#7ad9ff');
    game.juice.floatText(c.x, c.y - 16, 'SHIELD', '#7ad9ff');
    sfx.shield();
    say('Bubble shield on. It will absorb one hit.');
  }
  const torch = findTorch(game.maze, p.x, p.y);
  if (torch && lightTorch(torch)) {
    game.lastTorch = torch;
    game.score += TORCH_SCORE;
    reveal(torch.x, torch.y, 2.6);
    game.juice.burst(c.x, c.y - 8, { count: 16, color: '#ff9a3d', speed: 100 });
    game.juice.floatText(c.x, c.y - 20, `+${TORCH_SCORE} TORCH LIT`, '#ffb347');
    sfx.torch();
    say('Torch lit — a safe place to wake if the shade catches you.');
  }
  const urchin = findUrchin(game.maze, p.x, p.y);
  if (urchin) {
    urchin.crushed = true;
    const outcome = urchinOutcome(game.shield);
    if (outcome.shieldSpent) {
      game.shield = false;
      game.juice.burst(c.x, c.y, { count: 18, color: '#7ad9ff', speed: 120 });
      game.juice.floatText(c.x, c.y - 16, 'SHIELD POP', '#7ad9ff');
      sfx.shieldPop();
      say('Your shield pops the urchin bed harmlessly.');
    } else {
      game.time += outcome.penalty;
      game.juice.floatText(c.x, c.y - 16, `-${outcome.penalty}s URCHIN`, '#ff5d6c');
      game.juice.shake(0.35);
      game.juice.freeze(0.05);
      sfx.urchin();
      say(`Urchin spines! -${outcome.penalty} seconds, and you bounce back.`);
      teleportKeeper(p.fromX, p.fromY);
    }
  }
  if (p.x === game.maze.exit.x && p.y === game.maze.exit.y) completeLevel();
}

function turnTideIfNeeded() {
  const flooded = tideFlooded(game.steps);
  if (flooded === game.tideWasFlooded) return;
  game.tideWasFlooded = flooded;
  if (game.maze.tideCells.length === 0) return;
  game.path = []; // a route through the low corridors may have just drowned
  sfx.tide();
  say(flooded ? 'The tide floods the low corridors.' : 'The tide drains. The low corridors open.');
}

// The shade moves one cell per two keeper steps. If the keeper steps
// onto the shade in a corridor, the keeper slips past and the shade
// startles aside; a touch lands only when the shade moves onto the
// keeper or corners them with nowhere to slip. A touch spends the
// shield or costs 10 seconds and a wake-up at the last lit torch;
// either way the shade dissolves to its spawn and lies dormant.
function huntShade() {
  const shade = game.shade;
  if (!shade || !shade.active) return;
  tickShadeTimers(shade);
  if (shadeTouchesKeeper(shade, game.player)) {
    const encounter = resolveShadeEncounter(game.maze, shade, game.player, blockedSet());
    if (encounter === 'slipped') {
      const c = cellCenterPx(game.player.x, game.player.y);
      game.juice.floatText(c.x, c.y - 16, 'SLIPPED PAST', '#b3a3e0');
      game.juice.burst(c.x, c.y, { count: 10, color: '#8a6aff', speed: 90 });
      sfx.shadeNear();
      say('You slip past the shade — it startles aside!');
    } else {
      applyShadeTouch();
      return;
    }
  }
  shade.stepsSinceMove++;
  if (shade.stepsSinceMove >= 2) {
    shade.stepsSinceMove = 0;
    stepShadeTowardKeeper(game.maze, shade, game.player, blockedSet());
  }
  game.shadeDist = shadeDistance(game.maze, shade, game.player, blockedSet());
  if (game.shadeDist <= 3 && !game.shadeWarned) {
    game.shadeWarned = true;
    sfx.shadeNear();
    say('Cold breath on your neck — the shade is close!');
  } else if (game.shadeDist > 4) {
    game.shadeWarned = false;
  }
  if (shadeTouchesKeeper(shade, game.player)) applyShadeTouch();
}

function applyShadeTouch() {
  const shade = game.shade;
  const c = cellCenterPx(game.player.x, game.player.y);
  const outcome = shadeTouchOutcome(game.shield);
  resetShadeToSpawn(shade);
  shade.graceSteps = 4;
  game.shadeDist = shadeDistance(game.maze, shade, game.player, blockedSet());
  if (outcome.shieldSpent) {
    game.shield = false;
    game.juice.burst(c.x, c.y, { count: 22, color: '#7ad9ff', speed: 140 });
    game.juice.floatText(c.x, c.y - 16, 'SHIELD POP', '#7ad9ff');
    sfx.shieldPop();
    say('Your shield bursts — the shade dissolves into the dark.');
  } else {
    game.time += outcome.penalty;
    game.juice.floatText(c.x, c.y - 16, `-${outcome.penalty}s SHADE`, '#ff5d6c');
    game.juice.shake(0.5);
    game.juice.freeze(0.07);
    sfx.shadeTouch();
    const wake = respawnPoint(game.maze, game.lastTorch);
    say(`The shade catches you! -${outcome.penalty} seconds. You wake at the last lit torch.`);
    teleportKeeper(wake.x, wake.y);
  }
}

function completeLevel() {
  game.score += EXIT_SCORE;
  game.totalScore += game.score;
  game.lastGrade = escapeGrade(game.steps, game.maze.par, game.gemsGot, game.maze.gems.length, game.time);
  const prevBest = game.best[game.level];
  if (!prevBest || game.time < prevBest.time) {
    game.best[game.level] = { time: game.time, steps: game.steps };
  }
  const c = cellCenterPx(game.maze.exit.x, game.maze.exit.y);
  game.juice.ring(c.x, c.y, '#52ffa8');
  game.juice.confetti(c.x, c.y);
  game.juice.burst(c.x, c.y, { count: 24, color: '#52ffa8', speed: 160, ttl: 0.9 });
  game.juice.floatText(c.x, c.y - 26, `+${EXIT_SCORE} EXIT`, '#52ffa8');
  game.juice.shake(0.18);
  game.juice.freeze(0.09);
  sfx.win();
  sfx.stamp();
  game.state = game.level >= LEVELS.length - 1 ? 'victory' : 'complete';
  game.nextIn = 3.4;
  say(game.state === 'victory' ? 'Every vault charted. The tide can have the rest.' : `Level clear — escape grade ${game.lastGrade}!`);
}

function advanceLevel() {
  if (game.level >= LEVELS.length - 1) {
    game.totalScore = 0;
    startLevel(0, false);
  } else {
    startLevel(game.level + 1, false);
  }
  game.state = 'playing';
  sfx.start();
  say(`Level ${game.level + 1}. The exit glows somewhere ahead.`);
}

function update(dt) {
  const frozenWorld = game.juice.update(dt);
  if (game.messageT > 0) {
    game.messageT -= dt;
    if (game.messageT <= 0) game.message = '';
  }
  if (frozenWorld || game.frozen) return;
  game.bumpCooldown = Math.max(0, game.bumpCooldown - dt);
  game.player.squash = Math.max(0, game.player.squash - dt * 6);

  if (game.state === 'playing') {
    game.time += dt;
    game.oil = drainOilForTime(game.oil, dt);
    game.lightRadius = lanternRadiusForOil(game.oil);
    if (oilIsLow(game.oil) && !game.lowOilWarned) {
      game.lowOilWarned = true;
      sfx.lowOil();
      say('Your lantern gutters — find an oil flask!');
    } else if (game.oil > OIL_LOW + 15) {
      game.lowOilWarned = false;
    }
    const p = game.player;
    if (p.moving) {
      p.t += (dt * 1000) / STEP_MS;
      if (p.t >= 1) {
        p.t = 1;
        arrive();
      } else {
        const e = p.t;
        p.fx = lerp(p.fromX, p.toX, e);
        p.fy = lerp(p.fromY, p.toY, e);
      }
    }
    if (game.state === 'playing' && !p.moving) {
      if (game.path.length > 0) {
        const next = game.path[0];
        const dir = DIRS.find((d) => p.x + d.dx === next.x && p.y + d.dy === next.y);
        if (dir && tryStep(dir)) game.path.shift();
        else game.path = [];
      } else if (game.heldDir) {
        tryStep(game.heldDir);
      }
    }
    if (game.shade && game.shade.active) {
      const glide = clamp(dt * 6, 0, 1);
      game.shade.fx = lerp(game.shade.fx, game.shade.x, glide);
      game.shade.fy = lerp(game.shade.fy, game.shade.y, glide);
    }
    const target = cameraFor(game.maze, game.layout, { x: p.fx + 0.5, y: p.fy + 0.5 });
    game.cam.ox = lerp(game.cam.ox, target.ox, clamp(dt * 7, 0, 1));
    game.cam.oy = lerp(game.cam.oy, target.oy, clamp(dt * 7, 0, 1));
  } else if (game.state === 'complete') {
    game.nextIn -= dt;
    if (game.nextIn <= 0) advanceLevel();
  }
}

function draw(now) {
  drawWorld(ctx, game, now);
  drawPanel(ctx, game, now);
  if (game.state === 'title') drawTitleOverlay(ctx, game);
  else if (game.state === 'complete' || game.state === 'victory') {
    drawCompleteOverlay(ctx, game);
    game.juice.draw(ctx); // confetti celebrates over the clear card
  } else if (game.state === 'paused') drawPausedOverlay(ctx);
}

const KEY_DIRS = {
  ArrowUp: DIRS[0], KeyW: DIRS[0],
  ArrowRight: DIRS[1], KeyD: DIRS[1],
  ArrowDown: DIRS[2], KeyS: DIRS[2],
  ArrowLeft: DIRS[3], KeyA: DIRS[3],
};

function beginRun() {
  ensureAudio();
  startMusic();
  if (game.state === 'title') {
    game.state = 'playing';
    sfx.start();
    say('Follow the green glow. Your chart inks as you go.');
  } else if (game.state === 'complete') {
    advanceLevel();
  } else if (game.state === 'victory') {
    game.totalScore = 0;
    startLevel(0, false);
    game.state = 'playing';
  }
}

window.addEventListener('keydown', (ev) => {
  if (KEY_DIRS[ev.code] || ev.code === 'Space') ev.preventDefault();
  ensureAudio();
  startMusic();
  if (ev.code === 'Enter' || ev.code === 'Space') {
    beginRun();
    return;
  }
  if (ev.code === 'KeyM') {
    const on = toggleMusic();
    say(on ? 'Music on — the vault hums.' : 'Music off.');
    return;
  }
  if (ev.code === 'KeyR') {
    if (game.state === 'victory') {
      game.totalScore = 0;
      startLevel(0, false);
    } else {
      startLevel(game.level, false);
    }
    game.state = 'playing';
    say('Back to the start. The chart is blank again.');
    return;
  }
  if (ev.code === 'KeyP') {
    if (game.state === 'playing') game.state = 'paused';
    else if (game.state === 'paused') game.state = 'playing';
    return;
  }
  const dir = KEY_DIRS[ev.code];
  if (dir && game.state === 'playing') {
    game.heldDir = dir;
    game.path = [];
    tryStep(dir);
  }
});

window.addEventListener('keyup', (ev) => {
  if (KEY_DIRS[ev.code] && game.heldDir === KEY_DIRS[ev.code]) game.heldDir = null;
});

canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  startMusic();
  const rect = canvas.getBoundingClientRect();
  const mx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
  const my = ((ev.clientY - rect.top) / rect.height) * canvas.height;
  if (game.state !== 'playing') {
    beginRun();
    return;
  }
  const tile = game.layout.tile;
  const cx = Math.floor((mx - game.cam.ox) / tile);
  const cy = Math.floor((my - game.cam.oy) / tile);
  if (cx < 0 || cy < 0 || cx >= game.maze.cols || cy >= game.maze.rows) return;
  const path = findPathAStar(game.maze, { x: game.player.x, y: game.player.y }, { x: cx, y: cy }, blockedSet());
  if (path && path.length > 1) {
    game.path = path.slice(1);
    game.heldDir = null;
    say(`Path found: ${path.length - 1} steps. Mind the oil.`);
  } else if (path) {
    say('Already there.');
  } else {
    say('No open route there — a gate or the tide may bar it.');
    sfx.locked();
  }
});

// --- Screenshot staging ----------------------------------------------------
// Walk the true route to a fixed point, revealing and inking the chart
// along the way, so every render shows a run honestly in progress.

function stageRevealTo(fraction) {
  const total = game.maze.cols * game.maze.rows;
  const target = Math.floor(total * fraction);
  if (game.explored.size >= target) return;
  const seen = new Set([cellKey(game.maze.start.x, game.maze.start.y)]);
  const queue = [{ x: game.maze.start.x, y: game.maze.start.y }];
  let head = 0;
  while (head < queue.length && game.explored.size < target) {
    const cur = queue[head++];
    game.explored.add(cellKey(cur.x, cur.y));
    for (const n of neighbours(game.maze, cur.x, cur.y, null)) {
      const k = cellKey(n.x, n.y);
      if (!seen.has(k)) {
        seen.add(k);
        queue.push({ x: n.x, y: n.y });
      }
    }
  }
}

function stageWalkTo(targetIdx, opts) {
  const o = opts || {};
  const route = game.maze.route;
  targetIdx = clamp(targetIdx, 1, route.length - 1);
  game.trail = [{ x: route[0].x, y: route[0].y }];
  for (let i = 1; i <= targetIdx; i++) {
    const cell = route[i];
    reveal(cell.x, cell.y, 3.35);
    game.trail.push({ x: cell.x, y: cell.y });
    // A short spur every few junctions so the chart shows explored branches.
    if (i % 6 === 3) {
      const spur = neighbours(game.maze, cell.x, cell.y, null)
        .find((n) => !route.some((r) => r.x === n.x && r.y === n.y));
      if (spur) {
        reveal(spur.x, spur.y, 1.8);
        game.trail.push({ x: spur.x, y: spur.y });
        game.trail.push({ x: cell.x, y: cell.y });
      }
    }
  }
  const pos = route[targetIdx];
  game.player.x = pos.x;
  game.player.y = pos.y;
  game.player.fx = pos.x;
  game.player.fy = pos.y;
  game.player.fromX = pos.x;
  game.player.fromY = pos.y;
  game.player.face = 1;
  game.steps = targetIdx + (o.extraSteps || 0);
  if (o.floodTide) {
    while (!tideFlooded(game.steps)) game.steps++;
  }
  game.tideWasFlooded = tideFlooded(game.steps);
  game.time = o.time || 0;

  // Collect the gems nearest the staged route: the walk detoured for them,
  // so their cells join the charted map too.
  const walked = route.slice(0, targetIdx + 1);
  const byRoute = game.maze.gems
    .map((gem) => ({
      gem,
      d: Math.min(...walked.map((c) => Math.abs(c.x - gem.x) + Math.abs(c.y - gem.y))),
    }))
    .sort((a, b) => a.d - b.d);
  let got = 0;
  for (const { gem } of byRoute) {
    if (got >= (o.gems || 0)) break;
    gem.taken = true;
    reveal(gem.x, gem.y, 1.6);
    got++;
  }
  game.gemsGot = got;
  game.score = got * GEM_SCORE + (o.scoreBonus || 0);

  // Torches the route has passed stand lit, with the last one as respawn.
  let litCount = 0;
  for (const torch of game.maze.torches) {
    const ti = route.findIndex((c) => c.x === torch.x && c.y === torch.y);
    if (ti >= 0 && ti <= targetIdx && litCount < (o.lightTorches ?? 99)) {
      torch.lit = true;
      game.lastTorch = torch;
      reveal(torch.x, torch.y, 2.6);
      litCount++;
      game.score += TORCH_SCORE;
    }
  }
  if (o.takeKey) {
    const key = game.maze.keys[0];
    if (key) {
      key.taken = true;
      game.keysHeld = 1;
      reveal(key.x, key.y, 2);
      game.score += KEY_SCORE;
    }
  }
  if (o.openGates) {
    for (let i = 0; i < Math.min(o.openGates, game.maze.gates.length); i++) {
      const gate = game.maze.gates[i];
      gate.open = true;
      reveal(gate.x, gate.y, 2);
    }
    game.keysHeld = 0;
  }
  if (o.shield && game.maze.shieldPickup) {
    game.maze.shieldPickup.taken = true;
    game.shield = true;
    reveal(game.maze.shieldPickup.x, game.maze.shieldPickup.y, 1.8);
  }
  // Flasks the route has passed were drunk along the way.
  for (const flask of game.maze.flasks) {
    if (!flask.onRoute) continue;
    const fi = route.findIndex((c) => c.x === flask.x && c.y === flask.y);
    if (fi >= 0 && fi < targetIdx) flask.taken = true;
  }
  game.oil = o.oil ?? clamp(100 - game.steps * 0.55, 34, 88);
  game.lightRadius = lanternRadiusForOil(game.oil);
  if (o.revealTo) stageRevealTo(o.revealTo);
  if (game.shade && game.shade.active) {
    if (o.shadeBehind) {
      const behind = route[Math.max(0, targetIdx - o.shadeBehind)];
      game.shade.x = behind.x;
      game.shade.y = behind.y;
      game.shade.fx = behind.x;
      game.shade.fy = behind.y;
      reveal(behind.x, behind.y, 2);
    }
    game.shadeDist = shadeDistance(game.maze, game.shade, game.player, blockedSet());
  }
  game.cam = cameraFor(game.maze, game.layout, { x: pos.x + 0.5, y: pos.y + 0.5 });
}

function stageShot(name) {
  if (name === 'start') {
    // Cover: level 2 mid-run — gate open, gem bursting, chart ~70% inked.
    startLevel(1, false);
    stageWalkTo(Math.floor(game.maze.route.length * 0.55), {
      time: 47.2, gems: 3, extraSteps: 8, takeKey: true, openGates: 1,
      oil: 64, revealTo: 0.7,
    });
    game.state = 'playing';
    const c = cellCenterPx(game.player.x, game.player.y);
    game.juice.burst(c.x, c.y, { count: 28, color: '#4dd8ff', speed: 125 });
    game.juice.floatText(c.x, c.y - 20, `+${GEM_SCORE} GEM`, '#4dd8ff');
    say('Gate open. The exit light is closer now.');
  } else if (name === 'play') {
    // Level 3: key in hand, lit torch behind, ember gate ahead, shield on.
    startLevel(2, false);
    const gate = game.maze.gates[0];
    const gateIdx = game.maze.route.findIndex((c) => c.x === gate.x && c.y === gate.y);
    stageWalkTo(Math.max(6, gateIdx - 3), {
      time: 58.4, gems: 3, extraSteps: 6, takeKey: true, shield: true, oil: 72,
    });
    game.state = 'playing';
    say('Key in hand. The ember gate is just ahead.');
  } else if (name === 'deep') {
    // Level 4: tide flooded, shade two cells back, lantern guttering.
    startLevel(3, false);
    const route = game.maze.route;
    let nearIdx = Math.floor(route.length * 0.6);
    let bestDist = Infinity;
    route.forEach((c, i) => {
      for (const t of game.maze.tideCells) {
        const d = Math.abs(c.x - t.x) + Math.abs(c.y - t.y);
        if (d < bestDist && i > route.length * 0.3) {
          bestDist = d;
          nearIdx = i;
        }
      }
    });
    stageWalkTo(nearIdx, {
      time: 134.6, gems: 5, extraSteps: 5, takeKey: true, openGates: 1,
      oil: 17, floodTide: true, shadeBehind: 2,
    });
    game.state = 'playing';
    say('Your lantern gutters — find an oil flask!');
  } else if (name === 'end') {
    // Level 3 clear: grade stamp, confetti, stats, next vault named.
    startLevel(2, false);
    stageWalkTo(game.maze.route.length - 2, {
      gems: 6, takeKey: true, openGates: 1, oil: 41,
    });
    game.player.x = game.maze.exit.x;
    game.player.y = game.maze.exit.y;
    game.player.fx = game.maze.exit.x;
    game.player.fy = game.maze.exit.y;
    game.trail.push({ x: game.maze.exit.x, y: game.maze.exit.y });
    reveal(game.maze.exit.x, game.maze.exit.y, 3.35);
    game.steps = Math.round(game.maze.par * 1.06);
    game.time = game.maze.par * 0.42;
    game.cam = cameraFor(game.maze, game.layout, { x: game.maze.exit.x + 0.5, y: game.maze.exit.y + 0.5 });
    completeLevel();
    game.state = 'complete';
    game.nextIn = 3;
  }
  updateGradePreview();
  // Settle staged juice into a photogenic mid-burst frame.
  const settle = name === 'end' ? 4 : name === 'start' ? 6 : 10;
  for (let i = 0; i < settle; i++) game.juice.update(1 / 60);
}

startLevel(0, false);
if (SHOT) stageShot(SHOT);

let last = performance.now();
function frame(nowMs) {
  const dt = clamp((nowMs - last) / 1000, 0, 0.05);
  last = nowMs;
  update(dt);
  draw(nowMs / 1000);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
