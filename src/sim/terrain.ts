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
      if (Math.abs(y - road) < 1.7 && x > 20 && x < KEEP.x) g = G.DIRT;
      out[y * MAP_W + x] = map === 'island' ? island(x, y, g) : river(map, x, y, g);
    }
  }
  if (map === 'river') {
    pond(out, 28, 98, 8, 5);
    pond(out, 110, 16, 6, 5);
  } else if (map === 'twin') {
    pond(out, 34, 20, 9, 5);
    pond(out, 112, 104, 7, 6);
  } else {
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
    else if (struct[i] === S.BRIDGE && !WATER[g[i]] && g[i] !== G.FORD) g[i] = G.DEEP;
  }
  return g;
}

export const isLand = (g: number) => g === G.GRASS || g === G.DIRT || g === G.SAND;

/** Can troops be put on this tile before the battle? */
export function standable(ground: number, struct: number): boolean {
  if (struct === S.MOAT) return false;
  if (struct === S.BRIDGE || BLOCKS[struct]) return true;
  return !WATER[ground];
}
