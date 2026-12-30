// The things of High Stakes in the physics: 48 rings, five mobile goals, the wall stakes and the ladder.
// Rings and goals are free bodies that roll, slide, tip and stack. Three things are done with welds that are switched on when
// needed and give way when pulled too hard, because the real parts are soft and full of small contacts: a ring on a stake
// (it was pushed over the flexible top and slides down to its place), a ring in the hooks or the arm of a robot, and a goal
// in a clamp. Everything they weigh and every knock they take still reaches the robot or goal they are on.
import { HALF, IN, type Alliance, type MatchKind } from '../../core/field.ts';
import { quatFromZ, type ObjectProps } from '../../core/model.ts';
import { outline, type RobotPlacement } from '../../core/robot.ts';
import type { RobotSim, Sim, V3 } from '../../core/sim.ts';
import type { GamePiece, World } from '../game.ts';
import { LOOSE, modelXml, num, nums } from '../xml.ts';
import { ROBOTS } from '../../core/model.ts';
import { CAP, CORNERS, FIXED, FOOT, GOAL, MAX, PIPE, POST, POSTS, POST_R, RING, RUNGS, RUNGS_LOW, RUNG_L, RUNG_T, inCorner, layout, type Corner, type Ring, type StakeKind } from './field.ts';

type Q = [number, number, number, number];
/** Collision groups besides those of the core: a held ring, a stake, a mobile goal's base. */
const HELD = 512, STAKE = 1024, BASE = 2048, SIDES = 8;
const LOOSE_HITS = 1 | 2 | 4 | 8 | ROBOTS | STAKE | BASE, HELD_HITS = 1 | 2 | ROBOTS, BASE_HITS = 1 | 2 | 4 | ROBOTS | BASE;
export const mulQ = (a: Q, b: Q): Q => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
const conj = (q: Q): Q => [q[0], -q[1], -q[2], -q[3]], axisOf = (q: Q): V3 => [2 * (q[1] * q[3] + q[0] * q[2]), 2 * (q[2] * q[3] - q[0] * q[1]), 1 - 2 * (q[1] * q[1] + q[2] * q[2])];
/** Turns `q` so that its axis comes up to `most` radians closer to `to`. */
export function lean(q: Q, to: V3, most: number): Q {
  const a = axisOf(q), c: V3 = [a[1] * to[2] - a[2] * to[1], a[2] * to[0] - a[0] * to[2], a[0] * to[1] - a[1] * to[0]], s = Math.hypot(...c), ang = Math.atan2(s, a[0] * to[0] + a[1] * to[1] + a[2] * to[2]); if (ang < 1e-5) return q;
  const u = s > 1e-6 ? c.map(x => x / s) : [1, 0, 0], h = Math.min(most, ang) / 2, k = Math.sin(h), r = mulQ([Math.cos(h), u[0] * k, u[1] * k, u[2] * k], q), n = Math.hypot(...r); return r.map(x => x / n) as Q;
}
/** ESTIMATE: friction of a robot's metal and plastic on floor, rings and ladder. With the usual 1 a robot that leans on a rung would stay hooked there; its wheels have their own grip. */ const SLIP = 0.3;
const toward = (v: number, to: number, by: number) => (Math.abs(to - v) <= by ? to : v + Math.sign(to - v) * by);

/** One weld of the model. */
interface Weld { eq: number; a: number; b: number }
export interface Pose { p: V3; q: Q }
export interface RingBody extends GamePiece { i: number; color: Ring; /** what has it now */ on: { stake: number } | { robot: number } | null; /** its place in the frame of what has it */ at: Pose; /** seconds until a robot may take it again */ rest: number; weld: Weld | null; /** a robot that let go of it and that it is not clear of yet: until then the two do not collide */ from: number | null }
export interface GoalBody extends GamePiece { i: number; /** robot whose clamp has it */ by: number | null; at: Pose; to: V3; weld: Weld | null; /** as for rings */ from: number | null }
export interface Stake { i: number; kind: StakeKind; own: Alliance | null; name: string; /** body of the mobile goal, 0 for the field */ body: number; goal: number | null; x: number; y: number; floor: number; cap: number; top: number; /** from the base outwards */ rings: number[] }

// ---------- the model ----------
const solid = (name: string, v: number[]) => `<mesh name="${name}" vertex="${v.map(num).join(' ')}"/>`, round = (r: number, z: number, n = 12) => Array.from({ length: n }, (_, k) => [r * Math.cos((2 * Math.PI * k) / n), r * Math.sin((2 * Math.PI * k) / n), z]).flat();
const goalMesh = (() => { // the round underside in three steps up to the rim, a hexagon with cut corners, two of them along x. All sizes as cut from the CAD
  const hex = (flat: number, z: number) => Array.from({ length: 12 }, (_, i) => { const t = (Math.PI / 3) * (i >> 1) + (i % 2 ? 0.12 : -0.12), r = flat / Math.cos(Math.PI / 6 - 0.12); return [r * Math.cos(t), r * Math.sin(t), z]; }).flat(), ball = (r: number) => GOAL.ball - Math.sqrt(GOAL.ball ** 2 - r ** 2);
  return solid('mogo', [...round(1 * IN, 0), ...round(2 * IN, ball(2 * IN)), ...hex(3.4 * IN, ball(3.4 * IN)), ...hex(GOAL.flat, 1.3 * IN), ...hex(GOAL.flat, GOAL.rim)]);
})();
/** The flexible top of a stake, about its underside, and the foot of a ladder post. */
const TOP_H = GOAL.h - GOAL.cap, shapes = goalMesh + solid('cap', [...round(CAP * 0.93, 0), ...round(0.6 * IN, TOP_H)]) + solid('foot', [...round(FOOT.r, 0, 16), ...round(FOOT.top, FOOT.h, 16)]);
const chord = RING.R * 0.985, ringGeoms = Array.from({ length: SIDES }, (_, k) => { const a = (2 * Math.PI * k) / SIDES, h = chord * Math.tan(Math.PI / SIDES); return `<geom type="capsule" size="${num(RING.r)}" fromto="${nums(chord * Math.cos(a) + h * Math.sin(a), chord * Math.sin(a) - h * Math.cos(a), 0, chord * Math.cos(a) - h * Math.sin(a), chord * Math.sin(a) + h * Math.cos(a), 0)}" contype="2" conaffinity="${LOOSE_HITS}"/>`; }).join('');
const stakeGeoms = (x: number, y: number, from: number, cap: number, top: number) => `<geom type="cylinder" contype="${STAKE}" conaffinity="${ROBOTS | BASE}" pos="${nums(x, y, (from + cap) / 2)}" size="${nums(PIPE, (cap - from) / 2)}"/><geom type="mesh" mesh="cap" contype="${STAKE}" conaffinity="${ROBOTS | BASE}" pos="${nums(x, y, top - TOP_H)}"/>`;
const WELD = 'solref=".008 1" solimp=".9 .98 .002" active="false"';
export function buildXml(kind: MatchKind, robots: RobotPlacement[], o: ObjectProps, bare: boolean): string {
  const l = layout(kind), aside = (i: number) => [-1.6 + 0.2 * (i % 17), 2.6 + 0.2 * Math.floor(i / 17), RING.r + 0.001], m = o.ringKg ?? RING.kg, mogo = o.mogoKg ?? GOAL.kg, turn = mogo / GOAL.kg, big = m * (RING.R ** 2 + 0.75 * RING.r ** 2), small = m * (0.5 * RING.R ** 2 + 0.625 * RING.r ** 2);
  const spots = l.rings.map((r, i) => (bare ? aside(i) : r.goal !== undefined ? [l.goals[r.goal].x, l.goals[r.goal].y, GOAL.floor + RING.r] : [r.x, r.y, r.z + 0.0002])), all = [...spots, ...l.preloads.map((_, i) => aside(l.rings.length + i))];
  const rings = all.map((p, i) => `<body name="ring${i}" pos="${nums(...p)}"><freejoint/><inertial pos="0 0 0" mass="${m}" diaginertia="${small.toExponential(4)} ${small.toExponential(4)} ${big.toExponential(4)}"/>${ringGeoms}</body>`).join('');
  const goals = l.goals.map((g, i) => `<body name="mogo${i}" pos="${bare ? nums(-1 + 0.4 * i, -2.6, 0.0005) : nums(g.x, g.y, 0.0005)}"><freejoint/><inertial pos="0 0 ${num(GOAL.com)}" mass="${mogo}" diaginertia="${GOAL.side * turn} ${GOAL.side * turn} ${GOAL.spin * turn}"/>
    <geom type="mesh" mesh="mogo" contype="${BASE}" conaffinity="${BASE_HITS}" friction=".35 .004 .0006"/>${stakeGeoms(0, 0, GOAL.rim * 0.7, GOAL.cap, GOAL.h)}</body>`).join('');
  const fixed = FIXED.map((s, i) => `<body name="stake${i}">${stakeGeoms(s.x, s.y, s.kind === 'high' ? s.floor : 0.02, s.cap, s.top)}</body>`).join('');
  const over = `contype="0" conaffinity="${2 | 8 | HELD | STAKE | BASE | ROBOTS}"`; // on its own bits, so that a climbing robot can be let through
  const ladder = `<body name="ladder">${POSTS.map(([x, y]) => `<geom type="cylinder" ${over} pos="${nums(x, y, RUNGS[2] / 2)}" size="${nums(POST_R, RUNGS[2] / 2)}"/><geom type="mesh" mesh="foot" ${over} pos="${nums(x, y, 0)}"/>`).join('')}${[[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => RUNGS.map((t, k) => `<geom type="box" ${over} pos="${nums((x * POST) / 2, (y * POST) / 2, (t + RUNGS_LOW[k]) / 2)}" size="${nums(RUNG_L, RUNG_T, (t - RUNGS_LOW[k]) / 2)}" euler="0 0 ${-45 * x * y}"/>`).join('')).join('')}</body>`;
  const welds: string[] = [], n = all.length; for (let g = 0; g < l.goals.length; g++) for (let i = 0; i < n; i++) welds.push(`<weld body1="mogo${g}" body2="ring${i}" ${WELD}/>`); for (let i = 0; i < n; i++) welds.push(`<weld body1="world" body2="ring${i}" ${WELD}/>`);
  robots.forEach((_, r) => { for (let i = 0; i < n; i++) welds.push(`<weld body1="r${r}_base" body2="ring${i}" ${WELD}/>`); l.goals.forEach((_, g) => welds.push(`<weld body1="r${r}_base" body2="mogo${g}" ${WELD}/>`)); welds.push(`<weld body1="world" body2="r${r}_base" solref=".02 1" active="false"/>`); });
  return modelXml(robots, o, { assets: shapes, bodies: `${ladder}${fixed}${goals}${rings}`, equality: welds.join('') });
}

// ---------- running ----------
export class HighStakes implements World {
  pieces: GamePiece[]; rings: RingBody[]; goals: GoalBody[]; stakes: Stake[]; /** rings that start with a robot */ preloads: number[];
  /** seconds since a robot last touched a scored ring too hard; not used by the rules */ private tick = 0; private first: number; private climbing = new Map<number, { x: number; y: number; z: number; q: Q }>();
  constructor(readonly sim: Sim, readonly kind: MatchKind) {
    const l = layout(kind), free = (name: string) => { const body = sim.id('body', name), j = sim.model.body_jntadr[body] as number; return { body, q: sim.model.jnt_qposadr[j] as number, v: sim.model.jnt_dofadr[j] as number }; }, still = (): Pose => ({ p: [0, 0, 0], q: [1, 0, 0, 0] });
    this.rings = [...l.rings.map(r => r.color), ...l.preloads].map((color, i) => ({ ...free('ring' + i), kind: 'ring', color, size: RING.R + RING.r, i, on: null, at: still(), rest: 0, weld: null, from: null })); this.preloads = l.preloads.map((_, i) => l.rings.length + i);
    this.goals = l.goals.map((_, i) => ({ ...free('mogo' + i), kind: 'goal', size: GOAL.flat, i, by: null, at: still(), to: [0, 0, 0], weld: null, from: null })); this.pieces = [...this.rings, ...this.goals];
    this.stakes = [...this.goals.map((g, i): Stake => ({ i, kind: 'goal', own: null, name: `Goal ${i + 1}`, body: g.body, goal: i, x: 0, y: 0, floor: GOAL.floor, cap: GOAL.cap, top: GOAL.h, rings: [] })), ...FIXED.map((f, k): Stake => ({ i: this.goals.length + k, kind: f.kind, own: f.own, name: f.name, body: 0, goal: null, x: f.x, y: f.y, floor: f.floor, cap: f.cap, top: f.top, rings: [] }))];
    this.first = sim.model.neq - (this.goals.length + 1) * this.rings.length - sim.robotCount * (this.rings.length + this.goals.length + 1);
    { const m = sim.model; for (let g = 0; g < m.ngeom; g++) if (m.geom_contype[g] && /^r\d+_/.test(sim.bodyKind[m.geom_bodyid[g]])) { m.geom_priority[g] = 2; m.geom_friction[g * 3] = SLIP; } }
    if (!sim.bare) l.rings.forEach((r, i) => { if (r.goal !== undefined) this.put(this.rings[i], this.stakes[r.goal], true); });
  }
  scatter(k: number) { const q = this.sim.data.qpos; for (const g of this.goals) { const dx = this.sim.noise() * k, dy = this.sim.noise() * k; q[g.q] += dx; q[g.q + 1] += dy; for (const i of this.stakes[g.i].rings) { q[this.rings[i].q] += dx; q[this.rings[i].q + 1] += dy; } } const moved = new Map<string, [number, number]>(); for (const r of this.rings) { if (r.on || Math.abs(q[r.q + 1]) > HALF) continue; const key = `${q[r.q].toFixed(2)}:${q[r.q + 1].toFixed(2)}`, d = moved.get(key) ?? [this.sim.noise() * k, this.sim.noise() * k]; moved.set(key, d); q[r.q] += d[0]; q[r.q + 1] += d[1]; } }
  // ---------- welds ----------
  private weldOf(owner: 'goal' | 'field' | 'robot', o: number, ring: number): Weld { const n = this.rings.length, g = this.goals.length; return { eq: this.first + (owner === 'goal' ? o * n : owner === 'field' ? g * n : (g + 1) * n + o * (n + g + 1)) + ring, a: owner === 'goal' ? this.goals[o].body : owner === 'field' ? 0 : this.sim.robots[o].body, b: this.rings[ring].body }; }
  private write(w: Weld, at: Pose) { const d = this.sim.model.eq_data, k = w.eq * (d.length / this.sim.model.neq); d[k] = d[k + 1] = d[k + 2] = 0; for (let i = 0; i < 3; i++) d[k + 3 + i] = at.p[i]; for (let i = 0; i < 4; i++) d[k + 6 + i] = at.q[i]; }
  private set(w: Weld, on: boolean) { this.sim.data.eq_active[w.eq] = on ? 1 : 0; this.sim.rouse(w.a, w.b); }
  /** Where body `b` is in the frame of body `a`. */
  relative(a: number, b: number): Pose { const P = this.sim.data.xpos, X = this.sim.data.xquat, M = this.sim.data.xmat, d = [0, 1, 2].map(i => P[b * 3 + i] - P[a * 3 + i]), qa = [0, 1, 2, 3].map(i => X[a * 4 + i]) as Q, qb = [0, 1, 2, 3].map(i => X[b * 4 + i]) as Q; return { p: [0, 1, 2].map(c => M[a * 9 + c] * d[0] + M[a * 9 + 3 + c] * d[1] + M[a * 9 + 6 + c] * d[2]) as V3, q: mulQ(conj(qa), qb) }; }
  private hits(body: number, type: number, mask: number) { const m = this.sim.model, a = m.body_geomadr[body], n = m.body_geomnum[body]; for (let g = a; g < a + n; g++) { m.geom_contype[g] = type; m.geom_conaffinity[g] = mask; } }
  private ringHits(r: RingBody) { const g = r.on && 'stake' in r.on ? this.goals[r.on.stake] : null, by = r.on && 'robot' in r.on ? r.on.robot : g ? g.by ?? g.from : r.from; if (r.on) this.hits(r.body, HELD, HELD_HITS & ~(by === null ? 0 : 16 << by)); else this.hits(r.body, by === null ? 2 : HELD, LOOSE_HITS & ~(by === null ? 0 : 16 << by)); }
  // ---------- rings ----------
  /** Lets go of a ring, wherever it is. */
  drop(r: RingBody, rest = 0.3) { r.from = r.on && 'robot' in r.on ? r.on.robot : null; if (r.weld) this.set(r.weld, false); if (r.on && 'stake' in r.on) { const l = this.stakes[r.on.stake].rings, k = l.indexOf(r.i); if (k >= 0) l.splice(k, 1); } r.weld = null; r.on = null; r.rest = rest; this.ringHits(r); }
  /** A robot takes a ring. From now on `r.at` is where it belongs, in the robot's frame. */
  take(r: RingBody, robot: number) { this.drop(r); r.on = { robot }; r.weld = this.weldOf('robot', robot, r.i); r.at = this.relative(this.sim.robots[robot].body, r.body); this.write(r.weld, r.at); this.set(r.weld, true); this.ringHits(r); }
  /** Moves a held ring. */ carry(r: RingBody, p: V3, axis: V3, turn = 0.03) { r.at.p = p; r.at.q = lean(r.at.q, axis, turn); if (r.weld) this.write(r.weld, r.at); }
  /** Puts a ring on a stake. It slides down onto the ones below it by itself. */
  put(r: RingBody, s: Stake, now = false) {
    this.drop(r); r.on = { stake: s.i }; r.weld = s.goal === null ? this.weldOf('field', 0, r.i) : this.weldOf('goal', s.goal, r.i); s.rings.push(r.i);
    if (now) r.at = { p: [s.x, s.y, this.slot(s, s.rings.length - 1)], q: [1, 0, 0, 0] }; else r.at = this.relative(s.body, r.body); this.write(r.weld, r.at); this.set(r.weld, true); this.ringHits(r);
  }
  slot(s: Stake, n: number) { return s.floor + RING.r * (2 * n + 1); }
  room(s: Stake) { return s.rings.length < MAX[s.kind]; }
  /** The stake whose top a ring at `p` (metres on the field) is around, if it has room. `slack`: how far off its middle the flexible top still finds the hole. */
  under(p: V3, slack = 0.035): Stake | null {
    let best: Stake | null = null, near = slack; for (const s of this.stakes) { const t = this.local(s, p), d = Math.hypot(t[0] - s.x, t[1] - s.y); if (d < near && t[2] > s.cap - 0.06 && t[2] < s.top + 0.02) { near = d; best = s; } } return best;
  }
  /** A point on the field in the frame of a stake. */ local(s: Stake, p: V3): V3 { if (s.goal === null) return p; const P = this.sim.data.xpos, M = this.sim.data.xmat, b = s.body, d = [0, 1, 2].map(i => p[i] - P[b * 3 + i]); return [0, 1, 2].map(c => M[b * 9 + c] * d[0] + M[b * 9 + 3 + c] * d[1] + M[b * 9 + 6 + c] * d[2]) as V3; }
  /** Where the top of a stake is on the field. */ tip(s: Stake): V3 { if (s.goal === null) return [s.x, s.y, s.top]; const P = this.sim.data.xpos, M = this.sim.data.xmat, b = s.body; return [0, 1, 2].map(i => P[b * 3 + i] + M[b * 9 + i * 3 + 2] * s.top) as V3; }
  heldBy(robot: number) { return this.rings.filter(r => r.on && 'robot' in r.on && r.on.robot === robot); }
  // ---------- goals ----------
  /** The clamp of a robot closes on a goal and pulls it to `to` in the robot's frame. */
  clamp(g: GoalBody, robot: number, to: V3) { this.unclamp(g); g.from = null; const n = this.rings.length, k = this.goals.length; g.by = robot; g.to = to; g.weld = { eq: this.first + (k + 1) * n + robot * (n + k + 1) + n + g.i, a: this.sim.robots[robot].body, b: g.body }; g.at = this.relative(g.weld.a, g.body); this.write(g.weld, g.at); this.set(g.weld, true); this.goalHits(g); }
  unclamp(g: GoalBody) { g.from = g.by; if (g.weld) this.set(g.weld, false); g.weld = null; g.by = null; this.goalHits(g); }
  private goalHits(g: GoalBody) { const m = this.sim.model, a = m.body_geomadr[g.body], n = m.body_geomnum[g.body], by = g.by ?? g.from, off = by === null ? 0 : 16 << by; for (let k = a; k < a + n; k++) m.geom_conaffinity[k] = (k === a ? BASE_HITS : ROBOTS | BASE) & ~off; for (const i of this.stakes[g.i].rings) this.ringHits(this.rings[i]); }
  goalOf(robot: number) { return this.goals.find(g => g.by === robot) ?? null; }
  /** A piece that reaches `size` from its middle no longer reaches into a robot's chassis. Switching the contact on while it does would throw both apart. */
  private clear(body: number, robot: number, size: number) { const r = this.sim.robots[robot], q = this.relative(r.body, body).p, o = outline(r.cfg); return Math.hypot(Math.max(o.tail - q[0], q[0] - o.front, 0), Math.max(Math.abs(q[1]) - o.half, 0)) > size; }
  upright(g: GoalBody) { return this.sim.data.xmat[g.body * 9 + 8] > 0.9; }
  /** SC5a, b: the base is on the floor and the flexible top is higher than the wall. */
  standing(g: GoalBody) { const P = this.sim.data.xpos; if (Math.max(Math.abs(P[g.body * 3]), Math.abs(P[g.body * 3 + 1])) > HALF) return false; const z = this.sim.data.xpos[g.body * 3 + 2], c = this.sim.data.xmat[g.body * 9 + 8]; return c > 0.7 && this.lowest(g) < 0.006 && z + c * GOAL.h > 11.54 * IN; }
  /** The lowest point of a goal's base over the floor. */ private lowest(g: GoalBody) { const M = this.sim.data.xmat, b = g.body * 9, z = this.sim.data.xpos[g.body * 3 + 2], c = M[b + 8], s = Math.sqrt(Math.max(0, 1 - c * c)); return Math.min(z - 1 * IN * s, z + 1.3 * IN * c - GOAL.flat * s); }
  /** How far a goal's base reaches past the tape of a corner, metres. */ reach(g: GoalBody, c: Corner) { const P = this.sim.data.xpos, M = this.sim.data.xmat, b = g.body, n = [c.x * Math.SQRT1_2, c.y * Math.SQRT1_2]; let far = 0; for (let k = 0; k < 6; k++) { const t = (Math.PI / 3) * k, x = GOAL.corner * Math.cos(t), y = GOAL.corner * Math.sin(t); far = Math.max(far, n[0] * (M[b * 9] * x + M[b * 9 + 1] * y) + n[1] * (M[b * 9 + 3] * x + M[b * 9 + 4] * y)); } return inCorner(c, P[b * 3], P[b * 3 + 1]) + far; }
  /** Which goal is Placed in each corner (SC5 with its tiebreakers), in the order of CORNERS. */
  placed(): (number | null)[] {
    return CORNERS.map(c => { const l = this.goals.filter(g => this.standing(g)).map(g => { const t = this.tip(this.stakes[g.i]); return { g, deep: this.reach(g, c), up: this.sim.data.xmat[g.body * 9 + 8], tip: inCorner(c, t[0], t[1]) }; }).filter(q => q.deep > 0); if (!l.length) return null;
      let best = l; for (const [k, tie] of [['deep', 0.002], ['up', 0.002], ['tip', 0.002]] as const) { const m = Math.max(...best.map(q => q[k])); best = best.filter(q => m - q[k] <= tie); if (best.length === 1) return best[0].g.i; } return null; });
  }
  // ---------- the ladder ----------
  /** Holds a robot at a place on the ladder; call again to move it. Null lets go. */
  hang(robot: number, at: { x: number; y: number; z: number; q: Q } | null) {
    const n = this.rings.length, k = this.goals.length, w: Weld = { eq: this.first + (k + 1) * n + robot * (n + k + 1) + n + k, a: 0, b: this.sim.robots[robot].body }, was = this.climbing.has(robot);
    if (!at) { if (was) { this.climbing.delete(robot); this.set(w, false); this.pass(robot, false); } return; } this.climbing.set(robot, at); this.write(w, { p: [at.x, at.y, at.z], q: at.q }); if (!was) { this.set(w, true); this.pass(robot, true); }
  }
  /** While a robot climbs, its hooks lead it round the rungs. How is not modelled, so it does not collide with the ladder. */
  private pass(robot: number, on: boolean) { const m = this.sim.model, b = this.sim.id('body', 'ladder'), a = m.body_geomadr[b], n = m.body_geomnum[b], bit = 16 << robot; for (let g = a; g < a + n; g++) m.geom_conaffinity[g] = on ? m.geom_conaffinity[g] & ~bit : m.geom_conaffinity[g] | bit; }
  hanging(robot: number) { return this.climbing.get(robot) ?? null; }
  // ---------- every step ----------
  step(dt: number) {
    for (const g of this.goals) if (g.weld) { const t = g.to; for (let i = 0; i < 3; i++) g.at.p[i] = toward(g.at.p[i], t[i], 0.45 * dt); g.at.q = lean(g.at.q, [0, 0, 1], 2.5 * dt); this.write(g.weld, g.at); }
    for (const s of this.stakes) for (let n = 0; n < s.rings.length; n++) { const r = this.rings[s.rings[n]], a = r.at, to = this.slot(s, n); if (Math.abs(a.p[2] - to) + Math.abs(a.p[0] - s.x) + Math.abs(a.p[1] - s.y) < 1e-6 && r.rest <= 0) continue; const below = n ? this.rings[s.rings[n - 1]].at.p[2] + 2 * RING.r : -9; a.p = [toward(a.p[0], s.x, 0.4 * dt), toward(a.p[1], s.y, 0.4 * dt), Math.max(Math.min(below, a.p[2]), toward(a.p[2], to, 1.1 * dt))]; a.q = lean(a.q, axisOf(a.q)[2] < 0 ? [0, 0, -1] : [0, 0, 1], 6 * dt); this.write(r.weld!, a); }
    if (++this.tick % 10) return; const far = (w: Weld, at: Pose) => { const q = this.relative(w.a, w.b).p; return Math.hypot(q[0] - at.p[0], q[1] - at.p[1], q[2] - at.p[2]); };
    for (const r of this.rings) if (r.rest > 0) r.rest -= 0.01;
    for (const r of this.rings) if (r.from !== null && !r.on && this.clear(r.body, r.from, r.size)) { r.from = null; this.ringHits(r); }
    for (const g of this.goals) if (g.from !== null && g.by === null && this.clear(g.body, g.from, GOAL.corner)) { g.from = null; this.goalHits(g); }
    // Pulled too hard: a clamp slips, a ring comes off the top of a stake, a ring falls out of a robot.
    for (const g of this.goals) if (g.weld && far(g.weld, g.at) > 0.05) this.unclamp(g);
    for (const s of this.stakes) { const top = this.rings[s.rings[s.rings.length - 1] ?? -1]; if (top?.weld && far(top.weld, top.at) > 0.03) this.drop(top, 0.6); }
    for (const r of this.rings) if (r.weld && r.on && 'robot' in r.on && far(r.weld, r.at) > 0.08) this.drop(r, 0.5);
    for (const k of this.climbing.keys()) { const h = this.climbing.get(k)!, p = this.sim.robots[k].pos; if (Math.hypot(p[0] - h.x, p[1] - h.y, p[2] - h.z) > 0.1) this.hang(k, null); }
  }
}
export const worldOf = (r: RobotSim) => r.sim.world as HighStakes;
export { LOOSE, POST, outline, quatFromZ };
