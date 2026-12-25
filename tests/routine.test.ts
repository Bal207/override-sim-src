import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session, type Entry } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { checkRoutine, mirrored, type Routine } from '../src/core/routine.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const entry = (rt: Routine): Entry => ({ config: DEFAULT_ROBOT, alliance: 'red', x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'human' });
const rt: Routine = { name: 'n', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'lift', height: 8 }, { t: 'move', x: -50, y: -6, heading: 90 }] };
describe('routine in practice', () => {
  it('keeps the step times after it hands over to the driver, and leaves the lift where the routine put it', () => {
    const s = new Session(mj, { kind: 'practice', entries: [entry(rt)] }); s.match.start(); for (let i = 0; i < 1500 && !s.ran[0]?.done; i++) s.tick();
    expect(s.ran[0]?.done).toBe(true); for (let i = 0; i < 100; i++) s.tick(); expect(s.runners[0]).toBeNull(); // the driver has control
    const log = s.ran[0]!.log; expect(log.length).toBe(2); expect(log[1]!.end).toBeGreaterThan(log[1]!.start); expect(log[1]!.late).toBeFalsy(); expect(log[1]!.off).toBeLessThan(1);
    expect(s.sim.robots[0].liftIn).toBeGreaterThan(7.5); s.dispose();
  });
});
describe('routine help', () => {
  it('mirrors there and back', () => { const m = mirrored(rt); expect(m.start).toEqual({ x: -6, y: -60, heading: 0 }); expect(mirrored(m)).toEqual(rt); });
  it('finds steps that cannot work', () => {
    const bad = checkRoutine({ ...rt, steps: [{ t: 'lift', height: 99 }, { t: 'until', inches: 5 }, { t: 'move', x: 0, y: 0, wait: false }, { t: 'until', inches: 5 }] }, DEFAULT_ROBOT); expect(bad.map(b => b.i)).toEqual([0, 1]);
  });
});
