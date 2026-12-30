// Curves through points, and their timing (2D motion profiling). Inches, seconds and compass degrees.
import { IN } from './field.ts';
import { holonomic, outline, ratedRpm, ratioOf, speedAlong, wheels, type RobotConfig } from './robot.ts';
import { stallPerVolt } from './motor.ts';
import { SwingPlan, type SwingSpec } from './swing.ts';
import { DriftPlan, driftModel, driftProblem } from './drift.ts';

export interface XY { x: number; y: number }
/** A point of a curve. `s` is the distance along it, `th` the way it goes, `k` how fast that changes in radians per inch, clockwise positive. */
export interface Node extends XY { s: number; th: number; k: number }
/** A timed point. `v` in in/s, `a` in in/s², `head` is where the robot faces and `w` its turning speed in deg/s. */
export interface Timed extends Node { v: number; a: number; t: number; head: number; w: number }
const D = Math.PI / 180, turn = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180, STEP = 0.5;
export const bearing = (a: XY, b: XY) => Math.atan2(b.x - a.x, b.y - a.y) / D;

/** A smooth curve through every point. `from` and `to` fix the direction at its ends. */
export function curve(points: XY[], from?: number, to?: number): Node[] {
  const p = points.filter((q, i) => !i || Math.hypot(q.x - points[i - 1].x, q.y - points[i - 1].y) > 0.05); if (p.length < 2) return p.map(q => ({ x: q.x, y: q.y, s: 0, th: from ?? to ?? 0, k: 0 }));
  const n = p.length - 1, len = p.slice(1).map((q, i) => Math.hypot(q.x - p[i].x, q.y - p[i].y)), dir = (d: number) => [Math.sin(d * D), Math.cos(d * D)];
  const slope = p.slice(1).map((q, i) => [(q.x - p[i].x) / len[i], (q.y - p[i].y) / len[i]]);
  const m = p.map((_, i) => i && i < n ? [0, 1].map(c => (slope[i - 1][c] * len[i] + slope[i][c] * len[i - 1]) / (len[i - 1] + len[i])) : [0, 0]);
  const end = (fix: number | undefined, i: number, j: number) => fix !== undefined ? dir(fix) : n === 1 ? slope[0] : [0, 1].map(c => 1.5 * slope[i][c] - 0.5 * m[j][c]); // free ends stay as straight as they can
  m[0] = end(from, 0, 1); m[n] = end(to, n - 1, n - 1); if (n === 1 && from !== undefined && to === undefined) m[1] = [0, 1].map(c => 1.5 * slope[0][c] - 0.5 * m[0][c]); if (n === 1 && to !== undefined && from === undefined) m[0] = [0, 1].map(c => 1.5 * slope[0][c] - 0.5 * m[1][c]);
  const fine: XY[] = [{ ...p[0] }];
  for (let i = 0; i < n; i++) { const L = len[i], c = Math.max(8, Math.ceil(L * 8)); for (let j = 1; j <= c; j++) { const u = j / c, a = 2 * u ** 3 - 3 * u ** 2 + 1, b = (u ** 3 - 2 * u ** 2 + u) * L, d = 3 * u ** 2 - 2 * u ** 3, e = (u ** 3 - u ** 2) * L; fine.push({ x: a * p[i].x + b * m[i][0] + d * p[i + 1].x + e * m[i + 1][0], y: a * p[i].y + b * m[i][1] + d * p[i + 1].y + e * m[i + 1][1] }); } }
  const at = [0]; for (let i = 1; i < fine.length; i++) at.push(at[i - 1] + Math.hypot(fine[i].x - fine[i - 1].x, fine[i].y - fine[i - 1].y));
  const total = at.at(-1)!, N = Math.max(2, Math.ceil(total / STEP)), out: Node[] = []; // even spacing makes the curvature and the timing simple
  for (let i = 0, j = 0; i <= N; i++) { const s = (total * i) / N; while (j < at.length - 2 && at[j + 1] < s) j++; const u = (s - at[j]) / Math.max(1e-9, at[j + 1] - at[j]); out.push({ x: fine[j].x + (fine[j + 1].x - fine[j].x) * u, y: fine[j].y + (fine[j + 1].y - fine[j].y) * u, s, th: 0, k: 0 }); }
  out.forEach((q, i) => { q.th = i === 0 && from !== undefined ? from : i === N && to !== undefined ? to : bearing(out[Math.max(0, i - 1)], out[Math.min(N, i + 1)]); });
  out.forEach((q, i) => { const a = out[Math.max(0, i - 1)], b = out[Math.min(N, i + 1)]; q.k = (turn(b.th - a.th) * D) / (b.s - a.s); }); return out;
}

/** What a robot can do, from its motors, gearing, weight and wheels. `side` is the sideways pull its tyres hold in a curve, `turn` in deg/s. */
export interface Limits { v: number; free: number; push: number; accel: number; side: number; half: number; turn: number; /** share of the drive force that dragging the tyres sideways through a bend takes */ scrub: number; /** the drive said itself how hard to speed up, on rollers */ asked?: boolean }
export function limitsOf(c: RobotConfig, speed = 1, accel?: number): Limits {
  const ws = wheels(c), grips = ws.some(k => k.type === 'traction'), strafes = holonomic(c), free = Math.min(speedAlong(c, 1, 0), strafes ? speedAlong(c, 0, 1) : Infinity) * 0.955;
  let force = 0; for (const g of c.drive.groups) { const mine = ws.filter(k => c.drive.groups[k.group] === g && Math.abs(k.ux) > 0.05); if (mine.length) force += (12 * voltTorque(g) * c.drive.efficiency * Math.abs(mine[0].ux)) / (mine[0].r * mine[0].gain); }
  const push = Math.min(force / c.massKg / IN, c.drive.mu * 386), most = Math.min(push * 0.7, 110 * Math.min(1, c.drive.mu));
  const half = Math.max(...ws.map(k => Math.abs(k.y))) / IN, drag = ws.reduce((a, k) => a + (k.type === 'traction' ? Math.abs(k.x) / IN : 0), 0) / ws.length;
  const asked = strafes && accel !== undefined; // a drive on rollers may be asked for more than the careful pace it keeps by itself, up to what its motors and wheels can hold
  return { v: free * 0.85 * speed, free, push, accel: Math.min(accel ?? most, asked ? Math.max(most, Math.min(push, (0.46 * force) / c.massKg / IN)) : most), side: asked ? Math.max(90, Math.min(accel, 250) * 0.8) : strafes ? 90 : grips ? 75 : 6, half, turn: asked && accel > most ? 360 : 220, scrub: strafes ? 0 : Math.min(0.85, (c.drive.tractionMu * 386 * drag) / half / push), ...(asked ? { asked } : {}) };
}
/** Shaft torque of a drive group for each volt at the motors, N·m. */
export const voltTorque = (g: RobotConfig['drive']['groups'][number]) => g.motors.reduce((a, d) => a + stallPerVolt(ratedRpm(d), !!d.half) / ratioOf(g, d), 0);

/** Times a curve: as fast as the limits allow everywhere, starting and ending at rest. `heads` gives a strafing robot its own heading; others face along the curve, or away from it with `back`. */
export function profile(path: Node[], l: Limits, o: { back?: boolean; heads?: [number, number]; /** no faster than `v` in the last `inches` */ slow?: { inches: number; v: number } } = {}): Timed[] {
  const total = path.at(-1)?.s ?? 0, by = o.heads ? turn(o.heads[1] - o.heads[0]) : 0, ease = (u: number) => u * u * (3 - 2 * u), slope = (u: number) => 6 * u * (1 - u);
  const out: Timed[] = path.map(q => ({ ...q, v: 0, a: 0, t: 0, w: 0, head: o.heads ? o.heads[0] + by * ease(total ? q.s / total : 1) : q.th + (o.back ? 180 : 0) }));
  const spin = (q: Node) => (o.heads ? (by * D * slope(total ? q.s / total : 0)) / Math.max(total, 1e-6) : q.k); // radians turned per inch
  out.forEach(q => { const k = Math.abs(spin(q)); q.v = Math.min(l.v / (1 + k * l.half), l.free * (1 - l.scrub * Math.min(1, k / 0.02)), Math.sqrt(l.side / Math.max(1e-6, Math.abs(q.k))), (l.turn * D) / Math.max(1e-6, k)); });
  if (o.slow) for (const q of out) if (total - q.s <= o.slow.inches) q.v = Math.min(q.v, o.slow.v);
  if (out.length) { out[0].v = 0; out.at(-1)!.v = 0; }
  // Motors have less left to accelerate with the faster they already spin.
  for (let i = 1; i < out.length; i++) { const a = out[i - 1], ds = out[i].s - a.s, acc = Math.max(4, Math.min(l.accel, l.push * (0.95 - a.v / l.free))); out[i].v = Math.min(out[i].v, Math.sqrt(a.v ** 2 + 2 * acc * ds)); }
  for (let i = out.length - 2; i >= 0; i--) { const b = out[i + 1]; out[i].v = Math.min(out[i].v, Math.sqrt(b.v ** 2 + 2 * l.accel * (b.s - out[i].s))); }
  for (let i = 1; i < out.length; i++) { const a = out[i - 1], b = out[i], ds = b.s - a.s; b.t = a.t + (2 * ds) / Math.max(1e-6, a.v + b.v); a.a = (b.v ** 2 - a.v ** 2) / (2 * ds); }
  out.forEach(q => { q.w = (spin(q) * q.v) / D; }); return out;
}
/** The timed path between its points. */
export function sample(p: Timed[], t: number): Timed {
  const last = p.at(-1)!; if (t >= last.t) return { ...last, v: 0, a: 0, w: 0 }; let a = 0, b = p.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (p[m].t <= t) a = m; else b = m; }
  const A = p[a], B = p[b], dt = Math.max(0, t - A.t), ds = Math.min(B.s - A.s, A.v * dt + 0.5 * A.a * dt * dt), u = ds / Math.max(1e-9, B.s - A.s), mix = (x: number, y: number) => x + (y - x) * u;
  return { x: mix(A.x, B.x), y: mix(A.y, B.y), s: A.s + ds, th: A.th + turn(B.th - A.th) * u, k: mix(A.k, B.k), v: Math.max(0, A.v + A.a * dt), a: A.a, t, head: A.head + turn(B.head - A.head) * u, w: mix(A.w, B.w) };
}

/** Planned swings, newest last. Planning one takes some 50 ms, and drawing a routine asks for the same ones again and again. */
const swings = new Map<string, SwingPlan>();
function swing(c: RobotConfig, from: XY & { heading: number }, s: SwingSpec): SwingPlan {
  const m = driftModel(c), key = JSON.stringify([m, outline(c), from.x, from.y, from.heading, s.points, s.x, s.y, s.heading, s.speed, s.spin, s.leave, s.arrive, s.firm, s.clear]), was = swings.get(key), p = was ?? new SwingPlan(c, from, s, m);
  swings.delete(key); swings.set(key, p); if (swings.size > 100) swings.delete(swings.keys().next().value!); return p;
}
/** The curve a path step drives from where the robot stands. `aim` is the heading it turns to first; null when it can set off as it is. */
export function planPath(c: RobotConfig, from: XY & { heading: number }, s: { mode?: string; points: XY[]; x: number; y: number; heading?: number; dir?: 'forward' | 'back'; speed?: number; accel?: number; slip?: number; spin?: 'left' | 'right'; leave?: number; arrive?: number; firm?: boolean; from?: XY & { heading: number }; nudge?: XY; slow?: { inches: number; speed: number }; clear?: (XY & { beside?: boolean })[] }): { nodes: Timed[]; back: boolean; aim: number | null; drift?: DriftPlan | SwingPlan } {
  const pts = [{ x: from.x, y: from.y }, ...s.points, { x: s.x, y: s.y }], l = limitsOf(c, s.speed, s.accel), slow = s.slow && { inches: s.slow.inches, v: limitsOf(c, s.slow.speed).v };
  if (s.mode === 'swing' && !driftProblem(c)) { const own = s.from && Math.hypot(s.from.x - from.x, s.from.y - from.y) < 6 && Math.abs(turn(s.from.heading - from.heading)) < 20 ? s.from : from, plan = swing(c, own, { ...s, heading: s.heading ?? from.heading }), drift = own !== from || s.nudge ? plan.bend(own, from, s.nudge) : plan; return { nodes: drift.nodes(), back: false, aim: null, drift }; }
  if (s.mode === 'drift' && !driftProblem(c)) {
    const p = pts.filter((q, i) => !i || Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) > 0.5);
    if (p.length > 1 && p.reduce((a, q, i) => a + (i ? Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y) : 0), 0) > 6) { const drift = new DriftPlan(p, driftModel(c), s); return { nodes: drift.nodes(), back: false, aim: null, drift }; }
  }
  if (holonomic(c)) return { nodes: profile(curve(pts), l, { heads: [from.heading, s.heading ?? from.heading], slow }), back: false, aim: null as number | null };
  const first = bearing(pts[0], pts[1]), last = bearing(pts.at(-2)!, pts.at(-1)!), off = (a: number, b: number) => Math.abs(turn(a - b));
  const cost = (r: number) => off(first + r, from.heading) + (s.heading === undefined ? 0 : off(s.heading, last + r)), back = s.dir ? s.dir === 'back' : cost(180) + 25 < cost(0), r = back ? 180 : 0;
  // Rubber wheels can leave along their own heading and bend into the curve. Rollers would slide, so those robots turn first.
  const grips = l.side > 50, roll = grips && off(first + r, from.heading) < 50, path = curve(pts, roll ? from.heading + r : undefined, s.heading === undefined ? undefined : s.heading + r);
  return { nodes: profile(path, l, { back, slow }), back, aim: roll ? null : path[0].th + r };
}
