// The newer routine steps as exported C++: built with real PROS headers, and run against the simulation where HoloLib is at hand.
import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import load from '@mujoco/mujoco';
import { build } from '../server/build.ts';
import { Program } from '../server/program.ts';
import { Session } from '../src/core/session.ts';
import { applyCommands, encodeSensors } from '../src/core/device.ts';
import { exportCode, type Library, type Routine, type Step } from '../src/core/routine.ts';
import { newSensorCond, readsOf, refOf } from '../src/core/conds.ts';
import { DEFAULT_ROBOT, driveGroups, newSensor, SENSORS, type RobotConfig, type Sensor, type SensorKind } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';

const HOLO = process.env.PROS_PROJECT ?? path.join(homedir(), 'Desktop/Projects/HoloLib/HoloLib'), temps: string[] = []; afterAll(() => temps.forEach(d => rmSync(d, { recursive: true, force: true })));
const make = (...s: Sensor[]): RobotConfig => ({ ...structuredClone(DEFAULT_ROBOT), sensors: [...structuredClone(DEFAULT_ROBOT.sensors), ...s] }), put = (k: SensorKind, port: number, o: Partial<Sensor> = {}, a = '', b = ''): Sensor => ({ ...newSensor(k, port, a, b), on: 'base', ...o });
const front = put('distance', 12, { x: 6.5, y: 0, z: 9, yaw: 0 }), gps = put('gps', 14, { x: -5.5, y: 0, z: 9, yaw: 180 });
const ALL = make(...(Object.keys(SENSORS) as SensorKind[]).filter(k => k !== 'imu').map((k, i) => (SENSORS[k].wire === 'smart' ? put(k, 11 + i) : put(k, 21, {}, 'ABCDEFGH'[['encoder', 'pot', 'switch', 'line', 'ultrasonic', 'gyro', 'accel'].indexOf(k)], 'H'))));
const STEPS: Step[] = [
  { t: 'move', x: -34, y: -12, heading: 90, wait: false }, { t: 'until', on: { c: 'driven', inches: 6 } }, { t: 'until', on: { c: 'left', inches: 6 } }, { t: 'until', on: { c: 'near', x: -34, y: -12, inches: 4 }, stop: true }, { t: 'until', on: { c: 'heading', deg: 90 } }, { t: 'if', on: { c: 'arrived' }, n: 1 }, { t: 'lift', height: 4 }, { t: 'until', on: { c: 'arrived' } },
  { t: 'until', on: { c: 'time', s: 3 } }, { t: 'lift', height: 8, wait: false }, { t: 'until', on: { c: 'lift', cmp: 'gt', inches: 5 } }, { t: 'seek', dir: 'back', on: { c: 'driven', inches: 8 } }, { t: 'seek', dir: 'forward', on: { c: 'lift', cmp: 'lt', inches: 1 }, most: 5, timeout: 1, stop: true }, { t: 'toggle', q: 'W', color: 'R' }, { t: 'toggle', q: 'S', color: 'B' }, { t: 'square', dir: 'back' }, { t: 'square', dir: 'left', timeout: 2 }, { t: 'move', x: -34, y: -30, heading: 90 },
  ...ALL.sensors.flatMap(s => readsOf(s).flatMap((r): Step[] => { const on = newSensorCond(s, r); return [{ t: 'until', on, timeout: 0.1 }, { t: 'if', on: { ...on, ...(r.yes ? { cmp: 'no' as const } : { cmp: 'gt' as const }) } as typeof on, n: 2 }, { t: 'if', on, n: 1 }, { t: 'wait', ms: 1, note: 'inner' }, { t: 'seek', dir: 'forward', on, most: 1, timeout: 0.1 }]; })),
  { t: 'fix', at: refOf(ALL.sensors.find(s => s.kind === 'gps')!) }, { t: 'fix', at: refOf(ALL.sensors.find(s => s.kind === 'distance')!), wall: 'N' }, { t: 'fix', at: refOf(ALL.sensors.find(s => s.kind === 'ultrasonic')!), wall: 'E' },
];
/** Repeats, groups, "otherwise", joined conditions, things on the way, slow ends, turn styles and shared values. */
const BLOCKS = (tank: boolean): Routine => ({ name: 'blocks', start: { x: -58, y: -12, heading: 90 }, vars: [{ name: 'calm speed', value: 50 }, { name: 'high up', value: 7 }], steps: [
  { t: 'group', name: 'go and lift', n: 3, note: 'twice' }, { t: 'move', x: -44, y: -6, ...(tank ? {} : { heading: 90 }), speed: 0.5, slow: { inches: 5, speed: 0.3 }, marks: [{ at: 30, do: { t: 'lift', height: 5 } }, { at: 90, do: { t: 'wrist', deg: 90 } }], use: { speed: 'calm speed' } }, { t: 'path', mode: 'pursuit', points: [{ x: -40, y: -2 }], x: -34, y: 0, speed: 0.5, slow: { inches: 6, speed: 0.4 }, marks: [{ at: 50, do: { t: 'claw', closed: false } }], use: { speed: 'calm speed' } }, { t: 'lift', height: 7, use: { height: 'high up' } },
  { t: 'repeat', times: 2, on: { c: 'any', of: [{ c: 'time', s: 40 }, { c: 'not', of: [{ c: 'lift', cmp: 'gt', inches: 1 }] }] }, n: 1 }, { t: 'turn', heading: 180, way: 'left', speed: 0.8 }, { t: 'repeat', times: 2, n: 1 }, { t: 'wait', ms: 40 },
  { t: 'if', on: { c: 'all', of: [{ c: 'time', s: 0.1 }, { c: 'near', x: -34, y: 0, inches: 5 }] }, n: 1 }, { t: 'lift', height: 9 }, { t: 'else', n: 1 }, { t: 'lift', height: 1 }, { t: 'turn', heading: 0, at: { x: -34, y: 40 }, tail: true }, ...(tank ? [{ t: 'turn', heading: 90, swing: 'left' }, { t: 'turn', heading: 180, swing: 'right', way: 'right', speed: 0.6 }] as Step[] : []), { t: 'call', name: 'go and lift', dx: 2, dy: -3 } ] });
/** Just enough of a library's interface for the exported calls to compile against. */
const STAND_IN: Record<Exclude<Library, 'HoloLib'>, string> = {
  LemLib: 'namespace lemlib { enum class AngularDirection { AUTO, CW_CLOCKWISE, CCW_COUNTERCLOCKWISE }; enum class DriveSide { LEFT, RIGHT }; } struct Pose { float x, y, theta; }; struct P { bool forwards = true; lemlib::AngularDirection direction = lemlib::AngularDirection::AUTO; float maxSpeed = 127, minSpeed = 0, earlyExitRange = 0; }; struct Chassis { Pose getPose(bool = false) { return {}; } void setPose(float, float, float) {} void moveToPoint(float, float, int, P = {}, bool = true) {} void moveToPose(float, float, float, int, P = {}, bool = true) {} void turnToHeading(float, int, P = {}, bool = true) {} void turnToPoint(float, float, int, P = {}, bool = true) {} void swingToHeading(float, lemlib::DriveSide, int, P = {}, bool = true) {} void swingToPoint(float, float, lemlib::DriveSide, int, P = {}, bool = true) {} void waitUntil(float) {} void waitUntilDone() {} void cancelAllMotions() {} bool isInMotion() { return false; } } chassis;',
  'RW-Template': 'struct Pose { double x, y, theta; }; Pose getPose() { return {}; } void setPose(double, double, double) {} void waitForMotion() {} void cancelMotion() {} void waitUntilTraveled(double) {} template <class F> void runAsync(F f) { f(); } void moveToPoint(double, double, int, int, bool, double = 12) {} void strafeToPose(double, double, double, int, bool, double = 12) {} void boomerang(double, double, int, double, double, int, bool, double = 12) {} void turnToAngle(double, int, bool = true, double = 12) {}',
};
async function run(rt: Routine, config: RobotConfig, seconds: number, off = { x: 0, y: 0, heading: 0 }) {
  const d = mkdtempSync(path.join(tmpdir(), 'pros-')); temps.push(d); for (const f of ['include', 'src', 'project.pros', 'common.mk']) cpSync(path.join(HOLO, f), path.join(d, f), { recursive: true });
  const f = path.join(d, 'src/main.cpp'), m = readFileSync(f, 'utf8'), i = m.indexOf('void autonomous()'), j = m.indexOf('\n}', i) + 2; writeFileSync(f, `${m.slice(0, i)}${exportCode(rt, config, 'HoloLib')}\nvoid autonomous() { ${rt.name}(); printf("finished\\n"); }\n${m.slice(j)}`);
  const b = await build(d); expect(b.errors).toEqual([]);
  const s = new Session(await load(), { kind: 'h2h', seed: 3, entries: [{ config, alliance: 'red', x: (rt.start.x + off.x) * IN, y: (rt.start.y + off.y) * IN, heading: rt.start.heading + off.heading, driver: 'none', code: true }] }), logs: string[] = [], p = new Program(b.bin!, o => logs.push(...o.trim().split('\n'))); let ms = 0, ready = false, sec = 0;
  const tick = async () => { const o = applyCommands(s, s.sim.robots[0], await p.exchange(encodeSensors(s, 0, ms))); ms += 10; logs.push(...o.logs); ready = o.ready; s.tick(); }; for (let k = 0; k < 500 && !ready && !p.exited; k++) await tick();
  s.match.start(); for (let k = 0; k < seconds * 100 && !p.exited && !logs.some(l => l.includes('finished')); k++) { await tick(); sec = k / 100; }
  for (let k = 0; k < 40 && !p.exited; k++) await tick(); const r = s.sim.robots[0], out = { x: r.pos[0] / IN, y: r.pos[1] / IN, heading: r.heading, lift: r.liftIn, W: s.sim.toggleColor('W'), S: s.sim.toggleColor('S'), sec, logs, exited: p.exited }; p.kill(); s.dispose(); return out;
}
describe('exported steps', () => {
  it('leaves a routine without the new steps as it was', () => { const t = exportCode({ name: 'a', start: { x: 0, y: 0, heading: 0 }, steps: [{ t: 'move', x: 9, y: 9, wait: false }, { t: 'until', inches: 4 }] }, DEFAULT_ROBOT); expect(t).toContain('chassis.waitUntil(4);'); expect(t).not.toMatch(/sim_(at|wait|mark|drive)/); });
  it('writes valid code for a sensor that is gone', () => { const t = exportCode({ name: 'a', start: { x: 0, y: 0, heading: 0 }, steps: [{ t: 'until', on: newSensorCond(front) }] }, DEFAULT_ROBOT); expect(t).toContain('return false /* this sensor is not on the robot */;'); });
});
describe.skipIf(!existsSync(path.join(HOLO, 'include/api.h')))('exported steps with real PROS headers', () => {
  it.each(['LemLib', 'RW-Template'] as const)('compiles every step and every sensor for %s', async lib => {
    const d = mkdtempSync(path.join(tmpdir(), 'pros-')), c = structuredClone(ALL); if (lib === 'LemLib') { c.drive.preset = 'tank4'; c.drive.groups = driveGroups('tank4'); } temps.push(d); mkdirSync(path.join(d, 'src')); symlinkSync(path.join(HOLO, 'include'), path.join(d, 'include')); writeFileSync(path.join(d, 'project.pros'), '{}');
    writeFileSync(path.join(d, 'src/main.cpp'), `#include "main.h"\n#include <algorithm>\n#include <cmath>\nnamespace lib {\n${STAND_IN[lib]}\n}\nusing namespace lib;\nnamespace first {\n${exportCode({ name: 'every', start: { x: -58, y: -12, heading: 90 }, steps: STEPS }, c, lib)}\n}\nnamespace more {\n${exportCode(BLOCKS(lib === 'LemLib'), c, lib)}\n}\nvoid initialize(){} void disabled(){} void competition_initialize(){} void opcontrol(){}\nvoid autonomous(){ first::every(); more::blocks(); }\n`);
    expect((await build(d)).errors).toEqual([]);
  }, 120000);
  it('runs every step and every sensor in HoloLib to the end', async () => { const r = await run({ name: 'every', start: { x: -58, y: -12, heading: 90 }, steps: STEPS }, ALL, 60); expect(r.exited).toBeNull(); expect(r.logs.filter(l => /not on the|not simulated|plugged/.test(l))).toEqual([]); expect(r.logs.join('\n')).toContain('finished'); }, 180000);
  it('runs repeats, groups and things on the way on HoloLib as the simulator does', async () => { const r = await run(BLOCKS(false), make(), 60); expect(r.exited).toBeNull(); expect(r.logs.join('\n')).toContain('finished'); expect(r.sec).toBeLessThan(15); expect(Math.hypot(r.x + 32, r.y + 3)).toBeLessThan(2); expect(r.lift).toBeCloseTo(7, 0); }, 120000);
  it('turns toggles to the colours the routine asks for', async () => {
    const w = await run({ name: 'flip', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'toggle', q: 'W', color: 'B' }, { t: 'toggle', q: 'W', color: 'R' }] }, make(), 20), s = await run({ name: 'near', start: { x: -6, y: -60, heading: 0 }, steps: [{ t: 'toggle', q: 'S', color: 'B' }] }, make(), 12); expect([w.W, s.S]).toEqual(['R', 'B']);
  }, 180000);
  it('finds its position again with its back on a wall', async () => {
    const r = await run({ name: 'sq', start: { x: -58, y: -36, heading: 90 }, steps: [{ t: 'square', dir: 'back' }, { t: 'move', x: -50, y: -36, heading: 90, speed: 0.3 }] }, make(), 12, { x: 1.5, y: 0, heading: 2 });
    expect(r.x).toBeCloseTo(-50, 0); expect(Math.abs(((r.heading - 90 + 540) % 360) - 180)).toBeLessThan(1);
  }, 120000);
  it('drives until its distance sensor nears the wall, corrects its position and chooses by a sensor', async () => {
    const on = { ...newSensorCond(front), v: 12 } as Extract<ReturnType<typeof newSensorCond>, { c: 'sensor' }>;
    const r = await run({ name: 'seek', start: { x: -36, y: 0, heading: 270 }, steps: [{ t: 'seek', dir: 'forward', on, speed: 0.15, most: 60, timeout: 8 }, { t: 'fix', at: refOf(gps) }, { t: 'if', on, n: 1 }, { t: 'lift', height: 8 }, { t: 'if', on: { ...on, cmp: 'gt' }, n: 1 }, { t: 'lift', height: 0 }] }, make(front, gps), 14);
    const gap = 70.2 + r.x - 6.5; expect(gap).toBeGreaterThan(8); expect(gap).toBeLessThan(13); expect(r.lift).toBeGreaterThan(7);
  }, 120000);
});
