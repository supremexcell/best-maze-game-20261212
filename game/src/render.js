// All drawing for NEON CIRCUIT v4: neon sectors, HUD, mode select,

import {
  VIEW_W, VIEW_H, PANEL_X, VIEW_PAD, PALETTE, THEMES, DIFFICULTIES,
  formatTime,
} from './config.js';
import { ACHIEVEMENTS } from './modes.js';
import { cellKey } from './maze.js';
import { laserArmed, stepsToLaserChange, batteryIsLow } from './hazards.js';
import { sentryConeCells } from './drones.js';
import { clamp } from './random.js';

export function computeLayout(maze) {
  const availW = PANEL_X - VIEW_PAD * 2;
  const availH = VIEW_H - VIEW_PAD * 2;
  const fit = Math.min(availW / maze.cols, availH / maze.rows);
  const tile = Math.max(30, Math.floor(fit));
  return { tile, mazeW: maze.cols * tile, mazeH: maze.rows * tile, availW, availH };
}

export function cameraFor(maze, layout, focus) {
  const maxX = Math.max(0, layout.mazeW - layout.availW);
  const maxY = Math.max(0, layout.mazeH - layout.availH);
  const cx = clamp(focus.x * layout.tile - layout.availW / 2, 0, maxX);
  const cy = clamp(focus.y * layout.tile - layout.availH / 2, 0, maxY);
  return {
    ox: VIEW_PAD + (layout.availW - Math.min(layout.mazeW, layout.availW)) / 2 - cx,
    oy: VIEW_PAD + (layout.availH - Math.min(layout.mazeH, layout.availH)) / 2 - cy,
  };
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const r = clamp(Math.round(((n >> 16) & 255) * f), 0, 255);
  const g = clamp(Math.round(((n >> 8) & 255) * f), 0, 255);
  const b = clamp(Math.round((n & 255) * f), 0, 255);
  return `rgb(${r},${g},${b})`;
}

function fontScale(game) {
  return game.settings && game.settings.largeText ? 1.28 : 1;
}

export function drawWorld(ctx, game, now) {
  const { maze, layout, cam, noise } = game;
  const tile = layout.tile;
  const P = PALETTE;
  const theme = THEMES[game.level];
  const hc = game.settings && game.settings.highContrast;
  const lightR = game.sensorRadius; // cells, shrinks as the battery drains

  ctx.fillStyle = hc ? '#000000' : theme.bgDeep;
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  ctx.strokeStyle = hc ? 'rgba(255,255,255,0.05)' : 'rgba(103,232,249,0.05)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx < PANEL_X; gx += 44) {
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, VIEW_H); ctx.stroke();
  }
  for (let gy = 0; gy < VIEW_H; gy += 44) {
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(PANEL_X, gy); ctx.stroke();
  }

  const shake = game.juice.shakeOffset();
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, PANEL_X, VIEW_H);
  ctx.clip();
  ctx.translate(shake.x, shake.y);

  const px = (cx) => cam.ox + cx * tile;
  const py = (cy) => cam.oy + cy * tile;
  const playerPx = { x: px(game.player.fx) + tile / 2, y: py(game.player.fy) + tile / 2 };

  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const explored = game.explored.has(cellKey(x, y));
      const n = noise(x * 0.55, y * 0.55) * 0.5 + noise(x * 1.7 + 9, y * 1.7) * 0.28;
      const base = (x + y) % 2 === 0 ? theme.floorA : theme.floorB;
      ctx.fillStyle = hc
        ? shade(base, explored ? 2.6 : 1.7)
        : shade(base, explored ? 1.85 + n * 0.3 : 1.2);
      ctx.fillRect(px(x), py(y), tile + 1, tile + 1);
      if (explored) {
        drawCircuitTrace(ctx, px(x), py(y), tile, theme, noise, x, y, hc);
      }
    }
  }

  if (game.footprints) {
    for (const fp of game.footprints) {
      ctx.globalAlpha = clamp(fp.a, 0, 0.75);
      ctx.fillStyle = theme.accent;
      ctx.beginPath();
      ctx.ellipse(px(fp.x) + tile / 2, py(fp.y) + tile / 2, tile * 0.2, tile * 0.11, fp.rot || 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 1.6;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(px(maze.start.x) + 3, py(maze.start.y) + 3, tile - 6, tile - 6);
  ctx.setLineDash([]);
  ctx.fillStyle = theme.accentSoft;
  ctx.font = `700 ${Math.max(9, tile * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('START', px(maze.start.x) + tile / 2, py(maze.start.y) + tile * 0.62);

  drawExit(ctx, game, px(maze.exit.x) + tile / 2, py(maze.exit.y) + tile / 2, tile, now);

  for (const portal of maze.portals || []) {
    if (portal.end !== 0) continue;
    const pair = maze.portals.find((q) => q.pair === portal.pair && q.end === 1);
    if (!pair) continue;
    if (!game.explored.has(cellKey(portal.x, portal.y)) || !game.explored.has(cellKey(pair.x, pair.y))) continue;
    ctx.strokeStyle = portal.pair === 0 ? 'rgba(34,211,238,0.35)' : 'rgba(244,113,181,0.35)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(px(portal.x) + tile / 2, py(portal.y) + tile / 2);
    ctx.lineTo(px(pair.x) + tile / 2, py(pair.y) + tile / 2);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  for (const portal of maze.portals || []) {
    if (!game.explored.has(cellKey(portal.x, portal.y))) continue;
    drawPortal(ctx, px(portal.x) + tile / 2, py(portal.y) + tile / 2, tile, portal, now);
  }

  for (const cell of maze.chargeCells) {
    if (cell.taken || !game.explored.has(cellKey(cell.x, cell.y))) continue;
    drawChargeCell(ctx, px(cell.x) + tile / 2, py(cell.y) + tile / 2, tile, now);
  }
  for (const pad of maze.pads) {
    if (!game.explored.has(cellKey(pad.x, pad.y))) continue;
    drawPad(ctx, px(pad.x) + tile / 2, py(pad.y) + tile / 2, tile, pad, now);
  }
  for (const spike of maze.spikes) {
    if (spike.spent || !game.explored.has(cellKey(spike.x, spike.y))) continue;
    drawSpike(ctx, px(spike.x) + tile / 2, py(spike.y) + tile / 2, tile, now);
  }
  for (const shard of maze.shards) {
    if (shard.taken || !game.explored.has(cellKey(shard.x, shard.y))) continue;
    drawShard(ctx, px(shard.x) + tile / 2, py(shard.y) + tile / 2, tile, shard.hue, now);
  }
  for (const key of maze.keys) {
    if (key.taken || !game.explored.has(cellKey(key.x, key.y))) continue;
    drawKey(ctx, px(key.x) + tile / 2, py(key.y) + tile / 2, tile, now);
  }
  if (maze.shieldPickup && !maze.shieldPickup.taken
    && game.explored.has(cellKey(maze.shieldPickup.x, maze.shieldPickup.y))) {
    drawShieldPickup(ctx, px(maze.shieldPickup.x) + tile / 2, py(maze.shieldPickup.y) + tile / 2, tile, now);
  }
  for (const gate of maze.gates) {
    if (!game.explored.has(cellKey(gate.x, gate.y))) continue;
    drawFirewall(ctx, px(gate.x), py(gate.y), tile, gate, now);
  }

  if (game.path && game.path.length > 0) {
    ctx.fillStyle = theme.accent;
    game.path.forEach((step, i) => {
      const a = 0.85 - i * 0.05;
      if (a <= 0.12) return;
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.arc(px(step.x) + tile / 2, py(step.y) + tile / 2, Math.max(2.5, tile * 0.09), 0, Math.PI * 2);
      ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  drawWalls(ctx, game, px, py, tile);
  drawSentryCones(ctx, game, px, py, tile);
  drawLabels(ctx, game, px, py, tile);
  drawLaserCells(ctx, game, px, py, tile, now);
  drawSentries(ctx, game, px, py, tile, now);
  drawHunter(ctx, game, px, py, tile, now);
  drawPlayer(ctx, game, playerPx.x, playerPx.y, tile, now);

  const lightPx = lightR * tile;
  const grad = ctx.createRadialGradient(playerPx.x, playerPx.y, tile * 0.4, playerPx.x, playerPx.y, lightPx);
  grad.addColorStop(0, 'rgba(165,243,252,0.13)');
  grad.addColorStop(0.55, 'rgba(103,232,249,0.04)');
  grad.addColorStop(1, 'rgba(2,4,10,0.20)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);

  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const dx = x - game.player.fx;
      const dy = y - game.player.fy;
      const dist = Math.hypot(dx, dy);
      if (dist <= lightR) continue;
      const explored = game.explored.has(cellKey(x, y));
      const a = explored ? clamp(0.03 + (dist - lightR) * 0.024, 0.03, 0.13) : (hc ? 0.18 : 0.26);
      ctx.fillStyle = `rgba(2,4,10,${a})`;
      ctx.fillRect(px(x), py(y), tile + 1, tile + 1);
    }
  }

  drawLaserCells(ctx, game, px, py, tile, now, true);

  const exitPx = { x: px(maze.exit.x) + tile / 2, y: py(maze.exit.y) + tile / 2 };
  const pulse = 0.5 + 0.5 * Math.sin(now * 2.4);
  const glow = ctx.createRadialGradient(exitPx.x, exitPx.y, 2, exitPx.x, exitPx.y, tile * (1.7 + pulse * 0.5));
  glow.addColorStop(0, 'rgba(52,255,163,0.36)');
  glow.addColorStop(1, 'rgba(52,255,163,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(exitPx.x - tile * 2.5, exitPx.y - tile * 2.5, tile * 5, tile * 5);
  if (exitPx.x < 0 || exitPx.x > PANEL_X || exitPx.y < 0 || exitPx.y > VIEW_H) {
    const ex = clamp(exitPx.x, 48, PANEL_X - 48);
    const ey = clamp(exitPx.y, 44, VIEW_H - 44);
    drawExitLabel(ctx, ex, ey, tile);
    ctx.fillStyle = P.exit;
    ctx.beginPath();
    ctx.arc(ex, ey + 16, 5 + pulse * 2, 0, Math.PI * 2);
    ctx.fill();
  }

  if (batteryIsLow(game.battery) && game.state === 'playing') {
    const a = 0.10 + 0.08 * Math.sin(now * 6);
    const vg = ctx.createRadialGradient(PANEL_X / 2, VIEW_H / 2, VIEW_H * 0.32, PANEL_X / 2, VIEW_H / 2, VIEW_H * 0.78);
    vg.addColorStop(0, 'rgba(255,50,80,0)');
    vg.addColorStop(1, `rgba(255,50,80,${a})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  }

  game.juice.draw(ctx);
  ctx.restore();
}

function drawCircuitTrace(ctx, x, y, tile, theme, noise, cx, cy, hc) {
  const v = noise(cx * 2.3 + 31, cy * 2.3 + 7);
  ctx.strokeStyle = hc ? 'rgba(255,255,255,0.35)' : theme.accent;
  ctx.globalAlpha = hc ? 0.5 : 0.28;
  ctx.lineWidth = Math.max(1.2, tile * 0.045);
  ctx.beginPath();
  if (v > 0) {
    ctx.moveTo(x + tile * 0.14, y + tile * 0.72);
    ctx.lineTo(x + tile * 0.52, y + tile * 0.72);
    ctx.lineTo(x + tile * 0.52, y + tile * 0.3);
  } else {
    ctx.moveTo(x + tile * 0.86, y + tile * 0.28);
    ctx.lineTo(x + tile * 0.48, y + tile * 0.28);
    ctx.lineTo(x + tile * 0.48, y + tile * 0.7);
  }
  ctx.stroke();
  ctx.globalAlpha = hc ? 0.7 : 0.5;
  ctx.fillStyle = theme.accentSoft;
  ctx.beginPath();
  ctx.arc(x + tile * 0.52, y + tile * (v > 0 ? 0.3 : 0.7), Math.max(1.4, tile * 0.05), 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;
}

function drawWalls(ctx, game, px, py, tile) {
  const { maze, noise } = game;
  const theme = THEMES[game.level];
  const hc = game.settings && game.settings.highContrast;
  const t = Math.max(5, tile * 0.20);
  const wallRect = (x, y, w, h, seedX, seedY) => {
    const n = noise(seedX * 0.9, seedY * 0.9);
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, shade(theme.wallFace, (hc ? 2.4 : 1.25) + n * 0.18));
    g.addColorStop(1, shade(theme.wallShadow, hc ? 2.2 : 1.5));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = theme.wallTop;
    ctx.globalAlpha = hc ? 1 : 0.92;
    if (w >= h) ctx.fillRect(x, y, w, Math.max(1.8, h * 0.26));
    else ctx.fillRect(x, y, Math.max(1.8, w * 0.26), h);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    if (w >= h) ctx.fillRect(x, y, w, 1.3);
    else ctx.fillRect(x, y, 1.3, h);
    ctx.globalAlpha = 1;
  };
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const c = maze.cells[y][x];
      const X = px(x);
      const Y = py(y);
      if (c.walls.n) wallRect(X - t / 2, Y - t / 2, tile + t, t, x * 2, y * 2);
      if (c.walls.w) wallRect(X - t / 2, Y - t / 2, t, tile + t, x * 2 + 1, y * 2 + 1);
      if (y === maze.rows - 1 && c.walls.s) wallRect(X - t / 2, Y + tile - t / 2, tile + t, t, x * 2, y * 2 + 2);
      if (x === maze.cols - 1 && c.walls.e) wallRect(X + tile - t / 2, Y - t / 2, t, tile + t, x * 2 + 2, y * 2);
    }
  }
}

function drawExitLabel(ctx, cx, cy, tile) {
  const P = PALETTE;
  const labelW = Math.max(50, tile * 1.2);
  const labelH = Math.max(18, tile * 0.44);
  const lx = clamp(cx - labelW / 2, 4, PANEL_X - labelW - 4);
  const ly = clamp(cy - labelH / 2, 4, VIEW_H - labelH - 4);
  ctx.fillStyle = 'rgba(2,26,16,0.85)';
  roundRect(ctx, lx, ly, labelW, labelH, 5);
  ctx.fill();
  ctx.strokeStyle = P.exit;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.fillStyle = P.exit;
  ctx.font = `800 ${Math.max(11, tile * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('EXIT', lx + labelW / 2, ly + labelH * 0.74);
}

function drawExit(ctx, game, cx, cy, tile, now) {
  const P = PALETTE;
  const pulse = 0.5 + 0.5 * Math.sin(now * 2.4);
  const r = tile * (0.42 + pulse * 0.05); // a big glowing portal ring
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = P.exit;
  ctx.lineWidth = Math.max(3.4, tile * 0.11);
  ctx.beginPath();
  ctx.arc(0, 0, r, now * 0.9, now * 0.9 + Math.PI * 1.5);
  ctx.stroke();
  ctx.strokeStyle = P.exitCore;
  ctx.lineWidth = Math.max(2, tile * 0.06);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.7, -now * 1.3, -now * 1.3 + Math.PI * 1.4);
  ctx.stroke();
  ctx.fillStyle = P.exitCore;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.24, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const labelH = Math.max(18, tile * 0.44);
  const aboveY = cy - r - labelH / 2 - 5;
  const labelY = aboveY - labelH / 2 < 6 ? cy + r + labelH / 2 + 5 : aboveY;
  drawExitLabel(ctx, cx, labelY, tile);
}

function drawPortal(ctx, cx, cy, tile, portal, now) {
  const P = PALETTE;
  const color = portal.pair === 0 ? P.portalA : P.portalB;
  const r = tile * 0.34;
  ctx.save();
  ctx.translate(cx, cy);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.62);
  glow.addColorStop(0, portal.pair === 0 ? 'rgba(34,211,238,0.4)' : 'rgba(244,113,181,0.4)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 0.62, -tile * 0.62, tile * 1.24, tile * 1.24);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, tile * 0.085);
  ctx.beginPath();
  ctx.arc(0, 0, r, now * 1.6, now * 1.6 + Math.PI * 1.45);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r, now * 1.6 + Math.PI, now * 1.6 + Math.PI * 1.45);
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawShard(ctx, cx, cy, tile, hue, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.6 + cx * 0.05) * tile * 0.05;
  const s = tile * 0.27;
  ctx.save();
  ctx.translate(cx, cy + bob);
  const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.5);
  halo.addColorStop(0, hue === 0 ? 'rgba(34,211,238,0.4)' : 'rgba(244,113,181,0.4)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(-tile * 0.5, -tile * 0.5, tile, tile);
  ctx.fillStyle = hue === 0 ? P.shard : P.shardAlt;
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.78, 0);
  ctx.lineTo(0, s);
  ctx.lineTo(-s * 0.78, 0);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.42, -s * 0.1);
  ctx.lineTo(-s * 0.1, -s * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawKey(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.2 + cy * 0.04) * tile * 0.05;
  const s = tile * 0.24;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.strokeStyle = P.key;
  ctx.lineWidth = Math.max(2.4, tile * 0.09);
  ctx.beginPath();
  ctx.arc(-s * 0.5, 0, s * 0.55, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(s * 1.15, 0);
  ctx.moveTo(s * 0.8, 0);
  ctx.lineTo(s * 0.8, s * 0.55);
  ctx.moveTo(s * 1.15, 0);
  ctx.lineTo(s * 1.15, s * 0.7);
  ctx.stroke();
  ctx.restore();
}

function drawFirewall(ctx, x, y, tile, gate, now) {
  const P = PALETTE;
  if (gate.open) {
    ctx.fillStyle = 'rgba(251,113,133,0.13)';
    ctx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
    ctx.strokeStyle = 'rgba(251,113,133,0.4)';
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(x + 3.5, y + 3.5, tile - 7, tile - 7);
    ctx.setLineDash([]);
    return;
  }
  const flick = 0.75 + 0.25 * Math.sin(now * 5 + x * 0.1);
  ctx.fillStyle = `rgba(251,113,133,${0.16 * flick})`;
  ctx.fillRect(x, y, tile, tile);
  ctx.strokeStyle = P.gate;
  ctx.lineWidth = Math.max(2, tile * 0.06);
  const bars = 4;
  for (let i = 0; i < bars; i++) {
    const bx = x + tile * (0.16 + i * 0.22);
    ctx.beginPath();
    ctx.moveTo(bx, y + tile * 0.08);
    ctx.lineTo(bx, y + tile * 0.92);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(x + tile * 0.06, y + tile * 0.5);
  ctx.lineTo(x + tile * 0.94, y + tile * 0.5);
  ctx.stroke();
  ctx.fillStyle = P.key;
  ctx.beginPath();
  ctx.arc(x + tile / 2, y + tile / 2, tile * 0.1, 0, Math.PI * 2);
  ctx.fill();
}

function drawChargeCell(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.8 + cx * 0.07) * tile * 0.04;
  const w = tile * 0.3;
  const h = tile * 0.44;
  ctx.save();
  ctx.translate(cx, cy + bob);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.55);
  glow.addColorStop(0, 'rgba(251,191,36,0.35)');
  glow.addColorStop(1, 'rgba(251,191,36,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 0.55, -tile * 0.55, tile * 1.1, tile * 1.1);
  ctx.strokeStyle = P.battery;
  ctx.lineWidth = Math.max(1.8, tile * 0.055);
  roundRect(ctx, -w / 2, -h / 2, w, h, 3);
  ctx.stroke();
  ctx.fillStyle = P.battery;
  ctx.fillRect(-w * 0.22, -h / 2 - tile * 0.07, w * 0.44, tile * 0.07);
  ctx.fillRect(-w / 2 + 2.5, -h / 2 + h * 0.3, w - 5, h * 0.62);
  ctx.restore();
}

function drawPad(ctx, cx, cy, tile, pad, now) {
  const P = PALETTE;
  const s = tile * 0.34;
  ctx.save();
  ctx.translate(cx, cy);
  if (pad.lit) {
    const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.85);
    glow.addColorStop(0, 'rgba(251,191,36,0.4)');
    glow.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-tile * 0.85, -tile * 0.85, tile * 1.7, tile * 1.7);
  }
  ctx.strokeStyle = pad.lit ? P.pad : '#64748b';
  ctx.lineWidth = Math.max(2, tile * 0.06);
  roundRect(ctx, -s, -s * 0.72, s * 2, s * 1.44, 4);
  ctx.stroke();
  ctx.fillStyle = pad.lit ? 'rgba(251,191,36,0.22)' : 'rgba(100,116,139,0.18)';
  ctx.fill();
  ctx.fillStyle = pad.lit ? P.amberSoft : '#94a3b8';
  ctx.beginPath();
  ctx.moveTo(s * 0.12, -s * 0.55);
  ctx.lineTo(-s * 0.28, s * 0.08);
  ctx.lineTo(-s * 0.02, s * 0.08);
  ctx.lineTo(-s * 0.12, s * 0.55);
  ctx.lineTo(s * 0.3, -s * 0.1);
  ctx.lineTo(s * 0.02, -s * 0.1);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawSpike(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const s = tile * 0.3;
  const pulse = 0.85 + 0.15 * Math.sin(now * 3 + cx * 0.09);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(148,163,184,0.16)';
  ctx.fillRect(-s * 1.15, -s * 1.15, s * 2.3, s * 2.3);
  ctx.fillStyle = P.spike;
  for (const [ox, oy] of [[-0.5, -0.4], [0.1, -0.55], [0.55, -0.15], [-0.15, 0.15], [0.4, 0.45], [-0.55, 0.5]]) {
    ctx.beginPath();
    ctx.moveTo(ox * s - s * 0.16, oy * s + s * 0.34);
    ctx.lineTo(ox * s, oy * s - s * 0.42 * pulse);
    ctx.lineTo(ox * s + s * 0.16, oy * s + s * 0.34);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = P.danger;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawShieldPickup(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.4 + cy * 0.06) * tile * 0.05;
  const r = tile * 0.3;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.strokeStyle = P.shield;
  ctx.lineWidth = Math.max(2, tile * 0.06);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(56,189,248,0.16)';
  ctx.fill();
  ctx.fillStyle = P.shield;
  ctx.font = `800 ${Math.max(9, tile * 0.26)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('S', 0, tile * 0.09);
  ctx.restore();
}

function drawLaserCells(ctx, game, px, py, tile, now, throughFog) {
  const { maze } = game;
  if (!maze.laserCells || maze.laserCells.length === 0) return;
  const armed = laserArmed(game.steps, game.laserHalf);
  for (const cell of maze.laserCells) {
    const X = px(cell.x);
    const Y = py(cell.y);
    ctx.globalAlpha = game.explored.has(cellKey(cell.x, cell.y)) ? 1 : 0.55;
    if (armed) {
      ctx.fillStyle = 'rgba(255,46,99,0.20)';
      ctx.fillRect(X + 1, Y + 1, tile - 2, tile - 2);
      ctx.strokeStyle = '#ff2e63';
      ctx.lineWidth = Math.max(2, tile * 0.06);
      for (let i = 0; i < 3; i++) {
        const ly = Y + tile * (0.28 + i * 0.22) + Math.sin(now * 7 + cell.x + i) * 1.2;
        ctx.beginPath();
        ctx.moveTo(X + tile * 0.06, ly);
        ctx.lineTo(X + tile * 0.94, ly);
        ctx.stroke();
      }
      ctx.fillStyle = '#ff8fab';
      ctx.fillRect(X + tile * 0.02, Y + tile * 0.14, tile * 0.07, tile * 0.72);
      ctx.fillRect(X + tile * 0.91, Y + tile * 0.14, tile * 0.07, tile * 0.72);
    } else if (!throughFog) {
      ctx.strokeStyle = 'rgba(255,46,99,0.5)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(X + 2.5, Y + 2.5, tile - 5, tile - 5);
      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,143,171,0.7)';
      ctx.fillRect(X + tile * 0.02, Y + tile * 0.14, tile * 0.07, tile * 0.72);
      ctx.fillRect(X + tile * 0.91, Y + tile * 0.14, tile * 0.07, tile * 0.72);
    }
    ctx.globalAlpha = 1;
  }
  if (throughFog) return;
  const labelled = maze.laserCells.find((c) => game.explored.has(cellKey(c.x, c.y)));
  if (labelled) {
    ctx.fillStyle = '#ffb3c6';
    ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(armed ? 'LASER' : 'laser', px(labelled.x) + tile / 2, py(labelled.y) + tile * 0.24);
  }
}

function drawLabels(ctx, game, px, py, tile) {
  const P = PALETTE;
  const label = (text, cx, cy, color) => {
    ctx.font = `800 ${Math.max(8, tile * 0.22)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(2,4,10,0.85)';
    const ly = clamp(cy, 12, VIEW_H - 6);
    ctx.strokeText(text, cx, ly);
    ctx.fillStyle = color;
    ctx.fillText(text, cx, ly);
  };
  for (const portal of game.maze.portals || []) {
    if (!game.explored.has(cellKey(portal.x, portal.y))) continue;
    label('PORTAL', px(portal.x) + tile / 2, py(portal.y) + tile * 0.52, portal.pair === 0 ? P.portalA : P.portalB);
  }
  for (const key of game.maze.keys) {
    if (key.taken || !game.explored.has(cellKey(key.x, key.y))) continue;
    label('KEY', px(key.x) + tile / 2, py(key.y) + tile * 0.5, P.key);
  }
  for (const gate of game.maze.gates) {
    if (gate.open || !game.explored.has(cellKey(gate.x, gate.y))) continue;
    label('FIREWALL', px(gate.x) + tile / 2, py(gate.y) + tile * 0.98, '#fda4af');
  }
  for (const cell of game.maze.chargeCells) {
    if (cell.taken || !game.explored.has(cellKey(cell.x, cell.y))) continue;
    label('CHARGE', px(cell.x) + tile / 2, py(cell.y) + tile * 0.5, P.amberSoft);
  }
  for (const pad of game.maze.pads) {
    if (!pad.lit || !game.explored.has(cellKey(pad.x, pad.y))) continue;
    label('PAD', px(pad.x) + tile / 2, py(pad.y) + tile * 0.54, P.amberSoft);
  }
}

function drawSentryCones(ctx, game, px, py, tile) {
  const P = PALETTE;
  for (const sentry of game.sentries || []) {
    if (sentry.mode === 'dormant') continue;
    const cone = sentryConeCells(game.maze, sentry);
    ctx.fillStyle = sentry.mode === 'alarm' ? 'rgba(255,77,109,0.45)' : 'rgba(251,146,60,0.42)';
    for (const c of cone) {
      ctx.fillRect(px(c.x) + 1.5, py(c.y) + 1.5, tile - 3, tile - 3);
    }
    ctx.strokeStyle = sentry.mode === 'alarm' ? 'rgba(255,77,109,0.95)' : 'rgba(251,146,60,0.9)';
    ctx.lineWidth = 1.4;
    for (const c of cone) ctx.strokeRect(px(c.x) + 1.5, py(c.y) + 1.5, tile - 3, tile - 3);
    if (cone.length > 0) {
      const sx = px(sentry.fx) + tile / 2;
      const sy = py(sentry.fy) + tile / 2;
      const far = cone.filter((c) => c.dist === Math.max(...cone.map((q) => q.dist)));
      ctx.lineWidth = 1.6;
      for (const c of [far[0], far[far.length - 1]]) {
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(px(c.x) + tile / 2, py(c.y) + tile / 2);
        ctx.stroke();
      }
    }
  }
}

function drawDroneBody(ctx, cx, cy, tile, now, color, core, alarm) {
  const s = tile * 0.34;
  const hover = Math.sin(now * 3.4 + cx * 0.05) * tile * 0.03;
  ctx.save();
  ctx.translate(cx, cy + hover);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.8);
  glow.addColorStop(0, alarm ? 'rgba(255,77,109,0.4)' : 'rgba(251,146,60,0.28)');
  glow.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 0.8, -tile * 0.8, tile * 1.6, tile * 1.6);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.8, tile * 0.05);
  for (const [ox, oy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(ox * s * 0.95, oy * s * 0.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ox * s * 1.05, oy * s * 1.05, s * 0.3, now * 14, now * 14 + Math.PI * 1.3);
    ctx.stroke();
  }
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.78, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2, tile * 0.055);
  ctx.stroke();
  ctx.fillStyle = alarm ? '#ff4d6d' : color;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-s * 0.08, -s * 0.08, s * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawSentries(ctx, game, px, py, tile, now) {
  const P = PALETTE;
  for (const sentry of game.sentries || []) {
    const cx = px(sentry.fx) + tile / 2;
    const cy = py(sentry.fy) + tile / 2;
    const charted = game.explored.has(cellKey(sentry.x, sentry.y));
    const dist = Math.hypot(sentry.fx - game.player.fx, sentry.fy - game.player.fy);
    if (!charted && dist > 4.5) continue;
    drawDroneBody(ctx, cx, cy, tile, now, P.sentry, '#2b1503', sentry.mode === 'alarm');
    ctx.fillStyle = sentry.mode === 'alarm' ? P.danger : P.sentry;
    ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(sentry.mode === 'alarm' ? 'ALARM!' : 'SENTRY', cx, cy + tile * 0.54);
  }
}

function drawHunter(ctx, game, px, py, tile, now) {
  const hunter = game.hunter;
  if (!hunter || !hunter.active) return;
  const dist = Math.hypot(hunter.fx - game.player.fx, hunter.fy - game.player.fy);
  const charted = game.explored.has(cellKey(hunter.x, hunter.y));
  if (!charted && dist > 4.5) return; // it hunts unseen until it is close
  const P = PALETTE;
  const cx = px(hunter.fx) + tile / 2;
  const cy = py(hunter.fy) + tile / 2;
  drawDroneBody(ctx, cx, cy, tile, now, P.hunter, P.hunterCore, dist <= 3);
  ctx.fillStyle = '#ff8fa5';
  ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('HUNTER', cx, cy + tile * 0.54);
}

function drawPlayer(ctx, game, cx, cy, tile, now) {
  const P = PALETTE;
  const p = game.player;
  const theme = THEMES[game.level];
  const moving = p.moving;
  const bob = moving ? Math.abs(Math.sin(now * 14)) * tile * 0.05 : Math.sin(now * 2) * tile * 0.015;
  const s = Math.max(tile * 0.7, 25); // the runner-bot stands big even on huge sectors
  const squash = p.squash || 0;
  ctx.save();
  ctx.translate(cx, cy - bob);
  ctx.scale(1 + squash * 0.16, 1 - squash * 0.2);
  const ringR = tile * (0.62 + 0.38 * (game.sensorRadius / 3.35)) * (1 + 0.04 * Math.sin(now * 3));
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, ringR);
  glow.addColorStop(0, 'rgba(165,243,252,0.4)');
  glow.addColorStop(1, 'rgba(165,243,252,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 1.3, -tile * 1.3, tile * 2.6, tile * 2.6);
  ctx.strokeStyle = theme.accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, ringR * 0.66, 0, Math.PI * 2);
  ctx.stroke();
  if (game.shield) {
    ctx.strokeStyle = 'rgba(56,189,248,0.9)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, -s * 0.08, s * 1.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(56,189,248,0.10)';
    ctx.fill();
  }
  if (game.sprinting) {
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.75;
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath();
      ctx.moveTo(-p.dirX * s * 0.9 - p.dirY * i * s * 0.4, -p.dirY * s * 0.9 + p.dirX * i * s * 0.4);
      ctx.lineTo(-p.dirX * s * 1.7 - p.dirY * i * s * 0.4, -p.dirY * s * 1.7 + p.dirX * i * s * 0.4);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(0, s * 0.98 + bob, s * 0.85, s * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1e293b';
  roundRect(ctx, -s * 0.72, s * 0.52, s * 1.44, s * 0.4, s * 0.18);
  ctx.fill();
  ctx.fillStyle = theme.accent;
  for (let i = 0; i < 4; i++) ctx.fillRect(-s * 0.6 + i * s * 0.34, s * 0.62, s * 0.16, s * 0.2);
  const bodyGrad = ctx.createLinearGradient(0, -s, 0, s * 0.6);
  bodyGrad.addColorStop(0, '#e2e8f0');
  bodyGrad.addColorStop(0.5, '#94a3b8');
  bodyGrad.addColorStop(1, '#64748b');
  ctx.fillStyle = bodyGrad;
  roundRect(ctx, -s * 0.66, -s * 0.62, s * 1.32, s * 1.2, s * 0.3);
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = theme.accent;
  ctx.fillRect(-s * 0.66, s * 0.28, s * 1.32, s * 0.14);
  ctx.fillStyle = '#0b1226';
  roundRect(ctx, -s * 0.5, -s * 0.48, s * 1.0, s * 0.42, s * 0.18);
  ctx.fill();
  const lookX = (p.dirX || 0) * s * 0.16;
  const lookY = (p.dirY || 0) * s * 0.08;
  ctx.fillStyle = game.sprinting ? '#34ffa3' : theme.accentSoft;
  ctx.beginPath();
  ctx.arc(lookX, -s * 0.27 + lookY, s * 0.14, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(lookX - s * 0.04, -s * 0.31 + lookY, s * 0.05, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(s * 0.3, -s * 0.62);
  ctx.lineTo(s * 0.44, -s * 1.02);
  ctx.stroke();
  ctx.fillStyle = Math.sin(now * 4) > 0 ? P.danger : '#7f1d2d';
  ctx.beginPath();
  ctx.arc(s * 0.46, -s * 1.06, s * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(-s * 0.86, -s * 0.3, s * 0.2, s * 0.62);
  ctx.fillRect(s * 0.66, -s * 0.3, s * 0.2, s * 0.62);
  ctx.restore();
}

export function drawPanel(ctx, game, now) {
  const P = PALETTE;
  const theme = THEMES[game.level];
  const fs = fontScale(game);
  const x0 = PANEL_X;
  const w = VIEW_W - PANEL_X;
  ctx.fillStyle = P.bgPanel;
  ctx.fillRect(x0, 0, w, VIEW_H);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(x0, 0, 3, VIEW_H);

  ctx.textAlign = 'left';
  ctx.fillStyle = theme.accent;
  ctx.font = `900 ${Math.round(34 * fs)}px system-ui, sans-serif`;
  ctx.fillText('NEON CIRCUIT', x0 + 22, 42);
  ctx.fillStyle = P.inkDim;
  ctx.font = `600 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
  ctx.fillText('Endless Overdrive, portals & sentry drones.', x0 + 22, 63);
  ctx.fillStyle = theme.accent;
  ctx.font = `800 ${Math.round(14 * fs)}px system-ui, sans-serif`;
  const sectorLine = game.mode === 'overdrive' ? `OVERDRIVE ${game.sector} — ${theme.name.toUpperCase()}`
    : game.mode === 'daily' ? `DAILY SEED ${game.dailyDate} — ${theme.name.toUpperCase()}`
      : `SECTOR ${game.sector} / 5 — ${theme.name.toUpperCase()}`;
  ctx.fillText(sectorLine, x0 + 22, 86);
  ctx.fillStyle = P.amberSoft;
  ctx.font = `800 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
  ctx.fillText(`${game.diff.name} · score x${game.mult}${game.mode === 'overdrive' ? ` · depth ${game.overdriveCleared} · best ${game.bestOverdrive}` : ''}`, x0 + 22, 105);

  const grade = (game.state === 'complete' || game.state === 'victory')
    ? game.lastGrade
    : (game.gradePreview || 'C');
  const stats = [
    ['TIME', formatTime(game.time)],
    ['STEPS', `${game.steps}`],
    ['PAR', `${game.maze.par}`],
    ['SHARDS', `${game.shardsGot} / ${game.maze.shards.length}`],
    ['SCORE', `${game.score}`],
    ['GRADE', grade],
  ];
  const bw = (w - 44 - 10) / 2;
  stats.forEach(([label, value], i) => {
    const bx = x0 + 22 + (i % 2) * (bw + 10);
    const by = 114 + Math.floor(i / 2) * 52;
    ctx.fillStyle = '#050d1f';
    roundRect(ctx, bx, by, bw, 48, 8);
    ctx.fill();
    ctx.strokeStyle = P.panelEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = P.inkDim;
    ctx.font = `700 ${Math.round(11 * fs)}px system-ui, sans-serif`;
    ctx.fillText(label, bx + 12, by + 17);
    ctx.fillStyle = label === 'TIME' ? P.amberSoft : label === 'GRADE' ? P.exit : P.ink;
    ctx.font = `800 ${Math.round(22 * fs)}px system-ui, sans-serif`;
    ctx.fillText(value, bx + 12, by + 40);
  });

  const chargeLeft = game.maze.chargeCells.filter((f) => !f.taken).length;
  drawMeter(ctx, x0 + 22, 276, w - 44, 'BATTERY',
    `${Math.round(game.battery)}% · ${chargeLeft} charge cell${chargeLeft === 1 ? '' : 's'} left`,
    game.battery / 100, batteryIsLow(game.battery) ? P.batteryLow : P.battery,
    batteryIsLow(game.battery) ? P.batteryLow : P.amberSoft, fs);
  drawMeter(ctx, x0 + 22, 314, w - 44, 'SPRINT STAMINA',
    game.sprinting ? 'DASHING!' : `${Math.round(game.stamina)}% · hold Shift`,
    game.stamina / 100, P.stamina, game.sprinting ? P.exit : P.inkDim, fs);

  const lines = [];
  if (game.maze.gates.length > 0) {
    const anyClosed = game.maze.gates.some((g) => !g.open);
    lines.push({
      text: game.keysHeld > 0 ? `ACCESS KEY x${game.keysHeld} — find the firewall`
        : anyClosed ? 'A firewall blocks the way. Find its access key.' : 'Every firewall stands open.',
      color: game.keysHeld > 0 ? P.key : anyClosed ? P.inkDim : P.good,
    });
  }
  const litPads = game.maze.pads.filter((t) => t.lit).length;
  lines.push({
    text: `Charge pads lit ${litPads}/${game.maze.pads.length} — pads are respawn points`,
    color: litPads > 0 ? P.amberSoft : P.inkDim,
  });
  if ((game.maze.portals || []).length > 0) {
    lines.push({
      text: game.portalUses > 0 ? `Portals used ${game.portalUses} — shortcuts pay a bonus` : 'Portals are optional shortcuts — step on to jump',
      color: P.shard,
    });
  }
  if (game.maze.shieldPickup) {
    lines.push({
      text: game.shield ? 'SHIELD CELL ready — absorbs one hit'
        : game.maze.shieldPickup.taken ? 'Shield spent. Mind the drones and spikes.'
          : 'A shield cell glints somewhere off-route',
      color: game.shield ? P.shield : P.inkDim,
    });
  }
  if (game.maze.laserCells.length > 0) {
    const armed = laserArmed(game.steps, game.laserHalf);
    lines.push({
      text: armed ? `LASERS ARMED — disarm in ${stepsToLaserChange(game.steps, game.laserHalf)} steps`
        : `Lasers disarmed — arm in ${stepsToLaserChange(game.steps, game.laserHalf)} steps`,
      color: armed ? '#ff8fab' : P.inkDim,
    });
  }
  const alarmed = (game.sentries || []).some((s) => s.mode === 'alarm');
  if (alarmed) {
    lines.push({ text: 'SENTRY ALARM — break line of sight!', color: P.danger });
  } else if ((game.sentries || []).length > 0) {
    lines.push({ text: 'Sentries patrol — stay out of the orange cones', color: P.sentry });
  }
  if (game.hunter && game.hunter.active) {
    const d = game.hunterDist;
    lines.push({
      text: d <= 3 ? 'THE HUNTER IS CLOSE — run for a pad!'
        : Number.isFinite(d) ? `The hunter drone tracks ${d} cells behind you` : 'The hunter stirs somewhere in the dark',
      color: d <= 3 ? P.danger : '#ff8fa5',
    });
  }
  ctx.font = `700 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
  lines.slice(0, 4).forEach((line, i) => {
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, x0 + 22, 364 + i * 19);
  });

  drawSchematic(ctx, game, now, x0 + 22, 438, w - 44, 172);

  ctx.textAlign = 'left';
  ctx.fillStyle = P.inkDim;
  ctx.font = `600 ${Math.round(11.5 * fs)}px system-ui, sans-serif`;
  const controls = [
    'WASD/click move · Shift dash · H help · G trophies',
    'Title: arrows pick mode + difficulty · R/P/M · C/T/V',
  ];
  controls.forEach((line, i) => ctx.fillText(line, x0 + 22, 620 + i * 17));

  if (game.message) {
    ctx.fillStyle = 'rgba(34,211,238,0.13)';
    roundRect(ctx, x0 + 22, 682, w - 44, 30, 7);
    ctx.fill();
    ctx.fillStyle = P.ink;
    ctx.font = `700 ${Math.round(13 * fs)}px system-ui, sans-serif`;
    ctx.fillText(game.message, x0 + 34, 702);
  }
}

function drawMeter(ctx, x, y, w, label, rightText, frac, barColor, rightColor, fs) {
  const P = PALETTE;
  ctx.textAlign = 'left';
  ctx.fillStyle = P.inkDim;
  ctx.font = `700 ${Math.round(11 * fs)}px system-ui, sans-serif`;
  ctx.fillText(label, x, y);
  ctx.textAlign = 'right';
  ctx.fillStyle = rightColor;
  ctx.font = `800 ${Math.round(12 * fs)}px system-ui, sans-serif`;
  ctx.fillText(rightText, x + w, y);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#050d1f';
  roundRect(ctx, x, y + 6, w, 14, 6);
  ctx.fill();
  const f = clamp(frac, 0, 1);
  ctx.fillStyle = barColor;
  if (f > 0.01) {
    roundRect(ctx, x + 2, y + 8, (w - 4) * f, 10, 5);
    ctx.fill();
  }
  ctx.strokeStyle = P.panelEdge;
  roundRect(ctx, x, y + 6, w, 14, 6);
  ctx.stroke();
}

function drawSchematic(ctx, game, now, x, y, w, h) {
  const P = PALETTE;
  const { maze } = game;
  const fs = fontScale(game);
  ctx.fillStyle = P.mapBg;
  roundRect(ctx, x, y, w, h, 9);
  ctx.fill();
  ctx.strokeStyle = P.mapWall;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  const pct = Math.round((game.explored.size / (maze.cols * maze.rows)) * 100);
  ctx.fillStyle = P.mapWall;
  ctx.font = `800 ${Math.round(13 * fs)}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillText('SCHEMATIC MAP', x + 12, y + 20);
  ctx.font = `600 ${Math.round(11.5 * fs)}px system-ui, sans-serif`;
  ctx.fillStyle = P.inkDim;
  ctx.fillText(`traced as you scan · ${pct}%`, x + 132, y + 20);

  const mapX = x + 12;
  const mapY = y + 30;
  const mapW = w - 24;
  const mapH = h - 40;
  const cs = Math.min(mapW / maze.cols, mapH / maze.rows);
  const ox = mapX + (mapW - cs * maze.cols) / 2;
  const oy = mapY + (mapH - cs * maze.rows) / 2;
  const cellCx = (cx) => ox + (cx + 0.5) * cs;
  const cellCy = (cy) => oy + (cy + 0.5) * cs;

  for (let cy = 0; cy < maze.rows; cy++) {
    for (let cx = 0; cx < maze.cols; cx++) {
      if (!game.explored.has(cellKey(cx, cy))) continue;
      ctx.fillStyle = 'rgba(21,94,117,0.30)';
      ctx.fillRect(ox + cx * cs, oy + cy * cs, cs, cs);
      const c = maze.cells[cy][cx];
      ctx.strokeStyle = P.mapWall;
      ctx.lineWidth = Math.max(1.2, cs * 0.28);
      ctx.beginPath();
      if (c.walls.n) { ctx.moveTo(ox + cx * cs, oy + cy * cs); ctx.lineTo(ox + (cx + 1) * cs, oy + cy * cs); }
      if (c.walls.w) { ctx.moveTo(ox + cx * cs, oy + cy * cs); ctx.lineTo(ox + cx * cs, oy + (cy + 1) * cs); }
      if (cy === maze.rows - 1 && c.walls.s) { ctx.moveTo(ox + cx * cs, oy + (cy + 1) * cs); ctx.lineTo(ox + (cx + 1) * cs, oy + (cy + 1) * cs); }
      if (cx === maze.cols - 1 && c.walls.e) { ctx.moveTo(ox + (cx + 1) * cs, oy + cy * cs); ctx.lineTo(ox + (cx + 1) * cs, oy + (cy + 1) * cs); }
      ctx.stroke();
    }
  }

  if (game.trail && game.trail.length > 1) {
    ctx.strokeStyle = P.mapRoute;
    ctx.lineWidth = Math.max(1.6, cs * 0.24);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cellCx(game.trail[0].x), cellCy(game.trail[0].y));
    for (let i = 1; i < game.trail.length; i++) ctx.lineTo(cellCx(game.trail[i].x), cellCy(game.trail[i].y));
    ctx.stroke();
  }

  for (const shard of maze.shards) {
    if (shard.taken || !game.explored.has(cellKey(shard.x, shard.y))) continue;
    ctx.fillStyle = shard.hue === 0 ? P.shard : P.shardAlt;
    ctx.beginPath();
    ctx.arc(cellCx(shard.x), cellCy(shard.y), Math.max(1.6, cs * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const cell of maze.chargeCells) {
    if (cell.taken || !game.explored.has(cellKey(cell.x, cell.y))) continue;
    ctx.fillStyle = P.battery;
    ctx.fillRect(cellCx(cell.x) - cs * 0.18, cellCy(cell.y) - cs * 0.18, cs * 0.36, cs * 0.36);
  }
  for (const pad of maze.pads) {
    if (!game.explored.has(cellKey(pad.x, pad.y))) continue;
    ctx.fillStyle = pad.lit ? '#fbbf24' : '#64748b';
    ctx.beginPath();
    ctx.arc(cellCx(pad.x), cellCy(pad.y), Math.max(1.8, cs * 0.26), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const portal of maze.portals || []) {
    if (!game.explored.has(cellKey(portal.x, portal.y))) continue;
    ctx.strokeStyle = portal.pair === 0 ? P.portalA : P.portalB;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(cellCx(portal.x), cellCy(portal.y), Math.max(2.2, cs * 0.3), 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const key of maze.keys) {
    if (key.taken || !game.explored.has(cellKey(key.x, key.y))) continue;
    ctx.fillStyle = P.key;
    ctx.beginPath();
    ctx.arc(cellCx(key.x), cellCy(key.y), Math.max(2, cs * 0.3), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const gate of maze.gates) {
    if (!game.explored.has(cellKey(gate.x, gate.y))) continue;
    ctx.fillStyle = gate.open ? '#7f4a5a' : P.gate;
    ctx.fillRect(ox + gate.x * cs + cs * 0.15, oy + gate.y * cs + cs * 0.15, cs * 0.7, cs * 0.7);
  }
  for (const cell of maze.laserCells) {
    if (!game.explored.has(cellKey(cell.x, cell.y))) continue;
    ctx.fillStyle = laserArmed(game.steps, game.laserHalf) ? '#ff2e63' : 'rgba(255,46,99,0.4)';
    ctx.fillRect(ox + cell.x * cs + 1, oy + cell.y * cs + 1, cs - 2, cs - 2);
  }
  for (const sentry of game.sentries || []) {
    if (!game.explored.has(cellKey(sentry.x, sentry.y))) continue;
    ctx.fillStyle = sentry.mode === 'alarm' ? P.danger : P.sentry;
    ctx.beginPath();
    ctx.arc(cellCx(sentry.x), cellCy(sentry.y), Math.max(2, cs * 0.28), 0, Math.PI * 2);
    ctx.fill();
  }
  if (game.hunter && game.hunter.active && game.explored.has(cellKey(game.hunter.x, game.hunter.y))) {
    ctx.fillStyle = P.hunter;
    ctx.beginPath();
    ctx.arc(cellCx(game.hunter.x), cellCy(game.hunter.y), Math.max(2, cs * 0.3), 0, Math.PI * 2);
    ctx.fill();
  }

  const ex = cellCx(maze.exit.x);
  const ey = cellCy(maze.exit.y);
  const pulse = 0.5 + 0.5 * Math.sin(now * 3);
  ctx.fillStyle = P.mapExit;
  ctx.beginPath();
  ctx.arc(ex, ey, Math.max(3, cs * (0.34 + pulse * 0.08)), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = P.mapExit;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(ex, ey, Math.max(4.5, cs * 0.5), 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = P.mapExit;
  ctx.font = `800 ${Math.round(11 * fs)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  const exitLabelY = ey - cs * 0.7 < mapY + 10 ? ey + cs * 0.7 + 11 : ey - cs * 0.7;
  ctx.fillText('EXIT', clamp(ex, mapX + 20, mapX + mapW - 20), exitLabelY);

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cellCx(game.player.fx), cellCy(game.player.fy), Math.max(3, cs * (0.4 + pulse * 0.08)), 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = THEMES[game.level].accent;
  ctx.beginPath();
  ctx.arc(cellCx(game.player.fx), cellCy(game.player.fy), Math.max(2, cs * 0.24), 0, Math.PI * 2);
  ctx.fill();
}

const HELP_LEGEND = [
  ['EXIT portal', 'Reach the green ring to clear the sector'],
  ['Data shard +25', 'Detours pay — shards hide in dead ends'],
  ['Access key +40', 'Opens one firewall; keys wait off-route'],
  ['Firewall', 'Blocks the direct route until keyed open'],
  ['Portal pair', 'Step on to jump to its twin — always optional'],
  ['Charge cell', 'Refills battery; sensors shrink as it drains'],
  ['Charge pad +15', 'Checkpoint: respawn point drones cannot cross'],
  ['Sentry drone', 'Orange cone = vision. Seen = alarm chase'],
  ['Hunter drone', 'Tracks you from sector 4. Slip past in corridors'],
  ['Laser gate', 'Arms and disarms on a step count — time it'],
  ['Spike trap', '-5s and a bounce; the shield cell absorbs one hit'],
  ['Overdrive + Daily', 'Endless sectors past 5 · one shared maze a day'],
];

export function drawHelpCard(ctx, game, cx, cy, w, title) {
  const P = PALETTE;
  const fs = fontScale(game);
  const rows = HELP_LEGEND.length;
  const extra = game.state === 'title' ? 104 : 0; // mode + difficulty selectors
  const h = 196 + rows * 21 + extra;
  const bx = cx - w / 2;
  const by = cy - h / 2;
  ctx.fillStyle = 'rgba(4,10,24,0.96)';
  roundRect(ctx, bx, by, w, h, 16);
  ctx.fill();
  ctx.strokeStyle = THEMES[game.level].accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = THEMES[game.level].accent;
  ctx.font = `900 ${Math.round(30 * fs)}px system-ui, sans-serif`;
  ctx.fillText(title, cx, by + 42);
  ctx.fillStyle = P.ink;
  ctx.font = `600 ${Math.round(14 * fs)}px system-ui, sans-serif`;
  ctx.fillText('You are a runner-bot escaping a rogue mainframe.', cx, by + 68);
  ctx.fillText('Scan each sector onto the schematic, grab shards and keys, reach the EXIT.', cx, by + 88);
  ctx.fillStyle = P.inkDim;
  ctx.font = `600 ${Math.round(13 * fs)}px system-ui, sans-serif`;
  ctx.fillText('Move: WASD / arrows / click a cell · Shift: sprint dash · H: help · G: trophies', cx, by + 112);
  ctx.fillText('R restart · P pause · M music · C contrast · T large text · V reduced motion', cx, by + 132);
  if (game.state === 'title') drawTitleSelectors(ctx, game, cx, by + 148, fs);
  ctx.textAlign = 'left';
  HELP_LEGEND.forEach(([name, desc], i) => {
    const ly = by + 160 + extra + i * 21;
    ctx.fillStyle = P.ink;
    ctx.font = `800 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
    ctx.fillText(name, bx + 28, ly);
    ctx.fillStyle = P.inkDim;
    ctx.font = `600 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
    ctx.fillText(desc, bx + 178, ly);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = P.exit;
  ctx.font = `800 ${Math.round(15 * fs)}px system-ui, sans-serif`;
  ctx.fillText(game.state === 'title' ? 'Press ENTER or click to boot in' : 'Press H or ENTER to keep running', cx, by + h - 18);
}

function drawTitleSelectors(ctx, game, cx, topY, fs) {
  const P = PALETTE;
  const chip = (id, x, y, w, label, selected, color) => {
    ctx.fillStyle = selected ? 'rgba(34,211,238,0.20)' : 'rgba(10,26,51,0.85)';
    roundRect(ctx, x, y, w, 30, 8);
    ctx.fill();
    ctx.strokeStyle = selected ? color : P.panelEdge;
    ctx.lineWidth = selected ? 2.2 : 1.2;
    ctx.stroke();
    ctx.fillStyle = selected ? P.ink : P.inkDim;
    ctx.font = `800 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(label, x + w / 2, y + 20);
    game.titleZones.push({ id, x, y, w, h: 30 });
  };
  const modes = [['campaign', 'CAMPAIGN'], ['overdrive', 'OVERDRIVE'], ['daily', 'DAILY SEED']];
  const cw = 168;
  const x0 = cx - (cw * 3 + 20) / 2;
  modes.forEach(([id, label], i) => chip(`mode-${id}`, x0 + i * (cw + 10), topY, cw, label, game.modeSel === id, P.shard));
  DIFFICULTIES.forEach((d, i) => chip(`diff-${i}`, x0 + i * (cw + 10), topY + 38, cw, `${d.name} x${d.mult}`, game.diffIndex === i, P.amber));
  chip('trophy', x0, topY + 76, cw, `TROPHIES ${game.achievements.unlocked.size}/10`, false, P.amber);
  chip('start', x0 + cw + 10, topY + 76, cw * 2 + 10, 'START RUN', true, P.exit);
}

export function drawToasts(ctx, game, now) {
  const P = PALETTE;
  (game.toasts || []).forEach((toast, i) => {
    const w = 420;
    const h = 52;
    const x = (PANEL_X - w) / 2;
    const y = 16 + i * (h + 8);
    const a = clamp(Math.min(1, toast.t / 0.5), 0, 1);
    ctx.save();
    ctx.globalAlpha = a;
    ctx.fillStyle = 'rgba(28,20,4,0.94)';
    roundRect(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = P.amber;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = P.amber;
    ctx.font = '900 16px system-ui, sans-serif';
    ctx.fillText(`★ ACHIEVEMENT — ${toast.name.toUpperCase()}`, PANEL_X / 2, y + 22);
    ctx.fillStyle = P.inkDim;
    ctx.font = '600 12.5px system-ui, sans-serif';
    ctx.fillText(toast.desc, PANEL_X / 2, y + 41);
    ctx.restore();
  });
}

export function drawAchievementsPanel(ctx, game) {
  const P = PALETTE;
  const fs = fontScale(game);
  ctx.fillStyle = 'rgba(2,4,10,0.62)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 560;
  const bh = 452;
  const bx = (PANEL_X - bw) / 2;
  const by = (VIEW_H - bh) / 2;
  ctx.fillStyle = 'rgba(4,10,24,0.97)';
  roundRect(ctx, bx, by, bw, bh, 16);
  ctx.fill();
  ctx.strokeStyle = P.amber;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = P.amber;
  ctx.font = `900 ${Math.round(27 * fs)}px system-ui, sans-serif`;
  ctx.fillText(`ACHIEVEMENTS ${game.achievements.unlocked.size}/10`, PANEL_X / 2, by + 44);
  ACHIEVEMENTS.forEach((ach, i) => {
    const ly = by + 84 + i * 34;
    const got = game.achievements.unlocked.has(ach.id);
    ctx.textAlign = 'left';
    ctx.fillStyle = got ? P.amber : '#3d5a80';
    ctx.font = `900 ${Math.round(17 * fs)}px system-ui, sans-serif`;
    ctx.fillText(got ? '★' : '☆', bx + 34, ly);
    ctx.fillStyle = got ? P.ink : P.inkDim;
    ctx.font = `800 ${Math.round(14.5 * fs)}px system-ui, sans-serif`;
    ctx.fillText(ach.name, bx + 64, ly);
    ctx.fillStyle = P.inkDim;
    ctx.font = `600 ${Math.round(12.5 * fs)}px system-ui, sans-serif`;
    ctx.fillText(ach.desc, bx + 64, ly + 16);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = P.exit;
  ctx.font = `800 ${Math.round(14 * fs)}px system-ui, sans-serif`;
  ctx.fillText('Press G or ENTER to close', PANEL_X / 2, by + bh - 18);
}

export function drawGameOverOverlay(ctx, game) {
  const P = PALETTE;
  const fs = fontScale(game);
  ctx.fillStyle = 'rgba(2,4,10,0.5)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 500;
  const bh = 320;
  const bx = (PANEL_X - bw) / 2;
  const by = (VIEW_H - bh) / 2 - 10;
  ctx.fillStyle = 'rgba(4,10,24,0.96)';
  roundRect(ctx, bx, by, bw, bh, 16);
  ctx.fill();
  ctx.strokeStyle = P.danger;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = P.danger;
  ctx.font = `900 ${Math.round(31 * fs)}px system-ui, sans-serif`;
  ctx.fillText('OVERDRIVE ENDED', PANEL_X / 2, by + 52);
  ctx.fillStyle = P.inkDim;
  ctx.font = `600 ${Math.round(14 * fs)}px system-ui, sans-serif`;
  ctx.fillText('The battery died. The mainframe keeps the rest.', PANEL_X / 2, by + 80);
  const rows = [
    ['Sectors cleared', `${game.sectorsCleared}`],
    ['Overdrive depth', `${game.overdriveCleared}`],
    ['Best depth', `${game.bestOverdrive}`],
    ['Total score', `${game.totalScore}`],
  ];
  ctx.font = `700 ${Math.round(16 * fs)}px system-ui, sans-serif`;
  rows.forEach(([k, v], i) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = P.inkDim;
    ctx.fillText(k, bx + 80, by + 128 + i * 32);
    ctx.textAlign = 'right';
    ctx.fillStyle = P.ink;
    ctx.fillText(v, bx + bw - 80, by + 128 + i * 32);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = P.amberSoft;
  ctx.font = `800 ${Math.round(15 * fs)}px system-ui, sans-serif`;
  ctx.fillText('ENTER: title · R: new Overdrive run', PANEL_X / 2, by + bh - 24);
}

export function drawTitleOverlay(ctx, game) {
  ctx.fillStyle = 'rgba(2,4,10,0.55)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  game.titleZones = [];
  drawHelpCard(ctx, game, PANEL_X / 2, VIEW_H / 2 - 6, 620, 'NEON CIRCUIT');
}

export function drawHelpOverlay(ctx, game) {
  ctx.fillStyle = 'rgba(2,4,10,0.6)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  drawHelpCard(ctx, game, PANEL_X / 2, VIEW_H / 2 - 6, 620, 'HOW TO RUN');
}

export function drawCompleteOverlay(ctx, game) {
  const P = PALETTE;
  const fs = fontScale(game);
  ctx.fillStyle = 'rgba(2,4,10,0.46)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 520;
  const bh = 478;
  const bx = (PANEL_X - bw) / 2;
  const by = (VIEW_H - bh) / 2 - 16;
  ctx.fillStyle = 'rgba(4,10,24,0.96)';
  roundRect(ctx, bx, by, bw, bh, 16);
  ctx.fill();
  ctx.strokeStyle = P.exit;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = P.exit;
  ctx.font = `900 ${Math.round(32 * fs)}px system-ui, sans-serif`;
  ctx.fillText(game.state === 'victory' ? 'MAINFRAME ESCAPED'
    : game.mode === 'overdrive' ? `OVERDRIVE ${game.sector} CLEAR`
      : game.mode === 'daily' ? 'DAILY SEED CLEAR' : `SECTOR ${game.sector} CLEAR`, PANEL_X / 2, by + 48);

  drawGradeStamp(ctx, PANEL_X / 2, by + 112, game.lastGrade || 'C');

  const b = game.breakdown || { base: 0, shards: 0, timeBonus: 0, parBonus: 0, noHitBonus: 0, portalBonus: 0, total: game.score };
  const rows = [
    ['Base (exit + keys + pads)', `${b.base}`],
    [`Data shards ${game.shardsGot}/${game.maze.shards.length}`, `${b.shards}`],
    ['Time bonus', `${b.timeBonus}`],
    ['Par bonus', `${b.parBonus}`],
    ['No-hit bonus', `${b.noHitBonus}`],
    ['Portal bonus', `${b.portalBonus}`],
    [`Difficulty ${game.diff.name}`, `x${b.mult ?? game.mult}`],
  ];
  ctx.font = `700 ${Math.round(15 * fs)}px system-ui, sans-serif`;
  rows.forEach(([k, v], i) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = P.inkDim;
    ctx.fillText(k, bx + 70, by + 186 + i * 24);
    ctx.textAlign = 'right';
    ctx.fillStyle = P.ink;
    ctx.fillText(v, bx + bw - 70, by + 186 + i * 24);
  });
  ctx.strokeStyle = P.panelEdge;
  ctx.beginPath();
  ctx.moveTo(bx + 70, by + 186 + rows.length * 24 - 14);
  ctx.lineTo(bx + bw - 70, by + 186 + rows.length * 24 - 14);
  ctx.stroke();
  ctx.font = `900 ${Math.round(19 * fs)}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillStyle = P.exit;
  ctx.fillText('TOTAL', bx + 70, by + 186 + rows.length * 24 + 14);
  ctx.textAlign = 'right';
  ctx.fillText(`${b.total}`, bx + bw - 70, by + 186 + rows.length * 24 + 14);

  const badges = (game.lastUnlocked || []).slice(0, 3);
  if (badges.length > 0) {
    ctx.textAlign = 'center';
    ctx.fillStyle = P.amber;
    ctx.font = `800 ${Math.round(14 * fs)}px system-ui, sans-serif`;
    const extra = (game.lastUnlocked.length > 3) ? ` +${game.lastUnlocked.length - 3} more` : '';
    ctx.fillText(badges.map((a) => `★ ${a.name}`).join('   ') + extra, PANEL_X / 2, by + bh - 78);
  }
  ctx.font = `600 ${Math.round(13.5 * fs)}px system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.fillStyle = P.inkDim;
  const bestKey = game.mode === 'daily' ? `daily-${game.dailyDate}` : game.sector;
  const bestText = game.best[bestKey] ? ` · Best ${formatTime(game.best[bestKey].time)}` : '';
  ctx.fillText(`Time ${formatTime(game.time)} · Steps ${game.steps} (par ${game.maze.par})${bestText}`, bx + 70, by + bh - 52);
  ctx.textAlign = 'center';
  ctx.fillStyle = P.amberSoft;
  ctx.font = `800 ${Math.round(15 * fs)}px system-ui, sans-serif`;
  const nextTheme = THEMES[game.sector % THEMES.length];
  ctx.fillText(
    game.state === 'victory'
      ? `Total ${game.totalScore} — ENTER: endless Overdrive · R: campaign again`
      : game.mode === 'daily'
        ? `Daily ${game.dailyDate} done · Total ${game.totalScore} — ENTER: title`
        : game.mode === 'overdrive'
          ? `Overdrive depth ${game.overdriveCleared} · Best ${game.bestOverdrive} · Total ${game.totalScore} — next in ${Math.max(0, Math.ceil(game.nextIn))}…`
          : `Next sector: ${nextTheme.name} — in ${Math.max(0, Math.ceil(game.nextIn))}… (Enter to go now)`,
    PANEL_X / 2,
    by + bh - 22,
  );
}

function drawGradeStamp(ctx, cx, cy, grade) {
  const colors = { S: '#fde047', A: '#34ffa3', B: '#38bdf8', C: '#fb923c' };
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.09);
  ctx.strokeStyle = colors[grade] || '#eaf6ff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 42, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, 34, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = colors[grade] || '#eaf6ff';
  ctx.font = '900 50px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(grade, 0, 18);
  ctx.font = '800 10px system-ui, sans-serif';
  ctx.fillText('ESCAPE GRADE', 0, 58);
  ctx.restore();
}

export function drawPausedOverlay(ctx) {
  ctx.fillStyle = 'rgba(2,4,10,0.6)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  ctx.fillStyle = PALETTE.ink;
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PAUSED', PANEL_X / 2, VIEW_H / 2);
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.inkDim;
  ctx.fillText('Press P to keep running', PANEL_X / 2, VIEW_H / 2 + 30);
}
