// Lantern Deep — boot, game state, input and the main loop.
// Movement glides cell to cell; the keyboard steers directly and a mouse
// click pathfinds with A*. Screenshot modes (?shot=start|play|deep|end)
// stage deterministic runs so the entry's renders show real gameplay.

import { LEVELS, STEP_MS, EXPLORE_RADIUS, GEM_SCORE, KEY_SCORE, EXIT_SCORE, levelSeed } from './config.js';
import { buildMaze, findPathAStar, cellKey, DIRS } from './maze.js';
import { makeNoise2D, clamp, lerp } from './random.js';
import { ensureAudio, sfx } from './audio.js';
import { Juice } from './juice.js';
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
  player: { x: 0, y: 0, fx: 0, fy: 0, fromX: 0, fromY: 0, toX: 0, toY: 0, t: 1, moving: false, face: 1 },
  heldDir: null,
  path: [],
  explored: new Set(),
  time: 0,
  steps: 0,
  gemsGot: 0,
  keysHeld: 0,
  score: 0,
  totalScore: 0,
  best: {},
  lastStars: 0,
  nextIn: 0,
  message: '',
  messageT: 0,
  juice: new Juice(reducedMotion),
  frozen: !!SHOT,
};

function say(text) {
  game.message = text;
  game.messageT = 4;
  if (statusEl) statusEl.textContent = text;
}

function blockedSet() {
  const blocked = new Set();
  for (const gate of game.maze.gates) {
    if (!gate.open) blocked.add(cellKey(gate.x, gate.y));
  }
  return blocked;
}

function reveal(cx, cy) {
  const { cols, rows } = game.maze;
  const r = Math.ceil(EXPLORE_RADIUS);
  for (let y = Math.max(0, cy - r); y <= Math.min(rows - 1, cy + r); y++) {
    for (let x = Math.max(0, cx - r); x <= Math.min(cols - 1, cx + r); x++) {
      if (Math.hypot(x - cx, y - cy) <= EXPLORE_RADIUS) game.explored.add(cellKey(x, y));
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
  game.player = { x: s.x, y: s.y, fx: s.x, fy: s.y, fromX: s.x, fromY: s.y, toX: s.x, toY: s.y, t: 1, moving: false, face: 1 };
  game.path = [];
  game.heldDir = null;
  game.explored = new Set();
  reveal(s.x, s.y);
  game.time = 0;
  game.steps = 0;
  game.gemsGot = 0;
  game.keysHeld = 0;
  if (!keepScore) game.score = 0;
  game.cam = cameraFor(game.maze, game.layout, { x: s.x + 0.5, y: s.y + 0.5 });
}

function cellCenterPx(cx, cy) {
  return {
    x: game.cam.ox + (cx + 0.5) * game.layout.tile,
    y: game.cam.oy + (cy + 0.5) * game.layout.tile,
  };
}

function tryStep(dir) {
  const p = game.player;
  if (p.moving) return false;
  const cell = game.maze.cells[p.y][p.x];
  const nx = p.x + dir.dx;
  const ny = p.y + dir.dy;
  if (cell.walls[dir.wall] || nx < 0 || ny < 0 || nx >= game.maze.cols || ny >= game.maze.rows) {
    game.juice.shake(0.22);
    game.juice.freeze(0.03);
    sfx.bump();
    return false;
  }
  const gate = game.maze.gates.find((g) => g.x === nx && g.y === ny && !g.open);
  if (gate) {
    if (game.keysHeld > 0) {
      game.keysHeld--;
      gate.open = true;
      game.score += 0;
      const c = cellCenterPx(nx, ny);
      game.juice.burst(c.x, c.y, { count: 22, color: '#ff9a5c', speed: 130 });
      game.juice.ring(c.x, c.y, '#ffb347');
      game.juice.floatText(c.x, c.y - 18, 'GATE OPEN', '#ffd94d');
      game.juice.shake(0.3);
      game.juice.freeze(0.06);
      sfx.gate();
      say('The ember gate swings open.');
    } else {
      game.juice.shake(0.28);
      game.juice.freeze(0.04);
      sfx.locked();
      say('Locked. The key glints somewhere behind you.');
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

function arrive() {
  const p = game.player;
  p.x = p.toX;
  p.y = p.toY;
  p.fx = p.x;
  p.fy = p.y;
  p.moving = false;
  game.steps++;
  reveal(p.x, p.y);
  sfx.step();

  const gem = game.maze.gems.find((g) => g.x === p.x && g.y === p.y && !g.taken);
  if (gem) {
    gem.taken = true;
    game.gemsGot++;
    game.score += GEM_SCORE;
    const c = cellCenterPx(p.x, p.y);
    game.juice.burst(c.x, c.y, { count: 16, color: gem.hue === 0 ? '#4dd8ff' : '#ff7ad9', speed: 110 });
    game.juice.floatText(c.x, c.y - 16, `+${GEM_SCORE} GEM`, '#4dd8ff');
    sfx.gem();
    say(`Gem pocketed (${game.gemsGot}/${game.maze.gems.length}).`);
  }
  const key = game.maze.keys.find((k) => k.x === p.x && k.y === p.y && !k.taken);
  if (key) {
    key.taken = true;
    game.keysHeld++;
    game.score += KEY_SCORE;
    const c = cellCenterPx(p.x, p.y);
    game.juice.burst(c.x, c.y, { count: 18, color: '#ffd94d', speed: 120 });
    game.juice.floatText(c.x, c.y - 16, `+${KEY_SCORE} KEY`, '#ffd94d');
    sfx.key();
    say('Key in hand. Now find the ember gate.');
  }
  if (p.x === game.maze.exit.x && p.y === game.maze.exit.y) completeLevel();
}

function completeLevel() {
  game.score += EXIT_SCORE;
  game.totalScore += game.score;
  const par = game.maze.par;
  let stars = 1;
  if (game.steps <= par * 1.35) stars = 2;
  if (game.steps <= par * 1.12 && game.gemsGot >= Math.ceil(game.maze.gems.length / 2)) stars = 3;
  game.lastStars = stars;
  const prevBest = game.best[game.level];
  if (!prevBest || game.time < prevBest.time) {
    game.best[game.level] = { time: game.time, steps: game.steps };
  }
  const c = cellCenterPx(game.maze.exit.x, game.maze.exit.y);
  game.juice.ring(c.x, c.y, '#52ffa8');
  game.juice.burst(c.x, c.y, { count: 34, color: '#52ffa8', speed: 170, ttl: 0.9 });
  game.juice.burst(c.x, c.y, { count: 20, color: '#ffd28a', speed: 120, ttl: 0.8 });
  game.juice.floatText(c.x, c.y - 26, `+${EXIT_SCORE} EXIT`, '#52ffa8');
  game.juice.shake(0.18);
  game.juice.freeze(0.09);
  sfx.win();
  game.state = game.level >= LEVELS.length - 1 ? 'victory' : 'complete';
  game.nextIn = 3.2;
  say(game.state === 'victory' ? 'You escaped the deep!' : 'Level clear!');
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

  if (game.state === 'playing') {
    game.time += dt;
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
  else if (game.state === 'complete' || game.state === 'victory') drawCompleteOverlay(ctx, game);
  else if (game.state === 'paused') drawPausedOverlay(ctx);
}

const KEY_DIRS = {
  ArrowUp: DIRS[0], KeyW: DIRS[0],
  ArrowRight: DIRS[1], KeyD: DIRS[1],
  ArrowDown: DIRS[2], KeyS: DIRS[2],
  ArrowLeft: DIRS[3], KeyA: DIRS[3],
};

function beginRun() {
  ensureAudio();
  if (game.state === 'title') {
    game.state = 'playing';
    sfx.start();
    say('Follow the green glow. Your map fills as you go.');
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
  if (ev.code === 'Enter' || ev.code === 'Space') {
    beginRun();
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
    say('Back to the start. The lantern remembers nothing.');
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
    say(`Path found: ${path.length - 1} steps.`);
  } else if (path) {
    say('Already there.');
  } else {
    say('No open route there — a gate may be shut.');
    sfx.locked();
  }
});

// Screenshot staging: walk the solution route to a fixed fraction, revealing
// the map along the way, so every render shows a run honestly in progress.
function stageWalk(fraction, opts) {
  const o = opts || {};
  const solution = game.maze.solution;
  const targetIdx = Math.min(solution.length - 1, Math.floor(solution.length * fraction));
  let steps = 0;
  for (let i = 1; i <= targetIdx; i++) {
    const cell = solution[i];
    reveal(cell.x, cell.y);
    steps++;
    // A short detour every few junctions so the map shows explored branches.
    if (i % 6 === 3) {
      const detour = findPathAStar(game.maze, cell, solution[Math.min(solution.length - 1, i + 2)], blockedSet());
      if (detour) for (const d of detour) reveal(d.x, d.y);
    }
  }
  const pos = solution[targetIdx];
  game.player.x = pos.x;
  game.player.y = pos.y;
  game.player.fx = pos.x;
  game.player.fy = pos.y;
  game.player.face = 1;
  game.steps = steps + (o.extraSteps || 0);
  game.time = o.time || 0;
  // Collect the gems nearest the staged route: the walk detoured for them,
  // so their cells join the explored map too.
  const walked = solution.slice(0, targetIdx + 1);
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
    reveal(gem.x, gem.y);
    got++;
  }
  game.gemsGot = got;
  game.score = got * GEM_SCORE + (o.scoreBonus || 0);
  if (o.takeKey) {
    const key = game.maze.keys[0];
    if (key) {
      key.taken = true;
      game.keysHeld = 1;
      reveal(key.x, key.y);
      game.score += KEY_SCORE;
    }
  }
  if (o.openGate) {
    const gate = game.maze.gates[0];
    if (gate) {
      gate.open = true;
      game.keysHeld = 0;
      reveal(gate.x, gate.y);
    }
  }
  game.cam = cameraFor(game.maze, game.layout, { x: pos.x + 0.5, y: pos.y + 0.5 });
}

function stageShot(name) {
  if (name === 'start') {
    startLevel(0, false);
    stageWalk(0.42, { time: 18.4, gems: 2, extraSteps: 5 });
    game.state = 'playing';
    say('Follow the green glow. Your map fills as you go.');
  } else if (name === 'play') {
    startLevel(1, false);
    stageWalk(0.62, { time: 47.2, gems: 3, extraSteps: 9, takeKey: true, openGate: true });
    game.state = 'playing';
    const c = cellCenterPx(game.player.x, game.player.y);
    game.juice.burst(c.x, c.y, { count: 18, color: '#4dd8ff', speed: 110 });
    game.juice.floatText(c.x, c.y - 18, `+${GEM_SCORE} GEM`, '#4dd8ff');
    say('Gate open. The exit light is closer now.');
  } else if (name === 'deep') {
    startLevel(3, false);
    stageWalk(0.84, { time: 134.6, gems: 5, extraSteps: 4, takeKey: true, openGate: true });
    game.state = 'playing';
    say('Deep in the stone. Almost out.');
  } else if (name === 'end') {
    startLevel(2, false);
    stageWalk(0.97, { time: 96.8, gems: 5, extraSteps: 3, takeKey: true, openGate: true });
    game.player.x = game.maze.exit.x;
    game.player.y = game.maze.exit.y;
    game.player.fx = game.maze.exit.x;
    game.player.fy = game.maze.exit.y;
    reveal(game.maze.exit.x, game.maze.exit.y);
    game.steps = Math.round(game.maze.par * 1.08);
    completeLevel();
    game.state = 'complete';
    game.nextIn = 3;
  }
  // Settle staged juice into a photogenic mid-burst frame.
  for (let i = 0; i < 14; i++) game.juice.update(1 / 60);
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
