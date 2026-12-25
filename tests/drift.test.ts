// examples/drift-mpc, built and run exactly as a user's PROS project would be, against the full physics.
import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import load from '@mujoco/mujoco';
import { build } from '../server/build.ts';
import { Program } from '../server/program.ts';
import { applyCommands, encodeSensors } from '../src/core/device.ts';
import { planPath } from '../src/core/path.ts';
import { DEFAULT_ROBOT, DRIFT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { driftProblem } from '../src/core/drift.ts';
import { checkRoutine, exportCode, type Routine, type Step } from '../src/core/routine.ts';
import { Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';

const EXAMPLE = path.resolve('examples/drift-mpc'), temps: string[] = []; afterAll(() => temps.forEach(d => rmSync(d, { recursive: true, force: true })));
/** A copy of the example with one of its files changed. */
function variant(file: string, change: (s: string) => string) {
  const d = mkdtempSync(path.join(tmpdir(), 'drift-')); temps.push(d); for (const f of ['include', 'src', 'project.pros', 'Makefile', 'common.mk']) cpSync(path.join(EXAMPLE, f), path.join(d, f), { recursive: true });
  const f = path.join(d, file), was = readFileSync(f, 'utf8'), now = change(was); expect(now).not.toBe(was); writeFileSync(f, now); return d;
}
const HORSESHOE = [[-48, -24], [-18, -26], [6, 0], [-18, 26], [-48, 24]], SLALOM = [[-48, 24], [-30, 0], [-6, -20], [14, 0], [32, 20], [52, 0]];
const drift = (p: number[][], more = {}) => ({ t: 'path', mode: 'drift', points: p.slice(0, -1).map(([x, y]) => ({ x, y })), x: p.at(-1)![0], y: p.at(-1)![1], ...more }) as Extract<Step, { t: 'path' }>;
async function drive(dir: string, o: { points?: number[][]; start?: number[]; seconds?: number; config?: RobotConfig; button?: boolean } = {}) {
  const b = await build(dir); expect(b.errors).toEqual([]);
  const [x, y, heading] = o.start ?? [-48, -24, 90], line = planPath(DRIFT_ROBOT, { x, y, heading }, drift((o.points ?? HORSESHOE).slice(1))).nodes;
  const s = new Session(await load(), { kind: 'practice', practice: o.button ? 'driver' : 'auton', bare: true, seed: 3, entries: [{ config: o.config ?? DRIFT_ROBOT, alliance: 'red', x: x * IN, y: y * IN, heading, driver: 'none', code: true }] });
  const r = s.sim.robots[0], logs: string[] = [], p = new Program(b.bin!, t => logs.push(...t.trim().split('\n'))); let ms = 0, ready = false, at = 0, worst = 0, slip = 0, time = 0;
  const tick = async () => { const c = applyCommands(s, r, await p.exchange(encodeSensors(s, 0, ms))); ms += 10; logs.push(...c.logs); ready = c.ready; s.tick(); };
  for (let i = 0; i < 500 && !ready && !p.exited; i++) await tick();
  s.match.start();
  for (let i = 0; i < (o.seconds ?? 8) * 100 && !p.exited; i++) {
    s.pads[0].buttons = o.button && i < 20 ? 256 : 0; await tick();
    const px = r.pos[0] / IN, py = r.pos[1] / IN; let d = 1e9, j = at;
    for (let k = at; k < line.length && line[k].s < line[at].s + 12; k++) { const q = Math.hypot(line[k].x - px, line[k].y - py); if (q < d) { d = q; j = k; } }
    if (!time && at >= line.length - 3 && Math.hypot(...r.velocity.slice(0, 2)) < 2 * IN) time = i / 100; at = j; const v = r.velocity; if (at >= line.length - 3) continue; worst = Math.max(worst, d);
    if (Math.hypot(v[0], v[1]) > 12 * IN) { const a = Math.atan2(v[1], v[0]) - r.yaw; slip = Math.max(slip, Math.abs(Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI)); }
  }
  const faces = r.heading, text = logs.join('\n'), solver = /solver (\d+) us worst, (\d+) late/.exec(text), end = [r.pos[0] / IN, r.pos[1] / IN]; p.kill(); s.dispose();
  return { worst, slip, end, text, time, faces, us: Number(solver?.[1]), late: Number(solver?.[2]) };
}

describe.concurrent('drift MPC example', () => {
  it('slides round the horseshoe, on the path and inside the Brain\'s time budget', async () => {
    const r = await drive(EXAMPLE); expect(r.text).toContain('horseshoe finished');
    expect(r.worst).toBeLessThan(2); expect(r.slip).toBeGreaterThan(65); expect(r.time).toBeLessThan(4);
    expect(Math.hypot(r.end[0] + 48, r.end[1] - 24)).toBeLessThan(3); expect(r.us).toBeGreaterThan(500); expect(r.us).toBeLessThan(3000); expect(r.late).toBe(0);
  }, 90000);
  it('changes drift direction through the slalom', async () => {
    const d = variant('src/main.cpp', s => s.replace('setPose(-48, -24, 90)', 'setPose(-48, 24, 90)').replace('follow(horseshoe)', 'follow(slalom)').replace('report("horseshoe"', 'report("slalom"'));
    const r = await drive(d, { start: [-48, 24, 90], points: SLALOM });
    expect(r.text).toContain('slalom finished'); expect(r.worst).toBeLessThan(2); expect(r.slip).toBeGreaterThan(60); expect(r.time).toBeLessThan(5.2); expect(r.late).toBe(0);
  }, 90000);
  it('copes with rollers that drag less than the model says', async () => {
    const c = structuredClone(DRIFT_ROBOT); c.drive.rollingResistance = 0.0175; const r = await drive(EXAMPLE, { config: c });
    expect(r.text).toContain('horseshoe finished'); expect(r.worst).toBeLessThan(2.5);
  }, 90000);
  it('is late here when it would be late on a Brain', async () => {
    const d = variant('include/drift/mpc.hpp', s => s.replace('kIterations = 2', 'kIterations = 30')), f = path.join(d, 'src/drift/mpc.cpp');
    writeFileSync(f, readFileSync(f, 'utf8').replace('if (!(j < cost_)) break;', 'if (!(j < cost_)) continue;'));
    const r = await drive(d); expect(r.us).toBeGreaterThan(10000); expect(r.late).toBeGreaterThan(100); expect(r.text).toContain('without a delay');
  }, 90000);
  it('measures the roller friction of the floor', async () => {
    const c = structuredClone(DRIFT_ROBOT); c.drive.rollingResistance = 0.035; // sideways friction is twice this
    const r = await drive(EXAMPLE, { config: c, button: true, start: [-40, 0, 90], seconds: 5 }); expect(Number(/rollerDrag = ([\d.]+)/.exec(r.text)?.[1])).toBeCloseTo(0.07, 2);
  }, 90000);
});
const ZIGZAG = [[-54, 0], [-30, 14], [-12, -14], [10, 14], [30, -14], [54, 0]];
/** The drift tank on another drive; `axles` turns those wheels of each side into traction wheels. */
const rubber = (p: 'tank4' | 'tank6' | 'tank8', axles: number[] = []) => { const c = structuredClone(DRIFT_ROBOT); c.drive.preset = p; c.drive.groups = driveGroups(p); for (const g of c.drive.groups) for (const i of axles) g.wheels[i].type = 'traction'; return c; };
const rehearse = async (c: RobotConfig, start: Routine['start'], steps: Step[]) => {
  const s = new Session(await load(), { kind: 'practice', bare: true, entries: [{ config: c, alliance: 'red', x: start.x * IN, y: start.y * IN, heading: start.heading, routine: { name: 't', start, steps }, driver: 'none' }] }); s.match.start();
  const r = s.sim.robots[0]; let slip = 0; for (let i = 0; i < 2500 && !s.runners[0]!.done; i++) { s.tick(); const v = r.velocity, a = Math.atan2(v[1], v[0]) - r.yaw; if (Math.hypot(v[0], v[1]) > 12 * IN) slip = Math.max(slip, Math.abs(Math.atan2(Math.sin(a), Math.cos(a)) * 180 / Math.PI)); }
  const o = { x: r.pos[0] / IN, y: r.pos[1] / IN, heading: r.heading, log: s.runners[0]!.log, time: s.runners[0]!.time, slip }; s.dispose(); return o;
};
describe.concurrent('drift steps in the path maker', () => {
  const start = { x: -48, y: -24, heading: 90 };
  it('drift both paths fast and close to the line', async () => {
    for (const [p, most] of [[HORSESHOE, 4], [SLALOM, 5.2]] as const) { const o = await rehearse(DRIFT_ROBOT, { x: p[0][0], y: p[0][1], heading: 90 }, [drift(p.slice(1))]); expect(o.log[0]!.late).toBeFalsy(); expect(o.log[0]!.stray).toBeLessThan(2); expect(o.log[0]!.off).toBeLessThan(1.5); expect(o.time).toBeLessThan(most); expect(o.slip).toBeGreaterThan(65); }
  }, 60000);
  it('slide less when asked to, and carry on with the next steps from the right place', async () => {
    const calm = await rehearse(DRIFT_ROBOT, start, [drift(HORSESHOE.slice(1), { slip: 40, speed: 0.6 })]); expect(calm.slip).toBeLessThan(60); expect(calm.log[0]!.stray).toBeLessThan(2);
    const o = await rehearse(DRIFT_ROBOT, start, [drift(HORSESHOE.slice(1), { heading: 180 }), { t: 'move', x: -48, y: 0 }]); expect(o.log.some(l => l?.late)).toBe(false); expect(Math.hypot(o.x + 48, o.y)).toBeLessThan(2.5);
  }, 60000);
  it('slide tanks with traction wheels through tight corners, faster than a motion profile', async () => {
    for (const b of [rubber('tank6'), rubber('tank8'), rubber('tank4', [1])]) {
      expect(driftProblem(b)).toBeNull();
      const [o, plain] = await Promise.all(['drift', 'profile'].map(mode => rehearse(b, { x: -54, y: 0, heading: 52 }, [drift(ZIGZAG.slice(1), { mode })])));
      expect(o.log[0]!.late).toBeFalsy(); expect(o.log[0]!.stray).toBeLessThan(3.2); expect(o.log[0]!.off).toBeLessThan(2.5); expect(o.slip).toBeGreaterThan(20); expect(o.time).toBeLessThan(plain.time - 0.2);
      const wide = await rehearse(b, start, [drift(HORSESHOE.slice(1))]); expect(wide.log[0]!.stray).toBeLessThan(1.5); expect(wide.time).toBeLessThan(3.8);
    }
  }, 60000);
  it('refuse a tank with traction wheels at both ends, which the motors cannot make slide', () => {
    const b = rubber('tank4', [0, 1]); expect(driftProblem(b)).toBe('scrub'); expect(checkRoutine({ name: 't', start, steps: [drift([[-24, -20], [0, 0]])] }, b)[0].text).toContain('traction wheels at both ends');
  });
  it('fall back to a motion profile, and say so, on robots that cannot drift', async () => {
    const plain = structuredClone(DEFAULT_ROBOT); plain.drive.preset = 'tank4'; plain.drive.groups = driveGroups('tank4'); expect(driftProblem(plain)).toBe('sensor'); expect(driftProblem(DEFAULT_ROBOT)).toBe('wheels'); expect(driftProblem(DRIFT_ROBOT)).toBeNull();
    const step = drift([[-24, -20], [0, 0]]); expect(checkRoutine({ name: 't', start, steps: [step] }, plain)[0].text).toContain('tracking wheel'); const o = await rehearse(DEFAULT_ROBOT, start, [step]); expect(o.log[0]!.late).toBeFalsy();
  }, 60000);
  it.each([['omni', DRIFT_ROBOT, HORSESHOE, 65], ['traction', rubber('tank6'), ZIGZAG, 18]] as const)('export to C++ that builds and drives the same way: %s', async (_, robot, line, least) => {
    const start = { x: line[0][0], y: line[0][1], heading: line === ZIGZAG ? 52 : 90 }, [ex, ey] = line.at(-1)!, side = (s: number) => robot.drive.groups.find(g => Math.sign(g.wheels[0].y) === s)!.motors.map(m => m.port).join(', ');
    const steps = [drift(line.slice(1)), { t: 'turn', heading: 90 } as Step], code = exportCode({ name: 'Horse', start, steps }, robot, 'LemLib'); expect(code).not.toMatch(/NaN|undefined/);
    // A stand-in for the chassis of LemLib: only the calls the export makes. It counts in rotations, as LemLib does.
    const d = variant('src/main.cpp', () => `#include "main.h"\n#include <cmath>\npros::Imu imu(10); pros::MotorGroup lm({${side(1)}}), rm({${side(-1)}});\nstruct Pose { float x, y, theta; };\nstruct Chassis { Pose p{}; void setPose(float x, float y, float t) { p = {x, y, t}; printf("pose %.1f %.1f %.0f\\n", x, y, t); } Pose getPose() { return p; } void waitUntilDone() {}\n void turnToHeading(float h, int ms) { const double r0 = imu.get_rotation(); for (int t = 0; t < ms; t += 10) { double e = std::remainder(h - p.theta - (imu.get_rotation() - r0), 360); lm.move_voltage(e * 120); rm.move_voltage(-e * 120); pros::delay(10); } } } chassis;\n${code}\nvoid initialize() { imu.reset(true); lm.set_encoder_units_all(pros::MotorUnits::rotations); rm.set_encoder_units_all(pros::MotorUnits::rotations); Horse_init(); }\nvoid disabled() {}\nvoid competition_initialize() {}\nvoid opcontrol() {}\nvoid autonomous() { Horse(); }\n`);
    const [a, b] = await Promise.all([drive(d, { seconds: 7, config: robot, points: line as unknown as number[][], start: [start.x, start.y, start.heading] }), rehearse(robot, start, [steps[0]])]); expect(a.worst).toBeLessThan(3); expect(a.slip).toBeGreaterThan(least); expect(a.late || 0).toBe(0); expect(Math.hypot(a.end[0] - ex, a.end[1] - ey)).toBeLessThan(2.5); expect(Math.abs(a.time - b.time)).toBeLessThan(0.4); expect(Math.abs(a.faces - 90)).toBeLessThan(8);
    for (const l of ['HoloLib', 'RW-Template'] as const) expect(exportCode({ name: 'Horse', start, steps }, robot, l)).toContain('drifter.follow(Horse_drift1)');
  }, 90000);
});
describe('clear floor', () => {
  it('has no pins, cups or preload, and keeps it that way', async () => {
    const s = new Session(await load(), { kind: 'practice', bare: true, entries: [{ config: DRIFT_ROBOT, alliance: 'red', x: 0, y: 0, heading: 90, driver: 'none' }] }); s.match.start();
    for (let i = 0; i < 400; i++) s.tick(); // lost pieces return after 2 s
    expect([...s.sim.pins, ...s.sim.cups].filter(o => !s.sim.outOfField(o))).toEqual([]); s.dispose();
  });
  it('spare preloads stay beside the field, and a held one does not carry the robot', async () => {
    const s = new Session(await load(), { kind: 'practice', entries: [{ config: DRIFT_ROBOT, alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'none' }] }), inside = () => [...s.sim.pins, ...s.sim.cups].filter(o => !s.sim.outOfField(o)).length, n = inside(); s.match.start();
    for (let i = 0; i < 400; i++) s.tick(); expect(inside()).toBe(n); expect(s.sim.robots[0].normal.reduce((a, b) => a + b)).toBeGreaterThan(0.97 * 9.81 * DRIFT_ROBOT.massKg); s.dispose();
  });
});
