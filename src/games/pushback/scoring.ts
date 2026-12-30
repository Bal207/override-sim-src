// The score of Push Back, from plain data: which block lies in which goal, and who is parked. Page 25, <SC1> to <SC6>, <RSC2>.
import type { Alliance } from '../../core/field.ts';
import { AWP, BLOCK_EDGES, BLOCK_POINTS, GOALS, POINTS, SKILLS, V_IN, ZONE, ZONE_OUT, inGoal, own, type BlockColor, type Goal, type GoalId } from './facts.ts';
import { slabs, type Slab } from './shape.ts';

/** One Scored Block. `zone`: entirely between the inner edges of the tape on a long goal; `outer`: between the outer ones. In a center goal both are always true, <SC3>. */
export interface Scored { goal: GoalId; color: BlockColor; zone: boolean; outer: boolean }
export interface Side { blocks: number; bonus: number; park: number; total: number }
export interface GoalScore { red: number; blue: number; /** blocks in the control zone */ zone: Record<Alliance, number>; /** who controls it */ by: Alliance | null; /** skills: the zone is filled */ filled: boolean }
const tally = (l: Scored[], a: Alliance) => l.filter(b => b.color === own(a)).length;
export function goals(l: Scored[]): GoalScore[] {
  return GOALS.map(g => { const mine = l.filter(b => b.goal === g.id), z = mine.filter(b => b.zone), red = tally(z, 'red'), blue = tally(z, 'blue'), one = (q: Scored[], n: number) => q.length >= n && q.every(b => b.color === q[0].color);
    return { red: tally(mine, 'red'), blue: tally(mine, 'blue'), zone: { red, blue }, by: red > blue ? 'red' : blue > red ? 'blue' : null, filled: g.long ? one(z, 3) || one(mine.filter(b => b.outer), 4) : one(mine, SKILLS.fill) }; });
}
/** Points without the autonomous bonus. `parked`: robots of each alliance, left out for the autonomous bonus <SC5a>. */
export function score(l: Scored[], parked: Record<Alliance, number>): Record<Alliance, Side> {
  const gs = goals(l), one = (a: Alliance): Side => { const blocks = tally(l, a) * POINTS.block, bonus = GOALS.reduce((n, g) => n + (gs[g.id].by === a ? g.bonus : 0), 0), park = POINTS.park[Math.min(2, parked[a])]; return { blocks, bonus, park, total: blocks + bonus + park }; }; return { red: one('red'), blue: one('blue') };
}
/** <SC5>, <GG13>: ten points for the higher score, five each for a tie. A side that broke a rule cannot have it; then the other side gets it, unless it broke one too. */
export function autonBonus(red: number, blue: number, faults: Record<Alliance, boolean>): Record<Alliance, number> {
  if (faults.red && faults.blue) return { red: 0, blue: 0 }; if (faults.red) return { red: 0, blue: POINTS.bonus }; if (faults.blue) return { red: POINTS.bonus, blue: 0 };
  return red === blue ? { red: POINTS.tie, blue: POINTS.tie } : red > blue ? { red: POINTS.bonus, blue: 0 } : { red: 0, blue: POINTS.bonus };
}
export interface WinPoint { blocks: number; /** goals with enough own blocks */ goals: number; /** the same for events that qualify for the World Championship */ worldGoals: number; /** own blocks taken out of the own loaders */ taken: number; clear: boolean; clean: boolean; ok: boolean; worlds: boolean }
/** <SC6>. `taken`: own blocks that came out of the two loaders beside the own station. `clear`: no robot touches or overlaps its own park zone. */
export function winPoint(l: Scored[], a: Alliance, q: { taken: number; clear: boolean; clean: boolean }): WinPoint {
  const mine = l.filter(b => b.color === own(a)), at = (n: number) => GOALS.filter(g => mine.filter(b => b.goal === g.id).length >= n).length, u = AWP.usual, w = AWP.championship, base = q.clear && q.clean;
  const out = { blocks: mine.length, goals: at(u.each), worldGoals: at(w.each), taken: q.taken, clear: q.clear, clean: q.clean };
  return { ...out, ok: base && out.blocks >= u.blocks && out.goals >= u.goals && q.taken >= u.loaders, worlds: base && out.blocks >= w.blocks && out.worldGoals >= w.goals && q.taken >= w.loaders };
}
export interface SkillsIn { scored: Scored[]; /** park zones with no block on the floor inside */ parks: number; /** empty loaders */ loaders: number; parked: boolean }
export interface SkillsScore { blocks: number; zones: number; parks: number; loaders: number; park: number; total: number }
/** <RSC2> */
export function skillsScore(q: SkillsIn): SkillsScore {
  const gs = goals(q.scored), blocks = q.scored.length * SKILLS.block, zones = GOALS.reduce((n, g) => n + (gs[g.id].filled ? (g.long ? SKILLS.long : SKILLS.center) : 0), 0), parks = q.parks * SKILLS.park, loaders = q.loaders * SKILLS.loader, park = q.parked ? SKILLS.parked : 0;
  return { blocks, zones, parks, loaders, park, total: blocks + zones + parks + loaders + park };
}
// ---------- where a block lies ----------
/** "Touching the inside" reaches this far, metres: the physics lets surfaces sink into each other a little and rest a little apart. */ const NEAR = 0.0015;
const PLATES = GOALS.map(slabs), REACH = 0.05;
/** The corners of a block in the world, from its position and rotation (nine numbers, row by row). */
export const cornersOf = (p: ArrayLike<number>, R: ArrayLike<number>): number[][] => BLOCK_POINTS.map(q => [0, 1, 2].map(k => p[k] + R[k * 3] * q[0] + R[k * 3 + 1] * q[1] + R[k * 3 + 2] * q[2]));
/** Whether a part of the block between u0 and u1 touches the inner side of this plate. A flat face that lies on it is found by its edges. */
function touches(q: number[][], s: Slab): boolean {
  const [ay, az] = s.a, dy = s.b[0] - ay, dz = s.b[1] - az, L = Math.hypot(dy, dz), ty = dy / L, tz = dz / L; let ny = -tz, nz = ty; if (ny * (ay + s.b[0]) + nz * (az + s.b[1]) > 0) { ny = -ny; nz = -nz; } // inward
  const on = (u: number, v: number, w: number) => { if (u < s.u0 || u > s.u1) return false; const d = (v - ay) * ny + (w - az) * nz, t = (v - ay) * ty + (w - az) * tz; return Math.abs(d) < NEAR && t > -NEAR && t < L + NEAR; };
  for (const [i, j] of BLOCK_EDGES) { const a = q[i], b = q[j]; for (const t of [0, 1, (s.u0 + 1e-6 - a[0]) / (b[0] - a[0]), (s.u1 - 1e-6 - a[0]) / (b[0] - a[0])]) if (t >= 0 && t <= 1 && on(a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2]))) return true; } return false;
}
/** <SC2a>: which goal's inside surface the block touches, and whether it is within the control zone <SC3a>. The caller checks robots, <SC2b>; the floor is checked here, <SC2c>. */
export function lies(p: ArrayLike<number>, R: ArrayLike<number>): { goal: Goal; zone: boolean; outer: boolean } | null {
  let world: number[][] | null = null;
  for (const g of GOALS) {
    const c = inGoal(g, p); if (Math.abs(c[0]) > g.half + REACH || Math.abs(c[1]) > V_IN + 0.02 || Math.abs(c[2]) > V_IN + 0.02) continue; world ??= cornersOf(p, R); if (world.some(q => q[2] < 0.001)) return null; const q = world.map(k => inGoal(g, k));
    if (PLATES[g.id].some(s => touches(q, s))) { const most = Math.max(...q.map(k => Math.abs(k[0]))); return { goal: g, zone: !g.long || most <= ZONE + 5e-4, outer: !g.long || most <= ZONE_OUT + 5e-4 }; }
  }
  return null;
}
