// Runs the battle away from the page, so drawing never waits for it.
import { Sim, type BattleResult, type BattleSetup, type Snapshot } from '../sim/engine';
import { HZ } from '../sim/config';

export type ToSim =
  | { t: 'start'; setup: BattleSetup; speed: number }
  | { t: 'speed'; speed: number }
  | { t: 'stop' };

export type FromSim =
  | { t: 'init'; types: Uint8Array; sides: Uint8Array; ground: Uint8Array; struct: Uint8Array; first: Snapshot }
  | { t: 'snap'; snap: Snapshot; ms: number }
  | { t: 'end'; result: BattleResult }
  | { t: 'error'; message: string };

const post = (msg: FromSim, give: Transferable[] = []) =>
  (self as unknown as { postMessage(m: unknown, t: Transferable[]): void }).postMessage(msg, give);
const buffers = (s: Snapshot): Transferable[] => [s.ents.buffer, s.shots.buffer, s.tiles.buffer, s.events.buffer];

const FRAME = 1000 / HZ;
let sim: Sim | null = null;
let speed = 1;
let owed = 0;
let last = 0;

self.onmessage = (e: MessageEvent<ToSim>) => {
  const m = e.data;
  if (m.t === 'stop') sim = null;
  else if (m.t === 'speed') speed = m.speed;
  else {
    try {
      sim = new Sim(m.setup);
      speed = m.speed;
      owed = 0;
      last = performance.now();
      const first = sim.snapshot();
      post({ t: 'init', types: sim.type.slice(), sides: sim.side.slice(), ground: sim.ground.slice(), struct: sim.struct.slice(), first }, buffers(first));
    } catch (err) {
      sim = null;
      post({ t: 'error', message: String(err) });
    }
  }
};

setInterval(() => {
  const now = performance.now();
  const passed = Math.min(250, now - last);
  last = now;
  if (!sim || sim.over || speed === 0) return;
  owed += (passed / FRAME) * speed;
  const begin = performance.now();
  let ran = 0;
  try {
    // Behind on a slow computer? Drop time instead of piling it up.
    while (owed >= 1 && !sim.over && performance.now() - begin < 45) {
      sim.step();
      owed--;
      ran++;
    }
  } catch (err) {
    sim = null;
    post({ t: 'error', message: String(err) });
    return;
  }
  if (owed > speed * 4) owed = 0;
  if (!ran) return;
  const snap = sim.snapshot();
  post({ t: 'snap', snap, ms: (performance.now() - begin) / ran }, buffers(snap));
  if (sim.over) post({ t: 'end', result: sim.result() });
}, FRAME);
