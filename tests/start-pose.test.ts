// Where robots stand when a match begins: one that starts inside a goal is thrown metres into the air and lands on top of it.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import load, { type MainModule } from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT, DRIFT_ROBOT, driveGroups, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from '../src/core/presets.ts';
import { GOALS, IN } from '../src/core/field.ts';
import { STARTS, blocked } from '../src/core/start.ts';
import { defaults, makeSetup, setupProblem, turned, type Store } from '../src/ui/store.ts';
let mj: MainModule; beforeAll(async () => { mj = await load(); }); const open: Session[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
/** The match the page sends to its worker. */
const session = (s: Store) => { const u = makeSetup(s, null); expect(setupProblem(u)).toBeNull(); const q = new Session(mj, { kind: u.kind, seed: 1, objects: u.objects, skipAuton: u.skipAuton, entries: u.robots.map(r => ({ ...r, code: false, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading })) }); open.push(q); return q; };
const match = (o: Partial<Store>, robot: RobotConfig = DRIFT_ROBOT): Store => Object.assign(defaults(), { kind: 'h2h', quick: 'duel', level: 'hard', autonAi: true, robots: [structuredClone(robot)], ...o });
/** What the drift example of the Code tab leaves behind: a spot on a red goal. It is made for a floor without goals. */
const LEFT = { x: -48, y: -24, heading: 90 };

describe('start positions', () => {
  for (const alliance of ['red', 'blue'] as const) it(`the computer drives a ${alliance} robot whose saved start is on a goal, with its wheels on the floor`, () => {
    const s = session(match({ alliance, start: alliance === 'red' ? LEFT : turned(LEFT) })), r = s.sim.robots[0]; let high = 0, tilt = 1; s.match.start(); while (s.match.phase === 'auton') { s.tick(); high = Math.max(high, r.pos[2]); tilt = Math.min(tilt, r.mat[8]); }
    expect(high / IN).toBeLessThan(1); expect(tilt).toBeGreaterThan(0.98); expect(s.match.score(true)[alliance]).toBeGreaterThanOrEqual(20);
  }, 60_000);
  it('moves only a robot that cannot start where it is, away from a partner', () => {
    for (const start of [LEFT, { x: 0, y: 0, heading: 90 }, { x: 60, y: 6, heading: 270 }, { x: -60, y: -6, heading: 270 }]) for (const quick of ['duel', 'team'] as const) { const u = makeSetup(match({ start, quick }), null); expect(STARTS).toContainEqual(u.robots[0].start); expect(setupProblem(u)).toBeNull(); }
    const fine = { x: -58, y: -8, heading: 90 }; expect(makeSetup(match({ start: fine }), null).robots[0].start).toEqual(fine);
    const own = match({ start: LEFT, quick: '', others: [{ alliance: 'red', does: 'still', name: '', start: STARTS[0] }] }); expect(makeSetup(own, null).robots[0].start).toEqual(STARTS[1]);
  });
  it('refuses a start inside something when nobody but you decides about it', () => {
    const s = Object.assign(defaults(), { start: LEFT }); expect(setupProblem(makeSetup(s, null))).toMatch(/inside a goal at -48, -24/); s.bare = true; expect(setupProblem(makeSetup(s, null))).toBeNull();
    expect(setupProblem(makeSetup(match({ quick: '', autonAi: false, others: [{ alliance: 'blue', does: 'still', name: '', start: { x: 0, y: 0, heading: 0 } }] }), null))).toMatch(/^Robot 2 starts inside a goal/);
  });
  it('the usual places are free for every ready-made robot', () => { for (const c of [...PRESETS.map(p => p.make()), DRIFT_ROBOT, ...(['mecanum', 'tank6', 'tank8', 'h', 'kiwi', 'x6'] as const).map(p => ({ ...structuredClone(DEFAULT_ROBOT), drive: { ...DEFAULT_ROBOT.drive, preset: p, groups: driveGroups(p) } }))]) for (const p of STARTS) expect(blocked(p, c), c.name).toBeNull(); });
});

describe('a robot in trouble', () => {
  it('does not tip itself over by lowering the lift on a piece', () => {
    const s = session(match({ level: 'medium' }, PRESETS.find(p => p.id === 'fork')!.make())), r = s.sim.robots[0]; let tilt = 1; s.match.start(); while (s.match.phase === 'auton') { s.tick(); tilt = Math.min(tilt, r.mat[8]); } expect((Math.acos(tilt) * 180) / Math.PI).toBeLessThan(10);
  }, 60_000);
  it('rocks itself off a goal that holds its wheels in the air', () => {
    for (const [dx, dy, heading] of [[2, 0, 90], [3, 3, 0]]) {
      const s = session(match({})), r = s.sim.robots[0], q = s.sim.data.qpos, g = GOALS[1], a = ((90 - heading) * Math.PI) / 360; for (const p of s.sim.pins) { const at = s.sim.state(p).p; if (Math.hypot(at[0] - g.x, at[1] - g.y) < 0.05) s.sim.place(p, [0, 2.6, 0.0825]); }
      q.set([g.x + dx * IN, g.y + dy * IN, 0.075, Math.cos(a), 0, 0, Math.sin(a)], r.q); s.sim.mj.mj_forward(s.sim.model, s.sim.data); s.match.start(); for (let i = 0; i < 1000; i++) s.tick(); expect(r.pos[2]).toBeLessThan(0.01); expect(r.mat[8]).toBeGreaterThan(0.99);
    }
  }, 60_000);
});
