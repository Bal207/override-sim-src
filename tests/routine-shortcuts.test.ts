// Clicking a piece or goal writes ordinary steps. They have to work on the real physics, for every way of holding a piece.
import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';
import { DEFAULT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from '../src/core/presets.ts';
import { checkRoutine, exportCode, type Routine, type Step } from '../src/core/routine.ts';
import { across, clash, forewarn, holder, pickUp, placeOn, type Loose, type Pose } from '../src/core/shortcuts.ts';
import { broken, trouble } from '../src/ui/editor.ts';
import type { Rehearsal } from '../src/worker/protocol.ts';

let mj: MainModule; beforeAll(async () => { mj = await load(); });
const drive = (p: 'x' | 'mecanum' | 'tank6' | 'tank8'): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = p; c.drive.groups = driveGroups(p); return c; }, preset = (id: string) => PRESETS.find(p => p.id === id)!.make(), start = { x: -60, y: -6, heading: 90 };
const pieces = (): Loose[] => { const s = new Session(mj, { kind: 'practice', seed: 0, entries: [] }), at = (name: string) => (o: Parameters<typeof s.sim.state>[0]) => { const p = s.sim.state(o).p; return { x: p[0] / IN, y: p[1] / IN, z: p[2] / IN, name }; }, l = [...s.sim.cups.map(at('cup')), ...s.sim.pins.map(at('pin'))].filter(p => Math.abs(p.x) < 70 && Math.abs(p.y) < 70); s.dispose(); return l; };
/** Preload on Red 2, then the pin and cup at a spot onto a goal that has a pin. */
function build(c: RobotConfig, x: number, y: number, goal: number): Routine {
  const loose = pieces(), at: Pose = { ...start }, steps: Step[] = [], add = (l: Step[] | string) => { if (typeof l === 'string') throw new Error(l); for (const s of l) if (s.t === 'move') { at.x = s.x; at.y = s.y; at.heading = s.heading ?? at.heading; } steps.push(...l); };
  add(placeOn(c, at, 1, [], false, loose)); add(pickUp(c, at, loose.find(p => Math.hypot(p.x - x, p.y - y) < 1.5)!, loose)); add(placeOn(c, at, goal, ['pin'], true, loose)); return { name: 'built', start, steps };
}
describe('steps written by a click', () => {
  it.each<[string, () => RobotConfig]>([['X-drive', () => drive('x')], ['mecanum', () => drive('mecanum')], ['tank', () => drive('tank6')], ['roller intake', () => preset('rollers')], ['flipper', () => preset('flipper')]])('stack a pin and cup on the preload: %s', (_n, make) => {
    const c = make(), rt = build(c, -23.55, -23.55, 1); expect(checkRoutine(rt, c)).toEqual([]); const s = new Session(mj, { kind: 'practice', practice: 'auton', seed: 1, entries: [{ config: c, alliance: 'red', x: start.x * IN, y: start.y * IN, heading: 90, routine: rt, driver: 'none' }] }); s.match.start(); for (let n = 0; n < 2000 && !s.ran[0]?.done; n++) s.tick(); for (let i = 0; i < 40; i++) s.tick();
    const g = s.match.score(true).goals.find(q => q.id === 1)!; expect([g.pins.length, g.cups.length]).toEqual([2, 1]); expect(s.ran[0]!.log.some(l => l?.late)).toBe(false); s.dispose();
  }, 30000);
  it('put it on another goal, and go round one that is in the way', () => { const c = drive('x'), rt = build(c, -47.09, -47.09, 2); expect(rt.steps.some(s => s.t === 'move' && s.through)).toBe(true); expect(rt.steps.every(s => s.t !== 'move' || !clash(c, { ...s, heading: s.heading ?? 0 }) && !across(c, { ...s, heading: s.heading ?? 0 }))).toBe(true); expect(exportCode(rt, c)).toContain('// Pick up the cup'); });
  it('say why something does not fit', () => {
    const c = drive('x'), l = pieces(); expect(placeOn(c, start, 3, [], true, l)).toMatch(/only fits on a pin/); expect(placeOn(c, start, 2, ['pin'], false, l)).toMatch(/pin on top/); expect(placeOn(c, start, 1, Array.from({ length: 13 }, (_, i) => (i % 2 ? 'cup' : 'pin') as 'pin' | 'cup'), true, l)).toMatch(/too high/);
    expect(holder(preset('conveyor'))).toBeNull(); expect(pickUp(preset('conveyor'), start, l[0], l)).toMatch(/nothing that picks/);
  });
});
describe('warnings before anything ran', () => {
  const c = drive('x'), warn = (s: Step, from: Pose = start) => forewarn({ name: 'n', start: from, steps: [s] }, c, [from, s.t === 'move' ? { x: s.x, y: s.y, heading: s.heading ?? from.heading } : from], new Map()).map(q => q.text).join();
  it('names what the robot would be inside of, or run into', () => {
    expect(warn({ t: 'move', x: -45, y: -25 })).toMatch(/inside Red 2/); expect(warn({ t: 'move', x: -40, y: 63.5, heading: 45 })).toMatch(/field wall/); expect(warn({ t: 'move', x: -47, y: -45 }, { x: -47, y: -5, heading: 180 })).toMatch(/run into Red 2/); expect(warn({ t: 'move', x: -35, y: -6 })).toBe('');
    expect(warn({ t: 'move', x: -35, y: -6, speed: 0.2, timeout: 0.5 })).toMatch(/gives up after 0.5 s/);
  });
  it('knows the Autonomous Line, the middle left out', () => { expect(across(c, { x: -30, y: -30, heading: 0 })).toBe(false); expect(across(c, { x: 30, y: 10, heading: 0 })).toBe(true); expect(across(c, { x: 0, y: 0, heading: 0 })).toBe(false); });
});
describe('blame', () => {
  const steps: Step[] = [{ t: 'move', x: 0, y: -20 }, { t: 'claw', closed: true }, { t: 'move', x: 30, y: -10 }], log = [{ start: 0, end: 2, off: 0.2, was: 0 }, { start: 2, end: 2.2 }, { start: 2.2, end: 3, off: 5.6, was: 5.3 }];
  const R = (o: Partial<Rehearsal>) => ({ id: 1, time: 3, finished: true, steps: log, every: 0.5, path: [[0, -30, 0], [0, -30, 0], [0, -30, 0], [0, -30, 0], [0, -30, 0], [30, -10, 0], [30, -10, 0]], odom: [0, 0], frames: new Float32Array(), size: 0, look: [], red: 0, blue: 0, violations: [], ...o }) as unknown as Rehearsal;
  it('says when a step only inherited its error', () => { expect(trouble(R({}), 0, steps[0])).toBeNull(); expect(trouble(R({}), 2, steps[2])).toMatch(/already 5\.3 in wrong when this step began/); });
  it('gives a broken rule to the step that ran', () => {
    const v = { t: 2.6, rule: 'SG7', alliance: 'red' as const, text: 'Crossed', robot: 0 }; expect([0, 1, 2].map(i => broken(R({ violations: [v] }), i, steps, drive('x'), 1, true).length)).toEqual([0, 0, 1]);
    expect([0, 1, 2].map(i => broken(R({}), i, steps, drive('x'), 1, true).length)).toEqual([0, 0, 1]); expect(broken(R({}), 2, steps, drive('x'), 1, false)).toEqual([]); // practice has no judge; Skills has no line
  });
});
