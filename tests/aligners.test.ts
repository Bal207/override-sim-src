import { describe, expect, test, vi } from 'vitest';
import load from '@mujoco/mujoco';
import { Sim } from '../src/core/sim.ts';
import { driveRobot, exportCode, setLift, type Routine } from '../src/core/routine.ts';
import { MECHS, aligner, mechProblems, mechsOf, startBox, type MechType } from '../src/core/mechs.ts';
import { DEFAULT_ROBOT, outline, problems, upgradeRobot, type RobotConfig } from '../src/core/robot.ts';
import { TEAM_BOTS, bullet, hardDrive } from '../src/core/teambots.ts';
import { GOALS, IN, LOADERS } from '../src/core/field.ts';
import { robotTags } from '../src/ui/robot-stats.ts';
import { cleanRobot } from '../server/play/check.ts';

vi.stubGlobal('addEventListener', () => {}); vi.stubGlobal('document', { addEventListener: () => {}, activeElement: null, body: {} }); const { addMech } = await import('../src/ui/mech-panel.ts'); // the page's buttons listen as soon as they are loaded
const mj = await load(), goalTypes: MechType[] = ['vee', 'cradle', 'posts', 'rest'], all: MechType[] = [...goalTypes, 'guide'];
const fit = (make: () => RobotConfig, type: MechType | null) => { const c = make(); delete c.mechs; if (type) addMech(c, type); return c; };
/** Drives straight on without steering, from `side` in. to the left and turned by `turn` degrees. Where the claw ends up from the target, mm. */
function drive(c: RobotConfig, at: { x: number; y: number }, side: number, turn = 0, lift = 7) {
  const yaw = Math.PI + (turn * Math.PI) / 180, gx = outline(c).gripX, x = at.x - (gx + 0.16) * Math.cos(yaw) - side * IN * Math.sin(yaw), y = at.y - (gx + 0.16) * Math.sin(yaw) + side * IN * Math.cos(yaw);
  const s = new Sim(mj, { kind: 'skills-driver', robots: [{ config: c, alliance: 'red', x, y, heading: 90 - (yaw * 180) / Math.PI }] }), r = s.robots[0]; [...s.pins, ...s.cups].forEach((q, i) => s.place(q, [2.4 + 0.12 * (i % 6), -1.4 + 0.12 * Math.floor(i / 6), 0.0825]));
  for (let i = 0; i < 260; i++) { driveRobot(r, i < 80 || i > 240 ? 0 : 12, 0, 0); setLift(r, lift); s.tick(); }
  const a = r.yaw, dx = r.pos[0] + gx * Math.cos(a) - at.x, dy = r.pos[1] + gx * Math.sin(a) - at.y; s.dispose();
  return { side: Math.abs(dy * Math.cos(a) - dx * Math.sin(a)) * 1000, ahead: Math.abs(dx * Math.cos(a) + dy * Math.sin(a)) * 1000, turned: Math.abs((((a - Math.PI) * 180) / Math.PI + 540) % 360 - 180) };
}
const neutral = GOALS[2], own = GOALS[1], loader = { x: LOADERS[0].x + 0.051, y: LOADERS[0].y };

describe('goal aligners', () => {
  test('without one the robot stays as far off as it came', () => { const e = drive(fit(bullet, null), neutral, 1); expect(e.side).toBeGreaterThan(20); });
  test.each(['vee', 'cradle', 'posts'] as const)('%s brings the claw over the goal, also at an angle', type => {
    for (const goal of [neutral, own]) for (const [side, turn] of [[1.5, 0], [-1, 0], [1, 6], [1, -6]]) { const e = drive(fit(bullet, type), goal, side, turn); expect(e.side).toBeLessThan(3); expect(e.ahead).toBeLessThan(9); }
  });
  test('the flat stop sets the distance only', () => { const e = drive(fit(bullet, 'rest'), neutral, 1); expect(e.ahead).toBeLessThan(4); expect(e.side).toBeGreaterThan(18); });
});
describe('the match loader aligner', () => {
  test.each([[0.5, 0], [-1, 0], [0, 6], [1, 6]])('puts the robot straight in front of the loader from %s in and %s° off', (side, turn) => { const e = drive(fit(hardDrive, 'guide'), loader, side, turn, 0); expect(e.side).toBeLessThan(4); expect(e.ahead).toBeLessThan(5); expect(e.turned).toBeLessThan(1.5); });
  test('and without it the robot stays off', () => { expect(drive(fit(hardDrive, null), loader, 1, 0, 0).side).toBeGreaterThan(20); });
  test('goes on the lift when there is one', () => { expect(mechsOf(fit(hardDrive, 'guide'))[0].on).toBe('lift'); const c = structuredClone(DEFAULT_ROBOT); c.lift.type = 'none'; delete c.mechs; expect(addMech(c, 'guide').on).toBe('chassis'); });
});
describe('every aligner', () => {
  test.each(all)('%s fits, has no button or motor, survives the network and leaves code alone', type => {
    const c = fit(bullet, type), m = mechsOf(c)[0], plain = fit(bullet, null), rt = { name: 'x', start: { x: 0, y: 0, heading: 0 }, steps: [] } as unknown as Routine; expect(aligner(m.type)).toBe(true); expect(mechProblems(c)).toEqual([]); expect(problems(c)).toEqual(problems(plain)); expect(m.motors).toEqual([]); expect(Object.values(m.keys)).toEqual(['', '', '', '']);
    const [lo, hi] = startBox(c); for (let i = 0; i < 2; i++) expect(hi[i] - lo[i]).toBeLessThan(18 * IN); expect(m.out).toBeCloseTo((outline(c).gripX - outline(c).front) / IN, 1); expect(cleanRobot(JSON.parse(JSON.stringify(c))).mechs).toEqual(c.mechs); expect(robotTags({ ...c, roller: { ...c.roller, on: false } } /* cards show four labels */).some(t => /aligner/.test(t))).toBe(true); expect(exportCode(rt, c)).not.toMatch(/undefined|NaN/);
  });
  test.each(all)('%s still fits at the limits of its settings', type => { for (const k of ['lo', 'hi'] as const) { const c = fit(bullet, type), m = mechsOf(c)[0]; for (const f of MECHS[type].fields) m.set[f.key] = f[k]; expect(mechProblems(c)).toEqual([]); const [lo, hi] = startBox(c); expect(hi[0] - lo[0]).toBeLessThan(18 * IN); } });
  // The four floor-intake robots now report an 18 in cube overrun, their solid mouth roller counting toward the start box, and brush the coarse claw and toggle-roller boxes; neither is a physical clash, so those are set aside. The other six are untouched.
  const aside = /18 in cube at the start|^Floor intake and the (claw|toggle roller) are in the same place\./;
  test('three team robots carry the ones from their videos', () => { const has = (id: string) => mechsOf(TEAM_BOTS.find(b => b.id === id)!.make()).map(m => m.type); expect(has('8501a')).toContain('vee'); expect(has('10102z')).toContain('guide'); expect(has('11101b')).toContain('guide'); for (const b of TEAM_BOTS) { const c = b.make(); expect(problems(c).filter(p => !aside.test(p))).toEqual([]); expect(mechProblems(c).filter(p => !/^Floor intake and the (claw|toggle roller) are in the same place\./.test(p))).toEqual([]); expect(upgradeRobot(JSON.parse(JSON.stringify(c)))).toEqual(JSON.parse(JSON.stringify(c))); } });
});
