// Shows your own robot where it will be when the server gets what you press now, so a long line does not make it feel heavy.
// The rest of the field stays as the server last told it. Nothing here reaches the server: it is a picture only.
import { GOALS, HALF, IN, type Alliance } from '../core/field.ts';
import { groupFree, holonomic, outline, wheels, type RobotConfig } from '../core/robot.ts';
import { topSpeed } from '../core/routine.ts';
import type { Pad } from '../core/session.ts';
import type { FromWorker, Setup, Status } from '../worker/protocol.ts';

/** Not worth it below this delay there and back, ms, and never further ahead than this, s. `own`: ms that a match takes without any delay on the line, from a key to the picture. */
export const LEAD = { from: 12, most: 0.42, own: 36 };
const IDLE: Pad = { axes: [0, 0, 0, 0], buttons: 0 }, STEP = 0.01, GOAL = 0.0713, ROBOT = 0.36, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), dz = (v: number) => (Math.abs(v) < 6 ? 0 : (v / 127) * (0.35 + 0.65 * Math.abs(v / 127)));
export interface Place { x: number; y: number; a: number }
interface Sample extends Place { t: number }
/** How a robot answers the sticks: the same commands as `DriverControl`, and a drive that pulls less the faster it goes. */
class Drive {
  private ws; private top: number; private holo: boolean; private grip: number;
  constructor(c: RobotConfig, private side: Alliance) { this.ws = wheels(c).filter(k => c.drive.groups[k.group].motors.length).map(k => ({ ...k, free: (groupFree(c.drive.groups[k.group]) * k.r) / IN })); this.top = topSpeed(c); this.holo = holonomic(c); this.grip = (this.holo ? 4.2 : 5.2) * Math.min(1.2, c.drive.mu / 0.7); }
  /** Moves the velocity on by `dt` seconds. m/s and rad/s, on the field. */
  step(v: Place, a: number, p: Pad, dt: number) {
    const lx = dz(p.axes[0]) * this.top, ly = dz(p.axes[1]) * this.top, w = dz(p.axes[2]) * 320, c = Math.cos(a), s = Math.sin(a); let f = ly, r = lx;
    if (this.holo && p.face === 'robot') { /* the sticks already mean the robot's own sides */ } else if (this.holo) { const up = ((typeof p.face === 'number' ? 90 - p.face : this.side === 'red' ? 0 : 180) * Math.PI) / 180, gx = ly * Math.cos(up) + lx * Math.sin(up), gy = ly * Math.sin(up) - lx * Math.cos(up); f = gx * c + gy * s; r = gx * s - gy * c; } else r = 0;
    const om = (-w * Math.PI) / 180, full = Math.max(1, ...this.ws.map(k => Math.abs((f * k.ux - r * k.uy + (om * (k.x * k.uy - k.y * k.ux)) / IN) / k.gain) / k.free)), to = { x: ((f * c + r * s) * IN) / full, y: ((f * s - r * c) * IN) / full, a: (om * 1.05) / full };
    const ex = to.x - v.x, ey = to.y - v.y, e = Math.hypot(ex, ey), fast = Math.hypot(to.x, to.y) / (this.top * IN || 1), pull = e && Math.min(e * (8 - 3 * Math.min(1, fast)), this.grip * (fast < 0.05 ? 1.25 : 1)) * dt; if (e) { v.x += (ex / e) * pull; v.y += (ey / e) * pull; } v.a += (to.a - v.a) * (1 - Math.exp(-dt * (this.holo ? 24 : 13) * (1 - 0.6 * Math.min(1, fast))));
  }
}
export class Lead {
  private drive: Drive; private pads: { at: number; p: Pad }[] = []; private seen: Sample[] = []; private trust = 1; private turn = 1; private box; private goals; private last: Place | null = null; private ease: Place = { x: 0, y: 0, a: 0 };
  constructor(c: RobotConfig, side: Alliance, bare = false /* or another game, whose goals stand elsewhere */) { this.drive = new Drive(c, side); this.goals = bare ? [] : GOALS; this.box = outline(c); }
  clear() { this.pads = []; this.seen = []; this.trust = this.turn = 1; this.last = null; this.ease = { x: 0, y: 0, a: 0 }; }
  /** What the sticks say from `at` on, in ms of this computer. */
  press(p: Pad, at: number) { this.pads.push({ at, p }); while (this.pads.length > 2 && this.pads[1].at < at - 1500) this.pads.shift(); }
  /** Where the server had the robot at its time `t`, in s. */
  told(t: number, p: Place) { const l = this.seen.at(-1); if (l && t < l.t) this.clear(); if (l && t <= l.t) return; this.seen.push({ t, ...p }); while (this.seen.length > 60) this.seen.shift(); }
  private at(t: number): Sample { const q = this.seen; let i = q.length - 1; while (i > 0 && q[i - 1].t >= t) i--; const b = q[i], a = q[Math.max(0, i - 1)], k = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 1; return { t, x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, a: a.a + wrap(b.a - a.a) * k }; }
  private speed(t: number): Place { const a = this.at(t - 0.02), b = this.at(t + 0.02), d = Math.max(0.01, Math.min(this.seen.at(-1)!.t, t + 0.02) - Math.max(this.seen[0].t, t - 0.02)); return { x: (b.x - a.x) / d, y: (b.y - a.y) / d, a: wrap(b.a - a.a) / d }; }
  /** Drives on from `p` for `s` seconds that end at `now`, in ms of this computer. */
  private run(p: Place, v: Place, now: number, s: number, near: Place[], held: boolean) {
    const q = { ...p }, d = { x: 0, y: 0, a: 0 }, deep = held ? this.out(p, near) : [];
    for (let at = now - s * 1000, k = 0; at < now - 0.01;) { // in steps that end where the sticks changed, or the picture would jump by a part of a step
      while (k < this.pads.length && this.pads[k].at <= at + 0.01) k++; const dt = Math.min(STEP, (now - at) / 1000, k < this.pads.length ? (this.pads[k].at - at) / 1000 : 1), pad = this.pads[k - 1]?.p ?? IDLE; at += dt * 1000;
      this.drive.step(v, q.a, pad, dt); d.x += v.x * dt * this.trust; d.y += v.y * dt * this.trust; d.a += v.a * dt * this.turn; q.x = p.x + d.x; q.y = p.y + d.y; q.a = p.a + d.a;
      if (held) this.out(q, near).forEach((o, j) => { const more = o.d - Math.max(0, deep[j].d); if (more > 0) { d.x += o.x * more; d.y += o.y * more; const w = v.x * o.x + v.y * o.y; if (w < 0) { v.x -= w * o.x; v.y -= w * o.y; } q.x = p.x + d.x; q.y = p.y + d.y; } });
    }
    return { ...d, v };
  }
  /** How deep the robot is in each wall, goal and other robot, and the way out. */
  private out(p: Place, near: Place[]): { d: number; x: number; y: number }[] {
    const c = Math.cos(p.a), s = Math.sin(p.a), { front, rear, half } = this.box, ex = Math.max(Math.abs(front * c) + Math.abs(half * s), Math.abs(rear * c) + Math.abs(half * s)), ey = Math.max(Math.abs(front * s) + Math.abs(half * c), Math.abs(rear * s) + Math.abs(half * c));
    return [{ d: p.x + ex - HALF, x: -1, y: 0 }, { d: ex - p.x - HALF, x: 1, y: 0 }, { d: p.y + ey - HALF, x: 0, y: -1 }, { d: ey - p.y - HALF, x: 0, y: 1 },
      ...this.goals.map(g => { const dx = g.x - p.x, dy = g.y - p.y, f = dx * c + dy * s, l = dy * c - dx * s, qf = f - Math.max(rear, Math.min(front, f)), ql = l - Math.max(-half, Math.min(half, l)), e = Math.hypot(qf, ql); if (e < 1e-6) { const m = Math.hypot(dx, dy) || 1; return { d: GOAL, x: -dx / m, y: -dy / m }; } return { d: GOAL - e, x: -(qf * c - ql * s) / e, y: -(qf * s + ql * c) / e }; }),
      ...near.map(o => { const dx = p.x - o.x, dy = p.y - o.y, e = Math.hypot(dx, dy) || 1; return { d: ROBOT - e, x: dx / e, y: dy / e }; })];
  }
  /** How far the robot gets from its place at server time `t` within the next `s` seconds, which end with what is pressed `now`. */
  ahead(t: number, now: number, s: number, near: Place[], dt: number): Place {
    if (this.seen.length < 4 || s <= 0) return { x: 0, y: 0, a: 0 }; const p = this.at(t), back = Math.min(0.16, t - this.seen[0].t);
    // How far the same guess was right just now. Against a wall or another robot it promises too much, and then it counts for less.
    if (back > 0.1) { const o = this.at(t - back), k = this.trust, w = this.turn; this.trust = this.turn = 1; const m = this.run(o, this.speed(t - back), now - s * 1000, back, [], false); this.trust = k; this.turn = w;
      const fit = (got: number, all: number, slack: number) => Math.max(0, Math.min(1, (got + slack) / (all + slack) / 0.8)), on = 1 - Math.exp(-dt * 8); // small misses are noise
      this.trust += (fit((p.x - o.x) * m.x + (p.y - o.y) * m.y, m.x * m.x + m.y * m.y, 0.0003) - this.trust) * on; this.turn += (fit(wrap(p.a - o.a) * m.a, m.a * m.a, 0.005) - this.turn) * on; }
    const d = this.run(p, this.speed(t), now, s, near, true), k = this.trust * dt, l = this.last, e = this.ease, off = l ? { x: p.x + d.x - l.x - d.v.x * k, y: p.y + d.y - l.y - d.v.y * k, a: wrap(p.a + d.a - l.a - d.v.a * this.turn * dt) } : null; this.last = { x: p.x + d.x, y: p.y + d.y, a: p.a + d.a };
    // A guess that turns out wrong, for example at a collision, is put right within a moment and not in one jump.
    if (off && dt < 0.2) { if (Math.hypot(off.x, off.y) > 0.008) { e.x -= off.x; e.y -= off.y; } if (Math.abs(off.a) > 0.04) e.a -= off.a; } const m = Math.hypot(e.x, e.y), f = Math.exp(-dt * 16) * (m > 0.4 ? 0 : 1); e.x *= f; e.y *= f; e.a *= f; return { x: d.x + e.x, y: d.y + e.y, a: d.a + e.a };
  }
}
/** Moves bodies of a frame along with the robot, which turns and shifts by `d` around its place `p`. */
export function carry(b: Float32Array, bodies: number[], p: Place, d: Place) {
  const c = Math.cos(d.a), s = Math.sin(d.a), h = Math.cos(d.a / 2), z = Math.sin(d.a / 2);
  for (const i of bodies) { const o = i * 7, x = b[o] - p.x, y = b[o + 1] - p.y, [w, i1, j, k] = b.subarray(o + 3, o + 7); b[o] = p.x + d.x + x * c - y * s; b[o + 1] = p.y + d.y + x * s + y * c; b[o + 3] = h * w - z * k; b[o + 4] = h * i1 - z * j; b[o + 5] = h * j + z * i1; b[o + 6] = h * k + z * w; }
}
/** Where a body of a frame stands. */
export const placeOf = (b: Float32Array, i: number): Place => { const o = i * 7; return { x: b[o], y: b[o + 1], a: Math.atan2(2 * (b[o + 3] * b[o + 6] + b[o + 4] * b[o + 5]), 1 - 2 * (b[o + 5] ** 2 + b[o + 6] ** 2)) }; };
/** Puts your robot, with what it holds, ahead in the pictures of one match. */
export class Front {
  readonly lead: Lead; private base: number; private own: number[]; private rest: number[]; private pieces: number[]; private box; private share = 0; private far = 0; private out = new Float32Array(0);
  constructor(setup: Setup, ready: Extract<FromWorker, { t: 'ready' }>, private you: number) {
    const r = setup.robots[you], id = (k: number) => ready.kinds.indexOf(`r${k}_base`); this.lead = new Lead(r.config, r.alliance, setup.bare || !!setup.game); this.base = id(you); this.own = ready.kinds.flatMap((k, i) => (k.startsWith(`r${you}_`) ? [i] : [])); this.rest = setup.robots.map((_, k) => id(k)).filter(i => i !== this.base); this.pieces = [...ready.pins.map(p => p.body), ...ready.cups]; this.box = outline(r.config);
  }
  frame(time: number, buf: Float32Array) { this.lead.told(time, placeOf(buf, this.base)); }
  /** What the robot takes along: what the server says it holds, and whatever stands inside its frame. */
  private load(b: Float32Array, p: Place, held: number[]) { const c = Math.cos(p.a), s = Math.sin(p.a), { front, rear, half } = this.box; return this.pieces.filter(i => { if (held.includes(i)) return true; const x = b[i * 7] - p.x, y = b[i * 7 + 1] - p.y, f = x * c + y * s; return b[i * 7 + 2] > -1 && f < front && f > rear && Math.abs(y * c - x * s) < half; }); }
  /** The frame `b` of server time `time` as it is drawn at `now`, on a line that takes `delay` ms there and back and evens out `trail` ms. */
  bend(b: Float32Array, time: number, now: number, dt: number, line: { delay: number; trail: number }, s: Status | null, mine: boolean): Float32Array {
    const r = s?.robots[this.you], on = !!r && mine && s!.phase === 'driver' && !r.tipped && line.delay >= LEAD.from, want = on ? Math.min(LEAD.most, (line.delay + line.trail + LEAD.own) / 1000) : 0; this.share += ((on ? 1 : 0) - this.share) * (1 - Math.exp(-dt * 6)); if (on) this.far = this.far ? this.far + (want - this.far) * (1 - Math.exp(-dt * 2)) : want;
    if (this.share < 0.01) return b; const p = placeOf(b, this.base), d = this.lead.ahead(time, now, this.far, this.rest.map(i => placeOf(b, i)), dt), k = this.share, bodies = [...this.own, ...this.load(b, p, r?.held ?? [])]; if (this.out.length !== b.length) this.out = new Float32Array(b.length); this.out.set(b); carry(this.out, bodies, p, { x: d.x * k, y: d.y * k, a: d.a * k }); return this.out;
  }
}
