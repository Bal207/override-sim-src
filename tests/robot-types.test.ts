import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { BTN, OWN_FRONT, Session as Match, type Entry, type Pad } from '../src/core/session.ts';
import { COMPACT_ROBOT, DEFAULT_ROBOT, DRIFT_ROBOT, driveGroups, holonomic, liftCartridge, liftPreset, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from './mech-robots.ts';
import { aiProblem, newMech } from '../src/core/mechs.ts';
import { IN } from '../src/core/field.ts';
import { Pilot } from '../src/core/pilot.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const open: Match[] = []; class Session extends Match { constructor(...a: ConstructorParameters<typeof Match>) { super(...a); open.push(this); } } afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
const on = (id: string): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = id as never; c.drive.groups = driveGroups(id as never); return c; }, ready = (id: string) => PRESETS.find(p => p.id === id)!.make();
const lifted = (c: RobotConfig, type: string) => { c.lift = { ...c.lift, ...liftPreset(type as never) }; for (const m of c.lift.motors) m.cartridge = liftCartridge(type as never); return c; }, bare = (c: RobotConfig) => { c.roller.on = false; return c; };
const DRIVES: [string, () => RobotConfig][] = [...['x', 'mecanum', 'h', 'kiwi', 'x6', 'tank4', 'tank6', 'tank8'].map((id): [string, () => RobotConfig] => [id, () => on(id)]), ['drift tank', () => structuredClone(DRIFT_ROBOT)], ['compact tank', () => structuredClone(COMPACT_ROBOT)]];
/** The computer plays alone for some seconds: its points, how far it leaned over and how often a job failed. */
const alone = (c: RobotConfig, seconds: number, side: 'red' | 'blue' = 'red') => {
  const m = side === 'red' ? 1 : -1, e: Entry = { config: c, alliance: side, x: -60 * m * IN, y: -6 * m * IN, heading: side === 'red' ? 90 : 270, driver: 'none', ai: 'extreme' }, s = new Session(mj, { kind: 'h2h', seed: 1, entries: [e] }); s.match.start();
  let up = 1; for (let t = 0; t < seconds; t += 0.01) { if (s.match.phase === 'pause') s.match.resume(); s.tick(); if (t > 1) up = Math.min(up, s.sim.robots[0].mat[8]); } return { points: s.match.score()[side], lean: Math.acos(Math.min(1, up)) * 57.3, done: s.brains[0]!.done, serious: s.match.violations.filter(v => v.severity === 'major') };
};
/** A person drives on an empty field: axes and buttons over time. */
const person = (c: RobotConfig, seconds: number, hands: (t: number) => [number[], number], face?: Pad['face'], heading = 30) => {
  const s = new Session(mj, { kind: 'practice', bare: true, practice: 'driver', fieldCentric: true, entries: [{ config: c, alliance: 'red', x: 0, y: 0, heading, driver: 'human' }] }); s.match.start(); const r = s.sim.robots[0]; let up = 1;
  for (let t = 0; t < seconds; t += 0.01) { const [axes, buttons] = hands(t); s.pads[0] = { axes: axes as Pad['axes'], buttons, ...(face === undefined ? {} : { face }) }; s.tick(); up = Math.min(up, r.mat[8]); } return { s, r, lean: Math.acos(Math.min(1, up)) * 57.3, way: (Math.atan2(r.pos[0], r.pos[1]) * 180) / Math.PI, far: Math.hypot(r.pos[0], r.pos[1]) / IN };
};
const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

describe('a person driving any robot', () => {
  it.each(DRIVES)('goes where the sticks point and stops: %s', (_, make) => {
    const c = make(), stick = (axes: number[]) => (t: number): [number[], number] => [t < 0.7 ? axes : [0, 0, 0, 0], 0];
    const ahead = person(c, 2, stick([0, 127, 0, 0]), 'robot'); expect(off(ahead.way, 30)).toBeLessThan(4); expect(ahead.far).toBeGreaterThan(20); expect(ahead.r.speed).toBeLessThan(0.03); expect(off(ahead.r.heading, 30)).toBeLessThan(4);
    if (holonomic(c)) { const side = person(c, 2, stick([127, 0, 0, 0]), 'robot'); expect(off(side.way, 120)).toBeLessThan(15); expect(side.far).toBeGreaterThan(12); }
  });
  it.each(DRIVES)('does not fall over with the lift up: %s', (_, make) => {
    const c = make(), back = person(c, 3.8, t => [t < 1.2 ? [0, 0, 0, 0] : [0, Math.floor(t / 0.5) % 2 ? 127 : -127, 0, 0], t < 1.2 ? BTN.R1 : 0], holonomic(c) ? 'robot' : undefined); expect(back.r.liftIn).toBeGreaterThan(12); expect(back.lean).toBeLessThan(10); expect(back.r.tipped).toBe(false);
  });
  it('replays an older tank drive without the help, and a new one with it', () => {
    const c = on('tank6'), hands = (t: number): [number[], number] => [t < 1.2 ? [0, 0, 0, 0] : [0, Math.floor(t / 0.5) % 2 ? 127 : -127, 0, 0], t < 1.2 ? BTN.R1 : 0], made = person(c, 3, hands), rec = made.s.recording; expect(rec.every(q => q[6] === OWN_FRONT)).toBe(true);
    const again = (replay: number[][]) => { const s = new Session(mj, { kind: 'practice', bare: true, practice: 'driver', fieldCentric: true, entries: [{ config: c, alliance: 'red', x: 0, y: 0, heading: 30, driver: 'human', replay }] }); s.match.start(); for (let t = 0; t < 3; t += 0.01) s.tick(); return s.sim.robots[0]; };
    const same = again(rec); expect(Math.hypot(same.pos[0] - made.r.pos[0], same.pos[1] - made.r.pos[1])).toBeLessThan(1e-6); expect(again(rec.map(q => q.slice(0, 6))).mat[8]).toBeLessThan(0.9);
  });
});
describe('the computer driving any robot', () => {
  it.each([['drift tank', () => structuredClone(DRIFT_ROBOT), 40], ['six-wheel tank', () => on('tank6'), 40], ['compact tank', () => structuredClone(COMPACT_ROBOT), 40], ['H-drive', () => on('h'), 40], ['kiwi', () => on('kiwi'), 40], ['rollers', () => ready('rollers'), 40], ['fork', () => ready('fork'), 30], ['intake from above', () => ready('top'), 30], ['tank with a plain arm', () => lifted(on('tank6'), 'arm'), 25]] as [string, () => RobotConfig, number][])('scores in autonomous and stays upright: %s', (_, make, least) => {
    const a = alone(make(), 15.2); expect(a.points).toBeGreaterThanOrEqual(least); expect(a.lean).toBeLessThan(20); expect(a.serious).toEqual([]);
  });
  it('plays a tank just as well for blue', () => expect(alone(on('tank6'), 15.2, 'blue').points).toBeGreaterThanOrEqual(40));
  it.each([['six-wheel tank', () => on('tank6')], ['drift tank', () => structuredClone(DRIFT_ROBOT)]] as [string, () => RobotConfig][])('goes from one toggle to the one opposite without a stop in between: %s', (_, make) => {
    const s = new Session(mj, { kind: 'h2h', seed: 1, bare: true, skipAuton: true, entries: [{ config: make(), alliance: 'red', x: 60 * IN, y: 6 * IN, heading: 270, driver: 'none' }] }); s.match.start(); const r = s.sim.robots[0], p = new Pilot(r, s.match, s.board, { speed: 1, sloppy: 0, dwell: 0 }), task = p.flip('W', 'R'); // its back to the wall and level with the toggle, only on the wrong side of the field
    let t = 0, still = 0; for (; t < 8; t += 0.01) { p.tick(); if (task.next().done) break; s.tick(); if (Math.abs(r.pos[0]) < 0.9 && r.speed < 0.05) still += 0.01; } expect(s.sim.toggleColor('W')).toBe('R'); expect(still).toBeLessThan(0.3); expect(t).toBeLessThan(5.5);
  });
  it('turns toggles with a separate toggle mechanism, even without the built-in roller', () => {
    const c = bare(on('x')); c.mechs = [newMech('toggle', 1, { at: 'back', motors: [{ port: 9, cartridge: 200, half: true }], keys: { a: 'LEFT', b: 'RIGHT', turn: '', spread: '' } })];
    expect(aiProblem(c)).toBeNull();
    const a = alone(c, 15.2); expect(a.done.flips).toBe(2); expect(a.done.failed).toBe(0); expect(a.points).toBeGreaterThanOrEqual(30); expect(a.serious).toEqual([]);
  });
  it('turns toggles with robots that cannot place anything', () => { for (const c of [ready('conveyor'), lifted(on('x'), 'none')]) { expect(aiProblem(c)).toMatch(/still turns toggles/); expect(alone(c, 15.2).done.flips).toBe(2); } });
  it('says what it cannot do with a robot', () => {
    for (const p of PRESETS) expect(aiProblem(p.make()) === null, p.id).toBe(p.id !== 'conveyor'); expect(aiProblem(lifted(on('x'), 'none'))).toMatch(/no lift/); expect(aiProblem(bare(on('x')))).toMatch(/toggle roller/); expect(aiProblem(lifted(on('x'), 'arm'))).toMatch(/stacks low/); expect(aiProblem(bare(ready('conveyor')))).toMatch(/get in the way/);
  });
});
