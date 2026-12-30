// The numbers behind the small map of starting places. The map itself is tried in tests/robot-picker-browser.test.ts.
import { describe, expect, it } from 'vitest';
import { headingTo, snapPose } from '../src/ui/start-map.ts';

describe('starting places on the map', () => {
  it('snaps to half inches and 5 degrees, or finer', () => { expect(snapPose({ x: 10.3, y: -4.76, heading: 92 }, false)).toEqual({ x: 10.5, y: -5, heading: 90 }); expect(snapPose({ x: 10.34, y: -4.76, heading: 92.4 }, true)).toEqual({ x: 10.3, y: -4.8, heading: 92 }); });
  it('stays on the field and within one turn', () => { expect(snapPose({ x: 90, y: -90, heading: 359 }, false)).toEqual({ x: 63.5, y: -63.5, heading: 0 }); expect(snapPose({ x: 0, y: -0.1, heading: -90 }, false)).toEqual({ x: 0, y: 0, heading: 270 }); });
  it('turns towards the handle, north being 0', () => { const at = { x: 10, y: 10 }; expect([headingTo(at, 10, 20), headingTo(at, 20, 10), headingTo(at, 10, 0), headingTo(at, 0, 10)]).toEqual([0, 90, 180, 270]); });
});
