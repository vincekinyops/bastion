import { BLOCKS, G, KEEP, MAP_H, MAP_W, S, TILES, WATER, type MapId } from './config';
import { noise } from './rng';

const cache = new Map<MapId, Uint8Array>();

/** The bare map. Same result every time, and shared: copy it before changing it. */
export function terrainOf(map: MapId): Uint8Array {
  let t = cache.get(map);
  if (!t) cache.set(map, (t = make(map)));
  return t;
}

function make(map: MapId): Uint8Array {
  const out = new Uint8Array(TILES);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      let g: number = noise(x / 9, y / 9, 3) > 0.7 ? G.DIRT : G.GRASS;
      // A worn road from the attackers' camp to the keep.
      const road = 59.5 + (noise(x / 14, 0.5, 5) - 0.5) * 5;
      if (map !== 'pass' && Math.abs(y - road) < 1.7 && x > 20 && x < KEEP.x) g = G.DIRT;
      if (map === 'pass' && Math.abs(y - passCentre(x)) < 1.7) g = G.DIRT;
      out[y * MAP_W + x] = map === 'island' ? island(x, y, g) : map === 'pass' ? pass(x, y, g) : map === 'coast' ? coast(x, y, g)
        : map === 'river' || map === 'twin' ? river(map, x, y, g) : g;
    }
  }
  if (map === 'river') {
    pond(out, 28, 98, 8, 5);
    pond(out, 110, 16, 6, 5);
  } else if (map === 'twin') {
    pond(out, 34, 20, 9, 5);
    pond(out, 112, 104, 7, 6);
  } else if (map === 'island') {
    pond(out, 74, 28, 9, 6);
    pond(out, 80, 94, 7, 8);
  }
  return out;
}

function river(map: MapId, x: number, y: number, land: number): number {
  const twin = map === 'twin';
  const centre = 80 + (noise(0.5, y / 22, 11) - 0.5) * (twin ? 9 : 22);
  const half = (twin ? 5 : 3.8) + noise(3.5, y / 9, 12) * 1.4;
  const d = Math.abs(x + 0.5 - centre);
  const crossing = twin ? (y >= 32 && y <= 35) || (y >= 84 && y <= 87) : (y >= 57 && y <= 60) || (y >= 41 && y <= 44) || (y >= 73 && y <= 76);
  const ford = twin ? y >= 2 && y <= 7 : (y >= 22 && y <= 31) || (y >= 87 && y <= 96);
  if (d < half + 0.8 && crossing) return G.SPAN;
  if (d < half) return ford ? G.FORD : G.DEEP;
  if (d < half + 1.7) return G.SAND;
  return land;
}

function island(x: number, y: number, land: number): number {
  const ex = (x - KEEP.x) / 36;
  const ey = (y - KEEP.y) / 38;
  const q = Math.sqrt(ex * ex + ey * ey) + (noise(x / 7, y / 7, 21) - 0.5) * 0.05;
  if (q > 0.97 && q < 1.25 && x < KEEP.x && y >= 58 && y <= 61) return G.SPAN;
  if (q >= 1 && q <= 1.22) return y < KEEP.y && x >= 146 && x <= 154 ? G.FORD : G.DEEP;
  if (q > 0.95 && q < 1.27) return G.SAND;
  return land;
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------- Mountain Pass ----------
const passCentre = (x: number) => 60 + (noise(x / 15, 0.5, 17) - 0.5) * 16 * smooth(56, 72, x) * (1 - smooth(106, 122, x));

/** How far into the mountain a spot is. Below 0 it is in the open. */
function intoRock(x: number, y: number): number {
  const narrow = smooth(56, 76, x) * (1 - smooth(104, 122, x));
  const half = 62 - narrow * 52 + (noise(x / 6, y / 6, 18) - 0.5) * 5;
  const wall = Math.abs(y - passCentre(x)) - half;
  // Behind the pass the castle stands in a bowl of rock.
  const bowl = x > 104 ? Math.max(Math.abs(y - 60) - 53, x - 191) + (noise(x / 7, y / 7, 19) - 0.5) * 4 : -99;
  return Math.max(wall, bowl);
}

const pass = (x: number, y: number, land: number): number => (intoRock(x + 0.5, y + 0.5) > 0 ? G.ROCK : land);

// ---------- Castle by the Sea ----------
/** Below 1 on the headland the castle stands on. */
function headland(x: number, y: number): number {
  const ex = (x - 148) / 37;
  const ey = (y - KEEP.y) / 41;
  return Math.sqrt(ex * ex + ey * ey) + (noise(x / 7, y / 7, 23) - 0.5) * 0.07;
}

function coast(x: number, y: number, land: number): number {
  const beach = x - 111 - (noise(y / 9, 2.5, 24) - 0.5) * 7;
  const q = headland(x, y);
  if (beach > 0 && q > 1) return G.DEEP;
  if (beach > -2 && q > 0.95) return G.SAND;
  return beach > 0 && q > 0.94 ? G.SAND : land;
}

// ---------- Heights ----------
const heights = new Map<MapId, Float32Array>();

/** How high each tile lies, in tiles. Flat maps are all 0. Shared: don't change it. */
export function heightsOf(map: MapId): Float32Array {
  let h = heights.get(map);
  if (h) return h;
  heights.set(map, (h = new Float32Array(TILES)));
  const flat = terrainOf(map);
  for (let y = 0; y < MAP_H; y++) {
    for (let x = 0; x < MAP_W; x++) {
      const i = y * MAP_W + x;
      if (!WATER[flat[i]]) h[i] = height(map, x + 0.5, y + 0.5);
    }
  }
  return h;
}

function height(map: MapId, x: number, y: number): number {
  const from = (cx: number, cy: number) => Math.sqrt((x - cx) * (x - cx) + (y - cy) * (y - cy));
  if (map === 'pass') {
    const e = intoRock(x, y);
    if (e <= 0) return smooth(-6, 0, e) * 1.1;
    return 1.1 + Math.min(19, e * 1.25) * (0.7 + noise(x / 8, y / 8, 20) * 0.6);
  }
  if (map === 'coast') return 2.6 * smooth(0.92, 0.5, headland(x, y));
  if (map === 'plain') return noise(x / 24, y / 24, 25) * 1.5;
  if (map === 'hills') {
    const castle = 8 * (1 - smooth(27, 66, from(KEEP.x + 0.5, KEEP.y + 0.5)));
    const north = 4.5 * (1 - smooth(4, 24, from(80, 28)));
    const south = 3.8 * (1 - smooth(4, 22, from(72, 94)));
    return Math.max(castle, north, south) + noise(x / 20, y / 20, 26) * 0.7;
  }
  return 0;
}

function pond(out: Uint8Array, cx: number, cy: number, rx: number, ry: number) {
  for (let y = Math.max(0, cy - ry - 3); y <= Math.min(MAP_H - 1, cy + ry + 3); y++) {
    for (let x = Math.max(0, cx - rx - 3); x <= Math.min(MAP_W - 1, cx + rx + 3); x++) {
      const i = y * MAP_W + x;
      if (out[i] !== G.GRASS && out[i] !== G.DIRT) continue;
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const q = Math.sqrt(dx * dx + dy * dy) + (noise(x / 4, y / 4, 31) - 0.5) * 0.3;
      if (q < 1) out[i] = G.POND;
      else if (q < 1.25) out[i] = G.SAND;
    }
  }
}

/** The map with the castle's moats dug. A bridge built on dry land gets a moat under it. */
export function groundWith(map: MapId, struct: Uint8Array): Uint8Array {
  const g = terrainOf(map).slice();
  for (let i = 0; i < TILES; i++) {
    if (struct[i] === S.MOAT) g[i] = G.DEEP;
    else if ((struct[i] === S.BRIDGE || struct[i] === S.DRAW) && !WATER[g[i]] && g[i] !== G.FORD) g[i] = G.DEEP;
  }
  return g;
}

export const isLand = (g: number) => g === G.GRASS || g === G.DIRT || g === G.SAND;

/** Can troops be put on this tile before the battle? */
export function standable(ground: number, struct: number): boolean {
  if (struct === S.MOAT) return false;
  if (struct === S.BRIDGE || struct === S.DRAW || BLOCKS[struct]) return true;
  return !WATER[ground] && ground !== G.ROCK;
}
