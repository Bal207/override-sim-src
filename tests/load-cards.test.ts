// The load chooser without a browser: which halves each pick draws, and what buttons it offers.
import { describe, expect, it } from 'vitest';
import { loadPlan, loadShapes, type LoadPick } from '../src/ui/load-cards.ts';

const pick = (o: Partial<LoadPick> = {}): LoadPick => ({ item: 'both', color: 'R', flip: false, grayUp: true, ...o });
const shapesOf = (o: Partial<LoadPick> = {}) => loadShapes(pick(o)).map(s => [s.kind, s.half, s.color, s.dashed] as const);

describe('loadShapes', () => {
  it('puts the coloured pin half up until it is flipped', () => {
    expect(shapesOf({ item: 'pin', color: 'R' })).toEqual([['pin', 'lower', 'Y', false], ['pin', 'upper', 'R', false]]);
    expect(shapesOf({ item: 'pin', color: 'R', flip: true })).toEqual([['pin', 'lower', 'R', false], ['pin', 'upper', 'Y', false]]);
    expect(shapesOf({ item: 'pin', color: 'B' })).toEqual([['pin', 'lower', 'Y', false], ['pin', 'upper', 'B', false]]);
    expect(shapesOf({ item: 'pin', color: 'B', flip: true })).toEqual([['pin', 'lower', 'B', false], ['pin', 'upper', 'Y', false]]);
  });
  it('draws both halves of a yellow pin yellow, flipped or not', () => {
    for (const flip of [false, true]) expect(shapesOf({ item: 'pin', color: 'Y', flip })).toEqual([['pin', 'lower', 'Y', false], ['pin', 'upper', 'Y', false]]);
  });
  it("shows the unknown coloured half of 'any' as a dashed neutral outline", () => {
    expect(shapesOf({ item: 'pin', color: 'any' })).toEqual([['pin', 'lower', 'Y', false], ['pin', 'upper', 'any', true]]);
    expect(shapesOf({ item: 'pin', color: 'any', flip: true })).toEqual([['pin', 'lower', 'any', true], ['pin', 'upper', 'Y', false]]);
  });
  it('puts the gray cup half up or down as grayUp says', () => {
    expect(shapesOf({ item: 'cup', grayUp: true, color: 'R', flip: true })).toEqual([['cup', 'lower', 'clear', false], ['cup', 'upper', 'gray', false]]);
    expect(shapesOf({ item: 'cup', grayUp: false })).toEqual([['cup', 'lower', 'gray', false], ['cup', 'upper', 'clear', false]]);
  });
  it('stacks a pin on a cup for both, each keeping its own way up', () => {
    expect(shapesOf({ item: 'both', color: 'B', flip: true, grayUp: false })).toEqual([
      ['cup', 'lower', 'gray', false], ['cup', 'upper', 'clear', false], ['pin', 'lower', 'B', false], ['pin', 'upper', 'Y', false],
    ]);
  });
  it('leaves out the part that is not chosen and does not change the pick', () => {
    const p = Object.freeze(pick({ item: 'pin' }));
    expect(loadShapes(p).every(s => s.kind === 'pin')).toBe(true);
    expect(loadShapes({ ...p, item: 'cup' }).every(s => s.kind === 'cup')).toBe(true);
    expect(p).toEqual(pick({ item: 'pin' }));
  });
});

const left = { R: 2, B: 0, Y: 3, cups: 4 };

describe('loadPlan', () => {
  it('lists the three load cards with their short names and pressed state', () => {
    expect(loadPlan(pick({ item: 'both' }), left).cards).toEqual([
      { item: 'both', label: 'Cup and pin', pressed: true },
      { item: 'pin', label: 'Pin', pressed: false },
      { item: 'cup', label: 'Cup', pressed: false },
    ]);
    expect(loadPlan(pick({ item: 'cup' }), left).cards.map(c => c.pressed)).toEqual([false, false, true]);
    expect(loadPlan(pick({ item: 'pin' }), left).cards.map(c => c.pressed)).toEqual([false, true, false]);
  });
  it('shows the number of pins left for each colour and disables the empty ones', () => {
    expect(loadPlan(pick({ color: 'any' }), left).dots).toEqual([
      { color: 'any', label: 'Next pin', count: 5, pressed: true, disabled: false },
      { color: 'R', label: 'Red and yellow', count: 2, pressed: false, disabled: false },
      { color: 'B', label: 'Blue and yellow', count: 0, pressed: false, disabled: true },
      { color: 'Y', label: 'Yellow', count: 3, pressed: false, disabled: false },
    ]);
  });
  it('omits counts when stock is unknown, and disables every colour when nothing is left', () => {
    expect(loadPlan(pick(), undefined).dots.map(d => [d.count, d.disabled])).toEqual([[undefined, false], [undefined, false], [undefined, false], [undefined, false]]);
    expect(loadPlan(pick(), { R: 0, B: 0, Y: 0, cups: 2 }).dots.map(d => [d.count, d.disabled])).toEqual([[0, true], [0, true], [0, true], [0, true]]);
  });
  it('marks the chosen pin colour and hides the whole colour group for a cup load', () => {
    const plan = loadPlan(pick({ item: 'both', color: 'B' }), left);
    expect(plan.dots.map(d => d.pressed)).toEqual([false, false, true, false]);
    expect(plan.dotsHidden).toBe(false);
    expect(loadPlan(pick({ item: 'cup', color: 'B' }), left).dotsHidden).toBe(true);
    expect(loadPlan(pick({ item: 'pin' }), left).dotsHidden).toBe(false);
  });
  it('offers turn buttons only for parts in the load, each with a new pick and the old one untouched', () => {
    const p = Object.freeze(pick({ item: 'both', flip: false, grayUp: true })), plan = loadPlan(p, left);
    expect(plan.turns.map(t => [t.part, t.label])).toEqual([['pin', 'Turn pin over'], ['cup', 'Turn cup over']]);
    expect(plan.turns[0]!.next).toEqual({ ...p, flip: true });
    expect(plan.turns[0]!.next).not.toBe(p);
    expect(plan.turns[0]!.next).not.toBe(plan.turns[1]!.next);
    expect(plan.turns[1]!.next).toEqual({ ...p, grayUp: false });
    expect(p).toEqual({ item: 'both', color: 'R', flip: false, grayUp: true });
    expect(loadPlan(pick({ item: 'pin' }), left).turns.map(t => t.label)).toEqual(['Turn pin over']);
    expect(loadPlan(pick({ item: 'cup' }), left).turns.map(t => t.label)).toEqual(['Turn cup over']);
  });
});
