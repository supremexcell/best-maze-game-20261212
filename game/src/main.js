// NEON CIRCUIT — boot, game state, input and the main loop.

import {
  LEVELS, STEP_MS, SPRINT_STEP_MS, SHARD_SCORE, KEY_SCORE, PAD_SCORE,
  CHARGE_SCORE, BATTERY_LOW, escapeGrade, scoreBreakdown, levelSeed,
} from './config.js';
import { buildMaze, findPath, findPathAStar, neighbours, cellKey, DIRS, portalExitFor } from './maze.js';
import { makeNoise2D, clamp, lerp } from './random.js';
import { ensureAudio, sfx, startMusic, toggleMusic } from './audio.js';
import { Juice } from './juice.js';
import {
  freshBattery, drainBatteryForStep, drainBatteryForTime, refillBattery,
  sensorRadiusForBattery, batteryIsLow, laserArmed, armedLaserCells,
  spikeOutcome, findSpike, findChargeCell, findShieldPickup,
  tickStamina, canSprint,
} from './hazards.js';
import {
  createHunter, resetHunterToSpawn, stepHunterTowardRunner, hunterDistance,
  hunterTouchesRunner, hunterTouchOutcome, resolveHunterEncounter,
  tickHunterTimers, createSentries, stepSentryPatrol, stepSentryChase,
  sentrySeesRunner, sentryConeCells, raiseSentryAlarm, tickSentryTimers, sentryTouchesRunner,
  resolveSentryEncounter, sentryTouchOutcome, resetSentryAfterTouch,
  findPad, lightPad, respawnPoint,
} from './drones.js';
import {
  computeLayout, cameraFor, drawWorld, drawPanel, drawTitleOverlay,
  drawHelpOverlay, drawCompleteOverlay, drawPausedOverlay,
} from './render.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const BASE_SEED = Number(params.get('seed') || 7) || 7;
const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const game = {
  state: 'title',
  level: 0,
  maze: null,
  layout: null,
  cam: { ox: 0, oy: 0 },
  noise: makeNoise2D(1234),
  player: { x: 0, y: 0, fx: 0, fy: 0, fromX: 0, fromY: 0, toX: 0, toY: 0, t: 1, moving: false, face: 1, dirX: 1, dirY: 0, squash: 0 },
  heldDir: null,
  path: [],
  explored: new Set(),
  trail: [],
  footprints: [],
  time: 0,
  steps: 0,
  shardsGot: 0,
  keysGot: 0,
  keysHeld: 0,
  padsLit: 0,
  chargeGot: 0,
  hits: 0,
  portalUses: 0,
  portalLock: false,
  score: 0,
  totalScore: 0,
  breakdown: null,
  best: {},
  lastGrade: 'C',
  gradePreview: 'C',
  nextIn: 0,
  message: '',
  messageT: 0,
  battery: freshBattery(),
  sensorRadius: sensorRadiusForBattery(freshBattery()),
  stamina: 100,
  sprinting: false,
  sprintHeld: false,
  sprintLatch: false,
  shield: false,
  hunter: null,
  hunterDist: Infinity,
  sentries: [],
  lastPad: null,
  lowBatteryWarned: false,
  hunterWarned: false,
  laserWasArmed: false,
  bumpCooldown: 0,
  helpOpen: false,
  settings: { reducedMotion: !!prefersReduced, highContrast: false, largeText: false },
  juice: new Juice(!!prefersReduced),
  frozen: !!SHOT,
};

function say(text) {
  game.message = text;
  game.messageT = 4;
  if (statusEl) statusEl.textContent = text; // aria-live announcer
}

// Cells barred right now: shut firewalls and armed laser gates.
function blockedSet() {
  const blocked = armedLaserCells(game.maze, game.steps);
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
  game.player = { x: s.x, y: s.y, fx: s.x, fy: s.y, fromX: s.x, fromY: s.y, toX: s.x, toY: s.y, t: 1, moving: false, face: 1, dirX: 1, dirY: 0, squash: 0 };
  game.path = [];
  game.heldDir = null;
  game.explored = new Set();
  game.trail = [{ x: s.x, y: s.y }];
  game.footprints = [];
  game.battery = freshBattery();
  game.sensorRadius = sensorRadiusForBattery(game.battery);
  game.stamina = 100;
  game.sprinting = false;
  game.sprintLatch = false;
  game.shield = false;
  game.hunter = createHunter(game.maze);
  game.hunterDist = hunterDistance(game.maze, game.hunter, s, blockedSet());
  game.sentries = createSentries(game.maze);
  game.lastPad = null;
  game.lowBatteryWarned = false;
  game.hunterWarned = false;
  game.laserWasArmed = false;
  game.bumpCooldown = 0;
  game.portalLock = false;
  reveal(s.x, s.y, game.sensorRadius);
  game.time = 0;
  game.steps = 0;
  game.shardsGot = 0;
  game.keysGot = 0;
  game.keysHeld = 0;
  game.padsLit = 0;
  game.chargeGot = 0;
  game.hits = 0;
  game.portalUses = 0;
  game.breakdown = null;
  if (!keepScore) game.score = 0;
  game.cam = cameraFor(game.maze, game.layout, { x: s.x + 0.5, y: s.y + 0.5 });
  updateGradePreview();
}

// The live grade is a projection, not a snapshot: steps already walked
function updateGradePreview() {
  if (!game.maze) return;
  let remaining = 0;
  let pos = { x: game.player.x, y: game.player.y };
  const opened = new Set(game.maze.gates.filter((g) => g.open).map((g) => g.id));
  let keysInHand = game.keysHeld;
  const shutExcept = (passId) => {
    const blocked = armedLaserCells(game.maze, game.steps);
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
    projectedSteps, game.maze.par, game.shardsGot, game.maze.shards.length, projectedTime,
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
  game.player.squash = 1; // the runner-bot squashes against the wall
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
  if (armedLaserCells(game.maze, game.steps).has(cellKey(nx, ny))) {
    bumpFeedback('Lasers armed that way — wait for the disarm.');
    return false;
  }
  const gate = game.maze.gates.find((g) => g.x === nx && g.y === ny && !g.open);
  if (gate) {
    if (game.keysHeld > 0) {
      game.keysHeld--;
      gate.open = true;
      const c = cellCenterPx(nx, ny);
      game.juice.burst(c.x, c.y, { count: 22, color: '#fb7185', speed: 130 });
      game.juice.ring(c.x, c.y, '#fda4af');
      game.juice.floatText(c.x, c.y - 18, 'FIREWALL OPEN', '#fde047');
      game.juice.shake(0.3);
      game.juice.freeze(0.06);
      sfx.gate();
      say('Firewall open. Access granted.');
    } else {
      bumpFeedback('Firewall locked. Its access key glints somewhere behind you.');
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
  p.dirX = dir.dx;
  p.dirY = dir.dy;
  if (dir.dx !== 0) p.face = dir.dx;
  return true;
}

function teleportRunner(x, y) {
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
  reveal(x, y, game.sensorRadius);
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
  if (game.sprinting) {
    game.footprints.push({ x: p.x, y: p.y, a: 0.55, rot: Math.atan2(p.dirY, p.dirX) });
    if (game.footprints.length > 90) game.footprints.shift();
  }
  if (!portalExitFor(game.maze, p.x, p.y)) game.portalLock = false;
  game.battery = drainBatteryForStep(game.battery);
  game.sensorRadius = sensorRadiusForBattery(game.battery);
  reveal(p.x, p.y, game.sensorRadius);
  const feet = cellCenterPx(p.x, p.y);
  game.juice.dust(feet.x, feet.y + game.layout.tile * 0.32);
  sfx.step();

  collectPickups();
  if (game.state !== 'playing') return; // the exit may have ended the run
  turnLasersIfNeeded();
  huntDrones();
  if (game.state === 'playing') updateGradePreview();
}

function collectPickups() {
  const p = game.player;
  const c = cellCenterPx(p.x, p.y);

  const shard = game.maze.shards.find((g) => g.x === p.x && g.y === p.y && !g.taken);
  if (shard) {
    shard.taken = true;
    game.shardsGot++;
    game.score += SHARD_SCORE;
    game.juice.burst(c.x, c.y, { count: 16, color: shard.hue === 0 ? '#22d3ee' : '#f471b5', speed: 110 });
    const recent = game.trail.slice(-7).map((t) => cellCenterPx(t.x, t.y));
    game.juice.sparkleTrail(recent, shard.hue === 0 ? '#22d3ee' : '#f471b5');
    game.juice.floatText(c.x, c.y - 16, `+${SHARD_SCORE} SHARD`, '#22d3ee');
    sfx.shard();
    say(`Data shard secured (${game.shardsGot}/${game.maze.shards.length}).`);
  }
  const key = game.maze.keys.find((k) => k.x === p.x && k.y === p.y && !k.taken);
  if (key) {
    key.taken = true;
    game.keysGot++;
    game.keysHeld++;
    game.score += KEY_SCORE;
    game.juice.burst(c.x, c.y, { count: 18, color: '#fde047', speed: 120 });
    game.juice.floatText(c.x, c.y - 16, `+${KEY_SCORE} KEY`, '#fde047');
    sfx.key();
    say('Access key acquired. Now find the firewall.');
  }
  const charge = findChargeCell(game.maze, p.x, p.y);
  if (charge) {
    charge.taken = true;
    game.chargeGot++;
    game.battery = refillBattery(game.battery);
    game.sensorRadius = sensorRadiusForBattery(game.battery);
    game.score += CHARGE_SCORE;
    game.juice.burst(c.x, c.y, { count: 14, color: '#fbbf24', speed: 90 });
    game.juice.floatText(c.x, c.y - 16, '+CHARGE', '#fbbf24');
    sfx.charge();
    say('Charge cell absorbed. Sensors restored.');
  }
  const shieldPickup = findShieldPickup(game.maze, p.x, p.y);
  if (shieldPickup) {
    shieldPickup.taken = true;
    game.shield = true;
    game.juice.ring(c.x, c.y, '#38bdf8');
    game.juice.floatText(c.x, c.y - 16, 'SHIELD', '#38bdf8');
    sfx.shield();
    say('Shield cell on. It will absorb one hit.');
  }
  const pad = findPad(game.maze, p.x, p.y);
  if (pad && lightPad(pad)) {
    game.lastPad = pad;
    game.padsLit++;
    game.score += PAD_SCORE;
    reveal(pad.x, pad.y, 2.6);
    game.juice.burst(c.x, c.y - 8, { count: 16, color: '#fbbf24', speed: 100 });
    game.juice.floatText(c.x, c.y - 20, `+${PAD_SCORE} PAD LIT`, '#fbbf24');
    sfx.pad();
    say('Charge pad lit — a safe respawn the drones cannot cross.');
  }
  const spike = findSpike(game.maze, p.x, p.y);
  if (spike) {
    spike.spent = true;
    const outcome = spikeOutcome(game.shield);
    game.hits++;
    if (outcome.shieldSpent) {
      game.shield = false;
      game.juice.burst(c.x, c.y, { count: 18, color: '#38bdf8', speed: 120 });
      game.juice.floatText(c.x, c.y - 16, 'SHIELD POP', '#38bdf8');
      sfx.shieldPop();
      say('Your shield pops the spike trap harmlessly.');
    } else {
      game.time += outcome.penalty;
      game.juice.floatText(c.x, c.y - 16, `-${outcome.penalty}s SPIKES`, '#ff4d6d');
      game.juice.shake(0.35);
      game.juice.freeze(0.05);
      sfx.spike();
      say(`Spike trap! -${outcome.penalty} seconds, and you bounce back.`);
      teleportRunner(p.fromX, p.fromY);
      return;
    }
  }
  // Portals: step on a ring, exit its twin. The lock stops the exit
  // ring from bouncing the runner straight back until they step off.
  const portalExit = portalExitFor(game.maze, p.x, p.y);
  if (portalExit && !game.portalLock) {
    game.portalLock = true;
    game.portalUses++;
    const exitPx = cellCenterPx(portalExit.x, portalExit.y);
    game.juice.ring(c.x, c.y, '#22d3ee');
    game.juice.ring(exitPx.x, exitPx.y, '#f471b5');
    game.juice.burst(exitPx.x, exitPx.y, { count: 18, color: '#a5f3fc', speed: 120 });
    game.juice.floatText(exitPx.x, exitPx.y - 18, 'PORTAL', '#a5f3fc');
    sfx.portal();
    say('Portal jump! The shortcut pays a bonus at the clear screen.');
    teleportRunner(portalExit.x, portalExit.y);
    return;
  }
  if (p.x === game.maze.exit.x && p.y === game.maze.exit.y) completeLevel();
}

function turnLasersIfNeeded() {
  const armed = laserArmed(game.steps);
  if (armed === game.laserWasArmed) return;
  game.laserWasArmed = armed;
  if (game.maze.laserCells.length === 0) return;
  game.path = []; // a route through the laser corridors may have just armed
  sfx.laser();
  say(armed ? 'Laser gates armed. Re-route or wait.' : 'Lasers disarmed. The corridors open.');
}

// Drones move one cell per two runner steps. If the runner steps onto
function huntDrones() {
  huntHunter();
  if (game.state !== 'playing') return;
  for (const sentry of game.sentries) {
    huntSentry(sentry);
    if (game.state !== 'playing') return;
  }
}

function huntHunter() {
  const hunter = game.hunter;
  if (!hunter || !hunter.active) return;
  tickHunterTimers(hunter);
  if (hunterTouchesRunner(hunter, game.player)) {
    const encounter = resolveHunterEncounter(game.maze, hunter, game.player, blockedSet());
    if (encounter === 'slipped') {
      const c = cellCenterPx(game.player.x, game.player.y);
      game.juice.floatText(c.x, c.y - 16, 'SLIPPED PAST', '#ff8fa5');
      game.juice.burst(c.x, c.y, { count: 10, color: '#ff4d6d', speed: 90 });
      sfx.droneNear();
      say('You slip past the hunter — it startles aside!');
    } else {
      applyHunterTouch();
      return;
    }
  }
  hunter.stepsSinceMove++;
  if (hunter.stepsSinceMove >= 2) {
    hunter.stepsSinceMove = 0;
    stepHunterTowardRunner(game.maze, hunter, game.player, blockedSet());
  }
  game.hunterDist = hunterDistance(game.maze, hunter, game.player, blockedSet());
  if (game.hunterDist <= 3 && !game.hunterWarned) {
    game.hunterWarned = true;
    sfx.droneNear();
    say('Proximity alert — the hunter drone is close!');
  } else if (game.hunterDist > 4) {
    game.hunterWarned = false;
  }
  if (hunterTouchesRunner(hunter, game.player)) applyHunterTouch();
}

function applyHunterTouch() {
  const hunter = game.hunter;
  const c = cellCenterPx(game.player.x, game.player.y);
  const outcome = hunterTouchOutcome(game.shield);
  game.hits++;
  resetHunterToSpawn(hunter);
  hunter.graceSteps = 4;
  game.hunterDist = hunterDistance(game.maze, hunter, game.player, blockedSet());
  if (outcome.shieldSpent) {
    game.shield = false;
    game.juice.burst(c.x, c.y, { count: 22, color: '#38bdf8', speed: 140 });
    game.juice.floatText(c.x, c.y - 16, 'SHIELD POP', '#38bdf8');
    sfx.shieldPop();
    say('Your shield bursts — the hunter resets to its dock.');
  } else {
    game.time += outcome.penalty;
    game.juice.floatText(c.x, c.y - 16, `-${outcome.penalty}s HUNTER`, '#ff4d6d');
    game.juice.shake(0.5);
    game.juice.freeze(0.07);
    sfx.hunterTouch();
    const wake = respawnPoint(game.maze, game.lastPad);
    say(`Hunter catch! -${outcome.penalty} seconds. You reboot at the last charge pad.`);
    teleportRunner(wake.x, wake.y);
  }
}

function huntSentry(sentry) {
  tickSentryTimers(sentry);
  if (sentryTouchesRunner(sentry, game.player)) {
    const encounter = resolveSentryEncounter(game.maze, sentry, game.player, blockedSet());
    if (encounter === 'slipped') {
      const c = cellCenterPx(game.player.x, game.player.y);
      game.juice.floatText(c.x, c.y - 16, 'SLIPPED PAST', '#fdba74');
      game.juice.burst(c.x, c.y, { count: 10, color: '#fb923c', speed: 90 });
      sfx.droneNear();
      say('You slip past the sentry — it startles aside!');
    } else {
      applySentryTouch(sentry);
      return;
    }
  }
  if (sentry.mode === 'patrol' && sentrySeesRunner(game.maze, sentry, game.player)) {
    raiseSentryAlarm(sentry);
    sfx.sentryAlarm();
    say('Sentry alarm! Break line of sight!');
  }
  sentry.stepsSinceMove++;
  if (sentry.stepsSinceMove >= 2) {
    sentry.stepsSinceMove = 0;
    if (sentry.mode === 'alarm') stepSentryChase(game.maze, sentry, game.player, blockedSet());
    else stepSentryPatrol(sentry);
  }
  if (sentryTouchesRunner(sentry, game.player)) applySentryTouch(sentry);
}

function applySentryTouch(sentry) {
  const c = cellCenterPx(game.player.x, game.player.y);
  const outcome = sentryTouchOutcome(game.shield);
  game.hits++;
  resetSentryAfterTouch(sentry);
  if (outcome.shieldSpent) {
    game.shield = false;
    game.juice.burst(c.x, c.y, { count: 22, color: '#38bdf8', speed: 140 });
    game.juice.floatText(c.x, c.y - 16, 'SHIELD POP', '#38bdf8');
    sfx.shieldPop();
    say('Your shield bursts — the sentry powers down.');
  } else {
    game.time += outcome.penalty;
    game.juice.floatText(c.x, c.y - 16, `-${outcome.penalty}s SENTRY`, '#ff4d6d');
    game.juice.shake(0.45);
    game.juice.freeze(0.06);
    sfx.sentryCatch();
    const wake = respawnPoint(game.maze, game.lastPad);
    say(`Sentry catch! -${outcome.penalty} seconds. You reboot at the last charge pad.`);
    teleportRunner(wake.x, wake.y);
  }
}

function completeLevel() {
  game.breakdown = scoreBreakdown({
    keysGot: game.keysGot,
    padsLit: game.padsLit,
    chargeGot: game.chargeGot,
    shardsGot: game.shardsGot,
    seconds: game.time,
    steps: game.steps,
    par: game.maze.par,
    hits: game.hits,
    portalUses: game.portalUses,
  });
  game.score = game.breakdown.total;
  game.totalScore += game.score;
  game.lastGrade = escapeGrade(game.steps, game.maze.par, game.shardsGot, game.maze.shards.length, game.time);
  const prevBest = game.best[game.level];
  if (!prevBest || game.time < prevBest.time) {
    game.best[game.level] = { time: game.time, steps: game.steps };
  }
  const c = cellCenterPx(game.maze.exit.x, game.maze.exit.y);
  game.juice.ring(c.x, c.y, '#34ffa3');
  game.juice.confetti(c.x, c.y);
  game.juice.burst(c.x, c.y, { count: 24, color: '#34ffa3', speed: 160, ttl: 0.9 });
  game.juice.floatText(c.x, c.y < 76 ? c.y + 36 : c.y - 26, `+${game.breakdown.total} TOTAL`, '#34ffa3');
  game.juice.shake(0.18);
  game.juice.freeze(0.09);
  sfx.win();
  sfx.stamp();
  game.state = game.level >= LEVELS.length - 1 ? 'victory' : 'complete';
  game.nextIn = 3.4;
  say(game.state === 'victory' ? 'Mainframe escaped. Every sector charted.' : `Sector clear — escape grade ${game.lastGrade}, score ${game.breakdown.total}!`);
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
  say(`Sector ${game.level + 1}. The exit glows somewhere ahead.`);
}

function update(dt) {
  const frozenWorld = game.juice.update(dt);
  if (game.messageT > 0) {
    game.messageT -= dt;
    if (game.messageT <= 0) game.message = '';
  }
  if (frozenWorld || game.frozen || game.helpOpen) return;
  game.bumpCooldown = Math.max(0, game.bumpCooldown - dt);
  game.player.squash = Math.max(0, game.player.squash - dt * 6);
  for (const fp of game.footprints) fp.a -= dt * 0.22;
  game.footprints = game.footprints.filter((fp) => fp.a > 0.02);

  if (game.state === 'playing') {
    game.time += dt;
    game.battery = drainBatteryForTime(game.battery, dt);
    game.sensorRadius = sensorRadiusForBattery(game.battery);
    if (batteryIsLow(game.battery) && !game.lowBatteryWarned) {
      game.lowBatteryWarned = true;
      sfx.lowBattery();
      say('Battery low — sensors shrinking. Find a charge cell!');
    } else if (game.battery > BATTERY_LOW + 15) {
      game.lowBatteryWarned = false;
    }
    const p = game.player;
    const wantSprint = (game.sprintHeld || game.sprintLatch) && canSprint(game.stamina);
    const wasSprinting = game.sprinting;
    game.sprinting = wantSprint && p.moving;
    if (game.sprinting && !wasSprinting) sfx.dash();
    game.stamina = tickStamina(game.stamina, game.sprinting, dt);
    if (p.moving) {
      p.t += (dt * 1000) / (game.sprinting ? SPRINT_STEP_MS : STEP_MS);
      if (game.sprinting) {
        const c = cellCenterPx(p.fx, p.fy);
        game.juice.dashTrail(c.x, c.y, p.dirX, p.dirY, '#67e8f9');
      }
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
    const glide = clamp(dt * 6, 0, 1);
    if (game.hunter && game.hunter.active) {
      game.hunter.fx = lerp(game.hunter.fx, game.hunter.x, glide);
      game.hunter.fy = lerp(game.hunter.fy, game.hunter.y, glide);
    }
    for (const sentry of game.sentries) {
      sentry.fx = lerp(sentry.fx, sentry.x, glide);
      sentry.fy = lerp(sentry.fy, sentry.y, glide);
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
  else if (game.helpOpen) drawHelpOverlay(ctx, game);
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
  if (game.helpOpen) {
    game.helpOpen = false;
    return;
  }
  if (game.state === 'title') {
    game.state = 'playing';
    sfx.start();
    say('Follow the green glow. Your schematic traces as you scan.');
  } else if (game.state === 'complete') {
    advanceLevel();
  } else if (game.state === 'victory') {
    game.totalScore = 0;
    startLevel(0, false);
    game.state = 'playing';
  }
}

// Accessibility toggles, shared by keys and the on-screen buttons.
const toggleButtons = {};
function syncToggleButtons() {
  if (toggleButtons.contrast) toggleButtons.contrast.setAttribute('aria-pressed', String(game.settings.highContrast));
  if (toggleButtons.motion) toggleButtons.motion.setAttribute('aria-pressed', String(game.settings.reducedMotion));
  if (toggleButtons.text) toggleButtons.text.setAttribute('aria-pressed', String(game.settings.largeText));
  if (toggleButtons.help) toggleButtons.help.setAttribute('aria-pressed', String(game.helpOpen));
}
function toggleContrast() {
  game.settings.highContrast = !game.settings.highContrast;
  syncToggleButtons();
  say(game.settings.highContrast ? 'High contrast on.' : 'High contrast off.');
}
function toggleMotion() {
  game.settings.reducedMotion = !game.settings.reducedMotion;
  game.juice.setReduced(game.settings.reducedMotion);
  syncToggleButtons();
  say(game.settings.reducedMotion ? 'Reduced motion on.' : 'Reduced motion off.');
}
function toggleText() {
  game.settings.largeText = !game.settings.largeText;
  syncToggleButtons();
  say(game.settings.largeText ? 'Large text on.' : 'Large text off.');
}
function toggleHelp() {
  if (game.state === 'title') return; // the title already shows the card
  game.helpOpen = !game.helpOpen;
  syncToggleButtons();
  say(game.helpOpen ? 'Help open. Press H to close.' : 'Help closed.');
}

let lastTap = { code: null, at: 0 };
window.addEventListener('keydown', (ev) => {
  if (KEY_DIRS[ev.code] || ev.code === 'Space') ev.preventDefault();
  ensureAudio();
  startMusic();
  if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') {
    game.sprintHeld = true;
    return;
  }
  if (ev.code === 'Enter' || ev.code === 'Space') {
    beginRun();
    return;
  }
  if (ev.code === 'KeyH') { toggleHelp(); return; }
  if (ev.code === 'KeyC') { toggleContrast(); return; }
  if (ev.code === 'KeyT') { toggleText(); return; }
  if (ev.code === 'KeyV') { toggleMotion(); return; }
  if (ev.code === 'KeyM') {
    const on = toggleMusic();
    say(on ? 'Music on — the mainframe hums.' : 'Music off.');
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
    game.helpOpen = false;
    say('Back to the boot pad. The schematic is blank again.');
    return;
  }
  if (ev.code === 'KeyP') {
    if (game.state === 'playing') game.state = 'paused';
    else if (game.state === 'paused') game.state = 'playing';
    return;
  }
  const dir = KEY_DIRS[ev.code];
  if (dir && game.state === 'playing' && !game.helpOpen) {
    // Double-tap a direction to latch the sprint dash until released.
    const nowMs = performance.now();
    if (lastTap.code === ev.code && nowMs - lastTap.at < 280) game.sprintLatch = true;
    lastTap = { code: ev.code, at: nowMs };
    game.heldDir = dir;
    game.path = [];
    tryStep(dir);
  }
});

window.addEventListener('keyup', (ev) => {
  if (ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') game.sprintHeld = false;
  if (KEY_DIRS[ev.code] && game.heldDir === KEY_DIRS[ev.code]) {
    game.heldDir = null;
    game.sprintLatch = false;
  }
});

canvas.addEventListener('pointerdown', (ev) => {
  ensureAudio();
  startMusic();
  const rect = canvas.getBoundingClientRect();
  const mx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
  const my = ((ev.clientY - rect.top) / rect.height) * canvas.height;
  if (game.state !== 'playing' || game.helpOpen) {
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
    say(`Path found: ${path.length - 1} steps. Mind the battery.`);
  } else if (path) {
    say('Already there.');
  } else {
    say('No open route there — a firewall or laser may bar it.');
    sfx.locked();
  }
});

// On-screen accessibility + sprint buttons (DOM, keyboard-focusable).
function wireButtons() {
  const grab = (id) => document.getElementById(id);
  toggleButtons.help = grab('btn-help');
  toggleButtons.contrast = grab('btn-contrast');
  toggleButtons.motion = grab('btn-motion');
  toggleButtons.text = grab('btn-text');
  const sprintBtn = grab('btn-sprint');
  if (toggleButtons.help) toggleButtons.help.addEventListener('click', () => { ensureAudio(); toggleHelp(); });
  if (toggleButtons.contrast) toggleButtons.contrast.addEventListener('click', () => { ensureAudio(); toggleContrast(); });
  if (toggleButtons.motion) toggleButtons.motion.addEventListener('click', () => { ensureAudio(); toggleMotion(); });
  if (toggleButtons.text) toggleButtons.text.addEventListener('click', () => { ensureAudio(); toggleText(); });
  if (sprintBtn) {
    sprintBtn.addEventListener('pointerdown', (ev) => { ev.preventDefault(); ensureAudio(); game.sprintHeld = true; });
    sprintBtn.addEventListener('pointerup', () => { game.sprintHeld = false; });
    sprintBtn.addEventListener('pointerleave', () => { game.sprintHeld = false; });
  }
  syncToggleButtons();
}
wireButtons();

// --- Screenshot staging ----------------------------------------------------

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
    // A short spur every few junctions so the schematic shows scanned branches.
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
  const prev = route[Math.max(0, targetIdx - 1)];
  game.player.x = pos.x;
  game.player.y = pos.y;
  game.player.fx = pos.x;
  game.player.fy = pos.y;
  game.player.fromX = pos.x;
  game.player.fromY = pos.y;
  game.player.dirX = Math.sign(pos.x - prev.x) || 1;
  game.player.dirY = Math.sign(pos.y - prev.y);
  game.player.face = game.player.dirX || 1;
  game.steps = targetIdx + (o.extraSteps || 0);
  if (o.armLasers) {
    while (!laserArmed(game.steps)) game.steps++;
  }
  game.laserWasArmed = laserArmed(game.steps);
  game.time = o.time || 0;

  // Collect the shards nearest the staged route: the walk detoured for
  // them, so their cells join the traced schematic too.
  const walked = route.slice(0, targetIdx + 1);
  const byRoute = game.maze.shards
    .map((shard) => ({
      shard,
      d: Math.min(...walked.map((c) => Math.abs(c.x - shard.x) + Math.abs(c.y - shard.y))),
    }))
    .sort((a, b) => a.d - b.d);
  let got = 0;
  for (const { shard } of byRoute) {
    if (got >= (o.shards || 0)) break;
    shard.taken = true;
    reveal(shard.x, shard.y, 1.6);
    got++;
  }
  game.shardsGot = got;
  game.score = got * SHARD_SCORE + (o.scoreBonus || 0);

  // Pads the route has passed stand lit, with the last one as respawn.
  let litCount = 0;
  for (const pad of game.maze.pads) {
    const ti = route.findIndex((c) => c.x === pad.x && c.y === pad.y);
    if (ti >= 0 && ti <= targetIdx && litCount < (o.lightPads ?? 99)) {
      pad.lit = true;
      game.lastPad = pad;
      game.padsLit++;
      reveal(pad.x, pad.y, 2.6);
      litCount++;
      game.score += PAD_SCORE;
    }
  }
  if (o.takeKey) {
    const key = game.maze.keys[0];
    if (key) {
      key.taken = true;
      game.keysGot = 1;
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
  // Charge cells the route has passed were absorbed along the way.
  for (const cell of game.maze.chargeCells) {
    if (!cell.onRoute) continue;
    const fi = route.findIndex((c) => c.x === cell.x && c.y === cell.y);
    if (fi >= 0 && fi < targetIdx) {
      cell.taken = true;
      game.chargeGot++;
      game.score += CHARGE_SCORE;
    }
  }
  game.battery = o.battery ?? clamp(100 - game.steps * 0.55, 34, 88);
  game.sensorRadius = sensorRadiusForBattery(game.battery);
  game.portalUses = o.portalUses || 0;
  game.hits = o.hits || 0;
  if (o.revealTo) stageRevealTo(o.revealTo);
  // Portals the runner has scanned glow on the board and the map.
  for (const portal of game.maze.portals || []) reveal(portal.x, portal.y, 1.4);
  if (game.hunter && game.hunter.active) {
    if (o.hunterBehind) {
      // A few route cells back, but not folded on top of the runner:
      let behind = route[Math.max(0, targetIdx - o.hunterBehind)];
      let bestScore = -Infinity;
      for (let back = 2; back <= 9 && targetIdx - back >= 0; back++) {
        const cand = route[targetIdx - back];
        const d = Math.abs(cand.x - pos.x) + Math.abs(cand.y - pos.y);
        const score = d >= 2 && d <= 5 ? 10 - Math.abs(d - 3) : -d;
        if (score > bestScore) {
          bestScore = score;
          behind = cand;
        }
      }
      game.hunter.x = behind.x;
      game.hunter.y = behind.y;
      game.hunter.fx = behind.x;
      game.hunter.fy = behind.y;
      reveal(behind.x, behind.y, 2);
    }
    game.hunterDist = hunterDistance(game.maze, game.hunter, game.player, blockedSet());
  }
  if (o.stageSentry && game.sentries.length > 0) {
    // Park the first sentry where its vision cone shows best: try
    const sentry = game.sentries[0];
    let best = null;
    let bestScore = -Infinity;
    sentry.cells.forEach((c, i) => {
      for (const dir of [1, -1]) {
        const nextCell = sentry.cells[i + dir];
        if (!nextCell) continue;
        const trial = {
          x: c.x, y: c.y,
          facing: { dx: Math.sign(nextCell.x - c.x), dy: Math.sign(nextCell.y - c.y) },
        };
        const cone = sentryConeCells(game.maze, trial);
        if (cone.some((cc) => cc.x === pos.x && cc.y === pos.y)) continue;
        const d = Math.abs(c.x - pos.x) + Math.abs(c.y - pos.y);
        if (d < 3) continue;
        // Keep the sentry off the frame's edge rows so its body and
        const edgePenalty = (c.y <= 0 || c.y >= game.maze.rows - 1 || c.x <= 0 || c.x >= game.maze.cols - 1) ? 60 : 0;
        const coneNear = cone.length ? Math.min(...cone.map((cc) => Math.abs(cc.x - pos.x) + Math.abs(cc.y - pos.y))) : 99;
        const score = cone.length * 10 - d - coneNear * 3 - edgePenalty;
        if (score > bestScore) {
          bestScore = score;
          best = { idx: i, dir, facing: trial.facing };
        }
      }
    });
    if (best) {
      sentry.idx = best.idx;
      sentry.dir = best.dir;
      sentry.x = sentry.cells[best.idx].x;
      sentry.y = sentry.cells[best.idx].y;
      sentry.fx = sentry.x;
      sentry.fy = sentry.y;
      sentry.facing = best.facing;
      reveal(sentry.x, sentry.y, 2.6);
    }
  }
  if (o.sprint) {
    // Mid-dash: stamina part-spent, footprints and trail behind.
    game.sprinting = true;
    game.stamina = 62;
    game.footprints = [];
    for (let i = Math.max(1, targetIdx - 8); i <= targetIdx; i++) {
      const c = route[i];
      const pc = route[i - 1];
      game.footprints.push({
        x: c.x, y: c.y,
        a: 0.16 + 0.05 * (i - (targetIdx - 8)),
        rot: Math.atan2(c.y - pc.y, c.x - pc.x),
      });
    }
  }
  game.cam = cameraFor(game.maze, game.layout, { x: pos.x + 0.5, y: pos.y + 0.5 });
}

function stageShot(name) {
  if (name === 'start') {
    // Cover: sector 3 mid-dash — portal pair glowing, sentry cone out,
    startLevel(2, false);
    const patrol = game.maze.sentryPatrols[0];
    let coverIdx = Math.floor(game.maze.route.length * 0.55);
    if (patrol) {
      const cx = patrol.cells.reduce((a, c) => a + c.x, 0) / patrol.cells.length;
      const cy = patrol.cells.reduce((a, c) => a + c.y, 0) / patrol.cells.length;
      let bestScore = Infinity;
      game.maze.route.forEach((c, i) => {
        if (i < game.maze.route.length * 0.3 || i > game.maze.route.length * 0.75) return;
        const d = Math.abs(c.x - cx) + Math.abs(c.y - cy);
        if (d >= 4 && d < bestScore) {
          bestScore = d;
          coverIdx = i;
        }
      });
    }
    stageWalkTo(coverIdx, {
      time: 47.2, shards: 3, extraSteps: 8, takeKey: true, openGates: 1,
      battery: 64, revealTo: 0.7, sprint: true, stageSentry: true, portalUses: 1,
    });
    game.state = 'playing';
    const c = cellCenterPx(game.player.x, game.player.y);
    game.juice.burst(c.x, c.y, { count: 28, color: '#22d3ee', speed: 125 });
    // Dash trail strung along the last cells of the run, mid-sprint.
    const route = game.maze.route;
    const tIdx = route.findIndex((r) => r.x === game.player.x && r.y === game.player.y);
    for (let i = Math.max(1, tIdx - 4); i <= tIdx; i++) {
      const pc = cellCenterPx(route[i].x, route[i].y);
      const pp = route[i - 1];
      game.juice.dashTrail(pc.x, pc.y, Math.sign(route[i].x - pp.x), Math.sign(route[i].y - pp.y), '#67e8f9');
    }
    game.juice.floatText(c.x, c.y - 20, `+${SHARD_SCORE} SHARD`, '#22d3ee');
    say('Firewall open. The exit light is closer now.');
  } else if (name === 'play') {
    // Sector 2: access key in hand, lit pad behind, firewall ahead,
    // shield cell on, portal pair scanned.
    startLevel(1, false);
    const gate = game.maze.gates[0];
    const gateIdx = game.maze.route.findIndex((c) => c.x === gate.x && c.y === gate.y);
    stageWalkTo(Math.max(6, gateIdx - 3), {
      time: 58.4, shards: 3, extraSteps: 6, takeKey: true, shield: true, battery: 72,
    });
    game.state = 'playing';
    say('Access key in hand. The firewall is just ahead.');
  } else if (name === 'deep') {
    // Sector 4: lasers armed, hunter two cells back, battery guttering.
    startLevel(3, false);
    const route = game.maze.route;
    let nearIdx = Math.floor(route.length * 0.6);
    let bestDist = Infinity;
    route.forEach((c, i) => {
      for (const t of game.maze.laserCells) {
        const d = Math.abs(c.x - t.x) + Math.abs(c.y - t.y);
        if (d < bestDist && i > route.length * 0.3) {
          bestDist = d;
          nearIdx = i;
        }
      }
    });
    stageWalkTo(nearIdx, {
      time: 134.6, shards: 5, extraSteps: 5, takeKey: true, openGates: 1,
      battery: 17, armLasers: true, hunterBehind: 2, stageSentry: true,
    });
    game.state = 'playing';
    say('Battery low — sensors shrinking. Find a charge cell!');
  } else if (name === 'end') {
    // Sector 3 clear: itemized breakdown, S grade stamp, confetti.
    startLevel(2, false);
    stageWalkTo(game.maze.route.length - 2, {
      shards: 6, takeKey: true, openGates: 1, battery: 41, portalUses: 2, hits: 0,
    });
    game.player.x = game.maze.exit.x;
    game.player.y = game.maze.exit.y;
    game.player.fx = game.maze.exit.x;
    game.player.fy = game.maze.exit.y;
    game.trail.push({ x: game.maze.exit.x, y: game.maze.exit.y });
    reveal(game.maze.exit.x, game.maze.exit.y, 3.35);
    game.steps = Math.round(game.maze.par * 1.02);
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
