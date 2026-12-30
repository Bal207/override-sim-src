// The Push Back robots that teams really ran: every one takes blocks in, stores and scores them in the physics, and can be driven with a V5 controller.
import load from '@mujoco/mujoco';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { IN } from '../src/core/field.ts';
import { BTN } from '../src/core/session.ts';
import { mechKeys, mechsOf } from '../src/core/mechs.ts';
import { problems, upgradeRobot, type RobotConfig } from '../src/core/robot.ts';
import { driveRobot } from '../src/core/routine.ts';
import { Session } from '../src/core/session.ts';
import { abilities, control, type GoalKind } from '../src/games/pushback/abilities.ts';
import { GOALS, LOADERS, TUBE, goalEnd } from '../src/games/pushback/facts.ts';
import type { PushMatch } from '../src/games/pushback/match.ts';
import { BOTS, THROUGH_ROBOT } from '../src/games/pushback/robots.ts';
import { BUTTONS, duties, jobs } from '../src/ui/controls.ts';

let mj: Awaited<ReturnType<typeof load>>; beforeAll(async () => { mj = await load(); });
const open: Session[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
/** One robot, metres and compass degrees, with every loose block out of the way unless `keep`. */
function put(config: RobotConfig, x: number, y: number, heading: number, keep = false) {
  const s = new Session(mj, { game: 'pushback', kind: 'practice', seed: 1, jitter: 0, skipAuton: true, entries: [{ config: structuredClone(config), alliance: 'red', x, y, heading, driver: 'none' }] }); open.push(s);
  const m = s.match as unknown as PushMatch, r = s.sim.robots[0], c = control(r)!, loose = m.w.pieces.filter(b => !m.aside.has(b.body)); m.start();
  if (!keep) { loose.forEach((b, n) => m.w.put(b, [-1 + 0.15 * (n % 14), 3 + 0.15 * Math.floor(n / 14), 0.05])); m.sim.refresh(); }
  /** drives at `v` in/s and holds its heading */ const run = (sec: number, v = 0) => { for (let i = 0; i < sec * 100; i++) { const off = ((((90 - (r.yaw * 180) / Math.PI - heading) % 360) + 540) % 360) - 180; driveRobot(r, v, 0, -4 * off); s.tick(); } };
  /** a place in the robot's frame */ const at = (u: number, v: number): [number, number] => [r.pos[0] + Math.cos(r.yaw) * u - Math.sin(r.yaw) * v, r.pos[1] + Math.sin(r.yaw) * u + Math.cos(r.yaw) * v];
  return { s, m, r, c, run, at, loose };
}
/** Lays `n` blocks in front and drives over them. */
function fill(k: ReturnType<typeof put>, n: number) { k.loose.slice(0, n).forEach((b, i) => k.m.w.put(b, [...k.at(0.32 + i * 0.09, 0), 0.0415])); k.m.sim.refresh(); k.c.intake(true); k.run(0.35 + n * 0.19, 20); k.run(0.6); k.c.stop(); }

describe.each(BOTS.map(b => [b.name, b] as const))('%s', (_name, bot) => {
  const A = abilities(bot)!;
  it('is legal, and older saved robots still load', () => { expect(problems(bot)).toEqual([]); expect(upgradeRobot(JSON.parse(JSON.stringify(bot)))).toEqual(bot); expect(upgradeRobot(JSON.parse(JSON.stringify(THROUGH_ROBOT)))).toEqual(THROUGH_ROBOT); });
  it('has every action on its own button of a V5 controller, and in the list under Controls', () => {
    const all = mechsOf(bot).flatMap(m => mechKeys(m).map(([k, does]) => ({ key: m.keys[k], does: `${m.name}: ${does}` })));
    for (const a of all) expect(BUTTONS as string[], a.does).toContain(a.key); expect(new Set(all.map(a => a.key)).size).toBe(all.length);
    for (const type of ['tongue', 'wing']) expect(mechsOf(bot).some(m => m.type === `pushback:${type}`)).toBe(true);
    const listed = jobs(bot, 'vex', 'builtin', true).filter(j => j.group === 'Robot'); expect(listed.map(j => j.t).sort()).toEqual(all.map(a => a.key).sort()); expect(Object.values(duties(bot)).every(l => l!.length === 1)).toBe(true);
  });
  it('starts a match with its preload inside', () => { const s = new Session(mj, { game: 'pushback', kind: 'h2h', seed: 1, jitter: 0, skipAuton: true, entries: [{ config: structuredClone(bot), alliance: 'red', x: -45.4 * IN, y: 12 * IN, heading: 0, driver: 'none' }] }); open.push(s); (s.match as unknown as PushMatch).start(); for (let i = 0; i < 50; i++) s.tick(); expect(control(s.sim.robots[0])!.loaded().length).toBe(1); });
  it('answers the buttons of a driver', () => {
    const s = new Session(mj, { game: 'pushback', kind: 'practice', seed: 1, jitter: 0, skipAuton: true, entries: [{ config: structuredClone(bot), alliance: 'red', x: -0.96, y: -0.15, heading: 90, driver: 'human' }] }); open.push(s); (s.match as unknown as PushMatch).start(); const r = s.sim.robots[0];
    const hold = (b: number, n: number) => { for (let i = 0; i < n; i++) { s.pads[0] = { axes: [0, 0, 0, 0], buttons: b }; s.tick(); } }, word = (type: string) => r.mechs.find(k => k.m.type.endsWith(type))!.word, seen: string[] = [], main = bot.mechs![0].type;
    hold(0, 5); hold(BTN.R1, 5); hold(0, 5); expect(word(main)).toContain('taking in'); hold(BTN.R1, 5); hold(0, 5); expect(word(main)).toContain('stopped');
    hold(BTN.RIGHT, 5); hold(0, 60); expect(word('tongue')).toBe('down'); // first, because folded up it is in the way of the snail
    for (const b of [BTN.L1, ...(A.score.some(w => w.goal === 'upper') ? [BTN.L2] : []), BTN.R2]) { hold(b, 3); seen.push(word(main).split(',')[0]); hold(0, 3); expect(word(main)).toContain('stopped'); } expect(new Set(seen).size).toBe(A.score.length);
    const wing = word('wing'); hold(BTN.LEFT, 5); hold(0, 5); expect(word('wing')).not.toBe(wing); if (bot.mechs!.some(m => m.type.endsWith('hood'))) { hold(BTN.X, 5); hold(0, 5); expect(word('hood')).toBe('open'); }
  });
  it('fills up from the floor', () => { const k = put(bot, -0.6, -0.5, 90); fill(k, A.cap); expect(k.c.loaded().length).toBeGreaterThanOrEqual(A.cap - 1); });
  it('empties a loader through its tongue', () => {
    const L = LOADERS[1], half = (bot.frame.lengthIn * IN) / 2, k = put(bot, L.x + TUBE.out + half + 0.27, L.y, 270, true); k.c.tongue(true); k.run(0.5); k.c.intake(true); k.run(3.2, 14);
    expect(k.r.pos[0] - half - L.x - TUBE.out).toBeCloseTo(A.load.gap, 2); expect(k.m.w.tubes(k.m.aside)[1].length).toBe(Math.max(0, 7 - A.cap)); expect(k.c.loaded().length).toBeGreaterThanOrEqual(5); // six in the loader and the preload
  });
  it.each(A.score.map(w => [w.goal, w] as const))('scores in the %s goal', (goal: GoalKind, w) => {
    const g = GOALS[goal === 'long' ? 1 : goal === 'upper' ? 2 : 3], e = goalEnd(g, -1), half = (bot.frame.lengthIn * IN) / 2, out = (Math.atan2(e.dx, e.dy) * 180) / Math.PI, k = put(bot, -0.6, -0.5, 90); fill(k, 5); const n = k.c.loaded().length; expect(n).toBeGreaterThanOrEqual(4);
    // Carried there by hand with everything it holds, then it drives up by itself.
    const d = half + 0.18, held = k.c.loaded(), R0 = k.r.yaw, o = [...k.r.pos], yaw = (Math.PI / 180) * (90 - (w.front ? out + 180 : out)), to = [e.x + e.dx * d, e.y + e.dy * d], q = k.m.sim.data.qpos, turn = yaw - R0, C = Math.cos(turn), S = Math.sin(turn);
    for (const b of k.m.w.pieces.filter(p => held.includes(p.body))) { const x = q[b.q] - o[0], y = q[b.q + 1] - o[1]; k.m.w.put(b, [to[0] + x * C - y * S, to[1] + x * S + y * C, q[b.q + 2]], yaw); }
    q[k.r.q] = to[0]; q[k.r.q + 1] = to[1]; q[k.r.q + 3] = Math.cos(yaw / 2); q[k.r.q + 4] = q[k.r.q + 5] = 0; q[k.r.q + 6] = Math.sin(yaw / 2); k.m.sim.data.qvel.fill(0); k.m.sim.refresh();
    const go = (sec: number, v: number) => { for (let i = 0; i < sec * 100; i++) { driveRobot(k.r, v, 0, 0); k.s.tick(); } }, v = w.front ? 1 : -1;
    if (w.tongue) k.c.tongue(true); go(0.5, 0); go(1.4, 12 * v); expect((k.r.pos[0] - e.x) * e.dx + (k.r.pos[1] - e.y) * e.dy - half).toBeCloseTo(w.off, 1); k.c.score(goal); go(5, 6 * v); k.c.stop(); go(0.5, -14 * v);
    expect(k.m.w.inGoals().filter(x => x?.goal === g.id).length).toBeGreaterThanOrEqual(n - 1);
  });
  it('drags blocks out of a long goal with its wing', () => {
    const g = GOALS[1], w = A.wing!, k = put(bot, -0.02, g.y + w.across, 270), l = k.loose.slice(0, 5); l.forEach((b, i) => k.m.w.put(b, [g.x - 0.22 - i * 0.083, g.y, g.z], 0)); k.m.sim.refresh();
    const left = () => k.m.w.inGoals().filter(x => x?.goal === 1).length; k.c.wing(false); k.run(0.5); expect(left()).toBe(5); k.c.wing(true); k.run(0.4); k.run(2.6, 16); expect(left()).toBeLessThanOrEqual(1);
  });
});
it('the lever bot and the C bot have no way into the upper center goal', () => { expect(BOTS.filter(b => !abilities(b)!.score.some(w => w.goal === 'upper')).map(b => b.name)).toEqual(['Lever bot', 'C bot']); });
