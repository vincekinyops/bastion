// The battlefield on screen: light, camera, the plans while they are made, and what the battle engine says is happening.
import {
  ACESFilmicToneMapping, BackSide, Color, DirectionalLight, Fog, HemisphereLight, MOUSE, Matrix4, Mesh, PCFShadowMap, PerspectiveCamera, Raycaster,
  SRGBColorSpace, Scene, ShaderMaterial, SphereGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { ATT, BATTLE_SECONDS, BLOCKS, CAPTURE_SECONDS, HZ, KEEP, MAP_H, MAP_W, S, SOLDIER_LIMIT, SQUAD_SIZE, TILES, U, UNITS, type MapId } from '../sim/config';
import type { Blueprint, Draft } from '../sim/blueprint';
import { ENT_STRIDE, EVENT_STRIDE, Ev, TILE_STRIDE, lineUp, type BattleResult, type BattleSetup, type Snapshot } from '../sim/engine';
import { groundWith, heightsOf } from '../sim/terrain';
import type { FromSim, ToSim } from '../worker/sim.worker';
import type { Sound } from '../app/sound';
import { Castle } from './castle';
import { Crowd, type Blast } from './crowd';
import { Banners, Missiles, Puffs } from './effects';
import { Engines } from './engines';
import { Land, TOP, snow } from './land';
import { Marks, type Patch, type Ring } from './marks';
import { Fall, Torches, moodOf, type Mood, type Sky, type Time } from './weather';

export interface Hud {
  phase: 'loading' | 'plan' | 'fight' | 'over';
  start: [number, number];
  count: [number, number];
  seconds: number;
  /** How long the castle has to hold. */
  length: number;
  capture: number;
  speed: number;
  fps: number;
  auto: boolean;
  high: boolean;
  alert: string;
  broken: string;
  result: BattleResult | null;
  /** A video of the battle is being made. */
  filming: boolean;
}

/** A place on the battlefield under the mouse. */
export interface Spot {
  x: number;
  y: number;
  z: number;
  tile: number;
  /** The mouse is on troops, not on the ground. */
  troop: boolean;
}

export interface Aim {
  /** Tiles where the mouse can also land on somebody standing there. */
  troops?: (tile: number) => boolean;
  /** Look through walls to the ground, so a wall being drawn doesn't get in its own way. */
  bare?: boolean;
  /** Stay at this height, so rubbing out a wall doesn't jump to whatever is behind it. */
  level?: number;
}

export type View = 'field' | 'castle' | 'army' | 'walls' | 'fight';


/** One automatic camera move. Angles in radians, yaw -1.57 looks from the attackers' side. */
interface Move {
  on: 'action' | 'front' | 'field' | 'keep';
  dist: number;
  tilt: number;
  yaw: number;
  spin: number;
  zoom: number;
  last: number;
}
const MARCH: Move = { on: 'front', dist: 19, tilt: 0.27, yaw: -1.9, spin: 0.045, zoom: -0.01, last: 10 };
const MOVES: Move[] = [
  { on: 'action', dist: 13, tilt: 0.2, yaw: -2.3, spin: 0.08, zoom: -0.015, last: 9 },
  { on: 'action', dist: 27, tilt: 0.42, yaw: 1.1, spin: -0.05, zoom: 0, last: 9 },
  { on: 'field', dist: 70, tilt: 0.5, yaw: -0.8, spin: 0.03, zoom: -0.01, last: 8 },
  { on: 'action', dist: 17, tilt: 0.24, yaw: 0.3, spin: 0.07, zoom: 0, last: 10 },
  { on: 'keep', dist: 46, tilt: 0.36, yaw: -1.7, spin: 0.05, zoom: -0.01, last: 8 },
  { on: 'action', dist: 9, tilt: 0.17, yaw: -0.9, spin: -0.06, zoom: 0.02, last: 8 },
];

export class Stage {
  hud: Hud;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(48, 1, 0.15, 1400);
  private readonly controls: MapControls;
  private readonly sun = new DirectionalLight(0xffe0ad, 3.3);
  private readonly fill = new HemisphereLight();
  private mood: Mood = moodOf('day', 'clear');
  private readonly sky: Mesh;
  private readonly skyLook = {
    uLow: { value: new Color() }, uTop: { value: new Color() }, uCloud: { value: new Color() }, uGlow: { value: new Color() },
    uSun: { value: new Vector3() }, uOvercast: { value: 0 }, uStars: { value: 0 },
  };
  private readonly clock = { value: 0 };
  private readonly view = new Matrix4();
  private readonly sim: Worker;
  private readonly ray = new Raycaster();

  /** What is on the ground now. Shared with everything that draws, so it is changed in place. */
  private readonly ground = new Uint8Array(TILES);
  private readonly struct = new Uint8Array(TILES);
  private readonly hill = new Float32Array(TILES);
  private map: MapId | null = null;
  /** The castle was damaged since it was last laid out. */
  private worn = false;
  private plan: { map: MapId; def: Draft; att: Draft; stay: boolean } | null = null;
  private setup: BattleSetup | null = null;
  /** The battle engine has answered: from here its messages belong to this battle. */
  private live = false;
  private fromPlan = false;
  private readonly land: Land;
  private readonly walls: Castle;
  private readonly crowd: Crowd;
  private readonly engines: Engines;
  private readonly puffs: Puffs;
  private readonly missiles: Missiles;
  private readonly banners: Banners;
  private readonly marks: Marks;
  private readonly fall: Fall;
  private readonly torches: Torches;
  private film: { recorder: MediaRecorder; w: number; h: number } | null = null;
  /** How high the ground was under the point the camera looks at. */
  private under = 0;

  private types: Uint8Array = new Uint8Array(0);
  private sides: Uint8Array = new Uint8Array(0);
  private prev: Float32Array = new Float32Array(0);
  private cur: Float32Array = new Float32Array(0);
  private shots: Float32Array = new Float32Array(0);
  private curAt = 0;
  private gap = 50;
  private simGap = 0.05;
  private tick = 0;
  private readonly fires = new Set<number>();
  private blasts: Blast[] = [];

  private move: Move = MARCH;
  private moveAge = 0;
  private yaw = MARCH.yaw;
  private dist = MARCH.dist;
  private readonly focus = new Vector3(112, 0, 60);
  /** Where the fighting is, and how sure we are of it. */
  private readonly hot = new Vector3();
  private heat = 0;
  private readonly front = new Vector3(60, 0, 60);
  private glide: { at: number; p0: Vector3; t0: Vector3; p1: Vector3; t1: Vector3 } | null = null;
  private shake = 0;
  private readonly keys = new Set<string>();
  private readonly gone = new AbortController();
  private lastFrame = 0;
  private lastHud = 0;
  private frames = 0;
  private framesAt = 0;
  private alertTimer = 0;
  private stopped = false;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly sound: Sound, private readonly show: (hud: Hud) => void) {
    this.hud = {
      phase: 'loading', start: [0, 0], count: [0, 0], seconds: 0, length: BATTLE_SECONDS, capture: 0, speed: 1, fps: 0, auto: false,
      high: localStorage.getItem('bastion.3d.low') !== '1', alert: '', broken: '', result: null, filming: false,
    };
    const { scene } = this;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const log = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs)].filter(Boolean).join('\n');
      console.error(log);
      this.set({ broken: log.slice(0, 600) || 'A shader did not compile.' });
    };

    scene.fog = new Fog(0xc9d3d6, 110, 520);
    scene.add(this.fill);
    this.sun.castShadow = true;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 420;
    scene.add(this.sun, this.sun.target);
    this.sky = new Mesh(
      new SphereGeometry(900, 32, 16),
      new ShaderMaterial({
        side: BackSide, depthWrite: false, fog: false, uniforms: this.skyLook,
        vertexShader: 'varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: /* glsl */ `
          varying vec3 vDir;
          uniform vec3 uLow;
          uniform vec3 uTop;
          uniform vec3 uCloud;
          uniform vec3 uGlow;
          uniform vec3 uSun;
          uniform float uOvercast;
          uniform float uStars;
          float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
          float n(vec2 p) {
            vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(h(i), h(i + vec2(1.0, 0.0)), f.x), mix(h(i + vec2(0.0, 1.0)), h(i + vec2(1.0, 1.0)), f.x), f.y);
          }
          void main() {
            vec3 d = normalize(vDir);
            float up = max(d.y, 0.0);
            vec3 c = mix(uLow, uTop, pow(up, 0.55));
            float clear = 1.0 - uOvercast;
            vec2 cell = vec2(atan(d.z, d.x) * 70.0, d.y * 95.0);
            float own = h(floor(cell));
            float star = step(0.965, own) * (1.0 - smoothstep(0.05, 0.32, length(fract(cell) - 0.5)));
            c += vec3(0.85, 0.9, 1.0) * star * (own - 0.965) * 28.0 * smoothstep(0.04, 0.3, up) * uStars * clear;
            vec2 p = d.xz / (up + 0.18) * 1.6;
            float cloud = n(p) * 0.55 + n(p * 2.3) * 0.3 + n(p * 5.1) * 0.15;
            c = mix(c, uCloud, smoothstep(0.5, 0.78, cloud) * smoothstep(0.02, 0.25, up) * 0.75);
            float sunny = max(dot(d, uSun), 0.0);
            c += uGlow * (smoothstep(0.9988, 0.9994, sunny) + pow(sunny, 600.0) * 0.6 + pow(sunny, 9.0) * 0.16) * clear;
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    scene.add(this.sky);

    this.land = new Land(this.ground, this.struct, this.hill);
    scene.add(this.land.group);
    this.walls = new Castle(scene, this.land, this.ground, this.struct);
    this.crowd = new Crowd(scene, { uTime: this.clock }, this.land, this.ground, this.struct, SOLDIER_LIMIT * 2);
    this.marks = new Marks(scene, this.land, this.struct);
    this.puffs = new Puffs(scene);
    this.engines = new Engines(scene, this.land, this.struct, this.puffs);
    this.missiles = new Missiles(scene, this.land, this.puffs);
    this.banners = new Banners(scene, this.clock);
    this.fall = new Fall(scene, this.puffs.scale);
    this.torches = new Torches(scene, this.puffs.scale);

    this.controls = new MapControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.zoomToCursor = true;
    this.controls.minDistance = 2;
    this.controls.maxDistance = 210;
    this.controls.maxPolarAngle = 1.53;
    this.controls.mouseButtons = { LEFT: MOUSE.PAN, MIDDLE: MOUSE.ROTATE, RIGHT: MOUSE.ROTATE };
    this.controls.addEventListener('start', () => this.takeOver());
    this.camera.position.set(52, 62, 128);
    this.controls.target.set(104, 0, 60);
    this.applyQuality();
    this.setMood('day', 'clear');

    const { signal } = this.gone;
    window.addEventListener('keydown', (e) => this.key(e, true), { signal });
    window.addEventListener('keyup', (e) => this.key(e, false), { signal });
    window.addEventListener('blur', () => this.keys.clear(), { signal });

    this.sim = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
    this.sim.onmessage = (e: MessageEvent<FromSim>) => this.hear(e.data);
    this.sim.onerror = () => this.set({ broken: 'The battle engine could not start.' });

    const loop = (now: number) => {
      if (this.stopped) return;
      this.frame(now);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  dispose() {
    this.stopped = true;
    this.film?.recorder.stop();
    this.gone.abort();
    this.sim.terminate();
    this.controls.dispose();
    this.renderer.dispose();
  }

  private set(part: Partial<Hud>) {
    this.hud = { ...this.hud, ...part };
    this.show(this.hud);
  }

  private say(alert: string) {
    this.set({ alert });
    clearTimeout(this.alertTimer);
    this.alertTimer = window.setTimeout(() => this.set({ alert: '' }), 3200);
  }

  private tell(m: ToSim) {
    this.sim.postMessage(m);
  }

  // ---------- Planning ----------
  /** Shows both plans. Several changes in one frame are drawn once. `stay`: the same squads, so they walk to their new places. */
  showPlan(map: MapId, def: Draft, att: Draft, stay = false) {
    this.plan = { map, def, att, stay: stay && (this.plan?.stay ?? true) };
  }

  private drawPlan() {
    const { plan } = this;
    if (!plan) return;
    this.plan = null;
    this.layGround(plan.map, groundWith(plan.map, plan.def.struct), plan.def.struct);
    const { types, sides, ents } = lineUp(plan.def, plan.att);
    this.place(types, sides, ents, plan.stay);
    if (this.hud.phase === 'loading') this.set({ phase: 'plan' });
  }

  mark(patches: Patch[], ring: Ring | null = null) {
    // The marks lie on the land, so the land goes first.
    this.drawPlan();
    this.marks.show(patches, ring);
  }

  /** Leaves the battle. The plans have to be shown again after this. */
  toPlan() {
    this.stopFilm();
    this.tell({ t: 'stop' });
    this.live = false;
    clearTimeout(this.alertTimer);
    this.calm();
    this.set({ phase: 'plan', auto: false, result: null, alert: '', capture: 0, seconds: 0 });
    this.marks.planning(true);
    this.look('field');
  }

  /** The first wall top, soldier or piece of ground the view line under the mouse meets. */
  pick(clientX: number, clientY: number, { troops, bare, level }: Aim = {}): Spot | null {
    const r = this.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2(((clientX - r.left) / r.width) * 2 - 1, 1 - ((clientY - r.top) / r.height) * 2), this.camera);
    const { origin: o, direction: d } = this.ray.ray;
    if (d.y > -0.004) return null;
    if (level !== undefined) {
      const t = (level - o.y) / d.y;
      const [x, z] = [o.x + d.x * t, o.z + d.z * t];
      if (t < 0 || x < 0 || z < 0 || x >= MAP_W || z >= MAP_H) return null;
      return { x, y: level, z, tile: Math.floor(z) * MAP_W + Math.floor(x), troop: false };
    }
    const last = Math.min(500, (-1.6 - o.y) / d.y);
    for (let t = Math.max(0, (this.land.peak + TOP[S.TOWER] + 0.7 - o.y) / d.y); t < last; t += 0.1) {
      const x = o.x + d.x * t;
      const z = o.z + d.z * t;
      if (x < 0 || z < 0 || x >= MAP_W || z >= MAP_H) continue;
      const y = Math.max(this.land.waterAt(x, z), bare ? this.land.floorAt(x, z) : this.land.roofAt(x, z));
      const above = o.y + d.y * t - y;
      if (above > 0.65) continue;
      const tile = Math.floor(z) * MAP_W + Math.floor(x);
      const troop = troops?.(tile) ?? false;
      if (troop || above <= 0) return { x, y, z, tile, troop };
    }
    return null;
  }

  held(key: string) {
    return this.keys.has(key);
  }

  // ---------- Setting things out ----------
  private layGround(map: MapId, ground: Uint8Array, struct: Uint8Array) {
    const other = map !== this.map;
    let [x0, z0, x1, z1] = [MAP_W, MAP_H, -1, -1];
    let built = false;
    for (let t = 0; t < TILES; t++) {
      if (struct[t] !== this.struct[t]) built = true;
      if (ground[t] === this.ground[t] && (struct[t] === S.TAR) === (this.struct[t] === S.TAR)) continue;
      const x = t % MAP_W;
      const z = (t / MAP_W) | 0;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
    }
    this.ground.set(ground);
    this.struct.set(struct);
    this.map = map;
    if (other) {
      this.hill.set(heightsOf(map));
      this.land.rebuild(map === 'plain' ? 0.3 : 1);
      this.walls.newMap();
    } else if (x1 >= 0) this.land.patch(x0, z0, x1, z1);
    else if (built) this.land.replant();
    if (other || built || x1 >= 0) this.marks.relay();
    if (other || built || x1 >= 0 || this.worn) {
      this.walls.hp.fill(1);
      this.walls.burning.fill(0);
      this.walls.dirty = true;
      this.worn = false;
    }
  }

  private place(types: Uint8Array, sides: Uint8Array, ents: Float32Array, stay: boolean) {
    this.types = types;
    this.sides = sides;
    this.prev = this.cur = ents;
    this.crowd.reset(types, sides, ents, stay);
    this.engines.reset(types, sides, ents);
    this.findFront();
  }

  /** No more smoke, arrows and shaking. */
  private calm() {
    this.shots = new Float32Array(0);
    this.heat = 0;
    this.shake = 0;
    this.blasts = [];
    this.fires.clear();
    this.puffs.clear();
    this.missiles.clear();
    this.walls.setFlag(0);
  }

  // ---------- Buttons ----------
  /** `fromPlan`: the armies on screen are the ones that will fight, so they go from where they stand. */
  fight(setup: BattleSetup, fromPlan: boolean) {
    if (fromPlan) this.drawPlan();
    this.plan = null;
    this.setup = setup;
    this.fromPlan = fromPlan;
    this.live = false;
    clearTimeout(this.alertTimer);
    const speed = this.hud.speed || 1;
    const size = (b: Blueprint) => (b.squads.length / 2) * SQUAD_SIZE;
    const start: [number, number] = [size(setup.defender), size(setup.attacker)];
    this.marks.planning(false);
    this.set({ phase: 'fight', speed, auto: true, result: null, alert: '', start, count: start, seconds: 0, length: setup.seconds ?? BATTLE_SECONDS, capture: 0 });
    this.glide = null;
    this.tell({ t: 'start', setup, speed });
    this.sound.wake();
    this.sound.horn();
    this.heat = 0;
    this.nextMove(MARCH);
  }

  setSpeed(speed: number) {
    this.set({ speed });
    this.tell({ t: 'speed', speed });
  }

  setHigh(high: boolean) {
    localStorage.setItem('bastion.3d.low', high ? '0' : '1');
    this.set({ high });
    this.applyQuality();
  }

  setAuto() {
    this.glide = null;
    this.set({ auto: true });
    this.nextMove(MOVES[0]);
  }

  setMood(time: Time, sky: Sky) {
    const m = (this.mood = moodOf(time, sky));
    this.sun.color.copy(m.sun);
    this.sun.intensity = m.sunPower;
    this.fill.color.copy(m.above);
    this.fill.groundColor.copy(m.below);
    this.fill.intensity = m.fill;
    this.renderer.toneMappingExposure = m.exposure;
    const fog = this.scene.fog as Fog;
    // The fog wants its colour the usual way, the sky takes the numbers as they are.
    fog.color.setRGB(m.haze.r, m.haze.g, m.haze.b, SRGBColorSpace);
    fog.near = m.near;
    fog.far = m.far;
    const l = this.skyLook;
    l.uLow.value.copy(m.haze);
    l.uTop.value.copy(m.top);
    l.uCloud.value.copy(m.cloud);
    l.uGlow.value.copy(m.glow);
    l.uSun.value.copy(m.from).normalize();
    l.uOvercast.value = m.overcast;
    l.uStars.value = m.stars;
    snow.value = m.snow;
    this.puffs.shade.value = m.shade;
    this.missiles.night = m.night;
    this.fall.set(sky, m.shade);
    this.torches.set(m.night, m.far);
    this.sound.rain(sky === 'rain');
  }

  // ---------- Making a video ----------
  /** Films what is on screen, with the sound. `done` gets the video. */
  startFilm(done: (video: Blob, ending: string) => void) {
    if (this.film) return;
    const kind = ['video/mp4;codecs=avc1.640033,mp4a.40.2', 'video/mp4;codecs=avc1.640033,opus', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']
      .find((k) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(k));
    if (!kind) return this.say('This browser cannot make videos');
    // The picture keeps its size while filming, and video needs even numbers.
    const even = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
    const w = even(this.canvas.width);
    const h = even(this.canvas.height);
    this.renderer.setDrawingBufferSize(w, h, 1);
    this.sound.wake();
    const stream = this.canvas.captureStream(60);
    const track = this.sound.track();
    if (track) stream.addTrack(track);
    const recorder = new MediaRecorder(stream, { mimeType: kind, videoBitsPerSecond: 18_000_000 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    recorder.onstop = () => {
      for (const t of stream.getVideoTracks()) t.stop();
      this.film = null;
      if (this.stopped) return;
      this.applyQuality();
      this.set({ filming: false });
      if (parts.length) done(new Blob(parts, { type: kind.split(';')[0] }), kind.includes('mp4') ? 'mp4' : 'webm');
    };
    recorder.onerror = () => {
      if (recorder.state !== 'inactive') recorder.stop();
    };
    this.film = { recorder, w, h };
    recorder.start(1000);
    this.set({ filming: true });
  }

  stopFilm() {
    if (this.film && this.film.recorder.state !== 'inactive') this.film.recorder.stop();
  }

  look(where: View) {
    // Everything lifted by as much as the ground there.
    const from = (tx: number, ty: number, tz: number, x: number, y: number, z: number) => {
      const up = Math.max(0, this.land.hillAt(tx, tz));
      this.goTo(new Vector3(tx, ty + up, tz), new Vector3(x, y + up, z));
    };
    if (where === 'field') from(104, 0, 60, 52, 62, 128);
    else if (where === 'castle') from(142, 0, 60, 120, 44, 100);
    else if (where === 'army') from(39, 0, 60, 22, 42, 100);
    else if (where === 'walls') from(130, 2, 60, 141, 7.5, 70);
    else {
      const c = this.heat > 1 ? this.hot : this.front;
      const y = this.land.floorAt(c.x, c.z);
      this.goTo(new Vector3(c.x, y + 0.6, c.z), new Vector3(c.x - 6, y + 4, c.z + 9));
    }
  }

  /** Fly up to one squad of this kind, from the front. */
  visit(type: number) {
    const s = this.cur.length ? this.crowd.find(type, this.cur) : null;
    if (!s) return;
    const fx = Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    this.goTo(new Vector3(s.x, s.y + 0.35, s.z), new Vector3(s.x + fx * 2.6 + fz * 1.1, s.y + 1.15, s.z + fz * 2.6 - fx * 1.1));
  }

  private applyQuality() {
    const { high } = this.hud;
    if (!this.film) this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, high ? 1.6 : 1));
    const size = high ? 4096 : 2048;
    this.sun.shadow.mapSize.set(size, size);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null;
    this.crowd.lod = high ? 40 : 18;
    this.crowd.setShadows(high);
  }

  // ---------- Camera ----------
  private takeOver() {
    this.glide = null;
    if (this.hud.auto) this.set({ auto: false });
  }

  private goTo(target: Vector3, position: Vector3) {
    this.takeOver();
    this.glide = { at: 0, p0: this.camera.position.clone(), t0: this.controls.target.clone(), p1: position, t1: target };
  }

  private nextMove(m?: Move) {
    const others = MOVES.filter((x) => x !== this.move && (x.on !== 'action' || this.heat > 1));
    this.move = m ?? (others.length ? others[Math.floor(Math.random() * others.length)] : MARCH);
    this.moveAge = 0;
    this.yaw = this.move.yaw + (Math.random() - 0.5) * 0.5;
    this.dist = this.move.dist;
    // A cut, like in a film, not a long flight across the map.
    this.focus.copy(this.aim());
  }

  private aim(): Vector3 {
    const { on } = this.move;
    if (on === 'action') return this.heat > 0.5 ? this.hot : this.front;
    if (on === 'front') return this.front;
    if (on === 'keep') return new Vector3(KEEP.x - 7, 0, KEEP.y);
    return new Vector3((this.front.x + KEEP.x) / 2, 0, 60);
  }

  private moveCamera(dt: number) {
    const { camera, controls } = this;
    if (this.hud.auto) {
      this.moveAge += dt;
      if (this.moveAge > this.move.last) this.nextMove();
      this.focus.lerp(this.aim(), 1 - Math.exp(-0.9 * dt));
      this.yaw += this.move.spin * dt;
      this.dist *= 1 + this.move.zoom * dt;
      const flat = Math.cos(this.move.tilt) * this.dist;
      const y = this.land.floorAt(this.focus.x, this.focus.z) + 0.7;
      camera.position.set(this.focus.x + Math.sin(this.yaw) * flat, y + Math.sin(this.move.tilt) * this.dist, this.focus.z + Math.cos(this.yaw) * flat);
      controls.target.set(this.focus.x, y, this.focus.z);
      this.under = this.land.hillAt(this.focus.x, this.focus.z);
    } else {
      const gliding = this.glide !== null;
      if (this.glide) {
        const g = this.glide;
        g.at = Math.min(1, g.at + dt / 1.3);
        const k = g.at * g.at * (3 - 2 * g.at);
        camera.position.lerpVectors(g.p0, g.p1, k);
        controls.target.lerpVectors(g.t0, g.t1, k);
        if (g.at >= 1) this.glide = null;
      }
      this.walkCamera(dt);
      controls.update();
      const { target } = controls;
      const tx = Math.min(MAP_W + 10, Math.max(-10, target.x));
      const tz = Math.min(MAP_H + 10, Math.max(-10, target.z));
      camera.position.x += tx - target.x;
      camera.position.z += tz - target.z;
      target.x = tx;
      target.z = tz;
      // Over a hill the camera goes up with it.
      const hill = this.land.hillAt(tx, tz);
      if (!gliding) {
        const lift = hill - this.under;
        camera.position.y += lift;
        target.y += lift;
      }
      this.under = hill;
    }
    const low = this.land.roofAt(camera.position.x, camera.position.z) + 0.5;
    if (camera.position.y < low) camera.position.y = low;
    camera.lookAt(controls.target);
  }

  /** WASD and the arrows fly over the ground, Q and E turn. */
  private walkCamera(dt: number) {
    const has = (...k: string[]) => (k.some((x) => this.keys.has(x)) ? 1 : 0);
    const ahead = has('w', 'arrowup') - has('s', 'arrowdown');
    const right = has('d', 'arrowright') - has('a', 'arrowleft');
    const turn = has('q') - has('e');
    if (!ahead && !right && !turn) return;
    const { camera, controls } = this;
    const dx = controls.target.x - camera.position.x;
    const dz = controls.target.z - camera.position.z;
    const d = Math.max(0.1, Math.sqrt(dx * dx + dz * dz));
    const pace = (4 + camera.position.distanceTo(controls.target) * 0.8) * dt;
    const mx = ((dx / d) * ahead - (dz / d) * right) * pace;
    const mz = ((dz / d) * ahead + (dx / d) * right) * pace;
    camera.position.x += mx;
    camera.position.z += mz;
    controls.target.x += mx;
    controls.target.z += mz;
    if (turn) {
      const a = turn * dt * 1.2;
      const ox = camera.position.x - controls.target.x;
      const oz = camera.position.z - controls.target.z;
      camera.position.x = controls.target.x + ox * Math.cos(a) - oz * Math.sin(a);
      camera.position.z = controls.target.z + ox * Math.sin(a) + oz * Math.cos(a);
    }
  }

  private key(e: KeyboardEvent, down: boolean) {
    const k = e.key.toLowerCase();
    if (!down) {
      this.keys.delete(k);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
    if (k === ' ') {
      e.preventDefault();
      if (this.hud.phase !== 'fight') this.keys.add(k);
      else if (!e.repeat) this.setSpeed(this.hud.speed === 0 ? 1 : 0);
      return;
    }
    if (['w', 'a', 's', 'd', 'q', 'e'].includes(k) || k.startsWith('arrow')) {
      e.preventDefault();
      this.keys.add(k);
      this.takeOver();
    }
  }

  // ---------- The battle ----------
  private hear(m: FromSim) {
    if (m.t === 'error') return this.set({ broken: `The battle stopped: ${m.message}` });
    if (this.hud.phase !== 'fight' || !this.setup) return;
    if (m.t === 'init') {
      this.calm();
      this.layGround(this.setup.map, m.ground, m.struct);
      this.place(m.types, m.sides, m.first.ents, this.fromPlan);
      this.fromPlan = false;
      this.shots = m.first.shots;
      this.tick = 0;
      this.curAt = performance.now();
      this.live = true;
      if (this.hud.auto) this.focus.copy(this.aim());
    } else if (m.t === 'snap') {
      if (this.live) this.take(m.snap);
    } else if (this.live) {
      const { result } = m;
      const won = result.winner === 'defender' ? 0 : 1;
      this.walls.setFlag(won);
      this.sound.ending(true);
      // Nobody left to swing at.
      for (let o = 6; o < this.cur.length; o += ENT_STRIDE) if ((this.cur[o] & 7) !== 0) this.cur[o] -= this.cur[o] & 7;
      this.prev = this.cur;
      this.shots = new Float32Array(0);
      this.set({ phase: 'over', result, count: result.left, seconds: result.seconds, alert: '' });
      // A few more seconds of the field, then the video is done.
      const { film } = this;
      if (film) window.setTimeout(() => film === this.film && this.hud.phase === 'over' && this.stopFilm(), 5000);
    }
  }

  private take(s: Snapshot) {
    const now = performance.now();
    const waited = now - this.curAt;
    if (waited < 400) this.gap += (waited - this.gap) * 0.2;
    this.curAt = now;
    this.simGap = (s.tick - this.tick) / HZ;
    this.tick = s.tick;
    this.prev = this.cur;
    this.cur = s.ents;
    this.missiles.landed(this.shots, s.shots);
    this.shots = s.shots;
    for (let k = 0; k < s.tiles.length; k += TILE_STRIDE) {
      const t = s.tiles[k];
      this.struct[t] = s.tiles[k + 1];
      this.walls.hp[t] = s.tiles[k + 2];
      this.walls.burning[t] = s.tiles[k + 3];
      if (s.tiles[k + 3]) this.fires.add(t);
      else this.fires.delete(t);
      this.walls.dirty = this.worn = true;
    }
    this.heat *= Math.exp(-0.5 * this.simGap);
    this.happen(s.events);
    this.sound.hear(s.events);
    if (s.tick % 10 < 4) this.findFront();
    if (now - this.lastHud > 200) {
      this.lastHud = now;
      this.set({ count: s.count, seconds: s.tick / HZ, capture: s.capture / CAPTURE_SECONDS });
    }
  }

  /** The head of the attack: the middle of its foremost third. */
  private findFront() {
    const at: [number, number][] = [];
    for (let i = 0; i < this.types.length; i++) {
      const o = i * ENT_STRIDE;
      if (this.sides[i] === ATT && this.cur[o + 4] > 0 && UNITS[this.types[i]].soldier) at.push([this.cur[o], this.cur[o + 1]]);
    }
    if (!at.length) return;
    at.sort((a, b) => b[0] - a[0]);
    const n = Math.ceil(at.length / 3);
    let x = 0;
    let z = 0;
    for (let i = 0; i < n; i++) {
      x += at[i][0] / n;
      z += at[i][1] / n;
    }
    this.front.set(x, 0, z);
  }

  private warm(x: number, z: number, by: number) {
    const total = this.heat + by;
    this.hot.x = (this.hot.x * this.heat + x * by) / total;
    this.hot.z = (this.hot.z * this.heat + z * by) / total;
    this.heat = Math.min(40, total);
  }

  private jolt(x: number, z: number, power: number) {
    const dx = x - this.camera.position.x;
    const dz = z - this.camera.position.z;
    this.shake = Math.min(1, this.shake + power * Math.max(0, 1 - Math.sqrt(dx * dx + dz * dz) / 70));
  }

  private happen(e: Float32Array) {
    const { puffs, missiles, land } = this;
    for (let k = 0; k < e.length; k += EVENT_STRIDE) {
      const x = e[k + 1];
      const z = e[k + 2];
      const size = e[k + 3];
      const roof = land.roofAt(x, z);
      const floor = land.floorAt(x, z);
      const walled = roof > floor + 0.5;
      const base = Math.max(land.hillAt(x, z), floor);
      switch (e[k] as Ev) {
        case Ev.Catapult:
          this.engines.fired(U.CATAPULT, x, z);
          break;
        case Ev.Trebuchet:
          this.engines.fired(U.TREBUCHET, x, z);
          break;
        case Ev.Stone:
          puffs.dust(x, walled ? base + 1.3 : floor, z, Math.ceil(7 * size), 2.2 * size);
          missiles.burst(x, walled ? base + 1.2 : floor + 0.1, z, Math.ceil(4 * size), 3.4 * size);
          this.blasts.push({ x, z, r: 2 * size, power: 3.4 * size, left: 0.3 });
          this.jolt(x, z, 0.12 * size);
          break;
        case Ev.Boulder:
          puffs.dust(x, walled ? base + 1.4 : floor, z, 22, 4.6);
          missiles.burst(x, walled ? base + 1.4 : floor + 0.1, z, 14, 6);
          this.blasts.push({ x, z, r: 3, power: 5.5, left: 0.35 });
          this.jolt(x, z, 0.55);
          break;
        case Ev.Destroyed:
          if (size > 1) {
            puffs.dust(x, base + 0.9, z, 12 + size * 5, 3.2);
            missiles.burst(x, base + 0.9, z, 9 + size * 3, 4.2);
            this.jolt(x, z, 0.16 * size);
            this.warm(x, z, 6);
          } else {
            puffs.fire(x, roof + 0.4, z, 10, 1.6, 0.9);
            missiles.burst(x, roof + 0.3, z, 8, 3.4);
          }
          break;
        case Ev.Blast:
          puffs.fire(x, base + 0.7, z, 34, 5, 1.5);
          puffs.dust(x, base + 0.7, z, 24, 6, 0.6);
          missiles.burst(x, base + 0.8, z, 22, 7);
          this.blasts.push({ x, z, r: 3.4, power: 6.5, left: 0.35 });
          this.jolt(x, z, 0.6);
          this.warm(x, z, 8);
          break;
        case Ev.Fire:
          puffs.fire(x, floor + 0.3, z, 40, 3.6, 1.5);
          for (let i = 0; i < 6; i++) puffs.smoke(x + Math.random() * 2 - 1, floor + 1, z + Math.random() * 2 - 1);
          this.jolt(x, z, 0.25);
          this.warm(x, z, 5);
          break;
        case Ev.Pour:
          for (let i = 0; i < 5; i++) puffs.fire(x, floor + i * 0.5, z, 3, 0.7, 0.8);
          break;
        case Ev.Clash:
          if (Math.random() < 0.4) puffs.add({ x: x + Math.random() - 0.5, y: floor + 0.5, z: z + Math.random() - 0.5, life: 0.13, size: 0.16, r: 1, g: 0.9, b: 0.6, a: 0.9, glow: 1 });
          if (Math.random() < 0.18) puffs.add({ x, y: floor + 0.1, z, life: 1.6, size: 0.7, grow: 0.7, vy: 0.3, r: 0.6, g: 0.53, b: 0.42, a: 0.16 });
          this.warm(x, z, 1);
          break;
        case Ev.Drowned:
          for (let i = 0; i < 6; i++) puffs.add({ x: x + Math.random() - 0.5, y: land.waterAt(x, z) + 0.2, z: z + Math.random() - 0.5, vy: 1.6 + Math.random(), life: 0.6, size: 0.3, r: 0.8, g: 0.88, b: 0.92, a: 0.5, rise: -5 });
          break;
        case Ev.Breach:
          this.say('The wall is breached');
          if (this.hud.auto && this.moveAge > 3) {
            this.warm(x, z, 30);
            this.nextMove(MOVES[1]);
          }
          break;
        default:
      }
    }
  }

  // ---------- Each frame ----------
  private frame(now: number) {
    const { canvas, camera, renderer } = this;
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.frames++;
    if (now - this.framesAt > 500) {
      const fps = Math.round((this.frames * 1000) / (now - this.framesAt));
      this.frames = 0;
      this.framesAt = now;
      if (fps !== this.hud.fps) this.set({ fps });
    }
    const w = Math.max(1, canvas.clientWidth);
    const h = Math.max(1, canvas.clientHeight);
    const ratio = renderer.getPixelRatio();
    if (!this.film && (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio))) renderer.setSize(w, h, false);
    const aspect = this.film ? this.film.w / this.film.h : w / h;
    if (Math.abs(camera.aspect - aspect) > 1e-4) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
    this.puffs.scale.value = canvas.height / (2 * Math.tan((camera.fov * Math.PI) / 360));

    this.drawPlan();
    this.moveCamera(dt);
    this.shake = Math.max(0, this.shake - dt * 1.7);
    if (this.shake > 0) {
      const j = this.shake * this.shake * 0.32;
      camera.position.x += (Math.random() - 0.5) * j;
      camera.position.y += (Math.random() - 0.5) * j;
      camera.position.z += (Math.random() - 0.5) * j;
    }
    camera.updateMatrixWorld();
    this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.sky.position.copy(camera.position);
    this.aimSun();

    const pace = this.hud.phase === 'fight' ? this.hud.speed : 1;
    const step = dt * pace;
    const time = (this.clock.value = (this.clock.value + dt * (pace === 0 ? 0 : 0.6 + 0.4 * pace)) % 3600);
    this.land.update(time, dt);
    this.walls.update(dt, time);
    const mix = this.hud.phase === 'fight' ? Math.min(1, (now - this.curAt) / Math.max(16, this.gap)) : 1;
    this.crowd.hurry = this.hud.phase === 'plan' ? 7 : 1;
    this.crowd.update(dt, pace, this.prev, this.cur, mix, camera, this.view, this.blasts);
    this.engines.update(step, time, this.prev, this.cur, mix);
    this.missiles.update(this.shots, (1 - mix) * this.simGap, step);
    const { target } = this.controls;
    this.banners.update(this.crowd.banners, Math.atan2(camera.position.x - target.x, camera.position.z - target.z));
    if (this.mood.night) this.torches.update(this.flames(), target, time, dt);
    this.fall.update(step > 0 ? Math.min(step, dt) : 0, camera.position);
    for (const b of this.blasts) b.left -= step;
    if (this.blasts.length) this.blasts = this.blasts.filter((b) => b.left > 0);
    if (step > 0) this.burn(step);
    this.puffs.update(step);
    renderer.render(this.scene, camera);
  }

  /** Every torch burning now: on the castle, and one carried beside each banner. */
  private flames(): number[] {
    const at = [...this.walls.torches];
    const { banners } = this.crowd;
    for (let k = 0; k < banners.length; k += 6) at.push(banners[k] - 0.3, banners[k + 1] + 0.95, banners[k + 2] + 0.2);
    return at;
  }

  private burn(step: number) {
    for (const t of this.fires) {
      if (Math.random() > step * 8) continue;
      const x = (t % MAP_W) + Math.random();
      const z = Math.floor(t / MAP_W) + Math.random();
      const base = this.land.hillAt(x, z);
      const y = base + (this.land.roofAt(x, z) - base) * (BLOCKS[this.struct[t]] ? 0.4 + Math.random() * 0.7 : 1);
      this.puffs.fire(x, y, z, 1, 0.4, 1.1);
      if (Math.random() < 0.3) this.puffs.smoke(x, y + 0.9, z);
    }
  }

  /** Shadows follow the camera, sharp up close and coarse from far away. */
  private aimSun() {
    const { target } = this.controls;
    const away = this.camera.position.distanceTo(target);
    const reach = Math.min(120, Math.max(16, away * 1.15));
    const c = this.sun.shadow.camera;
    if (Math.abs(c.right - reach) > reach * 0.04) {
      c.left = c.bottom = -reach;
      c.right = c.top = reach;
      c.updateProjectionMatrix();
    }
    this.sun.target.position.copy(target);
    this.sun.position.copy(target).add(this.mood.from);
    this.sun.target.updateMatrixWorld();
  }
}

/** Keys belong to a text box or an open window, not to the battlefield. */
export const typing = (e: KeyboardEvent) =>
  e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
  || document.querySelector('dialog[open]') !== null;
