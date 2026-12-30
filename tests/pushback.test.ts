// Push Back in the physics: the field, the robot, the match and the referee. Points alone are in pushback-score.test.ts.
import load from '@mujoco/mujoco';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { IN, type Alliance, type MatchKind } from '../src/core/field.ts';
import type { Level } from '../src/core/ai.ts';
import { problems, type RobotConfig } from '../src/core/robot.ts';
import { cannotStart, usualStart } from '../src/core/start.ts';
import { control } from '../src/games/pushback/abilities.ts';
import { Session } from '../src/core/session.ts';
import { checkRoutine, type Routine } from '../src/core/routine.ts';
import { GOALS, LOADERS, PARK, inPark, layout } from '../src/games/pushback/facts.ts';
import { PUSH_BACK } from '../src/games/pushback/index.ts';
import type { PushMatch } from '../src/games/pushback/match.ts';
import { S_ROBOT, THROUGH_ROBOT } from '../src/games/pushback/robots.ts';
import { MATCH_FAR, MATCH_NEAR, SKILLS_AUTON } from '../src/games/pushback/routines.ts';
import { clearPark, parkIn, scoreIn, takeLoader, trueAt, type Task } from '../src/games/pushback/steps.ts';

let mj: Awaited<ReturnType<typeof load>>; beforeAll(async () => { mj = await load(); });
/** Freed after every test: the memory of the physics is limited. */ const open: Session[] = [], keep = (s: Session) => { open.push(s); return s; }; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
type At = [number, number, number, Alliance?]; // inches, compass degrees
function setup(kind: MatchKind, at: At[], o: { routine?: Routine; seed?: number; jitter?: number; auton?: boolean; bot?: RobotConfig; ai?: Level; driver?: 'human' } = {}) { const s = keep(new Session(mj, { game: 'pushback', kind, seed: o.seed, jitter: o.jitter ?? 0, skipAuton: !o.auton, entries: at.map(([x, y, heading, alliance = 'red']) => ({ config: structuredClone(o.bot ?? THROUGH_ROBOT), alliance, x: x * IN, y: y * IN, heading, driver: o.driver ?? 'none' as const, routine: o.routine, ai: o.ai })) })), m = s.match as unknown as PushMatch; return { s, m, r: s.sim.robots, run: (sec: number) => { for (let i = 0; i < sec * 100; i++) s.tick(); }, go: (t: Task, sec = 20) => { for (let i = 0; i < sec * 100; i++) { const q = t.next(); s.tick(); if (q.done) return q.value; } return false; } }; }
/** Blocks out of the way. */
const away = (m: PushMatch, which: (p: number[]) => boolean) => { let n = 0; for (const b of m.w.pieces) if (!m.aside.has(b.body) && which(m.w.pos(b))) { m.w.put(b, [-1 + 0.15 * (n % 14), 3 + 0.15 * Math.floor(n / 14), 0.05]); n++; } m.sim.refresh(); };
/** To the end of autonomous, and on until everything lies still: at most five seconds, SC1 and SC5. */
const over = (s: Session) => { const m = s.match; let n = 0; while (m.phase === 'auton') s.tick(); while (m.phase === 'settling' && n++ < 501) s.tick(); expect(m.phase).toBe('pause'); };
const rules = (m: PushMatch) => m.violations.map(v => v.rule);

describe('field', () => {
  it('has the blocks of the manual, page 13 and RSC3', () => { const h = layout('h2h'), n = (c: string, f: (b: (typeof h)[number]) => boolean) => h.filter(b => b.color === c && f(b)).length; for (const c of ['R', 'B']) { expect(n(c, () => true)).toBe(44); expect(n(c, b => b.role === 'preload')).toBe(2); expect(n(c, b => b.role === 'load')).toBe(12); expect(n(c, b => b.loader !== undefined)).toBe(12); expect(n(c, b => !b.role && b.loader === undefined)).toBe(18); } const s = layout('skills-auton'); expect(s.filter(b => !b.role && b.loader === undefined).length).toBe(36); expect(s.filter(b => b.loader !== undefined).length).toBe(24); });
  it('is at rest at the start and nothing counts', () => { const { m, run } = setup('h2h', [[-45.4, 12, 0], [45.4, -12, 180, 'blue']]); const at = m.w.pieces.map(b => m.w.pos(b)); m.start(); run(3); m.w.pieces.forEach((b, i) => { const p = m.w.pos(b); expect(Math.hypot(p[0] - at[i][0], p[1] - at[i][1])).toBeLessThan(0.012); }); expect(m.totals(false)).toEqual({ red: 0, blue: 0 }); expect(m.violations).toEqual([]); });
  it('a goal that is full gives a block back at the other end', () => {
    const { m, run } = setup('practice', [[-45.4, 12, 0]]), g = GOALS[0], l = m.w.pieces.filter(b => !m.aside.has(b.body)).slice(0, 16); m.start(); l.slice(0, 15).forEach((b, i) => m.w.put(b, [g.x - g.half + 0.0415 + i * 0.0825, g.y, g.z], 0)); m.sim.refresh(); run(0.5); expect(m.w.inGoals().filter(q => q?.goal === 0).length).toBe(15);
    const b = l[15]; m.w.put(b, [g.x - g.half - 0.045, g.y, g.z + 0.002]); m.sim.refresh(); for (let i = 0; i < 1500; i++) { m.sim.data.qvel[b.v] = 0.15; m.sim.data.qpos[b.q + 1] = g.y; m.sim.data.qpos[b.q + 2] = g.z; if (m.w.pos(b)[0] > g.x - g.half + 0.078) break; m.sim.step(); if (i % 20 === 0) m.sim.rouse(b.body); } run(1); expect(m.w.pos(l[14])[2]).toBeLessThan(0.2); expect(m.w.inGoals().filter(q => q?.goal === 0).length).toBeGreaterThanOrEqual(14);
  });
});
describe('robot', () => {
  it('is legal and may start where it is put', () => { expect(problems(THROUGH_ROBOT)).toEqual([]); for (const p of PUSH_BACK.starts.slice(2)) { expect(PUSH_BACK.startProblem(p, THROUGH_ROBOT)).toBeNull(); expect(PUSH_BACK.across!(p, THROUGH_ROBOT)).toBe(false); } expect(PUSH_BACK.startProblem({ x: -30, y: 12, heading: 0 }, THROUGH_ROBOT)).toMatch(/SG1/); for (const r of [MATCH_NEAR, MATCH_FAR, SKILLS_AUTON]) expect(checkRoutine(r, S_ROBOT)).toEqual([]); });
  it('every ready-made robot has two legal places to start from, and 16610A with its S bot comes first', () => { expect(PUSH_BACK.robots[0].name).toBe('16610A Snacky Cakes'); for (const config of PUSH_BACK.robots) for (const alliance of ['red', 'blue'] as const) { const free = PUSH_BACK.starts.filter(p => !cannotStart({ start: p, config, alliance: 'red' }, 'pushback')); expect(free.length, config.name).toBe(2); const one = usualStart({ start: { x: 0, y: 40, heading: 0 }, config, alliance }, [], 'pushback'), two = usualStart({ start: one, config, alliance }, [{ start: one, config, alliance }], 'pushback'); for (const start of [one, two]) expect(cannotStart({ start, config, alliance }, 'pushback'), config.name).toBeNull(); expect(two.y).toBeCloseTo(-one.y); } });
  it('takes blocks out of a loader and scores them in a long goal', () => { const { m, r, go, run } = setup('h2h', [[-45.4, -12, 180]]); m.start(); expect(go(takeLoader(r[0], trueAt(r[0]), 1, 3, 4))).toBe(true); expect(m.w.taken('red')).toBeGreaterThanOrEqual(2); expect(go(scoreIn(r[0], trueAt(r[0]), 1, -1, 9, 4))).toBe(true); run(0.5); const b = m.board(); expect(b.goals[1].red).toBeGreaterThanOrEqual(3); expect(m.totals(false).red).toBeGreaterThanOrEqual(9); expect(m.violations).toEqual([]); });
  for (const [id, end, x, y, h] of [[2, -1, -22, 22, 315], [3, -1, -24, -24, 45]] as const) it(`scores its preload in the ${GOALS[id].name.toLowerCase()}`, () => { const { m, r, go, run } = setup('h2h', [[x, y, h]]); away(m, p => Math.hypot(p[0], p[1]) < 1.1 && p[2] < 0.1); m.start(); run(0.1); const at = trueAt(r[0]); r[0].mechs[0].live!.act('run', 100); run(0.2); expect(go(scoreIn(r[0], at, id, end, 9, 4))).toBe(true); run(0.5); expect(m.board().goals[id].red).toBe(1); });
  it('parks in an empty zone from different sides', () => { for (const p of [[-41, 0, 90], [-39, 16, 180], [-39, -12, 0]] as At[]) { const { m, r, go, run } = setup('h2h', [p]); away(m, q => q[0] < -1.3 && Math.abs(q[1]) < PARK.half); m.start(); expect(go(parkIn(r[0], trueAt(r[0]), 'red'))).toBe(true); run(0.5); expect(m.board().parked.red).toBe(1); expect(m.totals(false).red).toBe(8); expect(m.totals(true).red).toBe(0); } }, 30000);
  it('takes blocks out of a park zone', () => { const { m, r, go } = setup('h2h', [[-41, 0, 270]]); m.start(); expect(go(clearPark(r[0], trueAt(r[0]), 'red'))).toBe(true); });
  it('four robots run faster than real time', () => { const { m, run } = setup('h2h', [[-45.4, 12, 0], [-45.4, -12, 180], [45.4, -12, 180, 'blue'], [45.4, 12, 0, 'blue']]); m.start(); const t = performance.now(); run(4); expect((performance.now() - t) / 4000).toBeLessThan(1); });
});
describe('routines', () => {
  const pair = (l: Routine[], seed: number) => { const s = keep(new Session(mj, { game: 'pushback', kind: 'h2h', seed, jitter: 0.001, entries: l.map(q => ({ config: structuredClone(S_ROBOT), alliance: 'red' as const, x: q.start.x * IN, y: q.start.y * IN, heading: q.start.heading, driver: 'none' as const, routine: q })) })), m = s.match as unknown as PushMatch; m.start(); over(s); return m; };
  it('each half scores in two goals without breaking a rule, and wins the bonus', () => { for (const q of [MATCH_NEAR, MATCH_FAR]) { const m = pair([q], 2); expect(m.phase).toBe('pause'); expect(m.tasks()!.red[1].have).toBe(2); expect(m.totals(true).red).toBeGreaterThanOrEqual(12); expect(m.bonus).toEqual({ red: 10, blue: 0 }); expect(m.violations).toEqual([]); } }, 60000);
  it('both halves together reach the autonomous win point', () => { let n = 0; for (const seed of [1, 2, 3]) n += +pair([MATCH_NEAR, MATCH_FAR], seed).awp.red; expect(n).toBeGreaterThanOrEqual(2); }, 90000);
  it('scores in autonomous skills', () => { const { m, run } = setup('skills-auton', [[SKILLS_AUTON.start.x, SKILLS_AUTON.start.y, SKILLS_AUTON.start.heading]], { bot: S_ROBOT, routine: SKILLS_AUTON, seed: 1, jitter: 0.001 }); m.start(); run(66); expect(m.phase).toBe('done'); expect(m.final!.raw.red).toBeGreaterThanOrEqual(45); }, 60000);
});
describe('driver aid', () => {
  /** Drives on with the stick held for `sec` seconds and says where it is beside the goal's or loader's line, inches, and how far it points away from it. */
  const drive = (at: [number, number, number], back: boolean, sec: number, o: { tongue?: boolean; turn?: number } = {}) => { const { s, m, r } = setup('practice', [at], { bot: S_ROBOT, driver: 'human' }), c = control(r[0])!; away(m, p => p[2] < 0.1); m.start(); if (o.tongue) c.tongue(true); const v = back ? -90 : 90; for (let i = 0; i < sec * 100; i++) { s.pads[0] = { axes: [0, v, o.turn ?? 0, 0], buttons: 0 }; s.tick(); } return { x: r[0].pos[0] / IN, y: r[0].pos[1] / IN, h: 90 - (r[0].yaw * 180) / Math.PI }; };
  const off = (h: number, to: number) => Math.abs(((h - to + 540) % 360) - 180);
  it('lines the robot up with a long goal and with a loader', () => { const Y = GOALS[1].y / IN, g = drive([-46, Y + 2.5, 266], true, 2.5); expect(Math.abs(g.y - Y)).toBeLessThan(0.6); expect(off(g.h, 270)).toBeLessThan(4); const l = LOADERS[1], q = drive([-44, l.y / IN - 2.5, 275], false, 3, { tongue: true }); expect(Math.abs(q.y - l.y / IN)).toBeLessThan(0.8); expect(off(q.h, 270)).toBeLessThan(4); });
  it('leaves the driver alone away from them', () => { const q = drive([-46, 20, 90], false, 1); expect(Math.abs(q.y - 20)).toBeLessThan(1.5); expect(off(q.h, 90)).toBeLessThan(4); });
});
describe('before the start', () => {
  it('every robot stands still at its start spots, on both sides, however long the match waits', () => { for (const bot of PUSH_BACK.robots) for (const p of PUSH_BACK.starts.filter(q => cannotStart({ start: q, config: bot, alliance: 'red' }, 'pushback') === null)) for (const k of [1, -1]) { const { r, run } = setup('h2h', [[p.x * k, p.y * k, p.heading + (k < 0 ? 180 : 0), k > 0 ? 'red' : 'blue']], { bot }), x = r[0].pos[0], y = r[0].pos[1], yaw = r[0].yaw; run(2); expect(Math.hypot(r[0].pos[0] - x, r[0].pos[1] - y) / IN).toBeLessThan(0.1); expect(Math.abs(Math.sin(r[0].yaw - yaw))).toBeLessThan(0.01); for (const s of open.splice(0)) s.dispose(); } }, 60000);
  it('a wheel may not start on the barrier', () => { expect(cannotStart({ start: { x: -46.15, y: 12, heading: 0 }, config: S_ROBOT, alliance: 'red' }, 'pushback')).toMatch(/wheel/); });
});
describe('computer players', () => {
  it.each(PUSH_BACK.robots.map(b => [b.name, b] as const))('scores with the %s', (_n, bot) => { const { m, r, run } = setup('h2h', [[-40, 30, 0]], { bot, ai: 'extreme', seed: 3, jitter: 0.002 }); m.start(); run(35); const t = m.totals(false); expect(t.red).toBeGreaterThanOrEqual(15); expect(r[0].tipped).toBe(false); expect(m.violations.filter(v => v.severity === 'major')).toEqual([]); }, 60000);
  it.each(['red', 'blue'] as const)("pulls a row of the opponents' blocks out of a long goal, as %s", side => {
    const k = side === 'red' ? 1 : -1, g = GOALS[1], foe = side === 'red' ? 'B' : 'R'; for (const end of [1, -1]) { const { m, run } = setup('h2h', [[-40 * k, 30 * k, 90 * k, side]], { bot: S_ROBOT, ai: 'extreme', seed: 3 }), l = m.w.pieces.filter(b => b.color === foe && !m.aside.has(b.body) && b.from === null && !b.role).slice(0, 6); l.forEach((b, i) => m.w.put(b, [g.x + end * (g.half - 0.045 - i * 0.083), g.y, g.z], 0)); m.sim.refresh(); m.start(); run(0.1);
      const left = () => m.w.inGoals().filter((q, i) => q?.goal === 1 && m.w.pieces[i].color === foe).length; expect(left()).toBe(6); let t = 0; while (left() > 1 && t++ < 30) run(1); expect(left()).toBeLessThanOrEqual(1); expect(m.violations.filter(v => v.severity === 'major')).toEqual([]); }
  }, 60000);
  it('leaves a park zone it was pushed into', () => { const { m, r, run } = setup('h2h', [[-40, 30, 90]], { bot: S_ROBOT, ai: 'extreme', seed: 3 }), q = m.sim.data.qpos; away(m, p => p[0] < -1.3 && Math.abs(p[1]) < 0.3); q[r[0].q] = -1.5; q[r[0].q + 1] = 0; q[r[0].q + 2] += 0.03; m.sim.refresh(); m.start(); run(5); expect(inPark('red', r[0].pos[0], r[0].pos[1])).toBe(false); });
});
describe('match loads, SG9', () => {
  it('come in at the top of an own loader with room, in driver control only', () => {
    const { s, m, r, run } = setup('h2h', [[-45.4, 12, 0]], { auton: true }); m.start(); run(0.2); expect(m.load({ at: 1, by: 'red' })).toMatch(/SG9a/); over(s); m.resume(); expect(m.stock()).toEqual({ red: { block: 13 }, blue: { block: 14 } }); expect(m.load({ at: 1, by: 'red' })).toMatch(/SG9e/); // full
    away(m, p => Math.hypot(p[0] - LOADERS[1].x, p[1] - LOADERS[1].y) < 0.06); expect(m.load({ at: 1, by: 'red' })).toBeNull(); expect(m.load({ at: 1, by: 'red' })).toMatch(/SG9e/); run(1); expect(m.w.tubes(m.aside)[1].map(b => b.color)).toEqual(['R']); expect(m.stock().red.block).toBe(12); expect(r.length).toBe(1);
  });
  it('do not exist in skills', () => { const { m } = setup('skills-driver', [[-45.4, 12, 0]]); m.start(); expect(m.load({ at: 0, by: 'red' })).toMatch(/RSC3/); });
});
describe('referee', () => {
  it('SG4: a block out of the field goes to its own alliance, the third is Major', () => { const { m, run } = setup('h2h', [[-45.4, 12, 0], [45.4, -12, 180, 'blue']]); m.start(); const n = m.stock().blue.block; for (let k = 0; k < 3; k++) { const b = m.w.pieces.find(q => q.color === 'B' && !m.aside.has(q.body) && q.from === null && !q.role)!; m.w.put(b, [0.5 * k, -2.2, 0.05]); run(1.5); } expect(m.stock().blue.block).toBe(n + 3); const v = m.violations.filter(q => q.rule === 'SG4'); expect(v.length).toBe(3); expect(v.every(q => q.alliance === 'red')).toBe(true); expect(v[2].severity).toBe('major'); });
  it('SG7: driving across the line in autonomous gives the bonus to the other side', () => { const { s, m, r, run } = setup('h2h', [[-20, 33, 90], [45.4, -12, 180, 'blue']], { auton: true }); m.start(); for (let i = 0; i < 200; i++) { trueAt(r[0]).drive(25, 0, 0); run(0.01); } over(s); expect(rules(m)).toContain('SG7'); expect(m.bonus).toEqual({ red: 0, blue: 10 }); });
  it('SG11: the other park zone is protected in the last 20 seconds only', () => { const { m, r, run } = setup('h2h', [[38, 0, 90]]); m.start(); const push = (n: number) => { for (let i = 0; i < n; i++) { trueAt(r[0]).drive(20, 0, 0); run(0.01); } }; push(150); expect(rules(m)).not.toContain('SG11'); m.clock = 19; push(150); expect(m.endgame).toBe(true); const v = m.violations.find(q => q.rule === 'SG11'); expect(v?.severity).toBe('major'); });
});
