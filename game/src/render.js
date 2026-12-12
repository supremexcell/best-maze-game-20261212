// All drawing for EMBERWAKE: themed vault stone, lantern light and fog,
// the keeper and the shade, hazards and tools, the side panel with its
// parchment vault chart, and the overlays with the escape-grade stamp.

import {
  VIEW_W, VIEW_H, PANEL_X, VIEW_PAD, PALETTE, THEMES,
  formatTime,
} from './config.js';
import { cellKey } from './maze.js';
import { tideFlooded, stepsToTideChange, oilIsLow } from './hazards.js';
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

export function drawWorld(ctx, game, now) {
  const { maze, layout, cam, noise } = game;
  const tile = layout.tile;
  const P = PALETTE;
  const theme = THEMES[game.level];
  const lightR = game.lightRadius; // cells, shrinks as the oil burns down

  // Vault backdrop: dim stone, never a black void around the maze.
  ctx.fillStyle = shade(theme.floorB, 0.52);
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  ctx.fillStyle = 'rgba(255,255,255,0.045)';
  for (let i = 0; i < 90; i++) {
    const sx = ((i * 137) % PANEL_X);
    const sy = ((i * 89) % VIEW_H);
    ctx.fillRect(sx, sy, 3, 3);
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

  // Floors: a bright checker of vault stone, shaded by noise so no two
  // cells read alike. Explored stone stays bright; unexplored stone is
  // only muted, never swallowed — the maze must read at a glance.
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const explored = game.explored.has(cellKey(x, y));
      const n = noise(x * 0.55, y * 0.55) * 0.5 + noise(x * 1.7 + 9, y * 1.7) * 0.28;
      const base = (x + y) % 2 === 0 ? theme.floorA : theme.floorB;
      ctx.fillStyle = explored ? shade(base, 1.34 + n * 0.32) : shade(base, 0.98);
      ctx.fillRect(px(x), py(y), tile + 1, tile + 1);
      if (explored) {
        ctx.strokeStyle = 'rgba(0,0,0,0.14)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px(x) + 2.5, py(y) + 2.5, tile - 5, tile - 5);
        if (noise(x * 3.1 + 40, y * 3.1) > 0.55) {
          ctx.strokeStyle = 'rgba(0,0,0,0.30)';
          ctx.beginPath();
          ctx.moveTo(px(x) + tile * 0.2, py(y) + tile * 0.7);
          ctx.lineTo(px(x) + tile * 0.5, py(y) + tile * 0.45);
          ctx.lineTo(px(x) + tile * 0.78, py(y) + tile * 0.62);
          ctx.stroke();
        }
      }
    }
  }

  // Start marker: a worn rug of amber dust.
  ctx.fillStyle = 'rgba(255,179,71,0.20)';
  ctx.fillRect(px(maze.start.x) + 3, py(maze.start.y) + 3, tile - 6, tile - 6);
  ctx.fillStyle = P.amberSoft;
  ctx.font = `700 ${Math.max(9, tile * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('START', px(maze.start.x) + tile / 2, py(maze.start.y) + tile * 0.62);

  drawExit(ctx, game, px(maze.exit.x) + tile / 2, py(maze.exit.y) + tile / 2, tile, now);

  for (const flask of maze.flasks) {
    if (flask.taken || !game.explored.has(cellKey(flask.x, flask.y))) continue;
    drawFlask(ctx, px(flask.x) + tile / 2, py(flask.y) + tile / 2, tile, now);
  }
  for (const torch of maze.torches) {
    if (!game.explored.has(cellKey(torch.x, torch.y))) continue;
    drawTorch(ctx, px(torch.x) + tile / 2, py(torch.y) + tile / 2, tile, torch, now);
  }
  for (const urchin of maze.urchins) {
    if (urchin.crushed || !game.explored.has(cellKey(urchin.x, urchin.y))) continue;
    drawUrchin(ctx, px(urchin.x) + tile / 2, py(urchin.y) + tile / 2, tile, now);
  }
  for (const gem of maze.gems) {
    if (gem.taken || !game.explored.has(cellKey(gem.x, gem.y))) continue;
    drawGem(ctx, px(gem.x) + tile / 2, py(gem.y) + tile / 2, tile, gem.hue, now);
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
    drawGate(ctx, px(gate.x), py(gate.y), tile, gate, now);
  }

  // Click-to-walk path preview: fading amber dots.
  if (game.path && game.path.length > 0) {
    ctx.fillStyle = 'rgba(255,179,71,0.75)';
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
  drawShade(ctx, game, px, py, tile, now);
  drawPlayer(ctx, game, playerPx.x, playerPx.y, tile, now);

  // Lantern light: bright core, warm falloff. The radius is the oil's
  // radius — a guttering lantern visibly shrinks the lit world.
  const lightPx = lightR * tile;
  const grad = ctx.createRadialGradient(playerPx.x, playerPx.y, tile * 0.4, playerPx.x, playerPx.y, lightPx);
  grad.addColorStop(0, 'rgba(255,206,110,0.16)');
  grad.addColorStop(0.55, 'rgba(255,178,80,0.05)');
  grad.addColorStop(1, 'rgba(4,6,12,0.22)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);

  // Fog: explored stone keeps a bright memory; unexplored stone dims but
  // its walls and corridors still read.
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const dx = x - game.player.fx;
      const dy = y - game.player.fy;
      const dist = Math.hypot(dx, dy);
      if (dist <= lightR) continue;
      const explored = game.explored.has(cellKey(x, y));
      const a = explored ? clamp(0.04 + (dist - lightR) * 0.028, 0.04, 0.15) : 0.30;
      ctx.fillStyle = `rgba(4,6,12,${a})`;
      ctx.fillRect(px(x), py(y), tile + 1, tile + 1);
    }
  }

  // Tide water glints through the fog: flooded corridors are a hazard
  // the keeper can read before blundering into them.
  drawTideCells(ctx, game, px, py, tile, now);

  // Exit light leaks through the dark so the way out is always worth finding.
  const exitPx = { x: px(maze.exit.x) + tile / 2, y: py(maze.exit.y) + tile / 2 };
  const pulse = 0.5 + 0.5 * Math.sin(now * 2.4);
  const glow = ctx.createRadialGradient(exitPx.x, exitPx.y, 2, exitPx.x, exitPx.y, tile * (1.6 + pulse * 0.45));
  glow.addColorStop(0, 'rgba(82,255,168,0.34)');
  glow.addColorStop(1, 'rgba(82,255,168,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(exitPx.x - tile * 2.4, exitPx.y - tile * 2.4, tile * 4.8, tile * 4.8);
  if (exitPx.x < 0 || exitPx.x > PANEL_X || exitPx.y < 0 || exitPx.y > VIEW_H) {
    const ex = clamp(exitPx.x, 48, PANEL_X - 48);
    const ey = clamp(exitPx.y, 44, VIEW_H - 44);
    drawExitLabel(ctx, ex, ey, tile);
    ctx.fillStyle = P.exit;
    ctx.beginPath();
    ctx.arc(ex, ey + 16, 5 + pulse * 2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Low oil: the frame edges gutter with the lantern.
  if (oilIsLow(game.oil) && game.state === 'playing') {
    const a = 0.10 + 0.08 * Math.sin(now * 6);
    const vg = ctx.createRadialGradient(PANEL_X / 2, VIEW_H / 2, VIEW_H * 0.32, PANEL_X / 2, VIEW_H / 2, VIEW_H * 0.78);
    vg.addColorStop(0, 'rgba(255,60,60,0)');
    vg.addColorStop(1, `rgba(255,60,60,${a})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  }

  game.juice.draw(ctx);
  ctx.restore();
}

function drawWalls(ctx, game, px, py, tile) {
  const { maze, noise } = game;
  const theme = THEMES[game.level];
  const t = Math.max(5, tile * 0.20);
  const wallRect = (x, y, w, h, seedX, seedY) => {
    const n = noise(seedX * 0.9, seedY * 0.9);
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, shade(theme.wallTop, 1.08 + n * 0.16));
    g.addColorStop(0.35, shade(theme.wallFace, 1.05 + n * 0.14));
    g.addColorStop(1, shade(theme.wallShadow, 1.3));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    // Highlighted wall tops: a bright cap so corridors read instantly.
    ctx.fillStyle = 'rgba(255,255,255,0.38)';
    if (w >= h) ctx.fillRect(x, y, w, Math.max(1.5, h * 0.24));
    else ctx.fillRect(x, y, Math.max(1.5, w * 0.24), h);
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    if (w >= h) ctx.fillRect(x, y, w, 1.4);
    else ctx.fillRect(x, y, 1.4, h);
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    for (let i = 0; i < 2; i++) {
      const dx = x + ((noise(seedX * 7 + i * 3, seedY * 5) * 0.5 + 0.5) * Math.max(1, w - 3));
      const dy = y + ((noise(seedX * 5, seedY * 7 + i * 3) * 0.5 + 0.5) * Math.max(1, h - 3));
      ctx.fillRect(dx, dy, 2, 2);
    }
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
  const labelW = Math.max(46, tile * 1.15);
  const labelH = Math.max(17, tile * 0.42);
  const lx = clamp(cx - labelW / 2, 4, PANEL_X - labelW - 4);
  const ly = clamp(cy - labelH / 2, 4, VIEW_H - labelH - 4);
  ctx.fillStyle = 'rgba(4,26,16,0.82)';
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
  const r = tile * (0.36 + pulse * 0.05);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = P.exit;
  ctx.lineWidth = Math.max(3, tile * 0.1);
  ctx.beginPath();
  ctx.arc(0, 0, r, now * 0.9, now * 0.9 + Math.PI * 1.5);
  ctx.stroke();
  ctx.strokeStyle = P.exitCore;
  ctx.lineWidth = Math.max(1.8, tile * 0.055);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.68, -now * 1.3, -now * 1.3 + Math.PI * 1.4);
  ctx.stroke();
  ctx.fillStyle = P.exitCore;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // The label always lands fully inside the frame: above the portal when
  // there is room, below it at the top edge, clamped either way.
  const labelH = Math.max(17, tile * 0.42);
  const aboveY = cy - r - labelH / 2 - 5;
  const labelY = aboveY - labelH / 2 < 6 ? cy + r + labelH / 2 + 5 : aboveY;
  drawExitLabel(ctx, cx, labelY, tile);
}

function drawGem(ctx, cx, cy, tile, hue, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.6 + cx * 0.05) * tile * 0.05;
  const s = tile * 0.27;
  ctx.save();
  ctx.translate(cx, cy + bob);
  const halo = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.5);
  halo.addColorStop(0, hue === 0 ? 'rgba(77,216,255,0.4)' : 'rgba(255,122,217,0.4)');
  halo.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(-tile * 0.5, -tile * 0.5, tile, tile);
  ctx.fillStyle = hue === 0 ? P.gem : P.gemAlt;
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
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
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

function drawGate(ctx, x, y, tile, gate, now) {
  const P = PALETTE;
  if (gate.open) {
    ctx.fillStyle = 'rgba(255,120,71,0.14)';
    ctx.fillRect(x + 3, y + 3, tile - 6, tile - 6);
    return;
  }
  const flick = 0.75 + 0.25 * Math.sin(now * 5 + x * 0.1);
  ctx.fillStyle = `rgba(255,120,71,${0.18 * flick})`;
  ctx.fillRect(x, y, tile, tile);
  ctx.fillStyle = P.gate;
  const bars = 4;
  for (let i = 0; i < bars; i++) {
    const bx = x + tile * (0.16 + i * 0.22);
    ctx.fillRect(bx, y + tile * 0.08, tile * 0.09, tile * 0.84);
  }
  ctx.fillRect(x + tile * 0.08, y + tile * 0.44, tile * 0.84, tile * 0.11);
  ctx.fillStyle = P.key;
  ctx.beginPath();
  ctx.arc(x + tile / 2, y + tile / 2, tile * 0.11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffb08a';
  ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('GATE', x + tile / 2, y + tile * 0.98);
}

function drawFlask(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.8 + cx * 0.07) * tile * 0.04;
  const s = tile * 0.2;
  ctx.save();
  ctx.translate(cx, cy + bob);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.55);
  glow.addColorStop(0, 'rgba(255,179,71,0.35)');
  glow.addColorStop(1, 'rgba(255,179,71,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 0.55, -tile * 0.55, tile * 1.1, tile * 1.1);
  ctx.fillStyle = '#7a4a1e';
  ctx.fillRect(-s * 0.32, -s * 1.25, s * 0.64, s * 0.4); // cork
  ctx.fillStyle = P.oil;
  ctx.beginPath();
  ctx.moveTo(-s * 0.3, -s * 0.9);
  ctx.lineTo(s * 0.3, -s * 0.9);
  ctx.quadraticCurveTo(s * 0.85, -s * 0.2, s * 0.7, s * 0.55);
  ctx.quadraticCurveTo(s * 0.5, s * 1.0, 0, s * 1.0);
  ctx.quadraticCurveTo(-s * 0.5, s * 1.0, -s * 0.7, s * 0.55);
  ctx.quadraticCurveTo(-s * 0.85, -s * 0.2, -s * 0.3, -s * 0.9);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(-s * 0.45, -s * 0.1, s * 0.22, s * 0.7);
  ctx.restore();
  ctx.fillStyle = P.amberSoft;
  ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('OIL', cx, cy + tile * 0.46);
}

function drawTorch(ctx, cx, cy, tile, torch, now) {
  const P = PALETTE;
  const s = tile * 0.25;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#3a2c14';
  ctx.fillRect(-s * 0.16, -s * 0.1, s * 0.32, s * 1.1); // post
  ctx.fillStyle = '#5a4520';
  ctx.beginPath();
  ctx.moveTo(-s * 0.55, -s * 0.35);
  ctx.lineTo(s * 0.55, -s * 0.35);
  ctx.lineTo(s * 0.3, s * 0.05);
  ctx.lineTo(-s * 0.3, s * 0.05);
  ctx.closePath();
  ctx.fill();
  if (torch.lit) {
    const flick = 0.85 + 0.15 * Math.sin(now * 9 + cx * 0.13);
    const glow = ctx.createRadialGradient(0, -s * 0.7, 1, 0, -s * 0.7, tile * 0.8);
    glow.addColorStop(0, 'rgba(255,170,70,0.45)');
    glow.addColorStop(1, 'rgba(255,170,70,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-tile * 0.8, -tile * 1.4, tile * 1.6, tile * 1.6);
    ctx.fillStyle = P.torchFlame;
    ctx.beginPath();
    ctx.moveTo(0, -s * 1.5 * flick);
    ctx.quadraticCurveTo(s * 0.5, -s * 0.7, s * 0.34, -s * 0.3);
    ctx.quadraticCurveTo(0, -s * 0.12, -s * 0.34, -s * 0.3);
    ctx.quadraticCurveTo(-s * 0.5, -s * 0.7, 0, -s * 1.5 * flick);
    ctx.fill();
    ctx.fillStyle = '#ffe9a8';
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.55, s * 0.16, s * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = P.amberSoft;
    ctx.font = `800 ${Math.max(8, tile * 0.22)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('TORCH', 0, s * 1.85);
  } else {
    ctx.fillStyle = '#8a93a8';
    ctx.beginPath();
    ctx.ellipse(0, -s * 0.42, s * 0.3, s * 0.14, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawUrchin(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const s = tile * 0.2;
  const wob = Math.sin(now * 3 + cx * 0.09) * 0.06;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(wob);
  ctx.strokeStyle = P.urchin;
  ctx.lineWidth = Math.max(1.6, tile * 0.045);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * s * 0.5, Math.sin(a) * s * 0.5);
    ctx.lineTo(Math.cos(a) * s * 1.25, Math.sin(a) * s * 1.25);
    ctx.stroke();
  }
  ctx.fillStyle = P.urchin;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = P.danger;
  ctx.beginPath();
  ctx.arc(0, 0, s * 0.18, 0, Math.PI * 2);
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
  ctx.fillStyle = 'rgba(122,217,255,0.16)';
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.arc(-r * 0.35, -r * 0.4, r * 0.16, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawTideCells(ctx, game, px, py, tile, now) {
  const { maze } = game;
  if (!maze.tideCells || maze.tideCells.length === 0) return;
  const flooded = tideFlooded(game.steps);
  for (const cell of maze.tideCells) {
    const X = px(cell.x);
    const Y = py(cell.y);
    ctx.globalAlpha = game.explored.has(cellKey(cell.x, cell.y)) ? 1 : 0.55;
    if (flooded) {
      ctx.fillStyle = 'rgba(45,130,190,0.62)';
      ctx.fillRect(X + 1, Y + 1, tile - 2, tile - 2);
      ctx.strokeStyle = 'rgba(190,235,255,0.75)';
      ctx.lineWidth = 1.6;
      for (let i = 0; i < 2; i++) {
        const wy = Y + tile * (0.34 + i * 0.3) + Math.sin(now * 3 + cell.x) * 1.5;
        ctx.beginPath();
        ctx.moveTo(X + tile * 0.16, wy);
        ctx.quadraticCurveTo(X + tile * 0.5, wy - tile * 0.09, X + tile * 0.84, wy);
        ctx.stroke();
      }
    } else {
      ctx.fillStyle = 'rgba(45,130,190,0.20)';
      ctx.fillRect(X + 1, Y + 1, tile - 2, tile - 2);
      ctx.strokeStyle = 'rgba(140,205,240,0.55)';
      ctx.lineWidth = 1.3;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(X + 2.5, Y + 2.5, tile - 5, tile - 5);
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(190,235,255,0.6)';
      ctx.beginPath();
      const wy = Y + tile * 0.55;
      ctx.moveTo(X + tile * 0.2, wy);
      ctx.quadraticCurveTo(X + tile * 0.5, wy - tile * 0.09, X + tile * 0.8, wy);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // One label for the whole tide, on its first charted cell.
  const labelled = maze.tideCells.find((c) => game.explored.has(cellKey(c.x, c.y)));
  if (labelled) {
    ctx.fillStyle = '#bfe9ff';
    ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText(flooded ? 'TIDE' : 'tide', px(labelled.x) + tile / 2, py(labelled.y) + tile * 0.3);
  }
}

function drawShade(ctx, game, px, py, tile, now) {
  const shade = game.shade;
  if (!shade || !shade.active) return;
  const dist = Math.hypot(shade.fx - game.player.fx, shade.fy - game.player.fy);
  const charted = game.explored.has(cellKey(shade.x, shade.y));
  if (!charted && dist > 4.5) return; // it hunts unseen until it is close
  const P = PALETTE;
  const cx = px(shade.fx) + tile / 2;
  const cy = py(shade.fy) + tile / 2;
  const s = tile * 0.42;
  const drift = Math.sin(now * 2.2) * tile * 0.04;
  ctx.save();
  ctx.translate(cx, cy + drift);
  const glow = ctx.createRadialGradient(0, 0, 1, 0, 0, tile * 0.85);
  glow.addColorStop(0, 'rgba(138,106,255,0.32)');
  glow.addColorStop(1, 'rgba(138,106,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 0.85, -tile * 0.85, tile * 1.7, tile * 1.7);
  ctx.fillStyle = P.shadeCore;
  ctx.beginPath();
  ctx.moveTo(-s * 0.8, s * 0.95);
  ctx.quadraticCurveTo(-s * 1.0, -s * 0.5, 0, -s * 1.05);
  ctx.quadraticCurveTo(s * 1.0, -s * 0.5, s * 0.8, s * 0.95);
  ctx.quadraticCurveTo(s * 0.4, s * 0.6, 0, s * 0.95);
  ctx.quadraticCurveTo(-s * 0.4, s * 0.6, -s * 0.8, s * 0.95);
  ctx.fill();
  ctx.strokeStyle = 'rgba(170,140,255,0.65)';
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.fillStyle = '#c9b3ff';
  ctx.beginPath();
  ctx.arc(-s * 0.3, -s * 0.35, s * 0.13, 0, Math.PI * 2);
  ctx.arc(s * 0.3, -s * 0.35, s * 0.13, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#c9b3ff';
  ctx.font = `800 ${Math.max(8, tile * 0.24)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('SHADE', cx, cy + tile * 0.52);
}

function drawPlayer(ctx, game, cx, cy, tile, now) {
  const P = PALETTE;
  const p = game.player;
  const moving = p.moving;
  const bob = moving ? Math.abs(Math.sin(now * 14)) * tile * 0.06 : Math.sin(now * 2) * tile * 0.02;
  const s = tile * 0.46; // the keeper stands 1.6x the old explorer
  const squash = p.squash || 0;
  ctx.save();
  ctx.translate(cx, cy - bob);
  ctx.scale(1 + squash * 0.16, 1 - squash * 0.22);
  // Lantern glow ring: its reach is the oil's reach.
  const ringR = tile * (0.55 + 0.35 * (game.lightRadius / 3.35)) * (1 + 0.05 * Math.sin(now * 3));
  const glow = ctx.createRadialGradient(s * 0.8, s * 0.2, 1, s * 0.8, s * 0.2, ringR);
  glow.addColorStop(0, 'rgba(255,205,105,0.5)');
  glow.addColorStop(1, 'rgba(255,205,105,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile * 1.2, -tile * 1.2, tile * 2.4, tile * 2.4);
  ctx.strokeStyle = 'rgba(255,205,105,0.35)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, ringR * 0.62, 0, Math.PI * 2);
  ctx.stroke();
  // Bubble shield.
  if (game.shield) {
    ctx.strokeStyle = 'rgba(122,217,255,0.85)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, -s * 0.1, s * 1.28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(122,217,255,0.10)';
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.arc(-s * 0.5, -s * 0.75, s * 0.13, 0, Math.PI * 2);
    ctx.fill();
  }
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(0, s * 1.0 + bob, s * 0.8, s * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak.
  ctx.fillStyle = '#b85a24';
  ctx.beginPath();
  ctx.moveTo(-s * 0.74, s * 0.95);
  ctx.quadraticCurveTo(-s * 0.88, -s * 0.2, 0, -s * 0.92);
  ctx.quadraticCurveTo(s * 0.88, -s * 0.2, s * 0.74, s * 0.95);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8873f';
  ctx.beginPath();
  ctx.moveTo(-s * 0.46, s * 0.95);
  ctx.quadraticCurveTo(-s * 0.52, -s * 0.1, 0, -s * 0.66);
  ctx.quadraticCurveTo(s * 0.52, -s * 0.1, s * 0.46, s * 0.95);
  ctx.closePath();
  ctx.fill();
  // Scarf, streaming behind the walk.
  const flutter = Math.sin(now * (moving ? 11 : 3)) * s * 0.08;
  ctx.fillStyle = '#c22e3e';
  ctx.beginPath();
  ctx.moveTo(-p.face * s * 0.3, -s * 0.55);
  ctx.quadraticCurveTo(-p.face * s * 1.05, -s * 0.4 + flutter, -p.face * s * 1.15, -s * 0.05 + flutter);
  ctx.quadraticCurveTo(-p.face * s * 0.6, -s * 0.18, -p.face * s * 0.28, -s * 0.3);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(-s * 0.34, -s * 0.62, s * 0.68, s * 0.2);
  // Face.
  ctx.fillStyle = '#ffd9b0';
  ctx.beginPath();
  ctx.arc(p.face * s * 0.08, -s * 0.62, s * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a1a0e';
  ctx.beginPath();
  ctx.arc(p.face * s * 0.08 - s * 0.12, -s * 0.66, s * 0.06, 0, Math.PI * 2);
  ctx.arc(p.face * s * 0.08 + s * 0.12, -s * 0.66, s * 0.06, 0, Math.PI * 2);
  ctx.fill();
  // Keeper's hat: wide brim and crown.
  ctx.fillStyle = '#5a3a1a';
  ctx.beginPath();
  ctx.ellipse(0, -s * 0.86, s * 0.62, s * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#7a4f22';
  ctx.beginPath();
  ctx.moveTo(-s * 0.34, -s * 0.86);
  ctx.quadraticCurveTo(-s * 0.3, -s * 1.28, 0, -s * 1.3);
  ctx.quadraticCurveTo(s * 0.3, -s * 1.28, s * 0.34, -s * 0.86);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = P.amber;
  ctx.fillRect(-s * 0.34, -s * 0.96, s * 0.68, s * 0.09);
  // Lantern in hand.
  ctx.fillStyle = '#3a2c14';
  ctx.fillRect(s * 0.6, -s * 0.02, s * 0.44, s * 0.56);
  ctx.fillStyle = oilIsLow(game.oil) ? '#ff9a5c' : P.amberSoft;
  ctx.fillRect(s * 0.68, s * 0.06, s * 0.28, s * 0.4);
  ctx.strokeStyle = '#3a2c14';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(s * 0.82, -s * 0.06, s * 0.14, Math.PI, 0);
  ctx.stroke();
  ctx.restore();
}

export function drawPanel(ctx, game, now) {
  const P = PALETTE;
  const theme = THEMES[game.level];
  const x0 = PANEL_X;
  const w = VIEW_W - PANEL_X;
  ctx.fillStyle = P.bgPanel;
  ctx.fillRect(x0, 0, w, VIEW_H);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(x0, 0, 3, VIEW_H);

  ctx.textAlign = 'left';
  ctx.fillStyle = P.amber;
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.fillText('EMBERWAKE', x0 + 22, 42);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 12.5px system-ui, sans-serif';
  ctx.fillText('Chart the sunken vaults before the tide returns.', x0 + 22, 63);
  ctx.fillStyle = theme.accent;
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.fillText(`LEVEL ${game.level + 1} / 5 — ${theme.name.toUpperCase()}`, x0 + 22, 86);

  const grade = (game.state === 'complete' || game.state === 'victory')
    ? game.lastGrade
    : (game.gradePreview || 'C');
  const stats = [
    ['TIME', formatTime(game.time)],
    ['STEPS', `${game.steps}`],
    ['PAR', `${game.maze.par}`],
    ['GEMS', `${game.gemsGot} / ${game.maze.gems.length}`],
    ['SCORE', `${game.score}`],
    ['GRADE', grade],
  ];
  const bw = (w - 44 - 10) / 2;
  stats.forEach(([label, value], i) => {
    const bx = x0 + 22 + (i % 2) * (bw + 10);
    const by = 96 + Math.floor(i / 2) * 60;
    ctx.fillStyle = '#0d1322';
    roundRect(ctx, bx, by, bw, 52, 8);
    ctx.fill();
    ctx.strokeStyle = P.panelEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = P.inkDim;
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText(label, bx + 12, by + 18);
    ctx.fillStyle = label === 'TIME' ? P.amberSoft : label === 'GRADE' ? P.exit : P.ink;
    ctx.font = '800 23px system-ui, sans-serif';
    ctx.fillText(value, bx + 12, by + 43);
  });

  // Lantern oil meter: the wrong-turn budget, always in view.
  const flasksLeft = game.maze.flasks.filter((f) => !f.taken).length;
  ctx.fillStyle = P.inkDim;
  ctx.font = '700 11px system-ui, sans-serif';
  ctx.fillText('LANTERN OIL', x0 + 22, 288);
  ctx.textAlign = 'right';
  ctx.fillStyle = oilIsLow(game.oil) ? P.oilLow : P.amberSoft;
  ctx.font = '800 12px system-ui, sans-serif';
  ctx.fillText(`${Math.round(game.oil)}% · ${flasksLeft} flask${flasksLeft === 1 ? '' : 's'} left`, x0 + w - 22, 288);
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0d1322';
  roundRect(ctx, x0 + 22, 294, w - 44, 15, 6);
  ctx.fill();
  const oilFrac = clamp(game.oil / 100, 0, 1);
  ctx.fillStyle = oilIsLow(game.oil) ? P.oilLow : P.oil;
  if (oilFrac > 0.01) {
    roundRect(ctx, x0 + 24, 296, (w - 48) * oilFrac, 11, 5);
    ctx.fill();
  }
  ctx.strokeStyle = P.panelEdge;
  roundRect(ctx, x0 + 22, 294, w - 44, 15, 6);
  ctx.stroke();

  // Status lines: keys, torches, shield, tide, shade — the run's stakes.
  const lines = [];
  if (game.maze.gates.length > 0) {
    const anyClosed = game.maze.gates.some((g) => !g.open);
    lines.push({
      text: game.keysHeld > 0 ? `KEY x${game.keysHeld} — find the ember gate`
        : anyClosed ? 'An ember gate blocks the way. Find its key.' : 'Every ember gate stands open.',
      color: game.keysHeld > 0 ? P.key : anyClosed ? P.inkDim : P.good,
    });
  }
  const litTorches = game.maze.torches.filter((t) => t.lit).length;
  lines.push({
    text: `Torches lit ${litTorches}/${game.maze.torches.length} — lit torches are respawn points`,
    color: litTorches > 0 ? P.amberSoft : P.inkDim,
  });
  if (game.maze.shieldPickup) {
    lines.push({
      text: game.shield ? 'BUBBLE SHIELD ready — absorbs one hit'
        : game.maze.shieldPickup.taken ? 'Shield spent. Mind the shade and urchins.'
          : 'A bubble shield glints somewhere off-route',
      color: game.shield ? P.shield : P.inkDim,
    });
  }
  if (game.maze.tideCells.length > 0) {
    const flooded = tideFlooded(game.steps);
    lines.push({
      text: flooded ? `TIDE FLOODED — drains in ${stepsToTideChange(game.steps)} steps`
        : `Tide dry — floods in ${stepsToTideChange(game.steps)} steps`,
      color: flooded ? '#7ad9ff' : P.inkDim,
    });
  }
  if (game.shade && game.shade.active) {
    const d = game.shadeDist;
    lines.push({
      text: d <= 3 ? 'THE SHADE IS CLOSE — run for a torch!'
        : Number.isFinite(d) ? `The shade hunts ${d} cells behind you` : 'The shade stirs somewhere in the dark',
      color: d <= 3 ? P.danger : '#b3a3e0',
    });
  }
  ctx.font = '700 13px system-ui, sans-serif';
  lines.slice(0, 4).forEach((line, i) => {
    ctx.fillStyle = line.color;
    ctx.fillText(line.text, x0 + 22, 334 + i * 20);
  });

  drawChart(ctx, game, now, x0 + 22, 420, w - 44, 194);

  ctx.textAlign = 'left';
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 12px system-ui, sans-serif';
  const controls = [
    'Move: WASD / arrows, or click a cell · R restart · P pause',
    'M music on/off · Gems +25 · Key +40 · Torch +15 · Exit +100',
    'Oil burns per step — flasks refill it. Wrong turns cost light.',
  ];
  controls.forEach((line, i) => ctx.fillText(line, x0 + 22, 636 + i * 19));

  if (game.message) {
    ctx.fillStyle = 'rgba(255,179,71,0.14)';
    roundRect(ctx, x0 + 22, 682, w - 44, 30, 7);
    ctx.fill();
    ctx.fillStyle = P.amberSoft;
    ctx.font = '700 13.5px system-ui, sans-serif';
    ctx.fillText(game.message, x0 + 34, 702);
  }
}

// The parchment vault chart: warm paper, ink walls, the keeper's route
// inked in as it is walked, a compass rose, and the exit marked with a
// red X. Unexplored paper stays blank — the chart fills as you go.
function drawChart(ctx, game, now, x, y, w, h) {
  const P = PALETTE;
  const { maze } = game;
  const paperGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  paperGrad.addColorStop(0, P.paper);
  paperGrad.addColorStop(1, P.paperDark);
  ctx.fillStyle = paperGrad;
  roundRect(ctx, x, y, w, h, 9);
  ctx.fill();
  ctx.strokeStyle = P.paperInk;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  // Paper speckle.
  ctx.fillStyle = 'rgba(120,85,30,0.16)';
  for (let i = 0; i < 40; i++) {
    const sx = x + ((i * 73) % (w - 16)) + 8;
    const sy = y + ((i * 47) % (h - 16)) + 8;
    ctx.fillRect(sx, sy, 2, 2);
  }
  const pct = Math.round((game.explored.size / (maze.cols * maze.rows)) * 100);
  ctx.fillStyle = P.paperInk;
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('VAULT CHART', x + 12, y + 21);
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText(`inked as you explore · ${pct}%`, x + 112, y + 21);
  drawCompassRose(ctx, x + w - 26, y + 24, 15);

  const mapX = x + 12;
  const mapY = y + 32;
  const mapW = w - 24;
  const mapH = h - 44;
  const cs = Math.min(mapW / maze.cols, mapH / maze.rows);
  const ox = mapX + (mapW - cs * maze.cols) / 2;
  const oy = mapY + (mapH - cs * maze.rows) / 2;
  const cellCx = (cx) => ox + (cx + 0.5) * cs;
  const cellCy = (cy) => oy + (cy + 0.5) * cs;

  // Charted floors get a pale wash; walls are inked strokes.
  for (let cy = 0; cy < maze.rows; cy++) {
    for (let cx = 0; cx < maze.cols; cx++) {
      if (!game.explored.has(cellKey(cx, cy))) continue;
      ctx.fillStyle = 'rgba(255,246,220,0.55)';
      ctx.fillRect(ox + cx * cs, oy + cy * cs, cs, cs);
      const c = maze.cells[cy][cx];
      ctx.strokeStyle = P.paperInk;
      ctx.lineWidth = Math.max(1.4, cs * 0.3);
      ctx.beginPath();
      if (c.walls.n) { ctx.moveTo(ox + cx * cs, oy + cy * cs); ctx.lineTo(ox + (cx + 1) * cs, oy + cy * cs); }
      if (c.walls.w) { ctx.moveTo(ox + cx * cs, oy + cy * cs); ctx.lineTo(ox + cx * cs, oy + (cy + 1) * cs); }
      if (cy === maze.rows - 1 && c.walls.s) { ctx.moveTo(ox + cx * cs, oy + (cy + 1) * cs); ctx.lineTo(ox + (cx + 1) * cs, oy + (cy + 1) * cs); }
      if (cx === maze.cols - 1 && c.walls.e) { ctx.moveTo(ox + (cx + 1) * cs, oy + cy * cs); ctx.lineTo(ox + (cx + 1) * cs, oy + (cy + 1) * cs); }
      ctx.stroke();
    }
  }

  // The inked route trail: everywhere the keeper has actually walked.
  if (game.trail && game.trail.length > 1) {
    ctx.strokeStyle = P.paperRoute;
    ctx.lineWidth = Math.max(1.6, cs * 0.24);
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cellCx(game.trail[0].x), cellCy(game.trail[0].y));
    for (let i = 1; i < game.trail.length; i++) ctx.lineTo(cellCx(game.trail[i].x), cellCy(game.trail[i].y));
    ctx.stroke();
  }

  for (const gem of maze.gems) {
    if (gem.taken || !game.explored.has(cellKey(gem.x, gem.y))) continue;
    ctx.fillStyle = '#1e7fa8';
    ctx.beginPath();
    ctx.arc(cellCx(gem.x), cellCy(gem.y), Math.max(1.6, cs * 0.22), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const flask of maze.flasks) {
    if (flask.taken || !game.explored.has(cellKey(flask.x, flask.y))) continue;
    ctx.fillStyle = '#c47b12';
    ctx.fillRect(cellCx(flask.x) - cs * 0.18, cellCy(flask.y) - cs * 0.18, cs * 0.36, cs * 0.36);
  }
  for (const torch of maze.torches) {
    if (!game.explored.has(cellKey(torch.x, torch.y))) continue;
    ctx.fillStyle = torch.lit ? '#e07b1e' : '#9a8a68';
    ctx.beginPath();
    ctx.arc(cellCx(torch.x), cellCy(torch.y), Math.max(1.8, cs * 0.26), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const key of maze.keys) {
    if (key.taken || !game.explored.has(cellKey(key.x, key.y))) continue;
    ctx.fillStyle = '#b8860b';
    ctx.beginPath();
    ctx.arc(cellCx(key.x), cellCy(key.y), Math.max(2, cs * 0.3), 0, Math.PI * 2);
    ctx.fill();
  }
  for (const gate of maze.gates) {
    if (!game.explored.has(cellKey(gate.x, gate.y))) continue;
    ctx.fillStyle = gate.open ? '#a8875a' : '#c2521e';
    ctx.fillRect(ox + gate.x * cs + cs * 0.15, oy + gate.y * cs + cs * 0.15, cs * 0.7, cs * 0.7);
  }
  for (const cell of maze.tideCells) {
    if (!game.explored.has(cellKey(cell.x, cell.y))) continue;
    ctx.fillStyle = tideFlooded(game.steps) ? '#2d82be' : 'rgba(45,130,190,0.45)';
    ctx.fillRect(ox + cell.x * cs + 1, oy + cell.y * cs + 1, cs - 2, cs - 2);
  }
  if (game.shade && game.shade.active && game.explored.has(cellKey(game.shade.x, game.shade.y))) {
    ctx.fillStyle = '#5a3fa8';
    ctx.beginPath();
    ctx.arc(cellCx(game.shade.x), cellCy(game.shade.y), Math.max(2, cs * 0.3), 0, Math.PI * 2);
    ctx.fill();
  }

  // The exit: a red X and its name, always charted — the way out is
  // marked, the route is earned.
  const ex = cellCx(maze.exit.x);
  const ey = cellCy(maze.exit.y);
  const xs = Math.max(4, cs * 0.42);
  ctx.strokeStyle = P.paperExit;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(ex - xs, ey - xs);
  ctx.lineTo(ex + xs, ey + xs);
  ctx.moveTo(ex + xs, ey - xs);
  ctx.lineTo(ex - xs, ey + xs);
  ctx.stroke();
  ctx.fillStyle = P.paperExit;
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  const exitLabelY = ey - xs - 3 < mapY + 10 ? ey + xs + 12 : ey - xs - 3;
  ctx.fillText('EXIT', clamp(ex, mapX + 20, mapX + mapW - 20), exitLabelY);

  // Keeper.
  const pulse = 0.5 + 0.5 * Math.sin(now * 3);
  ctx.strokeStyle = P.paperInk;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(cellCx(game.player.fx), cellCy(game.player.fy), Math.max(3, cs * (0.4 + pulse * 0.08)), 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#e07b1e';
  ctx.beginPath();
  ctx.arc(cellCx(game.player.fx), cellCy(game.player.fy), Math.max(2, cs * 0.24), 0, Math.PI * 2);
  ctx.fill();
}

function drawCompassRose(ctx, cx, cy, r) {
  const P = PALETTE;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = P.paperInk;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const len = i % 2 === 0 ? r * 0.92 : r * 0.55;
    ctx.fillStyle = i % 2 === 0 ? P.paperInk : 'rgba(74,52,24,0.45)';
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a + 0.32) * r * 0.22, Math.sin(a + 0.32) * r * 0.22);
    ctx.lineTo(Math.cos(a - 0.32) * r * 0.22, Math.sin(a - 0.32) * r * 0.22);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = P.paperExit;
  ctx.font = '800 9px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('N', 0, -r - 3);
  ctx.restore();
}

export function drawTitleOverlay(ctx, game) {
  const P = PALETTE;
  ctx.fillStyle = 'rgba(5,8,16,0.55)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 560;
  const bh = 300;
  const bx = (PANEL_X - bw) / 2;
  const by = (VIEW_H - bh) / 2 - 30;
  ctx.fillStyle = 'rgba(13,19,34,0.94)';
  roundRect(ctx, bx, by, bw, bh, 16);
  ctx.fill();
  ctx.strokeStyle = P.amber;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = P.amber;
  ctx.font = '900 52px system-ui, sans-serif';
  ctx.fillText('EMBERWAKE', PANEL_X / 2, by + 66);
  ctx.fillStyle = P.ink;
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText('Chart the sunken vaults before the tide returns.', PANEL_X / 2, by + 98);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText('Five vaults, one lantern, a parchment chart that inks as you walk.', PANEL_X / 2, by + 128);
  ctx.fillText('Oil burns with every step. Torches are checkpoints. Something hunts.', PANEL_X / 2, by + 150);
  ctx.fillText('Keys open ember gates; tides flood the low corridors on a count.', PANEL_X / 2, by + 172);
  ctx.fillStyle = P.exit;
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillText('Press ENTER or click to descend', PANEL_X / 2, by + 216);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText('WASD / arrows to walk · click a cell to pathfind · R restart · M music', PANEL_X / 2, by + 246);
}

export function drawCompleteOverlay(ctx, game) {
  const P = PALETTE;
  ctx.fillStyle = 'rgba(5,8,16,0.46)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 500;
  const bh = 360;
  const bx = (PANEL_X - bw) / 2;
  const by = (VIEW_H - bh) / 2 - 20;
  ctx.fillStyle = 'rgba(13,19,34,0.95)';
  roundRect(ctx, bx, by, bw, bh, 16);
  ctx.fill();
  ctx.strokeStyle = P.exit;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.fillStyle = P.exit;
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.fillText(game.state === 'victory' ? 'ALL VAULTS CHARTED' : `LEVEL ${game.level + 1} CLEAR`, PANEL_X / 2, by + 54);

  // The escape-grade stamp: inked hard onto the chart, slightly crooked.
  drawGradeStamp(ctx, PANEL_X / 2, by + 128, game.lastGrade || 'C');

  ctx.fillStyle = P.ink;
  ctx.font = '700 17px system-ui, sans-serif';
  const rows = [
    ['Time', formatTime(game.time)],
    ['Steps', `${game.steps}  (par ${game.maze.par})`],
    ['Gems', `${game.gemsGot} / ${game.maze.gems.length}`],
    ['Score', `${game.score}`],
  ];
  if (game.best[game.level]) rows.push(['Best time', formatTime(game.best[game.level].time)]);
  rows.forEach(([k, v], i) => {
    ctx.textAlign = 'left';
    ctx.fillStyle = P.inkDim;
    ctx.fillText(k, bx + 80, by + 196 + i * 27);
    ctx.textAlign = 'right';
    ctx.fillStyle = P.ink;
    ctx.fillText(v, bx + bw - 80, by + 196 + i * 27);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = P.amberSoft;
  ctx.font = '800 16px system-ui, sans-serif';
  const nextTheme = game.state === 'victory' ? null : THEMES[game.level + 1];
  ctx.fillText(
    game.state === 'victory'
      ? `Total score ${game.totalScore} — press R to chart again`
      : `Next vault: ${nextTheme.name} — in ${Math.max(0, Math.ceil(game.nextIn))}… (Enter to go now)`,
    PANEL_X / 2,
    by + bh - 22,
  );
}

function drawGradeStamp(ctx, cx, cy, grade) {
  const colors = { S: '#ffd94d', A: '#52ffa8', B: '#4dd8ff', C: '#ff9a5c' };
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.09);
  ctx.strokeStyle = colors[grade] || '#eef2ff';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(0, 0, 44, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, 36, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = colors[grade] || '#eef2ff';
  ctx.font = '900 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(grade, 0, 19);
  ctx.font = '800 10px system-ui, sans-serif';
  ctx.fillText('ESCAPE GRADE', 0, 62);
  ctx.restore();
}

export function drawPausedOverlay(ctx) {
  ctx.fillStyle = 'rgba(5,8,16,0.6)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  ctx.fillStyle = PALETTE.ink;
  ctx.font = '900 36px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PAUSED', PANEL_X / 2, VIEW_H / 2);
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillStyle = PALETTE.inkDim;
  ctx.fillText('Press P to keep walking', PANEL_X / 2, VIEW_H / 2 + 30);
}
