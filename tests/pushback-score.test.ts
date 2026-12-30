import { expect, test } from 'vitest';
import { BLOCK, GOALS, LOADERS, layout, type BlockColor, type GoalId } from '../src/games/pushback/facts.ts';
import { autonBonus, goals, lies, score, skillsScore, winPoint, type Scored } from '../src/games/pushback/scoring.ts';

const put = (goal: GoalId, s: string, zone = '', outer = zone): Scored[] => [...s].map((c, i) => ({ goal, color: c as BlockColor, zone: goal > 1 || zone[i] === 'x', outer: goal > 1 || outer[i] === 'x' }));
test('blocks: 88 in all, 44 of each colour, placed as in figures A-5 to A-9', () => {
  const l = layout('h2h'); expect(l.length).toBe(88); for (const c of ['R', 'B'] as const) { const m = l.filter(b => b.color === c); expect([m.length, m.filter(b => b.role === 'preload').length, m.filter(b => b.role === 'load').length, m.filter(b => b.loader !== undefined).length]).toEqual([44, 2, 12, 12]); }
  const s = layout('skills-auton'); expect([s.length, s.filter(b => b.loader !== undefined).length, s.filter(b => !b.role && b.loader === undefined).length, s.filter(b => b.role === 'load').length]).toEqual([61, 24, 36, 0]);
  for (const k of LOADERS) expect(l.filter(b => b.loader === k.id).length).toBe(6);
});
test('points: 3 a block, 10, 8 and 6 for the zones, 8 and 30 for parking', () => {
  const l = [...put(0, 'RRRB', 'xx.x'), ...put(1, 'BB', '..'), ...put(2, 'RBB'), ...put(3, 'RB')], s = score(l, { red: 1, blue: 2 });
  expect(s.red).toEqual({ blocks: 15, bonus: 10, park: 8, total: 33 }); expect(s.blue).toEqual({ blocks: 18, bonus: 8, park: 30, total: 56 }); // long zone 2 to 1 for red; blue's two blocks on the other one are outside of it; lower goal tied
  expect(goals(l).map(g => g.by)).toEqual(['red', null, 'blue', null]);
});
test('autonomous bonus: SC5 and GG13', () => {
  const ok = { red: false, blue: false }; expect(autonBonus(9, 6, ok)).toEqual({ red: 10, blue: 0 }); expect(autonBonus(0, 0, ok)).toEqual({ red: 5, blue: 5 });
  expect(autonBonus(30, 0, { red: true, blue: false })).toEqual({ red: 0, blue: 10 }); expect(autonBonus(30, 0, { red: true, blue: true })).toEqual({ red: 0, blue: 0 });
});
test('win point: SC6 with 7 blocks, 3 goals and 3 blocks out of the loaders', () => {
  const seven = [...put(0, 'RRR'), ...put(2, 'RRR'), ...put(3, 'RB')], q = { taken: 3, clear: true, clean: true };
  expect(winPoint([...seven, ...put(0, 'B')], 'red', { ...q }).ok).toBe(true); expect(winPoint(seven.slice(1), 'red', q).ok).toBe(false); expect(winPoint([...put(0, 'RRRR'), ...put(2, 'RRRR')], 'red', q).ok).toBe(false);
  for (const bad of [{ taken: 2 }, { clear: false }, { clean: false }]) expect(winPoint([...seven, ...put(3, 'R')], 'red', { ...q, ...bad }).ok).toBe(false);
  const ten = [...put(0, 'RRRRR'), ...put(2, 'RRR'), ...put(3, 'RR')]; expect(winPoint(ten, 'red', q).worlds).toBe(true); expect(winPoint([...ten.slice(0, 9), ...put(1, 'R')], 'red', q).worlds).toBe(false);
});
test('skills: RSC2', () => {
  expect(skillsScore({ scored: [...put(0, 'RRRB', 'xxx.', 'xxx.'), ...put(1, 'BBBB', 'xx..', 'xxxx'), ...put(2, 'RRRRRRR'), ...put(3, 'RRRRRRB')], parks: 1, loaders: 2, parked: true })).toEqual({ blocks: 22, zones: 20, parks: 5, loaders: 10, park: 15, total: 72 });
  expect(goals(put(0, 'RRB', 'xxx', 'xxx'))[0].filled).toBe(false); expect(goals(put(2, 'RRRRRR'))[2].filled).toBe(false);
});
const yaw = (a: number) => [Math.cos(a), -Math.sin(a), 0, Math.sin(a), Math.cos(a), 0, 0, 0, 1];
test('SC2: a block counts when it touches the inside of the plastic', () => {
  for (const g of GOALS) for (const u of [0, 0.1, -g.half + 0.05, g.half + 0.01]) { const l = lies([g.x + u * Math.cos(g.a), g.y + u * Math.sin(g.a), g.z], yaw(g.a)); expect(l?.goal.id, `${g.name} ${u}`).toBe(g.id); }
  const far = GOALS[0], at = (u: number, z = far.z) => lies([u, far.y, z], yaw(0));
  expect(at(far.half + BLOCK / 2 + 0.002)).toBeNull(); expect(at(0, far.z + 0.12)).toBeNull(); expect(at(0, far.z + 0.006)).toBeNull(); expect(lies([0, far.y, BLOCK / 2], yaw(0))).toBeNull(); // hanging out, on top, not touching, on the floor
  expect(at(0)!.zone).toBe(true); expect(at(0.109)!.zone).toBe(true); expect(at(0.111)!.zone).toBe(false); expect(at(0.111)!.outer).toBe(true); expect(at(0.13)!.outer).toBe(false); // SC3a: 150 mm from the middle to the inner edge of the tape
});
