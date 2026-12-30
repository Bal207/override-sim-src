// Push Back (V5RC 2025-26): every number of the field, the blocks and the rules, from the official Game Manual 4.0 of
// 2 April 2026, or measured in the official field CAD (276-9142, tools/export_pushback.py), which is said where it is so.
// "A-5" and the like are pages of its Appendix A; <SC2> and the like are its rules. Metres, seconds, kilograms.
// The origin is the middle of the field, red's wall is at -x, the audience at -y. Whatever is not in the manual says ESTIMATE.
import { HALF, IN, isSkills, type Alliance, type MatchKind } from '../../core/field.ts';
import type { Manual } from '../game.ts';

export const MANUAL: Manual = { version: '4.0', date: '2026-04-02', url: 'https://content.vexrobotics.com/docs/25-26/v5rc-push-back/docs/Push-Back-4.0.pdf' };
export type BlockColor = 'R' | 'B';
export const own = (a: Alliance): BlockColor => (a === 'red' ? 'R' : 'B');
export const other = (a: Alliance): Alliance => (a === 'red' ? 'blue' : 'red');
/** The drawings measure from the lower left corner, in inches. */
const X = (i: number) => (i - 70.215) * IN, Y = (i: number) => (i - 70.205) * IN;

// ---------- block, A-15 ----------
/** Between opposite flat faces and its mass: 82 mm, 40 g +- 4 g. */ export const BLOCK = 0.082, BLOCK_KG = 0.04, BH = BLOCK / 2;
/** A cube with its 12 edges cut at 45 degrees: 6 square and 12 six-sided faces. All corners are rounded; the eight where three of the cuts meet are 97.63 mm apart (A-15), 100.4 if they were sharp. */
const sq = BH * Math.tan(Math.PI / 8), cn = 0.097632 / 2 / Math.sqrt(3);
export const BLOCK_POINTS: number[][] = [
  ...[0, 1, 2].flatMap(k => [-1, 1].flatMap(s => [-1, 1].flatMap(a => [-1, 1].map(b => { const p = [0, 0, 0]; p[k] = s * BH; p[(k + 1) % 3] = a * sq; p[(k + 2) % 3] = b * sq; return p; })))),
  ...[-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].map(c => [a * cn, b * cn, c * cn]))),
];
/** Turning inertia over mass, m2, of the hollow block in the CAD. */ export const BLOCK_TURN = 0.0012267;
/** Which points an edge joins: the corners of each square, and each of them to its nearest eight-fold corner. */
export const BLOCK_EDGES: [number, number][] = BLOCK_POINTS.flatMap((p, i) => BLOCK_POINTS.flatMap((q, j) => (j > i && Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.0345 ? [[i, j] as [number, number]] : [])));

// ---------- goals, A-5, A-16 to A-18 ----------
export type GoalId = 0 | 1 | 2 | 3;
export interface Goal {
  id: GoalId; name: string; short: string; long: boolean; /** 'v': two walls at 45 degrees. 'u': flat bottom, upright walls. */ shape: 'v' | 'u';
  x: number; y: number; /** way it runs, radians */ a: number; /** half its length */ half: number; /** middle of a block that lies in it */ z: number; /** middle of its section: of the square tube, or the same as z in the flat one */ mid: number; /** lowest point of the plastic */ low: number; /** control bonus in a match */ bonus: number;
}
/** Thickness of the clear plastic, CAD. */ export const PLASTIC = 0.003;
/** Half the inside width of the V, square to a wall (A-18, CAD). The closed middle of a long goal is narrower between floor and roof (A-16). */ export const V_IN = 0.0956 / 2, V_SHUT = 0.09179;
/** Gap between the top flaps, half. */ export const V_GAP = 0.04964 / 2, U_GAP = 0.04729 / 2;
/** Half the inside width of the lower goal and where its walls bend in, above its floor. */ export const U_IN = 0.09941 / 2, U_TALL = 0.09548, U_BEND = U_TALL - (U_IN - U_GAP);
/** Each end of a goal has no flaps for this long. */ export const BARE_END = 0.1016;
/** How high the bare ends are at the tip and where the flaps begin, CAD: for a V sideways from the middle, which is the same upwards from the fold, for the flat goal above its floor. */ export const ARM = { v: [0.0478, 0.0616], u: [0.0234, 0.0604] };
/** The flaps begin with this slot (half) and reach the full overhang this much further in, CAD. */ export const FLAP = { v: { gap: 0.0614, run: 0.052 }, u: { gap: 0.0433, run: 0.0278 } };
/** Long goals: half the enclosed middle, half the control zone between the inner tape edges and between the outer ones. */ export const CLOSED = 0.33869 / 2, ZONE = 0.15, ZONE_OUT = CLOSED;
/** The fold is rounded outside and nearly sharp inside, 2.7 mm higher (CAD). */ const FOLD = 0.0027;
const v = (low: number) => ({ low, z: low + FOLD + BH * Math.SQRT2, mid: low + FOLD + V_IN * Math.SQRT2 }), low = 0.0157 + BH;
/** The long goals stand on the seam between the outer tiles, A-8: 1.615 in. inside 118.97. */ const GY = Y(118.97 - 1.615);
export const GOALS: Goal[] = [
  { id: 0, name: 'Far long goal', short: 'Long, far', long: true, shape: 'v', x: 0, y: GY, a: 0, half: 1.23927 / 2, ...v(0.32179), bonus: 10 },
  { id: 1, name: 'Near long goal', short: 'Long, near', long: true, shape: 'v', x: 0, y: -GY, a: 0, half: 1.23927 / 2, ...v(0.32179), bonus: 10 },
  { id: 2, name: 'Upper center goal', short: 'Center, upper', long: false, shape: 'v', x: 0, y: 0, a: -Math.PI / 4, half: 0.57399 / 2, ...v(0.20338), bonus: 8 },
  { id: 3, name: 'Lower center goal', short: 'Center, lower', long: false, shape: 'u', x: 0, y: 0, a: Math.PI / 4, half: 0.57399 / 2, z: low, mid: low, low: 0.0127, bonus: 6 },
];
/** Floor of the lower goal: 12.70 mm up and 3 mm thick (105.41 outside, 99.41 inside). */ export const U_FLOOR = 0.0157;
/** A point in a goal's own frame: along it, across it, and up from the middle of its section. */
export const inGoal = (g: Goal, p: ArrayLike<number>): [number, number, number] => { const dx = p[0] - g.x, dy = p[1] - g.y, c = Math.cos(g.a), s = Math.sin(g.a); return [dx * c + dy * s, dy * c - dx * s, p[2] - g.mid]; };
export const goalEnd = (g: Goal, end: 1 | -1) => ({ x: g.x + end * g.half * Math.cos(g.a), y: g.y + end * g.half * Math.sin(g.a), /** the way out */ dx: end * Math.cos(g.a), dy: end * Math.sin(g.a) });

// ---------- loaders, A-5, A-20 ----------
export interface Loader { id: number; x: number; y: number; /** way into the field */ out: 1 | -1; alliance: Alliance; name: string }
const LX = 2.58 * IN;
export const LOADERS: Loader[] = [
  { id: 0, x: -HALF + LX, y: Y(116.97), out: 1, alliance: 'red', name: 'Red, far' }, { id: 1, x: -HALF + LX, y: Y(23.44), out: 1, alliance: 'red', name: 'Red, near' },
  { id: 2, x: HALF - LX, y: Y(116.97), out: -1, alliance: 'blue', name: 'Blue, far' }, { id: 3, x: HALF - LX, y: Y(23.44), out: -1, alliance: 'blue', name: 'Blue, near' },
];
/** Tube: inside and outside radius, height, the opening at the bottom and how deep it is cut from the front. The orange part starts at `orange` (CAD). At the back the tube widens to a flat pocket: its wall and half its width (CAD). `pad`: two rubber feet stand out of it this far from the middle, between these heights. */
export const TUBE = { in: 0.05, out: 0.053, tall: 0.542, lip: 0.02, open: 0.12, deep: 0.088, orange: 0.475, front: 0.118, clear: 0.5, back: 0.062, flat: 0.0233, funnel: 0.0673, pad: { x: 0.051, half: 0.0222, z: [[0.0039, 0.0293], [0.2646, 0.29]] } };

// ---------- park zones, A-5, A-19 ----------
/** The barrier is a wedge: upright outside, and inside a slope that begins `lip` above the floor and ends `top` before the outer edge (CAD). */
export const PARK = { deep: 0.42818, half: 0.47935 / 2, rail: 0.0508, tall: 0.0254, lip: 0.0054, top: 0.0038 };
/** In the vertical projection of a park zone, the barrier included. */
export const inPark = (a: Alliance, x: number, y: number, more = 0) => (a === 'red' ? x < -HALF + PARK.deep + more : x > HALF - PARK.deep - more) && Math.abs(y) < PARK.half + more;
/** Inside its barrier, on the floor. */
export const parkFloor = (a: Alliance, x: number, y: number) => (a === 'red' ? x < -HALF + PARK.deep - PARK.rail : x > HALF - PARK.deep + PARK.rail) && Math.abs(y) < PARK.half - PARK.rail;
/** Half the width of the autonomous line, both tapes and what is between them, and the width of one tape, CAD. */
export const LINE_HALF = 0.0295, TAPE_WIDE = 0.019;

// ---------- where the blocks start, A-5 to A-9 ----------
export interface BlockDef { p: [number, number, number]; color: BlockColor; /** the loader it starts in */ loader?: number; /** waits for its robot, or beside the field as a match load */ role?: 'preload' | 'load'; /** starts on the autonomous line, SG7a */ line?: boolean }
const at = (x: number, y: number, color: BlockColor, more: Partial<BlockDef> = {}): BlockDef => ({ p: [X(x), Y(y), BH + 5e-4], color, ...more });
const pairs = (xs: number[], ys: number[], c: (i: number, j: number) => BlockColor, more: Partial<BlockDef> = {}) => ys.flatMap((y, j) => xs.map((x, i) => at(x, y, c(i, j), more)));
/** Six blocks in a loader, lowest first, resting on the tile. */
const tube = (id: number, low: BlockColor): BlockDef[] => { const l = LOADERS[id], up: BlockColor = low === 'R' ? 'B' : 'R'; return [0, 1, 2, 3, 4, 5].map(k => ({ p: [l.x, l.y, BH + 5e-4 + k * (BLOCK + 3e-4)] as [number, number, number], color: k < 3 ? low : up, loader: id })); };
/** Beside the field: 12 match loads and 2 preloads for each alliance. */
const beside = (c: BlockColor, role: 'preload' | 'load', n: number): BlockDef[] => Array.from({ length: n }, (_, i) => ({ p: [(c === 'R' ? -1 : 1) * (2.4 + 0.12 * (i % 3)), (role === 'load' ? 0.6 : -0.9) + 0.12 * Math.floor(i / 3), BH + 5e-4], color: c, role }));
export function layout(kind: MatchKind): BlockDef[] {
  if (isSkills(kind)) { const ch = (i: number, j: number): BlockColor => ((i + j) % 2 ? 'B' : 'R'); return [ // RSC3e: 36 on the field and 24 in the loaders, no match loads
    ...pairs([1.63, 4.86], [66.98, 70.2, 73.43], () => 'B'), ...pairs([135.59, 138.81], [66.98, 70.2, 73.43], () => 'R'),
    ...pairs([45.03, 48.26], [45.01, 48.24], ch), ...pairs([45.03, 48.26], [92.17, 95.4], ch), ...pairs([92.19, 95.41], [45.01, 48.24], ch), ...pairs([92.19, 95.41], [92.17, 95.4], ch),
    ...pairs([68.61, 71.84], [21.44, 24.67], ch, { line: true }), ...pairs([68.61, 71.84], [115.74, 118.97], ch, { line: true }),
    ...tube(0, 'B'), ...tube(1, 'R'), ...tube(2, 'R'), ...tube(3, 'B'), ...beside('R', 'preload', 1) ]; }
  const gy = [70.205 + GY / IN, 70.205 - GY / IN], side = (i: number): BlockColor => (i < 2 ? 'R' : 'B');
  return [ // The first eight lean over the slope inside the barrier.
    ...pairs([14.02], [65.36, 68.59, 71.82, 75.05], () => 'B'), ...pairs([126.41], [65.36, 68.59, 71.82, 75.05], () => 'R'),
    ...pairs([21.46, 24.69], [1.61 + 0.02, 138.8 - 0.02], () => 'B'), ...pairs([115.76, 118.99], [1.61 + 0.02, 138.8 - 0.02], () => 'R'), // 0.02 in. off the wall, or the drawing's blocks overlap it
    ...[at(46.65, 46.63, 'R'), at(49.88, 46.63, 'R'), at(46.65, 49.88, 'R'), at(46.65, 93.78, 'R'), at(49.88, 93.78, 'R'), at(46.65, 90.53, 'R')],
    ...[at(93.8, 46.63, 'B'), at(90.57, 46.63, 'B'), at(93.8, 49.88, 'B'), at(93.8, 93.78, 'B'), at(90.57, 93.78, 'B'), at(93.8, 90.53, 'B')],
    ...pairs([65.38, 68.61, 71.84, 75.07], gy, side, { line: true }),
    ...tube(0, 'R'), ...tube(1, 'R'), ...tube(2, 'B'), ...tube(3, 'B'), ...beside('R', 'preload', 2), ...beside('B', 'preload', 2), ...beside('R', 'load', 12), ...beside('B', 'load', 12),
  ];
}

// ---------- points, page 25 and <RSC2> ----------
export const POINTS = { block: 3, bonus: 10, tie: 5, park: [0, 8, 30] };
export const SKILLS = { block: 1, long: 5, center: 10, /** blocks of one colour that fill a center goal */ fill: 7, park: 5, loader: 5, parked: 15 };
/** The autonomous win point, <SC6>: at an ordinary event, and at one that qualifies for the World Championship. */
export const AWP = { usual: { blocks: 7, goals: 3, each: 1, loaders: 3 }, championship: { blocks: 10, goals: 3, each: 2, loaders: 3 } };
export const TIMING: Record<MatchKind, { auton: number; driver: number }> = { h2h: { auton: 15, driver: 105 }, 'skills-driver': { auton: 0, driver: 60 }, 'skills-auton': { auton: 60, driver: 0 }, practice: { auton: 0, driver: 0 } };
/** <SG11> */ export const PROTECTED = 20;
/** <SG1>, <SG2>, <SG3> */ export const START_SIZE = 18 * IN, SIZE = 22 * IN;
