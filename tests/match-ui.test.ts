import { expect, test } from 'vitest';
import { computerBot } from '../src/games/index.ts';
import { defaults, makeSetup, otherRobots, revive, setupProblem } from '../src/ui/store.ts';

test('settings saved before the computer players existed still give the same match', () => {
  const { quick, level, aiRobots, skipAuton, keys, ...old } = defaults(); void [quick, level, aiRobots, skipAuton, keys];
  old.kind = 'h2h'; old.others = [{ alliance: 'blue', does: 'still', name: '', start: { x: 60, y: 6, heading: 270 } }];
  const s = revive(JSON.parse(JSON.stringify(old))), u = makeSetup(s, null);
  expect(s.others).toEqual(old.others); expect(u.skipAuton).toBe(false); expect(u.robots).toHaveLength(2); expect(u.robots[1]).toMatchObject({ driver: 'none', start: { x: 60, y: 6, heading: 270 } }); expect(u.robots[1].ai).toBeUndefined();
});
test('ready-made matches put everyone on the right side, apart from each other', () => {
  for (const alliance of ['red', 'blue'] as const) for (const quick of ['duel', 'team'] as const) for (const at of [{ x: -60, y: -6, heading: 90 }, { x: -6, y: -60, heading: 0 }]) for (const useRoutine of [false, true]) {
    const s = defaults(); Object.assign(s, { kind: 'h2h', quick, level: 'hard', alliance, useRoutine, skipAuton: true, start: alliance === 'red' ? at : { x: -at.x, y: -at.y, heading: at.heading + 180 } });
    const u = makeSetup(s, null); expect(setupProblem(u)).toBeNull(); expect(u.robots.map(r => r.alliance === alliance)).toEqual(quick === 'duel' ? [true, false] : [true, true, false, false]); expect(u.robots.slice(1).every(r => r.ai === 'hard' && r.config.name === computerBot('override').name)).toBe(true); expect(u.robots[0].ai).toBeUndefined();
    expect(u.skipAuton).toBe(!useRoutine); // a routine you chose is always run
  }
});
test('the computer can drive your robot in autonomous, unless a routine does or it is skipped', () => {
  const s = defaults(); Object.assign(s, { kind: 'h2h', quick: 'duel', level: 'hard', autonAi: true }); expect(makeSetup(s, null).robots.map(r => [r.autonAi, r.ai])).toEqual([['hard', undefined], [undefined, 'hard']]);
  for (const x of [{ skipAuton: true }, { useRoutine: true }, { kind: 'practice' as const }, { control: 'code' as const }]) expect(makeSetup({ ...s, ...x }, null).robots[0].autonAi).toBeNull(); expect(makeSetup(s, null, true).robots[0].autonAi).toBeNull();
});
test('online choices survive saving, and broken ones become the usual', () => { const s = defaults(); s.net.auton = false; s.net.plan = 'still'; expect(revive(JSON.parse(JSON.stringify(s))).net).toMatchObject({ auton: false, plan: 'still' }); expect(revive({ net: { name: 'x', plan: 'evil' } }).net).toMatchObject({ auton: true, plan: 'computer' }); });
test('robots set up by hand are kept while a ready-made match is chosen, and test series leave the computer out', () => {
  const s = defaults(); s.kind = 'h2h'; s.others = [{ alliance: 'blue', does: 'ai', level: 'easy', name: '', start: { x: 60, y: 6, heading: 270 } }]; expect(makeSetup(s, null).robots[1].ai).toBe('easy'); expect(makeSetup(s, null, true).robots).toHaveLength(1);
  s.quick = 'team'; expect(otherRobots(s)).toHaveLength(3); s.kind = 'practice'; expect(otherRobots(s)).toBe(s.others);
});
