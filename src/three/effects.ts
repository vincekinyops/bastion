// Arrows, boulders, smoke, fire, flying stones and banners.
import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh,
  MeshLambertMaterial, PlaneGeometry, Points, ShaderMaterial, type Object3D,
} from 'three';
import { SHOT_STRIDE, Shot } from '../sim/engine';
import { Copies, chunk, wallBox } from './kit';
import type { Land } from './land';
import { arrow, bolt } from './models';
import { banners } from './textures';

const MAX_PUFFS = 6000;

interface Puff {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  age: number; life: number; size: number; grow: number;
  r: number; g: number; b: number; a: number; glow: number; rise: number;
}

/** Soft round sprites for smoke, dust, fire and sparks. */
export class Puffs {
  readonly scale = { value: 800 };
  /** Smoke and dust are darker at night. Fire is not. */
  readonly shade = { value: 1 };
  private list: Puff[] = [];
  private readonly geo = new BufferGeometry();
  private readonly pos = new Float32Array(MAX_PUFFS * 3);
  private readonly col = new Float32Array(MAX_PUFFS * 4);
  private readonly info = new Float32Array(MAX_PUFFS * 2);

  constructor(parent: Object3D) {
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('aColor', new BufferAttribute(this.col, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('aInfo', new BufferAttribute(this.info, 2).setUsage(DynamicDrawUsage));
    const material = new ShaderMaterial({
      uniforms: { uScale: this.scale, uShade: this.shade },
      vertexShader: /* glsl */ `
        attribute vec4 aColor;
        attribute vec2 aInfo;
        uniform float uScale;
        varying vec4 vC;
        varying float vGlow;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(aInfo.x * uScale / max(0.1, -mv.z), 1.0, 500.0);
          vC = aColor;
          vGlow = aInfo.y;
        }`,
      fragmentShader: /* glsl */ `
        uniform float uShade;
        varying vec4 vC;
        varying float vGlow;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float a = (1.0 - smoothstep(0.15, 1.0, r)) * vC.a;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vC.rgb * a * mix(uShade, 1.0, vGlow), a * (1.0 - vGlow));
        }`,
      transparent: true, depthWrite: false, premultipliedAlpha: true,
    });
    const points = new Points(this.geo, material);
    points.frustumCulled = false;
    points.renderOrder = 5;
    parent.add(points);
  }

  add(p: Partial<Puff> & { x: number; y: number; z: number }) {
    if (this.list.length >= MAX_PUFFS) return;
    this.list.push({ vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 0.5, grow: 0.8, r: 0.6, g: 0.55, b: 0.47, a: 0.5, glow: 0, rise: 0, ...p });
  }

  dust(x: number, y: number, z: number, n: number, power: number, shade = 1) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.28;
      const v = Math.random() * power;
      const c = shade * (0.85 + Math.random() * 0.25);
      this.add({
        x, y: y + Math.random() * 0.5, z, vx: Math.cos(a) * v, vy: Math.random() * power * 0.7, vz: Math.sin(a) * v,
        life: 1.1 + Math.random() * 1.6, size: 0.5 + Math.random() * power * 0.22, grow: 0.9, r: 0.62 * c, g: 0.55 * c, b: 0.45 * c, a: 0.42,
      });
    }
  }

  fire(x: number, y: number, z: number, n: number, power: number, size = 0.7) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.28;
      const v = Math.random() * power;
      this.add({
        x: x + (Math.random() - 0.5) * 0.5, y: y + Math.random() * 0.3, z: z + (Math.random() - 0.5) * 0.5,
        vx: Math.cos(a) * v, vy: 0.4 + Math.random() * (power + 0.6), vz: Math.sin(a) * v,
        life: 0.35 + Math.random() * 0.6, size: size * (0.6 + Math.random() * 0.8), grow: -0.4, r: 1, g: 0.42 + Math.random() * 0.3, b: 0.1, a: 0.75, glow: 1, rise: 1.2,
      });
    }
  }

  smoke(x: number, y: number, z: number, dark = 0.16) {
    this.add({ x, y, z, vx: 0.35 + Math.random() * 0.3, vy: 1 + Math.random() * 0.6, vz: (Math.random() - 0.5) * 0.4, life: 2.6 + Math.random() * 1.6, size: 0.6, grow: 0.85, r: dark, g: dark, b: dark, a: 0.36 });
  }

  update(step: number) {
    let n = 0;
    for (const p of this.list) {
      p.age += step;
      if (p.age >= p.life) continue;
      const slow = Math.max(0, 1 - 1.7 * step);
      p.vx *= slow;
      p.vz *= slow;
      p.vy = p.vy * slow + p.rise * step;
      p.x += p.vx * step;
      p.y += p.vy * step;
      p.z += p.vz * step;
      const t = p.age / p.life;
      this.pos[n * 3] = p.x;
      this.pos[n * 3 + 1] = p.y;
      this.pos[n * 3 + 2] = p.z;
      this.col[n * 4] = p.r;
      this.col[n * 4 + 1] = p.g;
      this.col[n * 4 + 2] = p.b;
      this.col[n * 4 + 3] = p.a * Math.min(1, t * 8) * (1 - t);
      this.info[n * 2] = Math.max(0.03, p.size + p.grow * p.age);
      this.info[n * 2 + 1] = p.glow;
      this.list[n++] = p;
    }
    this.list.length = n;
    this.geo.setDrawRange(0, n);
    for (const k of ['position', 'aColor', 'aInfo']) this.geo.getAttribute(k).needsUpdate = true;
  }

  clear() {
    this.list = [];
  }
}

const VOLLEY = 7;
const MAX_ARROWS = 5200;
const MAX_STUCK = 2600;
const MAX_STONES = 900;

/** Same shot, same arrow, same offset, every frame. */
const vary = (id: number, k: number) => {
  const v = Math.sin(id * 1.731 + k * 47.13) * 9631.77;
  return v - Math.floor(v);
};

export class Missiles {
  /** At night every arrow burns. */
  night = false;
  private readonly arrows: Copies;
  private readonly bolts: Copies;
  private readonly rocks: Copies;
  private readonly stuck: Copies;
  private stuckAt = 0;
  private stuckN = 0;
  private readonly bits: Copies;
  private readonly bit = new Float32Array(MAX_STONES * 9);
  private bitAt = 0;
  private bitN = 0;

  constructor(parent: Object3D, private readonly land: Land, private readonly puffs: Puffs) {
    const lit = new MeshLambertMaterial({ vertexColors: true });
    this.arrows = new Copies(parent, arrow(), lit, MAX_ARROWS, false);
    this.stuck = new Copies(parent, arrow(), lit, MAX_STUCK, false);
    this.bolts = new Copies(parent, bolt(), lit, 200);
    const rock = new MeshLambertMaterial({ color: 0x8d877c, flatShading: true });
    this.rocks = new Copies(parent, chunk(), rock, 200);
    this.bits = new Copies(parent, chunk(), rock, MAX_STONES);
  }

  /** Place and direction of one missile after `gone` (0..1) of its flight. */
  private at(s: Float32Array, k: number, gone: number, dx: number, dz: number) {
    const v = Math.sqrt(s[k + 2] * s[k + 2] + s[k + 3] * s[k + 3]) || 1;
    const ux = s[k + 2] / v;
    const uz = s[k + 3] / v;
    const len = s[k + 6];
    const x0 = s[k] - ux * s[k + 5] * len;
    const z0 = s[k + 1] - uz * s[k + 5] * len;
    const look = s[k + 4] as Shot;
    const from = this.land.roofAt(x0, z0) + (look === Shot.Boulder ? 3.4 : look === Shot.Stone ? 1.2 : 0.55);
    const to = this.land.roofAt(x0 + ux * len, z0 + uz * len) + (look === Shot.Bolt ? 0.35 : 0.05);
    const arc = len * (look === Shot.Boulder ? 0.3 : look === Shot.Stone ? 0.24 : look === Shot.Bolt ? 0.015 : 0.17);
    return {
      x: x0 + ux * len * gone + dx, y: from + (to - from) * gone + 4 * arc * gone * (1 - gone), z: z0 + uz * len * gone + dz,
      yaw: Math.atan2(ux, uz), pitch: -Math.atan2((to - from) / len + (4 * arc * (1 - 2 * gone)) / len, 1),
    };
  }

  update(shots: Float32Array, back: number, step: number) {
    for (const c of [this.arrows, this.bolts, this.rocks]) c.begin();
    const flame = new Color(3, 1.4, 0.5);
    for (let k = 0; k < shots.length; k += SHOT_STRIDE) {
      const v = Math.sqrt(shots[k + 2] ** 2 + shots[k + 3] ** 2);
      const gone = Math.max(0, shots[k + 5] - (v * back) / shots[k + 6]);
      const look = shots[k + 4] as Shot;
      const id = shots[k + 7];
      if (look === Shot.Arrow || look === Shot.FireArrow) {
        const lit = this.night || look === Shot.FireArrow;
        for (let a = 0; a < VOLLEY; a++) {
          const g = Math.min(1, Math.max(0, gone + (vary(id, a) - 0.5) * 0.1));
          const p = this.at(shots, k, g, (vary(id, a + 20) - 0.5) * 1.5, (vary(id, a + 40) - 0.5) * 1.5);
          this.arrows.add(p.x, p.y + vary(id, a + 60) * 0.35, p.z, 1, 1, 1, [p.pitch, p.yaw, 0], lit ? flame : undefined);
          if (lit && a % 3 === 0 && Math.random() < step * (look === Shot.FireArrow ? 22 : 9)) this.puffs.add({ x: p.x, y: p.y, z: p.z, life: 0.22, size: 0.3, grow: -0.6, r: 1, g: 0.5, b: 0.12, a: 0.9, glow: 1 });
        }
      } else {
        const p = this.at(shots, k, gone, 0, 0);
        if (look === Shot.Bolt) this.bolts.add(p.x, p.y, p.z, 1, 1, 1, [p.pitch, p.yaw, 0]);
        else {
          const big = look === Shot.Boulder;
          const size = big ? 1.05 : 0.6;
          this.rocks.add(p.x, p.y, p.z, size, size, size, [gone * 9, id, gone * 5]);
          if (this.night && Math.random() < step * 30) this.puffs.fire(p.x, p.y, p.z, 1, 0.2, size * 1.1);
          if (Math.random() < step * (big ? 45 : 22)) this.puffs.add({ x: p.x, y: p.y, z: p.z, life: big ? 1.3 : 0.7, size: size * 0.6, grow: 0.5, r: 0.5, g: 0.47, b: 0.43, a: 0.3 });
        }
      }
    }
    for (const c of [this.arrows, this.bolts, this.rocks]) c.end();
    this.fly(step);
  }

  /** Arrows that came down since the last snapshot stay where they hit. */
  landed(was: Float32Array, now: Float32Array) {
    const still = new Set<number>();
    for (let k = 7; k < now.length; k += SHOT_STRIDE) still.add(now[k]);
    let any = false;
    for (let k = 0; k < was.length; k += SHOT_STRIDE) {
      if (was[k + 4] > Shot.FireArrow || still.has(was[k + 7]) || was[k + 5] < 0.8) continue;
      for (let a = 0; a < 2; a++) {
        const id = was[k + 7];
        const p = this.at(was, k, 1, (vary(id, a + 20) - 0.5) * 1.5, (vary(id, a + 40) - 0.5) * 1.5);
        const y = this.land.roofAt(p.x, p.z);
        if (y < this.land.waterAt(p.x, p.z) - 0.1) continue;
        this.stuck.set(this.stuckAt, p.x, y + 0.17, p.z, 1, 1, 1, [0.75 + vary(id, a) * 0.5, p.yaw, 0]);
        this.stuckAt = (this.stuckAt + 1) % MAX_STUCK;
        this.stuckN = Math.min(MAX_STUCK, this.stuckN + 1);
        any = true;
      }
    }
    if (any) this.stuck.end(this.stuckN);
  }

  /** Stones thrown out of a wall or a crater. */
  burst(x: number, y: number, z: number, n: number, power: number) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * 6.28;
      const v = power * (0.3 + Math.random() * 0.7);
      this.bit.set([x + Math.random() - 0.5, y + Math.random() * 1.2, z + Math.random() - 0.5, Math.cos(a) * v * 0.6, v, Math.sin(a) * v * 0.6, 0.12 + Math.random() * 0.3, Math.random() * 6, 1], this.bitAt * 9);
      this.bitAt = (this.bitAt + 1) % MAX_STONES;
      this.bitN = Math.min(MAX_STONES, this.bitN + 1);
    }
  }

  private fly(step: number) {
    const { bit } = this;
    let moved = false;
    for (let i = 0, o = 0; i < this.bitN; i++, o += 9) {
      if (!bit[o + 8]) continue;
      moved = true;
      bit[o + 4] -= 9.8 * step;
      for (let a = 0; a < 3; a++) bit[o + a] += bit[o + 3 + a] * step;
      bit[o + 7] += 5 * step;
      const floor = this.land.floorAt(bit[o], bit[o + 2]) + 0.05;
      if (bit[o + 1] < floor && bit[o + 4] < 0) {
        bit[o + 1] = floor;
        bit[o + 8] = 0;
      }
      this.bits.set(i, bit[o], bit[o + 1], bit[o + 2], bit[o + 6], bit[o + 6] * 0.8, bit[o + 6], [bit[o + 7], bit[o + 7] * 0.7, 0]);
    }
    if (moved) this.bits.end(this.bitN);
  }

  clear() {
    this.stuckAt = this.stuckN = this.bitAt = this.bitN = 0;
    this.stuck.end(0);
    this.bits.end(0);
  }
}

const MAX_BANNERS = 400;

/** A flag over every fifth squad: the colour is the team, the sign is the kind of soldier. */
export class Banners {
  private readonly geo = new InstancedBufferGeometry();
  private readonly pos = new Float32Array(MAX_BANNERS * 4);
  private readonly kind = new Float32Array(MAX_BANNERS * 2);
  readonly mesh: Mesh;

  constructor(parent: Object3D, uTime: { value: number }) {
    const cloth = new PlaneGeometry(0.62, 0.62, 6, 2).toNonIndexed();
    cloth.translate(0.33, 1.62, 0);
    const pole = wallBox(0.035, 0, 1.98, 0.035).toNonIndexed();
    const join = (name: string, size: number) =>
      new BufferAttribute(new Float32Array([...cloth.getAttribute(name).array, ...pole.getAttribute(name).array]), size);
    this.geo.setAttribute('position', join('position', 3));
    this.geo.setAttribute('normal', join('normal', 3));
    this.geo.setAttribute('uv', join('uv', 2));
    const count = cloth.getAttribute('position').count;
    this.geo.setAttribute('isPole', new BufferAttribute(new Float32Array(count + pole.getAttribute('position').count).fill(1, count), 1));
    this.geo.setAttribute('iPos', new InstancedBufferAttribute(this.pos, 4).setUsage(DynamicDrawUsage));
    this.geo.setAttribute('iKind', new InstancedBufferAttribute(this.kind, 2).setUsage(DynamicDrawUsage));
    this.geo.instanceCount = 0;
    const material = new MeshLambertMaterial({ map: banners(), side: DoubleSide });
    material.onBeforeCompile = (s) => {
      s.uniforms.uTime = uTime;
      s.vertexShader = s.vertexShader
        .replace('#include <common>', /* glsl */ `#include <common>
          attribute vec4 iPos;
          attribute vec2 iKind;
          attribute float isPole;
          uniform float uTime;`)
        .replace('#include <beginnormal_vertex>', /* glsl */ `
          float cw = cos(iPos.w);
          float sw = sin(iPos.w);
          mat3 face = mat3(cw, 0.0, -sw, 0.0, 1.0, 0.0, sw, 0.0, cw);
          vec3 objectNormal = face * normal;`)
        .replace('#include <begin_vertex>', /* glsl */ `
          vec3 transformed = position;
          transformed.z += (1.0 - isPole) * position.x * 0.2 * sin(position.x * 7.0 - uTime * 5.5 + iPos.x * 3.0);
          transformed = face * transformed + iPos.xyz;
          vMapUv = isPole > 0.5 ? vec2(0.92, 0.5) : vec2((uv.x * 0.98 + 0.01 + iKind.x) / 6.0, (uv.y * 0.98 + 0.01 + iKind.y) / 2.0);`);
    };
    this.mesh = new Mesh(this.geo, material);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    parent.add(this.mesh);
  }

  /** `list` holds x, y, z, type, side, heading for each banner. The cloth is turned to the camera. */
  update(list: number[], yaw: number) {
    const n = Math.min(MAX_BANNERS, list.length / 6);
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      this.pos[i * 4] = list[o];
      this.pos[i * 4 + 1] = list[o + 1];
      this.pos[i * 4 + 2] = list[o + 2];
      this.pos[i * 4 + 3] = yaw + Math.sin(i * 2.7) * 0.35;
      this.kind[i * 2] = list[o + 3];
      // The picture's top row is blue, and texture rows count from the bottom.
      this.kind[i * 2 + 1] = list[o + 4] ? 0 : 1;
    }
    this.geo.instanceCount = n;
    this.geo.getAttribute('iPos').needsUpdate = true;
    this.geo.getAttribute('iKind').needsUpdate = true;
  }
}
