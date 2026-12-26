// The plans being made, the tools that change them, and starting battles. The stage draws; React only shows the panels.
import {
  ATTACK_MAX_X, BLOCKS, BUILD_LIMIT, DEFEND_MIN_X, GOLD_LIMIT, MAPS, MAP_H, MAP_W, S, SIM_VERSION, SOLDIER_LIMIT, SQUAD_SIZE, TILES, U, UNITS,
  kindOf, orderOf, squadOf, type MapId, type Role,
} from '../sim/config';
import {
  addSquads, addStructs, addWeapon, canBuild, canMount, checkBlueprint, cloneDraft, dropPicked, emptyDraft, eraseAt, moveTo, pickAt, pickBox,
  shifted, squadTiles, toBlueprint, toDraft, usageOf, type Blueprint, type Draft, type Picked, type Usage,
} from '../sim/blueprint';
import type { BattleResult, BattleSetup } from '../sim/engine';
import { MISSIONS, type Mission } from '../sim/missions';
import { army, castle, type ArmyId, type CastleId } from '../sim/presets';
import type { Patch, Ring } from '../three/marks';
import { Stage, typing, type Hud, type Spot } from '../three/stage';
import { SKIES, TIMES, type Sky, type Time } from '../three/weather';
import { loadBattle, loadBlueprint, saveBattle, saveBlueprint } from './api';
import { Sound } from './sound';

export type Tool = { kind: 'struct' | 'squad' | 'weapon'; id: number } | { kind: 'erase' } | { kind: 'move' };
export type Shape = 'brush' | 'line' | 'rect' | 'fill';
export type Dialog = 'share' | 'load' | 'help' | 'missions' | null;

export interface State {
  hud: Hud | null;
  side: Role;
  map: MapId;
  tool: Tool;
  shape: Shape;
  brush: number;
  /** Soldiers put down per click. */
  amount: number;
  /** Most soldiers picked up per click. */
  grab: number;
  strict: boolean;
  muted: boolean;
  usage: Record<Role, Usage>;
  names: Record<Role, string>;
  /** Picked troops: how many of each kind. */
  picked: number[] | null;
  /** The order all picked soldiers have, or -1 when they differ. */
  order: number;
  time: Time;
  sky: Sky;
  /** Soldiers cost gold. */
  prices: boolean;
  mission: Mission | null;
  /** Best number of stars per mission. */
  stars: Record<string, number>;
  /** The buttons are hidden, to watch the battle. */
  clean: boolean;
  dialog: Dialog;
  /** The result was closed to look around. */
  closed: boolean;
  toast: string;
  busy: boolean;
  link: string;
  linkLocal: boolean;
  canUndo: boolean;
}

type Drag =
  | { kind: 'press'; x: number; y: number }
  | { kind: 'paint'; sx: number; sz: number; lx: number; lz: number; level: number }
  | { kind: 'box'; sx: number; sz: number }
  | { kind: 'carry'; tile: number; moved: boolean; sx: number; sz: number; dx: number; dz: number; climbs: boolean; to: Picked | null };

const STORE = 'bastion.plans';
const MISSION_STORE = 'bastion.missions';
const STARS = 'bastion.stars';
const LOOK = 'bastion.look';
const PRICES = 'bastion.prices';
const NO_LIMIT = Infinity;
export interface Limits {
  soldiers: number;
  gold: number;
  build: number;
  weapons: number;
}
const GOLD = 0xffcf4a;
const GOOD = 0x6cf08c;
const BAD = 0xff4a38;
const HOVER = 0xfff1c2;
const MOVE: Tool = { kind: 'move' };
const TEAMS: Record<Role, string> = { defender: 'castle', attacker: 'army' };

const clampTile = (v: number, most: number) => Math.min(most - 1, Math.max(0, Math.floor(v)));
const stored = <T,>(key: string, or: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? or;
  } catch {
    return or;
  }
};
const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage full or off: it just won't be there next time.
  }
};
const gold = (n: number) => n.toLocaleString('en-US');
const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0];
/** Whose ground this is. Nobody owns the river valley in the middle. */
const ownerOf = (x: number): Role | null => (x < ATTACK_MAX_X ? 'attacker' : x >= DEFEND_MIN_X ? 'defender' : null);
const fits = (tool: Tool, role: Role) =>
  tool.kind === 'struct' ? role === 'defender' : tool.kind !== 'weapon' || UNITS[tool.id].side === 'both' || UNITS[tool.id].side === role;

/** Tiles from a to b with no diagonal gaps. */
function lineTiles(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  const out: [number, number][] = [[x0, y0]];
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x1 > x0 ? 1 : -1;
  const sy = y1 > y0 ? 1 : -1;
  let x = x0;
  let y = y0;
  for (let ix = 0, iy = 0; ix < dx || iy < dy; ) {
    if ((0.5 + ix) * dy < (0.5 + iy) * dx) {
      x += sx;
      ix++;
    } else {
      y += sy;
      iy++;
    }
    out.push([x, y]);
  }
  return out;
}

export class Game {
  state: State;
  private readonly listeners = new Set<() => void>();
  /** The plans for each map, and for each mission under `m:` and its name. */
  private readonly plans = new Map<string, Record<Role, Draft>>();
  private undo: Draft[] = [];
  /** The mission the battle on screen counts for. */
  private scored: Mission | null = null;
  private readonly sound = new Sound();
  private stage: Stage | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private setup: BattleSetup | null = null;
  private drag: Drag | null = null;
  /** The plan before the current drag, kept for undo once something really changes. */
  private before: Draft | null = null;
  private picked: Picked | null = null;
  /** Tiles with troops on them. */
  private readonly manned = new Uint8Array(TILES);
  private mouse: { x: number; y: number } | null = null;
  private saveTimer = 0;
  private toastTimer = 0;

  constructor() {
    this.restore();
    const map: MapId = 'river';
    const look = stored<{ time?: Time; sky?: Sky }>(LOOK, {});
    this.state = {
      time: TIMES.find(([t]) => t === look.time)?.[0] ?? 'day', sky: SKIES.find(([k]) => k === look.sky)?.[0] ?? 'clear',
      prices: stored(PRICES, true), mission: null, stars: stored(STARS, {}), clean: false, order: 0,
      hud: null, side: 'defender', map, tool: MOVE, shape: 'brush', brush: 1, amount: 100, grab: Infinity,
      strict: true, muted: this.sound.muted, usage: this.usages(map), names: this.names(map), picked: null,
      dialog: null, closed: false, toast: '', busy: false, link: '', linkLocal: false, canUndo: false,
    };
  }

  // ---------- React ----------
  readonly subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  readonly get = () => this.state;
  private set(part: Partial<State>) {
    this.state = { ...this.state, ...part };
    this.listeners.forEach((fn) => fn());
  }

  toast(text: string) {
    this.set({ toast: text });
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.set({ toast: '' }), 3500);
  }

  // ---------- Start and stop ----------
  attach(canvas: HTMLCanvasElement): () => void {
    const gone = new AbortController();
    const { signal } = gone;
    this.canvas = canvas;
    // Before the camera controls get to see it, so a drag either moves troops or the camera, never both.
    canvas.addEventListener('pointerdown', (e) => this.down(e), { signal, capture: true });
    canvas.addEventListener('pointermove', (e) => this.move(e), { signal });
    canvas.addEventListener('pointerup', (e) => this.up(e), { signal });
    canvas.addEventListener('pointercancel', () => this.letGo(), { signal });
    canvas.addEventListener('pointerleave', () => {
      this.mouse = null;
      this.preview();
    }, { signal });
    window.addEventListener('keydown', (e) => this.key(e), { signal });
    this.stage = new Stage(canvas, this.sound, (hud) => {
      const ended = hud.phase === 'over' && this.state.hud?.phase !== 'over';
      this.set({ hud });
      if (ended && hud.result) this.score(hud.result);
    });
    this.stage.setMood(this.state.time, this.state.sky);
    this.draw();
    void this.openLink();
    return () => {
      gone.abort();
      this.stage?.dispose();
      this.stage = null;
    };
  }

  /** /b/<id> opens a shared plan, /replay/<id> plays a saved battle. */
  private async openLink() {
    const m = location.pathname.match(/^\/(b|replay)\/([\w-]+)$/);
    if (m) {
      try {
        if (m[1] === 'b') this.usePlan(await loadBlueprint(m[2]));
        else await this.replay(m[2]);
      } catch (err) {
        this.toast(err instanceof Error ? err.message : 'That link could not be opened.');
      }
    }
    if (m?.[1] !== 'replay') this.home();
  }

  private home() {
    if (location.pathname !== '/') history.replaceState(null, '', '/');
  }

  // ---------- Plans ----------
  /** The plans on this map: the free ones, or those of the mission being played. */
  private draftsOf(map: MapId): Record<Role, Draft> {
    const mission = this.state?.mission ?? null;
    const slot = mission ? `m:${mission.id}` : map;
    let p = this.plans.get(slot);
    if (!p) this.plans.set(slot, (p = mission ? this.missionPlans(mission) : { defender: castle(map, 'stone'), attacker: army(map, 'balanced') }));
    return p;
  }

  private missionPlans(m: Mission): Record<Role, Draft> {
    const saved = checkBlueprint(stored<Record<string, unknown>>(MISSION_STORE, {})[m.id]);
    const mine = saved.ok && saved.bp.role === m.role && saved.bp.map === m.map ? toDraft(saved.bp) : this.preset(m.role, m.start, m);
    return m.role === 'defender' ? { defender: mine, attacker: m.enemy() } : { defender: m.enemy(), attacker: mine };
  }

  /** A ready-made plan, cut down to what a mission allows. */
  private preset(role: Role, id: CastleId | ArmyId, m: Mission | null): Draft {
    const map = m?.map ?? this.state.map;
    const size = m ? m.soldiers / SOLDIER_LIMIT : 1;
    const d = role === 'defender' ? castle(map, id as CastleId, size, m?.build) : army(map, id as ArmyId, size);
    if (m) d.weapons.length = Math.min(d.weapons.length, m.weapons * 2);
    return d;
  }

  limits(): Limits {
    const { mission, prices } = this.state;
    if (mission) return mission;
    return { soldiers: SOLDIER_LIMIT, gold: prices ? GOLD_LIMIT : NO_LIMIT, build: BUILD_LIMIT, weapons: NO_LIMIT };
  }

  /** In a mission the enemy's side is not yours to change. */
  private mine(role: Role) {
    return !this.state.mission || this.state.mission.role === role;
  }

  // ---------- Missions ----------
  startMission(m: Mission) {
    this.toPlans();
    this.pick(null);
    this.undo = [];
    this.set({ mission: m, map: m.map, side: m.role, dialog: null, tool: MOVE });
    this.stage?.setMood(m.time, m.sky);
    this.changed();
    this.stage?.look('field');
  }

  leaveMission() {
    if (!this.state.mission) return;
    this.pick(null);
    this.undo = [];
    this.set({ mission: null });
    this.stage?.setMood(this.state.time, this.state.sky);
    this.changed();
  }

  /** The battle is over: how many stars was that? */
  private score(r: BattleResult) {
    const m = this.scored;
    if (!m || r.winner !== m.role) return;
    const n = m.stars.filter((x) => x.ok(r)).length;
    if (n <= (this.state.stars[m.id] ?? 0)) return;
    const stars = { ...this.state.stars, [m.id]: n };
    this.set({ stars });
    store(STARS, stars);
  }

  /** The mission this battle counts for, for the result window. */
  get counted() {
    return this.scored;
  }

  private usages(map: MapId): Record<Role, Usage> {
    const p = this.draftsOf(map);
    return { defender: usageOf(p.defender), attacker: usageOf(p.attacker) };
  }

  private names(map: MapId): Record<Role, string> {
    const p = this.draftsOf(map);
    return { defender: p.defender.name, attacker: p.attacker.name };
  }

  private draft(role: Role = this.state.side): Draft {
    return this.draftsOf(this.state.map)[role];
  }

  private get planning() {
    const phase = this.state.hud?.phase;
    return phase === 'plan' || phase === 'loading';
  }

  private restore() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE) ?? '[]') as unknown[];
      for (const item of raw) {
        const c = checkBlueprint(item);
        if (c.ok) this.draftsOf(c.bp.map)[c.bp.role] = toDraft(c.bp);
      }
    } catch {
      // Damaged or blocked storage: start from the ready-made plans.
    }
  }

  /** `stay`: nobody was added or removed, so the soldiers walk to their new places. */
  private changed(stay = false) {
    this.set({ usage: this.usages(this.state.map), names: this.names(this.state.map), canUndo: this.undo.length > 0 });
    this.draw(stay);
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      const free = MAPS.flatMap((m) => this.plans.get(m.id) ?? []);
      store(STORE, free.flatMap((p) => [toBlueprint(p.defender), toBlueprint(p.attacker)]));
      const kept = stored<Record<string, unknown>>(MISSION_STORE, {});
      for (const m of MISSIONS) {
        const p = this.plans.get(`m:${m.id}`);
        if (p) kept[m.id] = toBlueprint(p[m.role]);
      }
      store(MISSION_STORE, kept);
    }, 400);
  }

  private draw(stay = false) {
    if (!this.stage) return;
    const p = this.draftsOf(this.state.map);
    this.manned.fill(0);
    for (const d of [p.defender, p.attacker]) for (const list of [d.squads, d.weapons]) for (let i = 1; i < list.length; i += 2) this.manned[list[i]] = 1;
    this.stage.showPlan(this.state.map, p.defender, p.attacker, stay);
    this.preview();
  }

  private keep(d: Draft) {
    this.undo.push(d);
    if (this.undo.length > 60) this.undo.shift();
  }

  /** Something in this drag really changed: now it is worth an undo step. */
  private commit() {
    if (this.before) this.keep(this.before);
    this.before = null;
  }

  undoLast() {
    if (!this.planning) return;
    const last = this.undo.pop();
    if (!last) return;
    this.draftsOf(last.map)[last.role] = last;
    this.pick(null);
    this.set({ map: last.map, side: last.role, tool: this.toolFor(last.role) });
    this.changed();
  }

  /** From the panel: also flies to that side. */
  setSide(side: Role) {
    this.face(side);
    this.setTool(this.toolFor(side));
    this.stage?.look(side === 'defender' ? 'castle' : 'army');
  }

  private toolFor(side: Role): Tool {
    return fits(this.state.tool, side) ? this.state.tool : MOVE;
  }

  private face(side: Role) {
    if (side === this.state.side) return;
    this.pick(null);
    this.set({ side });
  }

  setMap(map: MapId) {
    this.pick(null);
    this.set({ map });
    this.changed();
  }

  setTool(tool: Tool) {
    if (tool.kind !== 'move') this.pick(null);
    this.set({ tool });
    this.preview();
  }

  setShape(shape: Shape) { this.set({ shape }); }
  setBrush(brush: number) { this.set({ brush }); }
  setAmount(amount: number) { this.set({ amount }); }
  setGrab(grab: number) { this.set({ grab }); }

  setLook(time: Time, sky: Sky) {
    this.set({ time, sky });
    store(LOOK, { time, sky });
    this.stage?.setMood(time, sky);
  }

  setPrices(prices: boolean) {
    this.set({ prices });
    store(PRICES, prices);
  }

  setClean(clean: boolean) { this.set({ clean }); }

  /** Starts a video of the battle, or ends it and saves the file. */
  film() {
    if (this.state.hud?.filming) return this.stage?.stopFilm();
    this.stage?.startFilm((video, ending) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(video);
      a.download = `bastion-battle.${ending}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      this.toast('The video is in your downloads.');
    });
  }

  setStrict(strict: boolean) { this.set({ strict }); }
  setDialog(dialog: Dialog) { this.set({ dialog, link: '', linkLocal: false }); }
  close(closed: boolean) { this.set({ closed }); }

  setMuted(muted: boolean) {
    this.sound.wake();
    this.sound.setMuted(muted);
    this.set({ muted });
  }

  rename(role: Role, name: string) {
    this.draft(role).name = name.slice(0, 60);
    this.changed(true);
  }

  usePreset(role: Role, id: CastleId | ArmyId) {
    this.replace(this.preset(role, id, this.state.mission));
  }

  clear(role: Role) {
    this.replace(emptyDraft(role, this.state.map, role === 'defender' ? 'My castle' : 'My army'));
  }

  private replace(d: Draft) {
    this.pick(null);
    this.keep(this.draftsOf(d.map)[d.role]);
    this.draftsOf(d.map)[d.role] = d;
    this.set({ map: d.map, side: d.role, tool: this.toolFor(d.role) });
    this.changed();
  }

  private usePlan(bp: Blueprint) {
    this.toPlans();
    this.leaveMission();
    this.replace(toDraft(bp));
    this.set({ dialog: null });
    this.toast(`“${bp.name}” is now the ${TEAMS[bp.role]}.`);
  }

  // ---------- Picked troops ----------
  private pick(p: Picked | null) {
    this.picked = p && p.squads.length + p.weapons.length ? p : null;
    const d = this.draft();
    let kinds: number[] | null = null;
    let order = -2;
    if (this.picked) {
      kinds = new Array<number>(UNITS.length).fill(0);
      for (const i of this.picked.squads) {
        kinds[kindOf(d.squads[i])] += SQUAD_SIZE;
        const own = orderOf(d.squads[i]);
        order = order === -2 || order === own ? own : -1;
      }
      for (const i of this.picked.weapons) kinds[d.weapons[i]]++;
    }
    this.set({ picked: kinds, order });
  }

  removePicked() {
    if (!this.picked || !this.planning) return;
    this.keep(cloneDraft(this.draft()));
    dropPicked(this.draft(), this.picked);
    this.pick(null);
    this.changed();
  }

  /** Same place, other soldiers. */
  turnPicked(unit: number) {
    if (!this.picked || !this.planning) return;
    const d = this.draft();
    this.keep(cloneDraft(d));
    for (const i of this.picked.squads) d.squads[i] = squadOf(unit, orderOf(d.squads[i]));
    this.pick(this.picked);
    this.changed(true);
  }

  /** What the picked soldiers do once the battle starts. */
  giveOrder(order: number) {
    if (!this.picked || !this.planning) return;
    const d = this.draft();
    this.keep(cloneDraft(d));
    for (const i of this.picked.squads) d.squads[i] = squadOf(kindOf(d.squads[i]), order);
    this.pick(this.picked);
    this.changed(true);
  }

  letPickedGo() {
    this.pick(null);
    this.preview();
  }

  // ---------- Sharing ----------
  json(role: Role) {
    return JSON.stringify(toBlueprint(this.draft(role)));
  }

  async share(role: Role) {
    this.set({ busy: true });
    try {
      const saved = await saveBlueprint(toBlueprint(this.draft(role)));
      this.set({ link: `${location.origin}/b/${saved.id}`, linkLocal: saved.local });
    } catch (err) {
      this.toast(err instanceof Error ? err.message : 'It could not be saved.');
    }
    this.set({ busy: false });
  }

  /** Text from the Load window: a link, an ID or the JSON itself. */
  async load(text: string) {
    const t = text.trim();
    if (!t) return;
    this.set({ busy: true });
    try {
      if (t.startsWith('{')) {
        const c = checkBlueprint(JSON.parse(t));
        if (!c.ok) throw new Error(c.error);
        this.usePlan(c.bp);
      } else if (/\/replay\//.test(t)) {
        await this.replay(t.split('/').pop()!);
      } else {
        this.usePlan(await loadBlueprint(t.split('/').pop()!));
      }
    } catch (err) {
      this.toast(err instanceof SyntaxError ? 'That text is not a complete plan.' : err instanceof Error ? err.message : 'It could not be loaded.');
    }
    this.set({ busy: false });
  }

  async shareReplay() {
    const result = this.state.hud?.result;
    if (!this.setup || !result) return;
    const { defender, attacker, seed, strict, seconds } = this.setup;
    this.set({ busy: true });
    try {
      const saved = await saveBattle({ defender, attacker, seed, strict, seconds, version: SIM_VERSION, winner: result.winner }, result);
      this.set({ link: `${location.origin}/replay/${saved.id}`, linkLocal: saved.local });
    } catch (err) {
      this.toast(err instanceof Error ? err.message : 'The replay could not be saved.');
    }
    this.set({ busy: false });
  }

  private async replay(id: string) {
    const b = await loadBattle(id);
    if (b.version !== SIM_VERSION) this.toast('This replay is from another version of the game, so it may end differently.');
    this.scored = null;
    this.run({ map: b.defender.map, defender: b.defender, attacker: b.attacker, seed: b.seed, strict: b.strict, seconds: b.seconds }, false);
  }

  // ---------- Battle ----------
  startBattle() {
    const p = this.draftsOf(this.state.map);
    if (!p.defender.squads.length) return this.toast('The castle has no soldiers yet.');
    if (!p.attacker.squads.length) return this.toast('The attackers have no soldiers yet.');
    const { mission } = this.state;
    for (const role of ['defender', 'attacker'] as const) {
      const over = this.mine(role) && this.tooMuch(p[role]);
      if (over) return this.toast(over);
    }
    this.scored = mission;
    this.run({ map: this.state.map, defender: toBlueprint(p.defender), attacker: toBlueprint(p.attacker), seed: newSeed(), strict: this.state.strict, seconds: mission?.seconds }, true);
  }

  /** Why this plan may not fight, if it is over a limit. */
  private tooMuch(d: Draft): string | null {
    const most = this.limits();
    const u = usageOf(d);
    const who = d.role === 'defender' ? 'The castle' : 'The army';
    if (u.gold > most.gold) return `${who} costs ${gold(u.gold)} gold, ${gold(u.gold - most.gold)} too much. Use cheaper soldiers${this.state.mission ? '.' : ', or turn prices off.'}`;
    if (u.soldiers > most.soldiers) return `${who} has ${gold(u.soldiers)} soldiers. ${gold(most.soldiers)} is the most here.`;
    if (u.build > most.build) return `${who} uses ${gold(u.build)} building points. ${gold(most.build)} is the most here.`;
    if (d.weapons.length / 2 > most.weapons) return `${who} has ${d.weapons.length / 2} weapons. ${most.weapons} is the most here.`;
    return null;
  }

  /** The same plans again, with the same luck or new luck. */
  again(same: boolean) {
    if (this.setup) this.run({ ...this.setup, seed: same ? this.setup.seed : newSeed() }, false);
  }

  private run(setup: BattleSetup, fromPlan: boolean) {
    this.letGo();
    this.pick(null);
    this.setup = setup;
    this.set({ dialog: null, closed: false, clean: false, link: '', linkLocal: false });
    if (this.canvas) this.canvas.style.cursor = '';
    this.stage?.fight(setup, fromPlan);
  }

  toPlans() {
    if (this.planning || !this.stage) return;
    this.stage.toPlan();
    this.set({ link: '', linkLocal: false });
    this.home();
    this.draw();
  }

  /** What the panels need from the stage. */
  get view() {
    return this.stage;
  }

  // ---------- Mouse and keys ----------
  /** The spot under the mouse, seen the way the tool in hand needs it. */
  private spotAt(x: number, y: number): Spot | null {
    const { tool } = this.state;
    const { drag, stage } = this;
    if (!stage) return null;
    if (tool.kind === 'struct') return stage.pick(x, y, { bare: true });
    if (tool.kind === 'erase' && drag?.kind === 'paint') return stage.pick(x, y, { level: drag.level });
    return stage.pick(x, y, tool.kind === 'move' && !drag ? { troops: (t) => this.manned[t] === 1 } : {});
  }

  private down(e: PointerEvent) {
    this.sound.wake();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const { stage } = this;
    const { tool, grab } = this.state;
    // Right-drag, Ctrl-drag and Space-drag belong to the camera.
    if (!stage || !this.planning || e.button !== 0 || e.ctrlKey || e.metaKey || stage.held(' ')) return;
    const moving = tool.kind === 'move';
    this.drag = null;
    const spot = this.spotAt(e.clientX, e.clientY);
    if (!spot || (moving && !spot.troop && !e.shiftKey)) {
      this.drag = { kind: 'press', x: e.clientX, y: e.clientY };
      return;
    }
    e.stopImmediatePropagation();
    this.canvas!.setPointerCapture(e.pointerId);
    const owner = ownerOf(spot.x);
    if (owner && fits(tool, owner) && this.mine(owner)) this.face(owner);
    const d = this.draft();

    if (moving && e.shiftKey) {
      this.drag = { kind: 'box', sx: spot.x, sz: spot.z };
    } else if (moving) {
      const mine = this.picked && (this.picked.squads.some((i) => d.squads[i + 1] === spot.tile) || this.picked.weapons.some((i) => d.weapons[i + 1] === spot.tile));
      if (!mine) this.pick(pickAt(d, spot.tile, grab));
      const g = stage.pick(e.clientX, e.clientY) ?? spot;
      this.drag = { kind: 'carry', tile: spot.tile, moved: !mine, sx: g.x, sz: g.z, dx: 0, dz: 0, climbs: false, to: null };
      this.canvas!.style.cursor = 'grabbing';
    } else {
      this.before = cloneDraft(d);
      this.drag = { kind: 'paint', sx: spot.x, sz: spot.z, lx: spot.x, lz: spot.z, level: spot.y };
      this.paint(spot.x, spot.z, true);
    }
    this.preview();
  }

  private move(e: PointerEvent) {
    this.mouse = { x: e.clientX, y: e.clientY };
    const { drag, stage } = this;
    if (!stage || !this.planning || (e.buttons && !drag) || drag?.kind === 'press') return;
    if (drag?.kind === 'paint') {
      const spot = this.spotAt(e.clientX, e.clientY);
      if (spot) this.paint(spot.x, spot.z, false);
    } else if (drag?.kind === 'carry') {
      const spot = this.spotAt(e.clientX, e.clientY);
      if (!spot) return;
      const dx = Math.round(spot.x - drag.sx);
      const dz = Math.round(spot.z - drag.sz);
      const climbs = BLOCKS[this.draft().struct[spot.tile]] === 1;
      if (dx === drag.dx && dz === drag.dz && climbs === drag.climbs) return;
      Object.assign(drag, { moved: true, dx, dz, climbs, to: (dx || dz) && this.picked ? shifted(this.draft(), this.picked, dx, dz, climbs) : null });
    }
    this.preview();
  }

  private up(e: PointerEvent) {
    const { drag } = this;
    if (!drag || !this.stage) return;
    const end = this.spotAt(e.clientX, e.clientY);
    this.drag = null;
    const d = this.draft();
    if (drag.kind === 'press') {
      // A click on empty ground, not a camera drag.
      if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 5) this.pick(null);
    } else if (drag.kind === 'carry') {
      if (this.picked && drag.to) {
        this.keep(cloneDraft(d));
        moveTo(d, this.picked, drag.to);
        this.sound.place();
        this.changed(true);
      } else if (!drag.moved) {
        // A click inside a bigger pick: just this group now.
        this.pick(pickAt(d, drag.tile, this.state.grab));
      } else if (drag.dx || drag.dz) this.toast(`No room for them there. ${this.state.side === 'defender' ? 'Defenders stay right of the blue line.' : 'Attackers stay left of the red line.'}`);
    } else {
      const spot = end ?? { x: drag.sx, z: drag.sz };
      if (drag.kind === 'box') {
        this.pick(pickBox(d, clampTile(Math.min(drag.sx, spot.x), MAP_W), clampTile(Math.min(drag.sz, spot.z), MAP_H), clampTile(Math.max(drag.sx, spot.x), MAP_W), clampTile(Math.max(drag.sz, spot.z), MAP_H)));
      } else if (this.state.tool.kind === 'struct' && this.state.shape !== 'brush') {
        this.build(this.state.tool.id, this.shapeTiles(drag.sx, drag.sz, spot.x, spot.z));
      }
      this.before = null;
    }
    this.preview();
  }

  private letGo() {
    this.drag = null;
    this.before = null;
  }

  private key(e: KeyboardEvent) {
    if (typing(e)) return;
    const k = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && k === 'z') {
      e.preventDefault();
      if (!this.drag) this.undoLast();
      return;
    }
    if (k === 'h' && !e.metaKey && !e.ctrlKey && !e.altKey && this.state.hud?.phase === 'fight') return this.setClean(!this.state.clean);
    if (e.metaKey || e.ctrlKey || e.altKey || !this.planning) return;
    if ((k === 'delete' || k === 'backspace') && this.picked && !this.drag) {
      e.preventDefault();
      this.removePicked();
    } else if (k === 'escape') {
      this.letGo();
      if (this.picked) this.letPickedGo();
      else this.setTool(MOVE);
    }
  }

  // ---------- Placing and building ----------
  private paint(x: number, z: number, first: boolean) {
    const { tool, shape, amount, brush, side } = this.state;
    const { drag } = this;
    if (drag?.kind !== 'paint') return;
    const d = this.draft();
    const far = Math.sqrt((x - drag.lx) ** 2 + (z - drag.lz) ** 2);
    if (tool.kind === 'erase') {
      if (eraseAt(d, x, z, brush + 0.2)) {
        this.commit();
        this.changed();
      }
    } else if (tool.kind === 'struct') {
      if (shape === 'brush') this.build(tool.id, this.brushTiles(drag.lx, drag.lz, x, z));
    } else if (tool.kind === 'squad') {
      // Dragging puts down block after block, one block-width apart.
      const width = Math.max(1, Math.sqrt(amount / SQUAD_SIZE / Math.PI) * 1.8);
      if (!first && far < width) return;
      const tiles = squadTiles(d, tool.id, x, z, this.affordable(d, tool.id, amount));
      if (tiles.length) {
        addSquads(d, tool.id, tiles);
        this.commit();
        this.sound.place();
        this.changed();
      } else if (first) {
        const most = this.limits();
        this.toast(this.state.usage[side].soldiers >= most.soldiers ? `All ${gold(most.soldiers)} soldiers are placed. Remove some first.`
          : this.affordable(d, tool.id, amount) < SQUAD_SIZE ? 'Not enough gold for more of them.'
          : 'Soldiers go left of the red line or right of the blue line, on free ground.');
      }
    } else if (tool.kind === 'weapon') {
      if (!first && far < 2) return;
      const most = this.limits().weapons;
      const problem = d.weapons.length / 2 >= most ? `${most} weapons is the most in this mission.` : addWeapon(d, tool.id, clampTile(z, MAP_H) * MAP_W + clampTile(x, MAP_W));
      if (!problem) {
        this.commit();
        this.sound.place();
        this.changed();
      } else if (first) this.toast(problem);
    }
    drag.lx = x;
    drag.lz = z;
  }

  /** How many of the wanted soldiers there is still room and gold for. */
  private affordable(d: Draft, unit: number, amount: number): number {
    const most = this.limits();
    const u = usageOf(d);
    const left = Math.min(amount, most.soldiers - u.soldiers, (most.gold - u.gold) / UNITS[unit].price);
    return Math.max(0, Math.floor(left / SQUAD_SIZE) * SQUAD_SIZE);
  }

  private build(id: number, tiles: number[]) {
    const d = this.draft();
    if (!tiles.some((t) => d.struct[t] !== id && canBuild(d, id, t))) return;
    const enough = addStructs(d, id, tiles, this.limits().build);
    this.commit();
    this.sound.place();
    if (!enough) this.toast('Not enough building points for all of that.');
    this.changed();
  }

  private brushTiles(x0: number, z0: number, x1: number, z1: number): number[] {
    const out = new Set<number>();
    const size = this.state.brush;
    const back = Math.floor((size - 1) / 2);
    for (const [x, y] of lineTiles(Math.floor(x0), Math.floor(z0), Math.floor(x1), Math.floor(z1))) {
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          const tx = x + dx - back;
          const ty = y + dy - back;
          if (tx >= 0 && ty >= 0 && tx < MAP_W && ty < MAP_H) out.add(ty * MAP_W + tx);
        }
      }
    }
    return [...out];
  }

  private shapeTiles(ax: number, az: number, bx: number, bz: number): number[] {
    const { shape } = this.state;
    if (shape === 'line') return this.brushTiles(ax, az, bx, bz);
    return this.boxTiles(ax, az, bx, bz, shape === 'rect');
  }

  private boxTiles(ax: number, az: number, bx: number, bz: number, hollow: boolean): number[] {
    const x0 = clampTile(Math.min(ax, bx), MAP_W);
    const x1 = clampTile(Math.max(ax, bx), MAP_W);
    const y0 = clampTile(Math.min(az, bz), MAP_H);
    const y1 = clampTile(Math.max(az, bz), MAP_H);
    const out: number[] = [];
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!hollow || x === x0 || x === x1 || y === y0 || y === y1) out.push(y * MAP_W + x);
      }
    }
    return out;
  }

  // ---------- Marks on the ground ----------
  private tilesOf(d: Draft, p: Picked): number[] {
    return [...new Set([...p.squads.map((i) => d.squads[i + 1]), ...p.weapons.map((i) => d.weapons[i + 1])])];
  }

  /** What is picked, and what a click would do right now. */
  private preview() {
    const { stage, mouse, drag, picked } = this;
    if (!stage || !this.planning) return;
    const { tool, shape, amount, brush, side, grab } = this.state;
    const d = this.draft();
    const patches: Patch[] = [];
    let ring: Ring | null = null;
    let cursor = tool.kind === 'move' ? '' : 'crosshair';
    const spot = mouse && this.spotAt(mouse.x, mouse.y);

    if (drag?.kind === 'carry' && picked) {
      cursor = 'grabbing';
      if (!drag.dx && !drag.dz) patches.push({ tiles: this.tilesOf(d, picked), color: GOLD });
      else if (drag.to) patches.push({ tiles: [...new Set([...drag.to.squads, ...drag.to.weapons])], color: GOOD });
      else {
        const tiles: number[] = [];
        for (const t of this.tilesOf(d, picked)) {
          const x = (t % MAP_W) + drag.dx;
          const z = ((t / MAP_W) | 0) + drag.dz;
          if (x >= 0 && z >= 0 && x < MAP_W && z < MAP_H) tiles.push(z * MAP_W + x);
        }
        patches.push({ tiles, color: BAD });
      }
    } else if (picked) patches.push({ tiles: this.tilesOf(d, picked), color: GOLD });

    if (drag?.kind === 'box' && spot) {
      patches.push({ tiles: this.boxTiles(drag.sx, drag.sz, spot.x, spot.z, false), color: HOVER });
    } else if (spot && tool.kind === 'move' && !drag && spot.troop) {
      // Shows which group a click would pick up.
      cursor = 'grab';
      const role = ownerOf(spot.x);
      const under = role && this.mine(role) && pickAt(this.draft(role), spot.tile, grab);
      const mine = picked && role === side ? new Set(this.tilesOf(d, picked)) : null;
      if (under && !mine?.has(spot.tile)) patches.push({ tiles: this.tilesOf(this.draft(role), under), color: HOVER });
    } else if (spot && tool.kind === 'erase') {
      ring = { x: spot.x, z: spot.z, r: brush + 0.2, color: 0xffffff };
    } else if (spot && tool.kind === 'struct') {
      const tiles = shape !== 'brush' && drag?.kind === 'paint' ? this.shapeTiles(drag.sx, drag.sz, spot.x, spot.z) : this.brushTiles(spot.x, spot.z, spot.x, spot.z);
      const castleSide = this.draft('defender');
      patches.push({ tiles: tiles.filter((t) => canBuild(castleSide, tool.id, t)), color: GOOD }, { tiles: tiles.filter((t) => !canBuild(castleSide, tool.id, t)), color: BAD });
    } else if (spot && (tool.kind === 'squad' || tool.kind === 'weapon')) {
      const owner = ownerOf(spot.x);
      const to = owner && fits(tool, owner) && this.mine(owner) ? this.draft(owner) : d;
      if (tool.kind === 'squad') {
        const tiles = owner ? squadTiles(to, tool.id, spot.x, spot.z, this.affordable(to, tool.id, amount)) : [];
        patches.push(tiles.length ? { tiles, color: GOOD } : { tiles: [spot.tile], color: BAD });
      } else {
        patches.push({ tiles: [spot.tile], color: canMount(to, tool.id, spot.tile) ? GOOD : BAD });
        const { range } = UNITS[tool.id];
        if (range) {
          const s = to.struct[spot.tile];
          const high = to.role === 'defender' && range > 10 && BLOCKS[s] ? (s === S.TOWER ? 6 : 3) : 0;
          ring = { x: Math.floor(spot.x) + 0.5, z: Math.floor(spot.z) + 0.5, r: range + high, color: 0xfff0cd };
        }
      }
    }
    if (this.canvas) this.canvas.style.cursor = cursor;
    stage.mark(patches, ring);
  }
}

/** The five kinds of soldier, for "change to" buttons. */
export const KINDS = [U.VIKING, U.ELF, U.SPARTAN, U.ROMAN, U.BARBARIAN];
