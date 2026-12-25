import { afterEach, describe, expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { Rig, BIT } from './rig.ts';
import { MAX_MECHS, MECHS, canToggle, cleanMech, newMech, notes, type Mechanism, type MechType } from '../src/core/mechs.ts';
import { PRESETS } from '../src/core/presets.ts';
import { DEFAULT_ROBOT, motorsOf, problems, upgradeRobot, type MotorDef, type RobotConfig } from '../src/core/robot.ts';
import { robotTree } from '../src/core/parts.ts';
import { Session } from '../src/core/session.ts';
import { IN, LOADERS, TOGGLES } from '../src/core/field.ts';
import { checkRoutine, exportCode, lineUp, say, RoutineRunner, type Routine } from '../src/core/routine.ts';
const mj = await load(), rigs: Rig[] = [], preset = (id: string) => PRESETS.find(p => p.id === id)!.make(), half = (port: number): MotorDef => ({ port, cartridge: 200, half: true });
const rig = (c: RobotConfig) => { const g = new Rig(mj, c); rigs.push(g); return g; };
afterEach(() => { for (const g of rigs.splice(0)) g.end(); });
/** A robot without claw, with these mechanisms. */
const bare = (mechs: Mechanism[]): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.claw.on = false; c.wrist.on = false; c.mechs = mechs; return c; };
type What = 'pin' | 'cup';
/** On the goal, upright, within half an inch. A cup sits over the pin that is there already. */
function scored(g: Rig, w: What) { const z = g.scored(w); expect(z.off).toBeLessThan(0.012); expect(z.up).toBeGreaterThan(0.99); expect(Math.abs(z.z - (w === 'pin' ? 0.002 : 0.087))).toBeLessThan(0.008); }
function start(c: RobotConfig, w: What) { const g = rig(c); if (w === 'cup') g.s.place(g.s.pins[1], [g.goal.x, g.goal.y, g.goal.h + 0.003]); g.put(w, g.goal.x + 0.5); g.go(0.2); return g; }
const high = { pin: 5, cup: 9.5 };

describe('picks a piece up from the floor, carries it and puts it on a goal, by contact alone', () => {
  test.each<What>(['pin', 'cup'])('side rollers on a lift: %s', w => {
    const g = start(preset('rollers'), w); g.press('L1'); expect(g.go(3, 12, () => g.m().loaded().length > 0)).toBe(true); g.go(0.4); expect(g.m().word).toBe('holding');
    g.lift = high[w]; g.go(1); expect(g.at(w).p[2]).toBeGreaterThan(0.19); g.align(); g.lift = w === 'pin' ? 0.3 : 3.6; g.go(1.1); g.buttons = BIT.L2; g.go(0.05); g.go(0.5, -11); g.buttons = 0; g.go(1.2, -10); scored(g, w);
  });
  test.each<What>(['pin', 'cup'])('flipper: %s', w => {
    const g = start(preset('flipper'), w); expect(g.go(3, 12, () => g.m().gripping)).toBe(true); g.go(0.3); g.lift = high[w]; g.go(1); g.align(); g.lift = w === 'pin' ? 2.2 : 5.6; g.go(1.1); g.press('L1'); g.go(0.3); g.go(1, -10); g.go(0.5); scored(g, w);
  });
  test.each<What>(['pin', 'cup'])('rollers that feed a fork: %s', w => {
    const g = start(preset('fork'), w); g.press('L1'); expect(g.go(3, 12, () => g.m(1).loaded().length > 0)).toBe(true); g.go(0.4, 3); g.lift = high[w]; g.go(1); g.press('X'); g.align(); const lo = w === 'pin' ? 2.2 : 5.1; g.lift = lo; g.go(1.1); g.lift = lo - 0.9; g.go(0.4); g.go(1, -10); g.go(0.5); scored(g, w);
  });
  test.each<What>(['pin', 'cup'])('intake that comes down from above: %s', w => {
    const g = start(preset('top'), w); g.lift = 6.5; g.press('X'); g.go(0.8); expect(g.m().deg).toBeGreaterThan(80); g.align(0, 0.5); g.press('L1'); g.lift = 0; expect(g.go(2, 0, () => g.m().loaded().length > 0)).toBe(true); g.go(0.5);
    g.lift = high[w]; g.go(1); g.align(); g.go(0.3); g.lift = w === 'pin' ? 2.2 : 5.6; g.go(0.8); g.buttons = BIT.L2; g.go(0.4); g.lift = high[w]; g.go(0.6); g.buttons = 0; g.go(1.1, -10); scored(g, w);
  });
  test.each<What>(['pin', 'cup'])('conveyor without a lift: %s', w => {
    const g = start(preset('conveyor'), w), foot = () => { const a = g.at(w); return g.m().mouth().x - (a.p[0] - a.axis[0] * Math.sign(a.axis[2]) * 0.0825); };
    g.press('X'); g.go(0.3); expect(g.go(3, 10, () => !g.m().opened)).toBe(true); g.go(0.4); g.press('L1'); expect(g.go(4, 0, () => g.m().loaded().length > 0)).toBe(true); g.go(0.4); expect(g.at(w).p[2]).toBeGreaterThan(0.24);
    g.align(0, foot()); g.buttons = BIT.L2; g.go(2, 0, () => g.at(w).p[2] < g.goal.h + 0.0825 + (w === 'pin' ? 0.012 : 0.097)); g.buttons = 0; g.go(0.2); g.align(0, foot()); g.press('X'); g.go(0.5); g.go(1, -10); g.go(0.5); scored(g, w);
  });
  test.each(['piston', 'motor'] as const)('added claw closed by a %s', power => {
    const g = start(bare([newMech('claw', 1, { on: 'lift', power, motors: power === 'motor' ? [half(7)] : [], keys: { a: 'L1', b: '', turn: '', spread: '' } })]), 'pin'); expect(g.go(3, 12, () => g.m().gripping)).toBe(true); g.go(0.3); g.lift = 5; g.go(1); g.align(); g.lift = 2.2; g.go(1.1); g.press('L1'); g.go(0.3); expect(g.m().gripping).toBe(false); g.go(1, -10); g.go(0.5); scored(g, 'pin');
  });
});
test('a flipper turns a piece upside down', () => { const g = start(preset('flipper'), 'pin'); g.go(3, 12, () => g.m().gripping); g.go(0.3); expect(g.at('pin').axis[2]).toBeGreaterThan(0.95); g.lift = 6; g.go(1); g.press('L2'); g.go(1.5); expect(g.at('pin').axis[2]).toBeLessThan(-0.95); });
test('nothing takes back what it just let go, but takes the next piece', () => {
  for (const id of ['flipper', 'rollers']) { const g = start(preset(id), 'pin'), clamp = id === 'flipper'; if (!clamp) g.press('L1'); g.go(3, 12, () => (clamp ? g.m().gripping : g.m().loaded().length > 0)); g.go(0.5); if (clamp) g.press('L1'); else { g.buttons = BIT.L2; g.go(0.3); g.buttons = 0; } g.go(1); if (clamp) expect(g.m().gripping).toBe(false); else expect(Math.abs(g.m().rpm)).toBeLessThan(15); }
});
test('held wheels load the motors, and weak gearing stalls inside the motor limits', () => {
  const run = (ratio: number) => { const c = preset('rollers'); c.mechs![0].ratio = ratio; const g = start(c, 'pin'), amps = () => Math.max(...[7, 8].map(p => Math.abs(g.r.motors.get(p)!.current))); g.m().run(100); for (let i = 0; i < 60; i++) g.s.tick(); const free = { rpm: g.m().rpm, amps: amps() };
    g.m().run(0); g.press('L1'); g.go(3, 12, () => g.m().loaded().length > 0); g.go(0.4); g.m().run(100); for (let i = 0; i < 100; i++) g.s.tick(); return { free, held: { rpm: g.m().rpm, amps: amps() }, z: g.at('pin').p[2] }; };
  const a = run(1); expect(a.held.rpm).toBeLessThan(a.free.rpm * 0.9); expect(a.held.amps).toBeGreaterThan(a.free.amps + 0.1); expect(a.z).toBeLessThan(0.2);
  const b = run(5); expect(b.held.rpm).toBeLessThan(b.free.rpm * 0.15); expect(b.held.amps).toBeLessThan(2.6);
});
test.each(['piston', 'motor'] as const)('a pusher moved by a %s pushes a pin along, and a wing folds out and back', power => {
  const g = rig(bare([newMech('pusher', 1, { out: 0.5, power, motors: power === 'motor' ? [half(7)] : [], keys: { a: 'L1', b: '', turn: '', spread: '' } }), newMech('wing', 2, { at: 'left', adi: 'C', keys: { a: 'B', b: '', turn: '', spread: '' } })]));
  g.put('pin', g.r.pos[0] - (6.1 + 0.5 + 1.9) * IN); g.go(0.2); const x = g.at('pin').p[0]; g.press('L1'); g.go(1); expect(g.m().travel).toBeGreaterThan(0.85); expect(x - g.at('pin').p[0]).toBeGreaterThan(0.05);
  g.press('L1'); g.go(1); expect(g.m().travel).toBeLessThan(0.1); g.press('B'); g.go(1); expect(g.m(1).travel).toBeGreaterThan(0.9); expect(g.m(1).word).toBe('out'); g.press('B'); g.go(1); expect(g.m(1).travel).toBeLessThan(0.1);
});
test('one press turns a toggle by one face with a toggle roller on any side', () => {
  for (const at of ['front', 'back', 'left', 'right'] as const) {
    const c = bare([newMech('toggle', 1, { at, motors: [half(9)], keys: { a: 'LEFT', b: 'RIGHT', turn: '', spread: '' } })]); c.roller.on = false; expect(canToggle(c)).toBe(true); const facing = { front: 270, back: 90, left: 0, right: 180 }[at];
    for (const [key, want] of [['LEFT', 'R'], ['RIGHT', 'B']] as const) {
      const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: c, alliance: 'red', x: -60 * IN, y: TOGGLES.W.y, heading: facing, driver: 'human' }] }); s.match.start(); const seen: string[] = [s.sim.toggleColor('W')]; for (const p of s.sim.pins) { const q = s.sim.state(p).p; if (Math.hypot(q[0] - s.sim.robots[0].pos[0], q[1] - s.sim.robots[0].pos[1]) < 0.35) s.sim.place(p, [0, 0, 3]); } // its preload would stand in the way
      const [fx, fy] = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0] }[at]; for (let i = 0; i < 260; i++) { const k = i < 80 ? 60 : 20; s.pads[0] = { axes: [fx * k, fy * k, 0, 0], buttons: i >= 80 && i < 92 ? BIT[key] : 0 }; s.tick(); const q = s.sim.toggleColor('W'); if (q !== seen.at(-1)) seen.push(q); }
      expect([at, key, ...seen]).toEqual([at, key, 'Y', want]); s.dispose();
    }
  }
});
describe('in a match', () => {
  const play = (c: RobotConfig, x = -58, y = -30, heading = 90) => { const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: c, alliance: 'red', x: x * IN, y: y * IN, heading, driver: 'human' }] }); return s; };
  test.each(PRESETS.map(p => p.id))('%s is legal, can turn toggles and starts holding its preload', id => {
    const c = preset(id); expect(problems(c)).toEqual([]); expect(canToggle(c)).toBe(true); const s = play(c), r = s.sim.robots[0]; s.match.start(); for (let i = 0; i < 100; i++) s.tick();
    const n = [...s.sim.pins].filter(p => { const q = s.sim.state(p).p; return Math.hypot(q[0] - r.pos[0], q[1] - r.pos[1]) < 0.35; }); expect(n.length).toBeGreaterThan(0); expect(r.tipped).toBe(false); expect(s.match.violations).toEqual([]); s.dispose();
  });
  test('a loader opens for an intake', () => { const i = LOADERS.findIndex(l => l.alliance === 'red'), l = LOADERS[i], s = play(preset('rollers'), l.x / IN + 30, l.y / IN, 270); s.match.start(); for (let k = 0; k < 150; k++) { s.pads[0] = { axes: [0, 45, 0, 0], buttons: 0 }; s.tick(); } expect(s.sim.sleeveUp[i]).toBe(true); s.dispose(); });
  test('four robots with different mechanisms and computer players run without trouble', () => {
    const s = new Session(mj, { kind: 'h2h', seed: 2, skipAuton: true, entries: ['rollers', 'conveyor', 'fork', 'top'].map((id, i) => ({ config: preset(id), alliance: i < 2 ? 'red' as const : 'blue' as const, x: (i < 2 ? -58 : 58) * IN, y: (i % 2 ? 30 : -30) * IN, heading: i < 2 ? 90 : 270, driver: i ? 'none' as const : 'human' as const, ai: i ? 'hard' as const : null })) }); s.match.start();
    for (let i = 0; i < 1500; i++) { s.pads[0] = { axes: [0, i % 300 < 150 ? 50 : -50, 0, 0], buttons: i % 100 < 5 ? BIT.L1 : 0 }; s.tick(); } for (const r of s.sim.robots) { expect(r.pos.every(Number.isFinite)).toBe(true); expect(r.tipped).toBe(false); } s.dispose();
  });
});
describe('routines and code', () => {
  const steps: Routine['steps'] = [{ t: 'mech', id: 1, act: 'run', v: 100 }, { t: 'wait', ms: 300 }, { t: 'mech', id: 1, act: 'run', v: 0 }, { t: 'claw', closed: false }, { t: 'mech', id: 7, act: 'grip', v: 1 }], r: Routine = { name: 'Intake', start: { x: -60, y: -6, heading: 90 }, steps };
  test('steps run a mechanism, are named after it, and complain when they cannot work', () => {
    const c = preset('rollers'); expect(say(steps[0], c)).toBe('Side roller intake in at 100%'); expect(checkRoutine(r, c).map(x => x.i)).toEqual([3, 4]);
    const g = rig(c), run = new RoutineRunner(g.r, r); for (let i = 0; i < 25; i++) { run.tick(); g.s.tick(); } expect(g.m().rpm).toBeGreaterThan(60); for (let i = 0; i < 80; i++) { run.tick(); g.s.tick(); } expect(run.done).toBe(true); expect(Math.abs(g.m().rpm)).toBeLessThan(15);
  });
  test('the export declares its motors and leaves the missing claw out', () => { const t = exportCode(r, preset('rollers')); expect(t).toContain('sim_m1({7, 8}'); expect(t).toContain('sim_m1.move_voltage(12000)'); expect(t).not.toContain('sim_claw'); });
  test('line-up puts the hold point over the spot, on any side', () => { for (const at of ['front', 'left', 'back'] as const) { const c = bare([newMech('side', 1, { at, motors: [half(7)] })]), p = lineUp(c, 10, 20, 90), g = rig(c), d = g.m().mouth(), a = g.r.yaw, dx = d.x - g.r.pos[0], dy = d.y - g.r.pos[1], u = dx * Math.cos(a) + dy * Math.sin(a), v = -dx * Math.sin(a) + dy * Math.cos(a); expect(p.x + u / IN).toBeCloseTo(10, 1); expect(p.y + v / IN).toBeCloseTo(20, 1); } });
});
describe('settings', () => {
  test('robots saved before mechanisms existed load unchanged', () => { const old = structuredClone(DEFAULT_ROBOT), up = upgradeRobot(JSON.parse(JSON.stringify(old)))!; expect(up).toEqual(old); expect(robotTree(up)).toEqual(robotTree(old)); expect('mechs' in up).toBe(false); });
  test('presets survive saving and loading', () => { for (const p of PRESETS) { const c = p.make(); expect(upgradeRobot(JSON.parse(JSON.stringify(c)))).toEqual(c); } });
  test('foreign settings are rebuilt inside their limits and never throw', () => {
    const bad: unknown[] = [null, 3, 'x', [], {}, { type: '__proto__' }, { type: 'constructor' }, { type: 'side', motors: 'no', set: null, keys: [] }, { type: 'side', out: NaN, up: 1e9, motors: Array(1e4).fill(null), set: { gap: -5, dia: Infinity, evil: 1 }, keys: { a: 'Z' }, extra: { a: 1 }, name: 'a\u0000\u202e' + 'b'.repeat(500) }];
    for (const b of bad) expect(() => cleanMech(b)).not.toThrow(); for (const b of bad.slice(0, 7)) expect(cleanMech(b)).toBeNull(); const m = cleanMech(bad.at(-1))!; expect(m.motors).toHaveLength(2); expect(m.set.gap).toBe(0.8); expect('evil' in m.set || 'extra' in m).toBe(false); expect(m.name.length).toBeLessThanOrEqual(40); expect(m.keys.a).toBe('');
  });
  test('problems name shared ports, missing motors, clashes and too many parts', () => {
    const c = preset('rollers'); c.mechs![0].motors[1].port = 7; expect(problems(c).join()).toMatch(/Port 7 is used by both/); c.mechs![0].motors = []; expect(problems(c).join()).toMatch(/has no motor/);
    const two = bare([newMech('claw', 1, { adi: 'A' }), newMech('claw', 2, { adi: 'B' })]); expect(problems(two).join()).toMatch(/in the same place/); const v = preset('conveyor'); v.mechs![0].spread = false; expect(problems(v).join()).toMatch(/needs the piston/);
    expect(problems(bare(Array.from({ length: MAX_MECHS + 1 }, (_, i) => newMech('pusher', i + 1)))).join()).toMatch(/takes up to 6/);
  });
  test('a robot that cannot turn toggles is told so', () => { const c = preset('rollers'); expect(notes(c).join()).not.toMatch(/can turn a toggle/); c.roller.on = false; expect(notes(c).join()).toMatch(/can turn a toggle/); });
  test('every type builds on every side it may sit on, with its motors counted', () => { for (const type of Object.keys(MECHS) as MechType[]) for (const at of ['front', 'back', 'left', 'right'] as const) { const m = newMech(type, 1, { at, out: Math.max(3, MECHS[type].out) }), c = bare([m]); c.roller.on = false; expect(motorsOf(c).filter(r => !r.drive && r.role !== 'Lift').length).toBe(m.motors.length + (m.turn !== 'none' ? 1 : 0)); const g = rig(c); g.go(0.3); expect(g.r.pos[2]).toBeLessThan(0.1); rigs.pop()!.end(); } });
});
