// Swings: drifts from one pose to another. The nose is free on the way, so the robot can back off, spin while it slides and arrive nose first.
// A swing is planned with the model of the drift controller (drift.ts) and followed by that controller. Inches and compass degrees outside, metres and radians inside.
import { GOALS, HALF, IN } from './field.ts';
import { DriftMpc, driftModel, type Model, type Push, type State } from './drift.ts';
import { outline, type RobotConfig } from './robot.ts';
import type { Timed, XY } from './path.ts';

const D = Math.PI / 180, AMPS = 2.5, GOAL_R = 0.08, H = 0.03;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export interface SwingSpec { points: XY[]; x: number; y: number; heading: number; /** share of the motors' push the plan uses */ speed?: number; /** which way the nose goes round. Without it the faster one */ spin?: 'left' | 'right'; /** inches it leaves and arrives straight, for a claw around a piece. It backs off and comes in nose first; below 0 it is the other way round, as at a toggle */ leave?: number; arrive?: number; /** holds the straight parts exactly, for tight gaps. It takes a little longer to plan and can swing wider */ firm?: boolean; /** pieces to stay clear of. Next to one that is `beside` where it starts or ends, only the frame has to: the claw goes in between */ clear?: (XY & { beside?: boolean })[] }
interface Pose { x: number; y: number; heading: number }

/** A timed swing: where the robot should be, and how it moves, every `H` seconds. */
export class SwingPlan {
  readonly x: State[]; readonly u: Push[]; ok = false; readonly step = H; private mid: number;
  constructor(c: RobotConfig, from: Pose, s: SwingSpec, m: Model = driftModel(c), mid = m.comX + middle(c)) {
    this.mid = mid; const a = (90 - from.heading) * D, b0 = (90 - s.heading) * D, d = wrap(b0 - a), ways = s.spin ? [s.spin === 'left' ? (d >= 0 ? d : d + 2 * Math.PI) : d <= 0 ? d : d - 2 * Math.PI] : Math.abs(d) > 100 * D ? [d, d - Math.sign(d) * 2 * Math.PI] : [d];
    const at = (p: Pose, h: number): State => [p.x * IN + mid * Math.cos(h), p.y * IN + mid * Math.sin(h), h, 0, 0, 0]; let best: Solved | null = null;
    for (const w of ways) { const r = new Planner(c, m, mid, at(from, a), at({ x: s.x, y: s.y, heading: s.heading }, a + w), s).run(); if (!best || (r.ok && !best.ok) || (r.ok === best.ok && (r.ok ? r.x.length < best.x.length : r.miss < best.miss))) best = r; }
    this.x = best!.x; this.u = best!.u; this.ok = best!.ok; this.tune(m);
  }
  get time() { return (this.x.length - 1) * H; }
  /** The same plan for a robot that stands a little beside where it was planned from. It eases over to the plan on the way, and ends `nudge` inches off it. */
  bend(planned: Pose, from: Pose, nudge: XY = { x: 0, y: 0 }): SwingPlan {
    const a = (90 - planned.heading) * D, e = wrap((planned.heading - from.heading) * D), dx = from.x * IN + this.mid * Math.cos(a + e) - planned.x * IN - this.mid * Math.cos(a), dy = from.y * IN + this.mid * Math.sin(a + e) - planned.y * IN - this.mid * Math.sin(a), n = this.x.length - 1;
    return Object.assign(Object.create(SwingPlan.prototype), this, { x: this.x.map((q, k) => { const f = Math.min(1, k / (n * 0.85)), w = f * f * (3 - 2 * f); return [q[0] + dx * (1 - w) + nudge.x * IN * w, q[1] + dy * (1 - w) + nudge.y * IN * w, q[2] + e * (1 - w), q[3], q[4], q[5]] as State; }) });
  }
  at(t: number): State { const u = clamp(t / H, 0, this.x.length - 1), i = Math.min(Math.floor(u), this.x.length - 2), f = u - i, a = this.x[i], b = this.x[i + 1]; return a.map((q, j) => q + (b[j] - q) * f) as State; }
  private gains: number[][][] = []; // left and right push for each of the six states, every `H` seconds, and last the ones that hold the pose
  /** Feedback that brings the robot back to the plan: a Riccati sweep along it. `q` weighs x, y, heading and the three speeds, `r` a full push. */
  private tune(m: Model) {
    const mpc = new DriftMpc(m), q = [500, 500, 25, 5, 5, 0.25], r = 1 / (m.perAmp * AMPS) ** 2, n = this.u.length, hold = 25; let P = q.map((v: number, i: number) => q.map((_: number, j: number) => (i === j ? v * 10 : 0))) as number[][];
    for (let k = n + hold - 1; k >= 0; k--) {
      const [A, B] = mpc.linear(this.x[Math.min(k, n)], this.u[k] ?? [0, 0], H), mul = (X: number[][], Y: number[][]) => X.map(a => Y[0].map((_, j) => a.reduce((s, v, i) => s + v * Y[i][j], 0))), T = (X: number[][]) => X[0].map((_, j) => X.map(a => a[j]));
      const PB = mul(P, B), S = mul(T(B), PB), a = S[0][0] + r, b = S[0][1], d = S[1][1] + r, e = 1 / (a * d - b * b), Q = mul(T(PB), A), K = [Q[0].map((v, j) => -(d * v - b * Q[1][j]) * e), Q[1].map((v, j) => -(a * v - b * Q[0][j]) * e)], C = A.map((row, i) => row.map((v, j) => v + B[i][0] * K[0][j] + B[i][1] * K[1][j]));
      P = mul(T(A), mul(P, C)).map((row, i) => row.map((v, j) => v + (i === j ? q[i] : 0))); P = P.map((row, i) => row.map((v, j) => 0.5 * (v + P[j][i]))); if (k <= n) this.gains[k] = K;
    }
  }
  /** What to push at `t` when the robot is at `x`: the plan, and the way back to it. */
  guide(t: number, dt: number, x: State): Push { const p = this.at(t), K = this.gains[Math.min(this.gains.length - 1, Math.round(t / H))], u = this.push(t, dt), e = x.map((v, i) => v - p[i]); if (t > this.time) e[3] = x[3], e[4] = x[4], e[5] = x[5]; e[2] = wrap(e[2]); for (let i = 0; i < 6; i++) { u[0] += K[0][i] * e[i]; u[1] += K[1][i] * e[i]; } return u; }
  /** The planned pushes, on average over `dt` seconds from `t`. */
  push(t: number, dt: number): Push { const o: Push = [0, 0], M = 4; for (let i = 0; i < M; i++) { const u = this.u[Math.floor((t + ((i + 0.5) * dt) / M) / H + 1e-9)]; if (u) { o[0] += u[0] / M; o[1] += u[1] / M; } } return o; }
  /** In the form the path maker draws. */
  nodes(): Timed[] {
    let s = 0, px = 0, py = 0; const P = this.x.map(q => ({ x: (q[0] - this.mid * Math.cos(q[2])) / IN, y: (q[1] - this.mid * Math.sin(q[2])) / IN }));
    return this.x.map((q, i) => { const { x, y } = P[i], a = P[Math.max(0, i - 1)], b = P[Math.min(P.length - 1, i + 1)]; if (i) s += Math.hypot(x - px, y - py); px = x; py = y; return { x, y, s, th: Math.atan2(b.x - a.x, b.y - a.y) / D, k: 0, v: Math.hypot(q[3], q[4]) / IN, a: 0, t: i * H, head: 90 - q[2] / D, w: -q[5] / D }; });
  }
}
/** Middle of the wheelbase ahead of the robot's origin, metres. */
const middle = (c: RobotConfig) => { const w = c.drive.groups.flatMap(g => g.wheels.map(k => k.x)); return (w.reduce((a, q) => a + q, 0) / w.length) * IN; };

const END = [4e4, 4e4, 3e3, 300, 300, 30], ONE = END.map((_, i) => END.map((_, j) => +(i === j)));
interface Solved { x: State[]; u: Push[]; ok: boolean; miss: number }
/** How firmly a straight piece at either end holds the robot: how close to its end the pull is full, and the weights for being beside the line and for facing off it. */
const FIRM = { near: 4, side: 1e5, turn: 150 }, EASY = { near: 2, side: 6e3, turn: 40 };
/** Direct single shooting with iLQR for a fixed time, then less and less time until it no longer gets there. */
class Planner {
  private posts: { x: number; y: number; r: number; beside?: boolean }[]; private mpc: DriftMpc; private box: { f: number; t: number; h: number; r: number }; private full: number; private guess: State[] = []; private k: number; private vias: State[]; private pull = 0; private out: number; private in: number; private hard = 1; /** how much of the straight way out and in counts already */ private firm = 1; private line = EASY;
  constructor(c: RobotConfig, m: Model, private mid: number, private a: State, private b: State, s: SwingSpec) {
    this.mpc = new DriftMpc(m); if (s.firm) this.line = FIRM; const o = outline(c); this.posts = [...GOALS.map(g => ({ x: g.x, y: g.y, r: GOAL_R })), ...(s.clear ?? []).map(q => ({ x: q.x * IN, y: q.y * IN, r: 0.052, beside: q.beside }))]; this.box = { f: o.front, t: o.tail, h: o.half, r: o.reach }; this.k = 0.8 * (s.speed ?? 1); this.full = m.perAmp * AMPS; this.out = (s.leave ?? 0) * IN; this.in = (s.arrive ?? 0) * IN;
    this.vias = [a, ...s.points.map(p => [p.x * IN, p.y * IN, 0, 0, 0, 0] as State), b];
  }
  private limits(x: State): [Push, Push] { const l = this.mpc.both(x), m = this.k * this.full; for (const q of l) { q[0] = Math.max(q[0], -m); q[1] = Math.min(q[1], m); } return l; }
  /** How deep the robot is in a goal or wall, and the way out for x, y and heading. */
  private bump(x: State, add: (depth: number, g: [number, number, number]) => void) {
    const c = Math.cos(x[2]), s = Math.sin(x[2]), ox = x[0] - this.mid * c, oy = x[1] - this.mid * s, B = this.box, room = 0.008;
    for (const g of this.posts) { const dx = g.x - ox, dy = g.y - oy; if (Math.abs(dx) > 0.4 || Math.abs(dy) > 0.4 || dx * dx + dy * dy > 0.16) continue; const u = dx * c + dy * s, v = dy * c - dx * s, claw = g.r < GOAL_R && !g.beside && u > B.f && Math.abs(v) < 0.14, F = claw ? B.r : B.f, h = claw ? 0.06 : B.h, pu = clamp(u, B.t, F), pv = clamp(v, -h, h), gap = Math.hypot(u - pu, v - pv), inside = gap < 1e-6;
      const depth = inside ? g.r + Math.min(F - u, u - B.t, h - Math.abs(v)) : g.r + room - gap; if (depth <= 0) continue;
      let nu = u - pu, nv = v - pv; if (inside) { const e = [F - u, u - B.t, h - v, h + v], i = e.indexOf(Math.min(...e)); nu = i === 0 ? 1 : i === 1 ? -1 : 0; nv = i === 2 ? 1 : i === 3 ? -1 : 0; } const n = Math.hypot(nu, nv); nu /= n; nv /= n;
      // The robot moves away from the goal along -n. Turning moves the touching point sideways.
      const lx = pu - this.mid; add(depth, [nu * c - nv * s, nu * s + nv * c, lx * nv - pv * nu]); }
    for (const [u, v] of [[B.r, B.h * 0.5], [B.r, -B.h * 0.5], [B.f, B.h], [B.f, -B.h], [B.t, B.h], [B.t, -B.h]]) { const lx = u - this.mid, rx = lx * c - v * s, ry = lx * s + v * c, px = x[0] + rx, py = x[1] + ry, W = HALF - 0.004; if (Math.abs(px) > W) { const q = Math.sign(px); add(Math.abs(px) - W, [q, 0, -q * ry]); } if (Math.abs(py) > W) { const q = Math.sign(py); add(Math.abs(py) - W, [0, q, q * rx]); } }
  }
  /** Adds a cost ½w(r·x - e)² to the running sums. */
  private costs(k: number, n: number, x: State, line: (w: number, r: number[], e: number) => void) {
    const { a, b } = this, end = k === n;
    if (end) { for (let i = 0; i < 6; i++) line(END[i], ONE[i], x[i] - b[i]); }
    else if (this.pull > 0) { const g = this.guess[k]; for (let i = 0; i < 3; i++) line(this.pull * (i < 2 ? 40 : 2), ONE[i], x[i] - g[i]); }
    if (!end) for (let i = 1; i < this.vias.length - 1; i++) if (k === this.when[i]) for (let j = 0; j < 2; j++) { const e = x[j] - this.vias[i][j]; if (Math.abs(e) > 0.05) line(800, ONE[j], e - Math.sign(e) * 0.05); }
    for (const [p, far] of [[a, this.out], [b, this.in]] as const) if (far) { const c = Math.cos(p[2]), s = Math.sin(p[2]), dx = x[0] - p[0], dy = x[1] - p[1], d = Math.hypot(dx, dy); if (d < Math.abs(far) && (p === a ? k < n * 0.6 : k > n * 0.4)) { const g = Math.min(1, this.line.near * (1 - d / Math.abs(far))); line(this.line.side * g * this.firm, [-s, c, 0, 0, 0, 0], dy * c - dx * s); line(this.line.turn * g, [0, 0, 1, 0, 0, 0], x[2] - p[2]); const z = Math.sign(far), al = z * (dx * c + dy * s); if (al > 0.003) line(6e3, [z * c, z * s, 0, 0, 0, 0], al - 0.003); } }
    this.bump(x, (depth, g) => line(2e4 * this.hard, [g[0], g[1], g[2], 0, 0, 0], depth));
  }
  private when: number[] = [];
  private price(x: State[], u: Push[]) { const n = u.length, f = 0.06 / this.full ** 2; let J = 0; for (let k = 0; k <= n; k++) { this.costs(k, n, x[k], (w, _, e) => { J += 0.5 * w * e * e; }); if (k < n) { J += 0.5 * f * (u[k][0] ** 2 + u[k][1] ** 2); if (k) J += 0.5 * f * 2 * ((u[k][0] - u[k - 1][0]) ** 2 + (u[k][1] - u[k - 1][1]) ** 2); } } return J; }
  private roll(choose: (k: number, x: State) => Push, n: number) { const x: State[] = [[...this.a]], u: Push[] = []; for (let k = 0; k < n; k++) { const l = this.limits(x[k]), q = choose(k, x[k]), p: Push = [clamp(q[0], l[0][0], l[0][1]), clamp(q[1], l[1][0], l[1][1])]; u.push(p); x.push(this.mpc.step(x[k], p, H)); } return { x, u }; }
  /** iLQR with both pushes kept inside their limits. */
  private solve(u0: Push[], most: number) {
    const n = u0.length, f = 0.06 / this.full ** 2, P = new Float64Array(36), Pn = new Float64Array(36), PA = new Float64Array(36), PB = new Float64Array(12), Q = new Float64Array(12), HK = new Float64Array(12), g = new Float64Array(6), gn = new Float64Array(6), ff = Array.from({ length: n }, () => [0, 0]), K = Array.from({ length: n }, () => new Float64Array(12));
    const line = (w: number, r: number[], e: number) => { for (let i = 0; i < 6; i++) { const q = w * r[i]; if (q) { g[i] += q * e; for (let j = 0; j < 6; j++) P[i * 6 + j] += q * r[j]; } } };
    let { x, u } = this.roll(k => u0[k], n), J = this.price(x, u), mu = 1e-6;
    for (let it = 0; it < most; it++) {
      P.fill(0); g.fill(0); this.costs(n, n, x[n], line);
      for (let k = n - 1; k >= 0; k--) {
        const [A, B] = this.mpc.linear(x[k], u[k], H), U = u[k], a = A[0], b = A[1], c2 = A[2], v0 = A[3], v1 = A[4], v2 = A[5];
        // Columns 0 and 1 of A are unit vectors and column 2 only adds the turn of the travelled distance.
        for (let i = 0; i < 6; i++) { const o = i * 6, p0 = P[o], p1 = P[o + 1], p2 = P[o + 2], p3 = P[o + 3], p4 = P[o + 4], p5 = P[o + 5]; PA[o] = p0; PA[o + 1] = p1; PA[o + 2] = p0 * a[2] + p1 * b[2] + p2; for (let q = 3; q < 6; q++) PA[o + q] = p0 * a[q] + p1 * b[q] + p2 * c2[q] + p3 * v0[q] + p4 * v1[q] + p5 * v2[q]; for (let q = 0; q < 2; q++) PB[i * 2 + q] = p0 * B[0][q] + p1 * B[1][q] + p2 * B[2][q] + p3 * B[3][q] + p4 * B[4][q] + p5 * B[5][q]; }
        const S = f * (1 + (k ? 2 : 0) + (k < n - 1 ? 2 : 0)) + mu; let h00 = S, h01 = 0, h11 = S, r0 = f * U[0], r1 = f * U[1]; Q.fill(0);
        if (k) { r0 += 2 * f * (U[0] - u[k - 1][0]); r1 += 2 * f * (U[1] - u[k - 1][1]); } if (k < n - 1) { r0 += 2 * f * (U[0] - u[k + 1][0]); r1 += 2 * f * (U[1] - u[k + 1][1]); }
        for (let q = 0; q < 6; q++) { const b0 = B[q][0], b1 = B[q][1]; h00 += b0 * PB[q * 2]; h01 += b0 * PB[q * 2 + 1]; h11 += b1 * PB[q * 2 + 1]; r0 += b0 * g[q]; r1 += b1 * g[q]; for (let i = 0; i < 6; i++) { Q[i] += b0 * PA[q * 6 + i]; Q[6 + i] += b1 * PA[q * 6 + i]; } }
        const det = 1 / (h00 * h11 - h01 * h01), l = this.limits(x[k]), l0 = l[0][0] - U[0], m0 = l[0][1] - U[0], l1 = l[1][0] - U[1], m1 = l[1][1] - U[1], G = K[k]; let d0 = -(h11 * r0 - h01 * r1) * det, d1 = -(h00 * r1 - h01 * r0) * det, f0 = true, f1 = true;
        if (d0 < l0 || d0 > m0 || d1 < l1 || d1 > m1) {
          const c0 = clamp(d0, l0, m0), c1 = clamp(d1, l1, m1), w1 = -(r1 + h01 * c0) / h11, o1 = clamp(w1, l1, m1), w0 = -(r0 + h01 * c1) / h00, o0 = clamp(w0, l0, m0), cost = (p: number, q: number) => r0 * p + r1 * q + 0.5 * (h00 * p * p + h11 * q * q) + h01 * p * q;
          if (c0 !== d0 && (c1 === d1 || cost(c0, o1) <= cost(o0, c1))) { d0 = c0; d1 = o1; f0 = false; f1 = o1 === w1; } else { d0 = o0; d1 = c1; f1 = false; f0 = o0 === w0; }
        }
        ff[k][0] = d0; ff[k][1] = d1; const both = f0 && f1; for (let q = 0; q < 6; q++) { G[q] = both ? -(h11 * Q[q] - h01 * Q[6 + q]) * det : f0 ? -Q[q] / h00 : 0; G[6 + q] = both ? -(h00 * Q[6 + q] - h01 * Q[q]) * det : f1 ? -Q[6 + q] / h11 : 0; HK[q] = h00 * G[q] + h01 * G[6 + q] + Q[q]; HK[6 + q] = h01 * G[q] + h11 * G[6 + q] + Q[6 + q]; }
        for (let i = 0; i < 6; i++) {
          gn[i] = (i < 2 ? g[i] : i === 2 ? a[2] * g[0] + b[2] * g[1] + g[2] : a[i] * g[0] + b[i] * g[1] + c2[i] * g[2] + v0[i] * g[3] + v1[i] * g[4] + v2[i] * g[5]) + HK[i] * d0 + HK[6 + i] * d1 + G[i] * r0 + G[6 + i] * r1;
          for (let j = i; j < 6; j++) Pn[i * 6 + j] = Pn[j * 6 + i] = (i < 2 ? PA[i * 6 + j] : i === 2 ? a[2] * PA[j] + b[2] * PA[6 + j] + PA[12 + j] : a[i] * PA[j] + b[i] * PA[6 + j] + c2[i] * PA[12 + j] + v0[i] * PA[18 + j] + v1[i] * PA[24 + j] + v2[i] * PA[30 + j]) + HK[i] * G[j] + HK[6 + i] * G[6 + j] + Q[j] * G[i] + Q[6 + j] * G[6 + i];
        }
        P.set(Pn); g.set(gn); this.costs(k, n, x[k], line);
      }
      let better = false, small = false;
      for (const al of [1, 0.5, 0.25, 0.1, 0.03]) { const t = this.roll((k, q) => { const o = x[k], G = K[k]; let p0 = u[k][0] + al * ff[k][0], p1 = u[k][1] + al * ff[k][1]; for (let j = 0; j < 6; j++) { const e = q[j] - o[j]; p0 += G[j] * e; p1 += G[6 + j] * e; } return [p0, p1]; }, n), c = this.price(t.x, t.u); if (c < J) { small = J - c < 1e-3 * J && it > 4; J = c; x = t.x; u = t.u; mu = Math.max(1e-7, mu / 4); better = true; break; } }
      if (small) break; if (!better && (mu *= 30) > 1) break;
    }
    return { x, u, J };
  }
  private miss(x: State[]) { const e = x.at(-1)!, b = this.b; let deep = 0, was = 0; this.bump(x[0], d => { was = Math.max(was, d); }); x.forEach((q, k) => this.bump(q, d => { deep = Math.max(deep, k * H < 0.4 ? d - was : d); })); /* a robot that starts against something is only asked to get off it */ return Math.max(Math.hypot(e[0] - b[0], e[1] - b[1]) / (0.25 * IN), Math.abs(e[2] - b[2]) / (1.5 * D), Math.hypot(e[3], e[4]) / (3 * IN), Math.abs(e[5]) / 0.35, deep / 0.0125); }
  /** Where it would be if it went along the points at an even pace. */
  private aim(n: number) {
    const v = this.vias, L = [0]; for (let i = 1; i < v.length; i++) L.push(L[i - 1] + Math.hypot(v[i][0] - v[i - 1][0], v[i][1] - v[i - 1][1])); const total = L.at(-1)! || 1, ease = (q: number) => q * q * (3 - 2 * q); this.when = L.map(q => { let lo = 0, hi = 1; for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (ease(m) < q / total) lo = m; else hi = m; } return Math.round(lo * n); });
    this.guess = Array.from({ length: n + 1 }, (_, k) => { const e = ease(k / n), s = e * total; let i = 1; while (i < L.length - 1 && L[i] < s) i++; const f = clamp((s - L[i - 1]) / Math.max(1e-6, L[i] - L[i - 1]), 0, 1); return [v[i - 1][0] + (v[i][0] - v[i - 1][0]) * f, v[i - 1][1] + (v[i][1] - v[i - 1][1]) * f, this.a[2] + (this.b[2] - this.a[2]) * e, 0, 0, 0]; });
  }
  /** Leaves out the time a plan stands still before it sets off and after it is there: a plan with time to spare waits. */
  private trim(r: { x: State[]; u: Push[] }) {
    const still = (q: State, p: State) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 0.001 && Math.abs(q[2] - p[2]) < 0.004 && Math.hypot(q[3], q[4]) < 0.03 && Math.abs(q[5]) < 0.05, N = r.u.length; let a = 0, b = 0;
    while (a < N - 6 && still(r.x[a + 1], this.a)) a++; while (b < N - 6 - a && still(r.x[N - b - 1], r.x[N])) b++;
    return a + b ? { x: r.x.slice(a, N + 1 - b), u: r.u.slice(a, N - b) } : r;
  }
  /** Solves it. When that does not get there it tries again from other first guesses: a solver like this can get caught in a poor way round. */
  run(): Solved { let best = this.attempt(1, true); for (const [q, soft] of [[1, false], [0.7, true], [1.3, true]] as const) { if (best.ok) break; const r = this.attempt(q, soft); if (r.ok || r.miss < best.miss) best = r; } return best; }
  /** `long`: how much of the usual time the first guess takes. `soft`: lets it stray from the straight way out and in at first. */
  private attempt(long: number, soft: boolean): Solved {
    const L = this.vias.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - this.vias[i][0], q[1] - this.vias[i][1]), 0), stretch = (u: Push[], n: number) => Array.from({ length: n }, (_, k) => { const q = ((k + 0.5) / n) * u.length - 0.5, i = clamp(Math.floor(q), 0, u.length - 1), j = Math.min(i + 1, u.length - 1), f = clamp(q - i, 0, 1); return [0, 1].map(c => (u[i][c] + (u[j][c] - u[i][c]) * f) * (u.length / n) ** 2) as Push; });
    let n = Math.ceil((0.45 + 2.2 * Math.sqrt(L / 4) + Math.abs(this.b[2] - this.a[2]) * 0.09) * long / H), r: { x: State[]; u: Push[] } = { x: [], u: Array.from({ length: n }, () => [0, 0] as Push) }, best: Solved | null = null;
    this.aim(n); for (const [p, h, w] of soft ? [[1, 0.1, 0.06], [0.1, 0.3, 0.06], [0, 1, 0.06], [0, 1, 1]] : [[1, 0.1, 1], [0.2, 0.3, 1], [0.03, 1, 1], [0, 1, 1]]) { this.pull = p; this.hard = h; this.firm = w; r = this.solve(r.u, 40); }
    for (let i = 0; i < 24; i++) { r = this.trim(r); n = r.u.length; const miss = this.miss(r.x), ok = miss < 1; if (ok) best = { ...r, ok, miss }; else if (best) { if (n >= best.u.length - 1) break; n = best.u.length - 1; this.aim(n); r = this.solve(stretch(best.u, n), 60); continue; } else if (i > 6) return { ...r, ok, miss }; n = Math.max(6, ok ? Math.min(n - 1, Math.round(n * 0.93)) : Math.round(n * 1.12)); this.aim(n); r = this.solve(stretch(r.u, n), 30); }
    return best ?? { ...r, ok: false, miss: this.miss(r.x) };
  }
}
