import { expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { COMPACT_ROBOT, DEFAULT_ROBOT, DRIFT_ROBOT, driveGroups, problems } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { checkRoutine, exportCode, forAlliance, mend, mirrored } from '../src/core/routine.ts';
import { defaults, makeSetup, revive, sample, setUpPair, setupProblem } from '../src/ui/store.ts';
import { cleanRoutine } from '../server/play/check.ts';
import { slim } from '../src/net/messages.ts';
import { driftScore, highScore, pairSouth, pairWest, tankScore } from '../src/ui/high-score.ts';
import { skillsScore } from '../src/ui/skills-score.ts';
const mj = await load();
for (const side of ['red', 'blue'] as const) it(`the high-score routine makes 60 points and the win point as ${side}`, () => {
  const rt = forAlliance(highScore, side), out: number[] = [];
  for (const seed of [0, 1, 2, 3, 4, 5, 6, 7, 8]) { // seed 0: placed exactly
    const s = new Session(mj, { kind: 'h2h', seed, ...(seed ? { jitter: 0.003, poseJitter: { inches: 0.5, deg: 1.5 } } : {}), entries: [{ config: DEFAULT_ROBOT, alliance: side, x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'none' }] });
    s.match.start(); while (s.match.phase === 'auton') s.tick();
    const p = s.match.score(true)[side]; out.push(p); expect(s.match.violations.map(v => v.rule)).toEqual([]); if (p === 60) expect(s.match.awp[side]).toBe(true); s.dispose();
  }
  expect(out[0]).toBe(60); expect(out.filter(p => p === 60).length).toBeGreaterThanOrEqual(6);
}, 120000);
const tank = structuredClone(DEFAULT_ROBOT); tank.drive.preset = 'tank6'; tank.drive.groups = driveGroups('tank6');
it('the six-wheel tank makes 30 points, however it was placed', () => {
  for (const seed of [0, 1, 2, 3, 4]) {
    const s = new Session(mj, { kind: 'h2h', seed, ...(seed ? { jitter: 0.003, poseJitter: { inches: 0.5, deg: 1.5 } } : {}), entries: [{ config: tank, alliance: 'red', x: tankScore.start.x * IN, y: tankScore.start.y * IN, heading: tankScore.start.heading, routine: tankScore, driver: 'none' }] });
    s.match.start(); while (s.match.phase === 'auton') s.tick(); expect(s.match.score(true).red).toBe(30); expect(s.match.violations).toEqual([]); s.dispose();
  }
}, 60000);
it('are valid routines and new users have them', () => { for (const [r, c] of [[highScore, DEFAULT_ROBOT], [tankScore, tank], [driftScore, DRIFT_ROBOT], [pairWest, COMPACT_ROBOT], [pairSouth, COMPACT_ROBOT]] as const) { expect(checkRoutine(r, c)).toEqual([]); expect(mend(structuredClone(r))).toEqual(r); expect(sample).toContain(r); } });
it('reaches a saved list once and changes nothing else in it', () => {
  const own = { name: 'Mine', start: { x: -60, y: -6, heading: 90 }, steps: [] }, { offered: _, ...old } = { ...defaults(), routines: [own, { ...own, name: 'Other' }], current: 1 };
  const s = revive(structuredClone(old)); expect(s.routines.map(r => r.name)).toEqual(['Mine', 'Other', highScore.name, tankScore.name, driftScore.name, pairWest.name, pairSouth.name, skillsScore.name]); expect(s.routines[0]).toEqual(own); expect(s.current).toBe(1);
  s.routines.splice(2); expect(revive(structuredClone(s)).routines.map(r => r.name)).toEqual(['Mine', 'Other']); // deleted stays deleted
  const same = revive({ ...structuredClone(old), routines: [{ ...own, name: highScore.name }] }); expect(same.routines).toEqual([{ ...own, name: highScore.name }, tankScore, driftScore, pairWest, pairSouth, skillsScore]);
});
for (const side of ['red', 'blue'] as const) it(`the drift tank makes 60 points and the win point as ${side}, however it was placed`, () => {
  const rt = forAlliance(driftScore, side), out: number[] = [];
  for (const seed of [0, 1, 2, 3, 4, 5]) {
    const s = new Session(mj, { kind: 'h2h', seed, ...(seed ? { jitter: 0.003, poseJitter: { inches: 0.5, deg: 1.5 } } : {}), entries: [{ config: DRIFT_ROBOT, alliance: side, x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'none' }] });
    s.match.start(); while (s.match.phase === 'auton') s.tick(); const p = s.match.score(true)[side]; out.push(p); expect(s.match.violations.map(v => v.rule)).toEqual([]); if (p === 60) expect(s.match.awp[side]).toBe(true); s.dispose();
  }
  expect(out[0]).toBe(60); expect(out.filter(p => p === 60).length).toBeGreaterThanOrEqual(5);
}, 120000);
it('swings are mended, mirrored, sent to the server and exported', () => {
  expect(problems(DRIFT_ROBOT)).toEqual([]); const turn = mirrored(driftScore).steps.find(s => s.t === 'path' && s.spin)!; expect(turn).toMatchObject({ mode: 'swing', spin: 'left' });
  const odd = mend({ ...structuredClone(driftScore), steps: [{ t: 'path', mode: 'swing', points: [], x: 0, y: 0, spin: 'up', leave: 99, arrive: 'x' }] })!; expect(odd.steps[0]).toEqual({ t: 'path', mode: 'swing', points: [], x: 0, y: 0, leave: 12 });
  expect(cleanRoutine(slim(driftScore)).steps).toEqual(slim(driftScore).steps);
  expect(checkRoutine(driftScore, DEFAULT_ROBOT).map(q => q.text).join()).toContain('drifting needs a tank drive'); expect(exportCode(driftScore, DRIFT_ROBOT, 'LemLib')).toContain('This is a swing');
});
const pairFor = (side: 'red' | 'blue') => { const s = defaults(); s.alliance = side; setUpPair(s); return s; };
for (const side of ['red', 'blue'] as const) it(`the pair of drift tanks makes up to 100 points together as ${side}, without a violation`, () => {
  const u = makeSetup(pairFor(side), null), out: number[] = []; expect(setupProblem(u)).toBeNull(); expect(u.robots.map(r => r.routine?.name)).toEqual([pairWest.name, pairSouth.name]);
  for (const seed of [0, 1, 2, 3, 4, 5]) {
    const s = new Session(mj, { kind: 'h2h', seed, ...(seed ? { jitter: 0.003, poseJitter: { inches: 0.5, deg: 1.5 } } : {}), entries: u.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, routine: r.routine, driver: 'none' as const })) });
    s.match.start(); while (s.match.phase === 'auton') s.tick(); out.push(s.match.score(true)[side]); expect(s.match.violations.map(v => v.rule)).toEqual([]); s.dispose();
  }
  expect(Math.max(...out)).toBe(100); expect(Math.min(...out)).toBeGreaterThanOrEqual(60); expect(out.reduce((a, b) => a + b) / out.length).toBeGreaterThanOrEqual(80); // small differences decide about the last pin or two
}, 120000);
it('sets the pair up once, keeps opponents and uses edited copies', () => {
  expect(problems(COMPACT_ROBOT)).toEqual([]); const s = defaults(), foe = { alliance: 'blue' as const, does: 'still' as const, name: '', start: { x: 60, y: 6, heading: 270 } }; s.others = [foe, { ...foe, alliance: 'red', start: { x: -6, y: -60, heading: 0 } }];
  setUpPair(s); const n = [s.robots.length, s.routines.length]; expect(s.others.map(o => [o.alliance, o.does])).toEqual([['red', 'routine'], ['blue', 'still']]); s.routines[s.current].steps.pop(); setUpPair(s); expect([s.robots.length, s.routines.length]).toEqual(n); expect(s.routines[s.current].steps.length).toBe(pairWest.steps.length - 1);
  s.routines = s.routines.filter(r => r.name !== pairSouth.name); s.current = 0; setUpPair(s); expect(s.routines[s.current].name).toBe(pairWest.name); expect(s.routines.some(r => r.name === pairSouth.name)).toBe(true);
});
it('a claw step can open part of the way', () => {
  const part = { t: 'claw' as const, closed: false, open: 3.1 }, r = { name: 'x', start: { x: -60, y: -6, heading: 90 }, steps: [part] }; expect(cleanRoutine(slim(pairWest)).steps).toEqual(slim(pairWest).steps); expect(cleanRoutine(slim(pairSouth)).steps).toEqual(slim(pairSouth).steps);
  expect(mend(structuredClone(r))!.steps).toEqual([part]); expect(mend({ ...r, steps: [{ t: 'claw', closed: true, open: 3 }, { t: 'claw', closed: false, open: 'x' }, { t: 'claw', closed: false, open: 0 }] })!.steps).toEqual([{ t: 'claw', closed: true }, { t: 'claw', closed: false }, { t: 'claw', closed: false, open: 2 }]);
  expect(checkRoutine(r, DEFAULT_ROBOT).map(q => q.text).join()).toContain('piston claw only opens all the way'); expect(checkRoutine(r, COMPACT_ROBOT)).toEqual([]); expect(exportCode(r, COMPACT_ROBOT, 'LemLib')).toContain('sim_claw.move_absolute('); expect(mend({ ...r, steps: [{ t: 'path', mode: 'swing', points: [], x: 0, y: 0, firm: 'x' }] })!.steps[0]).not.toHaveProperty('firm');
  const s = new Session(mj, { kind: 'practice', bare: true, entries: [{ config: COMPACT_ROBOT, alliance: 'red', x: 0, y: 0, heading: 0, driver: 'none' }] }), bot = s.sim.robots[0], gap = () => 4.3 - (2 * bot.clawGap) / IN, run = () => { for (let i = 0; i < 80; i++) s.tick(); }; s.match.start();
  bot.setClaw(false, 3.1); run(); expect(gap()).toBeCloseTo(3.1, 0); expect(Math.abs(gap() - 3.1)).toBeLessThan(0.15); expect(bot.clawClosed).toBe(false); bot.setClaw(false); run(); expect(gap()).toBeGreaterThan(4.1); s.dispose();
});
