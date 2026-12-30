// High Stakes: points against the examples of the manual (version 4.0), then the field, the robots and the referee on the real physics.
import loadMujoco, { type MainModule } from '@mujoco/mujoco';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { IN, type Alliance, type MatchKind } from '../src/core/field.ts';
import { BTN, Session, type Entry } from '../src/core/session.ts';
import { problems } from '../src/core/robot.ts';
import { blocked, cannotStart } from '../src/core/start.ts';
import { HIGH_STAKES } from '../src/games/highstakes/index.ts';
import { CORNERS, FIXED, FOOT, POST, POSTS, RUNG_T, layout, type Ring } from '../src/games/highstakes/field.ts';
import { ARM_GAP, BACK_GAP, partsOf } from '../src/games/highstakes/mechs.ts';
import type { HighBoard, HighMatch } from '../src/games/highstakes/match.ts';
import { ALL_ROUND, HOOKS_ONLY, LADY_BROWN } from '../src/games/highstakes/robots.ts';
import { AUTO_CLIMB, GOAL_RUSH, SKILLS, SKILLS_STAKES, WIN_POINT } from '../src/games/highstakes/routines.ts';
import { autonBonus, score, skillsScore, winPoint, type ScoreIn, type StakeIn } from '../src/games/highstakes/scoring.ts';
import { mechKeys, mechsOf } from '../src/core/mechs.ts';
import { duties } from '../src/ui/controls.ts';
import { checkRoutine, forAlliance, type Routine } from '../src/core/routine.ts';
import type { HighStakes } from '../src/games/highstakes/world.ts';

const rings = (s: string) => [...s].map(c => ({ c: c as Ring })), goal = (s: string, corner: StakeIn['corner'] = null, more: Partial<StakeIn> = {}): StakeIn => ({ kind: 'goal', rings: rings(s), corner, ...more }), field = (stakes: StakeIn[], red: number[] = [], blue: number[] = []): ScoreIn => ({ stakes, climbs: { red, blue } });
describe('points of a match', () => {
  it('counts a ring as 1 and the Top Ring as 3, not 3 + 1 (SC4)', () => { expect(score(field([goal('RRB')]))).toMatchObject({ red: 2, blue: 3 }); expect(score(field([goal('B')]))).toMatchObject({ red: 0, blue: 3 }); });
  it('counts at most six rings on a goal, two on an Alliance Wall Stake, one on the High Stake (SC3b)', () => {
    expect(score(field([goal('RRRRRRBBB')])).red).toBe(8); expect(score(field([goal('RRRRRRBBB')])).blue).toBe(0); expect(score(field([{ kind: 'alliance', own: 'red', rings: rings('RRR') }])).red).toBe(4); expect(score(field([{ kind: 'high', rings: rings('RR') }])).red).toBe(6);
  });
  it('gives nothing for the other colour on an Alliance Wall Stake (Q&A 2060)', () => { expect(score(field([{ kind: 'alliance', own: 'red', rings: rings('RB') }]))).toMatchObject({ red: 3, blue: 0 }); });
  it('counts a ring on two stakes once, without Top Rings, and not by the corner (SC3a)', () => {
    const both = { c: 'R' as Ring, id: 7 }; expect(score(field([{ kind: 'goal', rings: [...rings('R'), both] }, { kind: 'goal', rings: [both], corner: 'positive' }])).red).toBe(2);
  });
  it('doubles a Positive Corner (SC6a)', () => { expect(score(field([goal('RRB', 'positive')]))).toMatchObject({ red: 4, blue: 6 }); });
  it.each([['1', 'BBBB', 'BBB', 1], ['2', 'BB', 'BBB', 0]])('SC6 example %s: a Negative Corner takes the points away, never below zero', (_n, keep, corner, left) => { expect(score(field([goal(keep), goal(corner, 'negative')])).blue).toBe(left); });
  it('SC6 example 3: an alliance without rings in the Negative Corner loses nothing', () => { expect(score(field([goal('BBBBR'), goal('BB', 'negative')]))).toMatchObject({ red: 3, blue: 0 }); });
  it('SC6 example 4: climbs are out of reach of a Negative Corner', () => { expect(score(field([goal('B'), goal('BBB', 'negative')], [], [1])).blue).toBe(3); });
  it('pays 3, 6 and 12 for the levels, and 2 more each with a ring on the High Stake (SC7, SC9)', () => {
    expect(score(field([], [1, 2], [3]))).toMatchObject({ red: 9, blue: 12 }); expect(score(field([{ kind: 'high', rings: rings('B') }], [1], [3, 0]))).toMatchObject({ red: 3, blue: 6 + 12 + 2 });
  });
  it('leaves climbs and corners out of the Autonomous Bonus, 6 points or 3 each (SC2)', () => {
    expect(score(field([goal('RRR', 'positive')], [1]), true).red).toBe(5); expect(autonBonus(5, 4, { red: false, blue: false })).toEqual({ red: 6, blue: 0 }); expect(autonBonus(0, 0, { red: false, blue: false })).toEqual({ red: 3, blue: 3 });
    expect(autonBonus(9, 0, { red: true, blue: false })).toEqual({ red: 0, blue: 6 }); expect(autonBonus(9, 0, { red: true, blue: true })).toEqual({ red: 0, blue: 0 });
  });
  it('gives the win point for 3 rings, 2 stakes on the own side, off the line and at the ladder (SC8)', () => {
    const fine = { onLine: false, touchesLadder: true, clean: true }, q = field([goal('RR', null, { side: 'red' }), goal('R', null, { side: 'red' })]); expect(winPoint(q, 'red', fine)).toMatchObject({ ok: true, worlds: false, rings: 3, stakes: 2 }); expect(winPoint(q, 'blue', fine).ok).toBe(false);
    for (const bad of [{ onLine: true }, { touchesLadder: false }, { clean: false }]) expect(winPoint(q, 'red', { ...fine, ...bad }).ok).toBe(false);
    expect(winPoint(field([goal('RR', null, { side: 'red' }), goal('R')]), 'red', fine).ok).toBe(false); // over the line: on nobody's side (Q&A 2327)
    expect(winPoint(field([goal('RR', null, { side: 'red' }), goal('R', null, { side: 'red' }), { kind: 'alliance', own: 'red', side: 'red', rings: rings('R') }]), 'red', fine).worlds).toBe(true);
  });
});
describe('points of a skills run', () => {
  it('has no corner modifiers but 5 points for each goal in a corner (RSC7)', () => { expect(skillsScore(field([goal('RRR', 'negative')])).red).toBe(5 + 5); });
  it('has no bonus for the High Stake: 3 points for the ring and nothing for the climb (Q&A 2282, 2590)', () => { expect(skillsScore(field([{ kind: 'high', rings: rings('R') }], [3]))).toMatchObject({ red: 3 + 12, high: { red: 0 } }); });
  it('gives nothing for red above blue, and then no Top Ring on that stake (RSC5, RSC6)', () => { expect(skillsScore(field([goal('RRBR')])).red).toBe(2); expect(skillsScore(field([goal('BR')])).red).toBe(0); });
  it('lets one blue ring be the Top Ring once every red ring counts (RSC4)', () => { const all = [goal('RRRRRB'), goal('RRRRRR'), goal('RRRRRR'), goal('RRRRRR'), goal('R')]; expect(skillsScore(field(all)).red).toBe(8 + 8 * 3 + 3); expect(skillsScore(field([goal('RRRRRB')])).red).toBe(5); expect(skillsScore(field([...all.slice(0, 4), goal('RBB')])).red).toBe(8 + 24 + 1); });
});
describe('the field', () => {
  it('does not let a robot start in the foot of the ladder', () => { const [x] = POSTS[0]; expect(blocked({ x: x / IN - FOOT.r / IN - 7, y: 0, heading: 90 }, ALL_ROUND, 'practice', true, 0, 'highstakes')).toBe('the ladder'); });
  it.each<[MatchKind, number, number]>([['h2h', 24, 24], ['skills-driver', 24, 10]])('has the rings of the manual in %s', (kind, red, blue) => { const l = layout(kind), n = (c: Ring) => l.rings.filter(r => r.color === c).length + l.preloads.filter(c2 => c2 === c).length; expect(l.goals).toHaveLength(5); expect(n('R')).toBe(red); expect(n('B')).toBe(blue); });
  it('takes the ready-made robots at every usual start', () => { for (const r of HIGH_STAKES.robots) { expect(problems(r)).toEqual([]); for (const p of HIGH_STAKES.starts) expect(cannotStart({ start: p, config: r, alliance: 'red' }, 'highstakes')).toBe(null); } expect(blocked({ x: -23.6, y: 23.6, heading: 0 }, ALL_ROUND, 'h2h', false, 0, 'highstakes')).toBe('a mobile goal'); });
});

let mj: MainModule, s: Session | null = null; beforeAll(async () => { mj = await loadMujoco(); }); afterEach(() => { s?.dispose(); s = null; });
type Spot = [number, number, number]; const S = FIXED[2].y / IN * -1; // inches from the middle to the wall stakes
const open = (kind: MatchKind, at: [Alliance, Spot][], skipAuton = true) => { s = new Session(mj, { game: 'highstakes', kind, skipAuton, entries: at.map(([alliance, [x, y, heading]]): Entry => ({ config: ALL_ROUND, alliance, x: x * IN, y: y * IN, heading, driver: 'human' })) }); s.play.start(); return { m: s.play as unknown as HighMatch, w: s.sim.world as HighStakes }; };
/** An empty floor. `keep`: the robot has its preload. */
const MIXED = structuredClone(ALL_ROUND); MIXED.mechs![0].set.sort = 0; const clear = (at: [Alliance, Spot][], keep = false, config = ALL_ROUND) => { s = new Session(mj, { game: 'highstakes', kind: 'practice', bare: true, entries: at.map(([alliance, [x, y, heading]]): Entry => ({ config, alliance, x: x * IN, y: y * IN, heading, driver: 'human' })) }); s.play.start(); const w = s.sim.world as HighStakes; if (keep) partsOf(s.sim.robots[0]).hooks!.preload(w.rings.find(r => r.color === 'R')!); return { m: s.play as unknown as HighMatch, w }; };
const run = (sec: number, fwd = 0, buttons = 0, who = 0, stop?: () => boolean) => { for (let i = 0; i < sec * 100; i++) { if (stop?.()) return true; s!.pads[who] = { axes: [0, fwd, 0, 0], buttons, face: 'robot' }; s!.tick(); } return !!stop?.(); };
const press = (b: number, who = 0) => { run(0.03, 0, b, who); run(0.02, 0, 0, who); }, rules = (m: HighMatch) => m.violations.map(v => v.rule), X = () => s!.sim.robots[0].pos.map(v => v / IN);
/** A ring of a colour, away from everything else, put somewhere: inches. */
const used = new WeakSet<object>(), ringAt = (w: HighStakes, c: Ring, x: number, y: number) => { const r = w.rings.find(q => q.color === c && !q.on && !used.has(q))!; used.add(r); w.drop(r, 0); s!.sim.place(r, [x * IN, y * IN, 0.0256]); s!.sim.refresh(); return r; };
const goalAt = (w: HighStakes, i: number, x: number, y: number) => { s!.sim.place(w.goals[i], [x * IN, y * IN, 0.001]); s!.sim.refresh(); };

describe('a robot on the field', () => {
  it('stands still with everything around it', () => { const { m, w } = open('h2h', [['red', [-61, 24, 270]]]), was = w.pieces.map(p => [...s!.sim.state(p).p]); run(3); w.pieces.forEach((p, i) => { if (!('on' in p) || !p.on) expect(Math.hypot(...s!.sim.state(p).p.map((v, k) => v - was[i][k])), `${p.kind} ${i}`).toBeLessThan(0.02); }); expect(m.totals(false)).toEqual({ red: 0, blue: 0 }); expect(rules(m)).toEqual([]); });
  it('clamps a goal and puts its preload on it: 3 points', () => { const { m, w } = open('h2h', [['red', [-61, 24, 270]]]); run(2, -60, 0, 0, () => X()[0] > -31.2); run(0.2); press(BTN.L1); expect(w.goalOf(0)).not.toBe(null); run(1.6, 0, BTN.R1); expect(m.totals(false)).toEqual({ red: 3, blue: 0 }); const at = s!.sim.state(w.goals[1]).p[0]; run(1, 60); expect(Math.abs(s!.sim.state(w.goals[1]).p[0] - at)).toBeGreaterThan(0.3); /* it is towed */ expect(rules(m)).toEqual([]); });
  it('picks rings off the floor and stops at two', () => {
    const { m, w } = clear([['red', [-40, 40, 90]]]); for (const x of [-24, -14, -4]) ringAt(w, 'R', x, 40); run(2.2, 45, BTN.R1); run(0.5, 0, BTN.R1); expect(m.referee.rings(0)).toBe(2); expect(rules(m)).toEqual([]);
  });
  it('throws a held ring out again', () => { const { m, w } = clear([['red', [-40, 40, 90]]], false, MIXED); ringAt(w, 'B', -24, 40); run(1.2, 45, BTN.R1); expect(m.referee.rings(0)).toBe(1); run(1.5, 0, BTN.R2); expect(m.referee.rings(0)).toBe(0); });
  it('fills a goal with six rings and no more', () => {
    const { m, w } = clear([['red', [-50, 40, 90]]], false, MIXED); goalAt(w, 0, -50 - 7.25 - 5.2, 40); run(0.1); press(BTN.L1); expect(w.goalOf(0)).not.toBe(null);
    for (let i = 0; i < 7; i++) { const [x, y] = X(), a = s!.sim.robots[0].yaw; ringAt(w, i % 2 ? 'R' : 'B', x + 12 * Math.cos(a), y + 12 * Math.sin(a)); run(0.7, 12, BTN.R1); run(1.6, 0, BTN.R1); } expect(w.stakes[0].rings).toHaveLength(6); expect(m.totals(false)).toEqual({ red: 5, blue: 3 }); expect(m.referee.rings(0)).toBe(1); expect(rules(m)).toEqual([]);
  });
  it('puts a ring on a neutral wall stake with the arm', () => { const { m, w } = clear([['red', [0, -S + 7.25 + ARM_GAP.high, 180]]], true); press(BTN.L2); run(0.8); run(1.5, 0, BTN.R1); expect(partsOf(s!.sim.robots[0]).arm!.ring).not.toBe(null); press(BTN.L2); run(1.5); expect(w.stakes.find(k => k.name === 'Near Wall Stake')!.rings).toHaveLength(1); expect(m.totals(false).red).toBe(3); });
  it('puts a ring on its Alliance Wall Stake over the back, and with the arm low', () => {
    const own = (w: HighStakes) => w.stakes.find(k => k.own === 'red')!; let q = clear([['red', [-S + 7.25 + BACK_GAP, 0, 90]]], true); run(2, 0, BTN.R1); expect(own(q.w).rings).toHaveLength(1); expect(q.m.totals(false).red).toBe(3); s!.dispose();
    q = clear([['red', [-S + 7.25 + ARM_GAP.low, 0, 270]]], true); press(BTN.L2); run(0.8); run(1.5, 0, BTN.R1); press(BTN.Y); run(1.8); expect(own(q.w).rings).toHaveLength(1);
  });
  it('climbs the ladder level by level: 3, 6, 12 points', () => {
    const d = (POST * Math.SQRT1_2) / IN + RUNG_T / IN + 7.25 + 1, { m } = clear([['red', [-d * Math.SQRT1_2, -d * Math.SQRT1_2, 45]]]); for (const [n, p] of [[1, 3], [2, 6], [3, 12]]) { press(BTN.UP); run(9, 0, 0, 0, () => m.level(s!.sim.robots[0]) >= n); run(1.2); expect(m.totals(false).red, `level ${n}`).toBe(p); }
    press(BTN.DOWN); run(6); expect(m.totals(false).red).toBe(0); expect(rules(m)).toEqual([]);
  });
});
describe('the buttons of a V5 controller', () => {
  it('has one button for every action of every ready-made robot, all listed under Controls', () => {
    for (const c of HIGH_STAKES.robots) { const all = mechsOf(c).flatMap(m => mechKeys(m).map(([k, what]) => ({ m: m.name, what, b: m.keys[k] }))); for (const q of all) expect(Object.keys(BTN), `${c.name}: ${q.m}, ${q.what}`).toContain(q.b); expect(new Set(all.map(q => q.b)).size, c.name).toBe(all.length); const l = duties(c); for (const q of all) expect(l[q.b as keyof typeof l]?.length, `${q.m}: ${q.what}`).toBe(1); }
  });
  it('hangs on the lowest rung with UP and comes down with DOWN', () => {
    const d = (POST * Math.SQRT1_2) / IN + RUNG_T / IN + 7.25 + 0.5, { m } = clear([['red', [-d * Math.SQRT1_2, -d * Math.SQRT1_2, 45]]], false, LADY_BROWN); press(BTN.UP); run(1.5); expect(m.totals(false).red).toBe(3); press(BTN.UP); run(1); expect(m.level(s!.sim.robots[0])).toBe(1); press(BTN.DOWN); run(1); expect(m.totals(false).red).toBe(0); expect(rules(m)).toEqual([]);
  });
  it('holds UP to climb to the top, and holds its height when UP is let go', () => {
    const d = (POST * Math.SQRT1_2) / IN + RUNG_T / IN + 7.25 + 1, { m } = clear([['red', [-d * Math.SQRT1_2, -d * Math.SQRT1_2, 45]]]); const r = s!.sim.robots[0], h = partsOf(r).climb!;
    expect(run(12, 0, BTN.UP, 0, () => h.level >= 3)).toBe(true); run(0.05); expect(h.word).toBe('hanging at level 3'); expect(m.level(r)).toBe(3); expect(m.totals(false).red).toBe(12);
    press(BTN.UP); run(1); expect(m.level(r)).toBe(3); press(BTN.DOWN); expect(run(6, 0, 0, 0, () => m.level(r) === 0)).toBe(true); expect(m.totals(false).red).toBe(0); expect(rules(m)).toEqual([]);
  });
  it('stops climbing when UP is let go, and carries on when it is tapped again', () => {
    const d = (POST * Math.SQRT1_2) / IN + RUNG_T / IN + 7.25 + 1, { m } = clear([['red', [-d * Math.SQRT1_2, -d * Math.SQRT1_2, 45]]]); const r = s!.sim.robots[0], h = partsOf(r).climb!;
    expect(run(5, 0, BTN.UP, 0, () => h.level >= 1)).toBe(true); run(0.05); expect(h.word).toBe('holding at level 1'); run(4); expect(h.level).toBe(1); expect(h.word).toBe('holding at level 1');
    press(BTN.UP); expect(run(8, 0, 0, 0, () => h.level >= 2)).toBe(true); run(0.05); expect(h.level).toBe(2); expect(rules(m)).toEqual([]);
  });
  it('catches the ladder a little off square and pulls itself in', () => {
    const d = (POST * Math.SQRT1_2) / IN + RUNG_T / IN + 7.25 + 4, off = 0.28, { m } = clear([['red', [-d * Math.SQRT1_2 + off * Math.SQRT1_2, -d * Math.SQRT1_2 - off * Math.SQRT1_2, 70]]]); const r = s!.sim.robots[0], h = partsOf(r).climb!;
    expect(h.near()).toBe(null); expect(h.near(true)).not.toBe(null); press(BTN.UP); expect(run(4, 0, 0, 0, () => h.level >= 1)).toBe(true); expect(h.word).toBe('hanging at level 1'); expect(m.totals(false).red).toBe(3); expect(rules(m)).toEqual([]);
  });
  it('catches the ladder for a driver who is already holding UP', () => {
    const d = (POST * Math.SQRT1_2) / IN + RUNG_T / IN + 7.25 + 10, { m } = clear([['red', [-d * Math.SQRT1_2, -d * Math.SQRT1_2, 45]]]); const r = s!.sim.robots[0], h = partsOf(r).climb!;
    expect(h.near(true)).toBe(null); expect(run(14, 80, BTN.UP, 0, () => h.level >= 3)).toBe(true); run(0.05); expect(h.word).toBe('hanging at level 3'); expect(m.level(r)).toBe(3); expect(rules(m)).toEqual([]);
  });
  it('hooks a goal with the doinker, pulls it along and lets go, all with B', () => {
    const { m, w } = clear([['red', [-20, 40, 90]]], false, LADY_BROWN), D = partsOf(s!.sim.robots[0]).doinker!, gx = () => s!.sim.state(w.goals[0]).p[0] / IN; goalAt(w, 0, -20 + 7.25 + 7, 45.4); run(0.1); press(BTN.B); run(0.5); expect(D.goal).toBe(w.goals[0]); const was = gx(); run(0.8, -60); run(0.4); expect(was - gx()).toBeGreaterThan(8);
    press(BTN.B); run(0.4); expect(D.goal).toBe(null); const now = gx(); run(0.6, -60); expect(Math.abs(gx() - now)).toBeLessThan(2); expect(rules(m)).toEqual([]);
  });
});
describe('corners', () => {
  it('counts a goal over the tape as Placed, and only the one farthest in (SC5)', () => {
    const { w } = clear([['red', [0, 40, 90]]]); goalAt(w, 0, -62, -62); run(0.2); expect(w.placed()).toEqual([0, null, null, null]); goalAt(w, 1, -61, -61); expect(w.placed()[0]).toBe(0); goalAt(w, 0, -45, -45); expect(w.placed()[0]).toBe(1); goalAt(w, 1, -52, -64.6); expect(w.placed()[0]).toBe(null); goalAt(w, 2, 63, 63); run(0.2); expect(w.placed()[3]).toBe(2); expect(CORNERS[3].positive).toBe(false);
  });
});
describe('the referee', () => {
  it('SG6: more than two rings, after a moment', () => { const { m, w } = clear([['red', [-40, 0, 90]]], true); const l = w.rings.filter(r => !r.on); w.take(l[0], 0); w.take(l[1], 0); run(0.3); expect(rules(m)).toEqual([]); expect(m.warnings.map(v => v.rule)).toContain('SG6'); run(1.5); expect(rules(m)).toEqual(['SG6']); });
  it('SG6: a robot over the limit gets no climb points, and rings it scored on any stake then may decide the match', () => {
    const { m, w } = clear([['red', [-40, 0, 90]]], true), l = w.rings.filter(r => !r.on && r.color === 'R'); w.take(l[0], 0); w.take(l[1], 0); run(1.6); expect(rules(m)).toEqual(['SG6']); { const k = w.stakes.find(k => k.name === 'Near Wall Stake')!; s!.sim.place(l[0], [k.x, k.y, w.slot(k, 0)]); s!.sim.refresh(); w.put(l[0], k); } run(0.2); expect((m.referee as unknown as { worth: Map<number, { n: number }> }).worth.get(0)?.n).toBe(1);
    const [x, y] = s!.sim.robots[0].pos; w.hang(0, { x, y, z: 0.06, q: [1, 0, 0, 0] }); run(0.5); expect(m.level(s!.sim.robots[0])).toBe(1); w.take(l[2], 0); run(1.5); expect(m.level(s!.sim.robots[0])).toBe(0);
  });
  it('SG7b: taking a goal from the other side in autonomous gives the opponent the bonus and the win point', () => {
    const { m, w } = open('h2h', [['red', [-40, 40, 90]], ['blue', [61, 24, 90]]], false); run(0.2); w.clamp(w.goals[3], 0, [-0.27, 0, 0.008]); run(0.3); w.unclamp(w.goals[3]); expect(rules(m)).toContain('SG7'); while (m.phase !== 'pause') s!.tick(); expect(m.bonus).toEqual({ red: 0, blue: 6 }); expect(m.awp).toEqual({ red: false, blue: true });
  });
  it('SG7: driving across the Autonomous Line', () => {
    const rt: Routine = { name: 'over', game: 'highstakes', start: { x: -14, y: 40, heading: 90 }, steps: [{ t: 'move', x: 16, y: 40 }] }; s = new Session(mj, { game: 'highstakes', kind: 'h2h', entries: [{ config: ALL_ROUND, alliance: 'red', x: rt.start.x * IN, y: rt.start.y * IN, heading: 90, routine: rt, driver: 'human' }] }); s.play.start(); const m = s.play as unknown as HighMatch;
    run(0.2); expect(rules(m)).toEqual([]); run(3); expect(rules(m)).toContain('SG7'); while (m.phase !== 'pause') s.tick(); expect(m.bonus).toEqual({ red: 0, blue: 6 });
  });
  it('SG10: touching the opponent’s Alliance Wall Stake', () => { const { m } = clear([['blue', [-52, 0, 270]]]); run(1.5, 60); expect(rules(m)).toContain('SG10'); });
  it('SG11: a goal brought into a Positive Corner in the last 30 seconds is Major', () => {
    const { m, w } = open('h2h', [['red', [-40, 40, 0]]]); m.clock = 29; w.rings.filter(q => !q.on && Math.hypot(s!.sim.state(q).p[0] + 1.69, s!.sim.state(q).p[1] + 1.69) < 0.3).forEach((q, i) => s!.sim.place(q, [-0.9 + 0.2 * i, 1.6, 0.0256])); s!.sim.refresh(); run(0.1); const r = s!.sim.robots[0]; w.clamp(w.goals[4], 0, [-0.27, 0, 0.008]); run(0.2); w.unclamp(w.goals[4]); goalAt(w, 4, -62, -62); run(0.1); expect(m.violations.map(v => [v.rule, v.severity])).toEqual([['SG11', 'major']]); expect(r.tipped).toBe(false); });
  /** Red comes from the east, blue stands before it. */ const both = (red: Spot, blue: Spot, fr: number, fb: number) => { const q = clear([['red', red], ['blue', blue]]), pad = (v: number) => ({ axes: [0, v, 0, 0] as [number, number, number, number], buttons: 0, face: 'robot' as const }); return { ...q, go: (sec: number, until?: () => boolean) => { for (let i = 0; i < sec * 100 && !until?.(); i++) { s!.pads[0] = pad(fr); s!.pads[1] = pad(fb); s!.tick(); } } }; };
  it('G16: pinning an opponent against the wall, with the 5-count', () => {
    const { m, go } = both([-46, 40, 270], [-61, 40, 90], 80, 60); go(3.5); expect(rules(m)).toEqual([]); expect(m.warnings.map(v => v.rule)).toContain('G16'); go(3.5); expect(m.violations).toMatchObject([{ rule: 'G16', robot: 0, severity: 'minor' }]); go(5); expect(m.violations).toMatchObject([{ rule: 'G16', severity: 'major' }]);
  });
  it('G13: an opponent that falls over from a hit', () => {
    const { m, go } = both([0, 40, 270], [-40, 40, 0], 127, 0), r = s!.sim.robots[1]; go(3, () => (m.referee as unknown as { touch(): { robots: Map<number, Set<number>> } }).touch().robots.has(1)); go(0.2); s!.sim.place(r, [r.pos[0], r.pos[1], 0.22], [0, 1, 0]); s!.sim.refresh(); go(0.4); expect(r.tipped).toBe(true); expect(m.violations).toMatchObject([{ rule: 'G13', robot: 0, severity: 'minor' }]);
  });
  it('SG9: driving into an opponent on the ladder, Major when it comes down', () => {
    const { m, w, go } = both([-55, -55, 45], [-20, -20, 45], 60, 0); const [x, y] = s!.sim.robots[1].pos; w.hang(1, { x, y, z: 0.06, q: [Math.cos(Math.PI / 8), 0, 0, Math.sin(Math.PI / 8)] });  go(3, () => m.violations.length > 0); expect(m.violations).toMatchObject([{ rule: 'SG9', robot: 0, severity: 'minor' }]); w.hang(1, null); go(0.3); expect(m.violations[0]).toMatchObject({ rule: 'SG9', severity: 'major' });
  });
  it('SG2 and SG3: a robot that reaches too far', () => {
    const { m } = clear([['red', [-40, 40, 0]]]), f = m.referee as unknown as { size(i: number): { long: number; wide: number; low: number; top: number } }, as = (long: number, wide: number, top: number) => { f.size = () => ({ long: long * IN, wide: wide * IN, low: 0, top: top * IN }); run(0.3); return rules(m); };
    expect(as(24, 18, 32)).toEqual([]); expect(as(18, 24, 18)).toEqual([]); expect(as(24, 20, 18)).toEqual(['SG2']); expect(as(18, 18, 33)).toEqual(['SG2', 'SG3']);
  });
  it('SG2b: a robot may grow longer or wider, not both', () => {
    const { m } = clear([['red', [-40, 40, 0]]]), f = m.referee as unknown as { size(i: number): { long: number; wide: number; low: number; top: number } }, as = (long: number, wide: number) => { f.size = () => ({ long: long * IN, wide: wide * IN, low: 0, top: 18 * IN }); run(0.3); return rules(m); };
    expect(as(15, 15)).toEqual([]); expect(as(24, 15)).toEqual([]); expect(as(15, 20)).toEqual([]); expect(as(20, 17)).toEqual(['SG2']);
  });
  it('SG11: knocking a ring off a protected goal is Major', () => {
    const { m, w } = open('h2h', [['red', [-40, 40, 0]]]); w.rings.filter(q => !q.on && Math.hypot(s!.sim.state(q).p[0] + 1.69, s!.sim.state(q).p[1] + 1.69) < 0.3).forEach((q, i) => s!.sim.place(q, [-0.9 + 0.2 * i, 1.6, 0.0256])); s!.sim.refresh(); const l = w.rings.filter(q => q.color === 'B' && !q.on); w.put(l[0], w.stakes[4], true); goalAt(w, 4, -62, -62); s!.sim.place(l[0], [-62 * IN, -62 * IN, 0.06]); s!.sim.refresh(); run(0.4); expect(w.placed()[0]).toBe(4); m.clock = 29; run(0.3); expect(rules(m)).toEqual([]);
    (m.referee as unknown as { last: Map<number, { r: number; t: number }> }).last.set(w.goals[4].body, { r: 0, t: m.elapsed }); w.drop(l[0]); run(0.2); expect(m.violations.map(v => [v.rule, v.severity])).toEqual([['SG11', 'major']]);
  });
  it('SG4: an opponent ring that goes over the wall comes back', () => { const { m, w } = open('h2h', [['red', [-40, 40, 0]]]); const r = w.rings.find(q => q.color === 'B' && !q.on)!; s!.sim.place(r, [2.1, 0, 0.0256]); s!.sim.refresh(); run(0.1); expect(rules(m)).toEqual(['SG4']); run(3); expect(Math.abs(s!.sim.state(r).p[0])).toBeLessThan(1.79); });
});
describe('driving it', () => {
  it('waits for the goal when the clamp key came too early, and does not jump when it lets go', () => {
    const { w } = clear([['red', [-40, 40, 90]]]); goalAt(w, 0, -60, 40); press(BTN.L1); expect(w.goalOf(0)).toBe(null); run(2, -50, 0, 0, () => !!w.goalOf(0)); expect(w.goalOf(0)).toBe(w.goals[0]); run(0.5); press(BTN.L1); let up = 0; for (let i = 0; i < 100; i++) { run(0.01, i > 30 ? 60 : 0); up = Math.max(up, s!.sim.robots[0].pos[2], s!.sim.state(w.goals[0]).p[2]); } expect(w.goalOf(0)).toBe(null); expect(up).toBeLessThan(0.03);
  });
  it('helps a driver who comes at a wall stake a little crooked, and leaves the turn stick alone', () => {
    const tries = (on: boolean) => { let n = 0; for (const [x, h] of [[2, 183], [-2, 177], [3, 178], [-3, 184]]) { const { w } = clear([['red', [x, -44, h]]], true), was = HIGH_STAKES.assist; try { if (!on) HIGH_STAKES.assist = (_r, _m, _p, want) => want; press(BTN.L2); run(0.8); run(1.5, 0, BTN.R1); press(BTN.L2); run(0.8); run(1.6, 45); run(0.6); } finally { HIGH_STAKES.assist = was; } n += +w.stakes.some(q => q.kind === 'neutral' && q.rings.length > 0); s!.dispose(); s = null; } return n; };
    const alone = tries(false), helped = tries(true); expect(helped).toBeGreaterThanOrEqual(3); expect(helped).toBeGreaterThan(alone);
  }, 60000);
  it('stays on its wheels at full stick over stacks of rings', () => {
    const { m } = open('h2h', [['red', [-61, 24, 270]]]); let k = 7; const rand = () => (k = (k * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 45; i++) { const f = rand() < 0.5 ? -127 : 127, t = rand() < 0.4 ? (rand() - 0.5) * 254 : 0; for (let j = 0; j < 20 + rand() * 60; j++) { s!.pads[0] = { axes: [0, f, t, 0], buttons: BTN.R1, face: 'robot' }; s!.tick(); expect(s!.sim.robots[0].tipped).toBe(false); } } void m;
  });
});
describe('routines', () => {
  const play = (r: Routine, a: Alliance, kind: MatchKind, config = ALL_ROUND) => { const q = forAlliance(r, a); s = new Session(mj, { game: 'highstakes', kind, seed: 3, entries: [{ config, alliance: a, x: q.start.x * IN, y: q.start.y * IN, heading: q.start.heading, routine: q, driver: 'none' }] }); s.play.start(); const m = s.play as unknown as HighMatch; while (m.phase !== 'pause' && m.phase !== 'done') s.tick(); return m; };
  it.each<Alliance>(['red', 'blue'])('earns the win point alone, for %s', a => { expect(checkRoutine(WIN_POINT, ALL_ROUND)).toEqual([]); const m = play(WIN_POINT, a, 'h2h'); expect(rules(m)).toEqual([]); expect(m.awp[a]).toBe(true); expect(m.awp[a === 'red' ? 'blue' : 'red']).toBe(false); });
  it('scores 54 in the skills run: three goals in corners and the top of the ladder', () => { const m = play(SKILLS, 'red', 'skills-auton'); expect(rules(m)).toEqual([]); expect(m.final!.red).toBeGreaterThanOrEqual(50); expect(m.level(s!.sim.robots[0])).toBe(3); }, 60000);
  it('climbs to the top in autonomous and keeps its climb points, for both alliances', () => {
    expect(checkRoutine(AUTO_CLIMB, ALL_ROUND)).toEqual([]);
    for (const a of ['red', 'blue'] as const) {
      const m = play(AUTO_CLIMB, a, 'h2h'), r = s!.sim.robots[0]; expect(m.level(r), a).toBe(3); expect(m.totals(false)[a], a).toBe(12);
      expect(m.tasks()![a].find(q => q.text === 'A robot touches the ladder')?.ok, a).toBe(true); expect(rules(m)).toEqual([]);
      s!.dispose(); s = null;
    }
  }, 60000);
  it('scores on both neutral stakes in the skills run for the small hang', () => { const m = play(SKILLS_STAKES, 'red', 'skills-auton', LADY_BROWN); expect(rules(m)).toEqual([]); expect(m.final!.red).toBeGreaterThanOrEqual(45); expect(m.board().stakes.filter(q => q.kind === 'neutral').map(q => q.top)).toEqual(['R', 'R']); }, 60000);
  it.each(['red', 'blue'] as const)('wins the goal on the line with the goal rush, as %s', a => { const m = play(GOAL_RUSH, a, 'h2h', LADY_BROWN); expect(rules(m)).toEqual([]); expect(m.board().stakes[4].rings.length).toBeGreaterThanOrEqual(1); expect(m.totals(false)[a]).toBeGreaterThanOrEqual(4); }, 60000);
  it('offers the right step for what was clicked', () => {
    const at = (x: number, y: number, c = ALL_ROUND) => HIGH_STAKES.offers!(x, y, [{ name: 'mobile goal', x: -23.6, y: 23.6, z: 0 }, { name: 'red ring', x: -47.1, y: 0, z: 1 }, { name: 'blue ring', x: -47.1, y: 0, z: 3 }], c)?.items.map(q => (q[1].t === 'game' ? q[1].act.slice(11) : '')); expect(at(-22, 25)).toEqual(['goal']); expect(at(-46, 1)).toEqual(['ring', 'ring']); expect(at(0, 68)).toEqual(['stake']); expect(at(-65, -65)).toEqual(['corner']); expect(at(-12, 12)).toEqual(['ladder', 'ladder']); expect(at(-12, 12, HOOKS_ONLY)).toEqual(['ladder']); expect(at(-40, 40)).toBe(undefined);
  });
});
describe('the computer', () => {
  it('scores, keeps the rules and climbs at the end', () => {
    s = new Session(mj, { game: 'highstakes', kind: 'h2h', seed: 4, skipAuton: true, entries: [{ config: ALL_ROUND, alliance: 'red', x: -61 * IN, y: 24 * IN, heading: 270, driver: 'none', ai: 'hard' }] }); s.play.start(); const m = s.play as unknown as HighMatch; run(42); const p = m.totals(false).red; expect(p).toBeGreaterThanOrEqual(8); m.clock = 27; run(26); expect(m.level(s.sim.robots[0])).toBeGreaterThanOrEqual(2); expect(m.violations.filter(v => v.severity === 'major')).toEqual([]); expect(s.sim.robots[0].tipped).toBe(false);
  }, 90000);
});
describe('a whole match', () => {
  it('gives 3 points each when autonomous ends in a tie, and ends after 1:45', () => { const { m } = open('h2h', [['red', [-61, 24, 270]], ['blue', [61, 24, 90]]], false); run(15.5); for (let i = 0; i < 700 && m.phase !== 'pause'; i++) s!.tick(); expect(m.phase).toBe('pause'); expect(m.bonus).toEqual({ red: 3, blue: 3 }); expect(m.awp).toEqual({ red: false, blue: false }); m.resume(); expect(m.phase).toBe('driver'); m.clock = 0.2; run(6); expect(m.final).toMatchObject({ winner: null, red: 3, blue: 3 }); });
  it('scores a skills run for red only', () => { const { m } = open('skills-driver', [['red', [-61, 24, 270]]]); run(0.5); expect(m.totals(false)).toEqual({ red: 0, blue: 0 }); expect((m.board() as HighBoard).stakes.filter(k => k.rings.length)).toHaveLength(2); expect(m.tasks()).toBe(null); });
});
