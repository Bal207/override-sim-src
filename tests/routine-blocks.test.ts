// Repeats, groups, "otherwise", joined conditions, things to do on the way, turn styles, slow ends and shared values:
// as they run, as they are edited, copied, checked, sent to a server and exported.
import { beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';
import { DEFAULT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { active, checkRoutine, exportCode, forAlliance, mend, mirrored, say, targets, unroll, type Routine, type Step } from '../src/core/routine.ts';
import { carryTo, course, drop, idle, nudge, put, span, unwrap, wrapIn } from '../src/core/blocks.ts';
import { freshShared, knobs, learn, share, turnKnob, usersOf } from '../src/core/knobs.ts';
import { holds, sayCond, type Senses } from '../src/core/conds.ts';
import { slim } from '../src/net/messages.ts';
import { cleanRoutine } from '../server/play/check.ts';

let mj: MainModule; beforeAll(async () => { mj = await load(); });
const tank = (p: 'tank4' | 'tank6' = 'tank6', type: 'omni' | 'traction' = 'omni'): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = p; c.drive.groups = driveGroups(p); if (type === 'traction') for (const g of c.drive.groups) g.wheels.forEach((w, i) => { if (i === 1) w.type = 'traction'; }); return c; }, X = () => structuredClone(DEFAULT_ROBOT), start = { x: -40, y: -20, heading: 90 };
const rt = (steps: Step[], o: Partial<Routine> = {}): Routine => ({ name: 'r', start, steps, ...o }), w = (ms: number): Step => ({ t: 'wait', ms }), later: Step = { t: 'if', on: { c: 'time', s: 50 }, n: 1 }, now: Step = { t: 'if', on: { c: 'time', s: 0 }, n: 1 };
function run(steps: Step[], c = X(), sec = 20, at = start) {
  const s = new Session(mj, { kind: 'practice', practice: 'auton', bare: true, seed: 1, entries: [{ config: c, alliance: 'red', x: at.x * IN, y: at.y * IN, heading: at.heading, routine: { ...rt(steps), start: at }, driver: 'none' }] }), seen: { t: number; x: number; y: number; h: number; lift: number; v: number }[] = [];
  s.match.start(); for (let n = 0; n < sec * 100 && !s.ran[0]?.done; n++) { s.tick(); const r = s.sim.robots[0]; seen.push({ t: s.ran[0]!.time, x: r.pos[0] / IN, y: r.pos[1] / IN, h: r.heading, lift: r.liftIn, v: r.speed / IN }); } const q = s.ran[0]!, out = { log: q.log, done: q.done, time: q.ended, seen, ...seen.at(-1)!, claw: s.sim.robots[0].clawClosed }; s.dispose(); return out;
}
const names = (s: Step[]) => s.map(k => (k.t === 'wait' ? String(k.ms) : 'n' in k ? `${k.t}${k.n}` : k.t)).join(' ');

describe('writing it out', () => {
  it('leaves a plain routine as it is, object for object', () => { const r = rt([w(1), { t: 'if', on: { c: 'arrived' }, n: 1 }, w(2)]), u = unroll(r); expect(u.steps).toBe(r.steps); expect(u.src).toBeNull(); });
  it('repeats, nests and calls, and remembers where each step comes from', () => {
    const u = unroll(rt([{ t: 'group', name: 'a', n: 2 }, w(1), w(2), { t: 'repeat', times: 2, n: 2 }, w(3), { t: 'call', name: 'a' }])); expect(names(u.steps)).toBe('1 2 3 1 2 3 1 2'); expect(u.src).toEqual([1, 2, 4, 5, 5, 4, 5, 5]);
    expect(names(unroll(rt([{ t: 'group', name: 'a', n: 1, off: true }, w(1), w(2), { t: 'call', name: 'a' }])).steps)).toBe('2 1'); expect(names(unroll(rt([{ t: 'repeat', times: 9, n: 1, off: true }, w(1)])).steps)).toBe('1');
  });
  it('counts the steps of an "if" anew and jumps over the "otherwise"', () => { const u = unroll(rt([later, { t: 'group', name: 'a', n: 1 }, w(1), { t: 'else', n: 1 }, w(2), w(3)].map((s, i) => (i ? s : { ...later, n: 2 })) as Step[])); expect(names(u.steps)).toBe('if2 1 if1 2 3'); expect(u.src).toEqual([0, 2, -1, 4, 5]); });
  it('never runs away: loops in circles, unknown groups and huge repeats', () => { expect(unroll(rt([{ t: 'group', name: 'a', n: 1 }, { t: 'call', name: 'a' }, { t: 'call', name: 'b' }])).steps).toEqual([]); const big = rt([{ t: 'repeat', times: 50, n: 3 }, { t: 'repeat', times: 50, n: 2 }, { t: 'repeat', times: 50, n: 1 }, w(0)]), u = unroll(big); expect(u.cut).toBe(true); expect(u.steps.length).toBeLessThanOrEqual(1000); expect(checkRoutine(big, X())[0].text).toMatch(/more than 1000/); expect(() => cleanRoutine(big)).toThrow(/too long/); });
});
describe('on the field', () => {
  it('runs a repeat, tells every pass, and ends it early', () => {
    const a = run([{ t: 'repeat', times: 3, n: 2 }, { t: 'lift', height: 5 }, { t: 'lift', height: 1 }]); expect(a.log[1]!.laps).toHaveLength(3); expect(a.log[0]!.end).toBeCloseTo(a.time, 5); expect(a.log[0]!.start).toBeCloseTo(a.log[1]!.start, 5);
    const b = run([{ t: 'repeat', times: 20, on: { c: 'time', s: 0.9 }, n: 1 }, w(200)]); expect(b.log[1]!.laps!.length).toBe(5); expect(b.time).toBeLessThan(1.2); expect(run([{ t: 'repeat', times: 3, on: { c: 'time', s: 0 }, n: 1 }, w(500)]).log[0]!.skip).toBe(true);
  });
  it('takes one of two ways', () => { for (const [q, first] of [[now, true], [later, false]] as const) { const r = run([q, { t: 'lift', height: 6 }, { t: 'else', n: 1 }, { t: 'claw', closed: true }, w(20)]); expect(r.lift > 4).toBe(first); expect(r.claw).toBe(!first); expect([!!r.log[1]!.skip, !!r.log[2]!.skip, !!r.log[3]!.skip]).toEqual([!first, first, first]); expect(r.log[4]!.skip).toBeFalsy(); } });
  it('drives a group again, mirrored and moved', () => {
    const g: Step[] = [{ t: 'group', name: 'go', n: 1 }, { t: 'move', x: -40, y: -14, heading: 90 }], a = run([...g, { t: 'call', name: 'go', dx: 5, dy: -6 }]); expect(a.x).toBeCloseTo(-35, 0); expect(a.y).toBeCloseTo(-20, 0); expect(a.log[2]!.end).toBeGreaterThan(a.log[2]!.start);
    const b = run([{ ...g[0], off: true } as Step, g[1], { t: 'call', name: 'go', as: 'mirror' }], X(), 20, { x: -20, y: -34, heading: 0 }); expect(b.x).toBeCloseTo(-14, 0); expect(b.y).toBeCloseTo(-40, 0); expect(b.log[1]).toBeUndefined();
  });
  it.each<[string, () => RobotConfig]>([['X-drive', X], ['tank', () => tank()]])('does things on the way: %s', (_n, make) => {
    const go = (at: number) => run([{ t: 'move', x: 0, y: -20, heading: 90, speed: 0.5, marks: [{ at, do: { t: 'lift', height: 8 } }] }], make()), where = (r: ReturnType<typeof run>) => r.seen.find(q => q.lift > 0.3)!.x; const a = where(go(20)), b = where(go(70)); expect(a).toBeGreaterThan(-33); expect(a).toBeLessThan(-24); expect(b).toBeGreaterThan(-13); expect(b).toBeLessThan(-3);
  });
  it('does things along a path, and whatever is left at its end', () => { for (const mode of ['pursuit', 'profile'] as const) { const r = run([{ t: 'path', mode, points: [{ x: -20, y: -8 }], x: 0, y: -20, marks: [{ at: 50, do: { t: 'lift', height: 8 } }, { at: 100, do: { t: 'claw', closed: false } }] }]), x = r.seen.find(q => q.lift > 0.3)!.x; expect(x).toBeGreaterThan(-22); expect(x).toBeLessThan(-8); expect(r.claw).toBe(false); } });
  it('slows down for the last inches', () => {
    for (const [s, c] of [[{ t: 'move', x: 0, y: -20, heading: 90 }, X()], [{ t: 'move', x: 0, y: -20, heading: 90 }, tank()], [{ t: 'path', mode: 'profile', points: [], x: 0, y: -20 }, X()], [{ t: 'path', mode: 'pursuit', points: [], x: 0, y: -20 }, X()]] as [Step, RobotConfig][]) {
      const top = (r: ReturnType<typeof run>, a: number, b: number) => Math.max(...r.seen.filter(q => q.x > a && q.x < b).map(q => q.v)), r = run([{ ...s, slow: { inches: 10, speed: 0.2 } } as Step], c), full = run([s], c); expect(top(r, -8, -1)).toBeLessThan(24); expect(top(r, -30, -14)).toBeGreaterThan(30); if (s.t !== 'path' || s.mode !== 'pursuit') expect(r.time).toBeGreaterThan(full.time); /* a pursuit that comes in too fast has to turn back */ expect(r.x).toBeCloseTo(0, -0.3);
    }
  });
  it('turns the way it is told, or to face a point', () => {
    for (const c of [X(), tank('tank6', 'traction')]) { const turnsBy = (s: Step) => { const r = run([s], c); let by = 0; r.seen.forEach((q, i) => { if (i) by += ((q.h - r.seen[i - 1].h + 540) % 360) - 180; }); return [by, r.h]; };
      const [a] = turnsBy({ t: 'turn', heading: 180, way: 'left' }); expect(a).toBeGreaterThan(-275); expect(a).toBeLessThan(-264); const [b] = turnsBy({ t: 'turn', heading: 180, way: 'right' }); expect(b).toBeCloseTo(90, -1); expect(Math.cos((turnsBy({ t: 'turn', heading: 0, at: { x: -40, y: 20 } })[1] * Math.PI) / 180)).toBeGreaterThan(0.998); expect(turnsBy({ t: 'turn', heading: 0, at: { x: -40, y: 20 }, tail: true })[1]).toBeCloseTo(180, -1); }
    const slow = run([{ t: 'turn', heading: 270, speed: 0.3 }]), fast = run([{ t: 'turn', heading: 270 }]); expect(slow.time).toBeGreaterThan(fast.time + 0.5);
  });
  it.each(['omni', 'traction'] as const)('swings round one side on %s wheels', type => { const c = tank('tank6', type), half = Math.max(...c.drive.groups.flatMap(g => g.wheels.map(k => Math.abs(k.y)))); for (const swing of ['left', 'right'] as const) { const r = run([{ t: 'turn', heading: 0, swing }], c), k = swing === 'left' ? 1 : -1; expect(r.log[0]!.late).toBeFalsy(); expect(Math.abs(((r.h + 180) % 360) - 180)).toBeLessThan(3); expect(Math.hypot(r.x - (-40 + k * half), r.y - (-20 + k * half))).toBeLessThan(2); } });
  it('blames the step inside a group that is run again', () => { const r = run([{ t: 'group', name: 'far', n: 1, off: true }, { t: 'move', x: 40, y: -20, timeout: 0.3 }, { t: 'call', name: 'far' }]); expect(r.log[2]!.late).toBe(true); expect(r.log[2]!.why).toMatch(/^Drive to 40, −20: it was not done after 0\.3 s/); });
});
describe('conditions', () => {
  const q = { x: 0, y: 0, heading: 0, time: 5, driving: false, gone: 0, left: 0, lift: 0, cfg: DEFAULT_ROBOT, reading: () => undefined } satisfies Senses, t = { c: 'time', s: 1 } as const, f = { c: 'time', s: 9 } as const;
  it('join with and, or and not', () => { expect(holds({ c: 'all', of: [t, f] }, q)).toBe(false); expect(holds({ c: 'any', of: [t, f] }, q)).toBe(true); expect(holds({ c: 'not', of: [f] }, q)).toBe(true); expect(sayCond({ c: 'all', of: [t, { c: 'any', of: [t, f] }] })).toBe('1 s into the routine and (1 s into the routine or 9 s into the routine)'); });
  it('wait for both', () => { const r = run([{ t: 'lift', height: 8, wait: false }, { t: 'until', on: { c: 'all', of: [{ c: 'lift', cmp: 'gt', inches: 3 }, { c: 'time', s: 1.2 }] }, timeout: 5 }]); expect(r.log[1]!.end).toBeCloseTo(1.2, 1); expect(r.log[1]!.late).toBeFalsy(); });
});
const ALL = (): Step[] => [{ t: 'group', name: 'score', n: 3, note: 'both sides' }, { t: 'move', x: -40, y: -30, heading: 45, slow: { inches: 6, speed: 0.3 }, marks: [{ at: 40, do: { t: 'wrist', deg: 90 } }, { at: 80, do: { t: 'claw', closed: false } }] }, { t: 'turn', heading: 45, at: { x: -10, y: -50 }, way: 'left' }, { t: 'turn', heading: 20, swing: 'right', way: 'left', speed: 0.5 },
  { t: 'repeat', times: 3, on: { c: 'any', of: [{ c: 'near', x: -10, y: -20, inches: 4 }, { c: 'heading', deg: 90 }] }, n: 1 }, { t: 'call', name: 'score', as: 'mirror', dx: 2, dy: -3 }, { t: 'if', on: { c: 'all', of: [{ c: 'time', s: 1 }, { c: 'lift', cmp: 'gt', inches: 2 }] }, n: 1 }, w(1), { t: 'else', n: 1 }, w(2)];
describe('copies, checks and saving', () => {
  it('turns and mirrors there and back', () => { const r = rt(ALL()), clean = (v: unknown) => JSON.parse(JSON.stringify(v)); expect(clean(forAlliance(forAlliance(r, 'blue'), 'blue'))).toEqual(r); expect(clean(mirrored(mirrored(r)))).toEqual(r); const b = forAlliance(r, 'blue'), m = mirrored(r); expect(b.steps[2]).toMatchObject({ at: { x: 10, y: 50 }, way: 'left' }); expect(b.steps[5]).toMatchObject({ dx: -2, dy: 3 }); expect(m.steps[1]).toMatchObject({ x: -30, y: -40, marks: [{ do: { deg: -90 } }, {}] }); expect(m.steps[3]).toMatchObject({ swing: 'left', way: 'right' }); expect(m.steps[5]).toMatchObject({ dx: -3, dy: 2 }); });
  it('drives the same routine the same way for blue', () => { const end = (r: Routine) => course(unroll(r).steps, r.start, (p, s) => (s.t === 'move' ? { ...p, x: s.x, y: s.y } : p), s => s).to.at(-1)!; const r = rt(ALL()), a = end(r), b = end(forAlliance(r, 'blue')); expect([b.x, b.y]).toEqual([-a.x, -a.y]); });
  it('is saved, repaired and passed to the server whole', () => {
    const r = rt(ALL()); expect(mend(structuredClone(r))).toEqual(r); const { note: _, ...head } = r.steps[0]; expect(cleanRoutine(JSON.parse(JSON.stringify(slim(r))))).toEqual({ ...r, steps: [head, ...r.steps.slice(1)] });
    const bad = mend({ name: 'x', start, steps: [{ t: 'group', n: 2 }, { t: 'dance' }, w(1), { t: 'repeat', times: 1e9, n: 'a', on: 5 }, { t: 'move', x: 1, y: 1, slow: 3, marks: [{ at: 900, do: { t: 'lift', height: 4 } }, { at: 5, do: { t: 'move', x: 1, y: 1 } }, null] }, { t: 'turn', heading: 5, way: 'up', at: 4 }, { t: 'call' }] })!; expect(bad.steps).toEqual([{ t: 'group', name: 'Group', n: 1 }, w(1), { t: 'repeat', times: 50, n: 0 }, { t: 'move', x: 1, y: 1, marks: [{ at: 100, do: { t: 'lift', height: 4 } }] }, { t: 'turn', heading: 5 }]);
    for (const s of [{ t: 'repeat', times: 51, n: 0 }, { t: 'call', name: 'a', as: 'x' }, { t: 'move', x: 0, y: 0, marks: [{ at: 5, do: { t: 'move', x: 0, y: 0 } }] }, { t: 'move', x: 0, y: 0, marks: Array(9).fill({ at: 5, do: { t: 'lift', height: 1 } }) }, { t: 'until', on: { c: 'all', of: [] } }, { t: 'turn', heading: 0, way: 'up' }]) expect(() => cleanRoutine(rt([s as Step])), JSON.stringify(s)).toThrow();
  });
  it('gives a match the steps of a group that only runs where it is called', () => { const l = active([{ t: 'group', name: 'a', n: 2, off: true, fold: true }, w(1), { ...w(2), off: true }, { t: 'call', name: 'a' }, { t: 'repeat', times: 2, n: 1, off: true }, w(3)]); expect(names(l)).toBe('group1 1 3'); });
  it('says what is wrong, and has words for everything', () => {
    const c = X(), t = (l: Step[]) => checkRoutine(rt(l), c).map(q => q.text).join(); expect(t([{ t: 'else', n: 1 }, w(1)])).toMatch(/right after/); expect(t([{ t: 'repeat', times: 2, n: 0 }])).toMatch(/no steps in it/); expect(t([{ t: 'call', name: 'x' }])).toMatch(/no group called x/); expect(t([{ t: 'group', name: 'x', n: 1 }, { t: 'call', name: 'x' }])).toMatch(/cannot run itself/); expect(t([{ t: 'turn', heading: 0, swing: 'left' }])).toMatch(/one side still/); expect(t([{ t: 'move', x: -30, y: -20, marks: [{ at: 40, do: { t: 'lift', height: 39 } }] }])).toMatch(/at 40% of the way: the lift only reaches/);
    expect(t([{ t: 'until', on: { c: 'lift', cmp: 'lt', inches: 0 }, timeout: 1 }])).toMatch(/never goes below/); expect(t([{ t: 'until', on: { c: 'lift', cmp: 'lt', inches: 2 }, timeout: 1 }])).toBe(''); // the lift never goes below 0 in, so "below 0" can never hold
    expect(t(ALL().map(s => (s.t === 'turn' ? w(1) : s)))).toBe(''); for (const s of ALL()) expect(say(s, c)).not.toMatch(/undefined|NaN/); const g = targets(rt(ALL()), c); expect(g.path.every(p => [p.x, p.y, p.t].every(Number.isFinite))).toBe(true);
  });
  it('refuses a drive condition in a repeat when no drive is running', () => {
    const c = X(), t = (l: Step[]) => checkRoutine(rt(l), c).map(q => q.text).join();
    expect(t([{ t: 'repeat', times: 2, on: { c: 'arrived' }, n: 1 }, w(1)])).toMatch(/no drive is running/); // the condition holds at once with no drive, so the repeat would never do anything
    expect(t([{ t: 'repeat', times: 2, on: { c: 'driven', inches: 6 }, n: 1 }, w(1)])).toMatch(/no drive is running/);
    expect(t([{ t: 'move', x: -30, y: -20, wait: false }, { t: 'repeat', times: 2, on: { c: 'arrived' }, n: 1 }, w(1)])).toBe(''); // the drive before it is still running
  });
});
describe('editing', () => {
  const list = (): Step[] => [w(0), { t: 'if', on: { c: 'arrived' }, n: 2 }, w(1), w(2), { t: 'else', n: 1 }, w(3), w(4)];
  it('puts steps where they are meant to go', () => { let s = list(); put(s, 1, true, [w(9)]); expect(names(s)).toBe('0 if3 9 1 2 else1 3 4'); put(s, 4, false, [w(8)]); expect(names(s)).toBe('0 if4 9 1 2 8 else1 3 4'); put(s, 1, false, [w(7)]); expect(names(s)).toBe('0 if4 9 1 2 8 else1 3 7 4'); s = []; put(s, -1, false, [w(1)]); expect(names(s)).toBe('1'); });
  it('frames steps and takes the frame away again', () => { const s = list(); expect(span(s, 0, 2)).toEqual([0, 6]); expect(span(s, 2, 5)).toBeNull(); expect(wrapIn(s, 0, 2, { t: 'repeat', times: 2, n: 0 })).toBe(true); expect(names(s)).toBe('repeat6 0 if2 1 2 else1 3 4'); unwrap(s, 0); expect(s).toEqual(list()); unwrap(s, 1); expect(names(s)).toBe('0 1 2 3 4'); });
  it('moves a step in, over and out with the same two buttons', () => { const s = list(), seen: string[] = [], me = s[0]; for (let i = 0; i < 9 && nudge(s, s.indexOf(me), 1); i++) seen.push(names(s)); expect(seen).toEqual(['if3 0 1 2 else1 3 4', 'if3 1 0 2 else1 3 4', 'if3 1 2 0 else1 3 4', 'if2 1 2 else2 0 3 4', 'if2 1 2 else2 3 0 4', 'if2 1 2 else1 3 0 4', 'if2 1 2 else1 3 4 0']); while (nudge(s, s.indexOf(me), -1)); expect(s).toEqual(list()); });
  it('drops onto other steps and deletes whole frames', () => { let s = list(); expect(carryTo(s, 1, 3)).toBe(false); carryTo(s, 6, 1); expect(names(s)).toBe('0 4 if2 1 2 else1 3'); carryTo(s, 0, 6); expect(names(s)).toBe('4 if2 1 2 else2 3 0'); drop(s, 1); expect(names(s)).toBe('4'); s = list(); drop(s, 4); expect(names(s)).toBe('0 if2 1 2 4'); expect(idle([{ t: 'group', name: 'a', n: 1, off: true }, w(1), w(2)])).toEqual([false, true, false]); });
});
describe('shared values', () => {
  const r = () => rt([{ t: 'move', x: -30, y: -20, speed: 0.4, use: { speed: 'slow', x: 'goal' } }, { t: 'turn', heading: 90, speed: 0.4, use: { speed: 'slow' } }, w(300)], { vars: [{ name: 'slow', value: 40 }, { name: 'goal', value: -30 }] });
  it('change every step that uses them, both ways', () => { const a = r(); a.vars![0].value = 60; share(a); expect(a.steps).toMatchObject([{ speed: 0.6 }, { speed: 0.6 }, {}]); (a.steps[1] as { speed: number }).speed = 0.5; learn(a, a.steps[1]); expect(a.vars![0].value).toBe(50); expect(a.steps[0]).toMatchObject({ speed: 0.5 }); expect(usersOf(a, 'slow')).toHaveLength(2); expect(freshShared(a, 'slow')).toBe('slow 2'); });
  it('let go of links that lead nowhere, and of places in a mirrored copy', () => { const a = r(); a.vars!.pop(); share(a); expect(a.steps[0].use).toEqual({ speed: 'slow' }); expect(mirrored(r()).steps[0].use).toEqual({ speed: 'slow' }); expect(mend(structuredClone(r()))).toEqual(r()); expect(forAlliance(r(), 'blue').steps[0].use).toBeUndefined(); });
  it('turn numbers as people see them', () => { const s = r().steps[0]; turnKnob(s, 'speed', 100); expect('speed' in s).toBe(false); turnKnob(s, 'speed', 25); expect(s).toMatchObject({ speed: 0.25 }); expect(knobs(s).map(k => k.key)).toEqual(['x', 'y', 'speed']); });
});
describe('exported code', () => {
  const c = tank('tank6', 'traction');
  it('writes loops, functions, both ways of an "if", and names for shared values', () => {
    const lem = exportCode(rt([{ t: 'group', name: 'grab it', n: 2 }, { t: 'lift', height: 2 }, { t: 'claw', closed: true }, { t: 'repeat', times: 3, n: 1 }, { t: 'call', name: 'grab it' }, { ...now, n: 1 }, w(1), { t: 'else', n: 1 }, w(2)]), c, 'LemLib'); expect(lem.match(/r_grab_it\(\)/g)).toHaveLength(3); expect(lem).toContain('for (int i = 0; i < 3; i++) {'); expect(lem).toContain('} else {'); expect(lem.indexOf('static void r_grab_it')).toBeLessThan(lem.indexOf('void r() {'));
    const v = exportCode(rt([{ t: 'move', x: -30, y: -20, speed: 0.4, use: { speed: 'slow', x: 'goal' } }], { vars: [{ name: 'slow', value: 40 }, { name: 'goal', value: -30 }] }), c, 'LemLib'); expect(v).toContain('static constexpr double slow_value = 40;'); expect(v).toContain('moveToPoint(goal_value, -20, 5000, {.maxSpeed = 127 * slow_value / 100})');
  });
  it('uses what each library has', () => {
    const s: Step[] = [{ t: 'move', x: 0, y: -20, marks: [{ at: 50, do: { t: 'lift', height: 5 } }] }, { t: 'turn', heading: 0, at: { x: 0, y: 0 }, tail: true }, { t: 'turn', heading: 90, swing: 'left', way: 'right' }], lem = exportCode(rt(s), c, 'LemLib'), rw = exportCode(rt(s), c, 'RW-Template'), holo = exportCode(rt([{ t: 'turn', heading: 180, way: 'left' }]), X(), 'HoloLib');
    expect(lem).toMatch(/moveToPoint\(0, -20, 5000, \{\}\);\n {2}chassis\.waitUntil\(20\);\n {2}sim_lift\.move_absolute[^\n]+\n {2}chassis\.waitUntilDone/); expect(lem).toContain('chassis.turnToPoint(0, 0, 2000, {.forwards = false});'); expect(lem).toContain('chassis.swingToHeading(90, lemlib::DriveSide::LEFT, 2000, {.direction = lemlib::AngularDirection::CW_CLOCKWISE});'); expect(rw).toContain('waitUntilTraveled(20);'); expect(holo.match(/turnToHeading/g)).toHaveLength(2);
  });
});
