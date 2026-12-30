// What the column beside the routine says a step does.
import { describe, expect, it } from 'vitest';
import { effectOf, frameOf, tell } from '../src/ui/inspector.ts';
import type { Rehearsal, Status } from '../src/worker/protocol.ts';

const see = (at: number, red: number, lift: number, claw: boolean, held: number[]) => ({ at, status: { red, blue: 0, violations: [], robots: [{ lift, claw, wrist: 0, held }] } as unknown as Status });
/** Drives 20 in, then lowers the lift, then opens the claw: 5 points, 0.1 s after it is open. */
const run = { time: 3, every: 0.1, steps: [{ start: 0, end: 1 }, { start: 1, end: 2 }, { start: 2, end: 2.4 }, { start: 2.4, end: 2.4, skip: true }], path: Array.from({ length: 31 }, (_, i) => [Math.min(i, 10) * 2, 0, 90]), look: Array.from({ length: 16 }, (_, i) => { const t = i * 0.2; return see(+t.toFixed(1), t > 2.45 ? 5 : 0, t <= 1 ? 6 : t >= 2 ? 2 : 6 - (t - 1) * 4, t < 2.3, t < 2.3 ? [1] : []); }) } as unknown as Rehearsal;
const mine = (s: Status) => s.red;

describe('what a step does', () => {
  it('counts the points once, for the step that made them', () => { expect([0, 1, 2].map(i => effectOf(run, i, mine)!.points)).toEqual([0, 0, 5]); expect(effectOf(run, 2, mine)!.total).toBe(5); });
  it('says it in a sentence', () => { expect([0, 1, 2].map(i => tell(effectOf(run, i, mine)!))).toEqual(['Drives 20 in.', 'Lowers the lift to 2 in.', 'Opens the claw and lets go of a piece.']); });
  it('has nothing to say about a step that did not run', () => { expect(effectOf(run, 3, mine)).toBeNull(); expect(effectOf(run, 9, mine)).toBeNull(); });
  it('shows a square of the field around the way, inside the walls', () => { const [x, y, s] = frameOf([[-70, -70, 0], [-60, -70, 0]]); expect(s).toBe(66); expect([x - s / 2, y - s / 2]).toEqual([-76, -76]); });
});
