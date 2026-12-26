import {
  BufferAttribute, BufferGeometry, Color, Float32BufferAttribute, Group, Mesh, MeshLambertMaterial, MeshPhongMaterial, PlaneGeometry,
  Vector2, type DataTexture, type Material,
} from 'three';
import { G, MAP_H, MAP_W, S, TILES, WATER } from '../sim/config';
import { mulberry32, noise } from '../sim/rng';
import { Copies } from './kit';
import { tree } from './models';
import { ripples, speckle } from './textures';

/** Height of a wall's walkway. */
export const TOP = new Float32Array(16);
TOP[S.WOOD] = 1.9;
TOP[S.STONE] = 2.4;
TOP[S.GATE] = 2.9;
TOP[S.TOWER] = 3.75;
TOP[S.LIFTED] = 1.7;

export const WATER_Y = -0.2;
export const SPAN_Y = 0.3;
const BRIDGE_Y = 0.24;
const PONTOON_Y = 0.02;

/** Not a kind of ground, but drawn like one. */
const TAR = 8;
const DEPTH = [0, 0, 0.05, 0.4, 1.3, 1.05, 1.3, 0, 0.1];
const COLORS = [0x5c7a34, 0x86683f, 0xb39c67, 0x8b7d55, 0x3c4636, 0x3f4937, 0x3c4636, 0x6d675d, 0x15110d].map((c) => new Color(c));
const WHITE = new Color(0xe9edf0);
const NEAR = [[0, 0, 2], [0.5, 0, 1], [-0.5, 0, 1], [0, 0.5, 1], [0, -0.5, 1]];

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Grid lines: every half tile on the battlefield, then wider and wider out to the hills. */
function lines(size: number): number[] {
  const far = [1, 2, 3.5, 5.5, 8, 11, 15, 20, 26, 33, 42, 53, 66, 82, 102, 128, 160, 200, 250, 310];
  const out = far.map((d) => -d).reverse();
  for (let i = 0; i <= size * 2; i++) out.push(i / 2);
  for (const d of far) out.push(size + d);
  return out;
}

const XS = lines(MAP_W);
const ZS = lines(MAP_H);
/** Grid lines before the battlefield starts. */
const EDGE = XS.indexOf(0);

/** How much snow lies on everything that faces up, 0 to 1. */
export const snow = { value: 0 };

/** Lets snow settle on a material. */
export function snowy<T extends Material>(material: T): T {
  material.onBeforeCompile = (s) => {
    s.uniforms.uSnow = snow;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vUp;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvUp = normal.y;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow;\nvarying float vUp;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.85, 0.92), uSnow * smoothstep(0.45, 0.9, vUp));');
  };
  return material;
}

/** The ground, the water and everything growing on it. `ground` and `struct` are shared: change them, then call rebuild or patch. */
export class Land {
  readonly group = new Group();
  private readonly cols = MAP_W * 2 + 1;
  private readonly h = new Float32Array(this.cols * (MAP_H * 2 + 1));
  private readonly pos = new Float32Array(XS.length * ZS.length * 3);
  private readonly nor = new Float32Array(this.pos.length);
  private readonly col = new Float32Array(this.pos.length);
  private readonly geo = new BufferGeometry();
  private readonly ripple: DataTexture;
  private readonly trees: Copies;
  private readonly grass: Copies;
  /** Seconds until the grass is planted again after digging. */
  private regrow = 0;
  /** For each tile along the top, bottom, left and right border: how far the nearest deep water on that border is. */
  private readonly shore = [new Float32Array(MAP_W), new Float32Array(MAP_W), new Float32Array(MAP_H), new Float32Array(MAP_H)];
  /** How hilly it is outside the battlefield. */
  private relief = 1;
  /** Water in moats that were dug up on a hill. */
  private readonly pools: Mesh;
  /** The highest point of the battlefield. */
  peak = 0;

  /** `hill` is how high each tile lies; the bumps in the ground come on top of it. */
  constructor(private readonly ground: Uint8Array, private readonly struct: Uint8Array, readonly hill: Float32Array) {
    const uv = new Float32Array(XS.length * ZS.length * 2);
    ZS.forEach((z, j) => XS.forEach((x, i) => uv.set([x * 0.22, z * 0.22], (j * XS.length + i) * 2)));
    const index = new Uint32Array((XS.length - 1) * (ZS.length - 1) * 6);
    let k = 0;
    for (let j = 0; j < ZS.length - 1; j++) {
      for (let i = 0; i < XS.length - 1; i++) {
        const a = j * XS.length + i;
        const d = a + XS.length;
        index.set([a, d, a + 1, a + 1, d, d + 1], k);
        k += 6;
      }
    }
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3));
    this.geo.setAttribute('normal', new BufferAttribute(this.nor, 3));
    this.geo.setAttribute('color', new BufferAttribute(this.col, 3));
    this.geo.setAttribute('uv', new BufferAttribute(uv, 2));
    this.geo.setIndex(new BufferAttribute(index, 1));
    const land = new Mesh(this.geo, snowy(new MeshLambertMaterial({ vertexColors: true, map: speckle() })));
    land.receiveShadow = true;
    land.frustumCulled = false;
    this.group.add(land);

    this.ripple = ripples();
    this.ripple.repeat.set(120, 120);
    const wet = new MeshPhongMaterial({ color: 0x2f6478, specular: 0xfff0d0, shininess: 70, normalMap: this.ripple, transparent: true, opacity: 0.8, depthWrite: false, normalScale: new Vector2(0.45, 0.45) });
    const water = new Mesh(new PlaneGeometry(900, 900), wet);
    water.rotation.x = -Math.PI / 2;
    water.position.set(MAP_W / 2, WATER_Y, MAP_H / 2);
    water.receiveShadow = true;
    this.group.add(water);
    this.pools = new Mesh(new BufferGeometry(), wet);
    this.pools.receiveShadow = true;
    this.pools.frustumCulled = false;
    this.group.add(this.pools);

    this.trees = new Copies(this.group, tree(), snowy(new MeshLambertMaterial({ vertexColors: true })), 1500);
    const blade = new BufferGeometry();
    const tuft: number[] = [];
    for (let n = 0; n < 4; n++) {
      const [x, z] = [Math.cos(n * 1.6) * 0.05, Math.sin(n * 1.6) * 0.05];
      tuft.push(x - z * 0.5, 0, z + x * 0.5, x + z * 0.5, 0, z - x * 0.5, x * 2.6, 0.24, z * 2.6);
    }
    blade.setAttribute('position', new Float32BufferAttribute(tuft, 3));
    // Lit from above like the ground they grow on.
    blade.setAttribute('normal', new Float32BufferAttribute(tuft.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    this.grass = new Copies(this.group, blade, new MeshLambertMaterial({ side: 2 }), 16000, false);
  }

  /** A different map: everything again. */
  rebuild(relief = 1) {
    this.relief = relief;
    const border = [(k: number) => k, (k: number) => (MAP_H - 1) * MAP_W + k, (k: number) => k * MAP_W, (k: number) => k * MAP_W + MAP_W - 1];
    this.shore.forEach((far, side) => {
      far.fill(1000);
      let last = -1000;
      for (let k = 0; k < far.length; k++) {
        if (this.ground[border[side](k)] === G.DEEP) last = k;
        far[k] = k - last;
      }
      last = 2000;
      for (let k = far.length - 1; k >= 0; k--) {
        if (this.ground[border[side](k)] === G.DEEP) last = k;
        far[k] = Math.min(far[k], last - k);
      }
    });
    this.shape(0, 0, XS.length - 1, ZS.length - 1);
    this.peak = 0;
    for (const y of this.h) if (y > this.peak) this.peak = y;
    this.fillPools();
    this.plantTrees();
    this.plantGrass();
  }

  /** Some tiles were dug or filled in. */
  patch(x0: number, z0: number, x1: number, z1: number) {
    const lo = (v: number) => EDGE + Math.max(0, v - 2) * 2;
    this.shape(lo(x0), lo(z0), EDGE + Math.min(MAP_W, x1 + 3) * 2, EDGE + Math.min(MAP_H, z1 + 3) * 2);
    this.fillPools();
    this.replant();
  }

  /** Something was built or taken away: grass again once the editing stops for a moment. */
  replant() {
    this.regrow = 0.3;
  }

  /** The big sheet of water lies at sea level. Moats on higher ground get their own, a little under the edge. */
  private fillPools() {
    const wet = new Set<number>();
    for (let t = 0; t < TILES; t++) {
      if (!WATER[this.ground[t]] || this.hill[t] < 0.02) continue;
      const x = t % MAP_W;
      const z = (t / MAP_W) | 0;
      // One tile further on all sides, so the water reaches under the banks.
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (x + dx >= 0 && x + dx < MAP_W && z + dz >= 0 && z + dz < MAP_H) wet.add(t + dz * MAP_W + dx);
      }
    }
    this.pools.visible = wet.size > 0;
    if (!wet.size) return;
    const pos = new Float32Array(wet.size * 18);
    const nor = new Float32Array(wet.size * 18);
    const uv = new Float32Array(wet.size * 12);
    let k = 0;
    for (const t of wet) {
      for (const [dx, dz] of [[0, 0], [0, 1], [1, 0], [1, 0], [0, 1], [1, 1]]) {
        const x = (t % MAP_W) + dx;
        const z = ((t / MAP_W) | 0) + dz;
        pos.set([x, this.hillAt(x, z) + WATER_Y, z], k * 3);
        nor[k * 3 + 1] = 1;
        uv.set([x / 900, -z / 900], k * 2);
        k++;
      }
    }
    this.pools.geometry.dispose();
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('normal', new BufferAttribute(nor, 3));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    this.pools.geometry = g;
  }

  private shape(i0: number, j0: number, i1: number, j1: number) {
    const { pos, nor, col } = this;
    const row = XS.length;
    const c = new Color();
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const [x, z] = [XS[i], ZS[j]];
        const y = this.sample(x, z, c);
        const o = (j * row + i) * 3;
        pos[o] = x;
        pos[o + 1] = y;
        pos[o + 2] = z;
        col[o] = c.r;
        col[o + 1] = c.g;
        col[o + 2] = c.b;
        if (x >= 0 && z >= 0 && x <= MAP_W && z <= MAP_H) this.h[z * 2 * this.cols + x * 2] = y;
      }
    }
    for (let j = Math.max(0, j0 - 1); j <= Math.min(ZS.length - 1, j1 + 1); j++) {
      for (let i = Math.max(0, i0 - 1); i <= Math.min(row - 1, i1 + 1); i++) {
        const [l, r] = [Math.max(0, i - 1), Math.min(row - 1, i + 1)];
        const [u, d] = [Math.max(0, j - 1), Math.min(ZS.length - 1, j + 1)];
        const sx = (pos[(j * row + r) * 3 + 1] - pos[(j * row + l) * 3 + 1]) / (XS[r] - XS[l]);
        const sz = (pos[(d * row + i) * 3 + 1] - pos[(u * row + i) * 3 + 1]) / (ZS[d] - ZS[u]);
        const m = 1 / Math.sqrt(sx * sx + sz * sz + 1);
        const o = (j * row + i) * 3;
        nor[o] = -sx * m;
        nor[o + 1] = m;
        nor[o + 2] = -sz * m;
      }
    }
    for (const k of ['position', 'normal', 'color']) this.geo.getAttribute(k).needsUpdate = true;
  }

  private typeAt(x: number, z: number) {
    const tx = Math.min(MAP_W - 1, Math.max(0, Math.floor(x)));
    const tz = Math.min(MAP_H - 1, Math.max(0, Math.floor(z)));
    const t = tz * MAP_W + tx;
    return this.struct[t] === S.TAR ? TAR : this.ground[t];
  }

  /** The smooth height of the hills, without the small bumps and without what was dug. */
  hillAt(x: number, z: number): number {
    const gx = Math.min(MAP_W - 1.001, Math.max(0, x - 0.5));
    const gz = Math.min(MAP_H - 1.001, Math.max(0, z - 0.5));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const a = iz * MAP_W + ix;
    const { hill } = this;
    return (hill[a] * (1 - fx) + hill[a + 1] * fx) * (1 - fz) + (hill[a + MAP_W] * (1 - fx) + hill[a + MAP_W + 1] * fx) * fz;
  }

  /** How high the water stands here, if there is any. */
  waterAt(x: number, z: number): number {
    return this.hillAt(x, z) + WATER_Y;
  }

  /** Outside the battlefield: how far this spot is from where water leaves the map. */
  private fromWater(x: number, z: number): number {
    const kx = Math.min(MAP_W - 1, Math.max(0, Math.floor(x)));
    const kz = Math.min(MAP_H - 1, Math.max(0, Math.floor(z)));
    return z < 0 ? this.shore[0][kx] : z > MAP_H ? this.shore[1][kx] : x < 0 ? this.shore[2][kz] : this.shore[3][kz];
  }

  /** Height and colour of the ground at a grid point. Banks are bent a little so they don't look like tiles. */
  private sample(x: number, z: number, out: Color): number {
    const wx = x + (noise(x * 0.8, z * 0.8, 41) - 0.5) * 0.8;
    const wz = z + (noise(x * 0.8, z * 0.8, 42) - 0.5) * 0.8;
    let depth = 0;
    let rock = 0;
    out.setRGB(0, 0, 0);
    for (const [dx, dz, weight] of NEAR) {
      const t = this.typeAt(wx + dx, wz + dz);
      depth += (DEPTH[t] * weight) / 6;
      if (t === G.ROCK) rock += weight / 6;
      const c = COLORS[t];
      out.r += (c.r * weight) / 6;
      out.g += (c.g * weight) / 6;
      out.b += (c.b * weight) / 6;
    }
    const shade = 0.78 + noise(x / 6, z / 6, 55) * 0.3 + noise(x / 1.7, z / 1.7, 56) * 0.16;
    out.multiplyScalar(shade);
    const dry = 1 - Math.min(1, depth * 3);
    let y = -depth + dry * noise(x / 13, z / 13, 51) * 0.2;
    const high = this.hillAt(x, z);
    if (rock > 0) y += rock * (noise(x / 2.7, z / 2.7, 57) - 0.35) * Math.min(3, high * 0.5);
    // Old snow on the mountain tops.
    if (rock > 0 && high > 11) out.lerp(WHITE, smooth(11, 17, high + noise(x / 4, z / 4, 58) * 5) * 0.85);
    const away = Math.max(-x, x - MAP_W, -z, z - MAP_H, 0);
    if (away > 0) {
      const clear = smooth(8, 42, this.fromWater(x, z));
      y += smooth(6, 120, away) * clear * this.relief * (noise(x / 52, z / 52, 61) * 34 + noise(x / 17, z / 17, 62) * 5);
    }
    return y + high * (1 - 0.6 * smooth(30, 200, away));
  }

  heightAt(x: number, z: number): number {
    const gx = Math.min(MAP_W * 2 - 0.001, Math.max(0, x * 2));
    const gz = Math.min(MAP_H * 2 - 0.001, Math.max(0, z * 2));
    const ix = Math.floor(gx);
    const iz = Math.floor(gz);
    const fx = gx - ix;
    const fz = gz - iz;
    const a = iz * this.cols + ix;
    const { h } = this;
    return (h[a] * (1 - fx) + h[a + 1] * fx) * (1 - fz) + (h[a + this.cols] * (1 - fx) + h[a + this.cols + 1] * fx) * fz;
  }

  /** Where feet go: on the bridge, the rubble or the ground. */
  floorAt(x: number, z: number): number {
    if (x < 0 || z < 0 || x >= MAP_W || z >= MAP_H) return this.heightAt(x, z);
    const t = Math.floor(z) * MAP_W + Math.floor(x);
    const s = this.struct[t];
    if (s === S.BRIDGE || s === S.DRAW) return this.hill[t] + BRIDGE_Y;
    if (s === S.PONTOON) return this.hill[t] + PONTOON_Y;
    if (this.ground[t] === G.SPAN) return this.hill[t] + SPAN_Y;
    return this.heightAt(x, z) + (s === S.RUBBLE ? 0.2 : 0);
  }

  /** Top of whatever stands here, for shots leaving or hitting a wall. */
  roofAt(x: number, z: number): number {
    if (x < 0 || z < 0 || x >= MAP_W || z >= MAP_H) return this.heightAt(x, z);
    const t = Math.floor(z) * MAP_W + Math.floor(x);
    const top = TOP[this.struct[t]];
    return top ? this.hill[t] + top : this.floorAt(x, z);
  }

  private plantTrees() {
    const rnd = mulberry32(77);
    const c = new Color();
    const { trees } = this;
    trees.begin();
    for (let tries = 0; tries < 9000 && trees.n < 1500; tries++) {
      const x = -80 + rnd() * (MAP_W + 160);
      const z = -80 + rnd() * (MAP_H + 160);
      const away = Math.max(-x, x - MAP_W, -z, z - MAP_H);
      if (away < 3 || noise(x / 16, z / 16, 71) < 0.42) continue;
      if (this.fromWater(x, z) < 11 || this.hillAt(x, z) > 12) continue;
      const s = 0.9 + rnd() * 1.1;
      const v = 0.8 + rnd() * 0.45;
      trees.add(x, this.sample(x, z, c) - 0.15, z, s, s * (0.9 + rnd() * 0.4), s, [0, rnd() * 6, 0], new Color(v, v, v * 0.9));
    }
    trees.end();
  }

  private plantGrass() {
    const rnd = mulberry32(78);
    const c = new Color();
    const { grass } = this;
    grass.begin();
    for (let tries = 0; tries < 40000 && grass.n < 16000; tries++) {
      const x = rnd() * MAP_W;
      const z = rnd() * MAP_H;
      const [s, v, turn] = [0.6 + rnd() * 0.8, 0.75 + rnd() * 0.5, rnd() * 6];
      const t = Math.floor(z) * MAP_W + Math.floor(x);
      if (this.ground[t] !== G.GRASS || this.struct[t] !== S.NONE || noise(x / 5, z / 5, 81) < 0.35) continue;
      grass.add(x, this.heightAt(x, z) - 0.01, z, s, s, s, [0, turn, 0], c.setRGB(0.115 * v, 0.2 * v, 0.036 * v));
    }
    grass.end();
  }

  update(time: number, dt: number) {
    if (this.regrow > 0 && (this.regrow -= dt) <= 0) this.plantGrass();
    this.ripple.offset.set(time * 0.012, time * 0.03);
  }
}
