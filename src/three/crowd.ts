// Every soldier on the field. Each kind is one draw call; the graphics card moves the arms and legs.
import {
  Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshDepthMaterial, MeshLambertMaterial,
  RGBADepthPacking, type BufferGeometry, type Camera, type Matrix4, type Object3D, type WebGLProgramParametersWithUniforms,
} from 'three';
import { BLOCKS, DEF, G, MAP_H, MAP_W, S, SOLDIERS, SQUAD_SIZE, UNITS, WATER, DECK } from '../sim/config';
import { ENT_STRIDE } from '../sim/engine';
import { TOP, type Land } from './land';
import { ACTIONS, farSoldier, soldier } from './models';
import { TEAM_HEX } from './textures';

const HEAD = /* glsl */ `
#include <common>
attribute float part;
attribute float team;
attribute vec4 iPos;
attribute vec4 iAnim;
attribute vec4 iLook;
uniform float uTime;
uniform float uAction;
uniform float uShield;
uniform vec3 uTeamA;
uniform vec3 uTeamB;

mat3 turnX(float a) { float c = cos(a); float s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 turnY(float a) { float c = cos(a); float s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }

// iPos: place and heading. iAnim: stride, walking, fighting, fallen. iLook: side, own number, burning, size.
void pose(out mat3 limb, out vec3 joint, out vec3 slide, out mat3 whole) {
  float live = 1.0 - min(iAnim.w, 1.0);
  float walk = iAnim.y * live;
  float act = iAnim.z * live;
  float seed = iLook.y;
  float swing = sin(iAnim.x);
  float t = uTime * (0.85 + 0.3 * seed) + seed * 19.0;
  float a = 0.0;
  joint = vec3(0.0);
  slide = vec3(0.0, abs(cos(iAnim.x)) * 0.045 * walk, 0.0);
  float twist = 0.0;

  float beat = fract(t * 1.05);
  float lift = smoothstep(0.0, 0.5, beat) - smoothstep(0.55, 0.72, beat);
  if (uAction < 0.5) twist = act * mix(0.35, -0.4, lift);
  float stab = pow(max(0.0, sin(t * 6.0)), 3.0);

  if (part > 1.5 && part < 2.5) {
    joint = vec3(0.09, 0.42, 0.0);
    a = swing * 0.8 * walk + act * 0.25;
  } else if (part > 2.5 && part < 3.5) {
    joint = vec3(-0.09, 0.42, 0.0);
    a = -swing * 0.8 * walk - act * 0.25;
  } else if (part > 3.5 && part < 4.5) {
    joint = vec3(0.235, 0.76, 0.0);
    if (uAction > 1.5) a = mix(-swing * 0.6 * walk, -1.55, act);
    else a = mix(-swing * 0.6 * walk, -0.12 - 0.1 * swing * walk, uShield) - act * 0.18 * uShield - act * 0.8 * (1.0 - uShield) * lift;
  } else if (part > 4.5) {
    joint = vec3(-0.235, 0.76, 0.0);
    if (uAction < 0.5) a = mix(-0.45 + swing * 0.45 * walk, -mix(0.45, 2.75, lift), act);
    else if (uAction < 1.5) {
      a = -mix(1.5, 0.12, act);
      slide += act * vec3(0.0, 0.2, 0.36 * stab);
    } else {
      float draw = smoothstep(0.0, 0.7, fract(t * 0.2));
      a = mix(swing * 0.6 * walk, -1.5, act);
      slide.z -= 0.2 * act * draw;
    }
  }
  limb = turnX(a);
  float idle = (1.0 - walk) * (1.0 - act) * live;
  float lean = 0.13 * walk + act * (0.1 + 0.1 * sin(t * 6.0)) + idle * 0.02 * sin(t * 1.7);
  float way = seed > 0.5 ? 1.0 : -1.0;
  whole = turnY(iPos.w + twist) * turnX(lean + way * iAnim.w * 1.5708);
}
`;

const NORMAL = /* glsl */ `
mat3 limbN; vec3 jointN; vec3 slideN; mat3 wholeN;
pose(limbN, jointN, slideN, wholeN);
vec3 objectNormal = wholeN * (limbN * normal);
`;

const BEGIN = /* glsl */ `
mat3 limbP; vec3 jointP; vec3 slideP; mat3 wholeP;
pose(limbP, jointP, slideP, wholeP);
vec3 transformed = limbP * (position - jointP) + jointP + slideP;
transformed = wholeP * (transformed * iLook.w);
transformed += iPos.xyz + vec3(0.0, 0.1 * iLook.w * min(iAnim.w, 1.0), 0.0);
#ifdef USE_COLOR
  vColor.rgb = mix(vColor.rgb, iLook.x < 0.5 ? uTeamA : uTeamB, team);
  vColor.rgb *= (0.86 + 0.28 * iLook.y) * (1.0 - 0.45 * min(iAnim.w, 1.0));
  vColor.rgb = mix(vColor.rgb, vec3(1.0, 0.32, 0.05), iLook.z);
#endif
`;

interface Shared {
  uTime: { value: number };
}

/** One kind of soldier at one level of detail. */
class Rank {
  n = 0;
  readonly mesh: Mesh;
  private readonly geo = new InstancedBufferGeometry();
  private readonly attrs: InstancedBufferAttribute[];
  private readonly pos: Float32Array;
  private readonly anim: Float32Array;
  private readonly look: Float32Array;

  constructor(parent: Object3D, model: BufferGeometry, type: number, cap: number, shared: Shared) {
    for (const name of ['position', 'normal', 'color', 'part', 'team']) this.geo.setAttribute(name, model.getAttribute(name));
    this.pos = new Float32Array(cap * 4);
    this.anim = new Float32Array(cap * 4);
    this.look = new Float32Array(cap * 4);
    this.attrs = [this.pos, this.anim, this.look].map((a, i) => {
      const at = new InstancedBufferAttribute(a, 4);
      at.setUsage(DynamicDrawUsage);
      this.geo.setAttribute(['iPos', 'iAnim', 'iLook'][i], at);
      return at;
    });
    this.geo.instanceCount = 0;
    const uniforms = {
      uTime: shared.uTime, uAction: { value: ACTIONS[type] }, uShield: { value: type === 0 || type === 2 || type === 3 ? 1 : 0 },
      uTeamA: { value: new Color(TEAM_HEX[0]) }, uTeamB: { value: new Color(TEAM_HEX[1]) },
    };
    const hook = (s: WebGLProgramParametersWithUniforms) => {
      Object.assign(s.uniforms, uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', HEAD).replace('#include <beginnormal_vertex>', NORMAL).replace('#include <begin_vertex>', BEGIN);
    };
    const material = new MeshLambertMaterial({ vertexColors: true });
    material.onBeforeCompile = hook;
    const depth = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    depth.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, uniforms);
      s.vertexShader = s.vertexShader.replace('#include <common>', HEAD).replace('#include <begin_vertex>', BEGIN);
    };
    this.mesh = new Mesh(this.geo, material);
    this.mesh.customDepthMaterial = depth;
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    parent.add(this.mesh);
  }

  push(x: number, y: number, z: number, heading: number, stride: number, walk: number, act: number, fall: number, side: number, seed: number, burn: number, size: number) {
    const o = this.n++ * 4;
    const { pos, anim, look } = this;
    pos[o] = x;
    pos[o + 1] = y;
    pos[o + 2] = z;
    pos[o + 3] = heading;
    anim[o] = stride;
    anim[o + 1] = walk;
    anim[o + 2] = act;
    anim[o + 3] = fall;
    look[o] = side;
    look[o + 1] = seed;
    look[o + 2] = burn;
    look[o + 3] = size;
  }

  done() {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    // A range of 0 would send the whole buffer.
    if (!this.n) return;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4);
      a.needsUpdate = true;
    }
  }
}

export interface Blast {
  x: number;
  z: number;
  r: number;
  power: number;
  /** Seconds left in which soldiers dying nearby are thrown. */
  left: number;
}

const HEIGHT = 0.62;
const COLS = Math.max(3, Math.ceil(Math.sqrt(SQUAD_SIZE * 2)));
const ROWS = Math.ceil(SQUAD_SIZE / COLS);
const TAU = Math.PI * 2;
const wrap = (a: number) => a - TAU * Math.round(a / TAU);

export class Crowd {
  /** Squads seen on screen this frame, for the banners: x, y, z, type, side, heading. */
  readonly banners: number[] = [];
  lod = 48;
  /** Above 1 while planning, so moved troops get to their new place quickly. */
  hurry = 1;
  private readonly near: Rank[];
  private readonly far: Rank[];
  private squads: number[] = [];
  private types: Uint8Array = new Uint8Array(0);
  private sides: Uint8Array = new Uint8Array(0);
  // One entry per soldier.
  private x = new Float32Array(0);
  private y = new Float32Array(0);
  private z = new Float32Array(0);
  private head = new Float32Array(0);
  private stride = new Float32Array(0);
  private walk = new Float32Array(0);
  private act = new Float32Array(0);
  private fall = new Float32Array(0);
  private dead = new Uint8Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private vz = new Float32Array(0);
  private seed = new Float32Array(0);

  constructor(parent: Object3D, shared: Shared, private readonly land: Land, private readonly ground: Uint8Array, private readonly struct: Uint8Array, cap: number) {
    this.near = SOLDIERS.map((u) => new Rank(parent, soldier(u.id), u.id, cap, shared));
    this.far = SOLDIERS.map((u) => new Rank(parent, farSoldier(u.id), u.id, cap, shared));
  }

  /** `stay`: the same squads as before, so let them walk to where they should be instead of placing them again. */
  reset(types: Uint8Array, sides: Uint8Array, ents: Float32Array, stay = false) {
    this.types = types;
    this.sides = sides;
    this.squads = [];
    for (let i = 0; i < types.length; i++) if (UNITS[types[i]].soldier) this.squads.push(i);
    const n = this.squads.length * SQUAD_SIZE;
    if (stay && n === this.dead.length) return;
    for (const k of ['x', 'y', 'z', 'head', 'stride', 'walk', 'act', 'fall', 'vx', 'vy', 'vz', 'seed'] as const) this[k] = new Float32Array(n);
    this.dead = new Uint8Array(n);
    const onTile = new Uint8Array(MAP_W * MAP_H);
    this.squads.forEach((i, q) => {
      const o = i * ENT_STRIDE;
      const tile = Math.floor(ents[o + 1]) * MAP_W + Math.floor(ents[o]);
      const nth = onTile[tile]++;
      const heading = Math.atan2(ents[o + 2], ents[o + 3]);
      for (let k = 0; k < SQUAD_SIZE; k++) {
        const s = q * SQUAD_SIZE + k;
        // The same tile always gets the same faces, so editing one corner doesn't reshuffle the army.
        const v = Math.sin(tile * 12.9898 + k * 78.233 + nth * 37.719) * 43758.5453;
        this.seed[s] = v - Math.floor(v);
        const [x, z] = this.slot(s, k, ents[o], ents[o + 1], heading, false, (ents[o + 6] & 16) !== 0);
        this.x[s] = x;
        this.z[s] = z;
        this.y[s] = this.feet(x, z, ents[o], ents[o + 1], (ents[o + 6] & 16) !== 0);
        this.head[s] = heading;
        this.stride[s] = this.seed[s] * 6;
      }
    });
  }

  private readonly spot: [number, number] = [0, 0];

  /** Where soldier k of a squad wants to stand: in ranks on the march, in a loose knot when fighting. */
  private slot(s: number, k: number, cx: number, cz: number, heading: number, melee: boolean, high: boolean): [number, number] {
    const m = (k * 7) % SQUAD_SIZE;
    const own = this.seed[s];
    let side: number;
    let ahead: number;
    if (melee) {
      const a = m * 2.39996 + own;
      const r = 0.85 * Math.sqrt((m + 0.5) / SQUAD_SIZE);
      side = Math.cos(a) * r;
      ahead = Math.sin(a) * r;
    } else {
      side = ((m % COLS) - (COLS - 1) / 2) * (1.2 / COLS) + (own - 0.5) * 0.08;
      ahead = ((ROWS - 1) / 2 - Math.floor(m / COLS)) * (0.9 / ROWS) + (((own * 7) % 1) - 0.5) * 0.1;
    }
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    let x = cx + sin * ahead + cos * side;
    let z = cz + cos * ahead - sin * side;
    const { spot } = this;
    if (high) {
      // Up on a wall: nobody steps off the edge.
      const mx = Math.floor(cx) + 0.5;
      const mz = Math.floor(cz) + 0.5;
      spot[0] = Math.min(mx + 0.38, Math.max(mx - 0.38, x));
      spot[1] = Math.min(mz + 0.38, Math.max(mz - 0.38, z));
      return spot;
    }
    // Squeeze together rather than stand inside a wall or on open water.
    for (let tries = 0; tries < 2 && this.shut(x, z); tries++) {
      x = cx + (x - cx) * 0.35;
      z = cz + (z - cz) * 0.35;
    }
    spot[0] = x;
    spot[1] = z;
    return spot;
  }

  private shut(x: number, z: number) {
    if (x < 0 || z < 0 || x >= MAP_W || z >= MAP_H) return false;
    const t = Math.floor(z) * MAP_W + Math.floor(x);
    const s = this.struct[t];
    return BLOCKS[s] ? s !== S.GATE : WATER[this.ground[t]] === 1 && !DECK[s] && this.ground[t] !== G.SPAN;
  }

  private feet(x: number, z: number, cx: number, cz: number, high: boolean) {
    if (!high) return this.land.floorAt(x, z);
    const t = Math.floor(cz) * MAP_W + Math.floor(cx);
    const s = this.struct[t];
    return BLOCKS[s] ? this.land.hill[t] + TOP[s] : this.land.floorAt(x, z);
  }

  /** `dt` is real seconds, `pace` the battle speed (0 when paused). */
  update(dt: number, pace: number, prev: Float32Array, cur: Float32Array, mix: number, camera: Camera, view: Matrix4, blasts: Blast[]) {
    const step = dt * pace;
    const e = view.elements;
    const cam = camera.position;
    const near2 = this.lod * this.lod;
    for (const r of this.near) r.n = 0;
    for (const r of this.far) r.n = 0;
    this.banners.length = 0;
    const settle = 1 - Math.exp(-7 * step);
    const turn = 1 - Math.exp(-9 * step);

    for (let q = 0; q < this.squads.length; q++) {
      const i = this.squads[q];
      const o = i * ENT_STRIDE;
      const type = this.types[i];
      const side = this.sides[i];
      const cx = prev[o] + (cur[o] - prev[o]) * mix;
      const cz = prev[o + 1] + (cur[o + 1] - prev[o + 1]) * mix;
      const alive = cur[o + 4];
      const bits = cur[o + 6];
      const state = bits & 7;
      const high = (bits & 16) !== 0;
      const burning = (bits & 8) !== 0 ? 0.35 : 0;
      const heading = Math.atan2(cur[o + 2], cur[o + 3]);
      const fighting = state === 2;
      const fleeing = state === 4;
      const loose = (fighting && type !== 1) || fleeing;
      // Nobody runs much faster than their squad, but stragglers may catch up.
      const quick = (UNITS[type].speed * 1.35 + 0.5) * this.hurry;

      for (let k = 0; k < SQUAD_SIZE; k++) {
        const s = q * SQUAD_SIZE + k;
        if (this.dead[s]) {
          if (step > 0) this.settleBody(s, step);
        } else if (k >= alive) {
          this.die(s, blasts);
        } else if (step > 0) {
          const [tx, tz] = this.slot(s, k, cx, cz, heading, loose, high);
          let dx = tx - this.x[s];
          let dz = tz - this.z[s];
          const d = Math.sqrt(dx * dx + dz * dz);
          const most = quick * step * (d > 1.5 ? 2.5 : 1);
          const go = Math.min(d * (1 - Math.exp(-(3.2 + 3 * this.seed[s]) * step)), most);
          if (d > 1e-5) {
            dx *= go / d;
            dz *= go / d;
            this.x[s] += dx;
            this.z[s] += dz;
          }
          const speed = go / step;
          this.y[s] += (this.feet(this.x[s], this.z[s], cx, cz, high) - this.y[s]) * settle;
          const walking = Math.min(1, speed / 0.9);
          this.walk[s] += (walking - this.walk[s]) * settle;
          this.act[s] += ((fighting ? 1 : 0) - this.act[s]) * settle;
          this.stride[s] = (this.stride[s] + Math.min(0.7, go * 8.5)) % TAU;
          const want = speed > 0.45 && !fighting ? Math.atan2(dx, dz) : heading + (loose ? (this.seed[s] - 0.5) * 1.1 : 0);
          this.head[s] += wrap(want - this.head[s]) * turn;
        }

        const x = this.x[s];
        const y = this.y[s];
        const z = this.z[s];
        // Skip whoever is well outside the picture. The margin keeps shadows from popping in.
        const w = e[3] * x + e[7] * y + e[11] * z + e[15];
        if (w < -2) continue;
        const px = e[0] * x + e[4] * y + e[8] * z + e[12];
        const py = e[1] * x + e[5] * y + e[9] * z + e[13];
        const edge = Math.abs(w) * 1.03 + 4;
        if (px > edge || px < -edge || py > edge || py < -edge) continue;
        const ax = x - cam.x;
        const ay = y - cam.y;
        const az = z - cam.z;
        const list = ax * ax + ay * ay + az * az < near2 ? this.near : this.far;
        list[type].push(x, y, z, this.head[s], this.stride[s], this.walk[s], this.act[s], this.fall[s], side, this.seed[s], this.dead[s] ? 0 : burning, HEIGHT * (0.93 + 0.14 * this.seed[s]));
      }
      // Whoever runs away drops the flag.
      if (alive > 0 && q % 5 === 2 && !fleeing) {
        const s = q * SQUAD_SIZE;
        this.banners.push(cx, this.dead[s] ? this.feet(cx, cz, cx, cz, high) : this.y[s], cz, type, side === DEF ? 0 : 1, heading);
      }
    }
    for (const r of this.near) r.done();
    for (const r of this.far) r.done();
  }

  private die(s: number, blasts: Blast[]) {
    this.dead[s] = 1;
    this.fall[s] = 0.02;
    this.vx[s] = this.vy[s] = this.vz[s] = 0;
    for (const b of blasts) {
      const dx = this.x[s] - b.x;
      const dz = this.z[s] - b.z;
      const d = Math.sqrt(dx * dx + dz * dz);
      if (d > b.r) continue;
      const push = b.power * (1 - (0.6 * d) / b.r) * (0.6 + Math.random() * 0.8);
      const away = d > 0.05 ? 1 / d : 0;
      this.vx[s] = (dx * away + Math.random() - 0.5) * push * 0.6;
      this.vz[s] = (dz * away + Math.random() - 0.5) * push * 0.6;
      this.vy[s] = push;
      return;
    }
  }

  private settleBody(s: number, step: number) {
    const floor = this.land.roofAt(this.x[s], this.z[s]);
    // Bodies on a wall stay up there; bodies beside one stay down.
    const rest = floor > this.y[s] + 1 ? this.land.heightAt(this.x[s], this.z[s]) : floor;
    if (this.vy[s] !== 0) {
      this.vy[s] -= 9 * step;
      this.x[s] += this.vx[s] * step;
      this.y[s] += this.vy[s] * step;
      this.z[s] += this.vz[s] * step;
      this.fall[s] += 2.6 * step;
      if (this.y[s] <= rest && this.vy[s] < 0) {
        this.y[s] = rest;
        this.vy[s] = 0;
        // Flat on the back or on the face, whichever comes next.
        this.fall[s] = Math.max(1, Math.round((this.fall[s] - 1) / 2) * 2 + 1);
      }
      return;
    }
    if (this.fall[s] < 1) this.fall[s] = Math.min(1, this.fall[s] + 2.8 * step);
    if (this.y[s] > rest) this.y[s] = Math.max(rest, this.y[s] - 5 * step);
  }

  /** A living squad of this kind to look at. */
  find(type: number, ents: Float32Array): { x: number; y: number; z: number; heading: number } | null {
    const mine = this.squads.filter((i) => this.types[i] === type && ents[i * ENT_STRIDE + 4] > 0);
    // On the ground they are easier to see than on a wall.
    const low = mine.filter((i) => (ents[i * ENT_STRIDE + 6] & 16) === 0);
    const i = (low.length ? low : mine)[Math.floor(Math.random() * (low.length || mine.length))];
    if (i === undefined) return null;
    const o = i * ENT_STRIDE;
    const high = (ents[o + 6] & 16) !== 0;
    return { x: ents[o], y: this.feet(ents[o], ents[o + 1], ents[o], ents[o + 1], high), z: ents[o + 1], heading: Math.atan2(ents[o + 2], ents[o + 3]) };
  }

  setShadows(on: boolean) {
    for (const r of [...this.near, ...this.far]) r.mesh.castShadow = on;
  }
}
