import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT, driveGroups, type DrivePreset, type RobotConfig } from '../src/core/robot.ts';
import { driveRobot, exportCode, mirrored, type Routine, type Step } from '../src/core/routine.ts';
import { curve, limitsOf, planPath } from '../src/core/path.ts';
import { IN } from '../src/core/field.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
/** A tank drive. `rubber` puts traction wheels on every axle, so the robot has to scrub to turn. */
const tank = (p: DrivePreset, rubber = false): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = p; c.drive.groups = driveGroups(p); if (rubber) for (const g of c.drive.groups) for (const w of g.wheels) w.type = 'traction'; return c; };
/** Pins, cups and goals out of the way, so only the driving is tested. */
const open = (config: RobotConfig, start: Routine['start'], steps?: Step[]) => {
  const s = new Session(mj, { kind: 'practice', entries: [{ config, alliance: 'red', x: start.x * IN, y: start.y * IN, heading: start.heading, routine: steps && { name: 't', start, steps }, driver: 'none' }] }), m = s.sim.model;
  for (let g = 0; g < m.ngeom; g++) if (m.geom_type[g] !== 0 && !s.sim.bodyKind[m.geom_bodyid[g]].startsWith('r0_')) { m.geom_contype[g] = 0; m.geom_conaffinity[g] = 0; } return s;
};
const run = (c: RobotConfig, start: Routine['start'], steps: Step[]) => {
  const s = open(c, start, steps); s.match.start(); for (let i = 0; i < 3000 && !s.runners[0]?.done; i++) s.tick(); const r = s.sim.robots[0], o = { x: r.pos[0] / IN, y: r.pos[1] / IN, heading: r.heading, log: s.runners[0]!.log, time: s.runners[0]!.time }; s.dispose(); return o;
};
const all: [string, RobotConfig][] = [['4 omni', tank('tank4')], ['6 wheel', tank('tank6')], ['8 wheel', tank('tank8')], ['4 traction', tank('tank4', true)], ['6 traction', tank('tank6', true)]];
describe('tank drives', () => {
  it.each(all.slice(3))('%s can turn on the spot', (_, c) => {
    const s = open(c, { x: 0, y: 0, heading: 0 }), r = s.sim.robots[0]; for (let i = 0; i < 20; i++) s.tick(); for (let i = 0; i < 100; i++) { driveRobot(r, 0, 0, 500); s.sim.tick(); } const w = r.imu.rotation; s.dispose(); expect(w).toBeGreaterThan(45);
  });
  it.each(all)('%s reaches points, headings and turns', (n, c) => {
    const o = run(c, { x: -30, y: -30, heading: 0 }, [{ t: 'move', x: -30, y: 0 }, { t: 'move', x: 10, y: 10 }, { t: 'turn', heading: 180 }, { t: 'move', x: 20, y: -24, heading: 135 }]);
    console.log(n, o.time.toFixed(1), o.x.toFixed(1), o.y.toFixed(1), o.heading.toFixed(0), o.log.map(l => l?.off?.toFixed(1))); expect(o.log.some(l => l?.late)).toBe(false); expect(Math.hypot(o.x - 20, o.y + 24)).toBeLessThan(n === '4 omni' ? 6 : 3); expect(Math.abs(o.heading - 135)).toBeLessThan(5);
  });
});
const bend = (mode: 'pursuit' | 'profile', more = {}): Step => ({ t: 'path', mode, points: [{ x: -24, y: -14 }, { x: -6, y: 12 }], x: 20, y: 16, ...more }), from = { x: -36, y: -30, heading: 30 };
it('says what the robot ran into', () => {
  const rt: Routine = { name: 'h', start: { x: -50, y: -36, heading: 90 }, steps: [{ t: 'move', x: -14, y: -47 }] }, s = new Session(mj, { kind: 'practice', entries: [{ config: tank('tank6'), alliance: 'red', x: -50 * IN, y: -36 * IN, heading: 90, routine: rt, driver: 'none' }] });
  s.match.start(); for (let i = 0; i < 800 && !s.runners[0]?.done; i++) s.tick(); const l = s.runners[0]!.log[0]!; s.dispose(); expect(l.hit).toBe('goal Red 3');
});
describe('paths', () => {
  it('curves pass through every point and end the way they are told', () => {
    const c = curve([{ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 40, y: 20 }], 0, 180); for (const q of [[0, 0], [10, 20], [40, 20]]) expect(Math.min(...c.map(p => Math.hypot(p.x - q[0], p.y - q[1])))).toBeLessThan(0.3);
    expect(c[0].th).toBe(0); expect(c.at(-1)!.th).toBe(180); expect(c.every(p => Number.isFinite(p.k))).toBe(true);
  });
  it.each(all)('%s: profiles stay inside what the robot can do', (_, c) => {
    const l = limitsOf(c), { nodes: n } = planPath(c, from, bend('profile') as Extract<Step, { t: 'path' }>); expect(n[0].v).toBe(0); expect(n.at(-1)!.v).toBe(0);
    n.forEach((q, i) => { expect(q.v).toBeLessThanOrEqual(l.v + 1e-6); expect(q.v * q.v * Math.abs(q.k)).toBeLessThanOrEqual(l.side + 1e-6); expect(q.a).toBeLessThanOrEqual(l.accel + 1e-6); expect(q.a).toBeGreaterThanOrEqual(-l.accel - 1e-6); if (i) expect(q.t).toBeGreaterThan(n[i - 1].t); });
  });
  it.each([['6 wheel', tank('tank6'), 3], ['4 traction', tank('tank4', true), 5], ['X-drive', DEFAULT_ROBOT, 1]] as [string, RobotConfig, number][])('%s follows a curve both ways', (n, c, most) => {
    const a = run(c, from, [bend('profile')]), b = run(c, from, [bend('pursuit')]); console.log(n, a.log, b.log);
    for (const o of [a, b]) { expect(o.log[0]!.late).toBeFalsy(); expect(Math.hypot(o.x - 20, o.y - 16)).toBeLessThan(3); } expect(a.log[0]!.stray).toBeLessThan(most); expect(b.log[0]!.stray).toBeLessThan(6);
  });
  it('drives a curve backwards and arrives facing as asked', () => { const o = run(tank('tank6'), { ...from, heading: 210 }, [bend('profile', { dir: 'back', heading: 270 })]); expect(o.log[0]!.late).toBeFalsy(); expect(Math.hypot(o.x - 20, o.y - 16)).toBeLessThan(3); expect(Math.abs(o.heading - 270)).toBeLessThan(5); });
  it('exports and mirrors', () => {
    const r: Routine = { name: 'P', start: from, steps: [bend('profile'), bend('pursuit', { x: -20, wait: false })] }; expect(mirrored(mirrored(r))).toEqual(r);
    for (const l of ['LemLib', 'HoloLib', 'RW-Template', 'EZ-Template', 'JAR-Template'] as const) { const t = exportCode(r, tank('tank6'), l); expect(t).toContain('P_profile1[][6]'); expect(t.indexOf('P_profile1[]')).toBeLessThan(t.indexOf('void P()')); expect(t).not.toMatch(/NaN|undefined/); }
  });
});
