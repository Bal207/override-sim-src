// One short scene per rule: the offence is reported once with the right cost, and a near miss is not reported.
import { afterEach, expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { GOALS, HALF, IN, type Alliance, type MatchKind } from '../src/core/field.ts';
import { Match } from '../src/core/match.ts';
import { newMech } from '../src/core/mechs.ts';
import { DEFAULT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from '../src/core/presets.ts';
import { Sim } from '../src/core/sim.ts';
const mj = await load(), open: Sim[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
const RAD = Math.PI / 180, tank = (): RobotConfig => { const c = structuredClone(DEFAULT_ROBOT); c.drive.preset = 'tank4'; c.drive.groups = driveGroups('tank4'); return c; };
type Spot = [Alliance, number, number, number]; // inches, and the direction it faces: 0 = +x
/** A match with robots at rest. `drive` gives forward volts, `go` runs seconds. */
function scene(spots: Spot[], o: { kind?: MatchKind; auton?: boolean; change?: (c: RobotConfig) => void } = {}) {
  const s = new Sim(mj, { kind: o.kind ?? 'h2h', seed: 1, robots: spots.map(([alliance, x, y, face]) => { const config = tank(); o.change?.(config); return { config, alliance, x: x * IN, y: y * IN, heading: 90 - face }; }) }); open.push(s);
  const m = new Match(s, o.kind ?? 'h2h'); m.skipAuton = !o.auton; m.start(); const volts = spots.map(() => 0), all: (() => void)[] = [];
  const go = (t: number, each?: () => void) => { for (let i = 0; i < t * 100; i++) { s.robots.forEach((r, k) => r.cfg.drive.groups.forEach(g => g.motors.forEach(d => r.command(d.port, 'voltage', volts[k] * 1000)))); each?.(); s.tick(); m.tick(); if (m.phase === 'pause') m.resume(); } };
  const move = (k: number, x: number, y: number, face: number, z = s.robots[k].pos[2]) => { const r = s.robots[k], q = s.data.qpos, a = face * RAD / 2; q.set([x * IN, y * IN, z, Math.cos(a), 0, 0, Math.sin(a)], r.q); s.data.qvel.fill(0, r.v, r.v + 6); };
  const of = (rule: string) => m.violations.filter(v => v.rule === rule), end = () => { m.clock = Math.min(m.clock, 0.01); go(5.2); return m.final!; };
  /** Reports a touch that the physics does not make. */ const feign = (...pairs: [string, string][]) => { const real = s.contacts.bind(s); s.contacts = () => [...real(), ...pairs.map(([a, b]) => [s.bodyKind.indexOf(a), s.bodyKind.indexOf(b)] as [number, number])]; return () => { s.contacts = real; }; };
  const free = (n = 0) => s.pins.findIndex((p, i) => { const [x, y] = s.state(p).p; return Math.abs(x) < HALF && Math.abs(y) < HALF && s.state(p).p[2] < 0.12 && !GOALS.some(g => Math.hypot(g.x - x, g.y - y) < 0.15) && !s.robots.some(r => Math.hypot(r.pos[0] - x, r.pos[1] - y) < 0.4) && n-- === 0; });
  const pinOn = (goal: number) => s.pins.findIndex(p => { const [x, y] = s.state(p).p; return Math.hypot(GOALS[goal].x - x, GOALS[goal].y - y) < 0.05; });
  return { s, m, volts, go, move, of, end, feign, free, pinOn, all };
}
const RED: Spot = ['red', -60, 0, 0], BLUE: Spot = ['blue', 60, 0, 180];

test('robots that stand still break no rule', () => { const q = scene([RED, BLUE], { auton: true }); q.go(17); expect(q.m.violations).toEqual([]); expect(q.m.warnings).toEqual([]); });

test('SG7: crossing the line in autonomous costs the bonus and is reported once', () => {
  const q = scene([RED, BLUE], { auton: true }); q.go(1); q.move(0, 25, 12, 0); q.go(3); expect(q.of('SG7').filter(v => /Crossed/.test(v.text))).toHaveLength(1); expect(q.of('SG7')[0]).toMatchObject({ alliance: 'red', robot: 0, severity: 'minor', phase: 'auton' });
  q.move(0, -60, 0, 0); q.go(12); expect(q.m.bonus.blue).toBeGreaterThan(0); expect(q.m.bonus.red).toBe(0); expect(q.m.awp.red).toBe(false);
});
test('SG7: standing just short of the line is fine, and so is the Midfield', () => { const q = scene([RED, BLUE], { auton: true }); q.go(0.5); q.move(0, -14, -6, 0); q.go(1); expect(q.of('SG7')).toEqual([]); });
test('SG7: pushing an opponent on its own side is a disqualification', () => {
  const q = scene([RED, BLUE], { auton: true }); q.go(0.3); q.move(0, 34, 12, 0); q.move(1, 48, 12, 0); q.volts[0] = 6; const stop = q.feign(['r0_base', 'r1_base']); q.go(1.6); stop(); expect(q.of('SG7').some(v => v.severity === 'major')).toBe(true);
});

test('SG9: a touch of the opposing Alliance Goal is a warning; the fourth is a disqualification', () => {
  const q = scene([RED, BLUE]); q.go(0.3); for (let i = 0; i < 4; i++) { const stop = q.feign(['r0_base', 'goal5']); q.go(0.8); stop(); q.go(1.5); if (i < 3) expect(q.of('SG9').map(v => v.severity)).toEqual(Array(i + 1).fill('minor')); }
  expect(q.of('SG9').map(v => v.severity)).toEqual(['minor', 'minor', 'minor', 'major']);
});
test('SG9: brief touches never add up, and the own goal is free to touch', () => {
  const q = scene([RED, BLUE]); q.go(0.3); for (let i = 0; i < 6; i++) { const stop = q.feign(['r0_base', 'goal5'], ['r1_base', 'goal7']); q.go(0.2); stop(); q.go(1.3); }
  expect(q.of('SG9').every(v => v.severity === 'minor' && v.robot === 0)).toBe(true); expect(q.of('SG9')).toHaveLength(6);
});
/** Puts a pin on a goal, lets it settle, and has robot `by` knock it off again. */
function knock(q: ReturnType<typeof scene>, goal: number, by: number, touch = true) {
  let i = q.pinOn(goal); if (i < 0) { i = q.free(); q.s.place(q.s.pins[i], [GOALS[goal].x, GOALS[goal].y, GOALS[goal].h + 0.09]); } q.go(1.5); const stop = touch ? q.feign([`r${by}_base`, `pin${i}`]) : () => {}; q.go(0.2); stop();
  q.s.place(q.s.pins[i], [0.3 * (by + 1), -0.9, 0.09]); q.go(1);
}
test('SG9: taking a piece off the opposing Alliance Goal is a disqualification, off the own goal it is not', () => {
  const q = scene([RED, BLUE]); q.go(0.3); knock(q, 5, 0); expect(q.of('SG9').filter(v => v.severity === 'major')).toHaveLength(1); knock(q, 1, 0); expect(q.of('SG9').filter(v => v.severity === 'major')).toHaveLength(1);
  const f = q.end(); expect(f.dq).toMatchObject([{ robot: 0, alliance: 'red', rule: 'SG9' }]); expect(f.winner).toBe('blue'); expect(f.red).toBe(0);
});
test('SG10: a pin off a neutral goal is a warning unless its 10 points decide the match', () => {
  for (const [lead, major] of [[3, true], [40, false]] as const) {
    const q = scene([RED, BLUE]); q.go(0.3); knock(q, 2, 0); expect(q.of('SG10')).toHaveLength(1); expect(q.of('SG10')[0].severity).toBe('minor'); const s = q.m.score(); q.m.bonus = { red: Math.max(0, s.blue - s.red) + lead, blue: Math.max(0, s.red - s.blue) };
    const f = q.end(); expect(f.dq).toHaveLength(major ? 1 : 0); expect(f.winner).toBe(major ? 'blue' : 'red'); expect(q.of('SG10')[0].severity).toBe(major ? 'major' : 'minor');
  }
});
test('SG10: the loser is not disqualified, and a stack that falls by itself is nobody\'s fault', () => {
  const q = scene([RED, BLUE]); q.go(0.3); knock(q, 2, 0); knock(q, 6, 1, false); expect(q.of('SG10')).toHaveLength(1); q.m.bonus = { red: 0, blue: 90 }; expect(q.end()).toMatchObject({ dq: [], winner: 'blue' });
});
test('SG10: a stack that only sways, or a pin put straight back, is no offence', () => {
  const q = scene([RED, BLUE]); q.go(0.5); const i = q.pinOn(2), G = GOALS[2]; q.feign(['r0_base', `pin${i}`]); q.go(1, () => q.s.place(q.s.pins[i], [G.x + 0.06, G.y, G.h])); q.go(0.3, () => q.s.place(q.s.pins[i], [G.x, G.y, G.h + 0.2])); q.s.place(q.s.pins[i], [G.x, G.y, G.h + 0.01]); q.go(2); expect(q.m.violations).toEqual([]);
});
test('SG9: putting a piece on the opposing Alliance Goal is a disqualification', () => {
  const q = scene([RED, BLUE]); q.go(0.3); const i = q.free(), stop = q.feign(['r0_base', `pin${i}`]); q.go(0.15); stop(); q.s.place(q.s.pins[i], [GOALS[5].x, GOALS[5].y, GOALS[5].h + 0.09]); q.go(1.5); expect(q.of('SG9')).toMatchObject([{ severity: 'major', robot: 0 }]);
});
test('SG12: a late pin that decides the match is a disqualification', () => {
  for (const [lead, major] of [[-1, true], [60, false]] as const) {
    const q = scene([RED, BLUE]); q.go(0.3); q.s.place(q.s.pins[q.pinOn(0)], [0.3, -0.9, 0.09]); q.go(0.5); q.m.clock = 9.5; const i = q.s.pins.findIndex((p, n) => (p.top === 'R' || p.bottom === 'R') && q.s.state(p).p[2] < 0.12 && Math.abs(q.s.state(p).p[0]) < 1.3 && n !== 0), stop = q.feign(['r0_base', `pin${i}`]); q.go(0.15); stop();
    q.s.place(q.s.pins[i], [0, 0, GOALS[0].h + 0.09], [0, 0, q.s.pins[i].top === 'R' ? 1 : -1]); q.go(2); const sc = q.m.score(); expect(sc.goals[0].red).toBe(1); q.m.bonus = { red: Math.max(0, sc.blue - sc.red) + (lead < 0 ? 2 : lead), blue: Math.max(0, sc.red - sc.blue) }; expect(q.end().dq).toHaveLength(major ? 1 : 0);
  }
});
test('GG16: a robot shoved through a neutral stack is not at fault, the one that shoved it gets the warning', () => {
  const q = scene([RED, BLUE]); q.go(0.5); const i = q.pinOn(6), still = () => { q.move(0, 34, -24, 0); q.move(1, 20, -24, 0); }; q.volts[1] = 8; q.feign(['r0_base', 'r1_base'], ['r0_base', `pin${i}`]); q.go(0.3, still); q.go(0.8, () => { still(); q.s.place(q.s.pins[i], [0.3, 0.9, 0.09]); }); expect(q.of('SG10')).toEqual([]); expect(q.of('GG16')).toMatchObject([{ robot: 1, severity: 'minor' }]);
});
test('GG13: offences by both sides in autonomous leave no bonus', () => { const q = scene([RED, BLUE], { auton: true }); q.go(0.5); q.move(0, 25, 12, 0); q.move(1, -25, -12, 0); q.go(1); q.move(0, -60, 0, 0); q.move(1, 60, 0, 180); q.go(14); expect(q.m.bonus).toEqual({ red: 0, blue: 0 }); expect(q.m.awp).toEqual({ red: false, blue: false }); });
test('Skills: a disqualification scores nothing', () => { const q = scene([RED], { kind: 'skills-driver' }); q.go(0.3); for (let i = 0; i < 4; i++) { const stop = q.feign(['r0_fingerL', 'goal4'], ['r0_fingerR', 'goal4']); q.go(2.2); stop(); q.go(1.3); } expect(q.of('GG9').map(v => v.severity)).toEqual(['minor', 'minor', 'minor', 'major']); expect(q.end()).toMatchObject({ red: 0, winner: null, dq: [{ robot: 0, rule: 'GG9' }] }); });
test('Skills: goals may be emptied and the whole field may be used', () => { const q = scene([RED], { kind: 'skills-driver' }); q.go(0.3); knock(q, 5, 0); q.move(0, 60, 0, 0); q.go(1); expect(q.m.violations).toEqual([]); });

test('SG12: a pin on the Midfield Goal in the last 10 seconds counts only then', () => {
  for (const late of [false, true]) {
    const q = scene([RED, BLUE]); q.go(0.3); q.s.place(q.s.pins[q.pinOn(0)], [0.3, -0.9, 0.09]); q.go(0.5); if (late) q.m.clock = 9.5; const i = q.free(), stop = q.feign(['r0_base', `pin${i}`]); q.go(0.15); stop();
    q.s.place(q.s.pins[i], [0, 0, GOALS[0].h + 0.09]); q.go(2); expect(q.of('SG12')).toHaveLength(late ? 1 : 0);
  }
});

test('SG6: two pins for more than a second, once; a short overlap is only a warning', () => {
  const q = scene([RED, BLUE]); q.go(0.3); const lift = (a: number, b: number) => () => { [a, b].forEach((i, k) => q.s.place(q.s.pins[i], [-0.9 + k * 0.3, 0, 0.6])); }, a = q.free(0), b = q.free(1), stop = q.feign(['r0_base', `pin${a}`], ['r0_base', `pin${b}`]);
  q.go(0.8, lift(a, b)); expect(q.of('SG6')).toEqual([]); expect(q.m.warnings.some(w => w.rule === 'SG6')).toBe(true); q.go(2, lift(a, b)); expect(q.of('SG6')).toHaveLength(1); stop(); q.go(1); expect(q.m.warnings).toEqual([]);
});
test('SG6: pushing pins along the floor is not holding them', () => { const q = scene([RED, BLUE]); q.go(0.3); q.feign(['r0_base', `pin${q.free(0)}`], ['r0_base', `pin${q.free(1)}`]); q.go(2); expect(q.of('SG6')).toEqual([]); });

test('SG11: taking a load from the other side\'s loader', () => {
  for (const [who, n] of [[0, 1], [1, 0]]) { const q = scene([RED, BLUE]); q.go(0.3); expect(q.m.load(2, 'pin')).toBeNull(); q.go(0.6); const at = q.s.pins.findIndex(p => { const c = q.s.state(p).p; return c[0] > 1.6 && c[0] < 1.8 && Math.abs(c[1]) > 1; }); expect(at).toBeGreaterThanOrEqual(0); q.feign([`r${who}_fingerL`, `pin${at}`]); q.go(1.2); expect(q.of('SG11')).toHaveLength(n); }
});
test('SG13: staying in the opposing Load Zone', () => {
  const q = scene([RED, BLUE]); q.go(0.3); q.move(0, 60, 58, 0); q.go(2.5); expect(q.of('SG13')).toEqual([]); expect(q.m.warnings).toMatchObject([{ rule: 'SG13', robot: 0 }]); q.go(2); expect(q.of('SG13')).toMatchObject([{ severity: 'minor' }]); q.go(7); expect(q.of('SG13')).toMatchObject([{ severity: 'major' }]);
  const own = scene([RED, BLUE]); own.go(0.3); own.move(0, -60, 58, 180); own.go(5); expect(own.of('SG13')).toEqual([]);
});
test('SG13: hitting a robot in its Load Zone, unless it does the driving', () => {
  for (const [push, n] of [[6, 1], [0, 0]]) { const q = scene([RED, BLUE]); q.go(0.3); q.move(1, 61, 58, 0); q.move(0, 40, 58, 0); q.go(0.3); q.volts[0] = push; if (!push) q.volts[1] = -6; q.go(1.2); expect(q.of('SG13')).toHaveLength(n); }
});

test('GG17: holding an opponent against the wall: counts, then a warning, then a disqualification', () => {
  const q = scene([RED, BLUE]); q.go(0.3); q.move(1, 62, 38, 90); q.move(0, 47, 38, 0); q.volts[0] = 9; q.volts[1] = 4; const side = [q.s.robots[0].pos, q.s.robots[1].pos], still = () => { q.move(1, 62, 38, 90); q.move(0, 47, 38, 0); }; expect(side).toHaveLength(2); q.feign(['r0_base', 'r1_base']);
  q.go(2, still); expect(q.of('GG17')).toEqual([]); const w = q.m.warnings.find(v => v.rule === 'GG17')!; expect(w).toMatchObject({ robot: 0, of: 3 }); expect(Math.floor(w.count)).toBeGreaterThanOrEqual(1); q.go(2, still); expect(q.of('GG17')).toMatchObject([{ severity: 'minor', robot: 0 }]); q.go(6, still); expect(q.of('GG17')).toMatchObject([{ severity: 'major' }]);
});
test('GG17: no count while the robot does not try to leave, and backing off two feet for five seconds clears it', () => {
  const q = scene([RED, BLUE]); q.go(0.3); const still = () => { q.move(1, 62, 38, 90); q.move(0, 47, 38, 0); }; still(); let stop = q.feign(['r0_base', 'r1_base']); q.go(4, still); expect(q.of('GG17')).toEqual([]); expect(q.m.warnings).toEqual([]);
  q.volts[1] = 4; q.go(2.5, still); stop(); q.volts[1] = 0; q.move(0, 0, 40, 0); q.go(6.5); stop = q.feign(['r0_base', 'r1_base']); q.volts[1] = 4; q.go(2.5, still); expect(q.of('GG17')).toEqual([]);
  stop(); q.volts[1] = 0; q.move(0, 0, 40, 0); q.go(2); q.feign(['r0_base', 'r1_base']); q.volts[1] = 4; q.go(1.2, still); expect(q.of('GG17')).toHaveLength(1); // resumed too early
});
test('GG14: tipping an opponent by driving into it; falling over alone is no offence', () => {
  for (const hit of [true, false]) { const q = scene([RED, BLUE]); q.go(0.3); q.move(1, 20, 40, 90); q.move(0, 0, 40, 0); if (hit) { q.volts[0] = 12; q.go(0.5); q.move(1, q.s.robots[0].pos[0] / IN + 13.5, 40, 90); q.feign(['r0_base', 'r1_base']); q.go(0.12); } const r = q.s.robots[1]; q.s.data.qpos.set([r.pos[0], r.pos[1], 0.25, Math.SQRT1_2, Math.SQRT1_2, 0, 0], r.q); q.go(0.3); expect(q.of('GG14')).toHaveLength(hit ? 1 : 0); }
});
test('GG9 and GG14: holding on to the field or to a robot for more than a second', () => {
  for (const [what, rule] of [['goal4', 'GG9'], ['r1_base', 'GG14']]) { const q = scene([RED, BLUE]); q.go(0.3); const stop = q.feign(['r0_fingerL', what], ['r0_fingerR', what]); q.go(0.6); stop(); expect(q.of(rule)).toEqual([]); q.go(0.5); q.feign(['r0_fingerL', what], ['r0_fingerR', what]); q.go(2.5); expect(q.of(rule)).toMatchObject([{ robot: 0, severity: 'minor' }]); }
});
test('GG16: a robot pushed into a foul is not at fault', () => {
  for (const [own, n] of [[0, 0], [6, 1]]) { const q = scene([RED, BLUE]); q.go(0.3); const still = () => { q.move(0, 34, 40, 0); q.move(1, 20, 40, 0); }; q.volts[1] = 8; q.volts[0] = own; still(); q.feign(['r0_base', 'r1_base'], ['r0_base', 'goal5']); q.go(1.5, still); expect(q.of('SG9')).toHaveLength(n); }
});
test('SG4: pieces that leave the field come back; two by one robot are accidents, a third is a violation, one nobody touched is not', () => {
  for (const touch of [true, false]) { const q = scene([RED, BLUE]); q.go(0.3); for (let n = 1; n < 4; n++) { const i = q.free(), stop = touch ? q.feign(['r0_base', `pin${i}`]) : () => {}; q.go(0.3); stop(); q.s.place(q.s.pins[i], [2.1, 0.5, 0.1]); q.go(3); expect(q.of('SG4')).toHaveLength(touch && n > 2 ? 1 : 0); expect(q.s.outOfField(q.s.pins[i])).toBe(false); } }
});
test('S4: a robot that leaves the field is switched off', () => { const q = scene([RED, BLUE]); q.go(0.3); q.move(0, -95, 0, 0); q.go(0.5); expect(q.of('S4')).toHaveLength(1); expect(q.m.referee.disabled.has(0)).toBe(true); expect(q.m.referee.disabled.has(1)).toBe(false); });
test('SG2 and SG3: size', () => {
  const wide = scene([RED, BLUE], { change: c => { c.frame.widthIn = 25; } }); wide.go(3); expect(wide.of('SG2')).toHaveLength(2); expect(wide.of('SG2')[0].severity).toBe('minor');
  const tall = scene([RED, BLUE]); tall.go(0.3); tall.go(1, () => tall.move(0, -60, 0, 0, 1.1)); expect(tall.of('SG3')).toHaveLength(1);
  for (const stroke of [4, 12]) { const q = scene([RED, BLUE], { change: c => { c.frame.lengthIn = 14; c.mechs = [newMech('pusher', 1, { at: 'back', power: 'piston', adi: 'B', set: { stroke } })]; } }); q.go(0.5); expect(q.of('SG2')).toEqual([]); q.s.robots[0].adi.B = true; q.go(1.5); expect(q.of('SG2')).toHaveLength(stroke > 5 ? 1 : 0); }
});
test('2 against 2: only the robot at fault is disqualified; a win still goes to the other side; two sides out is a tie', () => {
  const four: Spot[] = [RED, BLUE, ['red', 0, -60, 90], ['blue', 0, 60, 270]], q = scene(four); q.go(0.3); knock(q, 5, 0); q.m.bonus = { red: 200, blue: 0 }; const f = q.end(); expect(f.dq.map(d => d.robot)).toEqual([0]); expect(f.red).toBeGreaterThanOrEqual(200); expect(f.winner).toBe('blue');
  const both = scene(four); both.go(0.3); knock(both, 5, 0); knock(both, 1, 1); expect(both.end()).toMatchObject({ winner: null }); expect(both.m.final!.dq.map(d => d.robot).sort()).toEqual([0, 1]);
});
test('SG6: rollers on both sides hold a piece on the floor, on one side they do not', () => {
  for (const [b, n] of [[1, 1], [2, 0]]) { const q = scene([RED, BLUE], { change: c => { c.claw.on = false; c.wrist.on = false; c.mechs = [newMech('conveyor', 1)]; } }); const roll = [0, 1, 2].map(k => 'r0_m0_r' + k); expect(roll.every(k => q.s.bodyKind.includes(k))).toBe(true); q.go(0.3); q.feign(...[q.free(0), q.free(1)].flatMap(i => [[roll[0], `pin${i}`], [roll[b], `pin${i}`]] as [string, string][])); q.go(2); expect(q.of('SG6')).toHaveLength(n); }
});

// ---------- failed tries, judged as in the official answers (Q&A numbers) ----------
const away: [number, number, number] = [0.3, -0.9, 0.09];
/** Robot 0 puts a pin on neutral goal 2, which starts empty here, and the pin falls to the floor after `stood` seconds. */
function attempt(q: ReturnType<typeof scene>, stood: number, off: string[] = ['r0_base'], goal = 2) {
  const G = GOALS[goal], old = q.pinOn(goal); q.s.place(q.s.pins[old], away); q.go(0.7); const i = q.free(3), pin = `pin${i}`; expect(i).not.toBe(old);
  let stop = q.feign(['r0_base', pin]); q.go(0.15); q.s.place(q.s.pins[i], [G.x, G.y, G.h + 0.01]); q.go(0.2); stop(); q.go(stood); expect(q.m.score().goals[goal].pins).toContain(i);
  stop = q.feign(...off.map(r => [r, pin] as [string, string])); q.go(0.1); stop(); q.s.place(q.s.pins[i], [G.x + 0.2, G.y - 0.1, 0.03], [0.9, 0.436, 0]); q.go(1.2); return i;
}
test('SG10: a pin that goes half onto a goal in autonomous and falls again is no offence (Q&A 3250)', () => {
  for (const stood of [0, 0.5]) { const q = scene([RED, BLUE], { auton: true }); q.go(0.5); attempt(q, stood); expect(q.m.violations).toEqual([]); expect(q.m.referee.clean('red')).toBe(true); }
});
test('SG10: once the pin was left standing it counts, and so does an opponent who knocks it off at once', () => {
  const mine = scene([RED, BLUE], { auton: true }); mine.go(0.5); attempt(mine, 1.8); expect(mine.of('SG10')).toMatchObject([{ robot: 0, severity: 'minor', phase: 'auton' }]); expect(mine.m.referee.clean('red')).toBe(false);
  const foe = scene([RED, BLUE]); foe.go(0.5); attempt(foe, 0.5, ['r1_base']); expect(foe.of('SG10')).toMatchObject([{ robot: 1 }]);
});
test('SG10: a pin that was already there still counts when a failed try takes it along', () => {
  const q = scene([RED, BLUE], { auton: true }); q.go(0.5); const old = q.pinOn(2), stop = q.feign(['r0_base', `pin${old}`]); q.go(0.2); stop(); q.s.place(q.s.pins[old], away); q.go(1); expect(q.of('SG10')).toHaveLength(1);
});
test('SG12: a late pin that does not stay on the Midfield Goal is no offence', () => { const q = scene([RED, BLUE]); q.go(0.3); q.m.clock = 9.5; attempt(q, 0.3, ['r0_base'], 0); expect(q.m.violations).toEqual([]); });
test('SG7: a dropped pin counts only when all of it lies on the other side', () => {
  for (const [at, n] of [[0.02, 0], [0.09, 0], [0.18, 1]] as const) { // metres past the middle of the line, lying across it
    const q = scene([RED, BLUE], { auton: true }); q.go(0.5); const i = q.s.pins.findIndex(p => { const [x, y, z] = q.s.state(p).p; return Math.abs(x + y) > 1 && Math.abs(x) < 1.7 && z < 0.2 && !q.s.robots.some(r => Math.hypot(r.pos[0] - x, r.pos[1] - y) < 0.5); }), d = at * Math.SQRT1_2; q.s.place(q.s.pins[i], [-0.75 + d, 0.75 + d, 0.021], [Math.SQRT1_2, Math.SQRT1_2, 0]); q.feign(['r0_base', `pin${i}`]); q.go(0.5); expect(q.of('SG7')).toHaveLength(n); if (n) expect(q.of('SG7')[0].text).toMatch(/pin lying on the opponent's side/);
  }
});
test('SG7: the tape around the Midfield belongs to neither side (Q&A 3332)', () => {
  for (const [reach, n] of [[0.605, 0], [0.66, 1]] as const) { // |x| + |y| where the two front wheels stand, the robot facing the far side of the Midfield
    const q = scene([RED, BLUE], { auton: true }); q.go(0.3); const front = Math.max(...q.s.robots[0].wheelDefs.map(w => w.x)), c = (reach * Math.SQRT1_2 - front) * Math.SQRT1_2 / IN; q.go(0.4, () => q.move(0, c, c, 45)); expect(q.of('SG7').filter(v => /Crossed/.test(v.text))).toHaveLength(n);
  }
});
test('SG6: a pin that is still on its goal is not held, even between the fingers', () => {
  for (const lifted of [false, true]) {
    const q = scene([RED, BLUE]); q.go(0.5); const on = q.pinOn(2), G = GOALS[2], f = (i: number) => [['r0_fingerL', `pin${i}`], ['r0_fingerR', `pin${i}`]] as [string, string][]; q.feign(...f(on)); // its preload is in the claw too
    q.go(2.5, () => { if (lifted) q.s.place(q.s.pins[on], [G.x, G.y, 0.4]); }); expect(q.of('SG6')).toHaveLength(lifted ? 1 : 0);
  }
});
test('SG10: what both sides knocked off is weighed at the same time (Q&A 3233)', () => {
  const knocked = (q: ReturnType<typeof scene>, robot: number, pins: number) => { const R = q.m.referee as unknown as { takes: { v: object; robot: number; goal: number; t: number; pins: number }[]; add: (rule: string, r: unknown, text: string) => object }; R.takes.push({ v: R.add('SG10', q.s.robots[robot], 'Knocked pins off a neutral goal'), robot, goal: 2, t: 0, pins }); };
  for (const [red, blue, r, b, out] of [[42, 50, 3, 1, []], [75, 90, 2, 4, [1]], [80, 60, 3, 1, [0, 1]]] as const) {
    const q = scene([RED, BLUE]); q.go(0.3); knocked(q, 0, r); knocked(q, 1, b); const s = q.m.score(); q.m.bonus = { red: red - s.red, blue: blue - s.blue }; const f = q.end(); expect(f.dq.map(d => d.robot).sort()).toEqual(out);
  }
});
test('SG9: shoving an opponent into its own goal is a disqualification for the one that shoves (Q&A 3219), emptying the own goal is not', () => {
  for (const shove of [true, false]) {
    const q = scene([RED, BLUE]); q.go(0.3); const i = q.free(3), G = GOALS[5]; q.s.place(q.s.pins[i], [G.x, G.y, G.h + 0.01]); q.go(2); const still = () => { q.move(1, 34, 24, 0); q.move(0, 20, 24, 0); }; q.volts[0] = shove ? 8 : 0; q.feign(['r0_base', 'r1_base'], ['r1_base', `pin${i}`]);
    q.go(0.3, still); q.go(0.8, () => { still(); q.s.place(q.s.pins[i], [0.3, 0.9, 0.09]); }); const major = q.m.violations.filter(v => v.severity === 'major'); expect(major).toHaveLength(shove ? 1 : 0); if (shove) expect(major[0]).toMatchObject({ rule: 'SG9', robot: 0 });
  }
});
test('GG14 and SG6: a shut claw that only pushes with both tips holds nothing', () => {
  const q = scene([RED, BLUE], { change: c => { c.claw.on = true; } }); q.go(0.3); const pre = q.s.pins.findIndex(p => Math.hypot(q.s.state(p).p[0] - q.s.robots[0].pos[0], q.s.state(p).p[1] - q.s.robots[0].pos[1]) < 0.3); expect(pre).toBeGreaterThanOrEqual(0);
  q.s.robots[0].setClaw(false); q.go(0.4); q.s.place(q.s.pins[pre], [-0.9, -0.3, 0.09]); q.s.robots[0].setClaw(true); q.go(0.6); let both = 0; q.move(0, -14, 36, 0); q.move(1, 6, 36, 90); q.volts[0] = 5;
  q.go(3, () => { q.move(1, 6, 36, 90); const k = q.s.bodyKind, c = q.s.contacts().map(([a, b]) => `${k[a]} ${k[b]}`); if (['L', 'R'].every(f => c.some(x => x.includes('r0_finger' + f) && x.includes('r1_')))) both++; }); expect(both).toBeGreaterThan(150); expect(q.of('GG14')).toEqual([]);
});
test('SG2: every ready-made robot stays within 24 inches with everything folded out', () => {
  for (const p of PRESETS) { const q = scene([RED], { kind: 'practice', change: c => { for (const k of Object.keys(c)) delete (c as unknown as Record<string, unknown>)[k]; Object.assign(c, p.make()); } }); q.go(0.5); for (const port of 'ABCDEFGH') q.s.robots[0].adi[port] = true; q.go(1.5); expect(q.of('SG2'), p.name).toEqual([]); }
});
test('GG14: two claws caught in each other are nobody\'s offence', () => { const q = scene([RED, BLUE]); q.go(0.3); q.feign(['r0_fingerL', 'r1_fingerL'], ['r0_fingerR', 'r1_fingerL'], ['r1_fingerL', 'r0_fingerL'], ['r1_fingerR', 'r0_fingerL']); q.go(3); expect(q.of('GG14')).toEqual([]); });
