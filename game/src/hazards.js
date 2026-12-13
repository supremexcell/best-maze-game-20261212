// NEON CIRCUIT hazards and tools: battery charge, spike traps, laser

import {
  BATTERY_MAX, BATTERY_PER_STEP, BATTERY_PER_SECOND, BATTERY_LOW, CHARGE_REFILL,
  SENSOR_RADIUS, LASER_HALF_PERIOD, SPIKE_PENALTY,
  STAMINA_MAX, STAMINA_DRAIN_PER_SECOND, STAMINA_REGEN_PER_SECOND,
} from './config.js';
import { clamp } from './random.js';

// --- Battery charge --------------------------------------------------------

export function freshBattery() {
  return BATTERY_MAX;
}

// One walked cell burns a fixed sip; standing still burns slowly too, so
// dithering in a dead end is never free.
export function drainBatteryForStep(battery) {
  return clamp(battery - BATTERY_PER_STEP, 0, BATTERY_MAX);
}

export function drainBatteryForTime(battery, dt) {
  return clamp(battery - BATTERY_PER_SECOND * dt, 0, BATTERY_MAX);
}

export function refillBattery(battery) {
  return clamp(battery + CHARGE_REFILL, 0, BATTERY_MAX);
}

export function batteryIsLow(battery) {
  return battery <= BATTERY_LOW;
}

// Sensor radius in cells: full sweep at full battery, guttering down to
// a single cell on empty. Empty is playable, never a hard fail.
export function sensorRadiusForBattery(battery) {
  const frac = clamp(battery / BATTERY_MAX, 0, 1);
  return 1 + (SENSOR_RADIUS - 1) * Math.pow(frac, 0.65);
}

// Simulate the battery model along a walked route: drain per step and
export function simulateBatteryOnRoute(route, chargeCells, secondsPerStep) {
  const chargeAt = new Set(chargeCells.map((f) => `${f.x},${f.y}`));
  let battery = BATTERY_MAX;
  let lowest = battery;
  for (let i = 1; i < route.length; i++) {
    battery = drainBatteryForStep(battery);
    battery = drainBatteryForTime(battery, secondsPerStep);
    lowest = Math.min(lowest, battery);
    const cell = route[i];
    if (chargeAt.has(`${cell.x},${cell.y}`)) battery = refillBattery(battery);
  }
  return { lowest, endBattery: battery, completes: lowest > 0 };
}

// --- Sprint stamina --------------------------------------------------------

// Sprinting drains stamina; walking or standing refills it. Sprint is
export function tickStamina(stamina, sprinting, dt) {
  if (sprinting) return clamp(stamina - STAMINA_DRAIN_PER_SECOND * dt, 0, STAMINA_MAX);
  return clamp(stamina + STAMINA_REGEN_PER_SECOND * dt, 0, STAMINA_MAX);
}

export function canSprint(stamina) {
  return stamina > 1;
}

// --- Laser gates -----------------------------------------------------------

// Laser state is a pure function of the step counter: disarmed for a
// stretch, armed for a stretch. The HUD counts down to the next flip.
export function laserArmed(steps) {
  return Math.floor(steps / LASER_HALF_PERIOD) % 2 === 1;
}

export function stepsToLaserChange(steps) {
  return LASER_HALF_PERIOD - (steps % LASER_HALF_PERIOD);
}

// Cells the lasers currently bar. Armed laser cells join the blocked
export function armedLaserCells(maze, steps) {
  const blocked = new Set();
  if (!laserArmed(steps)) return blocked;
  for (const cell of maze.laserCells || []) blocked.add(`${cell.x},${cell.y}`);
  return blocked;
}

// --- Spike traps and the shield cell ---------------------------------------

// Stepping on a spike trap: the shield cell pops it harmlessly,
export function spikeOutcome(hasShield) {
  if (hasShield) return { penalty: 0, bounceBack: false, shieldSpent: true };
  return { penalty: SPIKE_PENALTY, bounceBack: true, shieldSpent: false };
}

export function findSpike(maze, x, y) {
  return (maze.spikes || []).find((s) => s.x === x && s.y === y && !s.spent) || null;
}

export function findChargeCell(maze, x, y) {
  return (maze.chargeCells || []).find((f) => f.x === x && f.y === y && !f.taken) || null;
}

export function findShieldPickup(maze, x, y) {
  const s = maze.shieldPickup;
  return s && !s.taken && s.x === x && s.y === y ? s : null;
}
