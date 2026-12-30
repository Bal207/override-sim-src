// Aligners for Push Back robots: driving straight on, a little off, they bring the robot to the end of a goal or to a loader.
import { beforeAll, describe, expect, test, vi } from 'vitest';
import load from '@mujoco/mujoco';
import { IN } from '../src/core/field.ts';
import { aligner, mechsOf, startBox, type MechType } from '../src/core/mechs.ts';
import { problems, type RobotConfig } from '../src/core/robot.ts';
import { driveRobot, exportCode, mechActs, type Routine } from '../src/core/routine.ts';
import { Session } from '../src/core/session.ts';
import { control } from '../src/games/pushback/abilities.ts';
import { GOALS, LOADERS, TUBE, goalEnd } from '../src/games/pushback/facts.ts';
import type { PushMatch } from '../src/games/pushback/match.ts';
import { C_ROBOT, S_ROBOT, TEAM_ROBOTS } from '../src/games/pushback/robots.ts';
import { robotTags } from '../src/ui/robot-stats.ts';
import { cleanRobot } from '../server/play/check.ts';

vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('document', { addEventListener: () => {}, activeElement: null, body: {} }); const { addMech } = await import('../src/ui/mech-panel.ts');
let mj: Awaited<ReturnType<typeof load>>; beforeAll(async () => { mj = await load(); });
const all = ['funnel', 'bell', 'foot', 'tubev'].map(t => `pushback:${t}` as MechType), fit = (c: RobotConfig, ...types: string[]) => { const q = structuredClone(c); for (const t of types) addMech(q, `pushback:${t}` as MechType); return q; };
/** Drives straight on from `side` in. beside the line and turned by `turn` degrees. How far off it ends, mm and degrees, and how far its frame is from the place. */
function drive(c: RobotConfig, to: 'long' | 'upper' | 'loader', side: number, turn = 0) {
  const l = LOADERS[1], g = GOALS[to === 'long' ? 1 : 2], e = to === 'loader' ? { x: l.x, y: l.y, dx: l.out, dy: 0 } : goalEnd(g, -1), nose = to === 'loader' || c.mechs!.some(m => m.type === 'pushback:cbot'), way = Math.atan2(e.dy, e.dx), v = nose ? 1 : -1, yaw = (nose ? way + Math.PI : way) + (turn * Math.PI) / 180, half = (c.frame.lengthIn * IN) / 2, far = half + (to === 'loader' ? TUBE.out : 0) + (nose ? 0.066 : 0) + 0.18;
  const s = new Session(mj, { game: 'pushback', kind: 'practice', seed: 1, jitter: 0, skipAuton: true, entries: [{ config: c, alliance: 'red', x: e.x + e.dx * far - Math.sin(way) * side * IN, y: e.y + e.dy * far + Math.cos(way) * side * IN, heading: 90 - (yaw * 180) / Math.PI, driver: 'none' }] }), m = s.match as unknown as PushMatch, r = s.sim.robots[0]; m.start();
  m.w.pieces.filter(b => !m.aside.has(b.body)).forEach((b, n) => m.w.put(b, [-1 + 0.15 * (n % 14), 3 + 0.15 * Math.floor(n / 14), 0.05])); m.sim.refresh(); if (to === 'loader') control(r)!.tongue(true);
  for (let i = 0; i < 210; i++) { driveRobot(r, i < 40 ? 0 : 13 * v, 0, 0); s.tick(); }
  const p = [r.pos[0] + v * half * Math.cos(r.yaw) - e.x, r.pos[1] + v * half * Math.sin(r.yaw) - e.y], out = { side: Math.abs(p[1] * Math.cos(way) - p[0] * Math.sin(way)) * 1000, gap: p[0] * e.dx + p[1] * e.dy, turned: Math.abs((((r.yaw - (nose ? way + Math.PI : way)) * 180) / Math.PI + 900) % 360 - 180) }; s.dispose(); return out;
}
describe('Push Back goal aligners', () => {
  test('the V catches a long goal that the small plates miss', () => { expect(drive(S_ROBOT, 'long', 2).side).toBeGreaterThan(40); expect(drive(fit(S_ROBOT, 'funnel'), 'long', 2).side).toBeLessThan(24); expect(drive(fit(C_ROBOT, 'funnel'), 'long', 2).side).toBeLessThan(28); });
  test.each(['long', 'upper'] as const)('the curved one brings the robot in line at the %s goal', to => { const e = drive(fit(S_ROBOT, 'bell'), to, 1); expect(e.side).toBeLessThan(5); expect(e.turned).toBeLessThan(2); expect(Math.abs(e.gap)).toBeLessThan(0.013); });
  test('the one for the foot does too, at a long goal', () => { const e = drive(fit(S_ROBOT, 'foot'), 'long', 0.9); expect(e.side).toBeLessThan(5); expect(e.turned).toBeLessThan(2.5); });
});
describe('the match loader aligner', () => {
  test('brings the robot in front of the loader, as close as before', () => { const c = fit(S_ROBOT, 'tubev'); for (const [side, turn, most] of [[1, 0, 13], [2, 0, 24], [0, 6, 10]]) { const e = drive(c, 'loader', side, turn); expect(e.side).toBeLessThan(most); expect(e.gap).toBeCloseTo(TUBE.out + 0.066, 2); } expect(drive(S_ROBOT, 'loader', 1).side).toBeGreaterThan(20); });
  test('stays below the top of the wall, which it would hook over', () => { const c = fit(S_ROBOT, 'tubev'), k = c.mechs!.length - 1, s = new Session(mj, { game: 'pushback', kind: 'practice', seed: 1, jitter: 0, skipAuton: true, entries: [{ config: c, alliance: 'red', x: 0, y: -0.8, heading: 90, driver: 'none' }] }); s.match.start(); for (let i = 0; i < 60; i++) s.tick(); expect(s.sim.robots[0].mechs[k].word).toBe('out'); expect(s.sim.data.xpos[s.sim.model.body(`r0_m${k}_plates`).id * 3 + 2]).toBeLessThan(0.23); s.dispose(); });
});
describe('every Push Back aligner', () => {
  test.each(TEAM_ROBOTS.map(c => [c.name, c] as const))('goes on %s at the end that scores, inside 18 in', (_n, base) => { for (const t of all) { const c = structuredClone(base), m = addMech(c, t), front = base.mechs!.some(q => q.type === 'pushback:cbot') || t.endsWith('tubev'); expect(aligner(t)).toBe(true); expect(m.at).toBe(front ? 'front' : 'back'); expect(problems(c)).toEqual([]); const [lo, hi] = startBox(c); expect(hi[0] - lo[0]).toBeLessThan(18.02 * IN); } });
  test.each(all)('%s has no button or motor, survives the network and leaves code alone', t => { const c = structuredClone(S_ROBOT), m = addMech(c, t), rt = { name: 'x', start: { x: 0, y: 0, heading: 0 }, steps: [] } as unknown as Routine; expect(Object.values(m.keys)).toEqual(['', '', '', '']); expect(m.motors).toEqual([]); expect(mechActs(m)).toEqual([]); expect(cleanRobot(JSON.parse(JSON.stringify(c))).mechs).toEqual(c.mechs); expect(robotTags(c)).toContain(t.endsWith('tubev') ? 'Loader aligner' : 'Goal aligner'); expect(exportCode(rt, c)).not.toMatch(/undefined|NaN/); });
  test('wings and hoods also start on their own side', () => { const c = structuredClone(S_ROBOT); c.mechs = mechsOf(c).slice(0, 1); expect(addMech(c, 'pushback:wing').at).toBe('left'); expect(addMech(c, 'pushback:hood').at).toBe('back'); });
});
