// The referee of Push Back in the physics, case by case, and the computer player.
import load from '@mujoco/mujoco';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { HALF, IN, type Alliance, type MatchKind } from '../src/core/field.ts';
import type { Level } from '../src/core/ai.ts';
import { Session } from '../src/core/session.ts';
import { GOALS } from '../src/games/pushback/facts.ts';
import type { PushMatch } from '../src/games/pushback/match.ts';
import { C_ROBOT, S_ROBOT, THROUGH_ROBOT } from '../src/games/pushback/robots.ts';
import { STEPS_PB, offers, trueAt } from '../src/games/pushback/steps.ts';

let mj: Awaited<ReturnType<typeof load>>; beforeAll(async () => { mj = await load(); });
/** Freed after every test: the memory of the physics is limited. */ const open: Session[] = [], keep = (s: Session) => { open.push(s); return s; }; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
type At = [number, number, number, Alliance?, Level?]; // inches, compass degrees
function setup(kind: MatchKind, at: At[], o: { auton?: boolean; seed?: number } = {}) {
  const s = keep(new Session(mj, { game: 'pushback', kind, seed: o.seed, jitter: o.seed ? 0.002 : 0, skipAuton: !o.auton, entries: at.map(([x, y, heading, alliance = 'red', ai]) => ({ config: structuredClone(THROUGH_ROBOT), alliance, x: x * IN, y: y * IN, heading, driver: 'none' as const, ai })) })), m = s.match as unknown as PushMatch, r = s.sim.robots;
  const run = (sec: number, each?: () => void) => { for (let i = 0; i < Math.round(sec * 100); i++) { each?.(); s.tick(); } };
  /** Puts a robot somewhere else, standing still. */
  const move = (i: number, x: number, y: number, z = 0) => { const q = s.sim.model.jnt_qposadr[s.sim.model.body_jntadr[s.sim.id('body', `r${i}_base`)]], d = s.sim.data; d.qpos[q] += x * IN - r[i].pos[0]; d.qpos[q + 1] += y * IN - r[i].pos[1]; d.qpos[q + 2] += z; s.sim.refresh(); };
  return { s, m, r, run, move };
}
const away = (m: PushMatch, which: (p: number[]) => boolean) => { let n = 0; for (const b of m.w.pieces) if (!m.aside.has(b.body) && which(m.w.pos(b))) { m.w.put(b, [-1 + 0.15 * (n % 14), 3 + 0.15 * Math.floor(n / 14), 0.05]); n++; } m.sim.refresh(); };
/** To the end of autonomous, and on until everything lies still: at most five seconds, SC1 and SC5. */
const over = (s: Session) => { const m = s.match; let n = 0; while (m.phase === 'auton') s.tick(); while (m.phase === 'settling' && n++ < 501) s.tick(); expect(m.phase).toBe('pause'); };
const of = (m: PushMatch, rule: string) => m.violations.filter(v => v.rule === rule);

describe('S3 and GG17', () => {
  it('S3: a robot that is wholly outside is off for the rest of the match, one that hangs over is not', () => {
    const { m, run, move } = setup('h2h', [[-45.4, 12, 0], [45.4, -12, 180, 'blue']]); m.start(); run(0.2); move(1, 72, -45, 0.4); run(0.05); expect(of(m, 'S3')).toEqual([]); move(1, 90, -45); run(0.12); expect(of(m, 'S3').map(v => v.robot)).toEqual([1]); expect(m.referee.disabled.has(1)).toBe(true); expect(m.referee.disabled.has(0)).toBe(false); expect(of(m, 'S3')[0].severity).toBe('minor');
  });
  /** Red shoves blue against the side wall while blue tries to get away. */
  const pin = () => { const q = setup('h2h', [[43, 27, 90], [61, 27, 270, 'blue']]); away(q.m, p => p[0] > 0.5 && p[1] > 0.3 && p[2] < 0.1); q.m.start(); const a = trueAt(q.r[0]), b = trueAt(q.r[1]); return { ...q, a, hold: () => { a.drive(45, 0, 0); b.drive(35, 0, 0); } }; };
  it('GG17: holding is allowed for a count of three, longer is Minor, and very long is Major', () => { const { m, run, hold } = pin(); run(2.5, hold); expect(of(m, 'GG17')).toEqual([]); run(2.5, hold); expect(of(m, 'GG17').length).toBe(1); expect(of(m, 'GG17')[0].severity).toBe('minor'); run(7, hold); expect(of(m, 'GG17').length).toBe(1); expect(of(m, 'GG17')[0].severity).toBe('major'); });
  it('GG17: the count goes on when it lets go only for a moment, and starts again after five seconds', () => {
    for (const [pause, n] of [[2, 1], [6.5, 0]] as const) { const { m, r, run, hold, a, move } = pin(); run(2, hold); const x = r[0].pos[0] / IN; run(0.9, () => { a.drive(-45, 0, 0); trueAt(r[1]).drive(0, 0, 0); }); move(0, 30, 27); run(pause, () => a.drive(0, 0, 0)); move(0, x, 27); run(2.7, hold); expect([pause, of(m, 'GG17').length]).toEqual([pause, n]); }
  });
});
describe('SG10, goalkeeping', () => {
  /** One robot by the end of a goal. Where it reaches is given to the referee, because the ready-made robot never reaches into a goal. */
  const keeper = (o: { auton?: boolean } = {}) => { const q = setup('h2h', [[-34.1, -47, 90], [45.4, 12, 180, 'blue']], o), g = GOALS[1], real = q.m.w.spots.bind(q.m.w); let deep: number | null = null, body = q.s.sim.id('body', 'goal1'); q.m.w.spots = () => (deep === null ? real() : [...real(), { r: 0, body, p: [g.x - g.half + deep, g.y, g.z] } as ReturnType<typeof real>[number]]); away(q.m, p => p[1] < -0.6 && p[0] < -0.3 && Math.abs(p[0]) < 1.55 && p[2] < 0.1); q.m.start(); return { ...q, reach: (d: number | null, b = body) => { deep = d; body = b; } }; };
  it('is warned about after three seconds, a Violation when it stays, and Major when it stays for long', () => { const { m, run, reach } = keeper(); reach(0.06); run(2.8); expect(m.warnings.some(w => w.rule === 'SG10')).toBe(true); run(1.7); expect(of(m, 'SG10')).toEqual([]); run(1); expect(of(m, 'SG10').length).toBe(1); expect(of(m, 'SG10')[0].severity).toBe('minor'); run(5.5); expect(of(m, 'SG10')[0].severity).toBe('major'); });
  it('nothing happens to a robot that leaves in time, and it needs visible space before it may come back', () => { const { m, run, reach } = keeper(); reach(0.06); run(3.5); reach(null); run(0.5); reach(0.06); run(0.2); expect(of(m, 'SG10').length).toBe(1); const b = keeper(); b.reach(0.06); b.run(3.5); b.reach(null); b.move(0, -30, -20); b.run(0.5); b.reach(0.06); b.run(2.5); expect(of(b.m, 'SG10')).toEqual([]); });
  it('moving blocks after the warning is a Violation, three in a match are Major', () => { const { m, run, reach, move } = keeper(), g = GOALS[1], b = m.w.pieces.filter(q => q.from === null && !q.role); for (let k = 0; k < 3; k++) { reach(0.06); run(3.4); m.w.put(b[k], [g.x + 0.1 * (k - 1), g.y, g.z + 0.002]); m.sim.refresh(); run(0.3); expect(of(m, 'SG10').length).toBe(k + 1); reach(null); move(0, -30, -20); run(0.2); move(0, -34.1, -47); run(0.1); } expect(of(m, 'SG10').map(v => v.severity)).toEqual(['minor', 'minor', 'major']); });
  it('is allowed in autonomous, but the closed middle is not', () => { const { m, run, reach, s } = keeper({ auton: true }), g = GOALS[1]; reach(0.06); run(8); expect(of(m, 'SG10')).toEqual([]); const b = m.w.pieces.find(q => q.from === null && !q.role && q.color === 'R')!; m.w.put(b, [g.x, g.y, g.z + 0.002]); s.sim.refresh(); run(0.2); reach(g.half, b.body); run(0.2); expect(of(m, 'SG10').length).toBe(1); expect(of(m, 'SG10')[0].text).toMatch(/closed middle/); });
  it('one or two Violations are Major when that alliance wins by ten points or less', () => { const win = (n: number) => { const { m, run, reach } = keeper(); reach(0.06); run(5.6); reach(null); expect(of(m, 'SG10')[0].severity).toBe('minor'); m.referee.verdict({ red: 20 + n, blue: 20 }, { red: 0, blue: 0 }); return of(m, 'SG10')[0].severity; }; expect([win(10), win(11), win(-1)]).toEqual(['major', 'minor', 'minor']); });
});
describe('SG7 and SG11, through something else', () => {
  it('SG7c: touching the opponents\' blocks in autonomous also gives them the win point', () => { const { s, m, r, run } = setup('h2h', [[-20, 33, 90], [45.4, -12, 180, 'blue']], { auton: true }); m.start(); const b = m.w.pieces.find(q => q.color === 'B' && q.from === null && !q.role && !q.line)!; m.w.put(b, [8 * IN, 33 * IN, 0.045]); m.sim.refresh(); run(2, () => trueAt(r[0]).drive(25, 0, 0)); over(s); expect(m.bonus).toEqual({ red: 0, blue: 10 }); expect(m.awp).toEqual({ red: false, blue: true }); });
  it('SG7d: a block sent over the line that shifts an opponent\'s block costs the bonus, one that lies alone does not', () => {
    for (const hits of [false, true]) { const { m, run } = setup('h2h', [[-30, 33, 90], [45.4, -12, 180, 'blue']], { auton: true }), free = m.w.pieces.filter(q => q.from === null && !q.role && !q.line), mine = free.find(q => m.w.pos(q)[0] < 0)!, his = free.find(q => m.w.pos(q)[0] > 0)!; away(m, q => Math.hypot(q[0] - 0.8, q[1] - 0.1) < 0.2); m.w.put(his, [0.8, 0.1, 0.045]); m.sim.refresh(); m.start(); m.w.put(mine, [(-30 + 7.95 + 1.55) * IN, 33 * IN, 0.045]); m.sim.refresh(); run(0.3, () => trueAt(m.sim.robots[0]).drive(8, 0, 0)); const p = hits ? m.w.pos(his) : [0.55, 0.9, 0.045]; let shove = false; if (hits) { m.w.put(mine, [p[0] - 0.1, p[1], p[2]]); shove = true; } else { away(m, q => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.15); m.w.put(mine, p as [number, number, number]); } m.sim.refresh(); if (shove) { m.sim.rouse(mine.body); m.sim.data.qvel[mine.v] = 3; } run(0.5); expect([hits, of(m, 'SG7').length]).toEqual([hits, hits ? 1 : 0]); }
  });
  it('SG11: pushing a block into the other park zone counts in the last 20 seconds only', () => {
    const { m, r, run } = setup('h2h', [[36, 0, 90]]); m.start(); const b = m.w.pieces.find(q => q.from === null && !q.role && q.color === 'R')!, x = HALF - 0.4; m.w.put(b, [x - 0.12, 0, 0.045]); m.sim.refresh(); run(0.8, () => trueAt(r[0]).drive(12, 0, 0)); expect(of(m, 'SG11')).toEqual([]); m.clock = 19; run(1, () => trueAt(r[0]).drive(12, 0, 0)); expect(of(m, 'SG11').length).toBe(1);
  });
});
describe('when the score is taken', () => {
  it('SC5: a block that falls out of a goal just after autonomous does not count for the bonus', () => {
    const { s, m, run } = setup('h2h', [[-45.4, 12, 0], [45.4, -12, 180, 'blue']], { auton: true }), g = GOALS[0], b = m.w.pieces.find(q => q.color === 'R' && q.from === null && !q.role)!; m.start(); run(14.9); m.w.put(b, [g.x - g.half + 0.02, g.y, g.z + 0.002]); s.sim.refresh(); while (m.phase === 'auton') { s.sim.data.qvel[b.v] = -0.25; s.sim.rouse(b.body); s.tick(); }
    s.sim.data.qvel[b.v] = -0.25; s.sim.rouse(b.body); expect(m.phase).toBe('settling'); over(s); expect(m.w.pos(b)[2]).toBeLessThan(0.1); expect(m.bonus).toEqual({ red: 5, blue: 5 });
  });
  it('SC1: a match is over as soon as everything lies still, and after five seconds at the latest', () => {
    const { s, m, run } = setup('h2h', [[-45.4, 12, 0], [45.4, -12, 180, 'blue']]); m.start(); run(1); m.stop(); let n = 0; while (m.phase !== 'done' && n < 600) { s.tick(); n++; } expect(n).toBeLessThan(200);
    const q = setup('h2h', [[-45.4, 12, 0], [45.4, -12, 180, 'blue']]); q.m.start(); q.run(1); const b = q.m.w.pieces.find(k => k.from === null && !k.role)!; q.m.stop(); n = 0; while (q.m.phase !== 'done' && n < 600) { q.s.sim.data.qvel[b.v] = n % 40 < 20 ? 0.1 : -0.1; q.s.sim.rouse(b.body); q.s.tick(); n++; } expect(n).toBeGreaterThan(495); expect(n).toBeLessThan(503);
  });
  it('RSC4: ending a skills run by hand records the stop time and scores at once', () => { const { s, m, run } = setup('skills-driver', [[-45.4, 12, 0]]); m.start(); run(12); m.stop(); s.tick(); s.tick(); expect(m.phase).toBe('done'); expect(m.lines().find(l => l.label === 'Stop time')?.red).toBe('12.0 s'); });
  it('SG11: a touch of the other park zone is Major when the parking it cost decided the match', () => {
    const at = (lead: number) => { const { m, r, run } = setup('h2h', [[38, 0, 90], [45.4, -30, 180, 'blue']]); m.start(); m.clock = 19; for (let i = 0; i < 300 && !of(m, 'SG11').length; i++) { trueAt(r[0]).drive(20, 0, 0); run(0.01); } expect(of(m, 'SG11')[0].severity).toBe('minor'); m.referee.unparked.blue = 8; m.referee.verdict({ red: 20 + lead, blue: 20 }, { red: 0, blue: 0 }); return of(m, 'SG11')[0].severity; };
    expect([at(5), at(9), at(-3)]).toEqual(['major', 'minor', 'minor']);
  });
});
describe('computer player', () => {
  it('scores, parks and breaks no rule against a weaker level', () => { const { s, m, run } = setup('h2h', [[-45.4, -12, 180, 'red', 'extreme'], [45.4, 12, 0, 'blue', 'easy']], { seed: 1, auton: true }); m.start(); over(s); m.resume(); run(112); expect(m.phase).toBe('done'); expect(m.violations).toEqual([]); expect(m.final!.winner).toBe('red'); expect(m.final!.raw.red).toBeGreaterThan(30); }, 240000);
  it('gets out of a park zone it stands in sideways', () => { const { s, m, r, run, move } = setup('h2h', [[-45.4, 12, 0, 'red', 'hard'], [45.4, 12, 0, 'blue']]); away(m, p => p[0] < -1.2 && Math.abs(p[1]) < 0.5); move(0, -60, 0, 0.02); m.start(); run(7); expect(Math.abs(r[0].pos[1]) > 0.55 || r[0].pos[0] > -1.1).toBe(true); expect(s.brains[0]!.say).not.toMatch(/getting out/); }, 60000);
});
describe('routine editor', () => {
  it('offers the step that fits the place on the field', () => { const c = THROUGH_ROBOT, act = (x: number, y: number) => (offers(x, y, [], c)?.items ?? []).map(([, s]) => (s.t === 'game' ? s.act : s.t)); expect(act(-67, -47)).toEqual(['pushback:load']); expect(act(-23, -47)).toEqual(['pushback:score']); expect(act(-60, 0)).toEqual(['pushback:park', 'pushback:take', 'pushback:clear']); expect(offers(0, 30, [], c)).toBeNull(); expect((offers(-23, -47, [], S_ROBOT)?.items ?? []).map(([, q]) => (q.t === 'game' ? q.act : q.t))).toEqual(['pushback:score', 'pushback:descore']); /* no way into the upper goal */ expect(offers(-8, 8, [], C_ROBOT)?.items ?? []).toEqual([]); for (const [x, y] of [[-67, -47], [-23, -47], [-60, 0]]) for (const [, s] of offers(x, y, [], c)!.items) if (s.t === 'game') { expect(STEPS_PB[s.act].problem?.(s, c) ?? null).toBeNull(); expect(STEPS_PB[s.act].say(s, c)).toMatch(/red|Red/); } });
});
