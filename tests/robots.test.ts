import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT, LIFT_NAMES, DRIVE_NAMES, driveGroups, freeAdi, holonomic, liftCartridge, liftPreset, newSensor, power, problems, speedAlong, upgradeRobot, type DrivePreset, type LiftType, type RobotConfig } from '../src/core/robot.ts';
import { driveRobot, exportCode, setLift, type Routine } from '../src/core/routine.ts';
import { IN } from '../src/core/field.ts';
import { robotTree } from '../src/core/parts.ts';
import { PRESETS } from './mech-robots.ts';
import { GAMES } from '../src/games/index.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); });
const withDrive = (p: DrivePreset): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = p; c.drive.groups = driveGroups(p); return c; };
const withLift = (t: LiftType): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.lift = { ...c.lift, ...liftPreset(t), motors: c.lift.motors.map(m => ({ ...m, cartridge: liftCartridge(t) })) }; return c; };
const open = (config: RobotConfig, routine?: Routine) => new Session(mj, { kind: 'practice', entries: [{ config, alliance: 'red', x: (routine?.start.x ?? -36) * IN, y: (routine?.start.y ?? 0) * IN, heading: routine?.start.heading ?? 0, routine, driver: 'none' }] });
const drives = (Object.keys(DRIVE_NAMES) as DrivePreset[]).filter(p => p !== 'custom'), lifts = Object.keys(LIFT_NAMES) as LiftType[];
describe('weight', () => {
  const weighs = (c: RobotConfig) => robotTree(c).bodies.reduce((a, b) => a + b.kg, 0);
  it.each(PRESETS.map(p => [p.id, p.make()] as const))('%s weighs what its settings say', (_, c) => { expect(weighs(c)).toBeCloseTo(c.massKg, 6); });
  it.each(lifts)('with lift %s too', t => { const c = withLift(t); expect(weighs(c)).toBeCloseTo(c.massKg, 6); });
  it.each(GAMES.flatMap(g => g.robots.map(r => [`${g.name}: ${r.name}`, r] as const)))('%s too', (_, c) => { expect(weighs(c)).toBeCloseTo(c.massKg, 6); });
  it.each(lifts.filter(t => t !== 'none'))('rubber bands at 100%% carry the lift: %s', t => {
    const c = withLift(t); c.lift.assist = 1; const s = open(c), r = s.sim.robots[0], at = (n: string) => s.sim.data.qfrc_bias[s.sim.joint('r0_' + n).v] as number, { lifting } = r as unknown as { lifting: number }, e = 0.001;
    const weight = at('lift1') + robotTree(c).links.filter(l => l.b === 'lift1').reduce((a, l) => a + l.k * at(l.a), 0), bands = lifting * ((r.kin.height(e) - r.kin.height(-e)) / (2 * e)) * IN; s.dispose(); expect(bands / weight).toBeGreaterThan(0.9); expect(bands / weight).toBeLessThan(1.1);
  });
});
describe('drivetrains', () => {
  it.each(drives)('%s is legal, stands level and drives as told', p => {
    const c = withDrive(p); expect(problems(c)).toEqual([]); const holo = holonomic(c); expect(holo).toBe(['x', 'mecanum', 'h', 'kiwi', 'x6'].includes(p));
    const go = (f: number, r: number, w: number, s = 45) => { const e = open(c), R = e.sim.robots[0]; for (let i = 0; i < 25; i++) e.tick(); const a = R.pos, up = R.mat[8]; expect(up).toBeGreaterThan(0.999); for (let i = 0; i < s; i++) { driveRobot(R, f, r, w); e.sim.tick(); } const b = R.pos, o = { f: (b[1] - a[1]) / IN, r: (b[0] - a[0]) / IN, w: R.imu.rotation }; e.dispose(); return o; };
    const a = go(30, 0, 0), b = go(0, 24, 0), t = go(0, 0, 150); console.log(p, 'fwd', a, 'right', b, 'turn', t.w.toFixed(0), 'top', speedAlong(c, 1, 0).toFixed(0), 'in/s', power(c));
    expect(a.f).toBeGreaterThan(7); expect(Math.abs(a.r)).toBeLessThan(1); expect(Math.abs(a.w)).toBeLessThan(6); expect(t.w).toBeGreaterThan(30);
    if (holo) { expect(b.r).toBeGreaterThan(p === 'h' ? 1.5 : 3.5); expect(Math.abs(b.f)).toBeLessThan(2); } // open loop, so it may turn a little; an H-drive's one strafe wheel carries little weight
    else expect(Math.abs(b.r)).toBeLessThan(0.3);
  });
  it('traction wheels resist a sideways shove that omni wheels allow', () => {
    const push = (p: DrivePreset) => { const e = open(withDrive(p)), R = e.sim.robots[0], a = R.pos[0]; for (let i = 0; i < 50; i++) { for (let k = 0; k < 10; k++) { e.sim.data.xfrc_applied[R.body * 6] = 15; e.sim.step(); } } const d = Math.abs(R.pos[0] - a); e.dispose(); return d; };
    const omni = push('tank4'), traction = push('tank6'); console.log('shove', omni, traction); expect(omni).toBeGreaterThan(0.1); expect(traction).toBeLessThan(0.02);
  });
  it.each(['tank4', 'tank6', 'kiwi', 'mecanum'] as DrivePreset[])('%s follows a routine with curves and headings', p => {
    const rt: Routine = { name: 't', start: { x: -50, y: 0, heading: 90 }, steps: [{ t: 'move', x: -36, y: 0 }, { t: 'turn', heading: 0 }, { t: 'move', x: -36, y: 12, heading: 0 }, { t: 'move', x: -40, y: -6, heading: 0 }] };
    const e = open(withDrive(p), rt); e.match.start(); let n = 0; while (!e.runners[0]?.done && n++ < 2500) e.tick(); const [x, y] = e.sim.robots[0].pos.map(v => v / IN); console.log(p, n / 100, x.toFixed(2), y.toFixed(2), e.sim.robots[0].heading.toFixed(1)); e.dispose();
    expect(n).toBeLessThan(1400); expect(Math.hypot(x + 40, y + 6)).toBeLessThan(p === 'tank4' ? 6 : 3); // omni wheels slide sideways where motor encoders cannot see it, as on a real robot
  });
});
describe('lifts', () => {
  it.each(lifts)('%s holds the preload, rises to its top and keeps the claw level', t => {
    const c = withLift(t), e = open(c), R = e.sim.robots[0]; expect(problems(c)).toEqual([]); for (let i = 0; i < 40; i++) e.tick();
    const top = R.kin.topIn, fw = e.sim.id('body', 'r0_wrist') * 9; const z0 = e.sim.data.xpos[fw / 3 + 2]; let time = 0;
    for (let i = 0; i < 300; i++) { setLift(R, top); e.sim.tick(); if (!time && R.liftIn > top * 0.95) time = i / 100; }
    const z = (e.sim.data.xpos[fw / 3 + 2] - z0) / IN, level = Math.abs(e.sim.data.xmat[fw + 6]), pin = e.sim.pins.some(p => { const q = e.sim.state(p).p; return Math.abs(q[2] - (R.kin.grip(R.liftQ)[1] + R.pos[2])) < 0.08 && Math.hypot(q[0] - R.pos[0], q[1] - R.pos[1]) < 0.5; });
    console.log(t, 'top', top.toFixed(1), 'reached', R.liftIn.toFixed(1), 'claw rose', z.toFixed(1), 'in', time, 's, tilt', level.toFixed(3), 'pin', pin, 'up', R.mat[8].toFixed(3)); e.dispose();
    if (t === 'none') { expect(top).toBe(0); return; }
    expect(R.kin.topIn).toBeGreaterThan(9); expect(time).toBeGreaterThan(0.1); expect(time).toBeLessThan(2.5); if (t !== 'arm') { expect(Math.abs(z - top)).toBeLessThan(1.2); expect(level).toBeLessThan(0.03); } expect(pin).toBe(true);
  });
});
describe('settings', () => {
  it('explains what breaks the rules', () => {
    const c = withDrive('tank6'); c.drive.groups[0].motors[2] = { port: 9, cartridge: 600 }; const t = problems(c).join(' '); expect(t).toContain('R11'); expect(t).toContain('Port 9 is used by both');
  });
  it('hands out 3-wire ports nothing else uses, and none when all are taken', () => {
    const use = (c: RobotConfig, ...adi: string[]) => { for (const a of adi) c.sensors.push(newSensor('gyro', 0, a, '')); };
    const c = structuredClone(DEFAULT_ROBOT); expect(freeAdi(c)).toBe('H'); // only the claw piston on A is used
    use(c, 'B', 'C', 'D', 'E', 'F', 'G'); expect(freeAdi(c)).toBe('H'); use(c, 'H');
    expect(freeAdi(c)).toBeNull(); expect(freeAdi(c, true)).toBeNull(); // all eight taken
    const d = structuredClone(DEFAULT_ROBOT); use(d, 'A', 'B', 'C', 'D', 'E', 'F', 'H');
    expect(freeAdi(d)).toBe('G'); expect(freeAdi(d, true)).toBeNull(); // G is free, but H is not, so no pair is
  });
  it('upgrades a robot saved by the first version', () => {
    const old = { name: 'X-drive + cascade lift', massKg: 7, comHeightIn: 5, drive: { type: 'tank', wheelbaseIn: 10, trackIn: 11, wheelDiaIn: 3.25, cartridge: 600, ratio: 0.6, mu: 0.8, rollingResistance: 0.03, efficiency: 0.9, ports: { fl: [-3], fr: [2], bl: [-4], br: [1] } }, lift: { ports: [18, 19], cartridge: 600, ratio: 0.14, spoolIn: 1.5, travelIn: 20, stageKg: 0.5 }, wrist: { port: 8, ratio: 0.5 }, roller: { port: 9, mu: 1.1 }, claw: { adi: 'B', forceN: 20, mu: 1 }, imuPort: 12, sensors: { distance: [{ port: 14, x: 6, y: 0, z: 5, angle: 0 }] }, noise: { imuDegPerMin: 1, imuScale: 0, motorSpread: 0 } };
    const c = upgradeRobot(old)!; expect(c.drive.groups.map(g => g.motors.map(m => m.port))).toEqual([[-3, -4], [2, 1]]); expect(c.sensors.map(s => [s.kind, s.port])).toEqual([['imu', 12], ['distance', 14]]); expect(c.claw.adi).toBe('B'); expect(problems(c)).toEqual([]); expect(upgradeRobot({ junk: 1 })).toBeNull();
  });
  it('exports LemLib calls for a tank drive', () => { const code = (d: 'tank4' | 'tank6', heading = 30) => exportCode({ name: 'A b', start: { x: 0, y: 0, heading: 0 }, steps: [{ t: 'move', x: 0, y: -20 }, { t: 'move', x: 10, y: 20, heading }] }, withDrive(d)), t = code('tank6'); expect(t).toContain('chassis.moveToPoint(0, -20, 5000, {.forwards = false});'); expect(t).toContain('chassis.moveToPose(10, 20, 30, 5000, {');
    for (const c of [code('tank4'), code('tank6', 90)]) { expect(c).toContain('chassis.moveToPoint(10, 20, 5000, {});'); expect(c).toMatch(/turnToHeading\((30|90), 2000\)/); } }); // on rollers alone, or to arrive sideways: straight there, then turn
  it('exports JAR-Template and EZ-Template calls for a tank drive', () => { const rt: Routine = { name: 'A b', start: { x: 0, y: 0, heading: 0 }, steps: [{ t: 'move', x: 0, y: -20 }, { t: 'move', x: 10, y: 20, heading: 30 }, { t: 'turn', heading: 90 }] }, jar = exportCode(rt, withDrive('tank6'), 'JAR-Template'), ez = exportCode(rt, withDrive('tank6'), 'EZ-Template');
    expect(jar).toContain('chassis.set_coordinates(0, 0, 0);'); expect(jar).toContain('chassis.drive_to_point(0, -20);'); expect(jar).toContain('chassis.drive_to_pose(10, 20, 30);'); expect(jar).toContain('chassis.turn_to_angle(90);'); expect(jar).not.toMatch(/pros::|NaN|undefined/); // VEXcode, not PROS
    expect(ez).toContain('chassis.odom_xyt_set(0, 0, 0);'); expect(ez).toContain('chassis.pid_odom_set({{0, -20}, ez::rev, 127});'); expect(ez).toContain('chassis.pid_odom_set({{10, 20, 30}, ez::fwd, 127});'); expect(ez).toContain('chassis.pid_turn_set(90, 127);'); expect(ez).toContain('chassis.pid_wait();'); expect(ez).not.toMatch(/NaN|undefined/); });
});
