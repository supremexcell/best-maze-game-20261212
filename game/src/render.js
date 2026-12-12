// All drawing for Lantern Deep: stone maze, lantern light, fog of war,
// the explorer, the side panel with HUD and the filling minimap, overlays.

import { VIEW_W, VIEW_H, PANEL_X, VIEW_PAD, PALETTE, LANTERN_RADIUS, formatTime } from './config.js';
import { cellKey } from './maze.js';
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

  ctx.fillStyle = P.bgDeep;
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);

  const shake = game.juice.shakeOffset();
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, PANEL_X, VIEW_H);
  ctx.clip();
  ctx.translate(shake.x, shake.y);

  const px = (cx) => cam.ox + cx * tile;
  const py = (cy) => cam.oy + cy * tile;
  const playerPx = { x: px(game.player.fx) + tile / 2, y: py(game.player.fy) + tile / 2 };

  // Floors, shaded by noise so the stone never reads flat.
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const explored = game.explored.has(cellKey(x, y));
      const n = noise(x * 0.55, y * 0.55) * 0.5 + noise(x * 1.7 + 9, y * 1.7) * 0.28;
      const base = (x + y) % 2 === 0 ? P.floorA : P.floorB;
      ctx.fillStyle = explored ? shade(base, 1.12 + n * 0.35) : shade(base, 0.5);
      ctx.fillRect(px(x), py(y), tile + 1, tile + 1);
      if (explored && noise(x * 3.1 + 40, y * 3.1) > 0.55) {
        ctx.strokeStyle = 'rgba(10,14,24,0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(px(x) + tile * 0.2, py(y) + tile * 0.7);
        ctx.lineTo(px(x) + tile * 0.5, py(y) + tile * 0.45);
        ctx.lineTo(px(x) + tile * 0.78, py(y) + tile * 0.62);
        ctx.stroke();
      }
    }
  }

  // Start marker: a worn rug of amber dust.
  ctx.fillStyle = 'rgba(255,179,71,0.16)';
  ctx.fillRect(px(maze.start.x) + 3, py(maze.start.y) + 3, tile - 6, tile - 6);
  ctx.fillStyle = P.amberSoft;
  ctx.font = `700 ${Math.max(9, tile * 0.3)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillText('START', px(maze.start.x) + tile / 2, py(maze.start.y) + tile * 0.62);

  drawExit(ctx, game, px(maze.exit.x) + tile / 2, py(maze.exit.y) + tile / 2, tile, now);

  for (const gem of maze.gems) {
    if (gem.taken || !game.explored.has(cellKey(gem.x, gem.y))) continue;
    drawGem(ctx, px(gem.x) + tile / 2, py(gem.y) + tile / 2, tile, gem.hue, now);
  }
  for (const key of maze.keys) {
    if (key.taken || !game.explored.has(cellKey(key.x, key.y))) continue;
    drawKey(ctx, px(key.x) + tile / 2, py(key.y) + tile / 2, tile, now);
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

  drawPlayer(ctx, game, playerPx.x, playerPx.y, tile, now);

  // Lantern light: bright core, warm falloff; explored-but-dark cells dim.
  const lightR = LANTERN_RADIUS * tile;
  const grad = ctx.createRadialGradient(playerPx.x, playerPx.y, tile * 0.4, playerPx.x, playerPx.y, lightR);
  grad.addColorStop(0, 'rgba(255,196,96,0.13)');
  grad.addColorStop(0.55, 'rgba(255,170,70,0.04)');
  grad.addColorStop(1, 'rgba(4,6,12,0.30)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);

  // Fog: unexplored stone is swallowed; seen stone keeps a memory of light.
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      const dx = x + 0.5 - (game.player.fx + 0.5);
      const dy = y + 0.5 - (game.player.fy + 0.5);
      const dist = Math.hypot(dx, dy);
      if (dist <= LANTERN_RADIUS) continue;
      const explored = game.explored.has(cellKey(x, y));
      const a = explored ? clamp(0.08 + (dist - LANTERN_RADIUS) * 0.055, 0.08, 0.32) : 0.68;
      ctx.fillStyle = `rgba(4,6,12,${a})`;
      ctx.fillRect(px(x), py(y), tile + 1, tile + 1);
    }
  }

  // Exit light leaks through the dark so the way out is always worth finding.
  const exitPx = { x: px(maze.exit.x) + tile / 2, y: py(maze.exit.y) + tile / 2 };
  const pulse = 0.5 + 0.5 * Math.sin(now * 2.4);
  const glow = ctx.createRadialGradient(exitPx.x, exitPx.y, 2, exitPx.x, exitPx.y, tile * (1.5 + pulse * 0.4));
  glow.addColorStop(0, 'rgba(82,255,168,0.30)');
  glow.addColorStop(1, 'rgba(82,255,168,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(exitPx.x - tile * 2.2, exitPx.y - tile * 2.2, tile * 4.4, tile * 4.4);
  if (exitPx.x < 0 || exitPx.x > PANEL_X || exitPx.y < 0 || exitPx.y > VIEW_H) {
    const ex = clamp(exitPx.x, 44, PANEL_X - 44);
    const ey = clamp(exitPx.y, 40, VIEW_H - 40);
    ctx.fillStyle = P.exit;
    ctx.font = '800 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('EXIT', ex, ey);
    ctx.beginPath();
    ctx.arc(ex, ey + 12, 5 + pulse * 2, 0, Math.PI * 2);
    ctx.fill();
  }

  game.juice.draw(ctx);
  ctx.restore();
}

function drawWalls(ctx, game, px, py, tile) {
  const { maze, noise } = game;
  const P = PALETTE;
  const t = Math.max(5, tile * 0.20);
  const wallRect = (x, y, w, h, seedX, seedY) => {
    const n = noise(seedX * 0.9, seedY * 0.9);
    const g = ctx.createLinearGradient(x, y, x, y + h);
    g.addColorStop(0, shade(P.wallTop, 1 + n * 0.16));
    g.addColorStop(0.35, shade(P.wallFace, 1 + n * 0.14));
    g.addColorStop(1, shade(P.wallShadow, 1.15));
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = 'rgba(230,238,255,0.28)';
    if (w >= h) ctx.fillRect(x, y, w, Math.max(1.5, h * 0.22));
    else ctx.fillRect(x, y, Math.max(1.5, w * 0.22), h);
    ctx.fillStyle = 'rgba(8,12,22,0.35)';
    const dots = 2;
    for (let i = 0; i < dots; i++) {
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

function drawExit(ctx, game, cx, cy, tile, now) {
  const P = PALETTE;
  const pulse = 0.5 + 0.5 * Math.sin(now * 2.4);
  const r = tile * (0.34 + pulse * 0.05);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = P.exit;
  ctx.lineWidth = Math.max(2.5, tile * 0.09);
  ctx.beginPath();
  ctx.arc(0, 0, r, now * 0.9, now * 0.9 + Math.PI * 1.5);
  ctx.stroke();
  ctx.strokeStyle = P.exitCore;
  ctx.lineWidth = Math.max(1.5, tile * 0.05);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.68, -now * 1.3, -now * 1.3 + Math.PI * 1.4);
  ctx.stroke();
  ctx.fillStyle = P.exitCore;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = P.exit;
  ctx.font = `800 ${Math.max(10, tile * 0.34)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  const labelAbove = cy - r - 6 > tile * 0.85;
  ctx.fillText('EXIT', cx, labelAbove ? cy - r - 6 : cy + r + Math.max(12, tile * 0.36));
}

function drawGem(ctx, cx, cy, tile, hue, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.6 + cx * 0.05) * tile * 0.05;
  const s = tile * 0.21;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.fillStyle = hue === 0 ? P.gem : P.gemAlt;
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.75, 0);
  ctx.lineTo(0, s);
  ctx.lineTo(-s * 0.75, 0);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.4, -s * 0.1);
  ctx.lineTo(-s * 0.1, -s * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawKey(ctx, cx, cy, tile, now) {
  const P = PALETTE;
  const bob = Math.sin(now * 2.2 + cy * 0.04) * tile * 0.05;
  const s = tile * 0.2;
  ctx.save();
  ctx.translate(cx, cy + bob);
  ctx.strokeStyle = P.key;
  ctx.lineWidth = Math.max(2, tile * 0.08);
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
  ctx.fillStyle = `rgba(255,120,71,${0.16 * flick})`;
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
}

function drawPlayer(ctx, game, cx, cy, tile, now) {
  const P = PALETTE;
  const moving = game.player.moving;
  const bob = moving ? Math.abs(Math.sin(now * 14)) * tile * 0.05 : Math.sin(now * 2) * tile * 0.02;
  const s = tile * 0.30;
  ctx.save();
  ctx.translate(cx, cy - bob);
  // Lantern glow in hand.
  const glow = ctx.createRadialGradient(s * 0.85, s * 0.25, 1, s * 0.85, s * 0.25, tile * 0.85);
  glow.addColorStop(0, 'rgba(255,200,100,0.5)');
  glow.addColorStop(1, 'rgba(255,200,100,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(-tile, -tile, tile * 2, tile * 2);
  // Shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(0, s * 0.95 + bob, s * 0.75, s * 0.24, 0, 0, Math.PI * 2);
  ctx.fill();
  // Cloak.
  ctx.fillStyle = '#c96a2e';
  ctx.beginPath();
  ctx.moveTo(-s * 0.72, s * 0.9);
  ctx.quadraticCurveTo(-s * 0.85, -s * 0.2, 0, -s * 0.95);
  ctx.quadraticCurveTo(s * 0.85, -s * 0.2, s * 0.72, s * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#e8873f';
  ctx.beginPath();
  ctx.moveTo(-s * 0.45, s * 0.9);
  ctx.quadraticCurveTo(-s * 0.5, -s * 0.1, 0, -s * 0.7);
  ctx.quadraticCurveTo(s * 0.5, -s * 0.1, s * 0.45, s * 0.9);
  ctx.closePath();
  ctx.fill();
  // Hood + face.
  ctx.fillStyle = '#8a4a1f';
  ctx.beginPath();
  ctx.arc(0, -s * 0.55, s * 0.52, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffd9b0';
  ctx.beginPath();
  ctx.arc(game.player.face * s * 0.1, -s * 0.5, s * 0.34, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#2a1a0e';
  ctx.beginPath();
  ctx.arc(game.player.face * s * 0.1 - s * 0.12, -s * 0.55, s * 0.06, 0, Math.PI * 2);
  ctx.arc(game.player.face * s * 0.1 + s * 0.12, -s * 0.55, s * 0.06, 0, Math.PI * 2);
  ctx.fill();
  // Lantern.
  ctx.fillStyle = '#3a2c14';
  ctx.fillRect(s * 0.62, s * 0.02, s * 0.42, s * 0.52);
  ctx.fillStyle = P.amberSoft;
  ctx.fillRect(s * 0.69, s * 0.1, s * 0.28, s * 0.36);
  ctx.restore();
}

export function drawPanel(ctx, game, now) {
  const P = PALETTE;
  const x0 = PANEL_X;
  const w = VIEW_W - PANEL_X;
  ctx.fillStyle = P.bgPanel;
  ctx.fillRect(x0, 0, w, VIEW_H);
  ctx.fillStyle = P.panelEdge;
  ctx.fillRect(x0, 0, 3, VIEW_H);

  ctx.textAlign = 'left';
  ctx.fillStyle = P.amber;
  ctx.font = '900 30px system-ui, sans-serif';
  ctx.fillText('LANTERN DEEP', x0 + 22, 44);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText('Carry the light out of the stone maze.', x0 + 22, 66);

  const stats = [
    ['LEVEL', `${game.level + 1} / 5`],
    ['TIME', formatTime(game.time)],
    ['STEPS', `${game.steps}`],
    ['PAR', `${game.maze.par}`],
    ['GEMS', `${game.gemsGot} / ${game.maze.gems.length}`],
    ['SCORE', `${game.score}`],
  ];
  const bw = (w - 44 - 10) / 2;
  stats.forEach(([label, value], i) => {
    const bx = x0 + 22 + (i % 2) * (bw + 10);
    const by = 82 + Math.floor(i / 2) * 62;
    ctx.fillStyle = '#0d1322';
    roundRect(ctx, bx, by, bw, 54, 8);
    ctx.fill();
    ctx.strokeStyle = P.panelEdge;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = P.inkDim;
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText(label, bx + 12, by + 19);
    ctx.fillStyle = label === 'TIME' ? P.amberSoft : P.ink;
    ctx.font = '800 24px system-ui, sans-serif';
    ctx.fillText(value, bx + 12, by + 45);
  });

  if (game.maze.gates.length > 0) {
    const held = game.keysHeld;
    const anyClosed = game.maze.gates.some((g) => !g.open);
    ctx.fillStyle = held > 0 ? P.key : anyClosed ? P.inkDim : P.good;
    ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillText(
      held > 0 ? `KEY x${held} — find the ember gate` : anyClosed ? 'An ember gate blocks the way. Find its key.' : 'Every ember gate stands open.',
      x0 + 22,
      282,
    );
  }
  if (game.best[game.level]) {
    ctx.fillStyle = P.inkDim;
    ctx.font = '600 12px system-ui, sans-serif';
    ctx.fillText(`Best on this level: ${formatTime(game.best[game.level].time)} in ${game.best[game.level].steps} steps`, x0 + 22, 302);
  }

  drawMinimap(ctx, game, now, x0 + 22, 316, w - 44, 236);

  ctx.textAlign = 'left';
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 12.5px system-ui, sans-serif';
  const lines = [
    'Move: WASD / arrow keys, or click a cell',
    'R restart level   P pause   Enter start',
    'Gems +25 · Key +40 · Exit +100',
    'Fewer steps than par earns 3 stars.',
  ];
  lines.forEach((line, i) => ctx.fillText(line, x0 + 22, 596 + i * 20));

  if (game.message) {
    ctx.fillStyle = 'rgba(255,179,71,0.14)';
    roundRect(ctx, x0 + 22, 682, w - 44, 30, 7);
    ctx.fill();
    ctx.fillStyle = P.amberSoft;
    ctx.font = '700 13.5px system-ui, sans-serif';
    ctx.fillText(game.message, x0 + 34, 702);
  }
}

function drawMinimap(ctx, game, now, x, y, w, h) {
  const P = PALETTE;
  const { maze } = game;
  ctx.fillStyle = '#0d1322';
  roundRect(ctx, x, y, w, h, 9);
  ctx.fill();
  ctx.strokeStyle = P.panelEdge;
  ctx.stroke();
  const pct = Math.round((game.explored.size / (maze.cols * maze.rows)) * 100);
  ctx.fillStyle = P.ink;
  ctx.font = '800 14px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('MAP', x + 12, y + 22);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText(`fills as you explore — ${pct}% lit`, x + 58, y + 22);

  const mapX = x + 12;
  const mapY = y + 32;
  const mapW = w - 24;
  const mapH = h - 46;
  const cs = Math.min(mapW / maze.cols, mapH / maze.rows);
  const ox = mapX + (mapW - cs * maze.cols) / 2;
  const oy = mapY + (mapH - cs * maze.rows) / 2;

  ctx.fillStyle = '#05080f';
  ctx.fillRect(ox, oy, cs * maze.cols, cs * maze.rows);
  for (let cy = 0; cy < maze.rows; cy++) {
    for (let cx = 0; cx < maze.cols; cx++) {
      if (!game.explored.has(cellKey(cx, cy))) {
        ctx.fillStyle = '#101830';
        ctx.fillRect(ox + cx * cs + 0.5, oy + cy * cs + 0.5, cs - 1, cs - 1);
        continue;
      }
      ctx.fillStyle = '#6379ab';
      ctx.fillRect(ox + cx * cs + 0.5, oy + cy * cs + 0.5, cs - 1, cs - 1);
      const c = maze.cells[cy][cx];
      ctx.fillStyle = '#070c18';
      if (c.walls.n) ctx.fillRect(ox + cx * cs - 0.5, oy + cy * cs - cs * 0.2, cs + 1, cs * 0.4);
      if (c.walls.w) ctx.fillRect(ox + cx * cs - cs * 0.2, oy + cy * cs - 0.5, cs * 0.4, cs + 1);
      if (cy === maze.rows - 1 && c.walls.s) ctx.fillRect(ox + cx * cs - 0.5, oy + cy * cs + cs * 0.8, cs + 1, cs * 0.4);
      if (cx === maze.cols - 1 && c.walls.e) ctx.fillRect(ox + cx * cs + cs * 0.8, oy + cy * cs - 0.5, cs * 0.4, cs + 1);
    }
  }
  for (const gem of maze.gems) {
    if (gem.taken || !game.explored.has(cellKey(gem.x, gem.y))) continue;
    ctx.fillStyle = P.gem;
    ctx.fillRect(ox + gem.x * cs + cs * 0.3, oy + gem.y * cs + cs * 0.3, cs * 0.4, cs * 0.4);
  }
  for (const key of maze.keys) {
    if (key.taken || !game.explored.has(cellKey(key.x, key.y))) continue;
    ctx.fillStyle = P.key;
    ctx.beginPath();
    ctx.arc(ox + key.x * cs + cs / 2, oy + key.y * cs + cs / 2, cs * 0.3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const gate of maze.gates) {
    if (!game.explored.has(cellKey(gate.x, gate.y))) continue;
    ctx.fillStyle = gate.open ? '#5a3a28' : P.gate;
    ctx.fillRect(ox + gate.x * cs + cs * 0.15, oy + gate.y * cs + cs * 0.15, cs * 0.7, cs * 0.7);
  }
  // The exit beacon always shows: the way out is marked, the route is not.
  const pulse = 0.5 + 0.5 * Math.sin(now * 2.4);
  ctx.fillStyle = P.exit;
  ctx.beginPath();
  ctx.arc(ox + maze.exit.x * cs + cs / 2, oy + maze.exit.y * cs + cs / 2, cs * (0.34 + pulse * 0.1), 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = P.exit;
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('EXIT', ox + maze.exit.x * cs + cs / 2, oy + maze.exit.y * cs - 4);
  // Player.
  const pxm = ox + (game.player.fx + 0.5) * cs;
  const pym = oy + (game.player.fy + 0.5) * cs;
  ctx.strokeStyle = P.amber;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(pxm, pym, cs * 0.55, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = P.amber;
  ctx.beginPath();
  ctx.arc(pxm, pym, cs * 0.3, 0, Math.PI * 2);
  ctx.fill();
}

export function drawTitleOverlay(ctx, game) {
  const P = PALETTE;
  ctx.fillStyle = 'rgba(5,8,16,0.55)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 520;
  const bh = 250;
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
  ctx.font = '900 44px system-ui, sans-serif';
  ctx.fillText('LANTERN DEEP', PANEL_X / 2, by + 62);
  ctx.fillStyle = P.ink;
  ctx.font = '600 16px system-ui, sans-serif';
  ctx.fillText('Five stone mazes. One lantern. Find every glowing exit.', PANEL_X / 2, by + 94);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 14px system-ui, sans-serif';
  ctx.fillText('Your map fills as you explore. Gems reward detours;', PANEL_X / 2, by + 124);
  ctx.fillText('ember gates need keys. The clock and your steps are counted.', PANEL_X / 2, by + 146);
  ctx.fillStyle = P.exit;
  ctx.font = '800 19px system-ui, sans-serif';
  ctx.fillText('Press ENTER or click to descend', PANEL_X / 2, by + 192);
  ctx.fillStyle = P.inkDim;
  ctx.font = '600 13px system-ui, sans-serif';
  ctx.fillText('WASD / arrows to walk · click a cell to pathfind · R restart', PANEL_X / 2, by + 220);
}

export function drawCompleteOverlay(ctx, game) {
  const P = PALETTE;
  ctx.fillStyle = 'rgba(5,8,16,0.62)';
  ctx.fillRect(0, 0, PANEL_X, VIEW_H);
  const bw = 480;
  const bh = 336;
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
  ctx.fillText(game.state === 'victory' ? 'YOU ESCAPED THE DEEP' : `LEVEL ${game.level + 1} CLEAR`, PANEL_X / 2, by + 56);
  const stars = game.lastStars;
  ctx.font = '900 40px system-ui, sans-serif';
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = i < stars ? P.amber : '#33415f';
    ctx.fillText('★', PANEL_X / 2 + (i - 1) * 52, by + 106);
  }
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
    ctx.fillText(k, bx + 70, by + 146 + i * 28);
    ctx.textAlign = 'right';
    ctx.fillStyle = P.ink;
    ctx.fillText(v, bx + bw - 70, by + 146 + i * 28);
  });
  ctx.textAlign = 'center';
  ctx.fillStyle = P.amberSoft;
  ctx.font = '800 16px system-ui, sans-serif';
  ctx.fillText(
    game.state === 'victory' ? 'Press R to descend again' : `Next maze in ${Math.max(0, Math.ceil(game.nextIn))}… (Enter to go now)`,
    PANEL_X / 2,
    by + bh - 24,
  );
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
