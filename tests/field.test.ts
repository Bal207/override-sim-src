// The CAD guards in field.ts: a pin that sits right over a cup centre, and a field with no cups at all.
import { describe, expect, it, vi } from 'vitest';
const PINS = [{ p: [1, 1, 0.02], q: [1, 0, 0, 0], c: ['R', 'B'] }, { p: [0, 2, 0.02], q: [1, 0, 0, 0], c: ['R', 'Y'] }];
vi.mock('../src/core/layout.json', () => ({ default: { pins: PINS, cups: [{ p: [1, 1, 0.01], up: 'gray' }] } }));
describe('clearOfCups', () => {
  it('leaves a pin alone when it is right over a cup centre, and moves the others just off the rim', async () => {
    const { startLayout } = await import('../src/core/field.ts'); const { pins } = startLayout('h2h');
    expect(pins[0].p).toEqual([1, 1, 0.02]); // no NaN: there is nowhere to push to
    expect(pins[1].p[2]).toBeCloseTo(0.021, 6); expect(Math.hypot(pins[1].p[0] - 0, pins[1].p[1] - 2)).toBeCloseTo(0.004, 6);
  });
  it('does not throw when the field has no cups', async () => {
    vi.resetModules(); vi.doMock('../src/core/layout.json', () => ({ default: { pins: PINS, cups: [] } }));
    const { startLayout } = await import('../src/core/field.ts'); expect(startLayout('h2h').pins).toHaveLength(2);
  });
});
