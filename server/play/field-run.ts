// One match between players, on its own thread. The physics runs here in real time; players only send stick positions.
import type { MainModule } from '@mujoco/mujoco';
import { IN, LOADERS } from '../../src/core/field.ts';
import type { Level } from '../../src/core/ai.ts';
import { Session } from '../../src/core/session.ts';
import { PAUSE, Packer, Teller, type FromServer, type ToServer } from '../../src/net/messages.ts';
import { Picture } from '../../src/worker/picture.ts';
import type { FromWorker, Setup } from '../../src/worker/protocol.ts';

export type ToField = { t: 'start' } | { t: 'input'; robot: number; m: Extract<ToServer, { t: 'pad' | 'load' | 'sleeve' | 'bring' }> } | { t: 'hand'; robot: number; level: Level | null } | { /** one person needs everything told again */ t: 'greet'; robot: number } | { /** somebody needs a whole frame */ t: 'whole' };
export type FromField = { t: 'ready'; m: Extract<FromWorker, { t: 'ready' }> } | { t: 'frame'; step: Uint8Array | null; whole: Uint8Array | null } | { t: 'text'; robot: number; /** may be left out if it is told again in full later */ status: boolean; text: string } | { t: 'done' } | { t: 'load'; share: number; late: number };
/** The thread that a match runs on: a Node worker for the server, a web worker in the browser of whoever made the room. */
export interface Thread { post(m: FromField, tr?: ArrayBuffer[]): void; hear(f: (m: ToField) => void): void }
/** Runs one match and never returns. `always`: every picture is a whole one, for lines that lose some and are thinned out later. */
export async function runField(mj: MainModule, setup: Setup, { post, hear }: Thread, always = false): Promise<never> {
const v = setup.variation, s = new Session(mj, { game: setup.game, kind: setup.kind, objects: setup.objects, seed: setup.seed, jitter: v ? v.objectsMm / 1000 : 0, poseJitter: v ? { inches: v.inches, deg: v.deg } : undefined, fieldCentric: setup.fieldCentric, antiTip: setup.antiTip, practice: 'driver', skipAuton: setup.skipAuton,
  entries: setup.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, driver: r.driver, ai: r.ai, routine: r.routine, autonAi: r.autonAi })) });
const pic = new Picture(s), pack = new Packer(), people = setup.robots.flatMap((r, i) => (r.driver === 'human' ? [i] : [])), tellers = people.map(() => new Teller());
// A tap whose press and release arrive together still counts: `tapped` keeps the press until the physics has seen it.
const heard = setup.robots.map(() => 0), held = setup.robots.map(() => 0), tapped = setup.robots.map(() => 0); let whole = true;
/** Nobody at the sticks has this robot now. In autonomous a held stick still counts, for the moment driver control begins. */
const taken = (i: number) => !!s.brains[i] && s.match.phase === 'driver'; let paused = 0;
const say = (robot: number, m: FromServer) => post({ t: 'text', robot, status: m.t === 'status', text: JSON.stringify(m) });
hear(m => {
  if (m.t === 'start') s.match.start(); else if (m.t === 'hand') { held[m.robot] = tapped[m.robot] = heard[m.robot] = 0; s.handOver(m.robot, m.level); } else if (m.t === 'greet') { whole = true; tellers[people.indexOf(m.robot)]?.clear(); }
  else if (m.t === 'whole') whole = true;
  else if (m.t === 'input') {
    if (taken(m.robot)) return; if (m.m.t === 'pad') { const i = m.robot, p = m.m.pad; tapped[i] |= p.buttons & ~held[i]; held[i] = p.buttons; s.pads[i] = { ...p, buttons: p.buttons | tapped[i] }; heard[i] = performance.now(); return; } if (s.match.phase === 'auton' || s.match.phase === 'pause') return; if (m.m.t === 'bring') { if (!s.sim.game) return; const no = s.play.load({ ...m.m.q, by: setup.robots[m.robot].alliance }); if (no) say(m.robot, { t: 'note', text: no }); return; } if (s.sim.game) return; if (LOADERS[m.m.loader].alliance !== setup.robots[m.robot].alliance) return; // your own loaders only
    if (m.m.t === 'sleeve') s.sim.sleeveUp[m.m.loader] = m.m.up; else { const no = s.match.load(m.m.loader, m.m.item, m.m.color, m.m.flip, m.m.grayUp); if (no) say(m.robot, { t: 'note', text: no }); }
  }
});
/** Tells each person what changed in the score, the clock and their own robot. */
function tell(rate: number) { people.forEach((robot, k) => { const m = tellers[k].tell(pic.status(rate, robot), robot); if (m) say(robot, m); }); }
post({ t: 'ready', m: pic.ready() });
let last = performance.now(), owed = 0, rate = 1, ticks = 0, frameAt = -1, tellAt = 0, sentAt = 0, over = false, busy = 0, late = 0, since = last, /** simulated ms since `rateAt`, for the speed that the page shows */ ran = 0, rateAt = last;
const nap = (ms: number) => new Promise(r => setTimeout(r, ms));
for (;;) {
  for (const i of people) if (heard[i] && performance.now() - heard[i] > 1200) { heard[i] = held[i] = 0; if (!taken(i)) s.pads[i] = { axes: [0, 0, 0, 0], buttons: 0, face: null }; } // the line went quiet: let go of the sticks
  const now = performance.now(), dt = Math.min(250, now - last), done = s.match.phase === 'done'; last = now; let n = 0;
  if (!done) { owed += dt; while (owed >= 10 && performance.now() - now < 40) { s.tick(); paused = s.match.phase === 'pause' ? paused + 1 : 0; if (paused >= PAUSE * 100) s.match.resume(); for (const i of people) if (tapped[i]) { tapped[i] = 0; if (!taken(i)) s.pads[i] = { ...s.pads[i], buttons: held[i] }; } owed -= 10; n++; ticks++; } if (owed > 100) { late += owed; owed = 0; } ran += n * 10; if (now - rateAt >= 500) { rate = ran / (now - rateAt); rateAt = now; ran = 0; } }
  if (now - tellAt >= 100 || done !== over) { tellAt = now; tell(rate); }
  if (ticks - frameAt >= 2 || whole || done !== over || now - sentAt > 250) { frameAt = ticks; sentAt = now; const f = pack.pack(pic.frame(), s.sim.model.nbody, { time: s.sim.time, clock: s.sim.time + owed / 1000, wall: performance.timeOrigin + now, speed: done ? 0 : 1 }, whole || always); whole = false; post({ t: 'frame', ...f }); }
  if (done !== over) { over = done; post({ t: 'done' }); }
  busy += performance.now() - now; if (now - since > 5000) { post({ t: 'load', share: busy / (now - since), late }); since = now; busy = 0; } await nap(done ? 50 : 2);
}
}
