import { BoxGeometry, CircleGeometry, Color, ConeGeometry, DoubleSide, Group, Mesh, MeshLambertMaterial, MeshPhongMaterial, PlaneGeometry, type Object3D } from 'three';
import { BLOCKS, G, KEEP, MAP_H, MAP_W, S, TILES } from '../sim/config';
import { Copies, chunk, wallBox } from './kit';
import { SPAN_Y, TOP, snowy, type Land } from './land';
import { TEAM_HEX, bricks, timber } from './textures';

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** The same "random" number for the same tile every time, so nothing jumps when the castle is redrawn. */
const pick = (t: number, k: number) => {
  const v = Math.sin(t * 12.9898 + k * 78.233) * 43758.5453;
  return v - Math.floor(v);
};

/** Walls, gates, bridges and the keep. Redrawn whenever a wall is damaged or a bridge laid. */
export class Castle {
  readonly group = new Group();
  readonly hp = new Float32Array(TILES).fill(1);
  readonly burning = new Uint8Array(TILES);
  dirty = true;
  private wait = 0;
  private readonly stone: Copies;
  private readonly wood: Copies;
  private readonly tower: Copies;
  private readonly towerTop: Copies;
  private readonly gate: Copies;
  private readonly door: Copies;
  private readonly blocks: Copies;
  private readonly stakes: Copies;
  private readonly rocks: Copies;
  private readonly planks: Copies;
  private readonly tar: Copies;
  /** How far up each drawbridge tile is, 0 to 1. */
  private readonly lift = new Float32Array(TILES);
  /** Where torches burn at night: x, y, z, … */
  torches: number[] = [];
  private readonly flag: Mesh;
  private readonly keep = new Group();
  private readonly deck3: [Copies, Copies, Copies];

  constructor(parent: Object3D, private readonly land: Land, private readonly ground: Uint8Array, private readonly struct: Uint8Array) {
    const brick = snowy(new MeshLambertMaterial({ map: bricks(), color: 0xd8cfbd }));
    const log = snowy(new MeshLambertMaterial({ map: timber() }));
    const plain = snowy(new MeshLambertMaterial());
    const g = this.group;
    this.stone = new Copies(g, wallBox(1, -0.5, TOP[S.STONE], 1), brick, 1600);
    this.wood = new Copies(g, wallBox(1, -0.5, TOP[S.WOOD], 1), log, 1600);
    this.tower = new Copies(g, wallBox(1.5, -0.5, TOP[S.TOWER] - 0.3, 1.5), brick, 300);
    this.towerTop = new Copies(g, wallBox(1.86, TOP[S.TOWER] - 0.35, TOP[S.TOWER], 1.86), brick, 300);
    this.gate = new Copies(g, wallBox(1.16, 1.75, TOP[S.GATE], 1.16), brick, 260);
    this.door = new Copies(g, wallBox(1, -0.3, 1.8, 0.35), log, 260);
    this.blocks = new Copies(g, new BoxGeometry(1, 1, 1), plain, 9000);
    this.stakes = new Copies(g, new ConeGeometry(0.5, 1, 5), plain, 18000);
    this.rocks = new Copies(g, chunk(), new MeshLambertMaterial({ flatShading: true }), 9000);
    this.planks = new Copies(g, new BoxGeometry(1, 1, 1), log, 6000);
    this.tar = new Copies(g, new CircleGeometry(0.66, 12).rotateX(-Math.PI / 2), new MeshPhongMaterial({ color: 0x0d0a08, specular: 0x9aa0a8, shininess: 90, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), 1600, false);
    this.tar.mesh.receiveShadow = true;

    // The keep.
    const [kx, kz] = [KEEP.x + 0.5, KEEP.y + 0.5];
    const base = 0;
    const k3 = this.keep;
    g.add(k3);
    const solid = (geo: ReturnType<typeof wallBox>, x: number, y: number, z: number, material = brick) => {
      const m = new Mesh(geo, material);
      m.position.set(x, y, z);
      m.castShadow = m.receiveShadow = true;
      k3.add(m);
      return m;
    };
    solid(wallBox(3.2, -0.6, 7, 3.2), kx, base, kz);
    solid(wallBox(3.7, 6.5, 7.1, 3.7), kx, base, kz);
    solid(wallBox(3.6, -0.6, 0.5, 3.6), kx, base, kz);
    for (const [x, z] of [[-1.5, -1.5], [1.5, -1.5], [-1.5, 1.5], [1.5, 1.5]]) solid(wallBox(0.75, 5.6, 8.2, 0.75), kx + x, base, kz + z);
    solid(wallBox(1.5, 7, 9, 1.5), kx, base, kz);
    const roof = new Mesh(new ConeGeometry(1.35, 1.7, 4), snowy(new MeshLambertMaterial({ color: 0x3f4a5a, flatShading: true })));
    roof.position.set(kx, base + 9.85, kz);
    roof.rotation.y = Math.PI / 4;
    roof.castShadow = true;
    k3.add(roof);
    const dark = new MeshLambertMaterial({ color: 0x15110d });
    for (const y of [2.2, 4.2]) {
      for (const s of [-0.75, 0.75]) {
        for (const [dx, dz] of SIDES) {
          solid(wallBox(dx ? 0.06 : 0.22, 0, 0.75, dx ? 0.22 : 0.06), kx + dx * 1.6 + (dx ? 0 : s), base + y, kz + dz * 1.6 + (dz ? 0 : s), dark);
        }
      }
    }
    for (let k = 0; k < 4; k++) for (const [dx, dz] of SIDES) {
      const along = (k - 1.5) * 0.8;
      solid(wallBox(0.36, 7.1, 7.5, 0.36), kx + dx * 1.67 + (dx ? 0 : along), base, kz + dz * 1.67 + (dz ? 0 : along));
    }
    const pole = new Mesh(wallBox(0.09, 0, 3.4, 0.09), new MeshLambertMaterial({ color: 0x4a3520 }));
    pole.position.set(kx, base + 10.4, kz);
    k3.add(pole);
    this.flag = new Mesh(new PlaneGeometry(2.6, 1.4, 14, 3), new MeshLambertMaterial({ color: TEAM_HEX[0], side: DoubleSide }));
    this.flag.position.set(kx + 1.34, base + 13, kz);
    this.flag.castShadow = true;
    k3.add(this.flag);
    this.deck3 = [
      new Copies(g, wallBox(1.02, -0.18, SPAN_Y, 1.02), brick, 1200),
      new Copies(g, wallBox(1, 0, 0.42, 1), brick, 2400),
      new Copies(g, wallBox(0.9, -1.6, -0.1, 1), brick, 600),
    ];
    parent.add(g);
  }

  setFlag(side: number) {
    (this.flag.material as MeshLambertMaterial).color.set(TEAM_HEX[side]);
  }

  /** A different map: the stone bridges that belong to it (they never fall), and the ground under the keep. */
  newMap() {
    this.keep.position.y = this.land.heightAt(KEEP.x + 0.5, KEEP.y + 0.5);
    const span: number[] = [];
    for (let t = 0; t < TILES; t++) if (this.ground[t] === G.SPAN) span.push(t);
    const [deck, rail, pier] = this.deck3;
    for (const c of this.deck3) c.begin();
    for (const t of span) {
      const x = t % MAP_W;
      const z = (t / MAP_W) | 0;
      const y = this.land.hill[t];
      deck.add(x + 0.5, y, z + 0.5);
      if (x % 4 === 0) pier.add(x + 0.5, y, z + 0.5);
      for (const dz of [-1, 1]) {
        const n = (z + dz) * MAP_W + x;
        if (n < 0 || n >= TILES || this.ground[n] === G.SPAN) continue;
        rail.add(x + 0.5, y + SPAN_Y - 0.02, z + 0.5 + dz * 0.44, 1, 1, 0.14);
      }
    }
    for (const c of this.deck3) c.end();
  }

  update(dt: number, time: number) {
    const p = this.flag.geometry.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) + 1.3;
      p.setZ(i, Math.sin(x * 2.6 - time * 6) * 0.13 * x);
    }
    p.needsUpdate = true;
    this.flag.geometry.computeVertexNormals();
    this.wait -= dt;
    if (!this.dirty || this.wait > 0) return;
    this.dirty = false;
    this.wait = 0.08;
    this.redraw();
  }

  private blocked(x: number, z: number) {
    return x >= 0 && z >= 0 && x < MAP_W && z < MAP_H && BLOCKS[this.struct[z * MAP_W + x]] === 1;
  }

  private redraw() {
    const all = [this.stone, this.wood, this.tower, this.towerTop, this.gate, this.door, this.blocks, this.stakes, this.rocks, this.planks, this.tar];
    for (const c of all) c.begin();
    const c = new Color();
    const [kx, kz] = [KEEP.x + 0.5, KEEP.y + 0.5];
    const high = this.keep.position.y + 7.4;
    this.torches = [kx - 1.7, high, kz - 1.7, kx + 1.7, high, kz + 1.7, kx - 1.7, high, kz + 1.7, kx + 1.7, high, kz - 1.7];
    for (let t = 0; t < TILES; t++) {
      const s = this.struct[t];
      if (s === S.NONE || s === S.MOAT) continue;
      const tx = t % MAP_W;
      const tz = (t / MAP_W) | 0;
      const x = tx + 0.5;
      const z = tz + 0.5;
      const hp = this.hp[t];
      const v = (0.42 + 0.58 * hp) * (0.92 + 0.16 * pick(t, 0));
      if (this.burning[t]) c.setRGB(1.3, 0.55, 0.22);
      else c.setRGB(v, v, v);
      const y = this.land.heightAt(x, z);
      const base = this.land.hill[t];
      if (s === S.STONE || s === S.WOOD || s === S.GATE || s === S.TOWER) {
        if (s === S.STONE) this.stone.add(x, base, z, 1, 1, 1, [0, 0, 0], c);
        else if (s === S.WOOD) this.wood.add(x, base, z, 1, 1, 1, [0, 0, 0], c);
        else if (s === S.TOWER) {
          this.tower.add(x, base, z, 1, 1, 1, [0, 0, 0], c);
          this.towerTop.add(x, base, z, 1, 1, 1, [0, 0, 0], c);
        } else {
          this.gate.add(x, base, z, 1, 1, 1, [0, 0, 0], c);
          // The door closes the way through, whichever way the wall runs.
          this.door.add(x, base, z, 1, 1, 1, [0, this.blocked(tx, tz - 1) || this.blocked(tx, tz + 1) ? Math.PI / 2 : 0, 0], c);
        }
        if (s === S.TOWER || (s === S.GATE && tz % 2 === 0)) this.torches.push(x + (s === S.TOWER ? 0.78 : 0.45), base + TOP[s] + 0.5, z - (s === S.TOWER ? 0.78 : 0.45));
        this.battlements(t, s, tx, tz, hp, c);
        if (hp < 0.75) this.rubble(t, x, y, z, Math.ceil((0.75 - hp) * 6), 0.62, s === S.WOOD);
      } else if (s === S.RUBBLE) {
        this.rubble(t, x, y, z, 11, 0.5, false);
      } else if (s === S.SPIKES) {
        const wood = new Color(0.36 * v, 0.24 * v, 0.13 * v);
        for (let k = 0; k < 5; k++) {
          this.stakes.add(tx + 0.14 + pick(t, k) * 0.72, y + 0.16, tz + 0.14 + pick(t, k + 9) * 0.72, 0.1, 0.52, 0.1, [pick(t, k + 20) * 0.4, 0, 0.55 + pick(t, k + 30) * 0.35], wood);
        }
      } else if (s === S.TAR) {
        this.tar.add(x, y + 0.03, z, 1, 1, 1, [0, pick(t, 3) * 6, 0]);
      } else if (s === S.BARRICADE) {
        this.barricade(t, tx, tz, y, v);
      } else if (s === S.DRAW || s === S.LIFTED) {
        this.drawbridge(t, s, tx, tz, c);
      } else {
        this.deck(t, s, tx, tz, c);
      }
    }
    for (const k of all) k.end();
  }

  private battlements(t: number, s: number, tx: number, tz: number, hp: number, c: Color) {
    const top = this.land.hill[t] + TOP[s];
    const reach = s === S.TOWER ? 0.82 : s === S.GATE ? 0.49 : 0.41;
    const tint = c.clone();
    if (s !== S.WOOD) tint.multiply(new Color(0.42, 0.39, 0.33));
    else tint.multiply(new Color(0.24, 0.14, 0.07));
    let k = 0;
    for (const [dx, dz] of SIDES) {
      k++;
      if (s !== S.TOWER && this.blocked(tx + dx, tz + dz)) continue;
      const steps = s === S.TOWER ? [-0.72, -0.24, 0.24, 0.72] : [-0.28, 0.28];
      for (const a of steps) {
        k++;
        // Battered walls lose their teeth.
        if (pick(t, k + 40) > hp * 1.6) continue;
        const x = tx + 0.5 + dx * reach + (dx ? 0 : a);
        const z = tz + 0.5 + dz * reach + (dz ? 0 : a);
        if (s === S.WOOD) this.stakes.add(x, top + 0.18, z, 0.3, 0.46, 0.3, [0, 0, 0], tint);
        else this.blocks.add(x, top + 0.17, z, dx ? 0.18 : 0.29, 0.36, dx ? 0.29 : 0.18, [0, 0, 0], tint);
      }
    }
  }

  /** A beam with sharpened stakes leaning out over it. */
  private barricade(t: number, tx: number, tz: number, y: number, v: number) {
    const wood = new Color(0.33 * v, 0.21 * v, 0.11 * v);
    const at = (x: number, z: number) => x >= 0 && z >= 0 && x < MAP_W && z < MAP_H && this.struct[z * MAP_W + x] === S.BARRICADE;
    const alongX = (at(tx - 1, tz) || at(tx + 1, tz)) && !at(tx, tz - 1) && !at(tx, tz + 1);
    const hp = this.hp[t];
    this.blocks.add(tx + 0.5, y + 0.38 * (0.5 + hp / 2), tz + 0.5, alongX ? 1.04 : 0.13, 0.13, alongX ? 0.13 : 1.04, [0, 0, (pick(t, 1) - 0.5) * 0.12], wood);
    for (let k = 0; k < 4; k++) {
      if (pick(t, k + 50) > hp * 2) continue;
      const a = (k - 1.5) * 0.26;
      const lean = (k % 2 ? 0.75 : -0.75) + (pick(t, k) - 0.5) * 0.2;
      this.stakes.add(tx + 0.5 + (alongX ? a : 0), y + 0.38, tz + 0.5 + (alongX ? 0 : a), 0.13, 0.98, 0.13, alongX ? [-lean, 0, 0] : [0, 0, lean], wood);
    }
  }

  /** The deck turns up around the edge nearest to the keep. */
  private drawbridge(t: number, s: number, tx: number, tz: number, c: Color) {
    const aim = s === S.LIFTED ? 1 : 0;
    const was = this.lift[t];
    const up = (this.lift[t] = was + Math.max(-0.14, Math.min(0.14, aim - was)));
    if (up !== aim) this.dirty = true;
    const [dx, dz] = [KEEP.x - tx, KEEP.y - tz];
    const alongX = Math.abs(dx) >= Math.abs(dz);
    const way = Math.sign(alongX ? dx : dz) || 1;
    const next = way * (alongX ? 1 : MAP_W);
    let k = 0;
    while (k < 12 && t + next * (k + 1) >= 0 && t + next * (k + 1) < TILES && (this.struct[t + next * (k + 1)] === S.DRAW || this.struct[t + next * (k + 1)] === S.LIFTED)) k++;
    const angle = up * Math.PI * 0.47;
    const hinge = k + 0.5;
    const y = this.land.hill[t] + 0.19;
    for (let b = 0; b < 4; b++) {
      const out = hinge - (b - 1.5) * 0.25;
      const flat = hinge - out * Math.cos(angle);
      const x = tx + 0.5 + (alongX ? way * flat : 0);
      const z = tz + 0.5 + (alongX ? 0 : way * flat);
      const tilt = -way * angle;
      this.planks.add(x, y + out * Math.sin(angle), z, alongX ? 0.23 : 1.04, 0.13, alongX ? 1.04 : 0.23, alongX ? [0, 0, tilt] : [-tilt, 0, 0], c);
    }
  }

  private rubble(t: number, x: number, y: number, z: number, n: number, spread: number, wood: boolean) {
    for (let k = 0; k < n; k++) {
      const v = 0.16 + pick(t, k + 60) * 0.17;
      const s = 0.2 + pick(t, k + 80) * 0.36;
      this.rocks.add(
        x + (pick(t, k + 100) - 0.5) * 2 * spread, y + 0.05 + pick(t, k + 120) * 0.16, z + (pick(t, k + 140) - 0.5) * 2 * spread,
        s, s * 0.7, s, [pick(t, k) * 6, pick(t, k + 1) * 6, 0], wood ? new Color(v * 1.2, v * 0.75, v * 0.4) : new Color(v, v * 0.95, v * 0.85),
      );
    }
  }

  private deck(t: number, s: number, tx: number, tz: number, c: Color) {
    const float = s === S.PONTOON;
    const base = this.land.hill[t];
    const top = base + (float ? 0.02 : 0.24);
    // Boards lie across the way people walk: over a river that is mostly east to west.
    const along = this.deckAt(tx + 1, tz) || this.deckAt(tx - 1, tz);
    for (let k = 0; k < 4; k++) {
      const a = (k - 1.5) * 0.25;
      if (pick(t, k + 200) > this.hp[t] * 2.2) continue;
      this.planks.add(tx + 0.5 + (along ? a : 0), top - 0.05, tz + 0.5 + (along ? 0 : a), along ? 0.22 : 1.04, 0.1, along ? 1.04 : 0.22, [0, 0, (pick(t, k) - 0.5) * 0.05], c);
    }
    if (float) {
      const barrel = new Color(0.17, 0.09, 0.04);
      this.blocks.add(tx + 0.5, base - 0.17, tz + 0.5, along ? 0.36 : 0.9, 0.3, along ? 0.9 : 0.36, [0, 0, 0], barrel);
    } else {
      this.blocks.add(tx + 0.5, base - 0.5, tz + 0.5, 0.18, 1.3, 0.18, [0, 0, 0], new Color(0.1, 0.06, 0.03));
    }
  }

  private deckAt(x: number, z: number) {
    if (x < 0 || x >= MAP_W) return false;
    const s = this.struct[z * MAP_W + x];
    return s === S.BRIDGE || s === S.PONTOON || s === S.DRAW;
  }
}
