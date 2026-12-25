// Works out an autonomous routine the way a team would on paper: which pieces to stack where and when to turn the
// toggles, in which order, so that the most points stand when the 15 seconds are over. It only looks at its own
// quadrants. The computer players ask again after every step, so a step that failed changes what follows.
import type { Color, Quadrant } from './field.ts';
import type { Pt, Unit } from './pilot.ts';

export type Step = { kind: 'grab'; unit: Unit } | { kind: 'place'; goal: number } | { kind: 'flip'; quad: Quadrant };
/** A pin, perhaps in a cup, as it would stand on a goal. */
export interface Piece { up: Color; down: Color; cup: boolean; /** the see-through end of its cup is on top, so the half above it shows and the one below does not */ clearTop: boolean }
export interface PlanGoal extends Pt { id: number; quad: Quadrant; /** pieces on it */ n: number; /** colour that shows on top, when a pin is on top */ top: Color | null; clearTop: boolean; /** halves that show: its own colour, yellow, the other colour */ halves: [number, number, number]; /** most pieces it may have before this robot's lift is too low */ room: number }
export interface PlanState {
  time: number; pos: Pt; colour: Color; held: Piece | null; goals: PlanGoal[]; toggles: { quad: Quadrant; at: Pt; mine: boolean; can: boolean }[]; units: { unit: Unit; piece: Piece; /** extra seconds because things are in the way */ slow: number; /** not before this toggle is turned: what falls over here would lie in front of it */ after?: Quadrant }[];
  /** metres per second between places, and the seconds each step takes once there */ pace: { v: number; grab: number; place: number; lift: number; flip: number }; /** true where a partner will be at that moment, in seconds from now */ busy?: (p: Pt, t: number) => boolean;
}
interface Node { t: number; x: number; y: number; held: Piece | null; goals: PlanGoal[]; mine: boolean[]; used: number[]; value: number; rank: number; up: Node | null; step: Step | null }
/** the robot stands this far from what it works on */ const REACH = 0.24, WIDTH = 70, DEPTH = 14, /** points a second is worth when half-finished plans are compared */ RATE = 3.6;

function value(s: PlanState, goals: PlanGoal[], mine: boolean[]): number {
  let v = 0, halves = 0, good = 0;
  for (const g of goals) { const [own, yellow, other] = g.halves, on = mine[s.toggles.findIndex(t => t.quad === g.quad)]; v += 5 * own + (on ? 10 : 0.5) * yellow - 5 * other; const mineHere = own + (on ? yellow : 0); halves += mineHere; if (mineHere >= 2) good++; }
  return v + Math.min(6, halves) * 0.6 + Math.min(2, good) + (halves >= 6 && good >= 2 ? 8 : 0); // the win point, and steps towards it
}
/** The goal after a piece was added, or null when it does not go there. */
export function stacked(g: PlanGoal, p: Piece, colour: Color): PlanGoal | null {
  if (p.cup !== (g.n % 2 === 1) || g.n >= g.room) return null; const halves: PlanGoal['halves'] = [...g.halves], add = (c: Color, k: number) => { halves[c === colour ? 0 : c === 'Y' ? 1 : 2] += k; };
  add(p.up, 1); if (p.cup) { if (p.clearTop) { add(p.down, 1); if (g.top) add(g.top, -1); } } else if (g.n && g.clearTop) add(p.down, 1);
  return { ...g, n: g.n + (p.cup ? 2 : 1), top: p.up, clearTop: false, halves };
}
const same = (a: Step, b: Step) => a.kind === b.kind && (a.kind === 'grab' ? a.unit.id === (b as typeof a).unit.id : a.kind === 'place' ? a.goal === (b as typeof a).goal : a.quad === (b as typeof a).quad);
/** Everything that can be done next, with where it leads. */
function after(s: PlanState, n: Node): Node[] {
  const next: Node[] = [], gap = (p: Pt) => Math.max(0, Math.hypot(p.x - n.x, p.y - n.y) - REACH) / s.pace.v, on = (q: Quadrant) => n.mine[s.toggles.findIndex(t => t.quad === q)], add = (step: Step, p: Pt, took: number, c: Partial<Node>) => {
    const t = n.t + took; if (t > s.time || s.busy?.(p, t)) return; const goals = c.goals ?? n.goals, mine = c.mine ?? n.mine, held = c.held === undefined ? n.held : c.held, v = value(s, goals, mine); const d = Math.hypot(n.x - p.x, n.y - p.y), k = step.kind === 'flip' ? 0 : Math.min(1, REACH / Math.max(1e-6, d)); next.push({ t, x: p.x + (n.x - p.x) * k, y: p.y + (n.y - p.y) * k, held, goals, mine, used: c.used ?? n.used, value: v, rank: v - RATE * t + (held ? 4 : 0), up: n, step });
  };
  s.toggles.forEach((t, i) => { if (!n.mine[i] && t.can) add({ kind: 'flip', quad: t.quad }, t.at, gap(t.at) + s.pace.flip, { mine: n.mine.map((m, k) => m || k === i) }); });
  if (n.held) n.goals.forEach((g, i) => { const to = stacked(g, n.held!, s.colour); if (to) add({ kind: 'place', goal: g.id }, g, gap(g) + s.pace.place + g.n * s.pace.lift, { held: null, goals: n.goals.map((q, k) => (k === i ? to : q)) }); });
  else s.units.forEach((u, i) => { if ((u.after && !on(u.after)) || n.used.some(k => k === i || s.units[k].unit.pin === u.unit.pin) || !n.goals.some(g => stacked(g, u.piece, s.colour))) return; add({ kind: 'grab', unit: u.unit }, u.unit, gap(u.unit) + s.pace.grab + u.slow, { held: u.piece, used: [...n.used, i] }); });
  return next;
}
/** The best order found, first step first. Empty when nothing more can be gained in time. `prior` is what was planned before: that stays unless something clearly better turns up. */
export function plan(s: PlanState, prior: Step[] = []): Step[] {
  const mine = s.toggles.map(t => t.mine), start: Node = { t: 0, x: s.pos.x, y: s.pos.y, held: s.held, goals: s.goals, mine, used: [], value: value(s, s.goals, mine), rank: 0, up: null, step: null }; let front = [start], best = start;
  for (let d = 0; d < DEPTH && front.length; d++) {
    const next = front.flatMap(n => after(s, n)).sort((a, b) => b.rank - a.rank); for (const n of next) if (n.value > best.value + 0.01 || (n.value > best.value - 0.01 && n.t < best.t && best !== start)) best = n;
    const seen = new Set<string>(); front = []; // the same things done in another order lead to the same place: keep the quickest
    for (const n of next) { const key = `${n.used.slice().sort().join()}|${n.mine}|${n.goals.map(g => g.n + (g.top ?? '')).join()}|${n.held ? 1 : 0}`; if (seen.has(key)) continue; seen.add(key); front.push(n); if (front.length >= WIDTH) break; }
  }
  let old: Node | null = prior.length ? start : null; for (const q of prior) old = old && (after({ ...s, time: s.time + 0.6 }, old).find(n => same(n.step!, q)) ?? null); if (old && old.value >= best.value - 1) best = old;
  const out: Step[] = []; for (let n: Node | null = best; n?.step; n = n.up) out.unshift(n.step); return best.value > start.value + 0.5 ? out : [];
}
