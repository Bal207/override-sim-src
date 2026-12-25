import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session, type Entry } from '../src/core/session.ts';
import { DEFAULT_ROBOT, driveGroups, newSensor, SENSORS, type RobotConfig, type Sensor, type SensorKind } from '../src/core/robot.ts';
import { IN, type Alliance } from '../src/core/field.ts';
import { active, checkRoutine, depths, flank, forAlliance, insertStep, lookout, mend, mirrored, moveStep, removeStep, say, targets, turnerOf, type Routine, type Step } from '../src/core/routine.ts';
import { newSensorCond, readsOf, refOf, sayCond, type Cond } from '../src/core/conds.ts';
import { sample } from '../src/ui/store.ts';
import { cleanRoutine } from '../server/play/check.ts';
import { slim } from '../src/net/messages.ts';

let mj: MainModule; beforeAll(async () => { mj = await load(); });
const make = (...sensors: Sensor[]): RobotConfig => ({ ...structuredClone(DEFAULT_ROBOT), sensors: [...structuredClone(DEFAULT_ROBOT.sensors), ...sensors] });
const put = (kind: SensorKind, port: number, o: Partial<Sensor> = {}, adi = '', adi2 = ''): Sensor => ({ ...newSensor(kind, port, adi, adi2), on: 'base', ...o });
/** Looks straight ahead from the front edge, above the pieces on the floor. */
const front = put('distance', 12, { x: 6.5, y: 0, z: 9, yaw: 0 });
const open = { x: -48, y: 0, heading: 90 };
/** Runs steps to the end, or for `sec` seconds, and reports where the robot really is. */
function run(steps: Step[], config = make(), start = open, sec = 14, o: { alliance?: Alliance; seed?: number; jitter?: boolean } = {}) {
  const a = o.alliance ?? 'red', rt = forAlliance({ name: 't', start, steps }, a), e: Entry = { config, alliance: a, x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'none' };
  const s = new Session(mj, { kind: 'h2h', seed: o.seed ?? 1, entries: [e], ...(o.jitter ? { jitter: 0.003, poseJitter: { inches: 1, deg: 3 } } : {}) }); s.match.start();
  let n = 0; for (; n < sec * 100 && !s.ran[0]?.done; n++) s.tick(); const done = !!s.ran[0]?.done, log = [...s.ran[0]!.log], b = s.sim.robots[0], out = { done, sec: n / 100, log, x: b.pos[0] / IN, y: b.pos[1] / IN, odom: { ...s.ran[0]!.odom }, lift: b.liftIn, colors: { W: s.sim.toggleColor('W'), S: s.sim.toggleColor('S'), E: s.sim.toggleColor('E'), N: s.sim.toggleColor('N') } }; s.dispose(); return out;
}
const took = (l?: { start: number; end: number }) => l!.end - l!.start, far: Step = { t: 'move', x: -34, y: -12, heading: 90, speed: 0.4, wait: false }, begin = { x: -58, y: -12, heading: 90 };

describe('wait until', () => {
  it('treats the old form with inches exactly as before', () => {
    const old = run([far, { t: 'until', inches: 14 }, { t: 'lift', height: 4 }], make(), begin), now = run([far, { t: 'until', on: { c: 'driven', inches: 14 } }, { t: 'lift', height: 4 }], make(), begin);
    expect(old.done).toBe(true); expect(old.log[1]!.late).toBeFalsy(); expect(took(old.log[1])).toBeGreaterThan(0.3); expect(took(old.log[1])).toBeCloseTo(took(now.log[1]), 5); expect([old.x, old.y]).toEqual([now.x, now.y]);
    expect(took(run([{ t: 'until', inches: 20 }]).log[0])).toBeLessThan(0.05); // no drive: it never hung
  });
  it.each<[string, Cond, [number, number]]>([
    ['distance left', { c: 'left', inches: 8 }, [0.5, 3]], ['drive finished', { c: 'arrived' }, [1, 5]], ['near a point', { c: 'near', x: -44, y: -12, inches: 3 }, [0.4, 3]], ['time', { c: 'time', s: 0.7 }, [0.65, 0.75]],
  ])('waits beside a drive for: %s', (_n, on, [lo, hi]) => { const r = run([far, { t: 'until', on, timeout: 6 }], make(), begin); expect(r.log[1]!.met).toBe(true); expect(r.log[1]!.late).toBeFalsy(); expect(took(r.log[1])).toBeGreaterThan(lo); expect(took(r.log[1])).toBeLessThan(hi); });
  it('waits for a heading and for the lift', () => {
    const h = run([{ ...far, heading: 0 } as Step, { t: 'until', on: { c: 'heading', deg: 45, within: 5 } }], make(), begin); expect(h.log[1]!.late).toBeFalsy(); expect(took(h.log[1])).toBeGreaterThan(0.05);
    const l = run([{ t: 'lift', height: 10, wait: false }, { t: 'until', on: { c: 'lift', cmp: 'gt', inches: 6 } }]); expect(l.log[1]!.met).toBe(true); expect(l.lift).toBeGreaterThan(5.5); expect(l.lift).toBeLessThan(10);
  });
  it('works without a drive, and time counts from the start of the routine', () => { const r = run([{ t: 'wait', ms: 500 }, { t: 'until', on: { c: 'time', s: 1.5 } }]); expect(r.log[1]!.end).toBeCloseTo(1.5, 1); const past = run([{ t: 'wait', ms: 500 }, { t: 'until', on: { c: 'time', s: 0.2 } }]); expect(took(past.log[1])).toBeLessThan(0.03); });
  it('always ends: it carries on after the timeout, or stops the routine', () => {
    const never: Cond = { c: 'near', x: 40, y: 40, inches: 2 }, on = run([{ t: 'until', on: never, timeout: 0.6 }, { t: 'lift', height: 6 }]); expect(on.done).toBe(true); expect(on.log[0]!.late).toBe(true); expect(took(on.log[0])).toBeCloseTo(0.6, 1); expect(on.lift).toBeGreaterThan(5);
    const stop = run([{ t: 'until', on: never, timeout: 0.6, stop: true }, { t: 'lift', height: 6 }]); expect(stop.done).toBe(true); expect(stop.log[0]!.stop).toBe(true); expect(stop.log[1]).toBeUndefined(); expect(stop.lift).toBeLessThan(3);
    const plain = run([{ t: 'until', on: never }]); expect(took(plain.log[0])).toBeCloseTo(3, 1); // the usual limit when the step has none
    for (const c of [{ c: 'driven', inches: 9 }, { c: 'left', inches: 9 }, { c: 'arrived' }] as Cond[]) expect(took(run([{ t: 'until', on: c }]).log[0])).toBeLessThan(0.05);
  });
});
describe('sensors in a routine', () => {
  it('gives every kind of sensor something to compare, in words', () => {
    for (const k of Object.keys(SENSORS) as SensorKind[]) { const s = put(k, SENSORS[k].wire === 'smart' ? 12 : 0, {}, 'C', 'D'), all = readsOf(s); expect(all.length, k).toBeGreaterThan(0); for (const r of all) { expect(r.def).toBeGreaterThanOrEqual(r.lo); expect(r.def).toBeLessThanOrEqual(r.hi); expect(sayCond(newSensorCond(s, r), make(s)), `${k} ${r.id}`).not.toMatch(/undefined|NaN/); } }
  });
  it('gets a number from each of them on the field', () => {
    const all: Sensor[] = (Object.keys(SENSORS) as SensorKind[]).filter(k => k !== 'imu').map((k, i) => SENSORS[k].wire === 'smart' ? put(k, 11 + i) : put(k, 21, {}, 'ABCDEFGH'[['encoder', 'pot', 'switch', 'line', 'ultrasonic', 'gyro', 'accel'].indexOf(k)], 'H')), c = make(...all);
    for (const s of c.sensors) { const r = run([{ t: 'if', on: newSensorCond(s), n: 1 }, { t: 'wait', ms: 50 }], c, open, 2); expect(r.log[0]!.saw?.[0], s.kind).toEqual(expect.any(Number)); expect(r.log[0]!.met, s.kind).toEqual(expect.any(Boolean)); }
  });
  it('drives until the distance sensor is close to a wall, then stops there', () => {
    const r = run([{ t: 'seek', dir: 'forward', on: { c: 'sensor', at: refOf(front), read: 'dist', cmp: 'lt', v: 12 }, speed: 0.15, most: 60, timeout: 8 }], make(front), { x: -36, y: 0, heading: 270 });
    expect(r.log[0]!.met).toBe(true); expect(r.log[0]!.late).toBeFalsy(); const gap = 70.2 + r.x - 6.5; expect(gap).toBeGreaterThan(9); expect(gap).toBeLessThan(13);
  });
  it('stops a drive that finds nothing: at its distance, at its time, and the routine when told to', () => {
    const never: Cond = { c: 'sensor', at: refOf(front), read: 'dist', cmp: 'lt', v: 1 }, s = { x: -60, y: 0, heading: 90 };
    const d = run([{ t: 'seek', dir: 'forward', on: never, most: 12 }], make(front), s); expect(d.log[0]!.late).toBe(true); expect(Math.abs(d.x + 60 - 12)).toBeLessThan(1.5); const t = run([{ t: 'seek', dir: 'forward', on: never, timeout: 0.5 }], make(front), s); expect(took(t.log[0])).toBeLessThan(1.1);
    const h = run([{ t: 'seek', dir: 'forward', on: never, most: 6, stop: true }, { t: 'lift', height: 6 }], make(front), s); expect(h.log[0]!.stop).toBe(true); expect(h.log[1]).toBeUndefined();
  });
  it('drives each way, on a drive that can', () => { for (const [dir, x, y] of [['forward', 10, 0], ['back', -10, 0], ['left', 0, 10], ['right', 0, -10]] as const) { const r = run([{ t: 'seek', dir, on: { c: 'driven', inches: 10 } }], make(), { x: -46, y: 0, heading: 90 }); expect(Math.hypot(r.x + 46 - x, r.y - y), dir).toBeLessThan(1.6); } });
  it('does the steps of an "if" only when it is true', () => {
    const near = (v: number): Step[] => [{ t: 'if', on: { c: 'sensor', at: refOf(front), read: 'dist', cmp: 'lt', v }, n: 2 }, { t: 'lift', height: 8 }, { t: 'wait', ms: 100, off: true }, { t: 'wait', ms: 100 }], at = { x: -46, y: 0, heading: 270 };
    const yes = run(near(40), make(front), at), no = run(near(5), make(front), at); expect(yes.lift).toBeGreaterThan(7); expect(yes.log[0]!.met).toBe(true); expect(no.lift).toBeLessThan(3); expect(no.log[0]!.met).toBe(false); expect(no.log[1]!.skip).toBe(true); expect(no.log[3]!.skip).toBeFalsy(); expect(no.done).toBe(true);
  });
  it('corrects a wrong position with a GPS sensor or the distance to a wall', () => {
    const gps = put('gps', 14, { x: -5.5, y: 0, z: 9, yaw: 180 }), rear = put('distance', 13, { x: -6.5, y: 0, z: 9, yaw: 180 });
    for (const [s, wall, axis] of [[gps, undefined, 'xy'], [rear, 'W', 'x']] as const) {
      const c = make(s), S = new Session(mj, { kind: 'h2h', seed: 2, entries: [{ config: c, alliance: 'red', x: -60 * IN, y: 0, heading: 90, driver: 'none', routine: { name: 'f', start: { x: -60, y: 0, heading: 90 }, steps: [{ t: 'wait', ms: 200 }, { t: 'fix', at: refOf(s), ...(wall ? { wall } : {}) }, { t: 'wait', ms: 300 }] } }] });
      S.match.start(); for (let i = 0; i < 10; i++) S.tick(); S.ran[0]!.odom.x += 3; if (axis === 'xy') S.ran[0]!.odom.y -= 2; for (let i = 0; i < 300 && !S.ran[0]!.done; i++) S.tick(); const o = S.ran[0]!, p = S.sim.robots[0].pos; expect(o.log[1]!.why, s.kind).toBeUndefined(); expect(o.log[1]!.fix!).toBeGreaterThan(1.5); expect(Math.abs(o.odom.x - p[0] / IN), s.kind).toBeLessThan(1); expect(Math.abs(o.odom.y - p[1] / IN)).toBeLessThan(1); S.dispose();
    }
  });
  it('says so when a sensor is gone, and still runs to the end', () => {
    const on: Cond = { c: 'sensor', at: refOf(front), read: 'dist', cmp: 'lt', v: 8 }, steps: Step[] = [{ t: 'until', on, timeout: 0.3 }, { t: 'if', on, n: 1 }, { t: 'lift', height: 6 }, { t: 'seek', dir: 'forward', on, most: 4 }, { t: 'fix', at: refOf(front), wall: 'W' }], rt = { name: 'g', start: open, steps };
    expect(checkRoutine(rt, make(front)).map(b => b.i)).toEqual([]); const bad = checkRoutine(rt, make()); expect(bad.map(b => b.i)).toEqual([0, 1, 3, 4]); expect(bad[0].text).toContain('no longer on this robot'); expect(checkRoutine(rt, make({ ...front, port: 9 }))[0].text).toContain('Choose the one on port 9');
    const r = run(steps); expect(r.done).toBe(true); expect(r.lift).toBeLessThan(3); expect(r.log[4]!.why).toBeTruthy();
  });
});
describe('turn toggle', () => {
  const drives = ['x', 'mecanum', 'tank4', 'tank6', 'h', 'kiwi'] as const, on = (d: (typeof drives)[number]) => { const c = make(); c.drive.preset = d; c.drive.groups = driveGroups(d); return c; };
  it.each(drives)('gets the colour on a %s drive, both colours and both alliances, from a rough start', d => {
    const c = on(d); expect(turnerOf(c)).not.toBeNull(); for (const [alliance, color, seed] of [['red', 'R', 1], ['red', 'B', 2], ['blue', 'R', 3], ['blue', 'B', 4]] as const) { const r = run([{ t: 'toggle', q: 'W', color }], c, { x: -60, y: -6, heading: 90 }, 9, { alliance, seed, jitter: true }); expect(r.log[0]!.why, `${alliance} ${color}`).toBeUndefined(); expect(alliance === 'red' ? r.colors.W : r.colors.E, `${alliance} ${color}`).toBe(alliance === 'red' ? color : color === 'R' ? 'B' : 'R'); }
  }, 60000);
  it('turns it twice: to one colour, then to the other, then leaves it when it is right already', () => { const r = run([{ t: 'toggle', q: 'W', color: 'B' }, { t: 'toggle', q: 'W', color: 'R' }, { t: 'toggle', q: 'W', color: 'R' }], make(), { x: -60, y: -6, heading: 90 }); expect(r.done).toBe(true); expect(r.colors.W).toBe('R'); }, 30000);
  it('checks the colour with an optical sensor beside the roller, so a toggle that somebody else turned still ends right', () => {
    const T = turnerOf(make())!, eye = put('optical', 13, { x: -(T.edge - 0.5), y: 3, z: 13.6, yaw: 180, pitch: 0 }); expect(lookout(make(eye), T)).toEqual(refOf(eye));
    for (const [c, right] of [[make(eye), true], [make(), false]] as const) {
      const s = new Session(mj, { kind: 'h2h', seed: 4, entries: [{ config: c, alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'none', routine: { name: 'e', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'toggle', q: 'W', color: 'R' }] } }] });
      s.match.start(); (s.ran[0] as unknown as { faces: Record<string, string> }).faces.W = 'B'; for (let i = 0; i < 900 && !s.ran[0]?.done; i++) s.tick(); expect(s.sim.toggleColor('W') === 'R').toBe(right); s.dispose(); // believed blue, really yellow
    }
  }, 30000);
  it('gives up in time when it cannot get there', () => { const r = run([{ t: 'toggle', q: 'E', color: 'R', timeout: 1 }], make(), open, 6); expect(r.done).toBe(true); expect(r.log[0]!.why).toBeTruthy(); });
  it('says when the robot has no roller for it', () => { const c = make(); c.roller.on = false; expect(checkRoutine({ name: 't', start: open, steps: [{ t: 'toggle', q: 'W', color: 'R' }] }, c)[0].text).toContain('no toggle roller'); expect(run([{ t: 'toggle', q: 'W', color: 'R' }], c).done).toBe(true); });
});
const every: Step[] = [{ t: 'move', x: -40, y: -8, wait: false }, { t: 'until', on: { c: 'near', x: -40, y: -8, inches: 4 }, timeout: 2, stop: true }, { t: 'until', on: { c: 'heading', deg: 40, within: 4 } }, { t: 'until', on: { c: 'sensor', at: { kind: 'optical', port: 13 }, read: 'red', cmp: 'yes' } }, { t: 'if', on: { c: 'sensor', at: { kind: 'gps', port: 14 }, read: 'x', cmp: 'lt', v: -20 }, n: 1 }, { t: 'seek', dir: 'left', on: { c: 'sensor', at: { kind: 'line', port: 0, adi: 'G' }, read: 'line', cmp: 'lt', v: 1500 }, speed: 0.2, most: 20, timeout: 2 }, { t: 'toggle', q: 'W', color: 'R', timeout: 5 }, { t: 'fix', at: { kind: 'distance', port: 12 }, wall: 'W' }];
describe('turned copies, saved files and matches', () => {
  const rt: Routine = { name: 'all', start: { x: -60, y: -6, heading: 90 }, steps: every };
  it('turns and mirrors there and back', () => {
    const b = forAlliance(rt, 'blue'); expect(b.steps[6]).toMatchObject({ q: 'E', color: 'B' }); expect(b.steps[7]).toMatchObject({ wall: 'E' }); expect(b.steps[3]).toMatchObject({ on: { read: 'blue' } }); expect(b.steps[4]).toMatchObject({ on: { cmp: 'gt', v: 20 } }); expect(b.steps[1]).toMatchObject({ on: { x: 40, y: 8 } });
    expect(JSON.parse(JSON.stringify(forAlliance(b, 'blue')))).toEqual(rt); expect(mirrored(mirrored(rt))).toEqual(rt); expect(mirrored(rt).steps[5]).toMatchObject({ dir: 'right' }); expect(mirrored(rt).steps[6]).toMatchObject({ q: 'S', color: 'R' });
  });
  it('passes the match server whole, and is refused when anything is out of range', () => {
    expect(cleanRoutine(JSON.parse(JSON.stringify(rt)))).toEqual(rt); expect(cleanRoutine({ ...rt, steps: [{ t: 'until', inches: 5 }] }).steps).toEqual([{ t: 'until', inches: 5 }]);
    const at = { kind: 'distance', port: 12 }, on = { c: 'time', s: 1 }; for (const bad of [{ t: 'until', on: { c: 'time', s: 1e9 } }, { t: 'until', on: { c: 'nope' } }, { t: 'until', on, timeout: 1e6 }, { t: 'until', on: { c: 'time', s: NaN } }, { t: 'until', on: null }, { t: 'seek', dir: 'up', on }, { t: 'seek', dir: 'left', on, most: 1e4 }, { t: 'if', on, n: -1 }, { t: 'if', on, n: 1.5 }, { t: 'if', n: 1 }, { t: 'toggle', q: 'X', color: 'R' }, { t: 'toggle', q: 'W', color: 'green' }, { t: 'fix', at: { kind: '__proto__', port: 1 } }, { t: 'fix', at: { kind: 'gps', port: 99 } }, { t: 'fix', at, wall: 'Q' }, { t: 'until', on: { c: 'sensor', at, read: 'x'.repeat(500), cmp: 'lt', v: 1 } }, { t: 'until', on: { c: 'sensor', at, read: 'dist', cmp: 'is', v: 1 } }, { t: 'until', on: { c: 'sensor', at, read: 'dist', cmp: 'lt', v: Infinity } }]) expect(() => cleanRoutine({ ...rt, steps: [bad] }), JSON.stringify(bad)).toThrow();
    const extra = cleanRoutine({ ...rt, steps: [{ t: 'until', on: { ...on, more: 'x'.repeat(9999) }, junk: 1 }] }); expect(extra.steps).toEqual([{ t: 'until', on }]);
  });
  it('drops switched-off steps for a match without moving steps into or out of an "if"', () => { const s: Step[] = [{ t: 'if', on: { c: 'arrived' }, n: 2 }, { t: 'wait', ms: 1, off: true }, { t: 'wait', ms: 2, note: 'n' }, { t: 'wait', ms: 3 }]; expect(slim({ ...rt, steps: s }).steps).toEqual([{ t: 'if', on: { c: 'arrived' }, n: 1 }, { t: 'wait', ms: 2 }, { t: 'wait', ms: 3 }]); expect(active(s)[0]).toMatchObject({ n: 1 }); });
  it('repairs a damaged save and leaves a good one alone', () => {
    expect(mend(structuredClone(rt))).toEqual(rt); for (const r of sample) expect(mend(structuredClone(r))).toEqual(r); expect(mend(null)).toBeNull(); expect(mend({ name: 'x' })).toBeNull();
    const m = mend({ name: 5, start: { x: null, y: 1, heading: 'a' }, steps: [null, { t: 'dance' }, { t: 'move', x: null, y: 3, heading: null, speed: NaN }, { t: 'until', on: { c: 'sensor' } }, { t: 'until' }, { t: 'wait', ms: null }, { t: 'toggle', q: 'W' }] })!; expect(m.steps).toEqual([{ t: 'move', x: 0, y: 3 }, { t: 'until', inches: 12 }, { t: 'wait', ms: 250 }]); expect(m.start.heading).toBe(90);
  });
  it('has words for every step', () => { for (const s of every) expect(say(s, make())).not.toMatch(/undefined|NaN/); });
});
describe('changing the list', () => {
  const w = (ms: number): Step => ({ t: 'wait', ms }), list = (): Step[] => [w(0), { t: 'if', on: { c: 'arrived' }, n: 2 }, w(1), w(2), w(3)], ids = (s: Step[]) => s.map(q => (q.t === 'wait' ? q.ms : `if${(q as { n: number }).n}`));
  it('keeps the steps of an "if" together', () => {
    let s = list(); expect(depths(s)).toEqual([0, 0, 1, 1, 0]); insertStep(s, 3, w(9)); expect(ids(s)).toEqual([0, 'if3', 1, 9, 2, 3]); removeStep(s, 3); expect(ids(s)).toEqual([0, 'if2', 1, 2, 3]);
    expect(moveStep(s, 1, 4)).toBe(2); expect(ids(s)).toEqual([0, 3, 'if2', 1, 2]); expect(moveStep(s, 2, 0)).toBe(0); expect(ids(s)).toEqual(['if2', 1, 2, 0, 3]); s = list(); expect(moveStep(s, 1, 2)).toBe(1); expect(ids(s)).toEqual(ids(list()));
    s = list(); moveStep(s, 2, 3); expect(ids(s)).toEqual([0, 'if2', 2, 1, 3]);
  });
});
describe('targets', () => {
  it('tells which goals and toggles a routine uses and where it is over time', () => {
    const three = sample.find(r => r.name === 'Three-piece stack')!, t = targets(three, DEFAULT_ROBOT); expect(t.goals).toContain(1); expect(t.points.length).toBeGreaterThan(0); expect(t.path[0]).toEqual({ x: three.start.x, y: three.start.y, t: 0 }); for (let i = 1; i < t.path.length; i++) expect(t.path[i].t).toBeGreaterThanOrEqual(t.path[i - 1].t);
    const g = targets({ name: 'g', start: open, steps: every }, make()); expect(g.toggles).toEqual(['W']); expect(g.path.every(p => [p.x, p.y, p.t].every(Number.isFinite))).toBe(true); const b = targets(forAlliance({ name: 'g', start: open, steps: [{ t: 'toggle', q: 'W', color: 'R' }] }, 'blue'), make()); expect(b.toggles).toEqual(['E']);
    expect(targets({ name: 'e', start: open, steps: [] }, make())).toEqual({ goals: [], toggles: [], points: [], path: [{ x: -48, y: 0, t: 0 }, { x: -48, y: 0, t: 0 }] }); expect(targets({ name: 'o', start: open, steps: [{ t: 'toggle', q: 'W', color: 'R', off: true }] }, make()).toggles).toEqual([]);
  });
  it('is close to what the robot then does', () => {
    const steps: Step[] = [{ t: 'move', x: -34, y: 0, heading: 90 }, { t: 'wait', ms: 500 }, { t: 'move', x: -56, y: 0, heading: 90 }], r = run(steps, make(), { x: -56, y: 0, heading: 90 }), t = targets({ name: 'n', start: { x: -56, y: 0, heading: 90 }, steps }, make()); expect(Math.abs(t.path.at(-1)!.t - r.sec)).toBeLessThan(1);
  });
});
/** Runs steps on a robot that stands `off` from where the routine thinks. */
function misplaced(steps: Step[], config: RobotConfig, start: { x: number; y: number; heading: number }, off: { x: number; y: number; heading: number }) {
  const s = new Session(mj, { kind: 'practice', practice: 'auton', seed: 2, entries: [{ config, alliance: 'red', x: (start.x + off.x) * IN, y: (start.y + off.y) * IN, heading: start.heading + off.heading, routine: { name: 't', start, steps }, driver: 'none' }] }); s.match.start(); for (let n = 0; n < 1500 && !s.ran[0]?.done; n++) s.tick();
  const r = s.ran[0]!, b = s.sim.robots[0], out = { log: [...r.log], x: b.pos[0] / IN, y: b.pos[1] / IN, heading: b.heading, dx: r.odom.x - b.pos[0] / IN, dy: r.odom.y - b.pos[1] / IN, turn: ((r.odom.heading - b.heading + 540) % 360) - 180 }; s.dispose(); return out;
}
const drive = (p: 'x' | 'mecanum' | 'tank4' | 'tank6' | 'h', ...s: Sensor[]) => { const c = make(...s); c.drive.preset = p; c.drive.groups = driveGroups(p); return c; };
describe('finding the position again', () => {
  const spot = { x: -56, y: -38, heading: 90 };
  it.each(['x', 'mecanum', 'h', 'tank4', 'tank6'] as const)('squares up its back on a wall: %s', d => {
    const r = misplaced([{ t: 'square', dir: 'back' }], drive(d), spot, { x: 1.5, y: 0, heading: 3 }); expect(r.log[0]!.why).toBeUndefined(); expect(r.log[0]!.fix).toBeGreaterThan(1); expect(Math.abs(r.dx)).toBeLessThan(0.15); expect(Math.abs(r.turn)).toBeLessThan(0.5);
  });
  it('does not take the cups at a wall for the wall', () => { for (const d of ['x', 'tank4', 'tank6'] as const) { const r = misplaced([{ t: 'square', dir: 'back' }], drive(d), { x: -56, y: -23.5, heading: 90 }, { x: 1.5, y: 0, heading: 0 }); expect(r.log[0]!.fix).toBeUndefined(); expect(r.log[0]!.why).toBeTruthy(); } });
  it('says why when there is no wall to square up on', () => {
    const r = misplaced([{ t: 'square', dir: 'back', timeout: 0.6 }], drive('x'), { x: -30, y: -10, heading: 90 }, { x: 0, y: 0, heading: 0 }); expect(r.log[0]!.why).toBeTruthy(); expect(Math.abs(r.dx)).toBeLessThan(1); // the position stays as it was
    expect(typeof flank(drive('tank6'), 'left')).toBe('string'); expect(typeof flank(drive('x'), 'forward')).toBe('string'); expect(typeof flank(drive('x'), 'back')).toBe('number');
    const issue = (dir: 'back' | 'left') => checkRoutine({ name: 'n', start: spot, steps: [{ t: 'square', dir }] }, drive('tank6')); expect(issue('back')).toEqual([]); expect(issue('left')).not.toEqual([]);
  });
  it('mirrors, repairs and describes the step', () => {
    expect(mirrored({ name: 'n', start: spot, steps: [{ t: 'square', dir: 'left' }, { t: 'square', dir: 'back' }] }).steps).toEqual([{ t: 'square', dir: 'right' }, { t: 'square', dir: 'back' }]);
    expect(mend({ name: 'n', start: spot, steps: [{ t: 'square', dir: 'up' }] })!.steps.every(s => s.t !== 'square' || ['forward', 'back', 'left', 'right'].includes(s.dir))).toBe(true); expect(say({ t: 'square', dir: 'back' }, make())).toMatch(/back/i);
  });
  it('learns its place from the wall while it turns a toggle', () => { const r = misplaced([{ t: 'toggle', q: 'W', color: 'R' }], make(), { x: -60, y: -6, heading: 90 }, { x: 0.5, y: 0, heading: 1.5 }); expect(Math.abs(r.dx)).toBeLessThan(0.3); expect(Math.abs(r.turn)).toBeLessThan(0.5); });
  it('trusts tracking wheels over driven ones that slide', () => {
    const wheel = (port: number, yaw: number, x: number, y: number) => put('rotation', port, { reads: 'wheel', yaw, x, y, z: 0, dia: 2 }), steps: Step[] = [{ t: 'move', x: -36, y: -8, heading: 180 }, { t: 'move', x: -36, y: -32, heading: 270 }, { t: 'move', x: -36, y: -10, heading: 180 }], at = { x: -60, y: -6, heading: 90 }, none = { x: 0, y: 0, heading: 0 };
    const err = (r: { dx: number; dy: number }) => Math.hypot(r.dx, r.dy), bare = err(misplaced(steps, drive('tank4'), at, none)), with2 = err(misplaced(steps, drive('tank4', wheel(12, 0, 0, 1), wheel(13, 90, -2, 0)), at, none)); expect(with2).toBeLessThan(0.4); expect(with2).toBeLessThan(bare / 2);
  });
});
describe('robots that cannot strafe', () => {
  it.each(['tank4', 'tank6'] as const)('go straight to a point they would have to enter sideways, and turn there: %s', d => {
    const r = misplaced([{ t: 'move', x: -35, y: -6, heading: 180 }, { t: 'move', x: -35, y: -20, heading: 270 }], drive(d), { x: -60, y: -6, heading: 90 }, { x: 0, y: 0, heading: 0 }); expect(r.log.some(l => l!.late)).toBe(false); expect(Math.hypot(r.x + 35, r.y + 20)).toBeLessThan(d === 'tank6' ? 1.5 : 2.2); expect(Math.abs(r.heading - 270)).toBeLessThan(2.5); expect(r.log[1]!.end).toBeLessThan(6.5);
  });
  it('do not swing out over a few inches to get in line', () => { let most = 0; const c = drive('tank6'), start = { x: -40, y: -20, heading: 90 }, s = new Session(mj, { kind: 'practice', practice: 'auton', bare: true, seed: 1, entries: [{ config: c, alliance: 'red', x: start.x * IN, y: start.y * IN, heading: 90, routine: { name: 't', start, steps: [{ t: 'move', x: -37, y: -18.7, heading: 90 }] }, driver: 'none' }] }); s.match.start(); for (let n = 0; n < 500 && !s.ran[0]?.done; n++) { s.tick(); most = Math.max(most, Math.abs(s.sim.robots[0].heading - 90)); } expect(s.ran[0]!.log[0]!.late).toBeFalsy(); expect(most).toBeLessThan(30); s.dispose(); });
});
it('a drive that passes a point goes on once it is level with it', () => { const r = run([{ t: 'move', x: -30, y: 0, through: true }, { t: 'move', x: -30, y: -10, heading: 90 }], make(), { x: -48, y: 5, heading: 90 }); expect(r.log[0]!.late).toBeFalsy(); expect(took(r.log[0])).toBeLessThan(1.5); });
it('pieces that stand a little off do not fall over', () => { for (const seed of [1, 2, 3, 4]) { const s = new Session(mj, { kind: 'h2h', seed, jitter: 0.003, entries: [] }), at = () => [...s.sim.pins, ...s.sim.cups].map(o => s.sim.state(o)), was = at().map(p => [...p.p]); for (let i = 0; i < 100; i++) s.tick(); at().forEach((p, i) => expect(Math.hypot(...p.p.map((v, k) => v - was[i][k]))).toBeLessThan(0.006)); s.dispose(); } });
