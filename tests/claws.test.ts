import { afterEach, describe, expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { BIT, Rig } from './rig.ts';
import { CLAWS, COMPACT_ROBOT, DEFAULT_ROBOT, clawAir, clawMotor, motorsOf, pistonsOf, ratchetOpens, upgradeRobot, type ClawDrive, type RobotConfig } from '../src/core/robot.ts';
import { cleanMech, newMech, notes } from '../src/core/mechs.ts';
import { checkRoutine, exportCode, type Routine } from '../src/core/routine.ts';
import { Ratchet } from '../src/core/ratchet.ts';
import { Session, idlePad } from '../src/core/session.ts';
import { robotTags } from '../src/ui/robot-stats.ts';
import { cleanRobot } from '../server/play/check.ts';
import { whyNot, gettingThere } from '../src/core/teambots.ts';
import { defaults, revive } from '../src/ui/store.ts';

const mj = await load(), rigs: Rig[] = [], types = Object.keys(CLAWS) as ClawDrive[];
const rig = (c: RobotConfig) => { const g = new Rig(mj, c); rigs.push(g); return g; };
afterEach(() => { for (const g of rigs.splice(0)) g.end(); });
const withClaw = (drive: ClawDrive, port = 7, forceN = CLAWS[drive].force) => { const c = structuredClone(DEFAULT_ROBOT); c.wrist.on = false; c.claw = { ...c.claw, drive, forceN, motor: { port, cartridge: 200, half: true } }; return c; };
const amps = (g: Rig) => Math.abs(g.r.motors.get(7)!.current);

describe.each(types)('%s claw', drive => {
  test.each(['pin', 'cup'] as const)('holds a %s through hard driving and lets it go', what => {
    const g = rig(withClaw(drive)), r = g.r; r.setClaw(false); g.go(0.6); g.put(what, r.pos[0] - r.kin.grip(0)[0]); g.go(0.2); r.setClaw(true); g.go(0.6); expect(r.clawClosed).toBe(true);
    g.lift = 12; g.go(1.2); g.go(1.5, 50); g.go(0.6, -50); expect(g.at(what).p[2]).toBeGreaterThan(0.33); expect(g.at(what).axis[2]).toBeGreaterThan(0.98);
    r.setClaw(false); g.go(1); expect(g.at(what).p[2]).toBeLessThan(0.15); expect(r.clawClosed).toBe(false);
  });
  test('looks the same after it went over the network, and is listed with what powers it', () => {
    const c = withClaw(drive); expect(cleanRobot(JSON.parse(JSON.stringify(c))).claw).toEqual(c.claw); expect(motorsOf(c).some(m => m.role === 'Claw')).toBe(clawMotor(c)); expect(pistonsOf(c).some(p => p[1] === 'claw piston')).toBe(clawAir(c));
  });
});

test.each([7, -7])('a ratchet claw rests while it holds and works while it is open, motor on port %i', port => {
  const g = rig(withClaw('ratchet', port)), r = g.r; r.setClaw(false); g.go(1); expect(r.clawGap).toBeLessThan(0.004); expect(amps(g)).toBeGreaterThan(0.4);
  g.put('pin', r.pos[0] - r.kin.grip(0)[0]); g.go(0.2); r.setClaw(true); g.go(1.5); expect(amps(g)).toBeLessThan(0.02); const at = r.motors.get(7)!.pos; for (let i = 0; i < 50; i++) { r.setClaw(true); g.go(0.01); } expect(r.motors.get(7)!.pos).toBeCloseTo(at, 1); // told again, it does not turn again
  const m = rig(withClaw('motor')); m.r.setClaw(true); m.go(1.5); expect(amps(m)).toBeGreaterThan(1);
});
test('bands that are too strong keep a ratchet claw shut, and the Robots page says so', () => {
  const c = withClaw('ratchet', 7, 40), g = rig(c); g.r.setClaw(true); g.go(1); g.r.setClaw(false); g.go(2); expect(g.r.clawGap).toBeGreaterThan(0.01); expect(ratchetOpens(c.claw.motor)).toBeLessThan(40);
  expect(notes(c).join()).toMatch(/cannot open it against these rubber bands/); expect(notes(withClaw('ratchet')).join()).not.toMatch(/rubber bands/);
});
test('a ratchet pushes one way and slips the other', () => {
  const p = new Ratchet(0.01); expect(p.push(0.1, 0, 0, 0)).toBeGreaterThan(10); expect(p.push(-1, 0, 0, 0)).toBe(0); expect(p.push(-50, 0, 0, 0)).toBe(0); expect(p.push(-50 + 0.7, 0, 0, 0)).toBeGreaterThan(0); // wherever it stopped, it bites again within a tooth
});
test('driver control: a ratchet claw starts open, closes by itself on a pin and opens on L1', () => {
  const s = new Session(mj, { kind: 'practice', practice: 'driver', bare: true, entries: [{ config: withClaw('ratchet'), alliance: 'red', x: 0, y: 0, heading: 90, driver: 'human' }] }), r = s.sim.robots[0], pad = idlePad(); s.match.start();
  const run = (n: number) => { for (let i = 0; i < n; i++) { s.pads[0] = pad; s.tick(); } }; run(150); expect(r.clawGap).toBeLessThan(0.006);
  const pin = s.sim.pins[0], put = () => { const d = r.kin.grip(0)[0]; s.sim.place(pin, [r.pos[0] + d * Math.cos(r.yaw), r.pos[1] + d * Math.sin(r.yaw), 0.0825], [0, 0, 1]); }; put(); run(60); expect(r.clawClosed).toBe(true); run(60); expect(r.clawGap).toBeGreaterThan(0.02);
  pad.buttons = 1; run(3); pad.buttons = 0; run(80); expect(r.clawGap).toBeLessThan(0.006); s.dispose();
});
test.each(['pin', 'cup'] as const)('rollers with a ratchet hold a %s through hard driving and open when they turn outward', what => {
  const c = withClaw('piston'); c.claw.on = false; c.mechs = [newMech('side', 1, { on: 'lift', ratchet: true, motors: [{ port: 7, cartridge: 200, half: true }], keys: { a: 'L1', b: 'L2', turn: '', spread: '' }, set: { rows: 3, open: 0.8 } })];
  for (const off of [0, 0.03]) { const g = rig(c); g.put(what, g.goal.x + 0.5 + off); g.go(0.2); g.press('L1'); expect(g.go(3, 12, () => g.m().loaded().length > 0)).toBe(true); g.go(0.4); g.lift = 8; g.go(1.2); g.go(0.7, 40); g.go(0.5, -40); expect(g.at(what).p[2]).toBeGreaterThan(0.25); expect(g.m().opened).toBe(false);
  g.buttons = BIT.L2; expect(g.go(0.6, 0, () => g.m().opened)).toBe(true); g.go(0.5); expect(g.at(what).p[2]).toBeLessThan(0.15); g.put(what, 2); g.buttons = 0; g.press('L1'); g.go(0.4); expect(g.m().spreadIn).toBeLessThan(0.1); }
  expect(cleanMech(c.mechs[0])).toEqual(c.mechs[0]); expect(cleanMech({ ...c.mechs[0], type: 'conveyor' })).not.toHaveProperty('ratchet');
});
test('routines: only a motor claw opens part way, and the exported code works the ratchet', () => {
  const r: Routine = { name: 'r', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'claw', closed: false, open: 3 }] }, say = (c: RobotConfig) => checkRoutine(r, c).map(q => q.text).join();
  expect(say(withClaw('ratchet'))).toContain('ratchet claw only opens all the way'); expect(say(withClaw('spring'))).toContain('piston claw only opens all the way'); expect(say(COMPACT_ROBOT)).toBe('');
  const code = (d: ClawDrive) => exportCode({ ...r, steps: [{ t: 'claw', closed: false }, { t: 'claw', closed: true }] }, withClaw(d)); expect(code('ratchet')).toMatch(/move_relative\(-400, 200\)[\s\S]*move_relative\(400, 200\)/); expect(code('spring')).toContain('set_value(false)');
});
test('the teams with ratchet claws have them, and untouched saved copies are brought up to date', () => {
  const now = whyNot(), rollers = gettingThere(); expect(now.claw.drive).toBe('ratchet'); expect(robotTags(now)).toContain('Ratchet claw'); expect(rollers.mechs![0].ratchet).toBe(true); expect(notes(now).join()).not.toMatch(/bands/);
  const old = structuredClone(now); old.claw.drive = 'motor'; old.claw.forceN = 25; const flex = structuredClone(rollers); flex.mechs!.length = 1; /* the match loader aligner came later */ delete flex.mechs![0].ratchet; flex.mechs![0].set = { ...flex.mechs![0].set, open: 1.6, push: 50 };
  const d = defaults(), save = (robots: RobotConfig[]) => revive(JSON.parse(JSON.stringify({ ...d, robots, robot: 0 }))).robots.filter(r => r.name === now.name || r.name === rollers.name);
  const got = save([old, flex]); expect(got).toHaveLength(2); expect(got).toContainEqual(upgradeRobot(now)); expect(got).toContainEqual(upgradeRobot(rollers)); const mine = { ...old, massKg: 6 }; expect(save([mine])).toEqual([mine]);
});
