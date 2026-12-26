import './styles.css';
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { GOLD_LIMIT, MAPS, ORDERS, SOLDIERS, SOLDIER_LIMIT, STRUCTS, UNITS, sourceName, weaponsFor, type MapId, type Role } from '../sim/config';
import { MISSIONS, type Mission } from '../sim/missions';
import { ARMIES, CASTLES, type ArmyId, type CastleId } from '../sim/presets';
import type { Hud, View } from '../three/stage';
import { TEAM_CSS, emblem } from '../three/textures';
import { SKIES, TIMES, type Sky, type Time } from '../three/weather';
import { Game, KINDS, type Shape, type State, type Tool } from './game';

const game = new Game();
const num = (n: number) => n.toLocaleString('en-US');
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const css = (c: readonly number[]) => `rgb(${c.join(' ')})`;
const ROLES: Role[] = ['defender', 'attacker'];
const TEAMS = ['Defenders', 'Attackers'];

export function App() {
  const s = useSyncExternalStore(game.subscribe, game.get);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [broken, setBroken] = useState('');

  useEffect(() => {
    let stop: (() => void) | null = null;
    // Let the page show "Building…" first: making the land takes a moment.
    const wait = setTimeout(() => {
      try {
        stop = game.attach(canvas.current!);
      } catch (err) {
        setBroken(err instanceof Error ? err.message : String(err));
      }
    }, 60);
    return () => {
      clearTimeout(wait);
      stop?.();
    };
  }, []);

  const wrong = broken || s.hud?.broken;
  const hud = s.hud && s.hud.phase !== 'loading' ? s.hud : null;
  return (
    <div className="app">
      <canvas ref={canvas} aria-label="Battlefield" />
      {!hud && !wrong && <div className="cover">Building the battlefield…</div>}
      {wrong && <div className="cover"><b>Something in the 3D view did not start.</b><pre>{wrong}</pre></div>}
      {hud && (hud.phase === 'plan' ? <Planning s={s} hud={hud} /> : <Fighting s={s} hud={hud} />)}
      {s.dialog === 'share' && <ShareDialog s={s} />}
      {s.dialog === 'load' && <LoadDialog s={s} />}
      {s.dialog === 'help' && <HelpDialog />}
      {s.dialog === 'missions' && <MissionsDialog s={s} />}
    </div>
  );
}

// ---------- Small pieces ----------
/** The same sign as on the flags. */
function Sign({ type }: { type: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext('2d');
    if (!c) return;
    c.setTransform(0.64, 0, 0, 0.64, 0, 0);
    c.clearRect(0, 0, 100, 100);
    emblem(c, type);
  }, [type]);
  return <canvas className="sign" ref={ref} width={64} height={64} aria-hidden />;
}

const Bar = ({ side, count, of, limit }: { side: number; count: number; of: number; limit?: boolean }) => (
  <div className={`army side${side}`} style={{ '--team': TEAM_CSS[side], '--fill': `${of ? Math.min(100, (count / of) * 100) : 0}%` } as CSSProperties}>
    <span>{TEAMS[side]}</span>
    <b>{num(count)}{limit && <small> / {num(of)}</small>}</b>
    <i />
  </div>
);

function Seg<T extends string | number>({ name, options, value, pick }: { name: string; options: [T, string][]; value: T; pick: (v: T) => void }) {
  return (
    <div className="seg wide" role="group" aria-label={name}>
      {options.map(([v, label]) => <button key={v} aria-pressed={value === v} onClick={() => pick(v)}>{label}</button>)}
    </div>
  );
}

const Views = ({ list }: { list: [View, string][] }) => (
  <>{list.map(([v, label]) => <button key={v} onClick={() => game.view?.look(v)}>{label}</button>)}</>
);

/** Time of day and weather. In a mission they are part of the mission. */
const Look = ({ s }: { s: State }) => (
  <>
    <select aria-label="Time of day" value={s.time} onChange={(e) => game.setLook(e.target.value as Time, s.sky)}>
      {TIMES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
    <select aria-label="Weather" value={s.sky} onChange={(e) => game.setLook(s.time, e.target.value as Sky)}>
      {SKIES.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </select>
  </>
);

/** Something used up out of a limit. Red when it is over. */
const Meter = ({ name, n, of }: { name: string; n: number; of: number }) => (
  <div className={n > of ? 'meter overdrawn' : 'meter'}><span>{name}</span><b>{num(n)}{of !== Infinity && <small> / {num(of)}</small>}</b></div>
);

const Stars = ({ n }: { n: number }) => <span className="stars" role="img" aria-label={`${n} of 3 stars`}>{'★'.repeat(n)}<i>{'★'.repeat(3 - n)}</i></span>;

const Extras = ({ s, hud }: { s: State; hud: Hud }) => (
  <>
    <button onClick={() => game.view?.setHigh(!hud.high)}>{hud.high ? 'Quality: high' : 'Quality: low'}</button>
    <button onClick={() => game.setMuted(!s.muted)}>{s.muted ? 'Sound off' : 'Sound on'}</button>
    <span className="fps">{hud.fps} FPS</span>
  </>
);

// ---------- Before the battle ----------
function Planning({ s, hud }: { s: State; hud: Hud }) {
  const most = game.limits();
  const { mission } = s;
  const cap = (role: Role) => (!mission ? SOLDIER_LIMIT : mission.role === role ? mission.soldiers : s.usage[role].soldiers);
  const used = s.usage[s.side];
  return (
    <div className="over">
      <Palette s={s} />
      <div className="mid">
        <header className="top">
          <div className="bars">
            <Bar side={0} count={s.usage.defender.soldiers} of={cap('defender')} limit />
            <div className="meters">
              {most.gold !== Infinity && <Meter name="Gold" n={used.gold} of={most.gold} />}
              {s.side === 'defender' && <Meter name="Building points" n={used.build} of={most.build} />}
              {mission && <Meter name="Weapons" n={used.weapons.reduce((a, b) => a + b, 0)} of={most.weapons} />}
            </div>
            <Bar side={1} count={s.usage.attacker.soldiers} of={cap('attacker')} limit />
          </div>
          <div className="tools">
            {!mission && (
              <>
                <select aria-label="Map" title={MAPS.find((m) => m.id === s.map)?.note} value={s.map} onChange={(e) => game.setMap(e.target.value as MapId)}>
                  {MAPS.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <Look s={s} />
              </>
            )}
            <button onClick={() => game.setDialog('missions')}>Missions</button>
            <button onClick={() => game.setDialog('share')}>Share</button>
            <button onClick={() => game.setDialog('load')}>Load</button>
            <button aria-label="How to play" onClick={() => game.setDialog('help')}>?</button>
          </div>
        </header>
        <span className="gap" />
        {s.toast && <div className="toast" role="status">{s.toast}</div>}
        <footer className="bar">
          <button className="main" onClick={() => game.startBattle()}>Start battle</button>
          <div className="seg" role="group" aria-label="Look at"><Views list={[['field', 'Whole field'], ['castle', 'Castle'], ['army', 'Army']]} /></div>
          <Extras s={s} hud={hud} />
        </footer>
        <p className="keys">Drag troops to move them. Shift-drag picks a box. Drag the ground or use WASD to move, Q and E to turn, scroll to zoom.</p>
      </div>
    </div>
  );
}

const same = (a: Tool, b: Tool) => a.kind === b.kind && ('id' in a ? a.id : 0) === ('id' in b ? b.id : 0);
const STRUCT_COLORS: Record<number, string> = { 1: '#8a5f36', 2: '#7a7f86', 3: '#6b4526', 4: '#a2a5a9', 5: '#1f4a70', 6: '#a87c4d', 9: '#c0b394', 10: '#15110d', 11: '#6e4a28', 12: '#c08a4c' };

function Palette({ s }: { s: State }) {
  const { side, usage, tool } = s;
  const pick = (t: Tool, name: string, note: string, right: ReactNode, icon: ReactNode, off = false) => (
    <button key={name} className="tool" aria-pressed={same(tool, t)} disabled={off} title={note} onClick={() => game.setTool(t)}>
      {icon}
      <span>{name}</span>
      <small>{right}</small>
    </button>
  );
  const chosen = tool.kind === 'struct' ? STRUCTS.find((x) => x.id === tool.id) : 'id' in tool ? UNITS[tool.id] : null;
  const ready = side === 'defender' ? CASTLES : ARMIES;

  return (
    <aside className="side">
      {s.mission
        ? <Brief m={s.mission} best={s.stars[s.mission.id] ?? 0} />
        : <Seg name="Side" options={[['defender', 'Defenders'], ['attacker', 'Attackers']]} value={side} pick={(v) => game.setSide(v)} />}
      <div className="row">
        <button className="slim" aria-pressed={tool.kind === 'move'} onClick={() => game.setTool({ kind: 'move' })}>Move</button>
        <button className="slim" aria-pressed={tool.kind === 'erase'} onClick={() => game.setTool({ kind: 'erase' })}>Erase</button>
        <button className="slim" disabled={!s.canUndo} onClick={() => game.undoLast()}>Undo</button>
      </div>

      <p className="note">
        {chosen ? chosen.note : tool.kind === 'erase' ? 'Drag over troops or walls to remove them.' : 'Click troops to pick them up, then drag them to a new place.'}
      </p>
      {tool.kind === 'move' && <Seg name="How many to pick up" options={[[10, '10'], [100, '100'], [500, '500'], [Infinity, 'Whole group']]} value={s.grab} pick={(v) => game.setGrab(v)} />}
      {tool.kind === 'struct' && <Seg<Shape> name="How to build" options={[['brush', 'Brush'], ['line', 'Line'], ['rect', 'Outline'], ['fill', 'Fill']]} value={s.shape} pick={(v) => game.setShape(v)} />}
      {(tool.kind === 'erase' || (tool.kind === 'struct' && (s.shape === 'brush' || s.shape === 'line'))) && (
        <Seg name="Size" options={[[1, '1'], [2, '2'], [3, '3'], [6, '6']]} value={s.brush} pick={(v) => game.setBrush(v)} />
      )}
      {tool.kind === 'squad' && <Seg name="Soldiers per click" options={[[10, '10'], [100, '100'], [500, '500'], [1000, '1,000']]} value={s.amount} pick={(v) => game.setAmount(v)} />}

      {s.picked && <Chosen kinds={s.picked} side={side} order={s.order} />}

      <section>
        <h2>Add soldiers</h2>
        {SOLDIERS.map((u) => pick({ kind: 'squad', id: u.id }, u.name, u.note, <>{(s.prices || s.mission) && <em>{u.price} gold</em>}{num(usage[side].kinds[u.id])}</>, <Sign type={u.id} />))}
      </section>
      {side === 'defender' && (
        <section>
          <h2>Build</h2>
          {STRUCTS.map((x) => pick({ kind: 'struct', id: x.id }, x.name, x.note, `${x.cost} pt${x.cost > 1 ? 's' : ''}`, <i style={{ background: STRUCT_COLORS[x.id] }} />))}
        </section>
      )}
      <section>
        <h2>Add weapons</h2>
        {weaponsFor(side).map((u) => {
          const t: Tool = { kind: 'weapon', id: u.id };
          const n = usage[side].weapons[u.id];
          return pick(t, u.name, u.note, `${n} / ${u.cap}`, <i style={{ background: css(u.color) }} />, n >= u.cap && !same(tool, t));
        })}
      </section>
      <section>
        <h2>{side === 'defender' ? 'Start from a castle' : 'Start from an army'}</h2>
        <div className="chips">
          {ready.map((p) => <button key={p.id} aria-pressed={s.names[side] === p.name} onClick={() => game.usePreset(side, p.id as CastleId | ArmyId)}>{p.name}</button>)}
          <button onClick={() => game.clear(side)}>Empty</button>
        </div>
      </section>
      <label className="switch">
        <input type="checkbox" checked={s.strict} onChange={(e) => game.setStrict(e.target.checked)} />
        <span><b>Strict wall blocking</b><small>{s.strict ? 'Walls stop every shot from below.' : 'Trebuchets can shoot over wood walls.'}</small></span>
      </label>
      {!s.mission && (
        <label className="switch">
          <input type="checkbox" checked={s.prices} onChange={(e) => game.setPrices(e.target.checked)} />
          <span><b>Soldiers cost gold</b><small>{s.prices ? `Each side may spend ${num(GOLD_LIMIT)}.` : 'Any mix of soldiers is fine.'}</small></span>
        </label>
      )}
    </aside>
  );
}

/** The mission being played: what to do and what to earn. */
const Brief = ({ m, best }: { m: Mission; best: number }) => (
  <section className="brief">
    <header><h1>{m.name}</h1><Stars n={best} /></header>
    <p>{m.text}</p>
    <ul>{m.stars.map((x) => <li key={x.text}>{x.text}</li>)}</ul>
    <button onClick={() => game.leaveMission()}>Leave the mission</button>
  </section>
);

/** The troops picked up with the Move tool. */
function Chosen({ kinds, side, order }: { kinds: number[]; side: Role; order: number }) {
  const list = kinds.map((n, id) => ({ n, id })).filter((k) => k.n);
  const soldiers = list.some((k) => UNITS[k.id].soldier);
  return (
    <section className="chosen">
      <h2>Picked</h2>
      {list.map((k) => <p key={k.id}><span>{UNITS[k.id].name}</span><b>{num(k.n)}</b></p>)}
      {soldiers && (
        <>
          <h2>Their order</h2>
          <div className="orders">
            {ORDERS[side].map((o) => <button key={o.id} title={o.note} aria-pressed={order === o.id} onClick={() => game.giveOrder(o.id)}>{o.name}</button>)}
          </div>
          <p className="note">{ORDERS[side].find((o) => o.id === order)?.note ?? 'They have different orders.'}</p>
          <h2>Change them to</h2>
          <div className="signs">
            {KINDS.map((id) => <button key={id} title={UNITS[id].name} aria-label={UNITS[id].name} disabled={list.length === 1 && list[0].id === id} onClick={() => game.turnPicked(id)}><Sign type={id} /></button>)}
          </div>
        </>
      )}
      <div className="row">
        <button className="slim" onClick={() => game.removePicked()}>Remove</button>
        <button className="slim" onClick={() => game.letPickedGo()}>Let go</button>
      </div>
    </section>
  );
}

// ---------- The battle ----------
function Fighting({ s, hud }: { s: State; hud: Hud }) {
  const [who, setWho] = useState(true);
  const over = hud.phase === 'over';
  if (s.clean && !over) return <button className="back" onClick={() => game.setClean(false)}>Show the buttons (H)</button>;
  return (
    <div className="over">
      {who && (
        <aside className="side who">
          <header><h2>Who is who</h2><button aria-label="Hide" onClick={() => setWho(false)}>✕</button></header>
          {SOLDIERS.map((u) => (
            <button key={u.id} className="tool" title="Fly to them" onClick={() => game.view?.visit(u.id)}>
              <Sign type={u.id} />
              <span><b>{u.name}</b><small>{u.note}</small></span>
            </button>
          ))}
          <p className="note">Blue defends, red attacks. Click one to fly to them.</p>
        </aside>
      )}
      <div className="mid">
        <header className="top">
          <div className="bars">
            <Bar side={0} count={hud.count[0]} of={hud.start[0]} />
            <div className="time">
              <b>{clock(Math.max(0, hud.length - hud.seconds))}</b>
              {hud.capture > 0 && !over && <span>Keep {Math.round(hud.capture * 100)}% taken</span>}
            </div>
            <Bar side={1} count={hud.count[1]} of={hud.start[1]} />
          </div>
        </header>
        {hud.alert && <div className="alert" role="status">{hud.alert}</div>}
        <span className="gap" />
        {s.toast && <div className="toast" role="status">{s.toast}</div>}
        <footer className="bar">
          <button className="main" onClick={() => game.toPlans()}>Back to plans</button>
          {over
            ? <button onClick={() => (s.closed ? game.close(false) : game.again(false))}>{s.closed ? 'Show the result' : 'Fight again'}</button>
            : (
              <div className="seg" role="group" aria-label="Speed">
                {([[0, 'Pause'], [0.25, '¼x'], [0.5, '½x'], [1, '1x'], [2, '2x'], [4, '4x']] as const).map(([v, label]) => (
                  <button key={v} aria-pressed={hud.speed === v} onClick={() => game.view?.setSpeed(v)}>{label}</button>
                ))}
              </div>
            )}
          <div className="seg" role="group" aria-label="Camera">
            <button aria-pressed={hud.auto} onClick={() => game.view?.setAuto()}>Auto camera</button>
            <Views list={[['field', 'Whole field'], ['walls', 'Walls'], ['fight', 'The fight']]} />
          </div>
          {!game.counted && <Look s={s} />}
          <button aria-pressed={hud.filming} onClick={() => game.film()}>{hud.filming ? 'Stop and save video' : 'Record video'}</button>
          {!over && <button onClick={() => game.setClean(true)}>Hide buttons (H)</button>}
          {!who && <button onClick={() => setWho(true)}>Who is who</button>}
          <Extras s={s} hud={hud} />
        </footer>
        <p className="keys">Drag to move, right-drag or Ctrl-drag to turn, scroll to zoom. WASD flies, Q and E turn, space pauses.</p>
      </div>
      {over && hud.result && !s.closed && <Result s={s} r={hud.result} />}
    </div>
  );
}

function Result({ s, r }: { s: State; r: NonNullable<Hud['result']> }) {
  const mission = game.counted;
  const won = mission !== null && r.winner === mission.role;
  return (
    <section className="end" role="dialog" aria-label="Result">
      <h1>{r.winner === 'defender' ? 'The castle held' : 'The castle fell'}</h1>
      <p>{r.reason} It took {clock(r.seconds)}.</p>
      {mission && (
        <div className="earned">
          <h2>{mission.name}</h2>
          {won
            ? <ul>{mission.stars.map((x) => <li key={x.text} className={x.ok(r) ? 'yes' : ''}>{x.text}</li>)}</ul>
            : <p>No stars this time. Change your plan and try again.</p>}
        </div>
      )}
      <div className="split">
        {([0, 1] as const).map((side) => (
          <div key={side}>
            <h2>{TEAMS[side]}</h2>
            <p><b>{num(r.left[side])}</b> of {num(r.start[side])} left, {r.weaponsLost[side]} weapons lost</p>
            <table>
              <tbody>
                {r.kills[side].map((n, id) => ({ n, id })).filter((k) => k.n).sort((a, b) => b.n - a.n).slice(0, 6)
                  .map((k) => <tr key={k.id}><td>{sourceName(k.id)}</td><td>{num(k.n)} kills</td></tr>)}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <p>Walls destroyed: <b>{r.wallsDestroyed}</b>. Bridges destroyed: <b>{r.bridgesDestroyed}</b>.</p>
      {s.link && <LinkRow s={s} />}
      <div className="row">
        <button className="main" onClick={() => game.toPlans()}>Back to plans</button>
        <button onClick={() => game.again(false)}>Fight again</button>
        <button onClick={() => game.again(true)}>Watch it again</button>
        {!s.link && <button disabled={s.busy} onClick={() => game.shareReplay()}>{s.busy ? 'Saving…' : 'Get a replay link'}</button>}
        <button onClick={() => game.close(true)}>Look around</button>
      </div>
    </section>
  );
}

// ---------- Windows ----------
function Window({ title, children }: { title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); game.setDialog(null); }}>
      <header><h1>{title}</h1><button aria-label="Close" onClick={() => game.setDialog(null)}>✕</button></header>
      {children}
    </dialog>
  );
}

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button onClick={() => navigator.clipboard.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }, () => game.toast('Select the text and copy it yourself.'))}>
      {done ? 'Copied' : label}
    </button>
  );
}

const LinkRow = ({ s }: { s: State }) => (
  <>
    <div className="row"><input readOnly value={s.link} aria-label="Link" onFocus={(e) => e.target.select()} /><Copy text={s.link} label="Copy link" /></div>
    {s.linkLocal && <p className="note">The server could not be reached, so this link only works in this browser.</p>}
  </>
);

function ShareDialog({ s }: { s: State }) {
  const [role, setRole] = useState<Role>(s.side);
  const json = game.json(role);
  return (
    <Window title="Share a plan">
      <Seg name="What to share" options={ROLES.map((r) => [r, r === 'defender' ? 'The castle' : 'The army'])} value={role} pick={(r) => { setRole(r); game.setDialog('share'); }} />
      <label className="field-row">Name<input value={s.names[role]} maxLength={60} onChange={(e) => game.rename(role, e.target.value)} /></label>
      {s.link ? <LinkRow s={s} /> : <button className="main" disabled={s.busy} onClick={() => game.share(role)}>{s.busy ? 'Saving…' : 'Save and get a link'}</button>}
      <label className="field-row">Or copy it as text<textarea readOnly rows={4} value={json} onFocus={(e) => e.target.select()} /></label>
      <Copy text={json} label="Copy text" />
    </Window>
  );
}

function MissionsDialog({ s }: { s: State }) {
  const total = MISSIONS.reduce((n, m) => n + (s.stars[m.id] ?? 0), 0);
  return (
    <Window title="Missions">
      <p className="note">You get a set number of soldiers, gold and weapons, and the enemy is already there. {total} of {MISSIONS.length * 3} stars so far.</p>
      <div className="missions">
        {MISSIONS.map((m) => (
          <button key={m.id} aria-pressed={s.mission?.id === m.id} onClick={() => game.startMission(m)}>
            <span><b>{m.name}</b><Stars n={s.stars[m.id] ?? 0} /></span>
            <small>{m.role === 'defender' ? 'Defend' : 'Attack'} with {num(m.soldiers)}. {m.text}</small>
          </button>
        ))}
      </div>
    </Window>
  );
}

function LoadDialog({ s }: { s: State }) {
  const [text, setText] = useState('');
  return (
    <Window title="Load a plan">
      <label className="field-row">Link, ID or copied text<textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} autoFocus /></label>
      <button className="main" disabled={s.busy || !text.trim()} onClick={() => game.load(text)}>Load</button>
      <p className="note">It replaces your castle or your army, whichever it is. Undo brings yours back. A replay link plays the battle right away.</p>
    </Window>
  );
}

const HelpDialog = () => (
  <Window title="How to play">
    <ul>
      <li>Set up the castle and the army, up to {num(SOLDIER_LIMIT)} soldiers each, then press <b>Start battle</b>.</li>
      <li>The attackers win by holding the gold ring round the keep for ten seconds, or by beating every defender.</li>
      <li>The castle wins by lasting until the clock runs out, or by beating every attacker.</li>
      <li>Walls stop shots. Archers and weapons on a wall or tower can shoot out over it.</li>
      <li>Rivers, ponds and moats need a bridge. Fords can be walked, slowly.</li>
      <li>From high ground archers shoot further and soldiers hit harder. Walking uphill is slow.</li>
      <li>Squads that lose too many men run away for a while, then come back. Spartans are the steadiest, Elves the least. Troops on walls never run.</li>
    </ul>
    <h2>Soldiers and orders</h2>
    <ul>
      <li>Soldiers cost gold, so 10,000 of the best is too much. You can turn prices off at the bottom of the side panel.</li>
      <li>Pick troops up and give them an order: wait, go round the north or south, attack after a breach, hold their spot, or charge out.</li>
    </ul>
    <h2>Traps and the drawbridge</h2>
    <ul>
      <li>Tar slows attackers down, and your arrows set it on fire while they stand in it. It burns once.</li>
      <li>Barricades slow attackers and stop a charge. A drawbridge goes up when enemies come near, until they hack it loose.</li>
    </ul>
    <h2>Watching</h2>
    <ul>
      <li>H hides the buttons during a battle. ¼x and ½x are slow motion.</li>
      <li>Record video saves what you see, with sound, without the buttons.</li>
    </ul>
    <h2>Moving troops</h2>
    <ul>
      <li>Click a group to pick it up, then drag it. Green shows where they will stand, red means there is no room.</li>
      <li>Shift-drag picks everyone in a box. Delete removes them, Escape lets go.</li>
      <li>Attackers stay left of the red line, defenders right of the blue one.</li>
      <li>⌘Z undoes.</li>
    </ul>
    <h2>Camera</h2>
    <ul>
      <li>Drag the ground or use WASD to move. Hold space to drag while placing or building.</li>
      <li>Right-drag, Ctrl-drag, or Q and E to turn. Scroll to zoom.</li>
    </ul>
  </Window>
);
