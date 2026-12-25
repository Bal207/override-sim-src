import { describe, expect, it } from 'vitest';
import { autonBonus, score, winCheck, winPoint, type ScoreInput } from '../src/core/scoring.ts';
import { GOALS, CUP_H, NEST, type Color } from '../src/core/field.ts';
type V3 = [number, number, number];
const up: V3 = [0, 0, 1], down: V3 = [0, 0, -1];
const base = (): ScoreInput => ({ kind: 'h2h', pins: [], cups: [], toggles: { W: 'Y', S: 'Y', E: 'Y', N: 'Y' }, midfield: { red: 0, blue: 0 } });
/** Alternating pin, cup, pin... Cups are 'g' (gray up) or 'c' (clear up). */
function stack(s: ScoreInput, goal: number, items: (`${Color}${Color}` | 'g' | 'c')[]) {
  const g = GOALS[goal]; let z = g.h - 0.00075 + NEST;
  for (const it of items) {
    if (it === 'g' || it === 'c') { z += NEST + CUP_H / 2; s.cups.push({ p: [g.x, g.y, z], axis: it === 'g' ? up : down }); z += CUP_H / 2 + NEST; }
    else s.pins.push({ p: [g.x, g.y, z], axis: up, top: it[0] as Color, bottom: it[1] as Color });
  }
  return s;
}
describe('manual v2.2 scoring', () => {
  it('matches the page 32 toggle table exactly', () => {
    for (const [t, red, blue] of [['Y', 15, 5], ['B', 15, 35], ['R', 45, 5]] as const) {
      const s = base(); s.toggles.W = t; // visible in the quadrant: 3 red, 1 blue, 3 yellow halves
      stack(s, 1, ['RY', 'g', 'BY', 'g', 'YR', 'g', 'RB']); stack(s, 2, ['YR', 'g', 'RY', 'g', 'YR']);
      expect(score(s)).toMatchObject({ red, blue });
    }
  });
  it('counts only visible halves', () => {
    // bottom pin: lower half hidden in goal, upper half inside the clear half -> visible. Next pin: lower half in gray -> hidden.
    const s = stack(base(), 2, ['RB', 'g', 'BR']);
    const g = score(s).goals[2];
    expect([g.red, g.blue]).toEqual([1, 1]);
    const t = stack(base(), 2, ['RB', 'c', 'BR']); // gray half down: first pin's top hidden, second pin fully visible
    expect([score(t).goals[2].red, score(t).goals[2].blue]).toEqual([1, 1]);
  });
  it('gives yellow to the toggle owner', () => {
    const s = stack(base(), 4, ['YY', 'g', 'YY']);
    expect(score(s)).toMatchObject({ red: 0, blue: 0 });
    s.toggles.S = 'B'; expect(score(s)).toMatchObject({ red: 0, blue: 20 });
  });
  it('gives midfield yellow to the side with more robots, but not in autonomous', () => {
    const s = stack(base(), 0, ['YY']); s.midfield = { red: 2, blue: 1 };
    expect(score(s)).toMatchObject({ red: 26, blue: 8 });
    expect(score(s, true)).toMatchObject({ red: 0, blue: 0 });
    s.midfield.blue = 2; expect(score(s)).toMatchObject({ red: 16, blue: 16 });
  });
  it('does not place a second pin sharing a cup half (SC2-2)', () => {
    const s = stack(base(), 2, ['RB', 'g', 'RR']);
    const top = s.pins[1]; s.pins.push({ p: [top.p[0], top.p[1], top.p[2] + 0.005], axis: up, top: 'R', bottom: 'R' });
    expect(score(s).goals[2].pins).toEqual([0]);
  });
  it('ignores pins standing in cups on the floor', () => {
    const s = base(); s.cups.push({ p: [0.5981, 0.5981, CUP_H / 2], axis: down }); s.pins.push({ p: [0.5981, 0.5981, CUP_H + NEST], axis: up, top: 'R', bottom: 'R' });
    expect(score(s).placedPins).toBe(0);
  });
  it('skills: colour must match the quadrant', () => {
    const s = stack(base(), 1, ['BY']); s.kind = 'skills-driver'; expect(score(s).red).toBe(0);
    const t = stack(base(), 5, ['BY']); t.kind = 'skills-driver'; expect(score(t).red).toBe(5);
    const y = stack(base(), 1, ['YR']); y.kind = 'skills-auton'; y.toggles.W = 'B'; expect(score(y).red).toBe(0); y.toggles.W = 'R'; expect(score(y).red).toBe(10);
  });
  it('autonomous bonus and win point', () => {
    expect(autonBonus(0, 0, { red: false, blue: false })).toEqual({ red: 6, blue: 6 });
    expect(autonBonus(30, 0, { red: true, blue: false })).toEqual({ red: 0, blue: 12 });
    expect(autonBonus(30, 0, { red: true, blue: true })).toEqual({ red: 0, blue: 0 });
    const s = base(); stack(s, 1, ['RY', 'g', 'RR', 'g', 'RR']); stack(s, 2, ['RY', 'g', 'RR']);
    expect(winPoint(score(s, true), 'red', false, false)).toBe(false); // 5 halves
    stack(s, 3, ['RY']); const r = score(s, true); expect(winPoint(r, 'red', false, false)).toBe(true); // 6 halves, 2 goals
    expect(winPoint(r, 'red', false, false, true)).toBe(false);
    expect(winCheck(r, 'red', true, false)).toEqual({ ok: false, halves: 6, needHalves: 6, goals: 2, needGoals: 2, wall: true, clean: true }); expect(winPoint(r, 'red', true, false)).toBe(false); expect(winPoint(r, 'red', false, true)).toBe(false);
  });
});
