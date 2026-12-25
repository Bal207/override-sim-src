import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT, type CadPart, type RobotConfig } from '../src/core/robot.ts';
import { driveRobot } from '../src/core/routine.ts';
import { IN } from '../src/core/field.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
/** Deepest overlap in millimetres of each kind of touching pair, robots left out. */
function overlap(s: Session, worst: Record<string, number>) {
  const m = s.sim, c = m.data.contact, g = m.model.geom_bodyid;
  for (let j = 0; j < c.size(); j++) { const k = c.get(j)!, n = [m.bodyKind[g[k.geom1]], m.bodyKind[g[k.geom2]]].map(x => x.replace(/\d+/g, '')).sort().join('/'); if (!/^r_|\/r_/.test(n)) worst[n] = Math.max(worst[n] ?? 0, -k.dist * 1000); k.delete(); } c.delete(); return worst;
}
describe('objects stay solid', () => {
  it('starts without overlaps, settles in place and never sinks in when a robot ploughs through', () => {
    const s = new Session(mj, { kind: 'practice', seed: 2, entries: [{ config: DEFAULT_ROBOT, alliance: 'red', x: -1.5, y: -0.15, heading: 90, driver: 'human' }] }), all = [...s.sim.pins, ...s.sim.cups], at = all.map(o => s.sim.state(o).p);
    expect(Math.max(0, ...Object.values(overlap(s, {})))).toBeLessThan(0.3); for (let i = 0; i < 150; i++) s.tick(); expect(Math.max(0, ...Object.values(overlap(s, {})))).toBeLessThan(0.4);
    expect(Math.max(...all.map((o, i) => Math.hypot(...s.sim.state(o).p.map((v, k) => v - at[i][k]))))).toBeLessThan(0.003);
    s.match.start(); const w = {}; for (let i = 0; i < 900; i++) { s.pads[0] = { axes: [Math.sin(i / 90) * 127, Math.cos(i / 70) * 127, Math.sin(i / 50) * 90, 0], buttons: i % 200 < 4 ? 1 : i % 300 < 60 ? 4 : i % 300 < 120 ? 8 : 0 }; s.tick(); overlap(s, w); }
    console.log('deepest overlap, mm', w); expect(Math.max(...Object.values(w) as number[])).toBeLessThan(3); s.dispose();
  });
});
describe('imported CAD', () => {
  const block = (o: Partial<CadPart>): CadPart => ({ id: 'x', name: 'Block', on: 'base', pos: [0, 0, 0], rot: [0, 0, 0], scale: 1, collide: 'hull', hull: [0, 1, 2, 3, 4, 5, 6, 7].map(i => [i & 1 ? 0.05 : -0.05, i & 2 ? 0.05 : -0.05, i & 4 ? 0.1 : 0]), ...o });
  const reach = (part?: CadPart) => { const c: RobotConfig = structuredClone(DEFAULT_ROBOT); if (part) c.cad.push(part); const s = new Session(mj, { kind: 'practice', entries: [{ config: c, alliance: 'red', x: 40 * IN, y: 0, heading: 90, driver: 'none' }] }), r = s.sim.robots[0]; for (let i = 0; i < 240; i++) { driveRobot(r, 30, 0, 0); s.sim.tick(); } const x = r.pos[0] / IN; expect(r.mat[8]).toBeGreaterThan(0.95); s.dispose(); return x; };
  it('stops at the wall sooner with a solid part on its nose, and not with one that is only for looks', () => {
    const plain = reach(), looks = reach(block({ pos: [14, 0, 3], collide: 'none' })), solid = reach(block({ pos: [14, 0, 3] })), box = reach(block({ pos: [14, 0, 3], collide: 'box' })); console.log({ plain, looks, solid, box });
    expect(Math.abs(looks - plain)).toBeLessThan(0.2); expect(plain - solid).toBeGreaterThan(3); expect(Math.abs(box - solid)).toBeLessThan(0.3);
  });
  it('follows the lift, and a field part stays where it was put', () => { expect(() => reach(block({ on: 'carriage' }))).not.toThrow(); expect(reach(block({ on: 'field', pos: [56, 0, 0] }))).toBeLessThan(reach() - 3); });
  it('survives a flat or tiny part', () => { expect(() => reach(block({ hull: block({}).hull.map(([x, y]) => [x, y, 0]), collide: 'box', pos: [0, 0, 10] }))).not.toThrow(); expect(() => reach(block({ hull: block({}).hull.map(([x, y]) => [x, y, 0]), pos: [0, 0, 10] }))).not.toThrow(); expect(() => reach(block({ hull: [[0, 0, 0], [0.1, 0, 0], [0.2, 0, 0], [0.3, 0, 0]] }))).not.toThrow(); });
});
describe('unusual robots', () => {
  it.each([['no wheels', (c: RobotConfig) => { c.drive.groups = []; }], ['a group with no motor', (c: RobotConfig) => { c.drive.groups[0].motors = []; }], ['a lift with no motor', (c: RobotConfig) => { c.lift.motors = []; }], ['no sensors, wrist or roller', (c: RobotConfig) => { c.sensors = []; c.wrist.on = c.roller.on = false; }], ['two motors on one port', (c: RobotConfig) => { c.lift.motors[1].port = c.lift.motors[0].port; }]] as [string, (c: RobotConfig) => void][])('runs with %s', (_, f) => {
    const c = structuredClone(DEFAULT_ROBOT); f(c); const s = new Session(mj, { kind: 'practice', entries: [{ config: c, alliance: 'red', x: -1, y: -0.8, heading: 0, driver: 'human' }] }); s.match.start(); s.pads[0] = { axes: [0, 100, 40, 0], buttons: 4 }; for (let i = 0; i < 60; i++) s.tick(); expect(s.sim.robots[0].pos.every(Number.isFinite)).toBe(true); s.dispose();
  });
});
