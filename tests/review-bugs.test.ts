// Findings 7 and 15 of the code review in BUGS.md.
import { describe, expect, it } from 'vitest';
import { checkRoutine } from '../src/core/routine.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { unpackCad } from '../src/ui/cad.ts';

const start = { x: -60, y: -6, heading: 90 };

// ---------- 7. repeat/while condition respects whether a drive is running ----------
describe('review 7: repeat condition check', () => {
  const c = structuredClone(DEFAULT_ROBOT);
  it('flags a repeat condition that needs a drive when no drive is running', () => {
    const r = checkRoutine({ name: 'r', start, steps: [{ t: 'repeat', times: 2, on: { c: 'arrived' }, n: 1 }] }, c);
    expect(r.some(b => b.text.includes('no drive is running'))).toBe(true);
  });
  it('does not flag it when a non-waiting drive runs before the repeat', () => {
    const r = checkRoutine({ name: 'r', start, steps: [{ t: 'move', x: -30, y: -6, wait: false }, { t: 'repeat', times: 2, on: { c: 'arrived' }, n: 1 }, { t: 'wait', ms: 100 }] }, c);
    expect(r.some(b => b.text.includes('no drive is running'))).toBe(false);
  });
  it('does not flag it when the drive starts inside the repeat', () => {
    const r = checkRoutine({ name: 'r', start, steps: [{ t: 'repeat', times: 2, on: { c: 'arrived' }, n: 1 }, { t: 'move', x: -30, y: -6, wait: false }] }, c);
    expect(r.some(b => b.text.includes('no drive is running'))).toBe(false);
  });
});

// ---------- 15. unpackCad validates every entry before writing anything ----------
describe('review 15: unpackCad', () => {
  it('skips malformed entries instead of crashing or writing partial data', async () => {
    const bad = {
      'not-base64': { pos: '!!!not-base64!!!', col: '!!!' },
      'wrong-length': { pos: 'AAAA', col: 'AA' }, // 3 bytes, not a multiple of 4
      'col-mismatch': { pos: 'AAAA', col: 'A' },
    };
    await expect(unpackCad(bad)).resolves.toBeUndefined();
  });
});
