import loadMujoco, { type MainModule } from '@mujoco/mujoco';
import wasmUrl from '@mujoco/mujoco/mujoco.wasm?url';
import { IN } from '../core/field.ts';
import { applyCommands, encodeSensors } from '../core/device.ts';
import { Session, idlePad } from '../core/session.ts';
import { identify } from '../core/identify.ts';
import { Picture } from './picture.ts';
import { Tapper } from './taps.ts';
import type { FromWorker, Setup, Status, ToWorker } from './protocol.ts';
import type { Turn } from './turn.ts';

/** Number of the match that is on. */ let turn: number | undefined;
const post = (m: FromWorker, tr: Transferable[] = []) => (self as unknown as Worker).postMessage({ ...m, run: turn } satisfies FromWorker & Turn, tr);
let mj: MainModule; const booted = (loadMujoco as unknown as (o: object) => Promise<MainModule>)({ locateFile: () => wasmUrl }).then(m => { mj = m; });

/** A robot program running on this computer, reached through the local server. */
class Link {
  private ws: WebSocket; private wait: ((s: string) => void) | null = null; open: Promise<void>; closed = false; ready = false; ms = 0;
  constructor(id: string) {
    this.ws = new WebSocket(`ws://${location.host}/robot?id=${encodeURIComponent(id)}`);
    this.open = new Promise(r => { this.ws.onopen = () => r(); this.ws.onclose = () => { this.closed = true; r(); const w = this.wait; this.wait = null; w?.(''); }; });
    this.ws.onmessage = e => { const w = this.wait; this.wait = null; w?.(String(e.data)); };
  }
  send(s: string) { if (this.closed) return Promise.resolve(''); return new Promise<string>(r => { this.wait = r; this.ws.send(s); }); }
  close() { this.ws.close(); }
}
class Run {
  s: Session; links: (Link | null)[]; pic: Picture; taps: Tapper; quiet = false; reported = new Set<number>();
  constructor(readonly setup: Setup) {
    const v = setup.variation;
    this.s = new Session(mj, { game: setup.game, kind: setup.kind, objects: setup.objects, seed: setup.seed, jitter: v ? v.objectsMm / 1000 : 0, poseJitter: v ? { inches: v.inches, deg: v.deg } : undefined, fieldCentric: setup.fieldCentric, antiTip: setup.antiTip, practice: setup.practice, bare: setup.bare, skipAuton: setup.skipAuton,
      entries: setup.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, routine: r.routine, driver: r.driver, code: !!r.code, replay: r.replay, ai: r.code ? null : r.ai, autonAi: r.code ? null : r.autonAi })) });
    this.pic = new Picture(this.s, () => this.codeReady); this.taps = new Tapper(this.s); this.links = setup.robots.map(r => (r.code ? new Link(r.code) : null));
  }
  get codeReady() { return this.links.every(l => !l || l.ready || l.closed); }
  async tick() {
    for (let i = 0; i < this.links.length; i++) {
      const l = this.links[i]; if (!l) continue; await l.open;
      const out = applyCommands(this.s, this.s.sim.robots[i], await l.send(encodeSensors(this.s, i, l.ms))); l.ms += 10; l.ready ||= out.ready;
      if (!this.quiet && (out.logs.length || out.screen || out.controller)) post({ t: 'code', robot: i, logs: out.logs, screen: out.screen, controller: out.controller });
      if (l.closed && !this.reported.has(i)) { this.reported.add(i); this.s.sim.robots[i].stopAll(); if (!this.quiet) post({ t: 'code', robot: i, logs: ['[sim] The robot program is no longer running. Reset the field to restart it.'] }); }
    }
    this.s.tick(); if (!this.quiet) this.taps.listen();
  }
  status(rate: number) { return this.pic.status(rate); }
  frame() { return this.pic.frame(); }
  dispose() { this.links.forEach(l => l?.close()); this.s.dispose(); }
}
let run: Run | null = null, paused = false, speed = 1, wantStart = false, pending: { setup: Setup; run?: number } | null = null, sentRecording = false, skipTo = 0;
/** True while a run that starts at a later step still has to get there. */
const skipping = () => { const r = run?.s.runners[0]; return skipTo > 0 && !!run && (wantStart || run.s.match.phase === 'ready' || (!!r && !r.done && r.step < skipTo)); };
function create(setup: Setup) {
  run?.dispose(); run = null; wantStart = false; sentRecording = false;
  run = new Run(setup); post(run.pic.ready());
}
const nap = (ms: number) => new Promise(r => setTimeout(r, ms));
async function loop() {
  await booted; let last = performance.now(), owed = 0, rate = 1, frameAt = 0;
  for (;;) {
    try {
      if (pending) { const p = pending; pending = null; turn = p.run; create(p.setup); owed = 0; rate = speed; }
      const now = performance.now(), dt = Math.min(100, now - last); last = now;
      if (run && !paused && run.s.match.phase !== 'done') {
        const r: Run = run; owed += dt * speed; let done = 0;
        while ((owed >= 10 || skipping()) && performance.now() - now < 30 && !pending) {
          if (wantStart && r.codeReady) { wantStart = false; r.s.match.start(); }
          const jump = skipping(); await r.tick(); if (jump) { owed = 0; continue; } skipTo = 0; owed -= 10; done += 10;
        }
        if (owed > 60) owed = 0; // cannot keep up: slow down instead of jumping
        rate += (done / Math.max(1, dt) - rate) * 0.05;
        if (r.s.match.phase === 'done' && !sentRecording && r.s.recording.length > 1) { sentRecording = true; post({ t: 'recording', frames: r.s.recording }); }
      }
      if (run && now - frameAt > 14 && !skipping()) { frameAt = now; const buf = run.frame(); post({ t: 'frame', time: run.s.sim.time, clock: run.s.sim.time + owed / 1000, wall: performance.timeOrigin + now, speed: paused || run.s.match.phase === 'done' ? 0 : speed, buf, status: run.status(rate), taps: run.taps.take() }, [buf.buffer]); }
    } catch (e) { run = null; post({ t: 'error', text: (e as Error).message }); }
    await nap(4);
  }
}
async function trials(setup: Setup, count: number, first: number) {
  await booted;
  for (let i = first; i < first + count; i++) {
    const r = new Run({ ...setup, skipAuton: false, seed: setup.seed + i }); r.quiet = true; const m = r.s.match; let note = '';
    for (let k = 0; k < 800 && !r.codeReady; k++) await r.tick();
    if (!r.codeReady) note = 'initialize() did not finish within 8 seconds';
    m.start(); const end = setup.kind === 'h2h' ? 'pause' : 'done', limit = setup.kind === 'practice' ? 6000 : 9000; let extra = 0;
    for (let k = 0; k < limit && m.phase !== end && m.phase !== 'done'; k++) { await r.tick(); if (setup.kind === 'practice' && r.s.ran[0]?.done !== false && extra++ > 100) break; if (k % 200 === 0) await nap(0); }
    if (r.links.some(l => l?.closed)) note = 'The robot program stopped during this run';
    const s = m.final ?? { ...(({ red, blue }) => ({ red: red + m.bonus.red, blue: blue + m.bonus.blue }))(r.s.totals(setup.kind === 'h2h')) }, b = r.s.sim.robots[0];
    post({ t: 'trial', i, trial: { seed: setup.seed + i, red: s.red, blue: s.blue, x: b.pos[0] / IN, y: b.pos[1] / IN, heading: b.heading, violations: [...new Set(m.violations.map(v => v.rule))], note: note || undefined, late: (r.s.ran[0]?.log ?? []).flatMap((l, k) => (l?.late ? [k] : [])), time: r.s.ran[0]?.ended ?? null } });
    r.dispose();
  }
  post({ t: 'trialsDone' });
}
let wanted = 0; const EVERY = 5;
/** Runs a routine as fast as it can. A newer request replaces one that is still running. */
async function rehearse(setup: Setup, id: number) {
  wanted = id; await booted; if (wanted !== id) return;
  const r = new Run({ ...setup, skipAuton: false }); r.quiet = true;
  try {
    const m = r.s.match, frames: Float32Array[] = [], path: [number, number, number][] = [], look: { at: number; status: Status }[] = [];
    const shoot = () => { const b = r.s.sim.robots[0]; if (frames.length % 5 === 0) look.push({ at: (frames.length * EVERY) / 100, status: r.status(1) }); frames.push(r.frame()); path.push([b.pos[0] / IN, b.pos[1] / IN, b.heading]); };
    m.start(); shoot(); const limit = setup.kind === 'h2h' ? 1500 : 6000; let after = 0;
    for (let k = 1; k <= limit; k++) {
      await r.tick(); if (k % EVERY === 0) shoot(); if (k % 40 === 0) { await nap(0); if (wanted !== id) return; }
      if (m.phase !== 'auton' && m.phase !== 'driver') break; if (r.s.ran[0]?.done !== false && ++after > 60) break; // let dropped pieces come to rest
    }
    const run = r.s.ran[0], log = run?.log ?? [], sc = r.s.totals(setup.kind === 'h2h'), size = frames[0].length, all = new Float32Array(size * frames.length); frames.forEach((f, i) => all.set(f, i * size)); look.push({ at: ((frames.length - 1) * EVERY) / 100, status: r.status(1) });
    const done = !!run?.done, time = (done ? run?.ended : run?.time) ?? 0, bonus = setup.kind === 'h2h' ? m.bonus : { red: 0, blue: 0 };
    post({ t: 'rehearsal', result: { id, time, finished: done, steps: setup.robots[0].routine!.steps.map((_, i) => log[i] ?? null), every: EVERY / 100, path, odom: run ? [run.odom.x, run.odom.y] : [0, 0], frames: all, size, look, red: sc.red + bonus.red, blue: sc.blue + bonus.blue, violations: m.violations } }, [all.buffer]);
  } finally { r.dispose(); }
}
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data, s = run?.s;
  if (m.t === 'new') pending = m; // applied between ticks
  else if (m.t === 'trials') void trials(m.setup, m.count, m.first ?? 0).catch(x => { post({ t: 'error', text: (x as Error).message }); post({ t: 'trialsDone' }); });
  else if (m.t === 'rehearse') void rehearse(m.setup, m.id).catch(x => post({ t: 'error', text: (x as Error).message }));
  else if (m.t === 'identify') void booted.then(() => { try { post({ t: 'identified', id: m.id, result: identify(mj, m.config, m.measurements) }); } catch (x) { post({ t: 'error', text: (x as Error).message }); } });
  else if (m.t === 'start') { wantStart = true; skipTo = m.from ?? 0; }
  else if (m.t === 'resume') s?.match.resume();
  else if (m.t === 'stop') { s?.match.stop(); wantStart = false; }
  else if (m.t === 'pause') paused = m.on;
  else if (m.t === 'speed') speed = m.v;
  else if (m.t === 'pad') { if (s && !run!.setup.robots[0]?.replay) s.pads[0] = m.pad ?? idlePad(); }
  else if (m.t === 'bring' && s) { const err = s.play.load(m.q); if (err) post({ t: 'note', text: err }); }
  else if (m.t === 'load' && s && !s.sim.game) { const err = s.match.load(m.loader, m.item, m.color, m.flip, m.grayUp); if (err) post({ t: 'note', text: err }); }
  else if (m.t === 'sleeve' && s) s.sim.sleeveUp[m.loader] = m.up;
};
void loop();
