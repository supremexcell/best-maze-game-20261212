// NEON CIRCUIT hazards and tools: battery charge, spike traps, laser

import {
  BATTERY_MAX, BATTERY_PER_STEP, BATTERY_PER_SECOND, BATTERY_LOW, CHARGE_REFILL,
  SENSOR_RADIUS, LASER_HALF_PERIOD, SPIKE_PENALTY,
  STAMINA_MAX, STAMINA_DRAIN_PER_SECOND, STAMINA_REGEN_PER_SECOND,
} from './config.js';
import { clamp } from './random.js';


export function freshBattery() {
  return BATTERY_MAX;
}

export function drainBatteryForStep(battery, scale = 1) {
  return clamp(battery - BATTERY_PER_STEP * scale, 0, BATTERY_MAX);
}

export function drainBatteryForTime(battery, dt, scale = 1) {
  return clamp(battery - BATTERY_PER_SECOND * scale * dt, 0, BATTERY_MAX);
}

export function refillBattery(battery) {
  return clamp(battery + CHARGE_REFILL, 0, BATTERY_MAX);
}

export function batteryIsLow(battery) {
  return battery <= BATTERY_LOW;
}

export function sensorRadiusForBattery(battery, sensorScale = 1) {
  const frac = clamp(battery / BATTERY_MAX, 0, 1);
  return 1 + (SENSOR_RADIUS * sensorScale - 1) * Math.pow(frac, 0.65);
}

export function simulateBatteryOnRoute(route, chargeCells, secondsPerStep, scale = 1) {
  const chargeAt = new Set(chargeCells.map((f) => `${f.x},${f.y}`));
  let battery = BATTERY_MAX;
  let lowest = battery;
  for (let i = 1; i < route.length; i++) {
    battery = drainBatteryForStep(battery, scale);
    battery = drainBatteryForTime(battery, secondsPerStep, scale);
    lowest = Math.min(lowest, battery);
    const cell = route[i];
    if (chargeAt.has(`${cell.x},${cell.y}`)) battery = refillBattery(battery);
  }
  return { lowest, endBattery: battery, completes: lowest > 0 };
}


export function tickStamina(stamina, sprinting, dt) {
  if (sprinting) return clamp(stamina - STAMINA_DRAIN_PER_SECOND * dt, 0, STAMINA_MAX);
  return clamp(stamina + STAMINA_REGEN_PER_SECOND * dt, 0, STAMINA_MAX);
}

export function canSprint(stamina) {
  return stamina > 1;
}


export function laserArmed(steps, half = LASER_HALF_PERIOD) {
  return Math.floor(steps / half) % 2 === 1;
}

export function stepsToLaserChange(steps, half = LASER_HALF_PERIOD) {
  return half - (steps % half);
}

export function armedLaserCells(maze, steps, half = LASER_HALF_PERIOD) {
  const blocked = new Set();
  if (!laserArmed(steps, half)) return blocked;
  for (const cell of maze.laserCells || []) blocked.add(`${cell.x},${cell.y}`);
  return blocked;
}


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
