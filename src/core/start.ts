// Where a robot can stand when a match begins. Things that start inside each other are thrown apart by the physics, so a
// robot placed on a goal would shoot out of the field.
import { gameOf } from '../games/index.ts';
import { GOALS, HALF, IN, LOADERS, startLayout, type Alliance, type MatchKind } from './field.ts';
import { mechBox, mechsOf } from './mechs.ts';
import { hasClaw, outline, type RobotConfig } from './robot.ts';
import { overlap, startProblem, turned, type Routine } from './routine.ts';

type Spot = Routine['start']; export interface Placed { start: Spot; config: RobotConfig; alliance: Alliance }
/** Rectangles the robot covers, in its own frame: chassis, claw and everything added. Metres: from x, to x, from y, to y. */
function covers(c: RobotConfig): [number, number, number, number][] {
  const o = outline(c); return [[c.roller.on ? o.tail - 0.013 : o.tail, o.front, -o.half, o.half], ...(hasClaw(c) ? [[o.front, o.reach, -0.09, 0.09] as [number, number, number, number]] : []), ...mechsOf(c).map((_, k): [number, number, number, number] => { const [a, b] = mechBox(c, k); return [a[0], b[0], a[1], b[1]]; })];
}
/** What the robot would stand in, or null: "the field wall", "a goal", "a loader" or "a pin or cup". `slack`: metres things may be in each other. */
export function blocked(p: Spot, c: RobotConfig, kind: MatchKind = 'h2h', bare = false, slack = 0, game?: string): string | null {
  const a = ((90 - p.heading) * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a), boxes = covers(c), gap = (x: number, y: number) => { const dx = x - p.x * IN, dy = y - p.y * IN, u = dx * k + dy * s, v = dy * k - dx * s; return Math.min(...boxes.map(([x0, x1, y0, y1]) => Math.hypot(u - Math.max(x0, Math.min(x1, u)), v - Math.max(y0, Math.min(y1, v))))); };
  if (boxes.some(([x0, x1, y0, y1]) => [x0, x1].some(u => [y0, y1].some(v => Math.max(Math.abs(p.x * IN + u * k - v * s), Math.abs(p.y * IN + u * s + v * k)) > HALF + 0.003 + slack)))) return 'the field wall'; if (game && game !== 'override') return gameOf(game).blocked((x, y) => gap(x, y) + slack, kind, bare);
  if (!bare && GOALS.some(g => gap(g.x, g.y) < 0.073 - slack)) return 'a goal';
  if (LOADERS.some(l => [0.03, 0.065].some(d => [-0.015, 0.015].some(e => gap(l.x - Math.sign(l.x) * d, l.y + e) < 0.034 - slack)))) return 'a loader'; if (bare) return null;
  const { pins, cups } = startLayout(kind), on = (q: number[]) => Math.max(Math.abs(q[0]), Math.abs(q[1])) < HALF;
  const lies = pins.some(({ p: q, q: [w, x, y, z] }) => { if (!on(q)) return false; const ax = 2 * (x * z + w * y), ay = 2 * (y * z - w * x); return [-0.06, -0.03, 0, 0.03, 0.06].some(t => gap(q[0] + ax * t, q[1] + ay * t) < 0.034 - slack); }); return lies || cups.some(q => on(q.p) && gap(q.p[0], q.p[1]) < 0.038 - slack) ? 'a pin or cup' : null;
}
/** The usual places to start from, for red. */
export const STARTS: Spot[] = [{ x: -60, y: -6, heading: 90 }, { x: -6, y: -60, heading: 0 }];
/** Why a robot cannot begin a match here, or null. */
export function cannotStart({ start, config, alliance }: Placed, game?: string): string | null { const own = alliance === 'red' ? start : turned(start, game), bad = blocked(own, config, 'h2h', false, 0, game); return bad ? `it starts inside ${bad}` : game && game !== 'override' ? gameOf(game).startProblem(own, config) : startProblem(own, config); }
/** A usual place nearest to where the robot was put, clear of the others. */
export function usualStart(r: Placed, others: Placed[] = [], game?: string): Spot {
  const own = (p: Spot) => (r.alliance === 'red' ? p : turned(p, game)), l = (game && game !== 'override' ? gameOf(game).starts : STARTS).map(own).sort((a, b) => Math.hypot(a.x - r.start.x, a.y - r.start.y) - Math.hypot(b.x - r.start.x, b.y - r.start.y)); const free = l.filter(p => others.every(q => !overlap(p, r.config, q.start, q.config))), legal = game && game !== 'override' ? free.find(p => !cannotStart({ ...r, start: p }, game)) : undefined; return { ...(legal ?? free[0] ?? l[0]) };
}
