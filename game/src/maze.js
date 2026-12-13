// Maze generation and pathfinding for NEON CIRCUIT.

import { mulberry32, shuffle, randInt } from './random.js';
import { CHARGE_ROUTE_GAP } from './config.js';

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

  const shardSpots = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const k = cellKey(x, y);
      if (taken.has(k)) continue;
      const degree = neighbours(maze, x, y, null).length;
      const d = distStart.get(k) ?? 0;
      shardSpots.push({ x, y, score: (degree === 1 ? 10 : 0) + d * 0.35 + rng() * 4 });
    }
  }
  shardSpots.sort((a, b) => b.score - a.score);
  maze.shards = [];
  for (const spot of shardSpots) {
    if (maze.shards.length >= spec.shards) break;
    const tooClose = maze.shards.some((sh) => Math.abs(sh.x - spot.x) + Math.abs(sh.y - spot.y) < 3);
    if (tooClose) continue;
    maze.shards.push({ x: spot.x, y: spot.y, taken: false, hue: randInt(rng, 0, 1) });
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

  // Oil chargeCells: one at least every CHARGE_ROUTE_GAP steps of the true
  maze.chargeCells = [];
  for (let idx = CHARGE_ROUTE_GAP; idx < route.length - 2; idx += CHARGE_ROUTE_GAP) {
    const cell = routeCellNear(idx);
    if (!cell) continue;
    maze.chargeCells.push({ x: cell.x, y: cell.y, taken: false, onRoute: true });
    taken.add(cellKey(cell.x, cell.y));
  }
  const chargeSpots = shardSpots.filter((s) => !taken.has(cellKey(s.x, s.y)));
  for (let i = 0; i < Math.min(2, chargeSpots.length); i++) {
    const spot = chargeSpots[i * 3] || chargeSpots[i];
    if (!spot || taken.has(cellKey(spot.x, spot.y))) continue;
    maze.chargeCells.push({ x: spot.x, y: spot.y, taken: false, onRoute: false });
    taken.add(cellKey(spot.x, spot.y));
  }

  // Torches: checkpoints spaced along the true route. Stepping on one
  // lights it — the keeper's respawn point and a small chart reveal.
  maze.pads = [];
  for (let i = 0; i < spec.pads; i++) {
    const idx = Math.floor((route.length * (i + 1)) / (spec.pads + 1));
    const cell = routeCellNear(idx);
    if (!cell) continue;
    maze.pads.push({ x: cell.x, y: cell.y, lit: false });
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
  maze.spikes = [];
  const routeFractions = [0.3, 0.55, 0.8];
  let routeSpikes = 0;
  for (let i = 0; i < spec.spikes; i++) {
    let cell = null;
    if (i % 2 === 0 && routeSpikes < routeFractions.length) {
      cell = routeCellNear(Math.floor(route.length * routeFractions[routeSpikes]));
      routeSpikes++;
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
    maze.spikes.push({ x: cell.x, y: cell.y, spent: false });
    taken.add(cellKey(cell.x, cell.y));
  }

  // Tide cells: marked corridors near the true route that flood and drain
  maze.laserCells = [];
  if (spec.laserCells > 0) {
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
      if (maze.laserCells.length >= spec.laserCells) break;
      const trial = new Set(chosen);
      trial.add(cellKey(cand.x, cand.y));
      if (!routeExistsWithBlocked(maze, trial)) continue;
      chosen.add(cellKey(cand.x, cand.y));
      maze.laserCells.push({ x: cand.x, y: cand.y });
      taken.add(cellKey(cand.x, cand.y));
    }
  }

  // Paired teleport portals: optional shortcuts, never requirements.
  maze.portals = [];
  if (spec.portalPairs > 0) {
    const gatesBlocked = new Set(maze.gates.map((g) => cellKey(g.x, g.y)));
    const componentOf = new Map();
    let compId = 0;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = cellKey(x, y);
        if (componentOf.has(k) || gatesBlocked.has(k)) continue;
        for (const [ck] of distancesFrom(maze, { x, y }, gatesBlocked)) componentOf.set(ck, compId);
        compId++;
      }
    }
    const portalCandidates = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = cellKey(x, y);
        if (taken.has(k)) continue;
        if (neighbours(maze, x, y, null).length < 2) continue;
        if ((distStart.get(k) ?? 0) < 4) continue;
        if (Math.abs(x - exit.x) + Math.abs(y - exit.y) < 2) continue;
        portalCandidates.push({ x, y, comp: componentOf.get(k) });
      }
    }
    const anchorFractions = [0.3, 0.62];
    for (let pair = 0; pair < spec.portalPairs; pair++) {
      const anchorCell = route[Math.floor(route.length * (anchorFractions[pair] ?? 0.5))];
      const anchors = portalCandidates
        .filter((c) => !taken.has(cellKey(c.x, c.y)))
        .sort((a, b) => (Math.abs(a.x - anchorCell.x) + Math.abs(a.y - anchorCell.y))
          - (Math.abs(b.x - anchorCell.x) + Math.abs(b.y - anchorCell.y)));
      let placed = false;
      for (const anchor of anchors.slice(0, 12)) {
        const dists = distancesFrom(maze, anchor, gatesBlocked);
        const partners = portalCandidates
          .filter((c) => c.comp === anchor.comp && !taken.has(cellKey(c.x, c.y))
            && !(c.x === anchor.x && c.y === anchor.y)
            && maze.portals.every((p) => Math.abs(p.x - c.x) + Math.abs(p.y - c.y) >= 4))
          .map((c) => ({ ...c, d: dists.get(cellKey(c.x, c.y)) ?? 0 }))
          .filter((c) => c.d >= 8)
          .sort((a, b) => b.d - a.d);
        if (partners.length === 0) continue;
        const partner = partners[Math.floor(rng() * Math.min(3, partners.length))];
        maze.portals.push({ x: anchor.x, y: anchor.y, pair, end: 0 });
        maze.portals.push({ x: partner.x, y: partner.y, pair, end: 1 });
        taken.add(cellKey(anchor.x, anchor.y));
        taken.add(cellKey(partner.x, partner.y));
        placed = true;
        break;
      }
      if (!placed) break;
    }
  }

  // Sentry patrols: fixed back-and-forth routes near the true route, so
  maze.sentryPatrols = [];
  for (let s = 0; s < (spec.sentries || 0); s++) {
    const starts = [];
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const k = cellKey(x, y);
        if (taken.has(k)) continue;
        if ((distStart.get(k) ?? 0) < 8) continue;
        let nearRoute = 99;
        for (const c of route) nearRoute = Math.min(nearRoute, Math.abs(c.x - x) + Math.abs(c.y - y));
        if (nearRoute > 3) continue;
        if (maze.sentryPatrols.some((p) => p.cells.some((c) => Math.abs(c.x - x) + Math.abs(c.y - y) < 7))) continue;
        starts.push({ x, y, score: rng() * 3 + (3 - nearRoute) });
      }
    }
    starts.sort((a, b) => b.score - a.score);
    let placedPatrol = false;
    for (const startCell of starts.slice(0, 10)) {
      const dists = distancesFrom(maze, startCell, null);
      const ends = [];
      for (const [k, d] of dists) {
        if (d < 3 || d > 6 || taken.has(k)) continue;
        const [x, y] = k.split(',').map(Number);
        ends.push({ x, y, d });
      }
      ends.sort((a, b) => b.d - a.d);
      for (const endCell of ends.slice(0, 6)) {
        const path = findPath(maze, startCell, endCell, null);
        if (!path || path.length < 3) continue;
        if (path.some((c) => taken.has(cellKey(c.x, c.y)))) continue;
        maze.sentryPatrols.push({ cells: path.map((c) => ({ x: c.x, y: c.y })) });
        taken.add(cellKey(startCell.x, startCell.y));
        placedPatrol = true;
        break;
      }
      if (placedPatrol) break;
    }
  }

  // Hunter drone spawn: the far end of the sector from the runner's
  maze.hunterSpawn = null;
  if (spec.hunter) {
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
    if (pick) maze.hunterSpawn = { x: pick.x, y: pick.y };
  }
}

// The portal end paired with the one at (x, y), or null. Stepping on a
export function portalExitFor(maze, x, y) {
  const here = (maze.portals || []).find((p) => p.x === x && p.y === y);
  if (!here) return null;
  return maze.portals.find((p) => p.pair === here.pair && p.end !== here.end) || null;
}

// True when a full key-to-exit route exists with portals treated as
// plain floor — the guarantee that portals stay optional.
export function routeExistsWithoutPortals(maze) {
  return requiredRoute(maze) !== null;
}
