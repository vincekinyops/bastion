import { BLOCKS, KEEP, MAP_W, S, SQUAD_SIZE, U, type MapId } from './config';
import { addStructs, addWeapon, canStand, emptyDraft, tileRoom, type Draft } from './blueprint';

export const CASTLES = [
  { id: 'stone', name: 'Stone Fort' },
  { id: 'ringed', name: 'Ringed Keep' },
  { id: 'timber', name: 'Timber Fort' },
] as const;
export const ARMIES = [
  { id: 'balanced', name: 'Balanced host' },
  { id: 'rush', name: 'Barbarian rush' },
  { id: 'siege', name: 'Siege train' },
] as const;
export type CastleId = (typeof CASTLES)[number]['id'];
export type ArmyId = (typeof ARMIES)[number]['id'];

const at = (x: number, y: number) => y * MAP_W + x;
const K = KEEP;

/** Outline of a square around the keep. `cut` slices the corners off. */
function ring(half: number, cut = 0): number[] {
  const out: number[] = [];
  const most = half * 2 - cut;
  for (let y = -half; y <= half; y++) {
    for (let x = -half; x <= half; x++) {
      const ax = Math.abs(x);
      const ay = Math.abs(y);
      const edge = ax === half || ay === half;
      if (cut ? (edge && ax + ay <= most) || ax + ay === most : edge) out.push(at(K.x + x, K.y + y));
    }
  }
  return out;
}

const rect = (x0: number, y0: number, x1: number, y1: number, every = 1): number[] => {
  const out: number[] = [];
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if ((x + y) % every === 0) out.push(at(x, y));
  return out;
};

/** Puts squads on these tiles in order, going round again while there is room. */
function post(d: Draft, unit: number, soldiers: number, tiles: number[]) {
  let left = soldiers / SQUAD_SIZE;
  const used = new Map<number, number>();
  for (let i = 1; i < d.squads.length; i += 2) used.set(d.squads[i], (used.get(d.squads[i]) ?? 0) + 1);
  for (let round = 0; round < 3 && left > 0; round++) {
    for (const t of tiles) {
      if (left <= 0) return;
      const n = used.get(t) ?? 0;
      if (n > round || n >= tileRoom(d.struct[t]) || !canStand(d, t)) continue;
      d.squads.push(unit, t);
      used.set(t, n + 1);
      left--;
    }
  }
}

/** Free ground tiles in a box, front column (towards the enemy) first. */
function ranks(d: Draft, x0: number, x1: number, y0: number, y1: number, frontIsLeft: boolean): number[] {
  const out: number[] = [];
  const mid = (y0 + y1) / 2;
  const ys = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid) || a - b);
  for (let k = 0; k <= x1 - x0; k++) {
    const x = frontIsLeft ? x0 + k : x1 - k;
    for (const y of ys) if (!BLOCKS[d.struct[at(x, y)]]) out.push(at(x, y));
  }
  return out;
}

const mount = (d: Draft, w: number, spots: [number, number][]) => {
  for (const [x, y] of spots) addWeapon(d, w, at(K.x + x, K.y + y));
};

/** Wall tiles, the side facing the attackers first. */
const wallTiles = (d: Draft, min: number) =>
  [...d.struct.keys()]
    .filter((t) => BLOCKS[d.struct[t]] && d.struct[t] !== S.GATE && Math.abs((t % MAP_W) - K.x) + Math.abs(((t / MAP_W) | 0) - K.y) >= min)
    .sort((a, b) => (a % MAP_W) - (b % MAP_W) || a - b);

export function castle(map: MapId, id: CastleId): Draft {
  const d = emptyDraft('defender', map, CASTLES.find((c) => c.id === id)!.name);
  if (id === 'stone') {
    const h = 20;
    addStructs(d, S.STONE, ring(h));
    addStructs(d, S.WOOD, ring(9));
    for (const x of [-h, 0, h]) for (const y of [-h, -10, 10, h]) if (Math.abs(x) === h || Math.abs(y) === h) addStructs(d, S.TOWER, [at(K.x + x, K.y + y)]);
    for (const x of [-10, 10]) for (const y of [-h, h]) addStructs(d, S.TOWER, [at(K.x + x, K.y + y)]);
    for (const x of [-h, h, -9, 9]) addStructs(d, S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    addStructs(d, S.MOAT, rect(K.x - h - 4, K.y - h - 3, K.x - h - 3, K.y + h + 3));
    addStructs(d, S.BRIDGE, rect(K.x - h - 4, K.y - 1, K.x - h - 3, K.y + 1));
    addStructs(d, S.SPIKES, rect(K.x - h - 9, K.y - 10, K.x - h - 6, K.y + 10, 2));
    mount(d, U.BALLISTA, [[-h, -h], [-h, -10], [-h, 10], [-h, h], [-h, -5], [-h, 5], [-10, -h], [-10, h], [h, -10], [h, 10]]);
    mount(d, U.CATAPULT, [[-h, -14], [-h, 14], [-h, -8], [-h, 8], [0, -h], [0, h], [h, -h], [h, h]]);
    mount(d, U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-h, -3], [-h, 3], [-h, -12], [-h, 12], [-9, 0], [h, 0]]);
    mount(d, U.BRAZIER, [[-h, -16], [-h, -7], [-h, 7], [-h, 16], [-15, -h], [-15, h]]);
    post(d, U.ELF, 3600, wallTiles(d, h));
    post(d, U.SPARTAN, 2000, ranks(d, K.x - 18, K.x - 11, K.y - 12, K.y + 12, true));
    post(d, U.ROMAN, 2000, ranks(d, K.x - 16, K.x - 11, K.y - 18, K.y + 18, true));
    post(d, U.VIKING, 1600, ranks(d, K.x - 7, K.x + 7, K.y - 7, K.y + 7, true));
    post(d, U.BARBARIAN, 800, ranks(d, K.x + 11, K.x + 17, K.y - 12, K.y + 12, true));
  } else if (id === 'ringed') {
    const h = 23;
    const i = 12;
    addStructs(d, S.WOOD, ring(h, 10));
    addStructs(d, S.STONE, ring(i));
    for (const x of [-i, 0, i]) for (const y of [-i, 0, i]) if ((x || y) && y !== 0) addStructs(d, S.TOWER, [at(K.x + x, K.y + y)]);
    for (const [x, y] of [[-i, -6], [-i, 6], [i, -6], [i, 6], [-h, -8], [-h, 8], [-h, -4], [-h, 4], [h, -5], [h, 5]]) addStructs(d, S.TOWER, [at(K.x + x, K.y + y)]);
    for (const x of [-h, h, -i, i]) addStructs(d, S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    addStructs(d, S.MOAT, rect(K.x - i - 3, K.y - i - 2, K.x - i - 2, K.y + i + 2));
    addStructs(d, S.BRIDGE, rect(K.x - i - 3, K.y - 1, K.x - i - 2, K.y + 1));
    addStructs(d, S.SPIKES, rect(K.x - h - 6, K.y - 12, K.x - h - 3, K.y + 12, 2));
    mount(d, U.BALLISTA, [[-h, -8], [-h, 8], [-h, -4], [-h, 4], [-i, -i], [-i, i], [-i, -6], [-i, 6], [h, -5], [h, 5]]);
    mount(d, U.CATAPULT, [[-i, -9], [-i, 9], [-i, -3], [-i, 3], [0, -i], [0, i], [i, -i], [i, i]]);
    mount(d, U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-i, -1], [-i, 0], [-i, 1], [h, 0], [i, 0]]);
    mount(d, U.BRAZIER, [[-h, -6], [-h, 6], [-i, -4], [-i, 4], [-i, -8], [-i, 8], [-8, -i], [-8, i]]);
    post(d, U.ELF, 2200, wallTiles(d, h));
    post(d, U.ELF, 1800, wallTiles(d, i).filter((t) => Math.abs((t % MAP_W) - K.x) <= i));
    post(d, U.SPARTAN, 2600, ranks(d, K.x - 21, K.x - 16, K.y - 12, K.y + 12, true));
    post(d, U.ROMAN, 2000, ranks(d, K.x - 10, K.x + 10, K.y - 10, K.y + 10, true));
    post(d, U.VIKING, 1400, ranks(d, K.x + 14, K.x + 20, K.y - 10, K.y + 10, true));
  } else {
    const h = 18;
    addStructs(d, S.WOOD, ring(h));
    addStructs(d, S.WOOD, ring(h - 2));
    for (const y of [-h, -9, 9, h]) addStructs(d, S.TOWER, [at(K.x - h, K.y + y), at(K.x + h, K.y + y)]);
    for (const x of [-h, h, -h + 2, h - 2]) addStructs(d, S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    addStructs(d, S.MOAT, rect(K.x - h - 5, K.y - h - 5, K.x - h - 3, K.y + h + 5));
    addStructs(d, S.MOAT, rect(K.x - h - 2, K.y - h - 5, K.x + h + 5, K.y - h - 4));
    addStructs(d, S.MOAT, rect(K.x - h - 2, K.y + h + 4, K.x + h + 5, K.y + h + 5));
    addStructs(d, S.BRIDGE, rect(K.x - h - 5, K.y - 1, K.x - h - 3, K.y + 1));
    addStructs(d, S.SPIKES, rect(K.x - h - 13, K.y - 16, K.x - h - 7, K.y + 16, 2));
    mount(d, U.BALLISTA, [[-h, -h], [-h, -9], [-h, 9], [-h, h], [-h, -4], [-h, 4], [h, -9], [h, 9]]);
    mount(d, U.CATAPULT, [[-h, -13], [-h, 13], [-h, -6], [-h, 6], [h, -h], [h, h]]);
    mount(d, U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-h, -3], [-h, 3], [-h, -7], [-h, 7], [-h, -11], [-h, 11], [h, 0]]);
    mount(d, U.BRAZIER, [[-h, -15], [-h, -8], [-h, 8], [-h, 15], [-12, -h], [-12, h]]);
    post(d, U.ELF, 4000, wallTiles(d, h));
    post(d, U.VIKING, 2400, ranks(d, K.x - 14, K.x - 6, K.y - 13, K.y + 13, true));
    post(d, U.BARBARIAN, 2000, ranks(d, K.x - 5, K.x + 3, K.y - 13, K.y + 13, true));
    post(d, U.ROMAN, 1600, ranks(d, K.x + 4, K.x + 13, K.y - 13, K.y + 13, true));
  }
  return d;
}

export function army(map: MapId, id: ArmyId): Draft {
  const d = emptyDraft('attacker', map, ARMIES.find((a) => a.id === id)!.name);
  const block = (unit: number, soldiers: number, x0: number, x1: number, y0 = 38, y1 = 80) =>
    post(d, unit, soldiers, ranks(d, x0, x1, y0, y1, false));
  const line = (w: number, n: number, x: number, y0: number, y1: number) => {
    for (let k = 0; k < n; k++) {
      const y = Math.round(n === 1 ? (y0 + y1) / 2 : y0 + ((y1 - y0) * k) / (n - 1));
      // Ponds can be in the way: slide back until it fits.
      for (let back = 0; back < 20 && addWeapon(d, w, at(x - back, y)) !== null; back++);
    }
  };
  if (id === 'balanced') {
    block(U.SPARTAN, 2000, 48, 54);
    block(U.ROMAN, 2000, 42, 47);
    block(U.VIKING, 2000, 36, 41);
    block(U.ELF, 2000, 30, 35);
    block(U.BARBARIAN, 2000, 24, 29);
    line(U.PONTOON, 3, 55, 40, 78);
    line(U.RAM, 4, 53, 52, 66);
    line(U.SIEGE_TOWER, 3, 46, 44, 74);
    line(U.SAPPER, 6, 38, 42, 76);
    line(U.FIRE_CART, 6, 40, 46, 72);
    line(U.BALLISTA, 10, 33, 32, 86);
    line(U.CATAPULT, 10, 28, 34, 84);
    line(U.TREBUCHET, 3, 22, 48, 70);
  } else if (id === 'rush') {
    block(U.BARBARIAN, 6000, 42, 54, 30, 90);
    block(U.VIKING, 4000, 34, 41, 34, 86);
    line(U.PONTOON, 4, 55, 34, 86);
    line(U.SAPPER, 10, 44, 34, 86);
    line(U.FIRE_CART, 12, 48, 34, 86);
    line(U.RAM, 6, 52, 50, 68);
  } else {
    block(U.SPARTAN, 3000, 46, 54);
    block(U.ROMAN, 4000, 36, 45);
    block(U.ELF, 3000, 27, 35);
    line(U.PONTOON, 4, 55, 36, 82);
    line(U.RAM, 6, 53, 50, 68);
    line(U.SIEGE_TOWER, 4, 45, 42, 76);
    line(U.SAPPER, 8, 40, 42, 76);
    line(U.FIRE_CART, 6, 38, 46, 72);
    line(U.BALLISTA, 20, 32, 28, 90);
    line(U.CATAPULT, 15, 25, 30, 88);
    line(U.TREBUCHET, 3, 19, 46, 72);
  }
  return d;
}
