// The robots after well-known real ones of the Override season: legal, drivable with a V5 controller, and able in the physics to do what the real ones do.
import { afterEach, describe, expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { BIT, Rig } from './rig.ts';
import { EARLIER } from './mech-robots.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { aiProblem, mechsOf, newMech, startBox } from '../src/core/mechs.ts';
import { DEFAULT_ROBOT, liftKin, power, problems, upgradeRobot, type RobotConfig } from '../src/core/robot.ts';
import { BTN, Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';
import { duties } from '../src/ui/controls.ts';
import { defaults, revive, sectionOf } from '../src/ui/store.ts';
import { gameOf } from '../src/games/index.ts';
import { HOOKS_ONLY } from '../src/games/highstakes/robots.ts';
import { C_ROBOT, LEVER_ROBOT, RUIGUAN_ROBOT, SNAIL_ROBOT, S_ROBOT, THROUGH_ROBOT } from '../src/games/pushback/robots.ts';
const mj = await load(), rigs: Rig[] = [], shows: Session[] = [];
afterEach(() => { for (const g of rigs.splice(0)) g.end(); for (const s of shows.splice(0)) s.dispose(); });
const bot = (id: string) => [...TEAM_BOTS, ...EARLIER].find(b => b.id === id)!.make(), ids = TEAM_BOTS.map(b => b.id);
const drive = (id: string | RobotConfig, x: number, y = 0, antiTip = true) => { const s = new Session(mj, { kind: 'practice', bare: true, practice: 'driver', fieldCentric: true, antiTip, entries: [{ config: typeof id === 'string' ? bot(id) : id, alliance: 'red', x, y, heading: 90, driver: 'human' }] }); shows.push(s); s.match.start(); return s; };
const hold = (s: Session, ticks: number, forward: number, turn = 0, buttons = 0) => { let up = 1; for (let i = 0; i < ticks; i++) { s.pads[0] = { axes: [0, forward, turn, 0], buttons, face: 'robot' }; s.tick(); up = Math.min(up, s.sim.robots[0].mat[8]); } return (Math.acos(Math.min(1, up)) * 180) / Math.PI; };

describe.each(ids)('%s', id => {
  test('is legal, starts inside 18 in., survives saving, and every action has a button of its own', () => {
    const c = bot(id), [lo, hi] = startBox(c); expect(problems(c)).toEqual([]); expect(power(c).total).toBeLessThanOrEqual(88); for (let i = 0; i < 3; i++) expect((hi[i] - lo[i]) / IN).toBeLessThanOrEqual(18);
    expect(upgradeRobot(JSON.parse(JSON.stringify(c)))).toEqual(c);
    const does = duties(c); for (const [key, what] of Object.entries(does)) { expect(BTN).toHaveProperty(key); expect(what, key).toHaveLength(1); }
    for (const m of mechsOf(c)) for (const key of Object.values(m.keys)) if (key) expect(does, m.name).toHaveProperty(key);
  });
  test('drives, turns and lifts without leaning', () => {
    const s = drive(id, -1.2), r = s.sim.robots[0], x = r.pos[0]; let lean = hold(s, 100, 127); expect(r.pos[0] - x).toBeGreaterThan(0.6); lean = Math.max(lean, hold(s, 50, 0)); const h = r.heading; hold(s, 40, 0, 127); expect(Math.abs(((r.heading - h + 540) % 360) - 180)).toBeGreaterThan(50); hold(s, 40, 0);
    lean = Math.max(lean, hold(s, 220, 0, 0, BTN.R1)); expect(r.liftIn).toBeGreaterThan(liftKin(r.cfg).topIn * 0.95); for (let i = 0; i < 4; i++) lean = Math.max(lean, hold(s, 40, i % 2 ? 127 : -127)); expect(lean).toBeLessThan(5);
  });
});

/** It stands on the goal, upright. A cup goes over the pin that is there. */
const scored = (g: Rig, w: 'pin' | 'cup') => { const z = g.scored(w); expect(z.off).toBeLessThan(0.012); expect(z.up).toBeGreaterThan(0.99); expect(Math.abs(z.z - (w === 'pin' ? 0.002 : 0.087))).toBeLessThan(0.008); };
const bench = (id: string, w: 'pin' | 'cup') => { const g = new Rig(mj, bot(id)); rigs.push(g); if (w === 'cup') g.s.place(g.s.pins[1], [g.goal.x, g.goal.y, g.goal.h + 0.003]); g.put(w, g.goal.x + 0.5); g.go(0.2); return g; };
describe('takes a piece from the floor and puts it on a goal', () => {
  test.each(['8059y', '11101b', '471b'].flatMap(id => (['pin', 'cup'] as const).map(w => [id, w] as const)))('%s: %s', (id, w) => {
    const g = bench(id, w); if (id === '8059y') g.m().turnTo(g.m().m.rest); g.press('L1'); expect(g.go(3, 12, () => g.m().loaded().length > 0)).toBe(true); g.go(0.4); expect(g.m().word).toBe('holding');
    g.lift = w === 'pin' ? 5 : 9.5; g.go(1.2); expect(g.at(w).p[2]).toBeGreaterThan(0.19); g.align(); g.lift = w === 'pin' ? 1 : 3.6; g.go(1.3); /* some lifts swing forward on their way down */ g.align(); g.buttons = BIT.L2; g.go(0.05); g.go(0.5, -11); g.buttons = 0; g.go(1.2, -10); scored(g, w);
  });
  test.each(ids.filter(id => id !== '11101b').flatMap(id => (['pin', 'cup'] as const).map(w => [id, w] as const)))('%s, with its claw: %s', (id, w) => {
    const g = bench(id, w), grip = (shut: boolean, sec: number, v = 0) => { for (let i = 0; i < sec * 100; i++) { g.r.setClaw(shut); g.go(0.01, v); } }, gap = () => (g.at(w).p[0] - g.goal.x) / IN, line = () => { for (let i = 0; i < 300 && (Math.abs(gap()) > 0.08 || g.r.speed > 0.02); i++) grip(true, 0.01, Math.max(-12, Math.min(12, gap() * 5))); };
    grip(false, 0.6); const far = () => g.r.pos[0] - g.at(w).p[0], reach = g.r.kin.grip(0)[0]; for (let i = 0; i < 300 && far() > reach; i++) grip(false, 0.01, 10); grip(true, 0.8);
    g.lift = w === 'pin' ? 5 : 9.5; grip(true, 1.2); expect(g.at(w).p[2]).toBeGreaterThan(0.19); line(); g.lift = w === 'pin' ? 2.3 : 6.4; grip(true, 1); line(); grip(false, 0.6); grip(false, 1.2, -10); scored(g, w);
  });
});

describe('toggles', () => {
  test.each(ids)('%s turns one with its roller', id => { const s = drive(id, -1.3), a = s.sim.toggleColor('W'); hold(s, 70, -50); const seen = new Set([a]); for (let k = 0; k < 3; k++) { hold(s, 10, -50, 0, BTN.RIGHT); hold(s, 90, -50); seen.add(s.sim.toggleColor('W')); } expect(seen.size).toBeGreaterThan(1); });
  test.each([[70, 0], [90, -7], [127, 8]])('a bar without a motor turns one by one face with a push at stick %i, %i in. off its middle', (v, y) => {
    const c = bot('8059y'); c.roller.on = false; c.mechs = [...c.mechs!, newMech('bar', 2)]; c.drive.groups.forEach((g, i) => g.motors.push({ port: i ? 6 : -5, cartridge: 200, half: true, ratio: 1.665 })); /* 8059Y's own: 55 W of drive */ const s = drive(c, -1.45, y * IN, false /* the bar's own geometry: a real robot has no software aids */), deg = () => (s.sim.data.qpos[s.sim.toggles.W.q] * 180) / Math.PI; const seen = [s.sim.toggleColor('W')];
    for (let k = 1; k <= 3; k++) { hold(s, 90, -v); hold(s, 35, 50); hold(s, 170, 0); expect(Math.abs(deg() - 120 * k)).toBeLessThan(5); seen.push(s.sim.toggleColor('W')); } expect(new Set(seen).size).toBe(3);
  });
});

test.each(ids)('a computer player scores with %s', id => {
  const s = new Session(mj, { kind: 'h2h', seed: 1, entries: [{ config: bot(id), alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'none', ai: 'extreme' }] }); shows.push(s); s.match.start(); for (let i = 0; i < 4000; i++) { if (s.match.phase === 'pause') s.match.resume(); s.tick(); }
  expect(s.brains[0]!.done.places).toBeGreaterThan(1); expect(s.match.score().red).toBeGreaterThanOrEqual(30); expect(aiProblem(bot(id))?.includes('toggle') ?? false).toBe(false); expect(s.sim.robots[0].tipped).toBe(false);
});

test('new and saved lists get these robots once, behind what was there', () => {
  const names = TEAM_BOTS.map(b => b.name), fresh = defaults(); for (const n of names) expect(fresh.robots.map(r => r.name)).toContain(n);
  const mine = { ...structuredClone(DEFAULT_ROBOT), name: 'My own robot', massKg: 6.123 }, old = JSON.parse(JSON.stringify({ ...defaults(), robots: [mine], robot: 0 })) as Record<string, unknown>; delete old.offered;
  const got = revive(old); expect(got.robots[0]).toEqual(mine); expect(got.robot).toBe(0); expect(got.robots.slice(1).map(r => r.name)).toEqual(names);
  const less = JSON.parse(JSON.stringify(got)); less.robots.splice(1, 2); expect(revive(less).robots.map(r => r.name)).toEqual(['My own robot', ...names.slice(2)]);
});

test('untouched ready-made robots of earlier versions go, edited ones and everything that uses them stay whole', () => {
  const old = structuredClone(DEFAULT_ROBOT), mine = { ...structuredClone(old), massKg: 6.1, name: 'Mine' }, to = TEAM_BOTS[0].name;
  const save = (o: object) => JSON.parse(JSON.stringify({ ...defaults(), offered: [], ...o })), got = revive(save({ robots: [mine, old], robot: 1, aiRobots: [old.name, '', ''], others: [{ alliance: 'blue', robot: old.name, does: 'ai', name: '', start: { x: 60, y: 6, heading: 270 } }] }));
  expect(got.robots.map(r => r.name)).toEqual(['Mine', ...TEAM_BOTS.map(b => b.name)]); expect(got.robots[got.robot].name).toBe(to); expect(got.aiRobots[0]).toBe(to); expect(got.others[0].robot).toBe(to);
  const edited = { ...structuredClone(old), massKg: 6 }; expect(revive(save({ robots: [edited], robot: 0 })).robots[0]).toEqual(edited);
});
test('the same holds for the robots of the other games', () => {
  const old = [S_ROBOT, RUIGUAN_ROBOT, LEVER_ROBOT, C_ROBOT, SNAIL_ROBOT, THROUGH_ROBOT], push = { ...sectionOf('pushback'), robots: old, robot: 3, offered: old.map(r => `robot: ${r.name}`) }, mine = { ...structuredClone(HOOKS_ONLY), name: 'Mine' }, high = { ...sectionOf('highstakes'), robots: [HOOKS_ONLY, mine], robot: 0, offered: [] };
  const got = revive(JSON.parse(JSON.stringify({ ...defaults(), shelf: { pushback: push, highstakes: high } }))), p = got.shelf.pushback!, h = got.shelf.highstakes!;
  expect(p.robots.map(r => r.name)).toEqual(gameOf('pushback').robots.map(r => r.name)); expect(p.robots[p.robot].name).toBe('8889A 99%'); expect(h.robots.map(r => r.name)).toEqual(['Mine', ...gameOf('highstakes').robots.map(r => r.name)]); expect(h.robots[h.robot].name).toBe('11101B Getting There');
});
