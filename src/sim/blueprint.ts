import {
  ATTACK_MAX_X, BLOCKS, BUILD_LIMIT, DEFEND_MIN_X, G, KEEP, MAP_H, MAP_W, MAPS, S, SOLDIER_LIMIT, SQUAD_SIZE,
  ORDERS, STRUCT_COST, TILES, U, UNITS, kindOf, orderOf, type MapId, type Role,
} from './config';
import { isLand, standable, terrainOf } from './terrain';

/** One side's plan, as it is saved and shared. Tiles are numbered y * 200 + x. */
export interface Blueprint {
  v: 1;
  role: Role;
  map: MapId;
  name: string;
  /** structure, first tile, how many in a row, … */
  tiles: number[];
  /** soldier type with its order (see `squadOf`), tile, … (each pair is one squad) */
  squads: number[];
  /** weapon type, tile, … */
  weapons: number[];
}

/** The same plan while it is being edited. */
export interface Draft {
  role: Role;
  map: MapId;
  name: string;
  struct: Uint8Array;
  squads: number[];
  weapons: number[];
}

export const emptyDraft = (role: Role, map: MapId, name: string): Draft => ({
  role, map, name, struct: new Uint8Array(TILES), squads: [], weapons: [],
});

export const cloneDraft = (d: Draft): Draft => ({
  ...d, struct: d.struct.slice(), squads: d.squads.slice(), weapons: d.weapons.slice(),
});

export function toBlueprint(d: Draft): Blueprint {
  const tiles: number[] = [];
  for (let i = 0; i < TILES; ) {
    const s = d.struct[i];
    let n = 1;
    while (i + n < TILES && d.struct[i + n] === s) n++;
    if (s) tiles.push(s, i, n);
    i += n;
  }
  return { v: 1, role: d.role, map: d.map, name: d.name, tiles, squads: d.squads.slice(), weapons: d.weapons.slice() };
}

export function structOf(b: Blueprint): Uint8Array {
  const out = new Uint8Array(TILES);
  for (let i = 0; i < b.tiles.length; i += 3) out.fill(b.tiles[i], b.tiles[i + 1], b.tiles[i + 1] + b.tiles[i + 2]);
  return out;
}

export const toDraft = (b: Blueprint): Draft => ({
  role: b.role, map: b.map, name: b.name, struct: structOf(b), squads: b.squads.slice(), weapons: b.weapons.slice(),
});

export interface Usage {
  soldiers: number;
  /** Soldiers of each kind. */
  kinds: number[];
  /** What the soldiers cost. */
  gold: number;
  build: number;
  weapons: number[];
}

export function usageOf(d: Draft): Usage {
  let build = 0;
  for (let i = 0; i < TILES; i++) build += STRUCT_COST[d.struct[i]];
  const weapons = new Array<number>(UNITS.length).fill(0);
  for (let i = 0; i < d.weapons.length; i += 2) weapons[d.weapons[i]]++;
  const kinds = new Array<number>(UNITS.length).fill(0);
  let gold = 0;
  for (let i = 0; i < d.squads.length; i += 2) {
    const kind = kindOf(d.squads[i]);
    kinds[kind] += SQUAD_SIZE;
    gold += UNITS[kind].price * SQUAD_SIZE;
  }
  return { soldiers: (d.squads.length / 2) * SQUAD_SIZE, kinds, gold, build, weapons };
}

export const inZone = (role: Role, tile: number) =>
  role === 'defender' ? tile % MAP_W >= DEFEND_MIN_X : tile % MAP_W < ATTACK_MAX_X;

export function nearKeep(tile: number): boolean {
  const dx = (tile % MAP_W) - KEEP.x;
  const dy = ((tile / MAP_W) | 0) - KEEP.y;
  return dx * dx + dy * dy <= KEEP.r * KEEP.r;
}

export function canBuild(d: Draft, s: number, tile: number): boolean {
  if (d.role !== 'defender' || !inZone('defender', tile) || nearKeep(tile)) return false;
  const g = terrainOf(d.map)[tile];
  if (s === S.BRIDGE || s === S.DRAW) return g !== G.SPAN && g !== G.ROCK;
  return isLand(g);
}

export const canStand = (d: Draft, tile: number) =>
  inZone(d.role, tile) && standable(terrainOf(d.map)[tile], d.struct[tile]);

export const canMount = (d: Draft, w: number, tile: number) =>
  canStand(d, tile) && (w !== U.CAULDRON || BLOCKS[d.struct[tile]] === 1);

/** How many squads may share a tile. */
export const tileRoom = (struct: number) => (BLOCKS[struct] ? 3 : 2);

/** Drops anything left standing in water or without its wall after the castle changed. */
export function prune(d: Draft) {
  d.squads = keepPairs(d.squads, (_, tile) => canStand(d, tile));
  d.weapons = keepPairs(d.weapons, (w, tile) => canMount(d, w, tile));
}

export function keepPairs(list: number[], ok: (a: number, tile: number) => boolean): number[] {
  const out: number[] = [];
  for (let i = 0; i < list.length; i += 2) if (ok(list[i], list[i + 1])) out.push(list[i], list[i + 1]);
  return out;
}

const isInt = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
const intList = (v: unknown, step: number, most: number): v is number[] =>
  Array.isArray(v) && v.length % step === 0 && v.length <= most && v.every((n) => isInt(n, 0, TILES));

/** Checks a plan from a link, a paste or the API. The Worker and the browser use the same rules. */
export function checkBlueprint(raw: unknown): { ok: true; bp: Blueprint } | { ok: false; error: string } {
  const no = (error: string) => ({ ok: false as const, error });
  if (typeof raw !== 'object' || raw === null) return no('That is not a blueprint.');
  const b = raw as Record<string, unknown>;
  if (b.v !== 1) return no('This blueprint is from another version of the game.');
  if (b.role !== 'defender' && b.role !== 'attacker') return no('The blueprint has no side.');
  const map = MAPS.find((m) => m.id === b.map);
  if (!map) return no('The blueprint uses a map this game does not have.');
  if (!intList(b.tiles, 3, TILES * 3) || !intList(b.squads, 2, TILES * 2) || !intList(b.weapons, 2, 2000)) {
    return no('The blueprint is damaged.');
  }
  const bp: Blueprint = {
    v: 1, role: b.role, map: map.id,
    name: (typeof b.name === 'string' ? b.name : '').trim().slice(0, 60) || 'Untitled',
    tiles: b.tiles, squads: b.squads, weapons: b.weapons,
  };
  for (let i = 0; i < bp.tiles.length; i += 3) {
    if (!STRUCT_COST[bp.tiles[i]] || bp.tiles[i + 2] < 1 || bp.tiles[i + 1] + bp.tiles[i + 2] > TILES) {
      return no('The blueprint has a structure this game does not know.');
    }
  }
  const d = toDraft(bp);
  for (let i = 0; i < TILES; i++) {
    if (d.struct[i] && !canBuild(d, d.struct[i], i)) return no('The blueprint builds where building is not allowed.');
  }
  const room = new Uint8Array(TILES);
  for (let i = 0; i < d.squads.length; i += 2) {
    const [type, tile] = [kindOf(d.squads[i]), d.squads[i + 1]];
    if (!ORDERS[bp.role].some((o) => o.id === orderOf(d.squads[i]))) return no('The blueprint has an order this side does not know.');
    if (!UNITS[type]?.soldier || tile >= TILES || !canStand(d, tile)) return no('The blueprint has soldiers where they cannot stand.');
    if (++room[tile] > tileRoom(d.struct[tile])) return no('The blueprint has too many squads on one tile.');
  }
  const taken = new Uint8Array(TILES);
  for (let i = 0; i < d.weapons.length; i += 2) {
    const w = UNITS[d.weapons[i]];
    const tile = d.weapons[i + 1];
    if (!w || w.soldier || (w.side !== 'both' && w.side !== d.role)) return no('The blueprint has a weapon this side cannot use.');
    if (tile >= TILES || taken[tile] || !canMount(d, w.id, tile)) return no(`The blueprint has a ${w.name.toLowerCase()} where it cannot go.`);
    taken[tile] = 1;
  }
  const used = usageOf(d);
  if (used.soldiers > SOLDIER_LIMIT) return no(`Too many soldiers: ${used.soldiers} of ${SOLDIER_LIMIT}.`);
  if (used.build > BUILD_LIMIT) return no(`Too many building points: ${used.build} of ${BUILD_LIMIT}.`);
  const over = UNITS.find((u) => !u.soldier && used.weapons[u.id] > u.cap);
  if (over) return no(`Too many of one weapon: ${over.name}, at most ${over.cap}.`);
  return { ok: true, bp };
}

// ---------- Editing ----------

/** The tiles a block of squads would take around a point, nearest first. */
export function squadTiles(d: Draft, unit: number, cx: number, cy: number, soldiers: number): number[] {
  if (soldiers < SQUAD_SIZE) return [];
  const left = Math.floor((SOLDIER_LIMIT - (d.squads.length / 2) * SQUAD_SIZE) / SQUAD_SIZE);
  const want = Math.min(Math.ceil(soldiers / SQUAD_SIZE), left);
  if (want <= 0) return [];
  const used = new Uint8Array(TILES);
  for (let i = 1; i < d.squads.length; i += 2) used[d.squads[i]]++;
  const tx = Math.floor(cx);
  const ty = Math.floor(cy);
  const overWall = tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H && BLOCKS[d.struct[ty * MAP_W + tx]] === 1;
  // Melee troops are no use on a wall, so they only go up when the cursor is on one.
  const climbs = unit === U.ELF || overWall;
  const r = Math.ceil(Math.sqrt(want / 3)) + 8;
  const spots: { tile: number; d: number }[] = [];
  for (let y = Math.max(0, ty - r); y <= Math.min(MAP_H - 1, ty + r); y++) {
    for (let x = Math.max(0, tx - r); x <= Math.min(MAP_W - 1, tx + r); x++) {
      const tile = y * MAP_W + x;
      const wall = BLOCKS[d.struct[tile]] === 1;
      if ((wall && !climbs) || !canStand(d, tile)) continue;
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      // On the ground, a second squad on a tile only once the free tiles around are taken.
      for (let k = used[tile]; k < tileRoom(d.struct[tile]); k++) spots.push({ tile, d: dx * dx + dy * dy + k * (wall ? 0.5 : 400) });
    }
  }
  spots.sort((a, b) => a.d - b.d || a.tile - b.tile);
  return spots.slice(0, want).map((s) => s.tile);
}

export function addSquads(d: Draft, unit: number, tiles: number[]) {
  for (const t of tiles) d.squads.push(unit, t);
}

export function addWeapon(d: Draft, w: number, tile: number): string | null {
  const def = UNITS[w];
  if (!canMount(d, w, tile)) {
    if (!inZone(d.role, tile)) return 'Outside your zone.';
    return w === U.CAULDRON ? 'A cauldron goes on a wall, gate or tower.' : 'Nothing can stand there.';
  }
  let count = 0;
  for (let i = 0; i < d.weapons.length; i += 2) {
    if (d.weapons[i + 1] === tile) return 'There is already a weapon there.';
    if (d.weapons[i] === w) count++;
  }
  if (count >= def.cap) return `${def.name}: ${def.cap} is the most you can have.`;
  d.weapons.push(w, tile);
  return null;
}

/** Builds as many of these tiles as the points allow. Returns false when the points ran out. */
export function addStructs(d: Draft, s: number, tiles: number[], limit = BUILD_LIMIT): boolean {
  let left = limit - usageOf(d).build;
  let enough = true;
  for (const t of tiles) {
    if (d.struct[t] === s || !canBuild(d, s, t)) continue;
    const extra = STRUCT_COST[s] - STRUCT_COST[d.struct[t]];
    if (extra > left) {
      enough = false;
      continue;
    }
    d.struct[t] = s;
    left -= extra;
  }
  prune(d);
  return enough;
}

/** Returns false when there was nothing to remove. */
export function eraseAt(d: Draft, cx: number, cy: number, r: number): boolean {
  const before = d.squads.length + d.weapons.length;
  let hits = 0;
  const hit = (tile: number) => {
    const dx = (tile % MAP_W) + 0.5 - cx;
    const dy = ((tile / MAP_W) | 0) + 0.5 - cy;
    return dx * dx + dy * dy <= r * r;
  };
  if (d.role === 'defender') {
    for (let i = 0; i < TILES; i++) {
      if (!d.struct[i] || !hit(i)) continue;
      d.struct[i] = S.NONE;
      hits++;
    }
  }
  d.squads = keepPairs(d.squads, (_, t) => !hit(t));
  d.weapons = keepPairs(d.weapons, (_, t) => !hit(t));
  prune(d);
  return hits > 0 || d.squads.length + d.weapons.length < before;
}

// ---------- Moving troops ----------

/** Picked troops: where their pairs start in the squads and weapons lists. */
export interface Picked {
  squads: number[];
  weapons: number[];
}

/** The weapon on this tile, or up to `soldiers` of one kind and order standing together, nearest first. */
export function pickAt(d: Draft, tile: number, soldiers: number): Picked | null {
  for (let i = 0; i < d.weapons.length; i += 2) if (d.weapons[i + 1] === tile) return { squads: [], weapons: [i] };
  let kind = -1;
  for (let i = 0; i < d.squads.length; i += 2) if (d.squads[i + 1] === tile) kind = d.squads[i];
  if (kind < 0) return null;
  const on = new Map<number, number[]>();
  for (let i = 0; i < d.squads.length; i += 2) {
    if (d.squads[i] !== kind) continue;
    const here = on.get(d.squads[i + 1]);
    if (here) here.push(i);
    else on.set(d.squads[i + 1], [i]);
  }
  const want = soldiers / SQUAD_SIZE;
  const squads: number[] = [];
  const queue = [tile];
  const seen = new Set(queue);
  for (let q = 0; q < queue.length && squads.length < want; q++) {
    for (const i of on.get(queue[q])!) if (squads.length < want) squads.push(i);
    const x = queue[q] % MAP_W;
    const y = (queue[q] / MAP_W) | 0;
    for (let ty = y - 1; ty <= y + 1; ty++) {
      for (let tx = Math.max(0, x - 1); tx <= Math.min(MAP_W - 1, x + 1); tx++) {
        const t = ty * MAP_W + tx;
        if (seen.has(t) || !on.has(t)) continue;
        seen.add(t);
        queue.push(t);
      }
    }
  }
  return { squads, weapons: [] };
}

/** Everything standing in a box of tiles. */
export function pickBox(d: Draft, x0: number, y0: number, x1: number, y1: number): Picked {
  const inside = (list: number[]) => {
    const out: number[] = [];
    for (let i = 0; i < list.length; i += 2) {
      const x = list[i + 1] % MAP_W;
      const y = (list[i + 1] / MAP_W) | 0;
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) out.push(i);
    }
    return out;
  };
  return { squads: inside(d.squads), weapons: inside(d.weapons) };
}

/** Steps to the tiles around a spot, nearest first. */
const AROUND: [number, number][] = [];
for (let y = -14; y <= 14; y++) for (let x = -14; x <= 14; x++) if (x * x + y * y <= 196) AROUND.push([x, y]);
AROUND.sort((a, b) => a[0] * a[0] + a[1] * a[1] - b[0] * b[0] - b[1] * b[1]);

/**
 * The tiles picked troops would take when moved, in the same order as `p`. They keep their shape, and whoever would end up
 * in water or in a wall goes to the nearest free spot. Null when there is no room for all of them.
 * `climbs`: they were dropped on a wall, so troops that don't belong there go up too.
 */
export function shifted(d: Draft, p: Picked, dx: number, dy: number, climbs: boolean): Picked | null {
  const moving = new Set(p.squads);
  const rolling = new Set(p.weapons);
  const room = new Uint8Array(TILES);
  const armed = new Uint8Array(TILES);
  for (let i = 0; i < d.squads.length; i += 2) if (!moving.has(i)) room[d.squads[i + 1]]++;
  for (let i = 0; i < d.weapons.length; i += 2) if (!rolling.has(i)) armed[d.weapons[i + 1]] = 1;

  const near = (from: number, ok: (tile: number) => boolean, all = true): number => {
    const x = (from % MAP_W) + dx;
    const y = ((from / MAP_W) | 0) + dy;
    for (const [ox, oy] of all ? AROUND : AROUND.slice(0, 1)) {
      const tx = x + ox;
      const ty = y + oy;
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) continue;
      if (ok(ty * MAP_W + tx)) return ty * MAP_W + tx;
    }
    return -1;
  };

  const weapons: number[] = [];
  for (const i of p.weapons) {
    const t = near(d.weapons[i + 1], (tile) => !armed[tile] && canMount(d, d.weapons[i], tile));
    if (t < 0) return null;
    armed[t] = 1;
    weapons.push(t);
  }
  const squads = new Array<number>(p.squads.length).fill(-1);
  // First everyone who fits exactly, then the rest: on free ground, and doubled up only if they must.
  for (const pass of [0, 1, 2]) {
    for (let k = 0; k < p.squads.length; k++) {
      if (squads[k] >= 0) continue;
      const i = p.squads[k];
      const up = climbs || kindOf(d.squads[i]) === U.ELF;
      const t = near(d.squads[i + 1], (tile) => {
        const wall = BLOCKS[d.struct[tile]] === 1;
        return (!wall || up) && room[tile] < (pass === 1 && !wall ? 1 : tileRoom(d.struct[tile])) && canStand(d, tile);
      }, pass > 0);
      if (t < 0) continue;
      room[t]++;
      squads[k] = t;
    }
  }
  return squads.includes(-1) ? null : { squads, weapons };
}

export function moveTo(d: Draft, p: Picked, to: Picked) {
  p.squads.forEach((i, k) => (d.squads[i + 1] = to.squads[k]));
  p.weapons.forEach((i, k) => (d.weapons[i + 1] = to.weapons[k]));
}

export function dropPicked(d: Draft, p: Picked) {
  const without = (list: number[], gone: Set<number>) => list.filter((_, i) => !gone.has(i - (i % 2)));
  d.squads = without(d.squads, new Set(p.squads));
  d.weapons = without(d.weapons, new Set(p.weapons));
}
