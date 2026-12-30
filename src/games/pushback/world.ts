// The 88 blocks in one physics model, and what the rules ask about them: which goal, which loader, on which side.
import { HALF, isSkills, type Alliance, type MatchKind } from '../../core/field.ts';
import { gauss, type RobotSim, type Sim } from '../../core/sim.ts';
import type { GamePiece, World } from '../game.ts';
import { corners, robotOf } from '../referee.ts';
import { BLOCK, LINE_HALF, LOADERS, TUBE, inPark, own, parkFloor, type BlockColor } from './facts.ts';
import { blocks } from './field.ts';
import { cornersOf, lies, type Scored } from './scoring.ts';

export interface BlockBody extends GamePiece { color: BlockColor; i: number; /** the loader it began in */ from: number | null; role: 'preload' | 'load' | null; /** SG7a: free for both sides in autonomous */ line: boolean; /** its place beside the field */ home: [number, number, number] }
export interface Lying { goal: number; zone: boolean; outer: boolean }
/** A touch of a robot: with which body, and where. */
export interface Spot3 { r: number; body: number; p: [number, number, number] }
export class PushWorld implements World {
  pieces: BlockBody[]; readonly byBody = new Map<number, BlockBody>(); private seen = -1; private lying: (Lying | null)[] = [];
  constructor(readonly sim: Sim, readonly kind: MatchKind) {
    const beside = (c: BlockColor, k: number): [number, number, number] => [(c === 'R' ? -1 : 1) * (2.4 + 0.12 * (k % 3)), -0.9 + 0.12 * Math.floor(k / 3), BLOCK / 2 + 5e-4], n = { R: 0, B: 0 };
    this.pieces = blocks(kind, sim.bare).map((b, i) => { const body = sim.id('body', `block${i}`), j = sim.model.body_jntadr[body]; return { body, q: sim.model.jnt_qposadr[j], v: sim.model.jnt_dofadr[j], kind: 'block', color: b.color, size: BLOCK / 2, i, from: b.loader ?? null, role: b.role ?? null, line: !!b.line, home: beside(b.color, n[b.color]++) }; }); for (const b of this.pieces) this.byBody.set(b.body, b);
  }
  /** Blocks that stand against each other move together, and never into the barrier or a wall. */
  scatter(k: number) {
    const q = this.sim.data.qpos, on = this.pieces.filter(b => !b.role && b.from === null && q[b.q + 2] < 0.06), done = new Set<BlockBody>(); for (const b of on) {
      if (done.has(b)) continue; const l = [b]; done.add(b); for (const a of l) for (const o of on) if (!done.has(o) && Math.hypot(q[a.q] - q[o.q], q[a.q + 1] - q[o.q + 1]) < 0.1) { done.add(o); l.push(o); } let dx = k * gauss(this.sim.rand), dy = k * gauss(this.sim.rand);
      for (const a of l) { const x = q[a.q], y = q[a.q + 1]; if (HALF - Math.abs(y) < 0.06) dy = -Math.sign(y) * Math.abs(dy); if (parkFloor(x < 0 ? 'red' : 'blue', x, y) && HALF - Math.abs(x) > 0.2) dx = Math.sign(x) * Math.abs(dx); } for (const a of l) { q[a.q] += dx; q[a.q + 1] += dy; }
    }
  }
  /** Puts a block somewhere, turned by `yaw` about the vertical. */
  put(b: BlockBody, p: [number, number, number], yaw = 0) { this.sim.place(b, p); this.sim.data.qpos.set([Math.cos(yaw / 2), 0, 0, Math.sin(yaw / 2)], b.q + 3); this.seen = -1; }
  pos(b: BlockBody): [number, number, number] { const x = this.sim.data.xpos, k = b.body * 3; return [x[k], x[k + 1], x[k + 2]]; }
  points(b: BlockBody) { return cornersOf(this.pos(b), this.sim.data.xmat.subarray(b.body * 9, b.body * 9 + 9)); }
  /** Every block that touches the inside of a goal, robots not looked at. */
  inGoals(): (Lying | null)[] {
    if (this.seen === this.sim.steps) return this.lying; this.seen = this.sim.steps; return (this.lying = this.pieces.map(b => { const l = lies(this.pos(b), this.sim.data.xmat.subarray(b.body * 9, b.body * 9 + 9)); return l && { goal: l.goal.id, zone: l.zone, outer: l.outer }; }));
  }
  /** Scored Blocks <SC2>. A block that touches a robot of its own colour does not count, in skills one that touches any robot. */
  scored(aside: ReadonlySet<number>): Scored[] {
    const held = new Set<number>(), s = this.sim; for (const [a, b] of s.contacts()) for (const [u, o] of [[a, b], [b, a]]) { const r = robotOf(s.bodyKind[u]), k = this.byBody.get(o); if (r >= 0 && k && (isSkills(this.kind) || own(s.robots[r].place.alliance) === k.color)) held.add(o); }
    return this.inGoals().flatMap((l, i) => { const b = this.pieces[i]; return l && !aside.has(b.body) && !held.has(b.body) ? [{ goal: l.goal as Scored['goal'], color: b.color, zone: l.zone, outer: l.outer }] : []; });
  }
  /** The loader a block is in, or null. */
  loaderOf(b: BlockBody): number | null { const [x, y, z] = this.pos(b), l = LOADERS.find(q => Math.hypot(x - q.x, y - q.y) < 0.045 && z < TUBE.tall + BLOCK / 2); return l ? l.id : null; }
  /** Blocks in each loader, lowest first. */
  tubes(aside: ReadonlySet<number>): BlockBody[][] { const out: BlockBody[][] = [[], [], [], []]; for (const b of this.pieces) if (!aside.has(b.body)) { const l = this.loaderOf(b); if (l !== null) out[l].push(b); } for (const t of out) t.sort((a, b) => this.pos(a)[2] - this.pos(b)[2]); return out; }
  /** <SC6c>: own blocks that began in a loader beside the own station and have left it. */
  taken(a: Alliance) { return this.pieces.filter(b => b.from !== null && LOADERS[b.from].alliance === a && b.color === own(a) && this.loaderOf(b) !== b.from).length; }
  /** <RSC2c>: no block on the floor inside. */
  parkCleared(a: Alliance) { return !this.pieces.some(b => { const [x, y, z] = this.pos(b); return z < 0.08 && inPark(a, x, y, 0.05) && this.points(b).some(q => q[2] < 0.002 && parkFloor(a, q[0], q[1])); }); }
  /** Everything the robots touch right now, with the place. */
  spots(): Spot3[] {
    const s = this.sim, c = s.data.contact, g = s.model.geom_bodyid, out: Spot3[] = [], n = c.size(); for (let i = 0; i < n; i++) { const k = c.get(i)!; if (k.dist < 0.001) { const a = g[k.geom1], b = g[k.geom2], ra = robotOf(s.bodyKind[a]), rb = robotOf(s.bodyKind[b]), p = Array.from(k.pos as ArrayLike<number>) as [number, number, number]; if (ra >= 0) out.push({ r: ra, body: b, p }); if (rb >= 0) out.push({ r: rb, body: a, p }); } k.delete(); } c.delete(); return out;
  }
}
/** Whether the chassis is over the park zone, its barrier included. */
export function overPark(r: RobotSim, a: Alliance): boolean {
  const q = corners(r), steps = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1]; for (const s of steps) for (const t of steps) { const at = (k: 0 | 1) => (1 - t) * ((1 - s) * q[0][k] + s * q[1][k]) + t * ((1 - s) * q[3][k] + s * q[2][k]); if (inPark(a, at(0), at(1))) return true; } return false;
}
/** <SC4> */
export function isParked(w: PushWorld, r: RobotSim, spots: Spot3[], a: Alliance = r.place.alliance): boolean {
  if (!overPark(r, a) || r.tipped && !inPark(a, r.pos[0], r.pos[1])) return false; const kind = w.sim.bodyKind;
  for (const s of spots) { if (s.r !== r.index) continue; const n = kind[s.body], [x, y, z] = s.p; if (n.startsWith('block') || n.startsWith(`park_${a}`) || robotOf(n) >= 0) continue; if (s.body !== 0) return false; const wall = Math.max(Math.abs(x), Math.abs(y)) > HALF - 0.004 && z > 0.004; if (!wall && !parkFloor(a, x, y)) return false; }
  return r.wheelDefs.every((k, i) => { if (r.normal[i] < 0.3) return true; const c = Math.cos(r.yaw), n = Math.sin(r.yaw), x = r.pos[0] + c * k.x - n * k.y, y = r.pos[1] + n * k.x + c * k.y; return inPark(a, x, y); }); // wheels on the floor inside or on the barrier
}
/** The side of the Autonomous Line something is on, or null when it is on or over it. */
export const sideOf = (x: number, size = 0): Alliance | null => (Math.abs(x) < LINE_HALF + size ? null : x < 0 ? 'red' : 'blue');
