// Time of day and weather. Looks only: the battle plays out the same in any light.
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, LineSegments, LinearSRGBColorSpace, PointLight, Points,
  ShaderMaterial, Vector3, type Object3D,
} from 'three';

export const TIMES = [['day', 'Day'], ['dusk', 'Sunset'], ['night', 'Night']] as const;
export const SKIES = [['clear', 'Clear'], ['rain', 'Rain'], ['snow', 'Snow'], ['fog', 'Fog']] as const;
export type Time = (typeof TIMES)[number][0];
export type Sky = (typeof SKIES)[number][0];

/** Everything the scene needs to know about the light. */
export interface Mood {
  sun: Color;
  sunPower: number;
  /** Where the sun or the moon stands, seen from the ground. */
  from: Vector3;
  above: Color;
  below: Color;
  fill: number;
  exposure: number;
  /** The colour far away: the fog and the foot of the sky are the same, so the land fades into it. */
  haze: Color;
  near: number;
  far: number;
  top: Color;
  cloud: Color;
  /** 1 hides the blue of the sky and the sun. */
  overcast: number;
  stars: number;
  glow: Color;
  /** How bright smoke, dust, rain and snow are. */
  shade: number;
  snow: number;
  night: boolean;
}

/** The numbers exactly as written: these go straight to the screen. */
const raw = (hex: number) => new Color().setHex(hex, LinearSRGBColorSpace);

const LIGHT: Record<Time, () => Mood> = {
  day: () => ({
    sun: new Color(0xffe0ad), sunPower: 3.3, from: new Vector3(-124, 104, 116), above: new Color(0xc4d8ee), below: new Color(0x6f6040), fill: 1.55, exposure: 1.05,
    haze: raw(0xc9d3d6), near: 110, far: 520, top: raw(0x5485ba), cloud: raw(0xf5f2eb), overcast: 0, stars: 0, glow: raw(0xffcc80), shade: 1, snow: 0, night: false,
  }),
  dusk: () => ({
    sun: new Color(0xff9d58), sunPower: 3.1, from: new Vector3(-158, 46, 78), above: new Color(0xa89cc0), below: new Color(0x5e4a3a), fill: 1.3, exposure: 1.05,
    haze: raw(0xd6a07c), near: 90, far: 480, top: raw(0x465a8a), cloud: raw(0xf2b48e), overcast: 0, stars: 0.12, glow: raw(0xffa050), shade: 0.8, snow: 0, night: false,
  }),
  night: () => ({
    sun: new Color(0x9db6e8), sunPower: 2, from: new Vector3(-96, 118, -84), above: new Color(0x5a76b0), below: new Color(0x2a2a34), fill: 2.1, exposure: 1.2,
    haze: raw(0x141c2c), near: 70, far: 420, top: raw(0x060a17), cloud: raw(0x232d42), overcast: 0, stars: 1, glow: raw(0x9fb4dc), shade: 0.28, snow: 0, night: true,
  }),
};

export function moodOf(time: Time, sky: Sky): Mood {
  const m = LIGHT[time]();
  const dim = time === 'night' ? 0.17 : time === 'dusk' ? 0.72 : 1;
  const grey = (hex: number, amount: number) => {
    const c = raw(hex).multiplyScalar(dim);
    m.haze.lerp(c, amount);
    m.top.lerp(c, amount);
    m.cloud.lerp(c, amount);
  };
  if (sky === 'rain') {
    grey(0x8a949b, 0.8);
    Object.assign(m, { sunPower: m.sunPower * 0.4, fill: m.fill * 1.05, near: 30, far: 260, overcast: 0.9, stars: 0 });
  } else if (sky === 'snow') {
    grey(0xccd3d9, 0.8);
    Object.assign(m, { sunPower: m.sunPower * 0.55, fill: m.fill * 1.1, near: 35, far: 270, overcast: 0.9, stars: 0, snow: 0.82 });
  } else if (sky === 'fog') {
    grey(0xb6bfc1, 0.85);
    Object.assign(m, { sunPower: m.sunPower * 0.45, fill: m.fill * 1.15, near: 6, far: 115, overcast: 1, stars: 0 });
  }
  return m;
}

const BOX = 44;
const DROPS = 7000;

/** Rain and snow: one box of drops that goes along with the camera, each drop wrapping round to the other side. */
export class Fall {
  private readonly time = { value: 0 };
  private readonly eye = { value: new Vector3() };
  private readonly shade = { value: 1 };
  private readonly rain: LineSegments;
  private readonly flakes: Points;

  constructor(parent: Object3D, private readonly scale: { value: number }) {
    const wrap = /* glsl */ `
      uniform float uTime;
      uniform vec3 uEye;
      vec3 around(vec3 p) { return mod(p - uEye + ${BOX / 2}.0, ${BOX}.0) - ${BOX / 2}.0 + uEye; }
      float fade(vec3 p) { return 1.0 - smoothstep(${BOX * 0.3}, ${BOX / 2}.0, length(p - uEye)); }`;
    const uniforms = { uTime: this.time, uEye: this.eye, uScale: this.scale, uShade: this.shade };
    const look = { uniforms, transparent: true, depthWrite: false, fog: false };

    const drops = new BufferGeometry();
    const at = new Float32Array(DROPS * 6);
    const end = new Float32Array(DROPS * 2);
    for (let i = 0; i < DROPS; i++) {
      const p = [Math.random() * BOX, Math.random() * BOX, Math.random() * BOX];
      at.set([...p, ...p], i * 6);
      end[i * 2 + 1] = 1;
    }
    drops.setAttribute('position', new BufferAttribute(at, 3));
    drops.setAttribute('end', new BufferAttribute(end, 1));
    this.rain = new LineSegments(drops, new ShaderMaterial({
      ...look,
      vertexShader: /* glsl */ `
        attribute float end;
        varying float vA;
        ${wrap}
        void main() {
          vec3 way = vec3(3.0, -27.0, 1.5);
          vec3 p = around(position + way * uTime * (0.85 + 0.3 * fract(position.x * 7.3)));
          vA = fade(p) * (0.16 + 0.2 * end);
          gl_Position = projectionMatrix * viewMatrix * vec4(p + way * 0.03 * end, 1.0);
        }`,
      fragmentShader: 'uniform float uShade; varying float vA; void main() { gl_FragColor = vec4(vec3(0.8, 0.86, 0.92) * (0.3 + 0.7 * uShade), vA); }',
    }));

    const snow = new BufferGeometry();
    snow.setAttribute('position', new BufferAttribute(new Float32Array(Array.from({ length: DROPS * 3 }, () => Math.random() * BOX)), 3));
    this.flakes = new Points(snow, new ShaderMaterial({
      ...look,
      vertexShader: /* glsl */ `
        uniform float uScale;
        varying float vA;
        ${wrap}
        void main() {
          float own = fract(position.x * 5.7);
          vec3 p = position + vec3(0.9, -1.5 - own, 0.4) * uTime;
          p.x += sin(uTime * (0.7 + own) + own * 40.0) * 0.5;
          p.z += cos(uTime * (0.6 + own) + own * 60.0) * 0.5;
          p = around(p);
          vA = fade(p) * 0.85;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp((0.05 + 0.04 * own) * uScale / max(0.3, -mv.z), 1.0, 22.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uShade;
        varying float vA;
        void main() {
          float a = (1.0 - smoothstep(0.2, 1.0, length(gl_PointCoord - 0.5) * 2.0)) * vA;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vec3(0.95, 0.97, 1.0) * (0.35 + 0.65 * uShade), a);
        }`,
    }));
    for (const o of [this.rain, this.flakes]) {
      o.frustumCulled = false;
      o.renderOrder = 6;
      o.visible = false;
      parent.add(o);
    }
  }

  set(sky: Sky, shade: number) {
    this.rain.visible = sky === 'rain';
    this.flakes.visible = sky === 'snow';
    this.shade.value = shade;
  }

  update(step: number, eye: Vector3) {
    // Starts over long before the numbers get too big for the graphics card.
    this.time.value = (this.time.value + step) % 600;
    this.eye.value.copy(eye);
  }
}

const LIGHTS = 6;
const POWER = 15;
const MAX_GLOWS = 700;

interface Lamp {
  light: PointLight;
  power: number;
  lit: boolean;
}

/** Torches: a glow on every one of them, and real light from the few nearest to where the camera looks. */
export class Torches {
  private readonly lamps: Lamp[] = [];
  private readonly pos = new Float32Array(MAX_GLOWS * 3);
  private readonly geo = new BufferGeometry();
  private readonly points: Points;
  private readonly time = { value: 0 };
  private readonly far = { value: 400 };
  private on = false;

  constructor(parent: Object3D, scale: { value: number }) {
    for (let i = 0; i < LIGHTS; i++) {
      const light = new PointLight(0xff9748, 0, 13, 1.7);
      light.visible = false;
      parent.add(light);
      this.lamps.push({ light, power: 0, lit: false });
    }
    this.geo.setAttribute('position', new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage));
    this.points = new Points(this.geo, new ShaderMaterial({
      uniforms: { uScale: scale, uTime: this.time, uFar: this.far },
      vertexShader: /* glsl */ `
        uniform float uScale;
        uniform float uTime;
        uniform float uFar;
        varying float vA;
        void main() {
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          float own = float(gl_VertexID % 97);
          float flicker = 0.85 + 0.15 * sin(uTime * 11.0 + own * 2.3) * sin(uTime * 7.3 + own);
          gl_PointSize = clamp(1.5 * flicker * uScale / max(0.1, -mv.z), 2.5, 420.0);
          vA = flicker * (1.0 - smoothstep(uFar * 0.3, uFar, -mv.z));
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float halo = pow(max(0.0, 1.0 - r), 2.6);
          float core = 1.0 - smoothstep(0.04, 0.16, r);
          vec3 c = vec3(1.0, 0.5, 0.16) * halo * 0.55 + vec3(1.0, 0.85, 0.5) * core;
          gl_FragColor = vec4(c * vA, 1.0);
        }`,
      transparent: true, depthWrite: false, blending: AdditiveBlending, fog: false,
    }));
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.visible = false;
    parent.add(this.points);
  }

  set(on: boolean, far: number) {
    this.on = on;
    this.far.value = far;
    this.points.visible = on;
    for (const l of this.lamps) l.light.visible = on;
  }

  /** `at` holds x, y, z for every torch burning now. */
  update(at: number[], target: Vector3, time: number, dt: number) {
    if (!this.on) return;
    this.time.value = time;
    const n = Math.min(MAX_GLOWS, at.length / 3);
    for (let i = 0; i < n * 3; i++) this.pos[i] = at[i];
    this.geo.setDrawRange(0, n);
    this.geo.getAttribute('position').needsUpdate = true;

    const near = (a: Vector3, k: number) => {
      const dx = a.x - at[k * 3];
      const dy = a.y - at[k * 3 + 1];
      const dz = a.z - at[k * 3 + 2];
      return dx * dx + dy * dy + dz * dz;
    };
    const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => near(target, a) - near(target, b));
    // The nearest ones, but not all six on the same corner.
    const wanted: number[] = [];
    for (const k of order) {
      if (wanted.length === LIGHTS) break;
      const here = new Vector3(at[k * 3], at[k * 3 + 1], at[k * 3 + 2]);
      if (wanted.every((w) => near(here, w) > 20)) wanted.push(k);
    }
    const free = new Set(wanted);
    for (const l of this.lamps) {
      // Stay with the torch it was on, also when that is being carried along.
      let own = -1;
      for (const k of free) if (near(l.light.position, k) < 2.5 && (own < 0 || near(l.light.position, k) < near(l.light.position, own))) own = k;
      l.lit = l.lit && own >= 0;
      if (l.lit) {
        free.delete(own);
        l.light.position.set(at[own * 3], at[own * 3 + 1] + 0.25, at[own * 3 + 2]);
      }
    }
    for (const l of this.lamps) {
      l.power += ((l.lit ? POWER : 0) - l.power) * (1 - Math.exp(-6 * dt));
      if (!l.lit && l.power < 0.6) {
        const [k] = free;
        if (k !== undefined) {
          free.delete(k);
          l.lit = true;
          l.light.position.set(at[k * 3], at[k * 3 + 1] + 0.25, at[k * 3 + 2]);
        }
      }
      l.light.intensity = l.power * (0.9 + 0.1 * Math.sin(time * 13 + l.light.position.x * 5));
    }
  }
}
