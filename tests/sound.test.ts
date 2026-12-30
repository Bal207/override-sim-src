// Sound without speakers: the samples themselves, what a match gives to hear and when, and that listening changes nothing.
// How it all sounds together can only be judged by ear.
import { afterEach, describe, expect, it, vi } from 'vitest';
import load from '@mujoco/mujoco';
import { IN } from '../src/core/field.ts';
import { Jolts } from '../src/core/jolts.ts';
import { newMech } from '../src/core/mechs.ts';
import { DEFAULT_ROBOT, type RobotConfig } from '../src/core/robot.ts';
import { Session, type Entry } from '../src/core/session.ts';
import { THROUGH } from '../src/games/override/through.ts';
import { LEVEL, RECIPES, cook, hush, rollers, type Shot } from '../src/ui/sound-bank.ts';
import { place, SHARE } from '../src/ui/match-sound.ts';
import { Ear, WARN, gangsOf, type Heard, type Scene } from '../src/ui/sound-ear.ts';
import { Picture } from '../src/worker/picture.ts';
import { Tapper } from '../src/worker/taps.ts';
import type { Setup } from '../src/worker/protocol.ts';

const mj = await load(), open: Session[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); vi.unstubAllGlobals(); vi.resetModules(); });
const RATE = 48000, peak = (a: Float32Array) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0), shots = Object.keys(RECIPES) as Shot[];
function match(kind: Setup['kind'], robot: RobotConfig = DEFAULT_ROBOT) {
  const at = (alliance: 'red' | 'blue', x: number, y: number): Entry => ({ config: structuredClone(robot), alliance, x: x * IN, y: y * IN, heading: alliance === 'red' ? 90 : 270, driver: 'none' }), entries = kind === 'h2h' ? [at('red', -60, -6), at('blue', 60, 6)] : [at('red', -60, -6)];
  const s = new Session(mj, { kind, seed: 1, entries }); open.push(s); const pic = new Picture(s), ready = pic.ready() as ConstructorParameters<typeof Ear>[0], setup = { kind, robots: entries } as unknown as Setup; return { s, pic, ready, setup, ear: () => new Ear(ready, setup) };
}

describe('the samples', () => {
  it('are clean: no holes, full height, silent at both ends', () => {
    for (const s of shots) { const x = cook(s, RATE); expect(x.every(Number.isFinite), s).toBe(true); expect(peak(x), s).toBeCloseTo(1, 1); expect(Math.abs(x[0]), s).toBeLessThan(0.05); expect(peak(x.subarray(-20)), s).toBeLessThan(0.01); }
    for (const x of [hush(RATE), rollers(RATE)]) { expect(x.every(Number.isFinite)).toBe(true); expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThan(1); expect(peak(x)).toBeGreaterThan(0.05); }
  });
  it('of the page are short and quieter than the field, hover most of all', () => {
    for (const s of shots.filter(s => s.startsWith('ui.'))) { expect(cook(s, RATE).length / RATE, s).toBeLessThan(0.12); expect(LEVEL(s), s).toBeLessThan(LEVEL('warning') / 2); if (s !== 'ui.hover') expect(LEVEL('ui.hover')).toBeLessThan(LEVEL(s) / 2); }
  });
  it('start and end at exact silence, so nothing clicks', () => {
    for (const s of shots) { const x = cook(s, RATE); expect(Math.abs(x[0])).toBe(0); expect(Math.abs(x[x.length - 1])).toBe(0); }
  });
  it('field signals are about six decibels down, and contacts quieter still', () => {
    expect(LEVEL('bell')).toBeLessThanOrEqual(0.22); expect(LEVEL('change')).toBeLessThanOrEqual(0.22);
    expect(LEVEL('pause')).toBeLessThanOrEqual(0.19); expect(LEVEL('buzzer')).toBeLessThanOrEqual(0.21);
    expect(LEVEL('warning')).toBeLessThanOrEqual(0.15);
    expect(LEVEL('bump.wall')).toBeLessThanOrEqual(0.31); expect(LEVEL('bump.robot')).toBeLessThanOrEqual(0.26); expect(LEVEL('bump.goal')).toBeLessThanOrEqual(0.23);
  });
  it('get weaker with distance and sit on the side the camera sees', () => {
    const e = { x: 0, y: -2, z: 1.5, rx: 1, ry: 0 }, near = place(e, 0, -1, 0), far = place(e, 0, 1.8, 0); expect(near.loud).toBeGreaterThan(far.loud * 1.3); expect(near.dull).toBeGreaterThan(far.dull); expect(place(e, 1.5, 0, 0).pan).toBeGreaterThan(0.2); expect(place(e, -1.5, 0, 0).pan).toBeLessThan(-0.2);
  });
});

it('a landing is a blow, falling and braking are not', () => {
  const j = new Jolts(1, 0.3, 0.1); let v = 0; for (let i = 0; i < 30; i++) { v -= 9.81 * 0.01; expect(j.feed(0, 0.01, 0, 0, v)).toBe(0); } const hits = [0, 0, 0, 0].map(z => j.feed(0, 0.01, 0, 0, z)).filter(Boolean); expect(hits).toHaveLength(1); expect(hits[0]).toBeGreaterThan(2.5);
  const b = new Jolts(1, 0.3, 0.1, true); for (let x = 1.5; x > 0; x -= 0.05) expect(b.feed(0, 0.01, x, 0, 0)).toBe(0);
});

describe('field signals', () => {
  /** The clock of a match without physics: [phase, seconds it lasts, clock at its start]. */
  const run = (ear: Ear, buf: Float32Array, plan: [Scene['phase'], number, number][], speed = 1) => { const out: (Heard & { t: number })[] = []; let time = 0; for (const [phase, len, from] of plan) for (let t = 0; t < len - 1e-9; t += 0.02 * speed) { for (const h of ear.feed({ time, speed, phase, clock: Math.max(0, from - t), buf, broken: 0 })) out.push({ ...h, t: time }); time += 0.02 * speed; } return out.map(h => [h.s, Math.round(h.t)]); };
  it('come on time in a match, once each, also at double speed', () => {
    const m = match('h2h'), buf = m.pic.frame(), plan: [Scene['phase'], number, number][] = [['ready', 1, 15], ['auton', 15, 15], ['pause', 3, 0], ['driver', 105, 105], ['settling', 2, 0], ['done', 1, 0]];
    for (const speed of [1, 2]) expect(run(m.ear(), buf, plan, speed)).toEqual([['bell', 1], ['pause', 16], ['change', 19], ['warning', 19 + 105 - WARN], ['buzzer', 124]]);
  });
  it('in skills are a start, a warning and an end, and practice has none', () => {
    const k = match('skills-driver'); expect(run(k.ear(), k.pic.frame(), [['ready', 1, 60], ['driver', 60, 60], ['done', 1, 0]])).toEqual([['bell', 1], ['warning', 31], ['buzzer', 61]]);
    const p = match('practice'); expect(run(p.ear(), p.pic.frame(), [['ready', 1, 0], ['driver', 5, 0], ['done', 1, 0]])).toEqual([]);
  });
  it('do not sound for a match joined in the middle, nor for going back in a replay', () => {
    const m = match('h2h'), buf = m.pic.frame(), e = m.ear(), at = (time: number, phase: Scene['phase'], clock: number) => e.feed({ time, speed: 1, phase, clock, buf, broken: 0 }).map(h => h.s); expect(at(50, 'driver', 70)).toEqual([]); expect(at(50.02, 'driver', 69.98)).toEqual([]); expect(at(3, 'auton', 12)).toEqual([]); expect(at(80, 'driver', 40)).toEqual([]); expect(at(80.02, 'driver', 39.98)).toEqual([]);
  });
});

it('a driven robot is heard, with and without the report of the worker, and listening changes nothing', () => {
  const go = (tap: boolean) => {
    const m = match('practice'), { s } = m, told = m.ear(), seen = m.ear(), t = tap ? new Tapper(s) : null, a: Heard[] = [], b: Heard[] = [], rpm: [number, number][] = []; s.match.start(); const pin = s.sim.pins.find(o => !s.match.aside.has(o.body) && Math.abs(s.sim.state(o).p[0]) < 1.2)!; s.sim.data.qpos[pin.q + 2] = 0.8; // a pin that drops from high up
    for (let i = 0; i < 240; i++) {
      for (const g of DEFAULT_ROBOT.drive.groups) for (const q of g.motors) s.sim.robots[0].command(q.port, 'voltage', i < 150 ? 9000 : 0); s.tick(); t?.listen(); if (i % 2) continue;
      const buf = m.pic.frame(), q = m.pic.status(1), f = { time: s.sim.time, speed: 1, phase: q.phase, clock: q.clock, buf, broken: 0 }; if (t) a.push(...told.feed({ ...f, robots: q.robots, taps: t.take() })); b.push(...seen.feed(f)); if (t) rpm.push([told.bots[0].gangs[0].rpm, seen.bots[0].gangs[0].rpm]);
    }
    return { end: [...s.sim.data.qpos], a, b, rpm };
  };
  const on = go(true), off = go(false); expect(on.end).toEqual(off.end); for (const list of [on.a, on.b]) { expect(list.some(h => /^(pin|cup)\./.test(h.s)), 'the pin lands').toBe(true); expect(list.every(h => h.v > 0 && h.v <= 1 && (!h.at || h.at.every(Number.isFinite)))).toBe(true); }
  const fast = on.rpm.filter(r => r[0] > 30); expect(fast.length).toBeGreaterThan(20); const miss = fast.map(r => Math.abs(r[0] - r[1])).sort((x, y) => x - y); expect(miss[miss.length >> 1]).toBeLessThan(15);
});

it('intakes are their own, quieter job: every roller intake, below the drive, with the turn motors left alone', () => {
  const c = structuredClone(DEFAULT_ROBOT); c.mechs = [newMech('side', 1), newMech('intake', 2), newMech('conveyor', 3), newMech(THROUGH, 4), newMech('side', 5, { name: 'Turning side intake', turn: 'pitch' })];
  const base = gangsOf(DEFAULT_ROBOT), gangs = gangsOf(c);
  expect(gangs.filter(g => g.role === 'intake')).toHaveLength(5); // side, top and bottom, conveyor, floor, and the turning one's rollers
  expect(gangs.length).toBe(base.length + 6);
  expect(gangs.filter(g => g.role === 'move')).toHaveLength(base.filter(g => g.role === 'move').length + 1); // the turning one's motor stays a move
  expect(gangs.filter(g => g.role === 'drive')).toHaveLength(base.filter(g => g.role === 'drive').length); // the drive is untouched
  for (const role of ['drive', 'lift', 'move', 'spin'] as const) expect(SHARE.intake, role).toBeLessThan(SHARE[role]); // the level is linear in SHARE, so at one rpm the intake is below all of them
});

it('a robot carrying intakes still makes a plan, with a roller to listen to for each', () => {
  const c = structuredClone(DEFAULT_ROBOT); c.mechs = [newMech('side', 1), newMech(THROUGH, 2)];
  const m = match('practice', c), e = m.ear(), buf = m.pic.frame(), intakes = e.plans[0].gangs.filter(g => g.role === 'intake');
  expect(intakes).toHaveLength(2); expect(intakes.every(g => g.joint)).toBe(true);
  expect(e.bots[0].gangs).toHaveLength(e.plans[0].gangs.length);
  e.feed({ time: 0, speed: 1, phase: 'ready', clock: 15, buf, broken: 0 });
  expect(e.feed({ time: 0.02, speed: 1, phase: 'ready', clock: 15, buf, broken: 0 }).every(h => h.v > 0 && h.v <= 1)).toBe(true);
});

describe('the switchboard', () => {
  /** Just enough of a browser: counts contexts and sounds. */
  function browser(saved?: string) {
    const made: unknown[] = [], on = new Map<string, () => void>(); let started = 0; const box = new Map(saved ? [['override-sim-sound', saved]] : []), par = () => ({ value: 0, setTargetAtTime() {} }), node = () => ({ gain: par(), threshold: par(), knee: par(), ratio: par(), attack: par(), release: par(), playbackRate: par(), frequency: par(), Q: par(), pan: par(), connect() {}, start() { started++; } });
    class Ctx { state = 'running'; currentTime = 0; sampleRate = 8000; destination = node(); constructor() { made.push(this); } createGain = node; createDynamicsCompressor = node; createBufferSource = node; createBiquadFilter = node; createStereoPanner = node; createBuffer = () => ({ copyToChannel() {}, duration: 1 }); async suspend() { this.state = 'suspended'; } async resume() { this.state = 'running'; } }
    const doc = { hidden: false, addEventListener() {} }; vi.stubGlobal('localStorage', { getItem: (k: string) => box.get(k) ?? null, setItem: (k: string, v: string) => void box.set(k, v) }); vi.stubGlobal('AudioContext', Ctx); vi.stubGlobal('document', doc); vi.stubGlobal('setInterval', () => 0); vi.stubGlobal('setTimeout', () => 0); vi.stubGlobal('navigator', {});
    vi.stubGlobal('addEventListener', (t: string, f: () => void) => on.set(t, f)); vi.stubGlobal('removeEventListener', (t: string) => on.delete(t)); return { made, doc, box, press: () => on.get('pointerdown')?.(), get started() { return started; } };
  }
  const page = async () => { vi.resetModules(); return import('../src/ui/sound.ts'); };
  it('makes nothing before the first press, and nothing while off or hidden', async () => {
    const b = browser(), s = await page(); s.ui('tap'); expect(b.made).toHaveLength(0); b.press(); expect(b.made).toHaveLength(1); s.ui('tap'); expect(b.started).toBe(1); s.ui('tap'); expect(b.started, 'two at once').toBe(1);
    await new Promise<void>(r => { const t = performance.now(); const wait = () => (performance.now() - t > 30 ? r() : setImmediate(wait)); wait(); }); b.doc.hidden = true; s.ui('ok'); expect(b.started).toBe(1); b.doc.hidden = false; s.setSound({ ui: false }); s.ui('ok'); expect(b.started).toBe(1); s.setSound({ ui: true, on: false }); s.ui('ok'); expect(b.started).toBe(1);
  });
  it('stays without a context when it was off from the start', async () => { const b = browser('{"on":false}'), s = await page(); b.press(); expect(b.made).toHaveLength(0); s.setSound({ on: true }); });
  it('remembers the choice, and forgives nonsense in the storage', async () => {
    const b = browser(), s = await page(); let told = 0; s.onSound(() => told++); s.setSound({ volume: 3, robots: false }); expect(told).toBe(1); expect(s.sound()).toEqual({ on: true, volume: 1, ui: true, robots: false }); expect((await page()).sound()).toEqual(s.sound());
    b.box.set('override-sim-sound', '{"volume":"loud","on":7}'); expect((await page()).sound()).toEqual({ on: true, volume: 0.6, ui: true, robots: true }); b.box.set('override-sim-sound', 'x'); expect((await page()).sound().on).toBe(true);
  });
  it('is safe where there is no sound and no storage', async () => { const s = await page(); s.ui('start'); s.setSound({ volume: 0.4 }); expect(s.sound().volume).toBe(0.4); expect(s.hear()).toBeNull(); });
});

