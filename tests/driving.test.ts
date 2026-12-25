import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { BTN, Session, type Entry, type SessionOptions } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const me = (o: Partial<Entry> = {}): Entry => ({ config: DEFAULT_ROBOT, alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'human', ...o });
const match = (o: Partial<SessionOptions> = {}) => { const s = new Session(mj, { kind: 'h2h', entries: [me()], seed: 3, skipAuton: true, ...o }); s.match.start(); return s; };
describe('driving and starting', () => {
  it('drives where the camera looks', () => {
    const s = match({ entries: [me({ x: -30 * IN, y: 0, heading: 0 })] }), r = s.sim.robots[0], [x, y] = r.pos; s.pads[0] = { axes: [0, 127, 0, 0], buttons: 0, face: 270 }; for (let i = 0; i < 50; i++) s.tick(); expect(r.pos[0]).toBeLessThan(x - 0.15); expect(Math.abs(r.pos[1] - y)).toBeLessThan(0.06); s.dispose();
  });
  it('replays a drive with its buttons and the camera heading', () => {
    const go = (replay?: number[][]) => { const s = match({ entries: [me({ replay })] }); for (let i = 0; i < 500; i++) { if (!replay) s.pads[0] = { axes: [i > 400 ? 90.4 : 0, 0, 0, 0], buttons: i > 10 && i < 20 ? BTN.L1 | BTN.R1 : 0, face: 33.3 }; s.tick(); } const out = { p: s.sim.robots[0].pos, rec: s.recording }; s.dispose(); return out; };
    const a = go(), b = go(a.rec); expect(Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1])).toBeLessThan(1e-6);
  });
  it('can skip autonomous', () => { const s = match(); expect(s.match.phase).toBe('driver'); expect(s.match.clock).toBe(105); const t = match({ skipAuton: false }); expect(t.match.phase).toBe('auton'); s.dispose(); t.dispose(); });
  it('lets the computer play a robot', () => {
    const s = match({ entries: [me({ x: -60 * IN, y: -30 * IN }), me({ alliance: 'blue', x: 60 * IN, y: 6 * IN, heading: 270, driver: 'none', ai: 'hard' })] }); for (let i = 0; i < 2500; i++) s.tick();
    expect(s.brains[1]!.say).not.toBe(''); expect(s.brains[0]).toBeNull(); expect(s.match.score().blue).toBeGreaterThan(0); s.dispose();
  });
});
