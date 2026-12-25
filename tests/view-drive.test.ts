// What "forward" means in each camera view, from the user's choice to the wheels.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { OWN_FRONT, Session, type Entry, type Pad } from '../src/core/session.ts';
import { VIEWS, allSteer, defaultControls, defaultSteer, faceOf, readControls, usualSteer, type View } from '../src/ui/controls.ts';
import { defaults, makeSetup, revive } from '../src/ui/store.ts';
import load from '@mujoco/mujoco';

const by = (v: View, alliance: 'red' | 'blue' = 'red', free = 0) => faceOf(v, defaultSteer()[v], alliance, free);
const field = async (alliance: 'red' | 'blue', heading: number, more: Partial<Entry> = {}) => { const s = new Session(await load(), { kind: 'practice', bare: true, practice: 'driver', fieldCentric: true, entries: [{ config: structuredClone(DEFAULT_ROBOT), alliance, x: 0, y: 0, heading, driver: 'human', ...more }] }); s.match.start(); return s; };
/** The compass direction the robot goes in, rounded to 15 degrees. */
const goes = (s: Session, pad: Pad, ticks = 50) => { const r = s.sim.robots[0], [x, y] = r.pos; for (let i = 0; i < ticks; i++) { s.pads[0] = { ...pad }; s.tick(); } const [a, b] = r.pos; expect(Math.hypot(a - x, b - y)).toBeGreaterThan(0.1); return (Math.round((Math.atan2(a - x, b - y) * 12) / Math.PI) * 15 + 360) % 360; };

describe('the direction in each view', () => {
  it('goes by the field where the camera stands still, and by the robot where it rides along', () => {
    expect(defaultSteer()).toEqual({ driver: 'field', plan: 'field', free: 'field', chase: 'robot', onboard: 'robot' });
    expect(VIEWS.map(([v]) => by(v))).toEqual([90, 'robot', 'robot', 0, 0]); expect(by('driver', 'blue')).toBe(270); expect(by('plan', 'blue')).toBe(0); expect([0, 44, 181, 359].map(f => by('free', 'red', f))).toEqual([0, 45, 180, 0]);
    expect(faceOf('chase', 'field', 'blue', 0)).toBe(270); expect(faceOf('plan', 'robot', 'red', 0)).toBe('robot');
  });
  it('drives that way, for red and blue', async () => {
    for (const alliance of ['red', 'blue'] as const) for (const v of ['driver', 'chase', 'plan', 'free'] as View[]) { // the robot looks along 180, the free camera along 45
      const face = by(v, alliance, 45), way = face === 'robot' ? 180 : face; for (const [axes, more] of [[[0, 127, 0, 0], 0], [[127, 0, 0, 0], 90], [[-127, 0, 0, 0], 270]] as [Pad['axes'], number][]) { const s = await field(alliance, 180); expect(goes(s, { axes, buttons: 0, face }), `${alliance} ${v} ${axes}`).toBe((way + more) % 360); s.dispose(); }
    }
  });
  it('changes in the middle of a drive, and the recording repeats it', async () => {
    const s = await field('red', 180), w = (face: Pad['face']): Pad => ({ axes: [0, 127, 0, 0], buttons: 0, face }); expect(goes(s, w(90))).toBe(90); goes(s, w('robot')); expect(goes(s, w('robot'), 25)).toBe(180);
    expect(s.recording.map(f => f[6])).toEqual([90, OWN_FRONT]); const p = [...s.sim.robots[0].pos], r = await field('red', 180, { replay: s.recording }); for (let i = 0; i < 125; i++) r.tick(); expect([...r.sim.robots[0].pos]).toEqual(p); s.dispose(); r.dispose();
  });
  it('keeps the meaning of drives saved without a direction', async () => { const s = await field('blue', 180); expect(goes(s, { axes: [0, 127, 0, 0], buttons: 0 })).toBe(270); s.dispose(); });
});

describe('changing the view with a key or stick held', () => {
  const on: Record<string, ((e: unknown) => void)[]> = {}; let pads: unknown[] = [], input: typeof import('../src/ui/input.ts'); const c = defaultControls();
  const key = (t: string, code: string) => on[t].forEach(f => f({ code, preventDefault() {}, metaKey: false, ctrlKey: false })), stick = (x: number, y: number, id = 'Test pad') => ({ id, mapping: 'standard', connected: true, axes: [x, -y, 0, 0], buttons: [] });
  beforeAll(async () => { const listen = (t: string, f: (e: unknown) => void) => (on[t] ??= []).push(f); vi.stubGlobal('addEventListener', listen); vi.stubGlobal('document', { addEventListener: listen, activeElement: null, body: {} }); vi.stubGlobal('navigator', { getGamepads: () => pads }); input = await import('../src/ui/input.ts'); input.useControls(() => c); });
  afterAll(() => vi.unstubAllGlobals()); beforeEach(() => { pads = []; on.blur.forEach(f => f({})); for (let i = 0; i < 20; i++) input.readPad(0.1); });
  /** The compass direction asked for, on the field. */
  const asks = (p: Pad, heading: number) => (((p.face === 'robot' ? heading : p.face as number) + (Math.atan2(p.axes[0], p.axes[1]) * 180) / Math.PI) % 360 + 360) % 360;
  const swing = () => {
    const read = (face: Pad['face']) => input.readPad(0.01, { face, heading: 180 }).pad; let p = read(90); for (let i = 0; i < 30; i++) p = read(90); expect(asks(p, 180)).toBeCloseTo(90); expect(p.axes[1]).toBeCloseTo(127);
    let was = 90; for (let i = 0; i < 25; i++) { p = read('robot'); expect(p.face).toBe('robot'); const now = asks(p, 180); expect(now).toBeGreaterThanOrEqual(was - 0.01); expect(now - was).toBeLessThan(12); expect(Math.max(...p.axes.map(Math.abs))).toBeLessThanOrEqual(127); was = now; } expect(was).toBeCloseTo(180); expect(p.axes.map(v => Math.round(v) + 0)).toEqual([0, 127, 0, 0]);
  };
  it('curves into the new direction without a jump, from the keyboard', () => { key('keydown', 'KeyW'); swing(); });
  it('and from a gamepad and a V5 controller', () => { for (const id of ['Test pad', 'VEX V5 Controller (Vendor: 2888 Product: 0501)']) { pads = [stick(0, 1, id)]; if (id[0] === 'T') swing(); else for (const face of [90, 'robot'] as const) expect(input.readPad(0.01, { face }).pad.face).toBe(face); } });
  it('starts and stops at once when nothing was held', () => { input.readPad(0.01, { face: 90, heading: 0 }); pads = [stick(1, 0)]; expect(input.readPad(0.01, { face: 'robot', heading: 0 }).pad.axes[0]).toBe(127); pads = [stick(0, 0)]; expect(input.readPad(0.01, { face: 90, heading: 0 }).pad.axes.map(v => v + 0)).toEqual([0, 0, 0, 0]); });
  it('never reaches tanks or the user’s own code', () => { key('keydown', 'KeyW'); for (const o of [{ tank: true }, { code: true }]) for (const face of [90, 'robot', 0] as const) expect(input.readPad(0.2, { ...o, face, heading: 180 }).pad).toMatchObject({ axes: [0, 127, 0, 0] }); for (const o of [{ tank: true }, { code: true }]) expect(input.readPad(0.2, { ...o, face: 'robot' }).pad.face).toBeUndefined(); });
});

describe('saved choices', () => {
  const saved = (more: object, steer = false) => { const s = JSON.parse(JSON.stringify(defaults())); if (!steer) delete s.controls.steer; return Object.assign(s, more); }, drives = () => [{ name: 'Drive 1', alliance: 'red', start: { x: 0, y: 0, heading: 0 }, frames: [[5, 0, 127, 0, 0, 0], [5, 0, 127, 0, 0, 0, 90]] }];
  it('gives everybody the defaults who never turned the old switch off', () => { for (const m of [{}, { fieldCentric: true }]) { const s = revive(saved({ ...m, drives: drives() })); expect(s.controls.steer).toEqual(defaultSteer()); expect(s).not.toHaveProperty('fieldCentric'); expect(s.drives[0].frames).toEqual(drives()[0].frames); } });
  it('respects who turned it off, also in the drives saved with it', () => { const s = revive(saved({ fieldCentric: false, drives: drives() })); expect(s.controls.steer).toEqual(allSteer('robot')); expect(s.drives[0].frames).toEqual([[5, 0, 127, 0, 0, 0, OWN_FRONT], [5, 0, 127, 0, 0, 0, 90]]); expect(makeSetup(s, null).fieldCentric).toBe(true); expect(revive(JSON.parse(JSON.stringify(s)))).toEqual(s); });
  it('keeps choices, and repairs broken ones view by view', () => { const s = defaults(); s.controls.steer.chase = 'field'; expect(usualSteer(s.controls)).toBe(false); expect(revive(JSON.parse(JSON.stringify(s))).controls.steer).toEqual({ ...defaultSteer(), chase: 'field' }); expect(readControls({ steer: { plan: 'robot', chase: 'sideways', free: 3 } }).steer).toEqual({ ...defaultSteer(), plan: 'robot' }); expect(readControls({ steer: 'x' }).steer).toEqual(defaultSteer()); });
});
