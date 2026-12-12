// Maze generation and pathfinding for EMBERWAKE.
// A maze is a grid of cells; each cell knows its four walls. Generation is a
// recursive backtracker, then a braid pass knocks out some dead-end walls so
// routes fork instead of forcing one long corridor. Placement then deals the
// vault its stakes — keys before gates, oil flasks along the true route,
// torches as checkpoints, urchins and tide cells that can never seal the
// way out — each guarantee proved by the headless playtest.

import { mulberry32, shuffle, randInt } from './random.js';
import { FLASK_ROUTE_GAP } from './config.js';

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

// The route a perfect keeper must walk: start, each key, its gate, then
// the exit. Par, flask spacing and torch checkpoints all hang off this
// route, and the playtest walks it to prove the vault can be beaten.
// With two gates either order may be shorter, so every gate order is
// tried and the shortest honest route wins — par is never beatable by
// reordering keys.
export function requiredRoute(maze) {
  const orders = permutations(maze.gates.map((g) => g.id));
  let best = null;
  for (const order of orders) {
    const route = routeForGateOrder(maze, order);
    if (route && (!best || route.length < best.length)) best = route;
  }
  return best;
}

function permutations(list) {
  if (list.length <= 1) return [list.slice()];
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const rest = list.slice(0, i).concat(list.slice(i + 1));
    for (const tail of permutations(rest)) out.push([list[i], ...tail]);
  }
  return out;
}

function routeForGateOrder(maze, order) {
  const route = [{ x: maze.start.x, y: maze.start.y }];
  const collected = new Set();
  const appendLeg = (leg) => {
    if (!leg) return false;
    for (let i = 1; i < leg.length; i++) {
      route.push({ x: leg[i].x, y: leg[i].y });
      // A key walked over on the way to another counts as collected —
      // par must credit the keeper who pockets it in passing.
      const keyHere = maze.keys.find((k) => k.x === leg[i].x && k.y === leg[i].y);
      if (keyHere) collected.add(keyHere.id);
    }
    return true;
  };
  const opened = new Set();
  let pos = maze.start;
  for (const gateId of order) {
    const gate = maze.gates.find((g) => g.id === gateId);
    const key = maze.keys.find((k) => k.id === gateId);
    if (!collected.has(gateId)) {
      const shut = new Set(
        maze.gates.filter((g) => !opened.has(g.id)).map((g) => cellKey(g.x, g.y)),
      );
      if (!appendLeg(findPath(maze, pos, key, shut))) return null;
      pos = key;
    }
    opened.add(gateId);
    const stillShut = new Set(
      maze.gates.filter((g) => !opened.has(g.id)).map((g) => cellKey(g.x, g.y)),
    );
    if (!appendLeg(findPath(maze, pos, gate, stillShut))) return null;
    pos = gate;
  }
  const shut = new Set(
    maze.gates.filter((g) => !opened.has(g.id)).map((g) => cellKey(g.x, g.y)),
  );
  if (!appendLeg(findPath(maze, pos, maze.exit, shut))) return null;
  return route;
}

function gatesAlongSolution(maze) {
  const order = new Map(maze.solution.map((c, i) => [cellKey(c.x, c.y), i]));
  return maze.gates.slice().sort(
    (a, b) => (order.get(cellKey(a.x, a.y)) ?? 0) - (order.get(cellKey(b.x, b.y)) ?? 0),
  );
}

// Could a keeper still finish with these extra cells barred (a flooded
// tide, say)? Keys must stay reachable before their gates and the exit
// after them. Tide placement only accepts cells that keep this true.
export function routeExistsWithBlocked(maze, extraBlocked) {
  const opened = new Set();
  let pos = maze.start;
  const blockedWith = () => {
    const blocked = new Set(extraBlocked);
    for (const g of maze.gates) if (!opened.has(g.id)) blocked.add(cellKey(g.x, g.y));
    return blocked;
  };
  for (const gate of gatesAlongSolution(maze)) {
    const key = maze.keys.find((k) => k.id === gate.id);
    if (!findPath(maze, pos, key, blockedWith())) return false;
    opened.add(gate.id);
    if (!findPath(maze, key, gate, blockedWith())) return false;
    pos = gate;
  }
  return !!findPath(maze, pos, maze.exit, blockedWith());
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

  // The true route (keys, gates, exit) sets par honestly and anchors the
  // oil and torch guarantees below.
  const route = requiredRoute(maze) || maze.solution;
  maze.route = route;
  maze.par = Math.max(1, route.length - 1);
  const routeKeys = new Set(route.map((c) => cellKey(c.x, c.y)));
  const routeCellNear = (idx) => {
    for (let off = 0; off < route.length; off++) {
      for (const j of [idx + off, idx - off]) {
        if (j < 1 || j >= route.length - 1) continue;
        if (!taken.has(cellKey(route[j].x, route[j].y))) return route[j];
      }
    }
    return null;
  };

  // Oil flasks: one at least every FLASK_ROUTE_GAP steps of the true
  // route, so a keeper who walks it never runs dry; two more reward
  // dead-end detours. The playtest simulates the drain to prove it.
  maze.flasks = [];
  for (let idx = FLASK_ROUTE_GAP; idx < route.length - 2; idx += FLASK_ROUTE_GAP) {
    const cell = routeCellNear(idx);
    if (!cell) continue;
    maze.flasks.push({ x: cell.x, y: cell.y, taken: false, onRoute: true });
    taken.add(cellKey(cell.x, cell.y));
  }
  const flaskSpots = gemSpots.filter((s) => !taken.has(cellKey(s.x, s.y)));
  for (let i = 0; i < Math.min(2, flaskSpots.length); i++) {
    const spot = flaskSpots[i * 3] || flaskSpots[i];
    if (!spot || taken.has(cellKey(spot.x, spot.y))) continue;
    maze.flasks.push({ x: spot.x, y: spot.y, taken: false, onRoute: false });
    taken.add(cellKey(spot.x, spot.y));
  }

  // Torches: checkpoints spaced along the true route. Stepping on one
  // lights it — the keeper's respawn point and a small chart reveal.
  maze.torches = [];
  for (let i = 0; i < spec.torches; i++) {
    const idx = Math.floor((route.length * (i + 1)) / (spec.torches + 1));
    const cell = routeCellNear(idx);
    if (!cell) continue;
    maze.torches.push({ x: cell.x, y: cell.y, lit: false });
    taken.add(cellKey(cell.x, cell.y));
  }

  // Bubble shield: one per vault from level 2, tucked on a side route so
  // fetching it is a real detour decision.
  maze.shieldPickup = null;
  if (spec.shield) {
    const spots = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = cellKey(x, y);
        if (taken.has(k)) continue;
        const d = distStart.get(k) ?? 0;
        if (d < 6) continue;
        const degree = neighbours(maze, x, y, null).length;
        spots.push({ x, y, score: (degree === 1 ? 8 : 0) + (routeKeys.has(k) ? -6 : 2) + d * 0.2 + rng() * 3 });
      }
    }
    spots.sort((a, b) => b.score - a.score);
    if (spots.length > 0) {
      maze.shieldPickup = { x: spots[0].x, y: spots[0].y, taken: false };
      taken.add(cellKey(spots[0].x, spots[0].y));
    }
  }

  // Urchin beds: some squarely on the true route (pay 5 seconds, spend
  // the shield, or route around), some on side corridors. A stepped-on
  // bed is crushed, so no urchin can ever seal a vault.
  maze.urchins = [];
  const routeFractions = [0.3, 0.55, 0.8];
  let routeUrchins = 0;
  for (let i = 0; i < spec.urchins; i++) {
    let cell = null;
    if (i % 2 === 0 && routeUrchins < routeFractions.length) {
      cell = routeCellNear(Math.floor(route.length * routeFractions[routeUrchins]));
      routeUrchins++;
    }
    if (!cell) {
      const spots = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const k = cellKey(x, y);
          if (taken.has(k) || routeKeys.has(k)) continue;
          const d = distStart.get(k) ?? 0;
          if (d < 5) continue;
          if (neighbours(maze, x, y, null).length !== 2) continue;
          spots.push({ x, y, score: rng() * 4 + d * 0.1 });
        }
      }
      spots.sort((a, b) => b.score - a.score);
      cell = spots[0] || null;
    }
    if (!cell) continue;
    maze.urchins.push({ x: cell.x, y: cell.y, crushed: false });
    taken.add(cellKey(cell.x, cell.y));
  }

  // Tide cells: marked corridors near the true route that flood and drain
  // on the step counter. A cell is only accepted if barring it (with the
  // tide cells already chosen) still leaves a full key-to-exit route.
  maze.tideCells = [];
  if (spec.tideCells > 0) {
    const candidates = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = cellKey(x, y);
        if (taken.has(k)) continue;
        if (neighbours(maze, x, y, null).length < 2) continue;
        let nearRoute = 99;
        for (const c of route) nearRoute = Math.min(nearRoute, Math.abs(c.x - x) + Math.abs(c.y - y));
        if (nearRoute > 3) continue;
        candidates.push({ x, y, score: (routeKeys.has(k) ? 3 : 0) + (3 - nearRoute) + rng() * 2 });
      }
    }
    candidates.sort((a, b) => b.score - a.score);
    const chosen = new Set();
    for (const cand of candidates) {
      if (maze.tideCells.length >= spec.tideCells) break;
      const trial = new Set(chosen);
      trial.add(cellKey(cand.x, cand.y));
      if (!routeExistsWithBlocked(maze, trial)) continue;
      chosen.add(cellKey(cand.x, cand.y));
      maze.tideCells.push({ x: cand.x, y: cand.y });
      taken.add(cellKey(cand.x, cand.y));
    }
  }

  // Shade spawn: the far end of the vault from the keeper's start, off
  // the true route and away from every key, so the hunt begins at a
  // distance and the keeper's speed — not a head-on ambush at a key —
  // decides the chase.
  maze.shadeSpawn = null;
  if (spec.shade) {
    const keyDist = new Map();
    for (const key of maze.keys) {
      for (const [k, d] of distancesFrom(maze, key, null)) {
        if (!keyDist.has(k) || d < keyDist.get(k)) keyDist.set(k, d);
      }
    }
    const candidates = [];
    for (const [k, d] of distStart) {
      if (taken.has(k) || routeKeys.has(k)) continue;
      const [x, y] = k.split(',').map(Number);
      if (Math.abs(x - exit.x) + Math.abs(y - exit.y) < 2) continue;
      candidates.push({ x, y, d, kd: keyDist.get(k) ?? 99 });
    }
    candidates.sort((a, b) => b.d - a.d);
    const pick = candidates.find((c) => c.kd >= 4) || candidates[0];
    if (pick) maze.shadeSpawn = { x: pick.x, y: pick.y };
  }
}
