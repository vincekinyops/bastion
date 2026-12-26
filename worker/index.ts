import { checkBlueprint } from '../src/sim/blueprint';
import { SQUAD_SIZE } from '../src/sim/config';

/** The parts of D1 and the rate limiter used here. */
interface Statement {
  bind(...values: unknown[]): Statement;
  run(): Promise<unknown>;
  first<T>(): Promise<T | null>;
}
interface Env {
  DB: { prepare(sql: string): Statement };
  WRITE_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const MAX_BODY = 64 * 1024;
const fail = (status: number, error: string) => Response.json({ error }, { status });
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');

async function readJson(req: Request): Promise<unknown> {
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return undefined;
  const text = await req.text();
  if (text.length > MAX_BODY) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

async function saveBlueprint(req: Request, env: Env) {
  const check = checkBlueprint(await readJson(req));
  if (!check.ok) return fail(400, check.error);
  const { bp } = check;
  const id = newId();
  await env.DB.prepare('insert into blueprints (id, role, map, name, soldiers, body) values (?, ?, ?, ?, ?, ?)')
    .bind(id, bp.role, bp.map, bp.name, (bp.squads.length / 2) * SQUAD_SIZE, JSON.stringify(bp))
    .run();
  return Response.json({ id });
}

const loadBlueprint = (env: Env, id: string) =>
  env.DB.prepare('select role, map, body from blueprints where id = ?').bind(id).first<{ role: string; map: string; body: string }>();

async function saveBattle(req: Request, env: Env) {
  const b = (await readJson(req)) as Record<string, unknown> | null | undefined;
  if (!b || typeof b !== 'object') return fail(400, 'That is not a battle.');
  const { defenderId, attackerId, seed, strict, version, winner, stats } = b;
  if (typeof defenderId !== 'string' || typeof attackerId !== 'string') return fail(400, 'Both blueprints are needed.');
  if (!Number.isInteger(seed) || (seed as number) < 0 || (seed as number) > 0xffffffff) return fail(400, 'The seed is not valid.');
  if (!Number.isInteger(version)) return fail(400, 'The game version is missing.');
  if (winner !== 'defender' && winner !== 'attacker') return fail(400, 'The winner is missing.');
  const statsText = JSON.stringify(stats ?? {});
  if (statsText.length > 4096) return fail(400, 'The stats are too long.');
  const [d, a] = await Promise.all([loadBlueprint(env, defenderId), loadBlueprint(env, attackerId)]);
  if (d?.role !== 'defender' || a?.role !== 'attacker' || d.map !== a.map) return fail(400, 'Those blueprints do not make a battle.');
  const id = newId();
  await env.DB.prepare(
    'insert into battles (id, defender_id, attacker_id, seed, strict, sim_version, winner, stats) values (?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, defenderId, attackerId, seed, strict === false ? 0 : 1, version, winner, statsText)
    .run();
  return Response.json({ id });
}

async function getBattle(env: Env, id: string) {
  const b = await env.DB.prepare('select defender_id, attacker_id, seed, strict, sim_version, winner, stats from battles where id = ?')
    .bind(id)
    .first<{ defender_id: string; attacker_id: string; seed: number; strict: number; sim_version: number; winner: string; stats: string }>();
  if (!b) return fail(404, 'There is no replay with that link.');
  const [d, a] = await Promise.all([loadBlueprint(env, b.defender_id), loadBlueprint(env, b.attacker_id)]);
  if (!d || !a) return fail(404, 'The blueprints of this replay are gone.');
  return Response.json({
    defender: JSON.parse(d.body), attacker: JSON.parse(a.body),
    seed: b.seed, strict: b.strict === 1, version: b.sim_version, winner: b.winner,
    // Missions can be shorter than the usual ten minutes.
    seconds: (JSON.parse(b.stats) as { length?: number } | null)?.length,
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    try {
      if (req.method === 'POST') {
        const key = req.headers.get('cf-connecting-ip') ?? 'local';
        if (env.WRITE_LIMIT && !(await env.WRITE_LIMIT.limit({ key })).success) return fail(429, 'Too many saves. Try again in a minute.');
        if (pathname === '/api/blueprints') return await saveBlueprint(req, env);
        if (pathname === '/api/battles') return await saveBattle(req, env);
      } else if (req.method === 'GET') {
        const m = pathname.match(/^\/api\/(blueprints|battles)\/([a-z0-9]{4,20})$/);
        if (m?.[1] === 'battles') return await getBattle(env, m[2]);
        if (m) {
          const b = await loadBlueprint(env, m[2]);
          return b ? new Response(b.body, { headers: { 'content-type': 'application/json' } }) : fail(404, 'There is no blueprint with that link.');
        }
      }
      return fail(404, 'Not found.');
    } catch (err) {
      console.error(err);
      return fail(500, 'The server could not do that.');
    }
  },
};
