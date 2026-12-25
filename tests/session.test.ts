import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session, type Entry } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { exportCode, type Routine } from '../src/core/routine.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const entry = (rt: Routine, alliance: 'red' | 'blue' = 'red'): Entry => ({ config: DEFAULT_ROBOT, alliance, x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'human' });
const quick = { config: { ...DEFAULT_ROBOT } };
describe('session', () => {
  it('counts match loads', () => {
    const rt: Routine = { name: 'n', start: { x: -60, y: -20, heading: 90 }, steps: [] };
    const h = new Session(mj, { kind: 'h2h', entries: [entry(rt)] }), k = new Session(mj, { kind: 'skills-driver', entries: [entry(rt)] });
    expect([h.match.loads.red.pins.length, h.match.loads.red.cups.length]).toEqual([11, 10]); expect([k.match.loads.red.pins.length, k.match.loads.red.cups.length]).toEqual([7, 7]);
  });
  it('scores the preload on the red goal in autonomous, then finishes the match', () => {
    // Goal 1 at (-47.09, -23.55). The grip is 9.25 in ahead of the robot centre.
    const rt: Routine = { name: 'preload', start: { x: -60, y: -6, heading: 90 }, steps: [
      { t: 'lift', height: 6 }, { t: 'move', x: -47.09, y: -9, heading: 180 }, { t: 'move', x: -47.09, y: -14.3, heading: 180, speed: 0.4 },
      { t: 'lift', height: 2.1 }, { t: 'claw', closed: false }, { t: 'move', x: -47.09, y: -8, heading: 180, speed: 0.5 } ] };
    const s = new Session(mj, { kind: 'h2h', entries: [entry(rt)] }); s.match.start();
    while (s.match.phase === 'auton') s.tick();
    const g = s.match.score().goals[1], R = s.sim.robots[0]; console.log('goal', g, 'pos', R.pos.map(v => (v / IN).toFixed(2)), R.heading.toFixed(1), 'steps', s.runners, s.match.violations, s.match.bonus);
    expect(g.pins.length).toBe(1); expect(g.red).toBe(1); expect(s.match.bonus).toEqual({ red: 12, blue: 0 }); expect(s.match.violations).toEqual([]);
  });
  it('drops a loaded cup and pin through a loader and lets the sleeve lift', () => {
    const rt: Routine = { name: 'n', start: { x: 0, y: -50, heading: 0 }, steps: [] };
    const s = new Session(mj, { kind: 'skills-driver', entries: [entry(rt)] }); s.match.start();
    expect(s.match.load(0, 'both')).toBeNull(); for (let i = 0; i < 100; i++) s.tick(); expect(s.match.load(0, 'pin')).toContain('still full');
    const low = s.sim.cups.map(c => s.sim.state(c)).filter(c => Math.hypot(c.p[0] + 1.732, c.p[1] + 1.4926) < 0.05); console.log('loaded', low);
    expect(low.length).toBe(1); expect(low[0].p[2]).toBeCloseTo(0.082, 2); expect(low[0].axis[2]).toBeGreaterThan(0.98);
    s.sim.sleeveUp[0] = true; for (let i = 0; i < 80; i++) s.tick(); expect(s.sim.data.qpos[s.sim.sleeves[0].q]).toBeGreaterThan(0.2);
    expect(s.match.load(2, 'cup')).toMatch(/red loaders/);
  });
  it('gives identical results for the same seed', () => {
    const rt: Routine = { name: 'n', start: { x: -60, y: -20, heading: 90 }, steps: [{ t: 'move', x: -20, y: -25, heading: 45 }] };
    const go = () => { const s = new Session(mj, { kind: 'h2h', entries: [entry(rt)], seed: 7, jitter: 0.002 }); s.match.start(); for (let i = 0; i < 300; i++) s.tick(); return s.sim.robots[0].pos; };
    expect(go()).toEqual(go());
  });
  it('lets the computer play only autonomous, then gives the robot to its driver', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 4, entries: [{ config: DEFAULT_ROBOT, alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'human', autonAi: 'hard' }] }), r = s.sim.robots[0], from = [...r.pos]; s.match.start(); expect(s.brains[0]).not.toBeNull(); while (s.match.phase === 'auton') s.tick();
    expect(Math.hypot(r.pos[0] - from[0], r.pos[1] - from[1])).toBeGreaterThan(0.1); expect(s.match.score().red).toBeGreaterThan(0); expect(s.match.violations).toEqual([]); expect(s.brains[0]).toBeNull(); for (let i = 0; i < 50; i++) s.tick(); s.match.resume(); expect(s.drivers[0]).not.toBeNull(); const at = [...r.pos]; for (let i = 0; i < 100; i++) s.tick(); expect(Math.hypot(r.pos[0] - at[0], r.pos[1] - at[1])).toBeLessThan(0.02); s.dispose();
  });
  it('goes on with autonomous while the driver is away, and lets the computer take over after it', () => {
    const rt: Routine = { name: 'n', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'move', x: -50, y: -6, heading: 90 }] }, go = (back: boolean) => { const s = new Session(mj, { kind: 'h2h', entries: [entry(rt)] }); s.handOver(0, 'medium'); s.match.start(); expect(s.brains[0]).toBeNull(); while (s.match.phase === 'auton') s.tick(); expect(s.sim.robots[0].pos[0] / IN).toBeCloseTo(-50, 0); if (back) s.handOver(0, null); s.match.resume(); return s; };
    const gone = go(false), here = go(true); expect(gone.brains[0]).not.toBeNull(); expect(here.brains[0]).toBeNull(); expect(here.drivers[0]).not.toBeNull(); gone.handOver(0, null); expect(gone.brains[0]).toBeNull(); expect(gone.drivers[0]).not.toBeNull(); gone.dispose(); here.dispose();
  });
  it('exports HoloLib code', () => {
    const c = exportCode({ name: 'Red left', start: { x: 1, y: 2, heading: 90 }, steps: [{ t: 'move', x: 24, y: 24, speed: 0.5 }, { t: 'claw', closed: true }] }, DEFAULT_ROBOT);
    expect(c).toContain('void Red_left()'); expect(c).toContain('chassis.moveToPose(24, 24, 90, {.maxTranslationSpeed = 63.5});'); expect(c).toContain('sim_claw.set_value(true)');
  });
});
void quick;
