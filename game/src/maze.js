// Maze generation and pathfinding for Lantern Deep.
// A maze is a grid of cells; each cell knows its four walls. Generation is a
// recursive backtracker, then a braid pass knocks out some dead-end walls so
// routes fork instead of forcing one long corridor.

import { mulberry32, shuffle, randInt } from './random.js';

export const DIRS = [
  { name: 'north', dx: 0, dy: -1, wall: 'n', opposite: 's' },
  { name: 'east', dx: 1, dy: 0, wall: 'e', opposite: 'w' },
  { name: 'south', dx: 0, dy: 1, wall: 's', opposite: 'n' },
  { name: 'west', dx: -1, dy: 0, wall: 'w', opposite: 'e' },
];

export function cellKey(x, y) {
  return `${x},${y}`;
}

function freshCell(x, y) {
  return { x, y, walls: { n: true, e: true, s: true, w: true }, visited: false };
}

export function buildMaze(seed, spec) {
  const rng = mulberry32(seed);
  const { cols, rows } = spec;
  const cells = [];
  for (let y = 0; y < rows; y++) {
    const row = [];
    for (let x = 0; x < cols; x++) row.push(freshCell(x, y));
    cells.push(row);
  }
  const at = (x, y) => (x < 0 || y < 0 || x >= cols || y >= rows ? null : cells[y][x]);

  // Recursive backtracker, iterative so big mazes cannot overflow the stack.
  const start = { x: 0, y: rows - 1 };
  const exit = { x: cols - 1, y: 0 };
  const stack = [at(start.x, start.y)];
  stack[0].visited = true;
  while (stack.length > 0) {
    const cur = stack[stack.length - 1];
    const options = [];
    for (const d of DIRS) {
      const next = at(cur.x + d.dx, cur.y + d.dy);
      if (next && !next.visited) options.push({ d, next });
    }
    if (options.length === 0) {
      stack.pop();
      continue;
    }
    const { d, next } = options[Math.floor(rng() * options.length)];
    cur.walls[d.wall] = false;
    next.walls[d.opposite] = false;
    next.visited = true;
    stack.push(next);
  }

  // Braid: open a share of dead ends so the player chooses routes.
  const deadEnds = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const c = cells[y][x];
      const open = DIRS.filter((d) => !c.walls[d.wall]);
      if (open.length === 1) deadEnds.push(c);
    }
  }
  for (const c of shuffle(rng, deadEnds)) {
    if (rng() > spec.braid) continue;
    const closed = DIRS.filter((d) => c.walls[d.wall] && at(c.x + d.dx, c.y + d.dy));
    if (closed.length === 0) continue;
    const d = closed[Math.floor(rng() * closed.length)];
    const next = at(c.x + d.dx, c.y + d.dy);
    c.walls[d.wall] = false;
    next.walls[d.opposite] = false;
  }

  const maze = { cols, rows, cells, start, exit, seed };
  maze.solution = findPath(maze, start, exit, null) || [];
  maze.par = Math.max(1, maze.solution.length - 1);
  placePickups(maze, spec, rng);
  return maze;
}

export function neighbours(maze, x, y, blocked) {
  const cell = maze.cells[y][x];
  const out = [];
  for (const d of DIRS) {
    if (cell.walls[d.wall]) continue;
    const nx = x + d.dx;
    const ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= maze.cols || ny >= maze.rows) continue;
    if (blocked && blocked.has(cellKey(nx, ny))) continue;
    out.push({ x: nx, y: ny, dir: d });
  }
  return out;
}

// Breadth-first shortest path; also the "par" yardstick for star ratings.
export function findPath(maze, from, to, blocked) {
  if (from.x === to.x && from.y === to.y) return [{ x: from.x, y: from.y }];
  const prev = new Map();
  const seen = new Set([cellKey(from.x, from.y)]);
  const queue = [{ x: from.x, y: from.y }];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    for (const n of neighbours(maze, cur.x, cur.y, blocked)) {
      const k = cellKey(n.x, n.y);
      if (seen.has(k)) continue;
      seen.add(k);
      prev.set(k, cur);
      if (n.x === to.x && n.y === to.y) {
        const path = [{ x: to.x, y: to.y }];
        let step = cur;
        while (!(step.x === from.x && step.y === from.y)) {
          path.push({ x: step.x, y: step.y });
          step = prev.get(cellKey(step.x, step.y));
        }
        path.push({ x: from.x, y: from.y });
        return path.reverse();
      }
      queue.push({ x: n.x, y: n.y });
    }
  }
  return null;
}

// A* for click-to-walk: same graph, guided by Manhattan distance.
export function findPathAStar(maze, from, to, blocked) {
  const open = [{ x: from.x, y: from.y, g: 0, f: 0 }];
  const cameFrom = new Map();
  const gScore = new Map([[cellKey(from.x, from.y), 0]]);
  const closed = new Set();
  const h = (x, y) => Math.abs(x - to.x) + Math.abs(y - to.y);
  while (open.length > 0) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[best].f) best = i;
    const cur = open.splice(best, 1)[0];
    const ck = cellKey(cur.x, cur.y);
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (cur.x === to.x && cur.y === to.y) {
      const path = [{ x: cur.x, y: cur.y }];
      let k = ck;
      while (cameFrom.has(k)) {
        const p = cameFrom.get(k);
        path.push({ x: p.x, y: p.y });
        k = cellKey(p.x, p.y);
      }
      return path.reverse();
    }
    for (const n of neighbours(maze, cur.x, cur.y, blocked)) {
      const nk = cellKey(n.x, n.y);
      const g = cur.g + 1;
      if (g < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, g);
        cameFrom.set(nk, cur);
        open.push({ x: n.x, y: n.y, g, f: g + h(n.x, n.y) });
      }
    }
  }
  return null;
}

function distancesFrom(maze, from, blocked) {
  const dist = new Map([[cellKey(from.x, from.y), 0]]);
  const queue = [{ x: from.x, y: from.y }];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const d0 = dist.get(cellKey(cur.x, cur.y));
    for (const n of neighbours(maze, cur.x, cur.y, blocked)) {
      const k = cellKey(n.x, n.y);
      if (!dist.has(k)) {
        dist.set(k, d0 + 1);
        queue.push({ x: n.x, y: n.y });
      }
    }
  }
  return dist;
}

// Gems reward detours (dead ends and far corners). Each gate sits on the
// solution route; its key waits somewhere reachable before that gate, so the
// level is always solvable and the key is always worth the walk.
function placePickups(maze, spec, rng) {
  const { cols, rows, start, exit } = maze;
  const taken = new Set([cellKey(start.x, start.y), cellKey(exit.x, exit.y)]);
  const distStart = distancesFrom(maze, start, null);

  maze.gates = [];
  maze.keys = [];
  const solution = maze.solution;
  for (let g = 0; g < spec.gates; g++) {
    const frac = spec.gates === 1 ? 0.55 : 0.38 + g * 0.3;
    const idx = Math.min(solution.length - 2, Math.max(2, Math.floor(solution.length * frac)));
    const gateCell = solution[idx];
    if (!gateCell || taken.has(cellKey(gateCell.x, gateCell.y))) continue;
    const blocked = new Set(maze.gates.map((gt) => cellKey(gt.x, gt.y)));
    blocked.add(cellKey(gateCell.x, gateCell.y));
    const reach = distancesFrom(maze, start, blocked);
    const keySpots = [];
    for (const [k, d] of reach) {
      if (taken.has(k) || d < 4) continue;
      const [x, y] = k.split(',').map(Number);
      const degree = neighbours(maze, x, y, null).length;
      keySpots.push({ x, y, score: d + (degree === 1 ? 6 : 0) + rng() * 3 });
    }
    if (keySpots.length === 0) continue;
    keySpots.sort((a, b) => b.score - a.score);
    const key = keySpots[0];
    maze.gates.push({ x: gateCell.x, y: gateCell.y, id: g, open: false });
    maze.keys.push({ x: key.x, y: key.y, id: g, taken: false });
    taken.add(cellKey(gateCell.x, gateCell.y));
    taken.add(cellKey(key.x, key.y));
  }

  const gemSpots = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = cellKey(x, y);
      if (taken.has(k)) continue;
      const degree = neighbours(maze, x, y, null).length;
      const d = distStart.get(k) ?? 0;
      gemSpots.push({ x, y, score: (degree === 1 ? 10 : 0) + d * 0.35 + rng() * 4 });
    }
  }
  gemSpots.sort((a, b) => b.score - a.score);
  maze.gems = [];
  for (const spot of gemSpots) {
    if (maze.gems.length >= spec.gems) break;
    const tooClose = maze.gems.some((gm) => Math.abs(gm.x - spot.x) + Math.abs(gm.y - spot.y) < 3);
    if (tooClose) continue;
    maze.gems.push({ x: spot.x, y: spot.y, taken: false, hue: randInt(rng, 0, 1) });
    taken.add(cellKey(spot.x, spot.y));
  }
}
