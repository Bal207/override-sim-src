// Routines from files, LemLib paths and code, and the search over a range of values.
import { describe, expect, it } from 'vitest';
import { placedAt, readRoutines, routineFile, thin, type Found } from '../src/core/import.ts';
import { checkRoutine, exportCode, type Routine, type Step } from '../src/core/routine.ts';
import { DEFAULT_ROBOT, driveGroups } from '../src/core/robot.ts';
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
  it('puts code that counts from the robot where the robot starts', () => { const r = placedAt(read('chassis.setPose(0,0,0); chassis.moveToPoint(0, 24, 2000); chassis.moveToPose(12, 24, 90, 2000);').routines[0], start); expect(r.start).toEqual(start); expect(r.steps).toMatchObject([{ x: -36, y: -6 }, { x: -36, y: -18, heading: 180 }]); });
  it('reads back what is exported here', () => { const r: Routine = { name: 'loop', start, steps: [{ t: 'move', x: -30, y: -6, speed: 0.5 }, { t: 'turn', heading: 180 }, { t: 'wait', ms: 300 }, { t: 'move', x: -30, y: -30 }] }, f = read(exportCode(r, tank(), 'LemLib')); const got = f.routines.at(-1)!; expect(got.start).toEqual(start); expect(got.steps.filter(s => !s.note)).toMatchObject([{ t: 'move', x: -30, y: -6, speed: 0.5 }, { t: 'turn', heading: 180 }, { t: 'wait', ms: 300 }, { t: 'move', x: -30, y: -30 }]); expect(checkRoutine(got, tank())).toEqual([]); });
  it('never runs anything and never hangs on odd text', () => { for (const t of ['chassis.moveToPoint(((((', 'void a() { chassis.moveToPoint(1, 2, 3); ', 'chassis.moveToPoint(alert(1), 2, 3);', 'for (;;) chassis.moveToPoint(1,2,3);', 'if (x) { } else chassis.turnToHeading(5, 5);', '}}}} chassis.moveToPoint(1,2);', 'chassis.moveToPoint(1e999, 2, 3);']) expect(readRoutines(t, 'x', start)).toBeTruthy(); expect(readRoutines('chassis.moveToPoint(500, 2, 3);', 'x', start)).toMatch(/outside the field/); });
});
describe('trying values', () => {
  it('spreads them evenly, ends included', () => { expect(spread(10, 30, 5)).toEqual([10, 15, 20, 25, 30]); expect(spread(4, 4, 5)).toEqual([4]); expect(spread(8, 2, 3)).toEqual([8, 5, 2]); });
  it('prefers points, then the better bad day, then time', () => { const l = (value: number, mean: number, worst: number, time: number | null) => ({ value, mean, worst, time }); expect(bestOf([l(1, 8, 8, 9), l(2, 9, 0, 9)])).toBe(2); expect(bestOf([l(1, 9, 0, 5), l(2, 9, 4, 9)])).toBe(2); expect(bestOf([l(1, 9, 4, null), l(2, 9, 4, 12), l(3, 9, 4, 11)])).toBe(3); expect(bestOf([])).toBeNull(); });
});
