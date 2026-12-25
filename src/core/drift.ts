// Drift MPC for path steps: the same planner and controller as examples/drift-mpc, so a rehearsed path behaves like the exported one.
// Metres, radians and counter-clockwise angles inside. Keep both in step: tests/drift.test.ts compares them.
import { IN } from './field.ts';
import type { RobotSim } from './sim.ts';
import { robotTree } from './parts.ts';
import { SwingPlan } from './swing.ts';
import { voltTorque, type Timed, type XY } from './path.ts';
import { holonomic, ratedRpm, ratioOf, wheels, type RobotConfig } from './robot.ts';

const G = 9.81, D = Math.PI / 180, R = 2.6, AMPS = 2.5, FRICTION = 0.1, SOFT = 0.05, N = 24, DT = 0.04, STEP = DT;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const slide = (z: number) => z / Math.sqrt(z * z + SOFT * SOFT), slideSlope = (z: number) => { const q = 1 / (z * z + SOFT * SOFT); return SOFT * SOFT * q * Math.sqrt(q); };

// Rubber holds until it slides. It is softened just enough that one step of the controller can follow it.
const grabSoft = (m: Model) => Math.max(SOFT, (m.tread * G * DT * (1 + (m.mass * (m.treadFront ** 2 + m.treadBack ** 2)) / 2 / m.inertia)) / 1.25), grab = (z: number, s: number) => z / Math.sqrt(z * z + s * s), grabSlope = (z: number, s: number) => { const q = 1 / (z * z + s * s); return s * s * q * Math.sqrt(q); };

/** The tracking wheel that rolls sideways, or -1. */
const sideWheel = (c: RobotConfig) => c.sensors.findIndex(s => (s.kind === 'rotation' || s.kind === 'encoder') && s.reads === 'wheel' && Math.abs(Math.sin(s.yaw * D)) > 0.99);
const foreWheel = (c: RobotConfig) => c.sensors.findIndex(s => (s.kind === 'rotation' || s.kind === 'encoder') && s.reads === 'wheel' && Math.abs(Math.cos(s.yaw * D)) > 0.99);
/** Why this robot cannot drift, or null. */
export function driftProblem(c: RobotConfig): 'wheels' | 'scrub' | 'sensor' | null {
  const ws = wheels(c), sides = c.drive.groups.map((g, i) => ({ g, y: ws.filter(w => w.group === i).map(w => Math.sign(w.y)) }));
  if (holonomic(c) || c.drive.groups.length !== 2 || sides.some(s => !s.g.motors.length || !s.y.length || !s.y[0] || s.y.some(y => y !== s.y[0])) || sides[0].y[0] === sides[1].y[0] || ws.some(w => Math.abs(w.uy) > 0.01)) return 'wheels';
  // Rubber on both ends of the robot has to be dragged sideways to turn. If that takes much of the motors, nothing is left to slide with.
  const g = c.drive.groups[0], xs = ws.filter(w => w.type === 'traction').map(w => w.x), drag = (c.drive.tractionMu * (xs.length / ws.length) * c.massKg * G * (Math.max(...xs) - Math.min(...xs))) / 2;
  if (xs.length && drag > 0.4 * ((2 * voltTorque(g) * R * c.drive.efficiency * AMPS) / ws[0].r) * Math.abs(ws[0].y)) return 'scrub';
  return sideWheel(c) < 0 ? 'sensor' : null;
}

export interface Model { mass: number; inertia: number; comX: number; radius: number; track: number; base: number; rollers: number; tread: number; treadFront: number; treadBack: number; rolling: number; grip: number; spin: number; perAmp: number; perSpeed: number }
export function driftModel(c: RobotConfig): Model {
  const ws = wheels(c), rubber = ws.filter(w => w.type === 'traction'), share = rubber.length / ws.length, g = c.drive.groups[0], r = ws[0].r, at = new Map<string, number>(), parts = robotTree(c).bodies.map(b => { const x = (b.parent ? at.get(b.parent)! : 0) + b.p[0]; at.set(b.name, x); return { m: b.kg, x: x + b.com[0], y: b.p[1] + b.com[1], i: b.inertia[2] }; });
  const mass = parts.reduce((a, p) => a + p.m, 0), com = parts.reduce((a, p) => a + p.m * p.x, 0) / mass, mid = ws.reduce((a, w) => a + w.x, 0) / ws.length;
  const spin = c.drive.groups.reduce((a, q) => a + 1.4e-4 * q.wheels.length + q.motors.reduce((s, d) => s + (2.6e-3 * (d.half ? 0.5 : 1)) / (ratedRpm(d) / 100) ** 2 / ratioOf(q, d) ** 2, 0), 0) / (r * r);
  return { mass, inertia: parts.reduce((a, p) => a + p.i + p.m * ((p.x - com) ** 2 + p.y ** 2), 0), comX: com - mid, radius: r, track: Math.abs(ws[0].y), base: Math.max(...ws.map(w => Math.abs(w.x - mid))),
    rollers: 2 * c.drive.rollingResistance * (1 - share), tread: c.drive.tractionMu * share, treadFront: rubber.length ? Math.max(...rubber.map(w => w.x - mid)) : 0, treadBack: rubber.length ? Math.min(...rubber.map(w => w.x - mid)) : 0, rolling: c.drive.rollingResistance, grip: c.drive.mu * (1 - share), spin, perAmp: (voltTorque(g) * R * c.drive.efficiency) / r, perSpeed: (1.04 * 100) / ratedRpm(g.motors[0]) / (ratioOf(g, g.motors[0]) * r) };
}
const totalPush = (m: Model, v: number) => 2 * m.perAmp * clamp((11.5 - m.perSpeed * v) / R, 0, AMPS);
const sideGrip = (m: Model) => 0.45 * (m.grip + m.tread) * m.mass * G;

// ---------- the path ----------
export const DRIFT_SLIP = 78;
interface Ref { x: number; y: number; tangent: number; slip: number; speed: number; turn: number }
export class DriftPlan {
  readonly step: number; readonly ref: Ref[];
  /** Points in inches. `slip` is the largest angle between nose and travel, in degrees. */
  constructor(p: XY[], m: Model, o: { speed?: number; accel?: number; slip?: number } = {}) {
    const k = o.speed ?? 1, accel = Math.min(110, o.accel ?? 110) * IN, vmax = Math.min(55 * k * IN, (0.86 * 12) / m.perSpeed), n = p.length, L = p.slice(1).map((q, i) => Math.hypot(q.x - p[i].x, q.y - p[i].y));
    // Cubic spline with free ends: its curvature has no jumps, so neither has the turning speed.
    const slopes = (v: number[]) => {
      const up: number[] = [], out: number[] = [];
      for (let i = 0; i < n; i++) {
        const end = i === 0 || i === n - 1, j = i ? n - 2 : 0, lo = i === 0 ? 0 : end ? 1 : L[i], hi = i === n - 1 ? 0 : end ? 1 : L[i - 1], di = end ? 2 : 2 * (L[i - 1] + L[i]);
        const r = end ? (3 * (v[j + 1] - v[j])) / L[j] : 3 * ((L[i] * (v[i] - v[i - 1])) / L[i - 1] + (L[i - 1] * (v[i + 1] - v[i])) / L[i]), q = 1 / (di - (i ? lo * up[i - 1] : 0));
        up[i] = hi * q; out[i] = (r - (i ? lo * out[i - 1] : 0)) * q;
      }
      for (let i = n - 2; i >= 0; i--) out[i] -= up[i] * out[i + 1]; return out;
    };
    const X = p.map(q => q.x), Y = p.map(q => q.y), mx = slopes(X), my = slopes(Y), fine: number[][] = [[X[0], Y[0], 0]];
    for (let i = 0; i < n - 1; i++) { const c = Math.max(8, Math.floor(L[i] * 8)); for (let j = 1; j <= c; j++) { const u = j / c, u2 = u * u, u3 = u2 * u, a = 2 * u3 - 3 * u2 + 1, b = (u3 - 2 * u2 + u) * L[i], d = 3 * u2 - 2 * u3, e = (u3 - u2) * L[i], x = a * X[i] + b * mx[i] + d * X[i + 1] + e * mx[i + 1], y = a * Y[i] + b * my[i] + d * Y[i + 1] + e * my[i + 1], w = fine.at(-1)!; fine.push([x, y, w[2] + Math.hypot(x - w[0], y - w[1])]); } }
    const total = fine.at(-1)![2], last = Math.max(4, Math.round(total)), xy: number[][] = []; let f = 1; this.step = (total / last) * IN; const h = this.step;
    for (let i = 0; i <= last; i++) { const s = (total * i) / last; while (f < fine.length - 1 && fine[f][2] < s) f++; const a = fine[f - 1], b = fine[f], u = clamp((s - a[2]) / Math.max(1e-9, b[2] - a[2]), 0, 1); xy.push([(a[0] + (b[0] - a[0]) * u) * IN, (a[1] + (b[1] - a[1]) * u) * IN]); }

    const each = <T>(g: (i: number, a: number, b: number) => T, w = 1) => xy.map((_, i) => g(i, Math.max(0, i - w), Math.min(last, i + w)));
    const smooth = (v: number[], half: (i: number) => number) => v.map((_, i) => { const q = Math.min(Math.floor(half(i)), i, last - i); let s = 0, t = 0; for (let j = -q; j <= q; j++) { const w = q + 1 - Math.abs(j); s += w * v[i + j]; t += w; } return s / t; });
    const tangent = each((_, a, b) => Math.atan2(xy[b][1] - xy[a][1], xy[b][0] - xy[a][0])); for (let i = 1; i <= last; i++) tangent[i] = tangent[i - 1] + wrap(tangent[i] - tangent[i - 1]);
    const bend = smooth(each((_, a, b) => (tangent[b] - tangent[a]) / ((b - a) * h), 2), () => 3);
    // Sliding at slip b, friction f across the nose and a push of f tan(b) along it turn the robot with f / cos(b).
    const hold = 0.9 * (m.rollers + m.tread) * G, most = (o.slip ?? DRIFT_SLIP) * D, rubber = m.tread > 0, rim = (0.9 * 12) / m.perSpeed, lever = Math.abs(m.treadFront + m.treadBack) / 2, outer = (q: number, v: number) => v * (rubber ? 1 + m.track * Math.abs(q) : 1);
    const sideAt = (v: number) => rubber ? k * k * Math.min(hold / Math.cos(most), lever > 0.01 ? (0.5 * Math.min(2 * sideGrip(m), totalPush(m, v)) * m.track) / (lever * m.mass) : Infinity, Math.hypot(hold, (0.6 * Math.min(2 * sideGrip(m), totalPush(m, v))) / m.mass)) : Math.min(80 * k * k * IN, hold / Math.cos(most));
    let v = smooth(bend.map(q => { const top = rubber ? Math.min(vmax, rim / (1 + m.track * Math.abs(q))) : vmax; let w = top; for (let i = 0; i < 12; i++) w = 0.5 * (w + Math.min(top, Math.sqrt(sideAt(w) / Math.max(1e-3, Math.abs(q))))); return w; }), () => 4); v[0] = v[last] = 0; const corner = (i: number) => Math.abs(bend[i]) * v[i] * v[i];
    for (let i = 1; i <= last; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * h * Math.min(accel, (0.8 * totalPush(m, outer(bend[i - 1], v[i - 1]))) / (m.mass + m.spin)) * Math.sqrt(Math.max(0.15, 1 - corner(i - 1) / sideAt(v[i - 1])))));
    for (let i = last - 1; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * h * (rubber ? 0.9 * accel * Math.sqrt(Math.max(0.15, 1 - (corner(i + 1) / sideAt(v[i + 1])) ** 2)) : hold + 0.75 * accel * Math.max(0, 1 - corner(i + 1) / (2.5 * hold)))));
    // Push and friction together have to give exactly the acceleration the path asks for. That fixes where the nose points.
    const along = smooth(each((_, a, b) => (v[b] ** 2 - v[a] ** 2) / (2 * (b - a) * h)), () => 4);
    let slip = bend.map((q, i) => { const across = corner(i), fwd = Math.max(0, along[i]), push = Math.sqrt(Math.max(0, across ** 2 + fwd ** 2 - hold * hold)); return Math.sign(q) * clamp(Math.atan2(across, fwd) - Math.atan2(hold, push), 0, most); });
    for (let i = 0; i < 2; i++) slip = smooth(slip, i => 1.5 + (0.2 * v[i]) / h); // the nose starts to swing before the corner does
    const turn = each((_, a, b) => (tangent[b] + slip[b] - tangent[a] - slip[a]) / ((b - a) * h));
    this.ref = xy.map(([x, y], i) => ({ x, y, tangent: tangent[i], slip: slip[i], speed: v[i], turn: turn[i] }));
  }
  get length() { return (this.ref.length - 1) * this.step; }
  at(s: number): Ref {
    const u = clamp(s / this.step, 0, this.ref.length - 1), i = Math.min(Math.floor(u), this.ref.length - 2), f = u - i, a = this.ref[i], b = this.ref[i + 1], mix = (p: number, q: number) => p + (q - p) * f;
    return { x: mix(a.x, b.x), y: mix(a.y, b.y), tangent: mix(a.tangent, b.tangent), slip: mix(a.slip, b.slip), speed: Math.sqrt(mix(a.speed ** 2, b.speed ** 2)), turn: mix(a.turn, b.turn) };
  }
  nearest(x: number, y: number, from: number) {
    const r = this.ref, start = Math.max(0, Math.floor(from / this.step) - 6), end = Math.min(r.length - 1, start + 24); let best = start, d = Infinity;
    for (let i = start; i <= end; i++) { const q = (r[i].x - x) ** 2 + (r[i].y - y) ** 2; if (q < d) { d = q; best = i; } }
    return clamp(best * this.step + clamp((x - r[best].x) * Math.cos(r[best].tangent) + (y - r[best].y) * Math.sin(r[best].tangent), -this.step, this.step), 0, this.length);
  }
  /** The plan in the form the path maker draws and times. */
  nodes(): Timed[] {
    const h = this.step / IN, c = (a: number) => 90 - a / D; let t = 0;
    return this.ref.map((q, i, r) => { const v = q.speed / IN, w = i ? r[i - 1].speed / IN : 0; if (i) t += (2 * h) / Math.max(1e-6, v + w); const b = r[Math.min(i + 1, r.length - 1)].speed / IN;
      return { x: q.x / IN, y: q.y / IN, s: i * h, th: c(q.tangent), k: -(r[Math.min(i + 1, r.length - 1)].tangent - r[Math.max(0, i - 1)].tangent) / (h * (i && i < r.length - 1 ? 2 : 1)), v, a: (b * b - v * v) / (2 * h), t, head: c(q.tangent + q.slip), w: (-q.turn * q.speed) / D }; });
  }
}

// ---------- the controller ----------
export type State = [x: number, y: number, heading: number, u: number, v: number, w: number]; // speeds in the robot's frame, v to the left
export type Push = [left: number, right: number];
const W = { across: 260, rubber: 600, along: 60, heading: 5, spin: 0.25, effort: 0.1, change: 1, terminal: 5 }, CHASE = { across: 500, rubber: 600, along: 500, heading: 25, spin: 0.25, effort: 0, change: 1, terminal: 3 }; type Weights = typeof W;
const zeros = () => Array.from({ length: N }, (): Push => [0, 0]);

export class DriftMpc {
  off = [0, 0, 0]; private x: State[] = []; private u = zeros(); private old = zeros(); private ff = zeros(); private K: number[][][] = []; private target: { x: number; y: number; c: number; s: number; heading: number; spin: number; k?: number }[] = [];
  private w: Weights; private across: number; private soft: number;
  constructor(private m: Model) { this.soft = grabSoft(m); this.across = m.tread > 0 ? W.rubber : W.across; this.w = W; }
  rate(x: State, p: Push): State {
    const { m, off } = this, [, , a, u, v, w] = x, c = Math.cos(a), s = Math.sin(a), front = m.base - m.comX, rear = -m.base - m.comX, half = 0.5 * m.rollers * G, ff = half * slide(v + front * w), fr = half * slide(v + rear * w), tf = m.treadFront - m.comX, tr = m.treadBack - m.comX, ht = 0.5 * m.tread * G, bf = ht * grab(v + tf * w, this.soft), br = ht * grab(v + tr * w, this.soft);
    return [u * c - v * s, u * s + v * c, w, v * w + (p[0] + p[1]) / (m.mass + m.spin) - m.rolling * G * slide(u) + off[0], -u * w - ff - fr - bf - br + off[1], ((p[1] - p[0]) * m.track - m.mass * (front * ff + rear * fr + tf * bf + tr * br)) / (m.inertia + m.spin * m.track ** 2) + off[2]];
  }
  step(x: State, p: Push, dt: number): State { const k = this.rate(x, p), h = 0.5 * dt, m = this.rate([x[0] + h * k[0], x[1] + h * k[1], x[2] + h * k[2], x[3] + h * k[3], x[4] + h * k[4], x[5] + h * k[5]], p); return [x[0] + dt * m[0], x[1] + dt * m[1], x[2] + dt * m[2], x[3] + dt * m[3], x[4] + dt * m[4], x[5] + dt * m[5]]; }
  linear(x0: State, p: Push, DT = STEP): [number[][], number[][]] {
    const m = this.m, k = this.rate(x0, p), h = DT / 2, a = x0[2] + h * k[2], u = x0[3] + h * k[3], v = x0[4] + h * k[4], w = x0[5] + h * k[5], c = Math.cos(a), s = Math.sin(a), front = m.base - m.comX, rear = -m.base - m.comX;
    const half = 0.5 * m.rollers * G, gf = half * slideSlope(v + front * w), gr = half * slideSlope(v + rear * w), tf = m.treadFront - m.comX, tr = m.treadBack - m.comX, ht = 0.5 * m.tread * G, bf = ht * grabSlope(v + tf * w, this.soft), br = ht * grabSlope(v + tr * w, this.soft), I = m.inertia + m.spin * m.track ** 2, mi = m.mass / I;
    const F = [[-m.rolling * G * slideSlope(u), w, v], [-w, -(gf + gr + bf + br), -u - (gf * front + gr * rear + bf * tf + br * tr)], [0, -mi * (front * gf + rear * gr + tf * bf + tr * br), -mi * (front * front * gf + rear * rear * gr + tf * tf * bf + tr * tr * br)]];
    const V = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], q2 = 0.5 * DT * DT; for (let i = 0; i < 3; i++) { const f = F[i]; for (let j = 0; j < 3; j++) V[i][j] = (i === j ? 1 : 0) + DT * f[j] + q2 * (f[0] * F[0][j] + f[1] * F[1][j] + f[2] * F[2][j]); }
    const t0 = -DT * (u * s + v * c), t1 = DT * (u * c - v * s), A = [[1, 0, t0, 0, 0, 0], [0, 1, t1, 0, 0, 0], [0, 0, 1, 0, 0, 0], [0, 0, 0, V[0][0], V[0][1], V[0][2]], [0, 0, 0, V[1][0], V[1][1], V[1][2]], [0, 0, 0, V[2][0], V[2][1], V[2][2]]], B = [[0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]];
    for (let j = 0; j < 3; j++) { const mu = 0.5 * ((j === 0 ? 1 : 0) + V[0][j]), mv = 0.5 * ((j === 1 ? 1 : 0) + V[1][j]), t = j === 2 ? h : 0; A[0][3 + j] = DT * (c * mu - s * mv) + t0 * t; A[1][3 + j] = DT * (s * mu + c * mv) + t1 * t; A[2][3 + j] = DT * 0.5 * ((j === 2 ? 1 : 0) + V[2][j]); }
    const bu = 1 / (m.mass + m.spin), bw = m.track / I;
    for (let j = 0; j < 2; j++) { const z = j ? bw : -bw, g0 = DT * (bu + h * (F[0][0] * bu + F[0][2] * z)), g1 = DT * h * (F[1][0] * bu + F[1][2] * z), g2 = DT * (z + h * (F[2][0] * bu + F[2][2] * z)); B[0][j] = h * (c * g0 - s * g1); B[1][j] = h * (s * g0 + c * g1); B[2][j] = h * g2; B[3][j] = g0; B[4][j] = g1; B[5][j] = g2; }
    return [A, B];
  }
  /** 2.5 A at most, and near top speed 12 V cannot push even that. */
  private limits(speed: number): Push { const m = this.m, e = m.perSpeed * speed, grip = sideGrip(m); return [Math.max(clamp((-12 - e) / R, -AMPS, 0) * m.perAmp, -grip), Math.min(clamp((12 - e) / R, 0, AMPS) * m.perAmp, grip)]; }
  both(x: State): [Push, Push] { const t = this.m.track * x[5]; return [this.limits(x[3] - t), this.limits(x[3] + t)]; }
  volts(push: number, speed: number) { return clamp((push / this.m.perAmp + FRICTION * slide(speed)) * R + this.m.perSpeed * speed, -12, 12); }
  private cost(k: number, x: State, p: Push) {
    const t = this.target[k], dx = x[0] - t.x, dy = x[1] - t.y, al = dx * t.c + dy * t.s, ac = dy * t.c - dx * t.s, q = this.across * ac * ac + this.w.along * al * al + this.w.heading * (x[2] - t.heading) ** 2 + this.w.spin * (x[5] - t.spin) ** 2, z = t.k ?? 1;
    if (k === N) return 0.5 * this.w.terminal * z * q; const f = 1 / (this.m.perAmp * AMPS) ** 2, o = this.old[k]; return 0.5 * (z * q + f * (this.w.effort * (p[0] ** 2 + p[1] ** 2) + this.w.change * ((p[0] - o[0]) ** 2 + (p[1] - o[1]) ** 2)));
  }
  private roll(start: State, choose: (k: number, x: State) => Push) {
    const x = [start], u: Push[] = []; let cost = 0;
    for (let k = 0; k < N; k++) { const l = this.both(x[k]), p = choose(k, x[k]).map((q, i) => clamp(q, l[i][0], l[i][1])) as Push; u.push(p); cost += this.cost(k, x[k], p); x.push(this.step(x[k], p, DT)); }
    return { x, u, cost: cost + this.cost(N, x[N], [0, 0]) };
  }
  private backward() {
    const W = this.w;
    const f = 1 / (this.m.perAmp * AMPS) ** 2, P = Array.from({ length: 6 }, () => [0, 0, 0, 0, 0, 0]), g = [0, 0, 0, 0, 0, 0];
    const add = (k: number, z: number) => {
      const t = this.target[k], x = this.x[k], dx = x[0] - t.x, dy = x[1] - t.y, al = dx * t.c + dy * t.s, ac = dy * t.c - dx * t.s; z *= t.k ?? 1; const wa = z * W.along, wc = z * this.across, o = (wa - wc) * t.c * t.s;
      P[0][0] += wa * t.c ** 2 + wc * t.s ** 2; P[1][1] += wa * t.s ** 2 + wc * t.c ** 2; P[0][1] += o; P[1][0] += o; P[2][2] += z * W.heading; P[5][5] += z * W.spin;
      g[0] += wa * al * t.c - wc * ac * t.s; g[1] += wa * al * t.s + wc * ac * t.c; g[2] += z * W.heading * (x[2] - t.heading); g[5] += z * W.spin * (x[5] - t.spin);
    };
    add(N, W.terminal);
    for (let k = N - 1; k >= 0; k--) {
      const [A, B] = this.linear(this.x[k], this.u[k]), times = (M: number[][], n: number) => P.map(r => Array.from({ length: n }, (_, j) => { let s = 0; for (let i = 0; i < 6; i++) s += r[i] * M[i][j]; return s; })), under = (a: number[][], i: number, b: number[][], j: number) => { let s = 0; for (let q = 0; q < 6; q++) s += a[q][i] * b[q][j]; return s; };
      const PA = times(A, 6), PB = times(B, 2), H = [0, 1].map(a => [0, 1].map(b => under(B, a, PB, b) + (a === b ? f * (W.effort + W.change) : 0))), Q = [0, 1].map(a => A.map((_, j) => under(B, a, PA, j)));
      const u = this.u[k], r = [0, 1].map(a => { let s = f * (W.effort * u[a] + W.change * (u[a] - this.old[k][a])); for (let q = 0; q < 6; q++) s += B[q][a] * g[q]; return s; });
      // Best change of the two pushes inside their limits, trying each clamp in turn.
      const lim = this.both(this.x[k]), lo = lim.map((l, a) => l[0] - u[a]), hi = lim.map((l, a) => l[1] - u[a]), det = 1 / (H[0][0] * H[1][1] - H[0][1] * H[1][0]); let d = [-(H[1][1] * r[0] - H[0][1] * r[1]) * det, -(H[0][0] * r[1] - H[1][0] * r[0]) * det]; const free = [true, true];
      if (d.some((q, a) => q < lo[a] || q > hi[a])) {
        let best = Infinity, pick = [0, 0];
        for (const a of [0, 1]) { const o = 1 - a, ca = clamp(d[a], lo[a], hi[a]), raw = -(r[o] + H[o][a] * ca) / H[o][o], co = clamp(raw, lo[o], hi[o]), c = r[a] * ca + r[o] * co + 0.5 * (H[a][a] * ca * ca + H[o][o] * co * co) + H[a][o] * ca * co; if (ca !== d[a] && c < best) { best = c; pick = a ? [co, ca] : [ca, co]; free[a] = false; free[o] = co === raw; } }
        d = pick;
      }
      this.ff[k] = d as Push; const K = free[0] && free[1] ? [Q[0].map((q, j) => -(H[1][1] * q - H[0][1] * Q[1][j]) * det), Q[1].map((q, j) => -(H[0][0] * q - H[1][0] * Q[0][j]) * det)] : [0, 1].map(a => Q[a].map(q => (free[a] ? -q / H[a][a] : 0))); this.K[k] = K;
      const gn = g.map((_, i) => { let s = 0; for (let q = 0; q < 6; q++) s += A[q][i] * g[q]; return s; }), HK = [0, 1].map(a => Q[a].map((q, j) => H[a][0] * K[0][j] + H[a][1] * K[1][j] + q)), Pn = P.map(() => [0, 0, 0, 0, 0, 0]);
      for (let i = 0; i < 6; i++) { gn[i] += HK[0][i] * d[0] + HK[1][i] * d[1] + K[0][i] * r[0] + K[1][i] * r[1]; for (let j = i; j < 6; j++) Pn[i][j] = Pn[j][i] = under(A, i, PA, j) + HK[0][i] * K[0][j] + HK[1][i] * K[1][j] + Q[0][j] * K[0][i] + Q[1][j] * K[1][i]; }
      for (let i = 0; i < 6; i++) { g[i] = gn[i]; for (let j = 0; j < 6; j++) P[i][j] = Pn[i][j]; } add(k, 1);
    }
  }
  /** Follows a swing (swing.ts): a pose for every moment, so along and across count the same. It starts from the pushes of the plan every time, because its sharp changes would blur if the last solution were carried on. */
  chase(now: State, p: SwingPlan, t: number): Push {
    this.off = [0, 0, 0]; // in the second a swing takes, what the model gets wrong cannot be told from noise
    this.w = CHASE; this.across = this.w.across; this.target = Array.from({ length: N + 1 }, (_, k) => { const q = p.at(t + k * DT); return { x: q[0], y: q[1], c: 1, s: 0, heading: q[2], spin: q[5], k: 1 }; });
    const turns = Math.round((now[2] - this.target[0].heading) / (2 * Math.PI)) * 2 * Math.PI; for (const q of this.target) q.heading += turns; const r = this.roll(now, (k, x) => p.guide(t + k * DT, DT, x)); this.u = r.u; return this.iterate(now, 0);
  }
  solve(now: State, path: DriftPlan, s: number, period: number): Push {
    this.w = W; this.target = []; for (let k = 0, at = s; k <= N; k++) { const r = path.at(at); this.target.push({ x: r.x, y: r.y, c: Math.cos(r.tangent), s: Math.sin(r.tangent), heading: r.tangent + r.slip, spin: r.turn * r.speed }); at += Math.max(r.speed, 0.12) * DT; }
    const turns = Math.round((now[2] - this.target[0].heading) / (2 * Math.PI)) * 2 * Math.PI; for (const t of this.target) t.heading += turns; return this.iterate(now, period);
  }
  private iterate(now: State, period: number, most = 2): Push {
    const f = clamp(period / DT, 0, 1); for (let k = 0; k + 1 < N; k++) this.u[k] = this.u[k].map((q, i) => q + f * (this.u[k + 1][i] - q)) as Push;
    this.old = this.u.map(q => [...q] as Push); let best = this.roll(now, k => this.u[k]); this.x = best.x; this.u = best.u;
    for (let i = 0; i < most; i++) {
      this.backward(); const go = (a: number) => this.roll(now, (k, x) => { const o = this.x[k], K = this.K[k]; return this.u[k].map((q, j) => { let z = q + a * this.ff[k][j]; for (let n = 0; n < 6; n++) z += K[j][n] * (x[n] - o[n]); return z; }) as Push; });
      let t = go(1); if (!(t.cost < best.cost)) t = go(0.35); if (!(t.cost < best.cost)) break; best = t; this.x = t.x; this.u = t.u;
    }
    return this.u[0];
  }
}

/** Drives a robot along a plan from its own sensors: drive encoders, inertial sensor and sideways tracking wheel. */
export class Drifter {
  done = false; private m: Model; private mpc: DriftMpc; private x: State; private push: Push = [0, 0]; private last: { d: number[]; a: number; s: number; f: number }; private s = 0; private lead = 0; private aligned = false; private waited = 0; private wind = 0; private side: number; private fore: number; private sides: { i: number; left: boolean }[]; private mid: number;
  constructor(private r: RobotSim, readonly plan: DriftPlan | SwingPlan, from: { x: number; y: number; heading: number }, speed = 0) {
    const c = r.cfg, a = (90 - from.heading) * D; this.m = driftModel(c); this.mpc = new DriftMpc(this.m); this.side = sideWheel(c); this.fore = plan instanceof SwingPlan ? foreWheel(c) : -1; this.mid = r.wheelDefs.reduce((q, w) => q + w.x, 0) / r.wheelDefs.length + this.m.comX;
    this.sides = c.drive.groups.map((_, i) => ({ i, left: r.wheelDefs.find(w => w.group === i)!.y > 0 })); this.x = [from.x * IN + this.mid * Math.cos(a), from.y * IN + this.mid * Math.sin(a), a, speed * IN, 0, 0]; this.last = this.read();
  }
  /** Travel or speed of each side at the rim, left first. */
  private shaft(what: 'pos' | 'vel') { const o = [0, 0]; for (const { i, left } of this.sides) { const g = this.r.cfg.drive.groups[i], d = g.motors[0]; o[left ? 0 : 1] = Math.sign(d.port) * this.r.motors.get(Math.abs(d.port))![what] * ratioOf(g, d) * this.m.radius; } return o; }
  private rolled(i: number, sign: number) { const q = this.r.cfg.sensors[i]; return Math.sign(sign) * (this.r.rig.list[i].r.v[0] ?? 0) * (q.kind === 'rotation' ? 0.01 : 1) * D * ((q.dia ?? 2) / 2) * IN; }
  private read() { const c = this.r.cfg.sensors, i = this.side, k = this.fore; return { d: this.shaft('pos'), a: -this.r.imu.rotation * D, s: this.rolled(i, Math.sin(c[i].yaw * D)), f: k < 0 ? 0 : this.rolled(k, Math.cos(c[k].yaw * D)) }; }
  /** Where it thinks it is: inches and compass degrees. */
  get pose() { const [x, y, a, u, v] = this.x, c = Math.cos(a), s = Math.sin(a); return { x: (x - this.mid * c) / IN, y: (y - this.mid * s) / IN, heading: 90 - a / D, vx: (u * c - v * s) / IN, vy: (u * s + v * c) / IN }; }
  tick(dt = 0.01) {
    const now = this.read(), was = this.last, turn = now.a - was.a, rims = [0, 1].map(i => now.d[i] - this.last.d[i] + (i ? -1 : 1) * this.m.track * turn), left = now.s - this.last.s - turn * (this.r.cfg.sensors[this.side].x * IN - this.mid), x = this.x, lead = this.m.tread > 0 ? 0.5 * dt * x[5] : 0, facing = x[2] - this.lead + turn + lead, mid = facing - turn / 2, c = Math.cos(mid), s = Math.sin(mid); this.last = now;
    const g = this.mpc.step(x, this.push, dt), speeds = this.shaft('vel').map((q, i) => q + (i ? -1 : 1) * this.m.track * (turn / dt)), trust = this.m.tread > 0 ? speeds.map(q => 1 / (0.0064 + (q - g[3]) ** 2)) : [1, 1], both = (q: number[]) => (q[0] * trust[0] + q[1] * trust[1]) / (trust[0] + trust[1]), free = this.fore < 0 ? 0 : now.f - was.f + turn * this.r.cfg.sensors[this.fore].y * IN, fwd = this.fore < 0 ? both(rims) : free, eu = (this.fore < 0 ? both(speeds) : free / dt) - g[3], ev = left / dt - g[4], ew = turn / dt - g[5], o = this.mpc.off, k = 0.04 / dt;
    this.x = [x[0] + fwd * c - left * s, x[1] + fwd * s + left * c, facing, g[3] + 0.5 * eu, g[4] + 0.6 * ev, g[5] + 0.6 * ew];
    this.lead = lead; this.mpc.off = [clamp(o[0] + k * eu, -1.5, 1.5), clamp(o[1] + k * ev, -1.5, 1.5), clamp(o[2] + k * ew, -8, 8)];
    if (this.plan instanceof SwingPlan) return this.swing(this.plan, dt); const plan = this.plan;
    if (!this.aligned && !this.align(plan, dt)) return; this.s = Math.max(this.s, plan.nearest(this.x[0], this.x[1], this.s));
    if (plan.length - this.s < IN && Math.hypot(this.x[3], this.x[4]) < 4 * IN) { this.done = true; return this.send([0, 0]); }
    this.send(this.mpc.solve(this.x, plan, this.s, dt));
  }
  private swing(p: SwingPlan, dt: number) {
    const t = this.s, b = p.x.at(-1)!, x = this.x; this.s += dt;
    if (t >= p.time && ((Math.hypot(x[0] - b[0], x[1] - b[1]) < 0.4 * IN && Math.abs(wrap(x[2] - b[2])) < 2 * D && Math.hypot(x[3], x[4]) < 4 * IN && Math.abs(x[5]) < 0.6) || t > p.time + 0.4)) { this.done = true; return this.send([0, 0]); }
    this.send(this.mpc.chase(this.mpc.step(x, this.push, dt), p, t + dt));
  }
  /** From rest it turns to face along the path first. The last 15 degrees it does on the way. */
  private align(plan: DriftPlan, dt: number) {
    const q = plan.at(0), x = this.x, e = wrap(q.tangent + q.slip - x[2]); this.waited += dt; if (this.waited > 1 || Math.abs(e) < 15 * D || Math.hypot(x[3], x[4]) > 8 * IN) return (this.aligned = true);
    this.wind = Math.abs(x[5]) < 0.2 ? this.wind + Math.sign(e) * 25 * dt : this.wind * (1 - 8 * dt); const most = 0.8 * this.m.perAmp * AMPS, f = clamp((this.m.inertia * (150 * e - 20 * x[5])) / (2 * this.m.track) + this.wind, -most, most); this.send([-f, f]); return false;
  }
  private send(p: Push) { this.push = p; const X = this.plan instanceof SwingPlan && !this.done ? this.mpc.step(this.x, p, 0.02) : this.x; for (const { i, left } of this.sides) { const v = this.mpc.volts(p[left ? 0 : 1], X[3] + (left ? -1 : 1) * this.m.track * X[5]); for (const d of this.r.cfg.drive.groups[i].motors) this.r.command(d.port, 'voltage', this.done ? 0 : v * 1000); } }
}
