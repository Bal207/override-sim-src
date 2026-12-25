// Passes messages between a running match and the people in it, wherever the match runs.
import type { Field, FieldEvents, Player } from './lobby.ts';
import { WAIT } from './lobby.ts';
import type { FromField, ToField } from './field-run.ts';

/** How a match reaches a player. `whole` tells whether the frame stands on its own. */
export interface Out { text(p: Player, text: string): void; /** `false` when the player's line is too slow and the frame was left out */ frame(p: Player, f: Uint8Array): boolean; /** whether the line can take more now */ open(p: Player): boolean }
/** The thread of a match, seen from outside. */
export interface Runs { send(m: ToField): void; stop(): void }
/** A match that says nothing for this long, in ms, has hung. */
const STUCK = 30000;
/** `start` opens the thread and tells what it says and why it ended. `whole`: every picture that arrives stands on its own. */
export function relay(start: (hear: (m: FromField) => void, fail: (why: string) => void) => Runs, sitting: (Player | null)[], on: FieldEvents, out: Out, load: (share: number, late: number) => void = () => {}, whole = false): Field {
  const send = (m: ToField) => w.send(m), seats = [...sitting], fresh = seats.map(() => true), missed = seats.map(() => false); let ended = false, go: ReturnType<typeof setTimeout>, heard = performance.now(); const watch = setInterval(() => { if (performance.now() - heard > STUCK) fail('the simulation stopped answering.'); }, 2000);
  const hear = (m: FromField) => {
    if (ended) return; heard = performance.now();
    if (m.t === 'ready') { on.ready(m.m); go = setTimeout(() => send({ t: 'start' }), WAIT.count * 1000); }
    else if (m.t === 'done') on.done(); else if (m.t === 'load') load(m.share, m.late);
    else if (m.t === 'text') { const p = seats[m.robot]; if (!p?.online || !p.room) return; if (m.status && !out.open(p)) missed[m.robot] = true; else out.text(p, m.text); }
    else { let ask = false; seats.forEach((p, i) => { if (!p?.online || !p.room) return; if (!whole && !out.open(p)) { fresh[i] = true; return; } if (missed[i] && out.open(p)) { missed[i] = false; send({ t: 'greet', robot: i }); } const f = fresh[i] || whole ? m.whole : m.step; if (f) fresh[i] = !out.frame(p, f); if (fresh[i]) ask = true; }); if (ask && !whole) send({ t: 'whole' }); }
  };
  const fail = (why: string) => { if (ended) return; stop(); on.failed(why); }, stop = () => { ended = true; clearTimeout(go); clearInterval(watch); w.stop(); }, w = start(hear, fail);
  return { sit: (robot, p) => { seats[robot] = p; }, input: (robot, m) => send({ t: 'input', robot, m }), hand: (robot, level) => send({ t: 'hand', robot, level }), greet: i => { fresh[i] = true; send({ t: 'greet', robot: i }); }, end: stop };
}
