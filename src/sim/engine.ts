// The battle. Same setup + same seed = same result, so a replay is just the setup played again.
// Only + - * / and Math.sqrt/floor in here: sin, pow and hypot may differ between browsers.
import {
  ARROW_MISS, ATT, BATTLE_SECONDS, BLOCKS, BY_COLLAPSE, BY_SPIKES, CAPTURE_SECONDS, DECK, DEF, DT, G, HZ, KEEP, KEEP_TILE,
  MAP_H, MAP_W, O, S, SHUT, SOURCES, SQUAD_SIZE, STRUCT_HP, TILES, U, UNITS, WATER, WOODEN, kindOf, orderOf, type MapId, type Role,
} from './config';
import { structOf, type Blueprint, type Draft } from './blueprint';
import { FlowField } from './flow';
import { mulberry32 } from './rng';
import { groundWith, heightsOf } from './terrain';

export interface BattleSetup {
  map: MapId;
  defender: Blueprint;
  attacker: Blueprint;
  seed: number;
  /** On: every wall stops every shot. Off: trebuchets may arc over wood walls. */
  strict: boolean;
  /** How long the castle has to hold. Ten minutes unless a mission says otherwise. */
  seconds?: number;
}

export interface BattleResult {
  winner: Role;
  reason: string;
  seconds: number;
  /** Soldiers killed, by what killed them. [defender, attacker] */
  kills: [number[], number[]];
  /** Soldiers lost, by type. */
  losses: [number[], number[]];
  start: [number, number];
  left: [number, number];
  weaponsLost: [number, number];
  wallsDestroyed: number;
  bridgesDestroyed: number;
}

export const enum Ev {
  Volley, Bolt, Catapult, Trebuchet, Stone, Boulder, Destroyed, Breach, Fire, Blast, Clash, Pour, Built, Latched, Drowned,
}
/** Shot looks. */
export const enum Shot { Arrow, FireArrow, Bolt, Stone, Boulder }

export const ENT_STRIDE = 7;
export const SHOT_STRIDE = 8;
export const TILE_STRIDE = 4;
export const EVENT_STRIDE = 4;

const enum St { Idle, Move, Fight, Set, Flee }
const enum See { Any, Shot, Contact, Walk }
const enum Hit { Melee, Arrow, Heavy, Fire, Trap }
/** What a ray stops at. */
const enum Ray { Shot, OverWood, Walk, Rock }

const CELL = 4;
const CW = MAP_W / CELL;
const CH = MAP_H / CELL;
const CONTACT = 1.7;
const MAX_SHOTS = 4096;
const PIERCE = 5;
const BARB_WINDUP = 1.5;

const wallCost = new Uint8Array(16);
const gateCost = new Uint8Array(16);
wallCost[S.WOOD] = 45; wallCost[S.GATE] = 115; wallCost[S.STONE] = 135; wallCost[S.TOWER] = 205; wallCost[S.LIFTED] = 100;
// Rams and carts look for the gate.
gateCost[S.WOOD] = 45; gateCost[S.GATE] = 50; gateCost[S.STONE] = 150; gateCost[S.TOWER] = 205; gateCost[S.LIFTED] = 50;
/** How well plain soldiers chop at each structure. */
const chop = new Float64Array(16);
chop[S.WOOD] = 0.3; chop[S.GATE] = 0.09; chop[S.STONE] = 0.05; chop[S.TOWER] = 0.05; chop[S.LIFTED] = 0.12;
/** Seconds a battle order can hold troops back at most. */
const WAIT_SECONDS = 60;
const BREACH_SECONDS = 240;

export class Sim {
  readonly n: number;
  readonly type: Uint8Array;
  readonly side: Uint8Array;
  readonly ground: Uint8Array;
  readonly struct: Uint8Array;
  readonly shp = new Float64Array(TILES);
  tick = 0;
  over = false;
  winner: Role = 'defender';
  reason = '';
  capture = 0;
  /** Soldiers alive: [defender, attacker]. */
  readonly count: [number, number] = [0, 0];

  private readonly rnd: () => number;
  private readonly strict: boolean;
  private readonly x: Float64Array;
  private readonly y: Float64Array;
  private readonly dx: Float64Array;
  private readonly dy: Float64Array;
  private readonly hp: Float64Array;
  private readonly alive: Int32Array;
  private readonly cd: Int32Array;
  private readonly foe: Int32Array;
  private readonly tgt: Int32Array;
  private readonly chase: Int32Array;
  private readonly data: Int32Array;
  private readonly burn: Int32Array;
  private readonly burnBy: Uint8Array;
  private readonly run: Int32Array;
  private readonly state: Uint8Array;
  /** 1 = posted on a wall and stays there. */
  private readonly post: Uint8Array;
  private readonly elev: Uint8Array;
  private readonly homeX: Float64Array;
  private readonly homeY: Float64Array;
  private readonly crowd: Int32Array;
  private readonly crowdWas: Int32Array;
  private readonly order: Uint8Array;
  /** 100 is calm. At 0 the squad runs. */
  private readonly morale: Float64Array;
  /** Ticks left of running away. */
  private readonly flee: Int32Array;
  private readonly length: number;

  private readonly high: Float32Array;
  private readonly hilly: boolean;
  private readonly rocky: boolean;
  /** Extra path cost where the ground is steep. */
  private readonly steep = new Uint8Array(TILES);

  private readonly heads = [new Int32Array(CW * CH), new Int32Array(CW * CH)];
  private readonly link: Int32Array;

  private readonly foot = new FlowField();
  private readonly heavy = new FlowField();
  private readonly raft = new FlowField();
  private readonly home = new FlowField();
  /** Round the north and round the south, only worked out when somebody is ordered there. */
  private readonly wings: { field: FlowField; goal: number; used: boolean }[] = [];
  /** Back to the attackers' camp, for squads that lost their nerve. */
  private readonly camp = new FlowField();
  private campTile = 0;
  private campDirty = true;
  /** Out to the foremost attackers, for defenders told to charge. */
  private readonly sally = new FlowField();
  private charging = false;
  private readonly draws: { tiles: number[]; x: number; y: number; up: boolean; quiet: number }[] = [];
  private flowDirty = true;
  private flowAt = 0;

  private readonly climb = new Uint8Array(TILES);
  private readonly fireLeft = new Int32Array(TILES);
  private readonly fireBy = new Uint8Array(TILES);
  private readonly fires: number[] = [];
  private readonly braziers: number[] = [];
  private keepThreat = false;
  private rally = -1;
  private rallyUntil = 0;
  private breachAt = -1000;
  private breached = false;
  private hitX = 0;
  private hitY = 0;

  // Shots in the air.
  private shots = 0;
  private readonly sx = new Float64Array(MAX_SHOTS);
  private readonly sy = new Float64Array(MAX_SHOTS);
  private readonly sux = new Float64Array(MAX_SHOTS);
  private readonly suy = new Float64Array(MAX_SHOTS);
  private readonly sv = new Float64Array(MAX_SHOTS);
  private readonly sgone = new Float64Array(MAX_SHOTS);
  private readonly slen = new Float64Array(MAX_SHOTS);
  private readonly sdmg = new Float64Array(MAX_SHOTS);
  private readonly swall = new Float64Array(MAX_SHOTS);
  private readonly slook = new Uint8Array(MAX_SHOTS);
  private readonly sside = new Uint8Array(MAX_SHOTS);
  private readonly sby = new Uint8Array(MAX_SHOTS);
  private readonly sover = new Uint8Array(MAX_SHOTS);
  private readonly sfrom = new Int32Array(MAX_SHOTS);
  private readonly sto = new Int32Array(MAX_SHOTS);
  private readonly spast = new Int32Array(MAX_SHOTS * PIERCE);
  private readonly spastN = new Uint8Array(MAX_SHOTS);
  /** Tells shots apart on screen. */
  private readonly sid = new Int32Array(MAX_SHOTS);
  private nextShot = 0;

  private events: number[] = [];
  private readonly changed: number[] = [];
  private readonly isChanged = new Uint8Array(TILES);

  private readonly kills: [number[], number[]] = [new Array<number>(SOURCES).fill(0), new Array<number>(SOURCES).fill(0)];
  private readonly losses: [number[], number[]] = [new Array<number>(UNITS.length).fill(0), new Array<number>(UNITS.length).fill(0)];
  private readonly start: [number, number] = [0, 0];
  private readonly weaponsLost: [number, number] = [0, 0];
  private wallsDestroyed = 0;
  private bridgesDestroyed = 0;

  constructor(setup: BattleSetup) {
    this.rnd = mulberry32(setup.seed);
    this.strict = setup.strict;
    this.struct = structOf(setup.defender);
    this.ground = groundWith(setup.map, this.struct);
    this.length = setup.seconds ?? BATTLE_SECONDS;
    this.high = heightsOf(setup.map);
    this.hilly = this.high.some((h) => h > 0);
    this.rocky = this.ground.includes(G.ROCK);
    if (this.hilly) {
      for (let t = MAP_W; t < TILES - MAP_W; t++) {
        const dx = this.high[t + 1] - this.high[t - 1];
        const dy = this.high[t + MAP_W] - this.high[t - MAP_W];
        this.steep[t] = Math.min(6, Math.floor(Math.sqrt(dx * dx + dy * dy) * 5));
      }
    }
    for (let t = 0; t < TILES; t++) this.shp[t] = STRUCT_HP[this.struct[t]];

    const n = [setup.defender, setup.attacker].reduce((k, b) => k + (b.squads.length + b.weapons.length) / 2, 0);
    this.n = n;
    this.type = new Uint8Array(n);
    this.side = new Uint8Array(n);
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.dx = new Float64Array(n);
    this.dy = new Float64Array(n);
    this.hp = new Float64Array(n);
    this.alive = new Int32Array(n);
    this.cd = new Int32Array(n);
    this.foe = new Int32Array(n).fill(-1);
    this.tgt = new Int32Array(n).fill(-1);
    this.chase = new Int32Array(n).fill(-1);
    this.data = new Int32Array(n).fill(-1);
    this.burn = new Int32Array(n);
    this.burnBy = new Uint8Array(n);
    this.run = new Int32Array(n);
    this.state = new Uint8Array(n);
    this.post = new Uint8Array(n);
    this.elev = new Uint8Array(n);
    this.homeX = new Float64Array(n);
    this.homeY = new Float64Array(n);
    this.crowd = new Int32Array(n);
    this.crowdWas = new Int32Array(n);
    this.link = new Int32Array(n);
    this.order = new Uint8Array(n);
    this.morale = new Float64Array(n).fill(100);
    this.flee = new Int32Array(n);

    let i = 0;
    for (const [side, bp] of [[DEF, setup.defender], [ATT, setup.attacker]] as const) {
      for (const list of [bp.squads, bp.weapons]) {
        for (let k = 0; k < list.length; k += 2, i++) {
          const unit = UNITS[kindOf(list[k])];
          const tile = list[k + 1];
          const loose = unit.soldier ? 0.6 : 0;
          this.type[i] = unit.id;
          this.order[i] = orderOf(list[k]);
          this.side[i] = side;
          this.x[i] = this.homeX[i] = (tile % MAP_W) + 0.5 + (this.rnd() - 0.5) * loose;
          this.y[i] = this.homeY[i] = ((tile / MAP_W) | 0) + 0.5 + (this.rnd() - 0.5) * loose;
          this.dx[i] = side === ATT ? 1 : -1;
          this.alive[i] = unit.soldier ? SQUAD_SIZE : 1;
          this.hp[i] = unit.hp * this.alive[i];
          this.cd[i] = Math.floor(this.rnd() * unit.reload * HZ);
          this.post[i] = this.elev[i] = side === DEF && BLOCKS[this.struct[tile]] ? 1 : 0;
          if (unit.soldier) this.start[side] += SQUAD_SIZE;
          if (unit.id === U.BRAZIER) this.braziers.push(i);
        }
      }
    }
    this.count[DEF] = this.start[DEF];
    this.count[ATT] = this.start[ATT];
    this.charging = this.order.includes(O.CHARGE);
    this.findDraws();
    this.findCamp();
    this.findPaths();
    this.findWings();
  }

  // ---------- Before the first tick ----------
  /** Drawbridge tiles that touch are one bridge. */
  private findDraws() {
    const seen = new Uint8Array(TILES);
    for (let t = 0; t < TILES; t++) {
      if (this.struct[t] !== S.DRAW || seen[t]) continue;
      const tiles = [t];
      seen[t] = 1;
      for (let k = 0; k < tiles.length; k++) {
        for (const n of [tiles[k] - 1, tiles[k] + 1, tiles[k] - MAP_W, tiles[k] + MAP_W]) {
          if (n < 0 || n >= TILES || seen[n] || this.struct[n] !== S.DRAW) continue;
          seen[n] = 1;
          tiles.push(n);
        }
      }
      let x = 0;
      let y = 0;
      for (const c of tiles) {
        x += (c % MAP_W) + 0.5;
        y += ((c / MAP_W) | 0) + 0.5;
      }
      this.draws.push({ tiles, x: x / tiles.length, y: y / tiles.length, up: false, quiet: 0 });
    }
  }

  /** The nearest tile to a point that troops can stand on. */
  private openTile(x: number, y: number, ok: (t: number) => boolean): number {
    let best = Infinity;
    let found = -1;
    for (let t = 0; t < TILES; t++) {
      const dx = (t % MAP_W) - x;
      const dy = ((t / MAP_W) | 0) - y;
      const d = dx * dx + dy * dy;
      if (d < best && !this.waterAt(t) && this.ground[t] !== G.ROCK && !BLOCKS[this.struct[t]] && ok(t)) {
        best = d;
        found = t;
      }
    }
    return found;
  }

  private findCamp() {
    let x = 0;
    let y = 0;
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.side[i] !== ATT) continue;
      x += this.homeX[i];
      y += this.homeY[i];
      n++;
    }
    this.campTile = Math.max(0, this.openTile(n ? x / n : 30, n ? y / n : 60, () => true));
  }

  private findWings() {
    for (const [order, dy] of [[O.NORTH, -38], [O.SOUTH, 38]] as const) {
      const used = this.order.includes(order);
      // Only a spot that can be reached: on some maps that side is all sea or rock.
      const goal = used ? this.openTile(KEEP.x - 6, KEEP.y + dy, (t) => this.foot.dist[t] < 60000 && (((t / MAP_W) | 0) - KEEP.y) * dy > 0) : -1;
      this.wings.push({ field: new FlowField(), goal, used: goal >= 0 });
    }
    this.fillWings();
  }

  private fillWings() {
    for (const w of this.wings) {
      if (!w.used) continue;
      w.field.cost.set(this.foot.cost);
      w.field.compute(w.goal);
    }
  }

  // ---------- One tick ----------
  step() {
    if (this.over) return;
    this.tick++;
    this.sortIntoCells();
    if (this.flowDirty && this.tick >= this.flowAt) this.findPaths();
    this.crowdWas.set(this.crowd);
    this.crowd.fill(0);
    for (let i = 0; i < this.n; i++) if (this.alive[i] > 0) this.act(i);
    this.stepShots();
    if (this.tick % 4 === 0) this.stepFires();
    if (this.tick % 10 === 0 && this.draws.length) this.stepDraws();
    if (this.charging && this.tick % 40 === 1) this.aimSally();
    this.score();
  }

  private sortIntoCells() {
    this.heads[0].fill(-1);
    this.heads[1].fill(-1);
    for (let i = 0; i < this.n; i++) {
      if (this.alive[i] <= 0) continue;
      const c = ((this.y[i] / CELL) | 0) * CW + ((this.x[i] / CELL) | 0);
      const h = this.heads[this.side[i]];
      this.link[i] = h[c];
      h[c] = i;
    }
  }

  private findPaths() {
    this.flowDirty = false;
    this.flowAt = this.tick + 10;
    const { foot, heavy, raft, home, struct, ground, climb } = this;
    for (let t = 0; t < TILES; t++) {
      const s = struct[t];
      const g = ground[t];
      const deck = DECK[s] === 1;
      if (g === G.ROCK) {
        foot.cost[t] = heavy.cost[t] = home.cost[t] = raft.cost[t] = 0;
        continue;
      }
      if (WATER[g] && !deck) {
        // A raised drawbridge is a gate that has to be hacked loose.
        foot.cost[t] = wallCost[s];
        heavy.cost[t] = gateCost[s];
        home.cost[t] = 0;
        raft.cost[t] = 40;
        continue;
      }
      if (BLOCKS[s]) {
        foot.cost[t] = climb[t] ? 14 : wallCost[s];
        heavy.cost[t] = gateCost[s];
        raft.cost[t] = wallCost[s];
        home.cost[t] = s === S.GATE ? 5 : 0;
        continue;
      }
      const wet = g === G.FORD && !deck;
      const up = this.steep[t];
      home.cost[t] = (wet ? 11 : s === S.RUBBLE ? 7 : 5) + up;
      foot.cost[t] = raft.cost[t] = home.cost[t] + (s === S.TAR ? 3 : s === S.BARRICADE ? 6 : 0);
      heavy.cost[t] = (wet ? 16 : s === S.RUBBLE ? 8 : 5) + up * 2;
    }
    foot.compute(KEEP_TILE);
    heavy.compute(KEEP_TILE);
    raft.compute(KEEP_TILE);
    home.compute(KEEP_TILE);
    this.campDirty = true;
    this.fillWings();
  }

  private score() {
    let def = 0;
    let att = 0;
    let defIn = 0;
    let attIn = 0;
    let threat = false;
    for (let i = 0; i < this.n; i++) {
      const a = this.alive[i];
      if (a <= 0 || !UNITS[this.type[i]].soldier) continue;
      const dx = this.x[i] - (KEEP.x + 0.5);
      const dy = this.y[i] - (KEEP.y + 0.5);
      const d = dx * dx + dy * dy;
      if (this.side[i] === DEF) {
        def += a;
        if (d < 16) defIn += a;
      } else {
        att += a;
        if (d < 16) attIn += a;
        if (d < 100) threat = true;
      }
    }
    this.count[DEF] = def;
    this.count[ATT] = att;
    this.keepThreat = threat;
    if (attIn > defIn) this.capture = Math.min(CAPTURE_SECONDS, this.capture + DT);
    else this.capture = Math.max(0, this.capture - DT / 2);
    if (att === 0) this.finish('defender', 'The attackers were wiped out.');
    else if (def === 0) this.finish('attacker', 'The garrison was wiped out.');
    else if (this.capture >= CAPTURE_SECONDS) this.finish('attacker', 'The keep was captured.');
    else if (this.tick >= this.length * HZ) this.finish('defender', 'The castle held until time ran out.');
  }

  private finish(winner: Role, reason: string) {
    this.over = true;
    this.winner = winner;
    this.reason = reason;
  }

  result(): BattleResult {
    return {
      winner: this.winner, reason: this.reason, seconds: Math.round(this.tick * DT),
      kills: this.kills, losses: this.losses, start: this.start, left: this.count,
      weaponsLost: this.weaponsLost, wallsDestroyed: this.wallsDestroyed, bridgesDestroyed: this.bridgesDestroyed,
    };
  }

  // ---------- Tiles ----------
  private tileAt(x: number, y: number) {
    return (y | 0) * MAP_W + (x | 0);
  }

  private waterAt(t: number) {
    return WATER[this.ground[t]] === 1 && DECK[this.struct[t]] === 0;
  }

  private wetAt(t: number) {
    return this.ground[t] === G.FORD && DECK[this.struct[t]] === 0;
  }

  private canEnter(i: number, t: number): boolean {
    if (this.waterAt(t) || this.ground[t] === G.ROCK) return false;
    const s = this.struct[t];
    if (!BLOCKS[s]) return true;
    if (this.side[i] === DEF) return s === S.GATE;
    return this.climb[t] > 0 && UNITS[this.type[i]].soldier;
  }

  /** First tile on the line that stops it, or -1. Walks every tile the line touches (DDA). */
  private ray(x0: number, y0: number, x1: number, y1: number, skipA: number, skipB: number, mode: Ray): number {
    let tx = Math.floor(x0);
    let ty = Math.floor(y0);
    const ex = Math.floor(x1);
    const ey = Math.floor(y1);
    const dx = x1 - x0;
    const dy = y1 - y0;
    const stepX = dx > 0 ? 1 : -1;
    const stepY = dy > 0 ? 1 : -1;
    const ix = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    const iy = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    let mx = dx !== 0 ? (dx > 0 ? tx + 1 - x0 : x0 - tx) * ix : Infinity;
    let my = dy !== 0 ? (dy > 0 ? ty + 1 - y0 : y0 - ty) * iy : Infinity;
    let t = 0;
    for (let guard = 0; guard < 400; guard++) {
      if (tx < 0 || ty < 0 || tx >= MAP_W || ty >= MAP_H) return -1;
      const c = ty * MAP_W + tx;
      if (c !== skipA && c !== skipB) {
        const s = this.struct[c];
        const stops = this.ground[c] === G.ROCK || mode === Ray.Rock ? this.ground[c] === G.ROCK
          : mode === Ray.Walk ? BLOCKS[s] === 1 || this.waterAt(c)
          : mode === Ray.OverWood ? BLOCKS[s] === 1 && s !== S.WOOD
          : BLOCKS[s] === 1;
        if (stops) {
          this.hitX = x0 + dx * t;
          this.hitY = y0 + dy * t;
          return c;
        }
      }
      if (tx === ex && ty === ey) return -1;
      if (mx < my) {
        t = mx;
        mx += ix;
        tx += stepX;
      } else {
        t = my;
        my += iy;
        ty += stepY;
      }
      if (t > 1) return -1;
    }
    return -1;
  }

  // ---------- Finding enemies ----------
  private dist2(i: number, j: number) {
    const dx = this.x[j] - this.x[i];
    const dy = this.y[j] - this.y[i];
    return dx * dx + dy * dy;
  }

  private canSee(i: number, j: number): boolean {
    if (this.elev[i] && !this.rocky) return true;
    return this.ray(this.x[i], this.y[i], this.x[j], this.y[j],
      this.tileAt(this.x[i], this.y[i]), this.tileAt(this.x[j], this.y[j]), this.elev[i] ? Ray.Rock : Ray.Shot) < 0;
  }

  /** Close enough to trade blows, with no wall in between. Troops on a wall can only be hit by troops on a wall. */
  private canTouch(i: number, j: number): boolean {
    if (this.dist2(i, j) > CONTACT * CONTACT) return false;
    if (this.elev[j] && !this.elev[i]) return false;
    return this.canSee(i, j);
  }

  /** Shooting downhill carries further, uphill less far. */
  private carry(i: number, j: number): number {
    if (!this.hilly) return 0;
    const drop = this.high[this.tileAt(this.x[i], this.y[i])] - this.high[this.tileAt(this.x[j], this.y[j])];
    return Math.min(5, Math.max(-3, drop * 0.9));
  }

  private nearest(i: number, range: number, min: number, see: See): number {
    const lifted = this.hilly && see === See.Shot;
    const reach = range;
    if (lifted) range += 5;
    const x = this.x[i];
    const y = this.y[i];
    const h = this.heads[1 - this.side[i]];
    const x0 = Math.max(0, ((x - range) / CELL) | 0);
    const x1 = Math.min(CW - 1, ((x + range) / CELL) | 0);
    const y0 = Math.max(0, ((y - range) / CELL) | 0);
    const y1 = Math.min(CH - 1, ((y + range) / CELL) | 0);
    let best = range * range;
    let found = -1;
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = h[cy * CW + cx]; j >= 0; j = this.link[j]) {
          if (this.alive[j] <= 0) continue;
          const d = this.dist2(i, j);
          if (d >= best || d < min * min) continue;
          if (lifted) {
            const far = reach + this.carry(i, j);
            if (d > far * far) continue;
          }
          if (see === See.Shot && !this.canSee(i, j)) continue;
          if (see === See.Contact && !this.canTouch(i, j)) continue;
          if (see === See.Walk && (this.elev[j] || this.ray(x, y, this.x[j], this.y[j], this.tileAt(x, y), -1, Ray.Walk) >= 0)) continue;
          best = d;
          found = j;
        }
      }
    }
    return found;
  }

  // ---------- Damage ----------
  private hurt(j: number, dmg: number, by: number, kind: Hit) {
    if (this.alive[j] <= 0) return;
    const unit = UNITS[this.type[j]];
    if (kind === Hit.Arrow) {
      dmg *= 1 - unit.arrowBlock;
      if (this.elev[j]) dmg *= 0.5;
    } else if (kind === Hit.Melee && unit.id === U.SPARTAN) {
      // Spartans hold bridges and breaches.
      const t = this.tileAt(this.x[j], this.y[j]);
      if (this.struct[t] === S.RUBBLE || DECK[this.struct[t]] || this.ground[t] === G.SPAN) dmg *= 0.65;
    } else if (kind === Hit.Trap && unit.id === U.BARBARIAN) {
      dmg *= 1.6;
    }
    if (this.flee[j] > 0 && kind === Hit.Melee) dmg *= 1.3;
    this.hp[j] -= dmg;
    const was = this.alive[j];
    const now = this.hp[j] <= 0 ? 0 : unit.soldier ? Math.min(was, Math.ceil(this.hp[j] / unit.hp)) : 1;
    if (now === was) return;
    this.alive[j] = now;
    const side = this.side[j];
    if (unit.soldier) {
      this.losses[side][unit.id] += was - now;
      this.kills[1 - side][by] += was - now;
      this.shake(j, (was - now) * 8);
      if (now === 0) this.dread(j);
    }
    if (now === 0) {
      if (!unit.soldier) {
        this.weaponsLost[side]++;
        this.emit(Ev.Destroyed, this.x[j], this.y[j], 1);
      }
      this.unlatch(j);
    }
  }

  /** Losses eat at a squad's nerve. */
  private shake(j: number, by: number) {
    this.morale[j] -= by * UNITS[this.type[j]].nerve;
    if (this.morale[j] > 0 || this.flee[j] > 0 || this.alive[j] <= 0 || this.post[j]) return;
    const dx = this.x[j] - KEEP.x;
    const dy = this.y[j] - KEEP.y;
    // Defenders around the keep have nowhere left to run.
    if (this.side[j] === DEF && dx * dx + dy * dy < 144) return;
    this.flee[j] = Math.floor((6 + this.rnd() * 4) * HZ);
    this.foe[j] = this.chase[j] = this.tgt[j] = -1;
  }

  /** Seeing a whole squad die shakes the ones next to it. */
  private dread(j: number) {
    const h = this.heads[this.side[j]];
    const cx = (this.x[j] / CELL) | 0;
    const cy = (this.y[j] / CELL) | 0;
    for (let y = Math.max(0, cy - 1); y <= Math.min(CH - 1, cy + 1); y++) {
      for (let x = Math.max(0, cx - 1); x <= Math.min(CW - 1, cx + 1); x++) {
        for (let k = h[y * CW + x]; k >= 0; k = this.link[k]) {
          if (k !== j && this.alive[k] > 0 && UNITS[this.type[k]].soldier && this.dist2(j, k) < 20) this.shake(k, 6);
        }
      }
    }
  }

  private unlatch(i: number) {
    const t = this.data[i];
    if (this.type[i] !== U.SIEGE_TOWER || t < 0) return;
    this.data[i] = -1;
    if (this.climb[t] > 0) {
      this.climb[t]--;
      this.flowDirty = true;
    }
  }

  /** Used up (sappers, carts, pontoon rigs): gone, but not counted as lost to the enemy. */
  private spend(i: number) {
    this.alive[i] = 0;
    this.hp[i] = 0;
  }

  private setAlight(j: number, seconds: number, by: number) {
    this.burn[j] = Math.max(this.burn[j], seconds * HZ);
    this.burnBy[j] = by;
  }

  private touch(t: number) {
    if (this.isChanged[t]) return;
    this.isChanged[t] = 1;
    this.changed.push(t);
  }

  private hurtStruct(t: number, dmg: number) {
    const s = this.struct[t];
    if (STRUCT_HP[s] === 0) return;
    this.shp[t] -= dmg;
    this.touch(t);
    if (this.shp[t] > 0) return;
    this.shp[t] = 0;
    this.fireLeft[t] = 0;
    this.climb[t] = 0;
    this.flowDirty = true;
    const x = (t % MAP_W) + 0.5;
    const y = ((t / MAP_W) | 0) + 0.5;
    if (BLOCKS[s]) {
      this.struct[t] = S.RUBBLE;
      this.wallsDestroyed++;
      this.emit(Ev.Destroyed, x, y, s === S.TOWER || s === S.GATE ? 3 : 2);
      if (this.tick - this.breachAt > 8 * HZ) this.emit(Ev.Breach, x, y, 1);
      this.breached = true;
      this.breachAt = this.tick;
      this.rally = t;
      this.rallyUntil = this.tick + 30 * HZ;
    } else if (s === S.LIFTED) {
      // The chains give way and the bridge crashes down for good.
      this.struct[t] = S.BRIDGE;
      this.shp[t] = STRUCT_HP[S.BRIDGE] * 0.6;
      this.breached = true;
      this.emit(Ev.Destroyed, x, y, 2);
    } else {
      this.struct[t] = S.NONE;
      if (s !== S.SPIKES && s !== S.BARRICADE) {
        this.bridgesDestroyed++;
        this.emit(Ev.Drowned, x, y, 1);
      }
    }
  }

  private ignite(t: number, seconds: number, by: number) {
    if (!this.burns(t)) return;
    if (this.fireLeft[t] <= 0) this.fires.push(t);
    this.fireLeft[t] = Math.max(this.fireLeft[t], seconds * HZ);
    this.fireBy[t] = by;
    this.touch(t);
  }

  private burns(t: number) {
    return WOODEN[this.struct[t]] === 1 || this.struct[t] === S.TAR;
  }

  /** Drawbridges go up when attackers come near, unless somebody is standing on them, and down again when it is quiet. */
  private stepDraws() {
    for (const b of this.draws) {
      let near = Infinity;
      let load = false;
      for (let i = 0; i < this.n; i++) {
        if (this.alive[i] <= 0) continue;
        const dx = this.x[i] - b.x;
        const dy = this.y[i] - b.y;
        const d = dx * dx + dy * dy;
        if (this.side[i] === ATT) near = Math.min(near, d);
        if (d < 60 && b.tiles.includes(this.tileAt(this.x[i], this.y[i]))) load = true;
      }
      b.quiet = near > 13 * 13 ? b.quiet + 1 : 0;
      const up = b.up ? b.quiet < 12 : near < 9 * 9 && !load;
      if (up === b.up) continue;
      b.up = up;
      let moved = false;
      for (const t of b.tiles) {
        if (this.struct[t] !== (up ? S.DRAW : S.LIFTED)) continue;
        this.struct[t] = up ? S.LIFTED : S.DRAW;
        this.touch(t);
        moved = true;
      }
      if (!moved) continue;
      this.flowDirty = true;
      this.emit(Ev.Built, b.x, b.y, 1);
    }
  }

  /** Where charging defenders run to: the attackers closest to the keep. */
  private aimSally() {
    let best = Infinity;
    let goal = -1;
    for (let i = 0; i < this.n; i++) {
      if (this.side[i] !== ATT || this.alive[i] <= 0 || !UNITS[this.type[i]].soldier || this.elev[i]) continue;
      const dx = this.x[i] - KEEP.x;
      const dy = this.y[i] - KEEP.y;
      if (dx * dx + dy * dy >= best) continue;
      best = dx * dx + dy * dy;
      goal = this.tileAt(this.x[i], this.y[i]);
    }
    if (goal < 0) return;
    this.sally.cost.set(this.home.cost);
    this.sally.compute(goal);
  }

  private stepFires() {
    const step = 4 * DT;
    for (let k = 0; k < this.fires.length; ) {
      const t = this.fires[k];
      if (this.fireLeft[t] <= 0 || !this.burns(t)) {
        this.fireLeft[t] = 0;
        // Tar burns once and is gone.
        if (this.struct[t] === S.TAR) this.struct[t] = S.NONE;
        this.touch(t);
        this.fires[k] = this.fires[this.fires.length - 1];
        this.fires.pop();
        continue;
      }
      const wet = WATER[this.ground[t]] || this.ground[t] === G.FORD;
      this.fireLeft[t] -= 4;
      this.hurtStruct(t, 32 * step * (wet ? 0.3 : 1));
      if (this.struct[t] === S.TAR) {
        for (const to of [t - 1, t + 1, t - MAP_W, t + MAP_W]) {
          if (to >= 0 && to < TILES && this.struct[to] === S.TAR && this.fireLeft[to] <= 0 && this.rnd() < 0.3) this.ignite(to, 12, this.fireBy[t]);
        }
      } else if (!wet && this.rnd() < 0.02) {
        const x = t % MAP_W;
        const pick = Math.floor(this.rnd() * 4);
        const to = pick === 0 && x > 0 ? t - 1 : pick === 1 && x < MAP_W - 1 ? t + 1 : pick === 2 ? t - MAP_W : t + MAP_W;
        if (to >= 0 && to < TILES && this.fireLeft[to] <= 0) this.ignite(to, 8, this.fireBy[t]);
      }
      k++;
    }
  }

  /** Damage to everyone hostile around a point, less towards the edge. */
  private splash(x: number, y: number, r: number, dmg: number, side: number, by: number, kind: Hit, burnFor = 0) {
    const h = this.heads[1 - side];
    const x0 = Math.max(0, ((x - r) / CELL) | 0);
    const x1 = Math.min(CW - 1, ((x + r) / CELL) | 0);
    const y0 = Math.max(0, ((y - r) / CELL) | 0);
    const y1 = Math.min(CH - 1, ((y + r) / CELL) | 0);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = h[cy * CW + cx]; j >= 0; j = this.link[j]) {
          const dx = this.x[j] - x;
          const dy = this.y[j] - y;
          const d = Math.sqrt(dx * dx + dy * dy);
          if (d > r || this.alive[j] <= 0) continue;
          this.hurt(j, dmg * (1 - (0.6 * d) / r), by, kind);
          if (burnFor) this.setAlight(j, burnFor, by);
        }
      }
    }
  }

  private emit(kind: Ev, x: number, y: number, size: number) {
    if (this.events.length < 1200) this.events.push(kind, x, y, size);
  }

  // ---------- Moving ----------
  private face(i: number, dx: number, dy: number) {
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 1e-6) return;
    this.dx[i] = dx / d;
    this.dy[i] = dy / d;
  }

  private walk(i: number, tx: number, ty: number, pace: number) {
    const x = this.x[i];
    const y = this.y[i];
    const type = this.type[i];
    const here = this.tileAt(x, y);
    let vx = tx - x;
    let vy = ty - y;
    const d = Math.sqrt(vx * vx + vy * vy);
    if (d > 1e-6) {
      vx /= d;
      vy /= d;
    }
    this.face(i, vx, vy);
    // Shoulder room: drift away from friends standing in the same spot.
    let sepX = 0;
    let sepY = 0;
    let seen = 0;
    const h = this.heads[this.side[i]];
    const x0 = Math.max(0, ((x - 0.9) / CELL) | 0);
    const x1 = Math.min(CW - 1, ((x + 0.9) / CELL) | 0);
    const y0 = Math.max(0, ((y - 0.9) / CELL) | 0);
    const y1 = Math.min(CH - 1, ((y + 0.9) / CELL) | 0);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = h[cy * CW + cx]; j >= 0 && seen < 10; j = this.link[j]) {
          if (j === i || this.post[j]) continue;
          const ax = x - this.x[j];
          const ay = y - this.y[j];
          const q = ax * ax + ay * ay;
          if (q > 0.81 || q < 1e-9) continue;
          const push = 0.9 - Math.sqrt(q);
          sepX += ax * push * 2;
          sepY += ay * push * 2;
          seen++;
        }
      }
    }
    vx += sepX;
    vy += sepY;
    const m = Math.sqrt(vx * vx + vy * vy);
    if (m > 1) {
      vx /= m;
      vy /= m;
    }
    const wet = this.wetAt(here);
    let speed = UNITS[type].speed * pace * DT;
    if (wet) speed *= type === U.VIKING ? 0.75 : 0.45;
    if (this.climb[here] > 0 && BLOCKS[this.struct[here]]) speed *= 0.4;
    let mired = false;
    if (this.side[i] === ATT && (this.struct[here] === S.TAR || this.struct[here] === S.BARRICADE)) {
      speed *= this.struct[here] === S.TAR ? 0.5 : 0.3;
      mired = true;
    }
    if (this.hilly) {
      const tx1 = Math.min(MAP_W - 1, Math.max(0, Math.floor(x + vx)));
      const ty1 = Math.min(MAP_H - 1, Math.max(0, Math.floor(y + vy)));
      speed *= 1 - Math.min(0.45, Math.max(-0.12, this.high[ty1 * MAP_W + tx1] - this.high[here]));
    }
    speed = Math.min(speed, Math.max(d, 0.02));
    const nx = Math.min(MAP_W - 0.1, Math.max(0.1, x + vx * speed));
    const ny = Math.min(MAP_H - 0.1, Math.max(0.1, y + vy * speed));
    // Caught inside something that closed up: let it walk out.
    const stuck = !this.canEnter(i, here);
    const ok = (t: number) => t === here || this.canEnter(i, t) || (stuck && !this.waterAt(t) && this.ground[t] !== G.ROCK);
    if (ok(this.tileAt(nx, ny))) {
      this.x[i] = nx;
      this.y[i] = ny;
    } else if (ok(this.tileAt(nx, y))) this.x[i] = nx;
    else if (ok(this.tileAt(x, ny))) this.y[i] = ny;
    this.state[i] = St.Move;
    this.run[i] = wet || mired ? 0 : this.run[i] + 1;
  }

  /** Follow a field one step. Returns the wall in the way, if there is one. */
  private march(i: number, here: number, field: FlowField): number {
    let to = field.next(here);
    if (to < 0) {
      // No dry way in yet: go to the water's edge and wait for a bridge.
      to = this.raft.next(here);
      if (to < 0 || this.waterAt(to)) {
        this.state[i] = St.Idle;
        return -1;
      }
    }
    if (to === here) {
      this.state[i] = St.Idle;
      return -1;
    }
    if (SHUT[this.struct[to]] && !this.canEnter(i, to)) return to;
    const loose = UNITS[this.type[i]].soldier ? 0.55 : 0.2;
    this.walk(i, (to % MAP_W) + 0.5 + (((i * 7) % 11) / 10 - 0.5) * loose, ((to / MAP_W) | 0) + 0.5 + (((i * 5) % 13) / 12 - 0.5) * loose, 1);
    return -1;
  }

  // ---------- What each unit does ----------
  private act(i: number) {
    const type = this.type[i];
    const unit = UNITS[type];
    const here = this.tileAt(this.x[i], this.y[i]);
    if (this.waterAt(here)) {
      // The bridge went down under them. (A pontoon rig floats.)
      if (type !== U.PONTOON) {
        this.emit(Ev.Drowned, this.x[i], this.y[i], 0);
        this.hurt(i, 1e9, BY_COLLAPSE, Hit.Heavy);
        return;
      }
    }
    if (this.post[i]) {
      if (!BLOCKS[this.struct[here]]) {
        // Their wall fell.
        this.post[i] = 0;
        this.hurt(i, type === U.CAULDRON ? 1e9 : this.hp[i] * (unit.soldier ? 0.35 : 0.6), BY_COLLAPSE, Hit.Heavy);
        if (this.alive[i] <= 0) return;
      }
      this.elev[i] = this.post[i];
    } else {
      this.elev[i] = this.side[i] === ATT && BLOCKS[this.struct[here]] ? 1 : 0;
    }
    if (this.fireLeft[here] > 0 && !this.post[i]) this.setAlight(i, 1, this.fireBy[here]);
    if (this.burn[i] > 0) {
      const wet = this.wetAt(here) || WATER[this.ground[here]] === 1;
      this.burn[i] -= wet ? 3 : 1;
      const perSecond = unit.soldier ? 4 * this.alive[i] : unit.wooden ? 32 : 8;
      this.hurt(i, perSecond * DT * (wet ? 0.3 : 1), this.burnBy[i], Hit.Fire);
      if (this.alive[i] <= 0) return;
    }
    if (this.struct[here] === S.TAR && this.fireLeft[here] > 0) {
      this.hurt(i, unit.soldier ? 14 * this.alive[i] * DT : 60 * DT, this.fireBy[here], Hit.Fire);
      if (this.alive[i] <= 0) return;
    }
    if (this.struct[here] === S.BARRICADE && this.side[i] === ATT) this.hurtStruct(here, 45 * DT);
    if (this.struct[here] === S.SPIKES && this.side[i] === ATT) {
      this.hurt(i, unit.soldier ? 14 * unit.speed * Math.min(6, this.alive[i]) * DT : 25 * DT, BY_SPIKES, Hit.Trap);
      this.hurtStruct(here, 50 * DT);
      if (this.alive[i] <= 0) return;
    }
    if (this.cd[i] > 0) this.cd[i]--;
    if (unit.soldier) this.soldier(i, here);
    else if (this.side[i] === ATT) this.engine(i, here);
    else this.guard(i, here);
  }

  private soldier(i: number, here: number) {
    const type = this.type[i];
    const unit = UNITS[type];
    const att = this.side[i] === ATT;
    const beat = this.tick + i;
    const order = this.order[i];

    if (this.flee[i] > 0) {
      this.flee[i]--;
      if (this.flee[i] === 0) this.morale[i] = 45;
      if (this.runAway(i, here, att)) return;
      // Cornered: turn round and fight.
      this.flee[i] = 0;
      this.morale[i] = 30;
    }
    if (this.morale[i] < 100) this.morale[i] = Math.min(100, this.morale[i] + 2.5 * DT);

    let f = this.foe[i];
    if (f >= 0 && (this.alive[f] <= 0 || !this.canTouch(i, f))) f = -1;
    if (f < 0 && beat % 3 === 0) f = this.nearest(i, CONTACT, 0, See.Contact);
    // Archers up on a wall keep shooting instead of poking at whoever is below.
    if (f >= 0 && type === U.ELF && this.post[i] && !this.elev[f]) f = -1;
    this.foe[i] = f;
    if (f >= 0) {
      this.strike(i, f, here);
      return;
    }

    if (type === U.ELF) {
      const high = this.elev[i] ? (this.struct[here] === S.TOWER ? 6 : 3) : 0;
      const range = unit.range + high;
      let t = this.tgt[i];
      const far = t >= 0 ? range + this.carry(i, t) : 0;
      if (t >= 0 && (this.alive[t] <= 0 || this.dist2(i, t) > far * far || (beat % 10 === 0 && !this.canSee(i, t)))) t = -1;
      if (t < 0 && beat % 6 === 0) t = this.nearest(i, range, 0, See.Shot);
      this.tgt[i] = t;
      if (t >= 0) {
        this.face(i, this.x[t] - this.x[i], this.y[t] - this.y[i]);
        this.state[i] = St.Fight;
        if (this.cd[i] === 0) {
          // 20% either way: 4 to 6 seconds.
          this.cd[i] = Math.round(unit.reload * HZ * (0.8 + this.rnd() * 0.4));
          const fire = !att && this.nearBrazier(i);
          let good = 0;
          for (let k = 0; k < this.alive[i]; k++) if (this.rnd() >= ARROW_MISS) good++;
          this.shoot(i, t, -1, fire ? Shot.FireArrow : Shot.Arrow, 24, unit.dmg * good * (fire ? 1.15 : 1), unit.wallDmg, 0.4);
          this.emit(Ev.Volley, this.x[i], this.y[i], 1);
        }
        return;
      }
    }
    if (this.post[i]) {
      this.state[i] = St.Idle;
      return;
    }

    // Go for someone close by.
    if (type !== U.ELF) {
      const hold = order === O.HOLD;
      if (beat % 8 === 0) this.chase[i] = this.nearest(i, att ? 4.5 : hold ? 3.5 : 9, 0, See.Walk);
      const c = this.chase[i];
      if (c >= 0 && this.alive[c] > 0 && !this.elev[c] && this.dist2(i, c) < 150) {
        const hx = this.x[c] - this.homeX[i];
        const hy = this.y[c] - this.homeY[i];
        if (att || order === O.CHARGE || (hold ? hx * hx + hy * hy < 12 : this.keepThreat || hx * hx + hy * hy < 16 * 16)) {
          this.walk(i, this.x[c], this.y[c], 1);
          return;
        }
      }
      this.chase[i] = -1;
    }

    if (att) {
      if (order !== O.DEFAULT && this.ordered(i, here)) return;
      const kx = this.x[i] - (KEEP.x + 0.5);
      const ky = this.y[i] - (KEEP.y + 0.5);
      if (kx * kx + ky * ky < 6) {
        this.state[i] = St.Idle;
        return;
      }
      const wall = this.march(i, here, this.foot);
      if (wall >= 0) this.hack(i, wall);
      return;
    }
    if (order === O.CHARGE && this.sally.next(here) >= 0) {
      this.march(i, here, this.sally);
      return;
    }
    this.defend(i, here);
  }

  /** Attackers with an order other than "attack". False once they are done with it. */
  private ordered(i: number, here: number): boolean {
    const order = this.order[i];
    const hurt = this.hp[i] < UNITS[this.type[i]].hp * SQUAD_SIZE;
    const done = order === O.WAIT ? hurt || this.tick >= WAIT_SECONDS * HZ
      : order === O.BREACH ? hurt || this.breached || this.tick >= BREACH_SECONDS * HZ : false;
    if (order === O.WAIT || order === O.BREACH) {
      if (!done) {
        this.state[i] = St.Idle;
        return true;
      }
    } else {
      const wing = this.wings[order === O.NORTH ? 0 : 1];
      const dx = (wing.goal % MAP_W) + 0.5 - this.x[i];
      const dy = ((wing.goal / MAP_W) | 0) + 0.5 - this.y[i];
      if (wing.used && dx * dx + dy * dy > 49 && wing.field.next(here) >= 0) {
        const wall = this.march(i, here, wing.field);
        if (wall >= 0) this.hack(i, wall);
        return true;
      }
    }
    this.order[i] = O.DEFAULT;
    return false;
  }

  /** Back to camp, or to the keep. False when there is no way out. */
  private runAway(i: number, here: number, att: boolean): boolean {
    if (att && this.campDirty) {
      this.campDirty = false;
      this.camp.cost.set(this.foot.cost);
      this.camp.compute(this.campTile);
    }
    const field = att ? this.camp : this.home;
    const to = field.next(here);
    if (to < 0 || to === here || (SHUT[this.struct[to]] && !this.canEnter(i, to))) return false;
    this.walk(i, (to % MAP_W) + 0.5, ((to / MAP_W) | 0) + 0.5, 1.25);
    this.state[i] = St.Flee;
    this.run[i] = 0;
    return true;
  }

  /** Defenders on the ground: guard the keep, plug the newest breach, or go back to their place. */
  private defend(i: number, here: number) {
    const x = this.x[i];
    const y = this.y[i];
    if (this.type[i] !== U.ELF && this.order[i] !== O.HOLD) {
      if (this.keepThreat) {
        const dx = x - (KEEP.x + 0.5);
        const dy = y - (KEEP.y + 0.5);
        if (dx * dx + dy * dy > 6) this.march(i, here, this.home);
        else this.state[i] = St.Idle;
        return;
      }
      if (this.tick < this.rallyUntil) {
        const rx = (this.rally % MAP_W) + 0.5;
        const ry = ((this.rally / MAP_W) | 0) + 0.5;
        const d = (rx - x) * (rx - x) + (ry - y) * (ry - y);
        if (d < 20 * 20 && this.ray(x, y, rx, ry, here, this.rally, Ray.Walk) < 0) {
          if (d > 6) this.walk(i, rx, ry, 1);
          else this.state[i] = St.Idle;
          return;
        }
      }
    }
    const dx = this.homeX[i] - x;
    const dy = this.homeY[i] - y;
    if (dx * dx + dy * dy > 1.5 && this.ray(x, y, this.homeX[i], this.homeY[i], here, -1, Ray.Walk) < 0) {
      this.walk(i, this.homeX[i], this.homeY[i], 0.7);
    } else {
      this.state[i] = St.Idle;
      this.run[i] = 0;
    }
  }

  private strike(i: number, j: number, here: number) {
    const type = this.type[i];
    const unit = UNITS[type];
    const target = UNITS[this.type[j]];
    this.state[i] = St.Fight;
    this.face(i, this.x[j] - this.x[i], this.y[j] - this.y[i]);
    this.crowd[j]++;
    let dmg = unit.dps * this.alive[i] * DT * (0.75 + this.rnd() * 0.5);
    // Only so many can get at one squad.
    if (this.crowdWas[j] > 5) dmg *= 5 / this.crowdWas[j];
    if (this.elev[i] && !this.elev[j]) dmg *= 0.5;
    if (this.hilly) dmg *= 1 + Math.min(0.3, Math.max(-0.3, (this.high[here] - this.high[this.tileAt(this.x[j], this.y[j])]) * 0.25));
    if (!target.soldier) dmg *= type === U.BARBARIAN ? 1.5 : 0.8;
    if (type === U.BARBARIAN) {
      // The charge: one big hit after a good run on dry ground.
      if (this.run[i] > BARB_WINDUP * HZ && !this.wetAt(here)) this.hurt(j, 38 * this.alive[i], type, Hit.Melee);
      this.run[i] = 0;
    }
    this.hurt(j, dmg, type, Hit.Melee);
    if ((this.tick + i) % 24 === 0) this.emit(Ev.Clash, this.x[i], this.y[i], 1);
  }

  /** Soldiers hacking at a wall in their way. */
  private hack(i: number, t: number) {
    const type = this.type[i];
    const s = this.struct[t];
    this.state[i] = St.Fight;
    this.face(i, (t % MAP_W) + 0.5 - this.x[i], ((t / MAP_W) | 0) + 0.5 - this.y[i]);
    let dmg = UNITS[type].dps * this.alive[i] * chop[s] * DT;
    if (type === U.VIKING && WOODEN[s]) dmg *= 2;
    if (type === U.ROMAN && s === S.GATE) dmg *= 1.6;
    this.hurtStruct(t, dmg);
    this.run[i] = 0;
  }

  private nearBrazier(i: number): boolean {
    const r = UNITS[U.BRAZIER].range;
    for (const b of this.braziers) if (this.alive[b] > 0 && this.dist2(i, b) < r * r) return true;
    return false;
  }

  /** The first wall on the army's way in, when it is within range and nothing else is in front of it. */
  private wallAhead(i: number, here: number, range: number): number {
    let c = here;
    for (let k = 0; k < 90; k++) {
      const n = this.foot.next(c);
      if (n < 0 || n === c) return -1;
      if (SHUT[this.struct[n]] && !this.climb[n]) {
        const dx = (n % MAP_W) + 0.5 - this.x[i];
        const dy = ((n / MAP_W) | 0) + 0.5 - this.y[i];
        return dx * dx + dy * dy <= range * range ? n : -1;
      }
      c = n;
    }
    return -1;
  }

  /** Attackers' weapons. */
  private engine(i: number, here: number) {
    const type = this.type[i];
    const unit = UNITS[type];
    const beat = this.tick + i;
    switch (type) {
      case U.BALLISTA:
      case U.CATAPULT:
      case U.TREBUCHET: {
        if (beat % 10 === 0) {
          const wall = this.wallAhead(i, here, unit.range);
          const enemy = this.nearest(i, unit.range, unit.minRange, See.Shot);
          // Ballistas are for people, the others for walls, unless there is nothing else to do.
          this.tgt[i] = type === U.BALLISTA || wall < 0 ? enemy : -1;
          this.data[i] = this.tgt[i] < 0 ? wall : -1;
        }
        const t = this.tgt[i];
        const wall = this.data[i];
        if (t >= 0 && this.alive[t] > 0) this.fireAt(i, t, -1);
        else if (wall >= 0 && SHUT[this.struct[wall]]) this.fireAt(i, -1, wall);
        else {
          const inWay = this.march(i, here, this.heavy);
          if (inWay >= 0) this.fireAt(i, -1, inWay);
        }
        return;
      }
      case U.RAM: {
        const wall = this.march(i, here, this.heavy);
        if (wall < 0) return;
        this.state[i] = St.Fight;
        this.face(i, (wall % MAP_W) + 0.5 - this.x[i], ((wall / MAP_W) | 0) + 0.5 - this.y[i]);
        this.hurtStruct(wall, unit.dps * (this.struct[wall] === S.GATE ? 1.5 : 1) * DT);
        if (beat % 25 === 0) this.emit(Ev.Stone, (wall % MAP_W) + 0.5, ((wall / MAP_W) | 0) + 0.5, 0.6);
        return;
      }
      case U.SAPPER: {
        const wall = this.march(i, here, this.foot);
        if (wall < 0) return;
        const wx = (wall % MAP_W) + 0.5;
        const wy = ((wall / MAP_W) | 0) + 0.5;
        this.emit(Ev.Blast, wx, wy, 2);
        this.hurtAround(wx, wy, unit.splash, unit.wallDmg);
        this.splash(wx, wy, 2, unit.dmg, ATT, type, Hit.Heavy);
        this.spend(i);
        return;
      }
      case U.FIRE_CART: {
        const foe = beat % 3 === 0 ? this.nearest(i, 1.6, 0, See.Contact) : -1;
        const wall = foe < 0 ? this.march(i, here, this.foot) : -1;
        if (foe < 0 && wall < 0) return;
        const bx = wall >= 0 ? (wall % MAP_W) + 0.5 : this.x[foe];
        const by = wall >= 0 ? ((wall / MAP_W) | 0) + 0.5 : this.y[foe];
        this.emit(Ev.Fire, bx, by, 3);
        this.splash(bx, by, unit.splash, unit.dmg, ATT, type, Hit.Fire, 7);
        this.hurtAround(bx, by, 1.1, unit.wallDmg);
        for (let y = -2; y <= 2; y++) {
          for (let x = -2; x <= 2; x++) {
            const tx = Math.floor(bx) + x;
            const ty = Math.floor(by) + y;
            if (tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H) this.ignite(ty * MAP_W + tx, 14, type);
          }
        }
        this.spend(i);
        return;
      }
      case U.PONTOON:
        this.layBridge(i, here);
        return;
      case U.SIEGE_TOWER: {
        const on = this.data[i];
        if (on >= 0) {
          if (BLOCKS[this.struct[on]]) {
            this.state[i] = St.Set;
            return;
          }
          this.data[i] = -1;
        }
        const wall = this.march(i, here, this.foot);
        if (wall < 0) return;
        if (!BLOCKS[this.struct[wall]]) {
          // Nothing to climb at a raised bridge: wait until it is down.
          this.state[i] = St.Idle;
          return;
        }
        if (this.state[i] !== St.Fight) {
          // Two seconds to lower the ramp.
          this.state[i] = St.Fight;
          this.cd[i] = 2 * HZ;
          return;
        }
        if (this.cd[i] > 0) return;
        this.data[i] = wall;
        this.climb[wall]++;
        this.flowDirty = true;
        this.emit(Ev.Latched, (wall % MAP_W) + 0.5, ((wall / MAP_W) | 0) + 0.5, 1);
        return;
      }
    }
  }

  /** The rig rolls to the water, then builds a three-wide bridge ahead of itself as it goes. */
  private layBridge(i: number, here: number) {
    const to = this.raft.next(here);
    if (to < 0 || to === here) {
      this.state[i] = St.Idle;
      return;
    }
    const laid = Math.max(0, this.data[i]);
    if (!this.waterAt(to)) {
      if (laid > 0 && this.ground[to] !== G.DEEP && this.ground[to] !== G.POND) {
        // Across. The rig stays behind as the bridge.
        this.emit(Ev.Built, this.x[i], this.y[i], 1);
        this.spend(i);
        return;
      }
      const tx = (to % MAP_W) + 0.5;
      const ty = ((to / MAP_W) | 0) + 0.5;
      if (BLOCKS[this.struct[to]]) this.state[i] = St.Idle;
      else this.walk(i, tx, ty, 1);
      return;
    }
    this.state[i] = St.Set;
    if (laid >= 24 || this.cd[i] > 0) return;
    this.cd[i] = 9;
    this.data[i] = laid + 1;
    const across = to - here === 1 || to - here === -1;
    const x = to % MAP_W;
    const y = (to / MAP_W) | 0;
    for (let k = -1; k <= 1; k++) {
      const bx = across ? x : x + k;
      const by = across ? y + k : y;
      if (bx < 0 || by < 0 || bx >= MAP_W || by >= MAP_H) continue;
      const t = by * MAP_W + bx;
      if (!this.waterAt(t)) continue;
      this.struct[t] = S.PONTOON;
      this.shp[t] = STRUCT_HP[S.PONTOON];
      this.touch(t);
    }
    this.flowDirty = true;
    this.face(i, x + 0.5 - this.x[i], y + 0.5 - this.y[i]);
    this.x[i] = x + 0.5;
    this.y[i] = y + 0.5;
  }

  /** Defenders' weapons. */
  private guard(i: number, here: number) {
    const type = this.type[i];
    const unit = UNITS[type];
    if (type === U.BRAZIER) return;
    const beat = this.tick + i;
    if (type === U.CAULDRON) {
      if (this.cd[i] > 0) return;
      if (beat % 5 !== 0) return;
      const t = this.nearest(i, unit.range, 0, See.Any);
      if (t < 0) return;
      this.cd[i] = unit.reload * HZ;
      this.emit(Ev.Pour, this.x[t], this.y[t], 1);
      this.splash(this.x[t], this.y[t], unit.splash, unit.dmg, DEF, type, Hit.Fire, 4);
      return;
    }
    const range = unit.range + (this.elev[i] ? (this.struct[here] === S.TOWER ? 6 : 3) : 0);
    if (beat % 10 === 0) {
      this.tgt[i] = this.nearest(i, range, unit.minRange, See.Shot);
      this.data[i] = this.tgt[i] < 0 && type === U.CATAPULT ? this.floatingBridge(i, range) : -1;
    }
    const t = this.tgt[i];
    if (t >= 0 && this.alive[t] > 0) this.fireAt(i, t, -1);
    else if (this.data[i] >= 0) this.fireAt(i, -1, this.data[i]);
    else this.state[i] = St.Idle;
  }

  /** With nobody in range, catapults on the walls break up pontoons. */
  private floatingBridge(i: number, range: number): number {
    if (!this.elev[i]) return -1;
    const r = Math.floor(range);
    const cx = Math.floor(this.x[i]);
    const cy = Math.floor(this.y[i]);
    for (let y = Math.max(0, cy - r); y <= Math.min(MAP_H - 1, cy + r); y++) {
      for (let x = Math.max(0, cx - r); x <= Math.min(MAP_W - 1, cx + r); x++) {
        if (this.struct[y * MAP_W + x] === S.PONTOON && (x - cx) * (x - cx) + (y - cy) * (y - cy) < r * r) return y * MAP_W + x;
      }
    }
    return -1;
  }

  // ---------- Shots ----------
  private fireAt(i: number, enemy: number, tile: number) {
    const type = this.type[i];
    const unit = UNITS[type];
    const tx = enemy >= 0 ? this.x[enemy] : (tile % MAP_W) + 0.5;
    const ty = enemy >= 0 ? this.y[enemy] : ((tile / MAP_W) | 0) + 0.5;
    this.face(i, tx - this.x[i], ty - this.y[i]);
    this.state[i] = St.Fight;
    if (this.cd[i] > 0) return;
    this.cd[i] = Math.round(unit.reload * HZ * (0.92 + this.rnd() * 0.16));
    if (type === U.BALLISTA) {
      this.shoot(i, enemy, tile, Shot.Bolt, 30, unit.dmg, unit.wallDmg, 0.2);
      this.emit(Ev.Bolt, this.x[i], this.y[i], 1);
    } else if (type === U.CATAPULT) {
      this.shoot(i, enemy, tile, Shot.Stone, 17, unit.dmg, unit.wallDmg, tile >= 0 ? 0.4 : 1.4);
      this.emit(Ev.Catapult, this.x[i], this.y[i], 1);
    } else {
      this.shoot(i, enemy, tile, Shot.Boulder, 15, unit.dmg, unit.wallDmg, tile >= 0 ? 0.5 : 1.8);
      this.emit(Ev.Trebuchet, this.x[i], this.y[i], 1);
    }
  }

  private shoot(i: number, enemy: number, tile: number, look: Shot, speed: number, dmg: number, wallDmg: number, miss: number) {
    if (this.shots >= MAX_SHOTS) return;
    const k = this.shots++;
    const x = this.x[i];
    const y = this.y[i];
    let tx = tile >= 0 ? (tile % MAP_W) + 0.5 : this.x[enemy];
    let ty = tile >= 0 ? ((tile / MAP_W) | 0) + 0.5 : this.y[enemy];
    if (enemy >= 0 && (this.state[enemy] === St.Move || this.state[enemy] === St.Flee)) {
      // Aim where they will be.
      const lead = (Math.sqrt(this.dist2(i, enemy)) / speed) * UNITS[this.type[enemy]].speed * 0.8;
      tx += this.dx[enemy] * lead;
      ty += this.dy[enemy] * lead;
    }
    const onWall = enemy >= 0 && this.elev[enemy] === 1;
    // Tighter at a wall, so the shot reaches the tile it was meant for.
    const spread = onWall ? 0.25 : 2 * miss;
    tx += (this.rnd() - 0.5) * spread;
    ty += (this.rnd() - 0.5) * spread;
    const dx = tx - x;
    const dy = ty - y;
    const d = Math.max(0.01, Math.sqrt(dx * dx + dy * dy));
    this.sx[k] = x;
    this.sy[k] = y;
    this.sux[k] = dx / d;
    this.suy[k] = dy / d;
    this.sv[k] = speed;
    this.sgone[k] = 0;
    // A bolt flies on past its target, except up at a wall.
    this.slen[k] = look === Shot.Bolt && !onWall ? Math.max(d, UNITS[this.type[i]].range) : d;
    this.sdmg[k] = dmg;
    this.swall[k] = wallDmg;
    this.slook[k] = look;
    this.sside[k] = this.side[i];
    this.sby[k] = this.type[i];
    // Troops and weapons on a wall shoot down over it.
    this.sover[k] = this.elev[i];
    this.sfrom[k] = this.tileAt(x, y);
    this.sto[k] = onWall ? this.tileAt(this.x[enemy], this.y[enemy]) : -1;
    this.spastN[k] = 0;
    this.sid[k] = this.nextShot++ % 1000000;
  }

  private dropShot(k: number) {
    const last = --this.shots;
    if (k === last) return;
    for (const a of [this.sx, this.sy, this.sux, this.suy, this.sv, this.sgone, this.slen, this.sdmg, this.swall]) a[k] = a[last];
    for (const a of [this.slook, this.sside, this.sby, this.sover, this.spastN]) a[k] = a[last];
    this.sfrom[k] = this.sfrom[last];
    this.sto[k] = this.sto[last];
    this.sid[k] = this.sid[last];
    for (let p = 0; p < PIERCE; p++) this.spast[k * PIERCE + p] = this.spast[last * PIERCE + p];
  }

  private stepShots() {
    for (let k = 0; k < this.shots; ) {
      const left = this.slen[k] - this.sgone[k];
      const go = Math.min(this.sv[k] * DT, left);
      const x0 = this.sx[k];
      const y0 = this.sy[k];
      const x1 = x0 + this.sux[k] * go;
      const y1 = y0 + this.suy[k] * go;
      const look = this.slook[k];
      if (!this.sover[k] || this.rocky) {
        const mode = this.sover[k] ? Ray.Rock : !this.strict && look === Shot.Boulder ? Ray.OverWood : Ray.Shot;
        const wall = this.ray(x0, y0, x1, y1, this.sfrom[k], this.sto[k], mode);
        if (wall >= 0) {
          this.hitWall(k, wall);
          this.dropShot(k);
          continue;
        }
      }
      this.sx[k] = x1;
      this.sy[k] = y1;
      this.sgone[k] += go;
      let done = go >= left || x1 < 0 || y1 < 0 || x1 >= MAP_W || y1 >= MAP_H;
      if (look === Shot.Bolt) done = this.pierce(k) || done;
      else if (done) this.land(k);
      if (done) this.dropShot(k);
      else k++;
    }
  }

  private hitWall(k: number, t: number) {
    const look = this.slook[k];
    const x = this.hitX;
    const y = this.hitY;
    this.hurtStruct(t, this.swall[k]);
    if (look === Shot.FireArrow && this.rnd() < 0.1) this.ignite(t, 8, this.sby[k]);
    if (look === Shot.Arrow || look === Shot.FireArrow) return;
    this.emit(look === Shot.Boulder ? Ev.Boulder : Ev.Stone, x, y, look === Shot.Bolt ? 0.4 : 1);
    if (look === Shot.Bolt) return;
    this.hurtAround(x, y, 1.2, this.swall[k] * 0.2);
    this.splash(x, y, 1.3, this.sdmg[k] * 0.5, this.sside[k], this.sby[k], Hit.Heavy);
  }

  /** Structure damage to every tile near a point. */
  private hurtAround(x: number, y: number, r: number, dmg: number) {
    const x0 = Math.max(0, Math.floor(x - r));
    const x1 = Math.min(MAP_W - 1, Math.floor(x + r));
    const y0 = Math.max(0, Math.floor(y - r));
    const y1 = Math.min(MAP_H - 1, Math.floor(y + r));
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const dx = tx + 0.5 - x;
        const dy = ty + 0.5 - y;
        const t = ty * MAP_W + tx;
        if (dx * dx + dy * dy <= r * r && this.struct[t] !== S.SPIKES) this.hurtStruct(t, dmg);
      }
    }
  }

  private land(k: number) {
    const x = this.sx[k];
    const y = this.sy[k];
    const look = this.slook[k];
    const side = this.sside[k];
    const by = this.sby[k];
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return;
    const t = this.tileAt(x, y);
    if (look === Shot.Arrow || look === Shot.FireArrow) {
      const j = this.closestTo(x, y, 1.6, 1 - side);
      if (j < 0) return;
      // The defenders dip their arrows once somebody stands in the tar.
      if (side === DEF && this.struct[t] === S.TAR && this.rnd() < 0.3) this.ignite(t, 12, by);
      const wooden = UNITS[this.type[j]].wooden;
      const fire = look === Shot.FireArrow;
      this.hurt(j, this.sdmg[k] * (fire && wooden ? 2.5 : 1), by, Hit.Arrow);
      if (fire && wooden && this.rnd() < 0.15) this.setAlight(j, 5, by);
      if (fire && this.struct[t] === S.PONTOON && this.rnd() < 0.2) this.ignite(t, 8, by);
      return;
    }
    const r = UNITS[by].splash;
    this.emit(look === Shot.Boulder ? Ev.Boulder : Ev.Stone, x, y, 1);
    this.splash(x, y, r, this.sdmg[k], side, by, Hit.Heavy);
    // Your own stones don't break your own castle.
    if (side === ATT ? STRUCT_HP[this.struct[t]] > 0 : this.struct[t] === S.PONTOON) this.hurtStruct(t, this.swall[k]);
  }

  private closestTo(x: number, y: number, r: number, side: number): number {
    const h = this.heads[side];
    let best = r * r;
    let found = -1;
    const x0 = Math.max(0, ((x - r) / CELL) | 0);
    const x1 = Math.min(CW - 1, ((x + r) / CELL) | 0);
    const y0 = Math.max(0, ((y - r) / CELL) | 0);
    const y1 = Math.min(CH - 1, ((y + r) / CELL) | 0);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = h[cy * CW + cx]; j >= 0; j = this.link[j]) {
          if (this.alive[j] <= 0) continue;
          const dx = this.x[j] - x;
          const dy = this.y[j] - y;
          const d = dx * dx + dy * dy;
          if (d < best) {
            best = d;
            found = j;
          }
        }
      }
    }
    return found;
  }

  /** Bolts hit each squad they pass once, weaker each time. True when the bolt is spent. */
  private pierce(k: number): boolean {
    const x = this.sx[k];
    const y = this.sy[k];
    if (x < 0 || y < 0 || x >= MAP_W || y >= MAP_H) return true;
    const h = this.heads[1 - this.sside[k]];
    const r = 0.95;
    const x0 = Math.max(0, ((x - r) / CELL) | 0);
    const x1 = Math.min(CW - 1, ((x + r) / CELL) | 0);
    const y0 = Math.max(0, ((y - r) / CELL) | 0);
    const y1 = Math.min(CH - 1, ((y + r) / CELL) | 0);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        for (let j = h[cy * CW + cx]; j >= 0; j = this.link[j]) {
          const dx = this.x[j] - x;
          const dy = this.y[j] - y;
          if (this.alive[j] <= 0 || dx * dx + dy * dy > r * r) continue;
          const n = this.spastN[k];
          let again = false;
          for (let p = 0; p < n; p++) if (this.spast[k * PIERCE + p] === j) again = true;
          if (again) continue;
          this.hurt(j, this.sdmg[k] * (1 - n * 0.15) * (UNITS[this.type[j]].soldier ? 2 : 1.4), this.sby[k], Hit.Arrow);
          this.spast[k * PIERCE + n] = j;
          this.spastN[k] = n + 1;
          if (n + 1 >= PIERCE) return true;
        }
      }
    }
    return false;
  }

  // ---------- For the screen ----------
  /** Everything that moved or changed since the last call, in flat arrays that can be handed over without copying. */
  snapshot() {
    const ents = new Float32Array(this.n * ENT_STRIDE);
    for (let i = 0, o = 0; i < this.n; i++, o += ENT_STRIDE) {
      const unit = UNITS[this.type[i]];
      ents[o] = this.x[i];
      ents[o + 1] = this.y[i];
      ents[o + 2] = this.dx[i];
      ents[o + 3] = this.dy[i];
      ents[o + 4] = this.alive[i];
      ents[o + 5] = Math.max(0, this.hp[i]) / (unit.hp * (unit.soldier ? SQUAD_SIZE : 1));
      ents[o + 6] = this.state[i] + (this.burn[i] > 0 ? 8 : 0) + (this.elev[i] ? 16 : 0);
    }
    const shots = new Float32Array(this.shots * SHOT_STRIDE);
    for (let k = 0, o = 0; k < this.shots; k++, o += SHOT_STRIDE) {
      shots[o] = this.sx[k];
      shots[o + 1] = this.sy[k];
      shots[o + 2] = this.sux[k] * this.sv[k];
      shots[o + 3] = this.suy[k] * this.sv[k];
      shots[o + 4] = this.slook[k];
      shots[o + 5] = this.sgone[k] / this.slen[k];
      shots[o + 6] = this.slen[k];
      shots[o + 7] = this.sid[k];
    }
    const tiles = new Float32Array(this.changed.length * TILE_STRIDE);
    this.changed.forEach((t, k) => {
      const most = STRUCT_HP[this.struct[t]];
      tiles[k * TILE_STRIDE] = t;
      tiles[k * TILE_STRIDE + 1] = this.struct[t];
      tiles[k * TILE_STRIDE + 2] = most ? this.shp[t] / most : 1;
      tiles[k * TILE_STRIDE + 3] = this.fireLeft[t] > 0 ? 1 : 0;
      this.isChanged[t] = 0;
    });
    this.changed.length = 0;
    const events = new Float32Array(this.events);
    this.events = [];
    return { tick: this.tick, capture: this.capture, count: [this.count[0], this.count[1]] as [number, number], ents, shots, tiles, events };
  }
}

export type Snapshot = ReturnType<Sim['snapshot']>;

/** Two plans as they stand before a battle, in the order and form a battle has at its start. Only drawn, so sin is fine here. */
export function lineUp(defender: Draft, attacker: Draft) {
  const n = (defender.squads.length + defender.weapons.length + attacker.squads.length + attacker.weapons.length) / 2;
  const types = new Uint8Array(n);
  const sides = new Uint8Array(n);
  const ents = new Float32Array(n * ENT_STRIDE);
  const taken = new Uint8Array(TILES);
  // Not quite in line, but always the same for the same tile, so nobody shuffles about while you edit.
  const stray = (tile: number, k: number) => {
    const v = Math.sin(tile * 7.137 + k * 31.77) * 15731.7;
    return v - Math.floor(v) - 0.5;
  };
  let i = 0;
  for (const [side, d] of [[DEF, defender], [ATT, attacker]] as const) {
    for (const list of [d.squads, d.weapons]) {
      for (let k = 0; k < list.length; k += 2, i++) {
        const unit = UNITS[kindOf(list[k])];
        const tile = list[k + 1];
        const o = i * ENT_STRIDE;
        const nth = unit.soldier ? taken[tile]++ * 2 : 0;
        const loose = unit.soldier ? 0.6 : 0;
        types[i] = unit.id;
        sides[i] = side;
        ents[o] = (tile % MAP_W) + 0.5 + stray(tile, nth) * loose;
        ents[o + 1] = ((tile / MAP_W) | 0) + 0.5 + stray(tile, nth + 1) * loose;
        ents[o + 2] = side === ATT ? 1 : -1;
        ents[o + 4] = unit.soldier ? SQUAD_SIZE : 1;
        ents[o + 5] = 1;
        ents[o + 6] = side === DEF && BLOCKS[d.struct[tile]] ? 16 : 0;
      }
    }
  }
  return { types, sides, ents };
}
