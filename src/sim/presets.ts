import { BLOCKS, BUILD_LIMIT, KEEP, MAP_W, S, SQUAD_SIZE, U, type MapId } from './config';
import { addStructs, addWeapon, canStand, emptyDraft, tileRoom, type Draft } from './blueprint';

export const CASTLES = [
  { id: 'stone', name: 'Stone Fort' },
  { id: 'ringed', name: 'Ringed Keep' },
  { id: 'timber', name: 'Timber Fort' },
  { id: 'star', name: 'Star Fort' },
  { id: 'city', name: 'City Walls' },
  { id: 'redoubt', name: 'Last Redoubt' },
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

const sized = (soldiers: number, size: number) => Math.max(SQUAD_SIZE, Math.round((soldiers * size) / SQUAD_SIZE) * SQUAD_SIZE);

/** Four long arms with recessed walls between them, corner by corner. */
const STAR: [number, number][] = [
  [-21, -21], [-7, -13], [7, -13], [21, -21], [13, -7], [13, 7], [21, 21], [7, 13], [-7, 13], [-21, 21], [-13, 7], [-13, -7],
];

/** The tiles along an outline around the keep, corner to corner and closed. */
function outline(corners: [number, number][]): number[] {
  const out = new Set<number>();
  corners.forEach(([ax, ay], k) => {
    const [bx, by] = corners[(k + 1) % corners.length];
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay)) * 2;
    let [px, py] = [ax, ay];
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(ax + ((bx - ax) * i) / Math.max(1, steps));
      const y = Math.round(ay + ((by - ay) * i) / Math.max(1, steps));
      // No diagonal gaps to slip through.
      if (x !== px && y !== py) out.add(at(K.x + x, K.y + py));
      out.add(at(K.x + x, K.y + y));
      [px, py] = [x, y];
    }
  });
  return [...out];
}

/** `size` scales the soldiers and weapons, not the walls; `build` is how many points the walls may cost. */
export function castle(map: MapId, id: CastleId, size = 1, build = BUILD_LIMIT): Draft {
  const d = emptyDraft('defender', map, CASTLES.find((c) => c.id === id)!.name);
  const lay = (struct: number, tiles: number[]) => addStructs(d, struct, tiles, build);
  const put = (unit: number, soldiers: number, tiles: number[]) => post(d, unit, sized(soldiers, size), tiles);
  const arm = (w: number, spots: [number, number][]) => mount(d, w, spots.slice(0, Math.ceil(spots.length * size)));
  if (id === 'stone') {
    const h = 20;
    lay(S.STONE, ring(h));
    lay(S.WOOD, ring(9));
    for (const x of [-h, 0, h]) for (const y of [-h, -10, 10, h]) if (Math.abs(x) === h || Math.abs(y) === h) lay(S.TOWER, [at(K.x + x, K.y + y)]);
    for (const x of [-10, 10]) for (const y of [-h, h]) lay(S.TOWER, [at(K.x + x, K.y + y)]);
    for (const x of [-h, h, -9, 9]) lay(S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    lay(S.MOAT, rect(K.x - h - 4, K.y - h - 3, K.x - h - 3, K.y + h + 3));
    lay(S.BRIDGE, rect(K.x - h - 4, K.y - 1, K.x - h - 3, K.y + 1));
    lay(S.SPIKES, rect(K.x - h - 9, K.y - 10, K.x - h - 6, K.y + 10, 2));
    arm(U.BALLISTA, [[-h, -h], [-h, -10], [-h, 10], [-h, h], [-h, -5], [-h, 5], [-10, -h], [-10, h], [h, -10], [h, 10]]);
    arm(U.CATAPULT, [[-h, -14], [-h, 14], [-h, -8], [-h, 8], [0, -h], [0, h], [h, -h], [h, h]]);
    arm(U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-h, -3], [-h, 3], [-h, -12], [-h, 12], [-9, 0], [h, 0]]);
    arm(U.BRAZIER, [[-h, -16], [-h, -7], [-h, 7], [-h, 16], [-15, -h], [-15, h]]);
    put(U.ELF, 3600, wallTiles(d, h));
    put(U.SPARTAN, 1600, ranks(d, K.x - 18, K.x - 11, K.y - 12, K.y + 12, true));
    put(U.ROMAN, 2000, ranks(d, K.x - 16, K.x - 11, K.y - 18, K.y + 18, true));
    put(U.VIKING, 1600, ranks(d, K.x - 7, K.x + 7, K.y - 7, K.y + 7, true));
    put(U.BARBARIAN, 1200, ranks(d, K.x + 11, K.x + 17, K.y - 12, K.y + 12, true));
  } else if (id === 'ringed') {
    const h = 23;
    const i = 12;
    lay(S.WOOD, ring(h, 10));
    lay(S.STONE, ring(i));
    for (const x of [-i, 0, i]) for (const y of [-i, 0, i]) if ((x || y) && y !== 0) lay(S.TOWER, [at(K.x + x, K.y + y)]);
    for (const [x, y] of [[-i, -6], [-i, 6], [i, -6], [i, 6], [-h, -8], [-h, 8], [-h, -4], [-h, 4], [h, -5], [h, 5]]) lay(S.TOWER, [at(K.x + x, K.y + y)]);
    for (const x of [-h, h, -i, i]) lay(S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    lay(S.MOAT, rect(K.x - i - 3, K.y - i - 2, K.x - i - 2, K.y + i + 2));
    lay(S.BRIDGE, rect(K.x - i - 3, K.y - 1, K.x - i - 2, K.y + 1));
    lay(S.SPIKES, rect(K.x - h - 6, K.y - 12, K.x - h - 3, K.y + 12, 2));
    arm(U.BALLISTA, [[-h, -8], [-h, 8], [-h, -4], [-h, 4], [-i, -i], [-i, i], [-i, -6], [-i, 6], [h, -5], [h, 5]]);
    arm(U.CATAPULT, [[-i, -9], [-i, 9], [-i, -3], [-i, 3], [0, -i], [0, i], [i, -i], [i, i]]);
    arm(U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-i, -1], [-i, 0], [-i, 1], [h, 0], [i, 0]]);
    arm(U.BRAZIER, [[-h, -6], [-h, 6], [-i, -4], [-i, 4], [-i, -8], [-i, 8], [-8, -i], [-8, i]]);
    put(U.ELF, 2000, wallTiles(d, h));
    put(U.ELF, 1600, wallTiles(d, i).filter((t) => Math.abs((t % MAP_W) - K.x) <= i));
    put(U.SPARTAN, 1400, ranks(d, K.x - 21, K.x - 16, K.y - 12, K.y + 12, true));
    put(U.ROMAN, 2600, ranks(d, K.x - 10, K.x + 10, K.y - 10, K.y + 10, true));
    put(U.VIKING, 2000, ranks(d, K.x + 14, K.x + 20, K.y - 10, K.y + 10, true));
    put(U.BARBARIAN, 400, ranks(d, K.x - 21, K.x - 16, K.y - 12, K.y + 12, true));
  } else if (id === 'star') {
    lay(S.STONE, outline(STAR));
    lay(S.TOWER, STAR.map(([x, y]) => at(K.x + x, K.y + y)));
    const gate = rect(K.x - 13, K.y - 1, K.x - 13, K.y + 1);
    lay(S.GATE, gate);
    lay(S.MOAT, rect(K.x - 16, K.y - 7, K.x - 15, K.y + 7));
    lay(S.DRAW, rect(K.x - 16, K.y - 1, K.x - 15, K.y + 1));
    // The ground between the arms is shot at from three sides.
    lay(S.TAR, rect(K.x - 22, K.y - 5, K.x - 18, K.y + 5));
    lay(S.BARRICADE, rect(K.x - 25, K.y - 14, K.x - 25, K.y + 14));
    const top = wallTiles(d, 0).map((t): [number, number] => [(t % MAP_W) - K.x, ((t / MAP_W) | 0) - K.y]);
    const every = (n: number, from: number) => top.filter((_, k) => k % n === from);
    arm(U.BALLISTA, every(9, 1).slice(0, 14));
    arm(U.CATAPULT, every(13, 4).slice(0, 10));
    arm(U.BRAZIER, every(11, 6).slice(0, 10));
    arm(U.CAULDRON, gate.map((t): [number, number] => [(t % MAP_W) - K.x, ((t / MAP_W) | 0) - K.y]));
    put(U.ELF, 3400, wallTiles(d, 0));
    put(U.SPARTAN, 1200, ranks(d, K.x - 12, K.x - 8, K.y - 8, K.y + 8, true));
    put(U.ROMAN, 2800, ranks(d, K.x - 9, K.x + 9, K.y - 11, K.y + 11, true));
    put(U.VIKING, 2000, ranks(d, K.x - 5, K.x + 12, K.y - 11, K.y + 11, true));
    put(U.BARBARIAN, 600, ranks(d, K.x + 5, K.x + 12, K.y - 8, K.y + 8, true));
  } else if (id === 'city') {
    // A long town wall instead of a tight fort: plenty of room inside, and a lot to guard.
    const [x0, x1, y0, y1] = [K.x - 26, K.x + 25, K.y - 35, K.y + 35];
    lay(S.STONE, rect(x0, y0, x1, y1).filter((t) => t % MAP_W === x0 || t % MAP_W === x1 || ((t / MAP_W) | 0) === y0 || ((t / MAP_W) | 0) === y1));
    const towers: [number, number][] = [];
    for (let y = -35; y <= 35; y += 14) towers.push([-26, y], [25, y]);
    for (const x of [-13, 0, 13]) towers.push([x, -35], [x, 35]);
    lay(S.TOWER, towers.map(([x, y]) => at(K.x + x, K.y + y)));
    for (const y of [-18, 0, 18]) lay(S.GATE, rect(x0, K.y + y - 1, x0, K.y + y + 1));
    lay(S.GATE, rect(x1, K.y - 1, x1, K.y + 1));
    lay(S.WOOD, ring(8));
    for (const x of [-8, 8]) lay(S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    lay(S.BARRICADE, rect(x0 - 5, y0, x0 - 5, y1, 2));
    lay(S.SPIKES, rect(x0 - 8, K.y - 24, x0 - 7, K.y + 24, 2));
    arm(U.BALLISTA, towers.slice(0, 14));
    arm(U.CATAPULT, [[-26, -28], [-26, 28], [-26, -10], [-26, 10], [-26, -22], [-26, 22], [-26, -5], [-26, 5], [0, -34], [0, 34]]);
    arm(U.CAULDRON, [-18, 0, 18].flatMap((y) => [-1, 0, 1].map((k): [number, number] => [-26, y + k])));
    arm(U.BRAZIER, [[-26, -25], [-26, 25], [-26, -13], [-26, 13], [-26, -3], [-26, 3], [-26, -32], [-26, 32]]);
    put(U.ELF, 3800, wallTiles(d, 20));
    put(U.SPARTAN, 1000, ranks(d, K.x - 23, K.x - 20, K.y - 12, K.y + 12, true));
    put(U.ROMAN, 3000, ranks(d, K.x - 23, K.x - 14, K.y - 28, K.y + 28, true));
    put(U.VIKING, 1600, ranks(d, K.x - 13, K.x - 9, K.y - 24, K.y + 24, true));
    put(U.BARBARIAN, 600, ranks(d, K.x + 10, K.x + 18, K.y - 12, K.y + 12, true));
  } else if (id === 'redoubt') {
    // Small, thick and stubborn: a double wall close round the keep, water all round, one drawbridge.
    const h = 11;
    lay(S.STONE, [...ring(h), ...ring(h - 1), ...ring(6)]);
    for (const x of [-h, -4, 4, h]) for (const y of [-h, -4, 4, h]) if (Math.abs(x) === h || Math.abs(y) === h) lay(S.TOWER, [at(K.x + x, K.y + y)]);
    lay(S.GATE, rect(K.x - h, K.y - 1, K.x - h + 1, K.y + 1));
    lay(S.GATE, rect(K.x - 6, K.y - 1, K.x - 6, K.y + 1));
    lay(S.MOAT, [...ring(h + 2), ...ring(h + 3)]);
    lay(S.DRAW, rect(K.x - h - 3, K.y - 1, K.x - h - 2, K.y + 1));
    lay(S.TAR, rect(K.x - h - 9, K.y - 7, K.x - h - 6, K.y + 7));
    lay(S.BARRICADE, rect(K.x - h - 11, K.y - 12, K.x - h - 11, K.y + 12));
    arm(U.BALLISTA, [[-h, -h], [-h, -4], [-h, 4], [-h, h], [h, -h], [h, -4], [h, 4], [h, h], [-4, -h], [4, -h], [-4, h], [4, h]]);
    arm(U.CATAPULT, [[-6, -6], [-6, 6], [6, -6], [6, 6], [0, -6], [0, 6], [-6, -3], [-6, 3], [6, 0]]);
    arm(U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-h, -3], [-h, 3], [-h, -6], [-h, 6], [0, -h], [0, h], [h, 0]]);
    arm(U.BRAZIER, [[-h, -8], [-h, 8], [-h, -2], [-h, 2], [-8, -h], [-8, h], [8, -h], [8, h]]);
    put(U.ELF, 4500, wallTiles(d, 6));
    put(U.SPARTAN, 1100, ranks(d, K.x - 9, K.x - 7, K.y - 9, K.y + 9, true));
    put(U.ROMAN, 2400, ranks(d, K.x - 5, K.x + 5, K.y - 5, K.y + 5, true));
    put(U.VIKING, 1000, ranks(d, K.x + 7, K.x + 9, K.y - 9, K.y + 9, true));
    for (const y of [K.y - 9, K.y + 7]) put(U.BARBARIAN, 500, ranks(d, K.x - 6, K.x + 6, y, y + 2, true));
  } else {
    const h = 18;
    lay(S.WOOD, ring(h));
    lay(S.WOOD, ring(h - 2));
    for (const y of [-h, -9, 9, h]) lay(S.TOWER, [at(K.x - h, K.y + y), at(K.x + h, K.y + y)]);
    for (const x of [-h, h, -h + 2, h - 2]) lay(S.GATE, rect(K.x + x, K.y - 1, K.x + x, K.y + 1));
    lay(S.MOAT, rect(K.x - h - 5, K.y - h - 5, K.x - h - 3, K.y + h + 5));
    lay(S.MOAT, rect(K.x - h - 2, K.y - h - 5, K.x + h + 5, K.y - h - 4));
    lay(S.MOAT, rect(K.x - h - 2, K.y + h + 4, K.x + h + 5, K.y + h + 5));
    lay(S.BRIDGE, rect(K.x - h - 5, K.y - 1, K.x - h - 3, K.y + 1));
    lay(S.SPIKES, rect(K.x - h - 13, K.y - 16, K.x - h - 7, K.y + 16, 2));
    arm(U.BALLISTA, [[-h, -h], [-h, -9], [-h, 9], [-h, h], [-h, -4], [-h, 4], [h, -9], [h, 9]]);
    arm(U.CATAPULT, [[-h, -13], [-h, 13], [-h, -6], [-h, 6], [h, -h], [h, h]]);
    arm(U.CAULDRON, [[-h, -1], [-h, 0], [-h, 1], [-h, -3], [-h, 3], [-h, -7], [-h, 7], [-h, -11], [-h, 11], [h, 0]]);
    arm(U.BRAZIER, [[-h, -15], [-h, -8], [-h, 8], [-h, 15], [-12, -h], [-12, h]]);
    put(U.ELF, 4000, wallTiles(d, h));
    put(U.VIKING, 2400, ranks(d, K.x - 14, K.x - 6, K.y - 13, K.y + 13, true));
    put(U.BARBARIAN, 2000, ranks(d, K.x - 5, K.x + 3, K.y - 13, K.y + 13, true));
    put(U.ROMAN, 1600, ranks(d, K.x + 4, K.x + 13, K.y - 13, K.y + 13, true));
  }
  return d;
}

export function army(map: MapId, id: ArmyId, size = 1): Draft {
  const d = emptyDraft('attacker', map, ARMIES.find((a) => a.id === id)!.name);
  const block = (unit: number, soldiers: number, x0: number, x1: number, y0 = 38, y1 = 80) =>
    post(d, unit, sized(soldiers, size), ranks(d, x0, x1, y0, y1, false));
  const line = (w: number, most: number, x: number, y0: number, y1: number) => {
    const n = Math.ceil(most * size);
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
    block(U.SPARTAN, 1600, 49, 54);
    block(U.ROMAN, 4000, 39, 48);
    block(U.ELF, 2800, 30, 38);
    block(U.BARBARIAN, 1600, 22, 29);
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
