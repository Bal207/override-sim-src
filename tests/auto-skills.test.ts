import { expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { problems } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { checkRoutine, exportCode, forAlliance, mend, mirrored } from '../src/core/routine.ts';
import { shifted } from '../src/core/blocks.ts';
import { defaults, makeSetup, setupProblem } from '../src/ui/store.ts';
import { isSkills, sample, setUpSkills } from './author.ts';
import { driftSkillsScore, skillsScore, SKILLS_DRIFT_ROBOT, SKILLS_ROBOT } from '../src/ui/skills-score.ts';
const mj = await load();
it('the skills robot is legal and its routine valid, kept as it is', () => {
  expect(problems(SKILLS_ROBOT)).toEqual([]); expect(checkRoutine(skillsScore, SKILLS_ROBOT)).toEqual([]); expect(mend(structuredClone(skillsScore))).toEqual(skillsScore); expect(sample).toContain(skillsScore); expect(exportCode(skillsScore, SKILLS_ROBOT, 'LemLib').length).toBeGreaterThan(1000);
});
it('the skills run is set up once, also for blue and after the routine was deleted', () => {
  const s = defaults(); s.alliance = 'blue'; setUpSkills(s); const n = [s.robots.length, s.routines.length]; setUpSkills(s); expect([s.robots.length, s.routines.length]).toEqual(n); expect([s.kind, s.useRoutine, s.control, s.alliance]).toEqual(['skills-auton', true, 'builtin', 'blue']);
  const u = makeSetup(s, null); expect(setupProblem(u)).toBeNull(); expect(u.robots).toHaveLength(1); expect(u.robots[0]).toMatchObject({ alliance: 'red', start: skillsScore.start, config: SKILLS_ROBOT, routine: skillsScore });
  s.routines = s.routines.filter(r => !isSkills(r)); s.current = 0; s.robots.splice(1); s.robot = 0; setUpSkills(s); expect(isSkills(s.routines[s.current])).toBe(true); expect(s.robots[s.robot]).toEqual(SKILLS_ROBOT);
});
it('beats 163 points, the best real autonomous run on record when it was made, on average and without a violation', () => {
  const s = defaults(); setUpSkills(s); const u = makeSetup(s, null), out: number[] = [];
  for (const seed of [0, 1, 2, 3, 4]) {
    const m = new Session(mj, { kind: u.kind, seed, ...(seed ? { jitter: 0.003, poseJitter: { inches: 0.5, deg: 1.5 } } : {}), entries: u.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, routine: r.routine, driver: 'none' as const })) });
    m.match.start(); while (m.match.phase !== 'done') m.tick(); out.push(m.match.final!.red); expect(m.match.violations.map(v => v.rule)).toEqual([]); m.dispose();
  }
  expect(Math.max(...out)).toBe(188); expect(out.reduce((a, b) => a + b) / out.length).toBeGreaterThan(163);
}, 300000);
it('the drive team fills only a loader that the routine drives up to', () => {
  const run = (use: boolean) => { const r = use ? skillsScore : { ...skillsScore, steps: [] }, m = new Session(mj, { kind: 'skills-auton', seed: 0, entries: [{ config: SKILLS_ROBOT, alliance: 'red', x: r.start.x * IN, y: r.start.y * IN, heading: 90, routine: r, driver: 'none' }] }); m.match.start(); for (let i = 0; i < 1500; i++) m.tick(); const n = m.match.loads.red.pins.length; m.dispose(); return n; };
  expect(run(true)).toBeLessThan(run(false));
}, 60000);
it('the skills drift tank is legal, its routine valid, and both are set up together', () => {
  const r = driftSkillsScore, c = SKILLS_DRIFT_ROBOT; expect(problems(c)).toEqual([]); expect(checkRoutine(r, c)).toEqual([]); expect(mend(structuredClone(r))).toEqual(r); expect(sample).toContain(r); expect(exportCode(r, c, 'LemLib')).toContain('This is a swing');
  const s = defaults(); setUpSkills(s, true); const u = makeSetup(s, null); expect(setupProblem(u)).toBeNull(); expect(u.robots[0]).toMatchObject({ start: r.start, config: c, routine: r }); expect([isSkills(s.routines[s.current], true), isSkills(s.routines[s.current])]).toEqual([true, false]);
  const n = [s.robots.length, s.routines.length]; setUpSkills(s, true); expect([s.robots.length, s.routines.length]).toEqual(n);
});
it('a swing keeps where it was planned from and its slip correction: turned and mirrored with the step, checked, and dropped when it is moved', () => {
  const step = { t: 'path', mode: 'swing', points: [], x: 10, y: 20, heading: 30, from: { x: 1, y: 2, heading: 40 }, nudge: { x: 0.5, y: -0.25 } } as const, r = { ...driftSkillsScore, steps: [structuredClone(step) as never] };
  expect(forAlliance(r, 'blue').steps[0]).toMatchObject({ x: -10, from: { x: -1, y: -2, heading: 220 }, nudge: { x: -0.5, y: 0.25 } });
  expect(mirrored(mirrored(r)).steps[0]).toMatchObject(step); expect(mirrored(r).steps[0]).toMatchObject({ from: { x: 2, y: 1 }, nudge: { x: -0.25, y: 0.5 } });
  const odd = mend({ ...r, steps: [{ ...step, from: { x: 1, y: 'a', heading: 0 }, nudge: { x: 99, y: 0 } }] })!.steps[0]; expect(odd).not.toHaveProperty('from'); expect(odd).toMatchObject({ nudge: { x: 4, y: 0 } });
  const moved = shifted(r.steps[0], 1, 0); expect(moved).toMatchObject({ x: 11 }); expect(moved).not.toHaveProperty('from'); expect(moved).not.toHaveProperty('nudge'); expect(shifted(r.steps[0], 0, 0)).toEqual(step);
});
it('the drift tank makes 168 points from the exact place and stays above 140 on average without a violation', () => {
  const s = defaults(); setUpSkills(s, true); const u = makeSetup(s, null), out: number[] = [];
  for (const seed of [0, 301, 302, 303, 304]) {
    const m = new Session(mj, { kind: u.kind, seed, ...(seed ? { jitter: 0.003, poseJitter: { inches: 0.5, deg: 1.5 } } : {}), entries: u.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, routine: r.routine, driver: 'none' as const })) });
    m.match.start(); while (m.match.phase !== 'done') m.tick(); out.push(m.match.final!.red); expect(m.match.violations.map(v => v.rule)).toEqual([]); m.dispose();
  }
  expect(out[0]).toBe(168); expect(out.reduce((a, b) => a + b) / out.length).toBeGreaterThan(140);
}, 240000);
