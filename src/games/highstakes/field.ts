// The High Stakes field, from the game manual version 4.0 (April 2, 2025) and VEX's CAD of the whole field (276-8868-000 of
// 2024-09-16). Behind each number stands the manual page (A-7) or "CAD" for a measurement; tools/export_highstakes.py makes the
// drawn model from the same file. Numbers marked ESTIMATE are in neither; next to them is where they come from.
import { HALF, IN, WALL_H, isSkills, type Alliance, type MatchKind } from '../../core/field.ts';

export const MANUAL = { version: '4.0', date: '2025-04-02', url: 'https://content.vexrobotics.com/docs/2024-2025/v5rc-high-stakes/V5RC-HighStakes-4.0.pdf' };
export type Ring = 'R' | 'B';
export const colorOf = (a: Alliance): Ring => (a === 'red' ? 'R' : 'B');
/** Inches from the corner at the lower left, as the drawings count, to metres from the middle. */
const at = (v: number) => (v - 70.2) * IN;

// ---------- pieces ----------
export const RING = { /** middle of the hole to middle of the tube: 7 in outside, 3 in hole (A-20) */ R: 2.5 * IN, /** half of the 2 in tube (A-20) */ r: 1 * IN, /** kilograms: 0.25 lb, give or take 0.075 (T10d). The CAD has 122 cm3 of plastic, which fits polyethylene */ kg: 0.1134 };
export const GOAL = {
  /** half of the 10 in across flats (A-21) */ flat: 5 * IN, /** middle to a rounded corner (CAD). Two corners point along x: the flat sides face the audience and the far wall (T10g) */ corner: 5.45 * IN, /** height of the rim (A-21) */ rim: 1.75 * IN, /** where the lowest ring lies (A-21) */ floor: 1.18 * IN, /** half of the 7.5 in plate inside the rim (A-21) */ inner: 3.75 * IN, /** the whole goal (A-21) */ h: 14.5 * IN, /** underside of the flexible top: 1.18 + 11.81 (A-21) */ cap: 12.99 * IN, /** ball shape of the underside (A-21) */ ball: 10.5 * IN,
  /** kilograms: 2 lb, give or take 0.075 (T10e) */ kg: 0.907, /** Height of the centre of mass, and the inertia about it, from the CAD volumes: the 66 cm3 plate of steel (it is drawn as metal in figure MG-1), the 391 cm3 of plastic at the 1 g/cm3 that is left of the 2 lb */ com: 0.0458, side: 0.0072, spin: 0.0063,
};
/** Radius of the pipe of every stake: PVC of 1/2 in, 0.84 in outside. */ export const PIPE = 0.42 * IN;
/** Radius of the flexible top (A-21). */ export const CAP = 1.78 * IN;
/** The number of rings a stake can hold (SC3). */
export const MAX = { goal: 6, neutral: 6, alliance: 2, high: 1 } as const;
export type StakeKind = keyof typeof MAX;
/** Five mobile goals (CAD, and so drawn on A-7: four of them stand 23.00 in, not a whole tile, from the Autonomous Line. The 46.64 there belongs to the rings.) */
export const GOALS_AT = [[-23, -23.54], [-23, 23.54], [23, -23.54], [23, 23.54], [0, -47.13]].map(([x, y]) => ({ x: x * IN, y: y * IN }));
const SKILLS_GOALS = [[23.08, 46.64], [23.08, 93.77], [117.33, 70.2], [129.11, 46.64], [129.11, 93.77]].map(([x, y]) => ({ x: at(x), y: at(y) }));

// ---------- fixed stakes ----------
/** Distance of the wall stakes from the wall (CAD). */ export const STAKE_IN = 1.01 * IN;
export interface FixedStake { kind: Exclude<StakeKind, 'goal'>; own: Alliance | null; name: string; x: number; y: number; /** where the lowest ring lies */ floor: number; /** underside of the flexible top */ cap: number; top: number }
const S = HALF - STAKE_IN;
/** Where the middle lines of the rungs meet, from the middle of the field (CAD). */
export const POST = 23.82 * IN; /** What a ring on the High Stake lies on: the top rungs. */ export const LADDER_TOP = 46.16 * IN;
export const FIXED: FixedStake[] = [
  { kind: 'alliance', own: 'red', name: 'Red Wall Stake', x: -S, y: 0, floor: WALL_H, cap: WALL_H + 3.68 * IN, top: 16.72 * IN }, { kind: 'alliance', own: 'blue', name: 'Blue Wall Stake', x: S, y: 0, floor: WALL_H, cap: WALL_H + 3.68 * IN, top: 16.72 * IN }, // A-22
  { kind: 'neutral', own: null, name: 'Near Wall Stake', x: 0, y: -S, floor: WALL_H, cap: WALL_H + 12.05 * IN, top: 25.09 * IN }, { kind: 'neutral', own: null, name: 'Far Wall Stake', x: 0, y: S, floor: WALL_H, cap: WALL_H + 12.05 * IN, top: 25.09 * IN }, // A-22
  { kind: 'high', own: null, name: 'High Stake', x: 0, y: -23.66 * IN, floor: LADDER_TOP, cap: 48.39 * IN, top: 49.89 * IN }, // A-23 and CAD, on the post nearest to the audience
];
export const GOAL_NAME = (i: number) => `Goal ${i + 1}`;

// ---------- ladder ----------
/** Tops of the three rungs, which are the minimum heights of the levels above them, and their undersides (A-24, SC7). */
export const RUNGS = [18.16, 32.16, 46.16].map(v => v * IN), RUNGS_LOW = [16.13, 30.13, 44.13].map(v => v * IN);
/** Half the thickness of a rung, half its length, and the radius of a post (CAD: 2.19 in, 30.82 in, and 2.19 by 2.03 in). */ export const RUNG_T = 1.095 * IN, RUNG_L = 15.41 * IN, POST_R = 1.06 * IN;
/** The foot of a post: a cone 8 in wide below and 2.8 in at 3.5 in (CAD). */ export const FOOT = { r: 4.01 * IN, top: 1.39 * IN, h: 3.5 * IN };
/** Middles of the posts, a little inside `POST` (CAD). */
export const POSTS: [number, number][] = [[-1, 0], [0, -1], [1, 0], [0, 1]].map(([x, y]) => [x * 23.49 * IN, y * 23.49 * IN]);
/** Level of a robot whose lowest point is this high, metres: 0 on the floor, then 1 to 3 (SC7). */
export const levelAt = (low: number) => (low <= 0.004 ? 0 : low < RUNGS[0] ? 1 : low < RUNGS[1] ? 2 : 3);

// ---------- lines and corners ----------
/** Legs of the corner triangles (A-6). */ export const CORNER = 12 * IN;
export interface Corner { x: -1 | 1; y: -1 | 1; positive: boolean; name: string }
/** The Positive Corners are at the audience, the Negative ones on the far side (A-6). */
export const CORNERS: Corner[] = [{ x: -1, y: -1, positive: true, name: 'red Positive Corner' }, { x: 1, y: -1, positive: true, name: 'blue Positive Corner' }, { x: -1, y: 1, positive: false, name: 'red Negative Corner' }, { x: 1, y: 1, positive: false, name: 'blue Negative Corner' }];
/** How far a point is behind the vertical plane of a corner's tape, metres; negative outside. */
export const inCorner = (c: Corner, x: number, y: number) => (c.x * x + c.y * y - (2 * HALF - CORNER)) * Math.SQRT1_2;
/** The edge of the Starting Line that is closest to the ladder: 12 in from the wall (A-7). */ export const START_LINE = HALF - 12 * IN;
/** The Autonomous Line: two tapes along x = 0, each from 0.5 to 1.5 in from the middle (CAD). */ export const AUTON_HALF = 1.5 * IN;
/** White tape, for line trackers. All of it is 1 in wide (CAD). */
export function tape(x: number, y: number): boolean {
  const w = 1 * IN; if (Math.abs(Math.abs(x) - (AUTON_HALF - w / 2)) < w / 2) return true; if (Math.abs(x) > START_LINE && Math.abs(x) < START_LINE + w) return true;
  return CORNERS.some(c => { const d = inCorner(c, x, y); return d > 0 && d < w; });
}

// ---------- rings ----------
export interface RingAt { color: Ring; x: number; y: number; z: number; /** lies on this mobile goal from the start */ goal?: number }
export interface Layout { rings: RingAt[]; goals: { x: number; y: number }[]; /** how many of the last rings are preloads, one per robot */ preloads: Ring[] }
const stack = (x: number, y: number, ...c: string[]): RingAt[] => c.map((k, i) => ({ color: k as Ring, x: at(x), y: at(y), z: RING.r * (2 * i + 1) + 0.0004 * i }));
/** Everything on the field at the start. Lists of colours go from the floor up. */
export function layout(kind: MatchKind): Layout {
  if (isSkills(kind)) { // Figure RSC and A-8
    const red: [number, number][] = [[11.3, 23.08], [23.08, 23.08], [23.08, 11.3], [11.3, 117.33], [23.08, 117.33], [23.08, 129.11], ...[23.08, 46.64, 93.77, 117.33].flatMap((y): [number, number][] => [[46.64, y], [93.77, y]]), [70.2, 11.3], [70.2, 129.11], [70.2, 70.2]];
    const both: [number, number][] = [[117.33, 11.3], [117.33, 23.08], [129.11, 23.08], [117.33, 129.11], [117.33, 117.33], [129.11, 117.33]];
    return { rings: [...red.flatMap(([x, y]) => stack(x, y, 'R')), ...both.flatMap(([x, y]) => stack(x, y, 'R', 'B')), ...stack(136.9, 3.5, 'B'), ...stack(136.9, 136.9, 'B'), { color: 'B', x: 0, y: 0, z: 0, goal: 3 }, { color: 'B', x: 0, y: 0, z: 0, goal: 4 }], goals: SKILLS_GOALS, preloads: ['R'] };
  }
  const both = (x: number, y: number, ...c: string[]) => [...stack(x, y, ...c), ...stack(140.4 - x, y, ...c.map(k => (k === 'R' ? 'B' : 'R')))]; // A-7: blue has the same with the colours changed
  return { goals: GOALS_AT, preloads: ['R', 'R', 'B', 'B'], rings: [
    ...both(3.5, 3.5, 'R', 'B', 'R', 'B'), ...both(3.5, 136.91, 'R', 'B', 'R', 'B'), ...both(66.7, 66.7, 'B'), ...both(66.7, 73.7, 'B'), ...both(66.7, 113.83, 'R', 'B'), ...both(66.7, 120.83, 'R', 'B'),
    ...both(11.3, 70.2, 'B'), ...both(23.08, 70.2, 'B', 'R'), ...both(46.64, 117.33, 'R', 'B'), ...both(46.64, 23.08, 'R', 'B'), ...both(23.08, 23.08, 'B')] };
}
