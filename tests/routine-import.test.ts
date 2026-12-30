// Routines from files, LemLib paths and code, and the search over a range of values.
import { describe, expect, it } from 'vitest';
import { placedAt, readRoutines, routineFile, thin, type Found } from '../src/core/import.ts';
import { checkRoutine, exportCode, liftDeg, type Routine, type Step } from '../src/core/routine.ts';
import { DEFAULT_ROBOT, driveGroups, liftKin, newSensor } from '../src/core/robot.ts';
import { bestOf, spread } from '../src/ui/tune.ts';
import { highScore, tankScore } from '../src/ui/high-score.ts';

const start = { x: -60, y: -6, heading: 90 }, read = (t: string) => readRoutines(t, 'mine', start) as Found, tank = () => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = 'tank6'; c.drive.groups = driveGroups('tank6'); return c; };
describe('files', () => {
  it('come back as they went out', () => { for (const r of [highScore, tankScore]) expect(read(routineFile(r)).routines).toEqual([r]); });
  it('reads whole backups and leaves broken routines out', () => { const f = read(JSON.stringify({ routines: [highScore, { name: 5 }, tankScore], robots: [] })); expect(f.routines.map(r => r.name)).toEqual([highScore.name, tankScore.name]); expect(f.left).toHaveLength(1); });
  it.each([['', /nothing/], ['{"routine":', /damaged/], ['{"a":1}', /no routine/], ['hello world', /No drives/], ['endData', /no points/], ['{"routine":5}', /no routine/]])('says what is wrong with %j', (t, why) => { expect(readRoutines(t, 'mine', start)).toMatch(why); });
});
describe('LemLib paths', () => {
  const pts = Array.from({ length: 200 }, (_, i) => { const a = (i / 199) * Math.PI; return [30 * Math.cos(a), 30 * Math.sin(a), 90] as const; }), file = `${pts.map(p => p.map(v => v.toFixed(3)).join(', ')).join('\n')}\nendData\n10\n90\n1\n0, 0, 0, 0`;
  it('become a path step with few points that stays on the curve', () => { const s = read(file).routines[0], p = s.steps[0] as Extract<Step, { t: 'path' }>; expect(s.start).toMatchObject({ x: 30, y: 0 }); expect([p.x, p.y]).toEqual([-30, 0]); expect(p.points.length).toBeGreaterThan(4); expect(p.points.length).toBeLessThanOrEqual(24); for (const q of p.points) expect(Math.hypot(q.x, q.y)).toBeCloseTo(30, 1); expect(p.speed).toBeCloseTo(0.71, 2); });
  it('keep the ends of a straight line only', () => { expect(thin([0, 1, 2, 3].map(x => ({ x, y: x })), 0.1)).toEqual([{ x: 0, y: 0 }, { x: 3, y: 3 }]); });
});
describe('code', () => {
  it('reads LemLib drives, waits and loops, and names what it cannot do', () => {
    const f = read(`#include "main.h"\nconst double back = -20 - 2 * 2;\nvoid initialize() { chassis.calibrate(); }\nvoid left_side() {\n  chassis.setPose(-50, 10, -90); // start\n  chassis.moveToPoint(back, 12, 4000, {.forwards = false, .maxSpeed = 64});\n  chassis.waitUntil(8);\n  intake.move(127);\n  chassis.waitUntilDone();\n  /* chassis.moveToPoint(1, 1, 1); */\n  chassis.turnToHeading(90, 1000, {.direction = lemlib::AngularDirection::CCW_COUNTERCLOCKWISE});\n  for (int i = 0; i < 3; i++) {\n    chassis.moveToPose(0, 0, 45, 3000, {}, false);\n    pros::delay(250);\n  }\n  chassis.swingToHeading(0, lemlib::DriveSide::RIGHT, 800);\n  chassis.turnToPoint(10, 20, 900, {.forwards = false});\n}`);
    expect(f.routines).toEqual([{ name: 'left_side', start: { x: -50, y: 10, heading: 270 }, steps: [{ t: 'move', x: -24, y: 12, speed: 0.5, dir: 'back', timeout: 4, wait: false }, { t: 'until', on: { c: 'driven', inches: 8 }, timeout: 5 }, { t: 'wait', ms: 0, note: 'Was: intake.move(127)' }, { t: 'until', on: { c: 'arrived' }, timeout: 5 }, { t: 'turn', heading: 90, way: 'left', timeout: 1 }, { t: 'repeat', times: 3, n: 2 }, { t: 'move', x: 0, y: 0, heading: 45, timeout: 3 }, { t: 'wait', ms: 250 }, { t: 'turn', heading: 0, swing: 'right', timeout: 0.8 }, { t: 'turn', heading: 0, at: { x: 10, y: 20 }, tail: true, timeout: 0.9 }] }]); expect(f.left).toEqual(['intake.move(127)']);
  });
  it('takes one way of an if and else, never both, and says so', () => {
    const f = read('if (left) { chassis.moveToPoint(10, 20, 1000); } else if (right) { chassis.moveToPoint(30, 40, 1000); chassis.turnToHeading(5, 500); } else chassis.moveToPoint(50, 60, 1000); while (x) if (y) { chassis.turnToHeading(90, 1000); } chassis.moveToPoint(1, 2, 1000);');
    expect(f.routines[0].steps.filter(s => !s.note)).toEqual([{ t: 'move', x: 10, y: 20, timeout: 1, wait: false }, { t: 'turn', heading: 90, timeout: 1 }, { t: 'move', x: 1, y: 2, timeout: 1 }]); expect(f.left.map(t => t.slice(0, 15))).toEqual(['if (left)', 'else if (right)', 'while (x)', 'if (y)']);
  });
  it('puts code that counts from the robot where the robot starts', () => { const r = placedAt(read('chassis.setPose(0,0,0); chassis.moveToPoint(0, 24, 2000); chassis.moveToPose(12, 24, 90, 2000);').routines[0], start); expect(r.start).toEqual(start); expect(r.steps).toMatchObject([{ x: -36, y: -6 }, { x: -36, y: -18, heading: 180 }]); });
  it('reads back what is exported here', () => { const r: Routine = { name: 'loop', start, steps: [{ t: 'move', x: -30, y: -6, speed: 0.5 }, { t: 'turn', heading: 180 }, { t: 'wait', ms: 300 }, { t: 'move', x: -30, y: -30 }] }, f = read(exportCode(r, tank(), 'LemLib')); const got = f.routines.at(-1)!; expect(got.start).toEqual(start); expect(got.steps.filter(s => !s.note)).toMatchObject([{ t: 'move', x: -30, y: -6, speed: 0.5 }, { t: 'turn', heading: 180 }, { t: 'wait', ms: 300 }, { t: 'move', x: -30, y: -30 }]); expect(checkRoutine(got, tank())).toEqual([]); });
  it('reads JAR-Template drives, turns, waits and loops, and names what it cannot do', () => {
    const f = read(`#include "vex.h"
void drive_test(){
  chassis.set_coordinates(-48, -48, 90);
  chassis.drive_to_point(-48, -24);
  chassis.turn_to_angle(180);
  chassis.drive_distance(12);
  chassis.left_swing_to_angle(90);
  task::sleep(250);
  for (int i = 0; i < 2; i++) {
    chassis.drive_to_pose(0, 0, 45);
  }
  chassis.turn_to_point(10, 20);
  chassis.holonomic_drive_to_pose(-24, -12);
  intake.spin(fwd, 50, pct);
}`);
    expect(f.routines).toEqual([{ name: 'drive_test', start: { x: -48, y: -48, heading: 90 }, steps: [{ t: 'move', x: -48, y: -24 }, { t: 'turn', heading: 180 }, { t: 'move', x: -48, y: -36 }, { t: 'turn', heading: 90, swing: 'left' }, { t: 'wait', ms: 250 }, { t: 'repeat', times: 2, n: 1 }, { t: 'move', x: 0, y: 0, heading: 45 }, { t: 'turn', heading: 0, at: { x: 10, y: 20 } }, { t: 'move', x: -24, y: -12 }, { t: 'wait', ms: 0, note: 'Was: intake.spin(fwd, 50, pct)' }] }]); expect(f.left).toEqual(['intake.spin(fwd, 50, pct)']);
  });
  it('takes JAR-Template points from where the robot starts when the code never sets the odometry', () => {
    const f = read('chassis.drive_to_point(0, 24); chassis.turn_to_angle(90); chassis.drive_distance(-6);');
    expect(f.routines[0].start).toEqual(start);
    expect(f.routines[0].steps).toMatchObject([{ t: 'move', x: -36, y: -6 }, { t: 'turn', heading: 180 }, { t: 'move', x: -36, y: 0 }]);
  });
  it('reads EZ-Template pid motions, ignores pid_wait and names what it cannot do', () => {
    const f = read(`#include "main.h"
void auton(){
  chassis.odom_xyt_set(-48, -48, 90);
  chassis.pid_drive_set(24, 110);
  chassis.pid_wait();
  chassis.pid_turn_set(180, 90);
  chassis.pid_wait();
  for (int i = 0; i < 2; i++) {
    chassis.pid_odom_set({{0, 0}, fwd, 110});
    chassis.pid_wait();
  }
  chassis.pid_swing_set(ez::LEFT_SWING, 90, 90);
  chassis.pid_wait();
  chassis.pid_turn_set({24, 24}, rev, 90);
  pros::delay(250);
  chassis.slew_drive_set(true);
}`);
    expect(f.routines).toEqual([{ name: 'auton', start: { x: -48, y: -48, heading: 90 }, steps: [{ t: 'move', x: -24, y: -48, speed: 0.87 }, { t: 'turn', heading: 180, speed: 0.71 }, { t: 'repeat', times: 2, n: 1 }, { t: 'move', x: 0, y: 0, speed: 0.87 }, { t: 'turn', heading: 90, swing: 'left', speed: 0.71 }, { t: 'turn', heading: 0, at: { x: 24, y: 24 }, tail: true }, { t: 'wait', ms: 250 }, { t: 'wait', ms: 0, note: 'Was: chassis.slew_drive_set(true)' }] }]); expect(f.left).toEqual(['chassis.slew_drive_set(true)']);
  });
  it('reads RW-Template moves, async motion, waits and turns back from what is exported here', () => {
    const r: Routine = { name: 'rw', start, steps: [{ t: 'move', x: -30, y: -6, speed: 0.5, timeout: 5 }, { t: 'move', x: -30, y: -30, timeout: 5, wait: false }, { t: 'wait', ms: 300 }, { t: 'turn', heading: 180, timeout: 2 }, { t: 'move', x: -20, y: -30, heading: 90 }] };
    const f = read(exportCode(r, tank(), 'RW-Template'));
    const got = f.routines.at(-1)!;
    expect(got.start).toEqual(start);
    expect(got.steps.filter(s => !s.note)).toMatchObject([{ t: 'move', x: -30, y: -6, timeout: 5 }, { t: 'move', x: -30, y: -30, timeout: 5 }, { t: 'wait', ms: 300 }, { t: 'until', on: { c: 'arrived' }, timeout: 5 }, { t: 'turn', heading: 180, timeout: 2 }, { t: 'move', x: -20, y: -30, heading: 90 }]);
    expect(f.left).toEqual([]);
    const manual = read('void autonomous() { runAsync([]{ moveToPoint(10, 20, -1, 2000, true); }); waitForMotion(); turnToAngle(90, 1000); boomerang(24, 24, 1, 180, 0.5, 1500); }');
    expect(manual.routines[0].steps).toMatchObject([{ t: 'move', x: 10, y: 20, dir: 'back', timeout: 2 }, { t: 'turn', heading: 90, timeout: 1 }, { t: 'move', x: 24, y: 24, heading: 180, timeout: 1.5 }]);
  });
  it('reads PROS motor and pneumatic calls on a known robot as steps, and lists other objects', () => {
    const c = tank(), perIn = liftDeg(c, 1, c.lift.motors[0]), top = liftKin(c).topIn;
    const f = readRoutines(`pros::Motor roller(9, pros::MotorGears::green);
pros::MotorGroup lift({18, 19}, pros::MotorGears::green);
pros::adi::DigitalOut claw('A');
void autonomous() {
  chassis.setPose(-60, -6, 90);
  roller.move(127);
  pros::delay(250);
  roller.move(0);
  claw.set(false);
  lift.move_relative(500, 200);
  lift.move_absolute(0, 200);
  pros::Motor intake(7);
  intake.move(127);
}`, 'p', start, c) as Found;
    const plain = f.routines[0].steps.filter(s => !s.note);
    expect(plain).toMatchObject([{ t: 'roller', power: 1 }, { t: 'wait', ms: 250 }, { t: 'roller', power: 0 }, { t: 'claw', closed: false }, { t: 'lift' }, { t: 'lift', height: 0 }]);
    expect((plain[4] as Extract<Step, { t: 'lift' }>).height).toBeCloseTo(Math.min(top, 500 / perIn), 2);
    expect(f.left).toEqual(['pros::Motor intake(7)', 'intake.move(127)']);
  });
  it('reads PROS sensor reads in conditions and turns exported sensor conditions back into them', () => {
    const c = tank(); c.sensors.push(newSensor('distance', 11, '', ''), newSensor('optical', 12, '', ''), newSensor('switch', 0, 'A', ''), newSensor('rotation', 13, '', ''));
    const f = readRoutines(`pros::Distance d(11);
pros::Optical eye(12);
pros::adi::DigitalIn bump('A');
pros::Rotation rot(13);
void autonomous() {
  chassis.setPose(-60, -6, 90);
  while (d.get() > 500) { chassis.turnToHeading(90, 1000); }
  if (eye.get_hue() > 180 && eye.get_hue() < 230) { chassis.turnToHeading(90, 1000); } else { chassis.turnToHeading(0, 1000); }
  if (bump.get_value()) { chassis.turnToHeading(180, 1000); }
  waitUntil(eye.get_proximity() > 100);
  if (eye.get_color() == pros::Color::red) { chassis.turnToHeading(45, 1000); }
  if (pros::c::distance_get(11) < 300) { chassis.turnToHeading(0, 1000); }
  if (rot.get_position() > 9000) { chassis.turnToHeading(270, 1000); }
}`, 'p', start, c) as Found;
    expect(f.left).toEqual([]);
    const conds = f.routines[0].steps.filter(s => 'on' in s && s.on).map(s => (s as { on: unknown }).on);
    expect(conds).toEqual([
      { c: 'not', of: [{ c: 'sensor', at: { kind: 'distance', port: 11 }, read: 'dist', cmp: 'gt', v: 19.69 }] },
      { c: 'all', of: [{ c: 'sensor', at: { kind: 'optical', port: 12 }, read: 'hue', cmp: 'gt', v: 180 }, { c: 'sensor', at: { kind: 'optical', port: 12 }, read: 'hue', cmp: 'lt', v: 230 }] },
      { c: 'sensor', at: { kind: 'switch', port: 0, adi: 'A' }, read: 'pressed', cmp: 'yes' },
      { c: 'sensor', at: { kind: 'optical', port: 12 }, read: 'near', cmp: 'gt', v: 100 },
      { c: 'sensor', at: { kind: 'optical', port: 12 }, read: 'red', cmp: 'yes' },
      { c: 'sensor', at: { kind: 'distance', port: 11 }, read: 'dist', cmp: 'lt', v: 11.81 },
      { c: 'sensor', at: { kind: 'rotation', port: 13 }, read: 'angle', cmp: 'gt', v: 90 },
    ]);
    expect(f.routines[0].steps.filter(s => s.t === 'else')).toHaveLength(1);
    const r: Routine = { name: 'sense', start, steps: [{ t: 'until', on: { c: 'sensor', at: { kind: 'distance', port: 11 }, read: 'dist', cmp: 'lt', v: 6 }, timeout: 2 }, { t: 'if', on: { c: 'sensor', at: { kind: 'optical', port: 12 }, read: 'red', cmp: 'yes' }, n: 1 }, { t: 'turn', heading: 180 }, { t: 'else', n: 1 }, { t: 'turn', heading: 0 }, { t: 'repeat', times: 2, on: { c: 'sensor', at: { kind: 'switch', port: 0, adi: 'A' }, read: 'pressed', cmp: 'yes' }, n: 1 }, { t: 'wait', ms: 100 }] };
    const back = readRoutines(exportCode(r, c, 'LemLib'), 'sense', start, c) as Found;
    expect(back.left).toEqual([]);
    const got = back.routines.at(-1)!;
    expect(got.steps.filter(s => !s.note).map(s => s.t)).toEqual(['until', 'if', 'turn', 'else', 'turn', 'repeat', 'wait']);
    expect(got.steps[0]).toMatchObject({ t: 'until', on: r.steps[0].t === 'until' ? r.steps[0].on : {} });
    expect(got.steps[1]).toMatchObject({ t: 'if', on: r.steps[1].t === 'if' ? r.steps[1].on : {} });
    expect(got.steps[5]).toMatchObject({ t: 'repeat', times: 2, on: r.steps[5].t === 'repeat' ? r.steps[5].on : {} });
  });
  it('reads a list of EZ-Template points as a path', () => {
    const f = read('chassis.odom_xyt_set(0, 0, 0); chassis.pid_odom_set({{{6, 10}, fwd, 110}, {{0, 20}, fwd, 110}, {{0, 30}, fwd, 110}});');
    const p = f.routines[0].steps[0] as Extract<Step, { t: 'path' }>;
    expect(p.t).toBe('path'); expect(p.points).toMatchObject([{ x: 6, y: 10 }, { x: 0, y: 20 }]); expect([p.x, p.y]).toEqual([0, 30]); expect(p.speed).toBeCloseTo(0.87, 2);
  });
  it('never runs anything and never hangs on odd text', () => { for (const t of ['chassis.moveToPoint(((((', 'void a() { chassis.moveToPoint(1, 2, 3); ', 'chassis.moveToPoint(alert(1), 2, 3);', 'for (;;) chassis.moveToPoint(1,2,3);', 'if (x) { } else chassis.turnToHeading(5, 5);', '}}}} chassis.moveToPoint(1,2);', 'chassis.moveToPoint(1e999, 2, 3);']) expect(readRoutines(t, 'x', start)).toBeTruthy(); expect(readRoutines('chassis.moveToPoint(500, 2, 3);', 'x', start)).toMatch(/outside the field/); });
});
describe('trying values', () => {
  it('spreads them evenly, ends included', () => { expect(spread(10, 30, 5)).toEqual([10, 15, 20, 25, 30]); expect(spread(4, 4, 5)).toEqual([4]); expect(spread(8, 2, 3)).toEqual([8, 5, 2]); });
  it('prefers points, then the better bad day, then time', () => { const l = (value: number, mean: number, worst: number, time: number | null) => ({ value, mean, worst, time }); expect(bestOf([l(1, 8, 8, 9), l(2, 9, 0, 9)])).toBe(2); expect(bestOf([l(1, 9, 0, 5), l(2, 9, 4, 9)])).toBe(2); expect(bestOf([l(1, 9, 4, null), l(2, 9, 4, 12), l(3, 9, 4, 11)])).toBe(3); expect(bestOf([])).toBeNull(); });
});
