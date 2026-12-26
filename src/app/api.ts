// Saving and loading. When the server can't be reached everything still works from this browser's storage.
import { checkBlueprint, type Blueprint } from '../sim/blueprint';
import type { BattleResult } from '../sim/engine';

export interface SavedBattle {
  defender: Blueprint;
  attacker: Blueprint;
  seed: number;
  strict: boolean;
  /** Only when the castle did not have to hold for the usual ten minutes. */
  seconds?: number;
  version: number;
  winner: string;
}

/** An answer the server gave on purpose, such as "too many soldiers". Not a reason to fall back. */
class Refused extends Error {}

async function call(path: string, body?: unknown): Promise<unknown> {
  const res = await fetch(path, body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.headers.get('content-type')?.includes('json')) throw new Error('No API here.');
  const data = (await res.json()) as { error?: string };
  if (res.ok) return data;
  if (res.status < 500) throw new Refused(data.error ?? 'The server refused that.');
  throw new Error(data.error);
}

const LOCAL = 'local-';
const KEY = 'bastion.save.';

function keep(value: unknown): string {
  const id = LOCAL + Math.random().toString(36).slice(2, 10);
  const mine = Object.keys(localStorage).filter((k) => k.startsWith(KEY));
  // Room for the newest 40.
  mine.map((k) => ({ k, at: (JSON.parse(localStorage.getItem(k) ?? '{}') as { at?: number }).at ?? 0 }))
    .sort((a, b) => b.at - a.at).slice(39).forEach(({ k }) => localStorage.removeItem(k));
  localStorage.setItem(KEY + id, JSON.stringify({ at: Date.now(), value }));
  return id;
}

function kept(id: string): unknown {
  const text = localStorage.getItem(KEY + id);
  if (!text) throw new Error('That was saved in another browser, so it cannot be opened here.');
  return (JSON.parse(text) as { value: unknown }).value;
}

export interface Saved {
  id: string;
  local: boolean;
}

export async function saveBlueprint(bp: Blueprint): Promise<Saved> {
  try {
    const { id } = (await call('/api/blueprints', bp)) as { id: string };
    return { id, local: false };
  } catch (err) {
    if (err instanceof Refused) throw err;
    return { id: keep(bp), local: true };
  }
}

export async function loadBlueprint(id: string): Promise<Blueprint> {
  const raw = id.startsWith(LOCAL) ? kept(id) : await call(`/api/blueprints/${encodeURIComponent(id)}`);
  const check = checkBlueprint(raw);
  if (!check.ok) throw new Error(check.error);
  return check.bp;
}

export async function saveBattle(b: SavedBattle, result: BattleResult): Promise<Saved> {
  try {
    const [d, a] = await Promise.all([call('/api/blueprints', b.defender), call('/api/blueprints', b.attacker)]) as { id: string }[];
    const { id } = (await call('/api/battles', {
      defenderId: d.id, attackerId: a.id, seed: b.seed, strict: b.strict, version: b.version, winner: b.winner,
      stats: { length: b.seconds, seconds: result.seconds, left: result.left, wallsDestroyed: result.wallsDestroyed },
    })) as { id: string };
    return { id, local: false };
  } catch (err) {
    if (err instanceof Refused) throw err;
    return { id: keep(b), local: true };
  }
}

export async function loadBattle(id: string): Promise<SavedBattle> {
  const raw = (id.startsWith(LOCAL) ? kept(id) : await call(`/api/battles/${encodeURIComponent(id)}`)) as SavedBattle;
  const d = checkBlueprint(raw.defender);
  const a = checkBlueprint(raw.attacker);
  if (!d.ok) throw new Error(d.error);
  if (!a.ok) throw new Error(a.error);
  const seconds = Number.isInteger(raw.seconds) ? Math.min(3600, Math.max(30, raw.seconds!)) : undefined;
  return { seconds, defender: d.bp, attacker: a.bp, seed: raw.seed >>> 0, strict: raw.strict !== false, version: raw.version, winner: raw.winner };
}
