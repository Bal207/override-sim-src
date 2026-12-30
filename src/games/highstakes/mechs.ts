// Mechanisms for High Stakes: a ring intake with hooks, a clamp for mobile goals, an arm for the wall stakes ("Lady Brown"), a
// doinker for goals and corners, a hang for the lowest rung and climbing hooks. How they look follows what teams built that season; no VEX CAD is used. Motors and pistons are the simulated ones,
// so a flat battery or a hot motor slows them down.
import { HALF, IN } from '../../core/field.ts';
import { outline, ratedRpm, type RobotConfig } from '../../core/robot.ts';
import { addMechType, edgeOf, mechsOf, sideYaw, type Field, type Mechanism } from '../../core/mechs.ts';
import type { MechSim } from '../../core/mechsim.ts';
import type { MechAct } from '../../core/routine.ts';
import type { RobotSim, V3 } from '../../core/sim.ts';
import type { Geom } from '../../core/parts.ts';
import type { MechLive, MechPlugin } from '../mech.ts';
import { GOAL, POST, RING, RUNGS, RUNG_T, colorOf } from './field.ts';
import { worldOf, type GoalBody, type HighStakes, type RingBody } from './world.ts';

export const HOOKS = 'highstakes:hooks', CLAMP = 'highstakes:clamp', ARM = 'highstakes:arm', CLIMB = 'highstakes:climb', DOINKER = 'highstakes:doinker', HANG1 = 'highstakes:hang';
const D = Math.PI / 180, F = (key: string, label: string, unit: string, lo: number, hi: number, step: number, def: number, about?: string): Field => ({ key, label, unit, lo, hi, step, def, about });
const box = (x: number, y: number, z: number, dx: number, dy: number, dz: number, o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [dx, dy, dz], look: 'beam', ...o });
const bar = (x: number, y: number, z: number, r: number, len: number, o: Partial<Geom> = {}): Geom => ({ s: 'cyl', p: [x, y, z], d: [r, len, 0], look: 'steel', ...o });
const piece = (part: string, x: number, y: number, z: number, r: [number, number, number] = [0, 0, 0], o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [0, 0, 0], r, look: 'part', part, ...o });
const only = ['highstakes'], base = { turns: ['none' as const], rubber: false, spreads: false };

// ---------- places, in the robot's own frame (metres, zero in the middle of the chassis on the floor) ----------
/** How far the middle of a clamped goal is behind the frame, and how high it is lifted. */ const BEHIND = 0.087, LIFTED = 0.008;
export const goalSpot = (c: RobotConfig): V3 => [outline(c).tail - BEHIND, 0, LIFTED];
interface Way { x: number; z: number; /** how far the ring leans forward, degrees */ tilt: number; s: number }
const TOP = 0.428;
/** Top of the uprights: under the 18 in a robot may start with, and well over the underside of the lowest rung, which stops them. Just as high, they would jam under it. */ const POST_TOP = 0.45;
/** The way of a ring: in at the front, up the ramp, over the top and down onto a stake behind the robot. */
export function way(c: RobotConfig): { p: Way[]; /** where a ring waits when there is nothing to put it on */ wait: number; /** where the arm takes it */ arm: number; /** over the stake */ over: number; end: number } {
  const o = outline(c), f = o.front, t = o.tail, l = [[f + 0.045, 0.03, 0], [f - 0.03, 0.06, 45], [t + 0.055, 0.395, 45], [t + 0.02, TOP, 5], [t - BEHIND, TOP, 0], [t - BEHIND, GOAL.cap - 0.02, 0]]; let s = 0;
  const p = l.map(([x, z, tilt], i): Way => { if (i) s += Math.hypot(x - l[i - 1][0], z - l[i - 1][1]); return { x, z, tilt, s }; }); return { p, wait: p[2].s, arm: p[3].s, over: p[4].s, end: p[5].s };
}
const along = (w: Way[], s: number): { p: V3; axis: V3 } => { let i = 1; while (i < w.length - 1 && s > w[i].s) i++; const a = w[i - 1], b = w[i], k = Math.max(0, Math.min(1, (s - a.s) / Math.max(1e-6, b.s - a.s))), t = (a.tilt + (b.tilt - a.tilt) * k) * D; return { p: [a.x + (b.x - a.x) * k, 0, a.z + (b.z - a.z) * k], axis: [Math.sin(t), 0, Math.cos(t)] }; };
export const ARM_LEN = 0.24, ARM_AT = { x: -0.1645, z: 0.42 };
/** Angles of the arm over the horizontal, degrees: tucked away, under the hooks for a ring, over a neutral stake, over an Alliance Wall Stake. */ export const ARM_DEG = { rest: 197, load: 180, high: 43, low: -10 };
/** Inches from the front of the robot to the stake: against the pipe of a neutral stake, and short of an Alliance Wall Stake. */ export const ARM_GAP = { high: 0.011 / IN, low: 0.0718 / IN };
/** Inches from the back of the robot to an Alliance Wall Stake, for putting rings on it over the back. */ export const BACK_GAP = BEHIND / IN;

const inWorld = (r: RobotSim, p: V3): V3 => { const m = r.mat, o = r.pos; return [0, 1, 2].map(i => o[i] + m[i * 3] * p[0] + m[i * 3 + 1] * p[1] + m[i * 3 + 2] * p[2]) as V3; };
const inRobot = (r: RobotSim, p: V3): V3 => { const m = r.mat, o = r.pos, d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]]; return [0, 1, 2].map(c => m[c] * d[0] + m[3 + c] * d[1] + m[6 + c] * d[2]) as V3; };
const placeOf = (w: HighStakes, b: { body: number }): V3 => { const P = w.sim.data.xpos; return [P[b.body * 3], P[b.body * 3 + 1], P[b.body * 3 + 2]]; };
const axisZ = (w: HighStakes, b: { body: number }) => w.sim.data.xmat[b.body * 9 + 8];
const reach = (from: V3, to: V3, by: number): V3 => { const d = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], n = Math.hypot(...d); return n <= by ? to : [0, 1, 2].map(i => from[i] + (d[i] * by) / n) as V3; };
const find = <T>(r: RobotSim, type: string, K: new (...a: never[]) => T): T | null => { const q = r.mechs.find(k => k.m.type === type)?.live; return q instanceof K ? q : null; };

// ---------- ring intake with hooks ----------
export class HooksLive implements MechLive {
  /** rings on their way, the first one farthest along */ rings: { r: RingBody; s: number }[] = []; private j: { q: number; v: number }; private r: RobotSim; private m: Mechanism; readonly path: ReturnType<typeof way>; private t = 0; private want = 0;
  constructor(k: MechSim) { this.r = k.r; this.m = k.m; this.j = k.r.sim.joint(`r${k.r.index}_m${k.k}_roll`); this.path = way(k.r.cfg); }
  private get w() { return worldOf(this.r); }
  private val(k: string, d: number) { return this.m.set[k] ?? d; }
  /** Speed of the chain, m/s, up is positive. */ get speed() { return this.r.sim.data.qvel[this.j.v] * IN; }
  get word() { const n = this.rings.length, v = this.speed; return `${v > 0.1 ? 'running in' : v < -0.1 ? 'running out' : 'stopped'}${n ? `, ${n} ring${n > 1 ? 's' : ''}` : ''}`; }
  loaded() { return this.rings.map(q => q.r.body); }
  run(power: number) { if (power === this.want) return; this.want = power; for (const d of this.m.motors) this.r.command(d.port, power ? 'voltage' : 'hold', power * 120); }
  act(a: MechAct, v: number) { if (a === 'run') this.run(v); }
  drive(down: (k: never) => boolean) { this.run(down(this.m.keys.a as never) ? 100 : down(this.m.keys.b as never) ? -100 : 0); }
  stop() { this.want = 0; for (const d of this.m.motors) this.r.command(d.port, 'hold'); }
  /** Puts the preload on the hooks. */ preload(ring: RingBody) { const at = along(this.path.p, this.path.wait * 0.7), W = this.w; W.sim.place(ring, inWorld(this.r, at.p), at.axis); W.sim.refresh(); W.take(ring, this.r.index); this.rings.push({ r: ring, s: this.path.wait * 0.7 }); }
  /** What a ring coming over the back would go on: a goal in the clamp, or any stake with room right there. */
  private target() { const p = inWorld(this.r, along(this.path.p, this.path.over).p); const s = this.w.under([p[0], p[1], p[2] - 0.075], 0.045) ?? this.w.under([p[0], p[1], p[2] - 0.045], 0.045); return s && this.w.room(s) ? s : null; }
  step(torque: Parameters<MechLive['step']>[0], qf: Float64Array) {
    const d = this.r.sim.data, qv = d.qvel, q = d.qpos[this.j.q], v = qv[this.j.v], m = this.m, P = this.path, DT = 0.001; qf[this.j.v] = m.motors.length ? torque(m.motors, m.ratio, m.ratio, q, v) - Math.sign(v) * 0.03 * this.rings.length : 0;
    this.rings = this.rings.filter(k => k.r.on && 'robot' in k.r.on && k.r.on.robot === this.r.index); if (++this.t % 5 === 0) this.intake();
    if (!this.rings.length) return; const speed = v * IN, near = this.rings[0].s > P.wait - 0.05, to = near ? this.target() : null, arm = near ? find(this.r, ARM, ArmLive) : null, sort = this.val('sort', 0) > 0, keep = this.val('keep', 1) > 0;
    for (let i = 0; i < this.rings.length; i++) {
      const k = this.rings[i], ahead = this.rings[i - 1]; let s = k.s + speed * DT; const wrong = sort && k.r.color !== colorOf(this.r.place.alliance);
      if (ahead) s = Math.min(s, ahead.s - 0.185); if (s > P.wait && k.s <= P.wait && !wrong && !(arm?.ready) && !to?.name && keep && speed > 0) s = P.wait;
      if (s > P.wait && k.s <= P.over && !wrong && !arm?.ready && !to && keep) s = Math.min(s, Math.max(P.wait, k.s)); // nothing to put it on: it waits at the top
      k.s = s; if (s < 0) { this.w.drop(k.r, 0.5); this.push(k.r, [0.7, 0, 0]); continue; }
      if (arm?.ready && s >= P.arm && !wrong) { arm.take(k.r); this.rings.splice(i--, 1); continue; }
      const at = along(P.p, Math.min(s, P.end)), p = reach(k.r.at.p, at.p, (Math.abs(speed) + 0.6) * DT); this.w.carry(k.r, p, at.axis, 0.02);
      if (wrong && s > P.arm) { this.w.drop(k.r, 0.8); this.push(k.r, [-0.6, 1.1, 0.8]); continue; }
      if (s > P.over && to) { const z = this.w.local(to, inWorld(this.r, p))[2]; if (z < to.cap - 0.006) { this.rings.splice(i--, 1); this.w.put(k.r, to); continue; } }
      if (s >= P.end || (s > P.over && !to)) { this.w.drop(k.r, 0.6); if (!to) this.push(k.r, [-0.5, 0, 0]); }
    }
  }
  /** Throws a ring that was just let go, in the robot's own directions. */
  private push(r: RingBody, v: V3) { const m = this.r.mat, u = this.r.velocity, d = this.w.sim.data.qvel; for (let i = 0; i < 3; i++) d[r.v + i] = m[i * 3] * v[0] + m[i * 3 + 1] * v[1] + m[i * 3 + 2] * v[2] + (i < 2 ? u[i] : 0); }
  private intake() {
    if (this.speed < 0.25 || this.rings.length + (find(this.r, ARM, ArmLive)?.ring ? 1 : 0) >= this.val('most', 2) || (this.rings.length && this.rings[this.rings.length - 1].s < 0.16)) return; const W = this.w, f = outline(this.r.cfg).front, wide = (this.val('wide', 9) * IN) / 2; let best: RingBody | null = null, low = 1;
    for (const r of W.rings) { if (r.on || r.rest > 0 || Math.abs(axisZ(W, r)) < 0.75) continue; const p = inRobot(this.r, placeOf(W, r)); if (p[0] > f - 0.02 && p[0] < f + 0.105 && Math.abs(p[1]) < wide && p[2] < 0.06 && p[2] < low) { best = r; low = p[2]; } }
    if (best) { W.take(best, this.r.index); this.rings.push({ r: best, s: 0 }); }
  }
}
const hooks: MechPlugin = {
  ...base, games: only, name: 'Ring intake and hooks', about: 'A roller at the front pulls rings in, a chain with hooks takes them up and over the back onto a stake: a goal in the clamp, or a wall stake you backed up to.', power: ['motor'], holds: true, does: ['Rings in', 'Rings out'], out: 0, up: 3, ratio: 1,
  fields: [F('wide', 'Mouth width', 'in', 7, 12, 0.5, 9), F('most', 'Rings at once', '', 1, 3, 1, 2, 'Two is the limit (SG6). A ring in the arm counts too.'), F('keep', 'Waits at the top', '', 0, 1, 1, 1, 'Holds a ring at the top while there is no stake to put it on. Off: it falls out at the back.'), F('sort', 'Throws out the other colour', '', 0, 1, 1, 0, 'A colour sensor flicks rings of the other alliance away at the top.')],
  acts: ['run'], say: (m, _a, v) => (v ? `${m.name} ${v > 0 ? 'in' : 'out'} at ${Math.abs(Math.round(v))}%` : `Stop the ${m.name.toLowerCase()}`), kg: m => 0.75 + m.motors.length * 0.13, com: c => [(outline(c).tail - outline(c).front) / 2, 0, 0.18], live: k => new HooksLive(k),
  build(k) {
    const w = way(k.c), X = (x: number) => x - k.edge[0], half = 0.052, plate = (i: number, y: number): Geom => { const a = w.p[i], b = w.p[i + 1], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz), nx = dz / L, nz = -dx / L, off = 0.036; return box(X((a.x + b.x) / 2) - nx * off * Math.sign(nz || 1), y, (a.z + b.z) / 2 - Math.abs(nz) * off, L, 0.0032, 0.03, { r: [0, (-Math.atan2(dz, dx) * 180) / Math.PI, 0] }); };
    for (const y of [-half, half]) k.fix(plate(1, y)); const a = w.p[2]; for (const y of [-half - 0.01, half + 0.01]) k.fix(box(X(a.x + 0.02), y, (POST_TOP + 0.04) / 2, 0.0254, 0.0127, POST_TOP - 0.04, { hit: true }), box(X(k.edge[0]) - 0.03, y, 0.055, 0.05, 0.0127, 0.05));
    k.fix(...[0.2, 0.45, 0.7, 0.95].map(t => box(X(w.p[1].x + (a.x - w.p[1].x) * t) + 0.026, 0, w.p[1].z + (a.z - w.p[1].z) * t - 0.026, 0.02, 0.03, 0.006, { look: 'steel', r: [0, 45, 0] }))); // hooks on the chain
    // The ramp is a clear sheet between two chain runs, with a sprocket on a shaft at each end.
    const e = w.p[1], long = Math.hypot(a.x - e.x, a.z - e.z), tilt = (-Math.atan2(a.z - e.z, a.x - e.x) * 180) / Math.PI, mid = { x: X((a.x + e.x) / 2), z: (a.z + e.z) / 2 }, nx = (a.z - e.z) / long, nz = -(a.x - e.x) / long;
    k.fix(box(mid.x + nx * 0.034, 0, mid.z - nz * 0.034, long, 0.09, 0.0016, { look: 'clear', r: [0, tilt, 0] }), ...[0.02, 0.034].map(d => box(mid.x + nx * (0.034 + d), 0, mid.z - nz * (0.034 + d), long, 0.007, 0.005, { look: 'pad', r: [0, tilt, 0] })), ...[e, a].flatMap(q => [bar(X(q.x) + nx * 0.061, 0, q.z - nz * 0.061, 0.012, 0.009), bar(X(q.x) + nx * 0.061, 0, q.z - nz * 0.061, 0.0032, 0.13)]));
    k.m.motors.slice(0, 2).forEach((d, i) => k.fix({ ...piece(d.half ? 'half' : 'motor', X(e.x) + nx * 0.061, i ? -0.068 : 0.068, e.z - nz * 0.061, i ? [180, 0, 0] : [0, 0, 0]), rpm: ratedRpm(d) }));
    k.body('roll', [-0.012, 0, 0.082], 0.09, [bar(0, 0, 0, IN, k.v('wide') * IN, { look: 'flex' }), bar(0, 0, 0, 0.0032, k.v('wide') * IN + 0.03)], { type: 'hinge', axis: [0, 1, 0], lo: 0, hi: 0, free: true, damping: 6e-4, armature: 4e-4 });
  },
};

// ---------- goal clamp ----------
export class ClampLive implements MechLive {
  private t = 0; private closing = 0; private was = false; private r: RobotSim; private m: Mechanism;
  constructor(k: MechSim) { this.r = k.r; this.m = k.m; }
  private get w() { return worldOf(this.r); }
  get goal() { return this.w.goalOf(this.r.index); }
  get closed() { return !!this.r.adi[this.m.adi]; }
  get word() { return this.goal ? `holding a goal with ${((n: number) => `${n} ring${n === 1 ? '' : 's'}`)(this.w.stakes[this.goal.i].rings.length)}` : this.closed ? 'closed' : this.ready ? 'waiting for a goal' : 'open'; }
  loaded() { const g = this.goal; return g ? [g.body, ...this.w.stakes[g.i].rings.map(i => this.w.rings[i].body)] : []; }
  set(on: boolean) { this.r.adi[this.m.adi] = on; }
  act(a: MechAct, v: number) { if (a === 'grip') this.set(!!v); }
  /** A person pressed before the goal was there: the jaws close by themselves as soon as it is, so nobody has to time it. */ private ready = false;
  drive(_d: unknown, hit: (k: never) => boolean) { if (!hit(this.m.keys.a as never)) return; if (this.closed) this.set(false); else if (this.ready) this.ready = false; else if (this.inMouth()) this.set(true); else this.ready = true; }
  stop() { this.ready = false; }
  /** The goal that is in the clamp's mouth. */
  inMouth() { const W = this.w, t = outline(this.r.cfg).tail; return W.goals.find(g => { if (g.by !== null || axisZ(W, g) < 0.85) return false; const p = inRobot(this.r, placeOf(W, g)); return t - p[0] > 0.03 && t - p[0] < 0.17 && Math.abs(p[1]) < 0.07 && Math.abs(p[2]) < 0.05; }) ?? null; }
  step() {
    if (this.ready && this.t % 5 === 0) { const g = this.inMouth(); if (g && outline(this.r.cfg).tail - inRobot(this.r, placeOf(this.w, g))[0] < 0.15) { this.ready = false; this.set(true); } }
    const on = this.closed; if (on && !this.was) this.closing = 0.3; if (!on && this.was) { const g = this.goal; if (g) this.w.unclamp(g); } this.was = on; if (this.closing > 0) this.closing -= 0.001;
    if (++this.t % 5 || !on || this.closing <= 0 || this.goal) return; const g = this.inMouth(); if (g) this.w.clamp(g, this.r.index, goalSpot(this.r.cfg));
  }
}
const clamp: MechPlugin = {
  ...base, games: only, name: 'Goal clamp', about: 'Two jaws at the back close on the rim of a mobile goal and hold it while the hooks fill it.', power: ['piston'], holds: false, does: ['Clamp or let go'], out: 0.5, up: 2, ratio: 1, fields: [],
  acts: ['grip'], names: { grip: ['Clamp', 'Let go', 'Clamp'] }, say: (_m, _a, v) => (v ? 'Clamp the goal' : 'Let go of the goal'), kg: () => 0.35, live: k => new ClampLive(k),
  build(k) { for (const s of [-1, 1]) k.fix(box(0.02, s * 0.05, 0.062, 0.07, 0.0254, 0.006, { look: 'pad' }), box(-0.01, s * 0.05, 0.075, 0.03, 0.0127, 0.03)); k.fix(box(-0.012, 0, 0.09, 0.0127, 0.12, 0.0127), piece('cylinder', -0.05, 0.03, 0.1, [0, 0, 0], { scale: [1, 0.55, 0.8] }), piece('reservoir', -0.11, k.half - 0.045, 0.12, [0, 0, 90])); },
};

// ---------- wall stake arm ----------
export type ArmPose = keyof typeof ARM_DEG;
export class ArmLive implements MechLive {
  ring: RingBody | null = null; pose: ArmPose = 'rest'; private j: { q: number; v: number }; private t = 0; private r: RobotSim; private m: Mechanism; private x: number;
  constructor(k: MechSim) { this.r = k.r; this.m = k.m; this.j = k.r.sim.joint(`r${k.r.index}_m${k.k}_arm`); this.x = outline(k.r.cfg).front + ARM_AT.x; }
  private get w() { return worldOf(this.r); }
  /** Degrees over the horizontal. */ get deg() { return ARM_DEG.rest - this.r.sim.data.qpos[this.j.q] / D; }
  /** Under the hooks and empty. */ get ready() { return this.pose === 'load' && !this.ring && Math.abs(this.deg - ARM_DEG.load) < 6; }
  get word() { return `${{ rest: 'down', load: 'ready for a ring', high: 'over a stake', low: 'low over a stake' }[this.pose]}${this.ring ? ', 1 ring' : ''}`; }
  loaded() { return this.ring ? [this.ring.body] : []; }
  to(p: ArmPose) { if (p === this.pose) return; this.pose = p; const d = this.m.motors[0]; for (const q of this.m.motors) this.r.command(q.port, 'position', (ARM_DEG.rest - ARM_DEG[p]) / this.m.ratio, ratedRpm(d)); }
  act(a: MechAct, v: number) { if (a === 'grip') this.to(v ? 'load' : 'rest'); else if (a === 'turn') this.to(v ? 'high' : 'rest'); else if (a === 'spread') this.to(v ? 'low' : 'rest'); }
  drive(_d: unknown, hit: (k: never) => boolean) { if (hit(this.m.keys.a as never)) this.to(this.pose === 'rest' ? 'load' : this.pose === 'load' ? 'high' : 'rest'); if (hit(this.m.keys.b as never)) this.to(this.pose === 'low' ? 'rest' : 'low'); }
  stop() {}
  take(r: RingBody) { this.ring = r; }
  private tip(): V3 { const a = this.deg * D; return [this.x + ARM_LEN * Math.cos(a), 0, ARM_AT.z + ARM_LEN * Math.sin(a)]; }
  step(torque: Parameters<MechLive['step']>[0], qf: Float64Array) {
    const d = this.r.sim.data, m = this.m; qf[this.j.v] = m.motors.length ? torque(m.motors, m.ratio, m.ratio, d.qpos[this.j.q], d.qvel[this.j.v]) * 0.9 : 0; const r = this.ring; if (!r) return;
    if (!r.on || !('robot' in r.on) || r.on.robot !== this.r.index) { this.ring = null; return; } const p = reach(r.at.p, this.tip(), 0.0025); this.w.carry(r, p, [0, 0, 1], 0.02);
    if (++this.t % 5 || (this.pose !== 'high' && this.pose !== 'low')) return; const at = inWorld(this.r, p), s = this.w.under(at, 0.045); if (s && this.w.room(s) && this.w.local(s, at)[2] < s.cap - 0.002) { this.ring = null; this.w.put(r, s); }
  }
}
const arm: MechPlugin = {
  ...base, games: only, name: 'Wall stake arm', about: 'The arm teams called Lady Brown: it waits under the top of the hooks for a ring, swings it over the front and puts it on a wall stake.', power: ['motor'], holds: false, does: ['Ready, over the stake, down', 'Low, for the alliance stake'], out: 0, up: 16, upHi: 18, ratio: 1 / 3, fields: [],
  acts: ['grip', 'turn', 'spread'], names: { grip: ['Get ready for a ring', 'Down', 'Ready'], turn: ['Go over a wall stake', 'Down', 'Over it'], spread: ['Go over the alliance stake', 'Down', 'Over it'] }, say: (_m, a, v) => (!v ? 'Arm down' : a === 'grip' ? 'Arm ready for a ring' : a === 'turn' ? 'Arm over the wall stake' : 'Arm low, over the alliance stake'), kg: m => 0.45 + m.motors.length * 0.16, com: () => [ARM_AT.x, 0, 0.24], live: k => new ArmLive(k),
  build(k) {
    const a = ARM_DEG.rest * D, x = ARM_LEN * Math.cos(a), z = ARM_LEN * Math.sin(a), deg = -ARM_DEG.rest;
    for (const y of [-0.115, 0.115]) k.fix(box(ARM_AT.x, y, (POST_TOP + 0.04) / 2, 0.0254, 0.0127, POST_TOP - 0.04, { hit: true }));
    k.m.motors.slice(0, 2).forEach((d, i) => k.fix({ ...piece(d.half ? 'half' : 'motor', ARM_AT.x, i ? -0.124 : 0.124, ARM_AT.z - 0.06, i ? [180, 0, 0] : [0, 0, 0]), rpm: ratedRpm(d) }));
    k.body('arm', [ARM_AT.x, 0, ARM_AT.z], 0.3, [...[-0.1, 0.1].map(y => box(x / 2, y, z / 2, ARM_LEN, 0.0127, 0.0127, { r: [0, deg, 0] })), ...[-0.093, 0.093].map(y => box(x, y, z, 0.1, 0.004, 0.03, { look: 'pad' })), box(x * 0.55, 0, z * 0.55, 0.0127, 0.19, 0.0127, { r: [0, deg, 0] }), bar(0, 0, 0, 0.0032, 0.24), ...[-0.108, 0.108].map(y => bar(0, y, 0, 0.026, 0.005, { look: 'pad' }))], { type: 'hinge', axis: [0, 1, 0], lo: -3 * D, hi: (ARM_DEG.rest - ARM_DEG.low + 6) * D, damping: 0.03, armature: 0.006 }, { com: [x * 0.7, 0, z * 0.7], inertia: [0.0012, 0.002, 0.0012] });
  },
};

// ---------- climbing hooks ----------
/** Height of the robot over the floor at each level, metres: clear of the minimum height with some to spare. */ export const HANG = [0, 0.06, RUNGS[0] + 0.03, RUNGS[1] + 0.03];
/** Seconds the hooks need to reach for the next rung, with a winch of its own and with the drive motors, whose longer stroke needs more. ESTIMATE from teams' own times: the quickest level 3 climbs took 8.5 s, most well over 10. */
const REGRIP = 0.9, STROKE = 2.3;
/** How high a robot with the simple hang gets: teams wrote of about half an inch. */ const POPS = 0.02;
export class ClimbLive implements MechLive {
  private r: RobotSim; private m: Mechanism; private j: { q: number; v: number }; /** level it is going to; 0 lets the robot down */ private goal = 0; private pause = 0; /** levels it has reached */ private rung = 0; private a = 0; private v = 0; at: { x: number; y: number; z: number; yaw: number } | null = null; private pull: { x: number; y: number; yaw: number } | null = null; /** seconds UP has been held, and whether it is carrying the robot all the way up */ private held = 0; private carrying = false; /** UP was let go, or a period ended: hold this height */ private stopped = false;
  constructor(k: MechSim) { this.r = k.r; this.m = k.m; this.simple = k.m.type === HANG1; this.j = k.r.sim.joint(`r${k.r.index}_m${k.k}_hook`); }
  private get w() { return worldOf(this.r); }
  /** The simple hang: air folds two hooks out and the push into the rung lifts the robot a little. */ readonly simple: boolean;
  /** Power goes from the wheels to the winch while it climbs. */ private get pto() { return !this.simple && this.m.power === 'piston'; }
  private get heights() { return this.simple ? [0, POPS] : HANG; }
  /** Highest level this robot can reach. */ get most() { return this.simple ? 1 : Math.round(this.m.set.level ?? 2); }
  get level() { return this.at ? this.heights.reduce((n, h, i) => (i && this.at!.z >= h - 0.01 ? i : n), 0) : 0; }
  get word() {
    if (!this.at) return this.near(true) ? 'ready at the ladder' : 'folded';
    if (this.stopped) return this.level ? `holding at level ${this.level}` : 'holding on the ladder';
    if (!this.goal) return 'coming down';
    if (this.level >= this.goal) return `hanging at level ${this.level}`;
    return `climbing to level ${this.goal}${this.level ? `, at level ${this.level}` : ''}`;
  }
  loaded() { return []; }
  /** The side of the ladder in front of the hooks, and where the robot would hang on it. `wide` lets the winch catch a robot that is a little off square. */
  near(wide = false) {
    const r = this.r, [x, y] = r.pos, side = sideYaw[this.m.at] * D, yaw = r.yaw + side, e = Math.abs(edgeOf(r.cfg, this.m.at)[this.m.at === 'left' || this.m.at === 'right' ? 1 : 0]);
    const turn0 = wide ? 0.86 : 0.94, back = wide ? 0.09 : 0.05, ahead = wide ? 0.2 : 0.09, across0 = wide ? 0.34 : 0.26, most = wide ? 0.26 : 0.2;
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { const nx = sx * Math.SQRT1_2, ny = sy * Math.SQRT1_2, face = nx * x + ny * y - POST * Math.SQRT1_2 - RUNG_T, across = -ny * x + nx * y, turn = Math.cos(yaw) * -nx + Math.sin(yaw) * -ny; if (turn > turn0 && face - e > -back && face - e < ahead && Math.abs(across) < across0) { const to = e + POST * Math.SQRT1_2 + RUNG_T - 0.0005, c = Math.max(-most, Math.min(most, across)); return { x: nx * to - ny * c, y: ny * to + nx * c, yaw: Math.atan2(-ny, -nx) - side }; } } return null;
  }
  act(a: MechAct, v: number) { if (a === 'grip') this.go(v ? this.most : 0); }
  go(level: number) { if (level && !this.at) { const n = this.near(true); if (!n || this.r.tipped) return; const [x, y, z] = this.r.pos; this.pull = n; this.at = { x, y, z, yaw: this.r.yaw }; this.pause = 0.25; this.v = 0; this.rung = 0; } this.goal = Math.max(0, Math.min(level, this.most)); this.stopped = false; }
  drive(down: (k: never) => boolean, hit: (k: never) => boolean) {
    const upKey = this.m.keys.a as never, downKey = this.m.keys.b as never;
    if (hit(upKey)) { this.held = 0; this.carrying = false; this.stopped = false; this.go(Math.min(this.most, this.level + 1)); }
    if (hit(downKey)) { this.held = 0; this.carrying = false; this.stopped = false; this.go(0); }
    // Already holding UP while driving up to the ladder: catch it on arrival.
    if (down(upKey) && !this.at && !this.goal) { this.go(Math.min(this.most, this.level + 1)); if (this.at) { this.held = 0; this.carrying = false; this.stopped = false; } }
    if (down(upKey) && this.at && this.goal) {
      this.held += 0.01;
      if (this.held >= 0.3 && !this.carrying) { this.carrying = true; this.stopped = false; this.goal = this.most; }
    } else if (this.carrying) {
      this.carrying = false; this.held = 0;
      if (this.at && this.level < this.goal) this.stopped = true;
    } else if (!down(upKey)) this.held = 0;
  }
  stop() {
    this.carrying = false; this.held = 0;
    if (!this.at) return;
    if (!this.goal) { this.goal = Math.max(1, this.level); this.stopped = true; } else if (this.goal > this.level) this.stopped = true;
  }
  step(torque: Parameters<MechLive['step']>[0], qf: Float64Array) {
    const d = this.r.sim.data, q = d.qpos[this.j.q], v = d.qvel[this.j.v], h = this.at; let up = 0;
    if (h) {
      if (!this.w.hanging(this.r.index) && this.a) { this.at = null; this.a = 0; this.goal = 0; return; } this.a = 1; // it fell or was pulled off
      const P = this.pull!, step = (from: number, to: number, by: number) => from + Math.max(-by, Math.min(by, to - from)); h.x = step(h.x, P.x, 0.0003); h.y = step(h.y, P.y, 0.0003); h.yaw += step(0, Math.atan2(Math.sin(P.yaw - h.yaw), Math.cos(P.yaw - h.yaw)), 0.0012);
      const m = this.m, kg = this.r.cfg.massKg, R = 0.0127, next = this.heights[Math.min(this.goal, this.rung + 1)], square = Math.hypot(P.x - h.x, P.y - h.y) < 0.035 && Math.abs(Math.atan2(Math.sin(P.yaw - h.yaw), Math.cos(P.yaw - h.yaw))) < 0.06, wants = !this.goal || (this.rung < this.goal && !this.stopped && (this.rung > 0 || square)), pulls = this.simple ? 20 * kg : this.pto ? this.wheels(torque, h.z / R, this.v / R, wants && this.pause <= 0) / R : m.motors.length ? torque(m.motors, m.ratio, m.ratio, h.z / R, this.v / R) / R : 0, f = pulls * 0.7;
      if (this.pause > 0) { this.pause -= 0.001; this.v = 0; up = 0.33; this.power(0); }
      else if (!this.goal) { this.power(0); h.z -= 0.00035; this.rung = this.level; if (h.z <= 0.0005) { this.w.hang(this.r.index, null); this.at = null; this.a = 0; return; } }
      else if (wants) { this.power(12000); this.v = Math.max(0, Math.min(this.simple ? 0.12 : 0.6, this.v + ((f - kg * 9.81) / kg) * 0.001)); h.z = Math.min(next, h.z + this.v * 0.001); if (h.z >= next - 1e-4 && ++this.rung < this.goal) this.pause = this.pto ? STROKE : REGRIP; }
      else { this.power(0); this.v = 0; }
      const c = Math.cos(h.yaw / 2), s = Math.sin(h.yaw / 2); this.w.hang(this.r.index, { x: h.x, y: h.y, z: h.z, q: [c, 0, 0, s] }); if (this.simple) up = 0.11; else if (!up) up = Math.max(0.03, 0.33 - (h.z % 0.3556));
    } else if (this.simple && this.near()) up = 0.11;
    qf[this.j.v] = 400 * (up - q) - 18 * v + 0.12 * 9.81;
  }
  /** Torque of the drive motors on the winch. They are the same motors that turn the wheels, so battery and heat count once more here; what the wheels were told stays as it was. */
  private wheels(torque: Parameters<MechLive['step']>[0], pos: number, vel: number, on: boolean) {
    if (!on) return 0; const defs = this.r.cfg.drive.groups.flatMap(g => g.motors.map(d => ({ port: d.port, cartridge: d.cartridge, half: d.half }))), was = defs.map(d => { const q = this.r.motors.get(Math.abs(d.port))!, k = [q.mode, q.volts, q.pos, q.vel] as const; q.mode = 'voltage'; q.volts = 12 * Math.sign(d.port); return k; }), t = torque(defs, this.m.ratio, this.m.ratio, pos, vel);
    defs.forEach((d, i) => { const q = this.r.motors.get(Math.abs(d.port))!; [q.mode, q.volts, q.pos, q.vel] = was[i]; }); return t;
  }
  private on = -1; private power(mv: number) { if (mv === this.on) return; this.on = mv; if (!this.simple) for (const d of this.m.motors) this.r.command(d.port, mv ? 'voltage' : 'hold', mv); }
}
const climb: MechPlugin = {
  ...base, games: only, name: 'Climbing hooks', about: 'Drive up to a side of the ladder. Hooks and a winch pull the robot up, one level after the other. Tap up to climb one level, hold up to climb to the top, and let go to hold your height. Down lets the robot down. With a piston instead of motors, the drive motors turn the winch.', power: ['motor', 'piston'], holds: false, does: ['Tap for one level, hold to climb', 'Let down'], out: 0, up: 8, ratio: 1,
  fields: [F('level', 'Highest level', '', 1, 3, 1, 2)], acts: ['grip'], names: { grip: ['Climb', 'Come down', 'Climb'] }, say: (m, _a, v) => (v ? `Climb to level ${Math.round(m.set.level ?? 2)}` : 'Come down from the ladder'), kg: m => 0.6 + m.motors.length * 0.16, com: () => [-0.05, 0, 0.14], live: k => new ClimbLive(k),
  build(k) { for (const y of [-0.14, 0.14]) k.fix(box(-0.03, y, 0.2, 0.0254, 0.0127, 0.34)); k.body('hook', [-0.016, 0, 0.37], 0.12, [...[-0.14, 0.14].flatMap(y => [box(0, y, -0.12, 0.0127, 0.0127, 0.26), box(0.014, y, 0.008, 0.04, 0.0127, 0.0064, { look: 'steel' }), box(0.031, y, -0.006, 0.0064, 0.0127, 0.03, { look: 'steel' })]), box(0, 0, -0.2, 0.0127, 0.28, 0.0127)], { type: 'slide', axis: [0, 0, 1], lo: 0, hi: 0.35, damping: 4, armature: 0.02 }); },
};
// ---------- simple hang ----------
const hang: MechPlugin = {
  ...base, games: only, name: 'Level 1 hang', about: 'Air folds two hooks out at the lowest rung. Drive against the ladder and the robot hangs half an inch off the floor: 3 points without a motor.', power: ['piston'], holds: false, does: ['Hang on', 'Let down'], out: 0, up: 8, ratio: 1, fields: [],
  acts: ['grip'], names: { grip: ['Hang', 'Come down', 'Hang'] }, say: (_m, _a, v) => (v ? 'Hang on the lowest rung' : 'Come down from the ladder'), kg: () => 0.3, com: () => [-0.03, 0, 0.3], live: k => new ClimbLive(k),
  build(k) { for (const s of [-1, 1]) k.fix(box(-0.03, s * 0.15, 0.24, 0.0254, 0.0127, 0.36), piece('cylinder', -0.03, s * 0.137, 0.26, [0, 90, 0], { scale: [1, 0.55, 0.8] })); k.body('hook', [-0.016, 0, 0.36], 0.12, [-0.15, 0.15].flatMap(y => [box(0, y, 0.02, 0.0127, 0.0127, 0.12), box(0.014, y, 0.076, 0.04, 0.0127, 0.0064, { look: 'steel' }), box(0.031, y, 0.062, 0.0064, 0.0127, 0.03, { look: 'steel' })]), { type: 'slide', axis: [0, 0, 1], lo: 0, hi: 0.13, damping: 4, armature: 0.02 }); },
};

// ---------- doinker ----------
/** Hinge behind the front of the frame and over the floor, length of the arm, and its turn from folded up to down, radians. */ export const DOINK = { x: -0.03, z: 0.13, y: 0.138, long: 0.205, down: 117 * D };
/** How the hook at its end holds a goal: stiffness N/m, damping Ns/m, the pull at which it slips, N, and how far it gives, metres. ESTIMATE: a small piston on a 20 cm arm. */ const HOOK = { k: 2500, c: 45, most: 45, slip: 0.06 };
export class DoinkerLive implements MechLive {
  private r: RobotSim; private m: Mechanism; private j: { q: number; v: number }; private side: number; /** the goal on the hook */ goal: GoalBody | null = null; private at: V3 = [0, 0, 0]; private t = 0;
  constructor(k: MechSim) { this.r = k.r; this.m = k.m; this.j = k.r.sim.joint(`r${k.r.index}_m${k.k}_doink`); this.side = (k.m.set.side ?? 1) > 0 ? 1 : -1; }
  private get w() { return worldOf(this.r); }
  get on() { return !!this.r.adi[this.m.adi]; }
  /** 0 up, 1 all the way down. */ get part() { return this.r.sim.data.qpos[this.j.q] / DOINK.down; }
  get word() { return this.goal ? 'hooked on a goal' : this.on ? 'down' : 'up'; }
  loaded() { return this.goal ? [this.goal.body] : []; }
  /** Where the hook is when it is down, in the robot's frame, metres. */ get tip(): V3 { return [outline(this.r.cfg).front + DOINK.x + DOINK.long * Math.sin(DOINK.down), this.side * DOINK.y, 0.045]; }
  set(on: boolean) { this.r.adi[this.m.adi] = on; }
  act(a: MechAct, v: number) { if (a === 'grip') this.set(!!v); }
  drive(_d: unknown, hit: (k: never) => boolean) { if (hit(this.m.keys.a as never)) this.set(!this.on); }
  stop() {}
  /** A goal whose rim the hook is behind. */
  private under() { const W = this.w, t = this.tip; return W.goals.find(g => { if (g.by !== null || !W.upright(g)) return false; const p = inRobot(this.r, placeOf(W, g)), d = Math.hypot(p[0] - t[0], p[1] - t[1]); return d < 0.115 && Math.abs(p[2]) < 0.05; }) ?? null; }
  private free() { const g = this.goal, qf = this.r.sim.data.qfrc_applied; if (g) for (let i = 0; i < 6; i++) qf[g.v + i] = 0; this.goal = null; }
  step(_t: unknown, qf: Float64Array) {
    const s = this.r.sim, d = s.data, e = (this.on ? DOINK.down : 0) - d.qpos[this.j.q]; qf[this.j.v] = clampTo(e * 20, 2) - d.qvel[this.j.v] * 0.1;
    if (this.goal && (!this.on || this.w.goalOf(this.r.index) === this.goal)) this.free(); if (!this.goal) { if (this.on && this.part > 0.55 && ++this.t % 5 === 0) { const g = this.under(); if (g) { this.goal = g; this.at = inRobot(this.r, placeOf(this.w, g)); } } return; }
    const g = this.goal, p = placeOf(this.w, g), to = inWorld(this.r, this.at), v = d.qvel, rv = this.r.v, m = this.r.mat, wz = m[6] * v[rv + 3] + m[7] * v[rv + 4] + m[8] * v[rv + 5], rx = p[0] - this.r.pos[0], ry = p[1] - this.r.pos[1], dx = to[0] - p[0], dy = to[1] - p[1]; if (Math.hypot(dx, dy) > HOOK.slip) { this.free(); return; }
    let fx = HOOK.k * dx + HOOK.c * (v[rv] - wz * ry - v[g.v]), fy = HOOK.k * dy + HOOK.c * (v[rv + 1] + wz * rx - v[g.v + 1]); const n = Math.hypot(fx, fy); if (n > HOOK.most) { fx *= HOOK.most / n; fy *= HOOK.most / n; }
    const z = GOAL.com, M = d.xmat, b = g.body * 9, turn = (T: V3, k: (i: number) => number) => [0, 1, 2].map(c => k(c) * T[0] + k(3 + c) * T[1] + k(6 + c) * T[2]), tg = turn([-z * fy, z * fx, 0], i => M[b + i]), h = p[2] + z - this.r.pos[2], tr = turn([h * fy, -h * fx, ry * fx - rx * fy], i => m[i]);
    qf[g.v] = fx; qf[g.v + 1] = fy; for (let i = 0; i < 3; i++) { qf[g.v + 3 + i] = tg[i]; qf[rv + 3 + i] += tr[i]; } qf[rv] -= fx; qf[rv + 1] -= fy;
  }
}
const clampTo = (v: number, most: number) => Math.max(-most, Math.min(most, v));
const doinker: MechPlugin = {
  ...base, games: only, name: 'Doinker', about: 'A small arm that air swings down in front. It hooks a mobile goal by the rim to pull it away, and sweeps rings out of a corner when the robot turns.', power: ['piston'], holds: false, does: ['Down or up'], out: 0, up: 5, ratio: 1,
  fields: [F('side', 'On the left', '', 0, 1, 1, 1, 'Off: on the right side of the robot.')], acts: ['grip'], names: { grip: ['Doinker', 'Up', 'Down'] }, say: (_m, _a, v) => (v ? 'Doinker down' : 'Doinker up'), kg: () => 0.2, com: () => [-0.04, 0, 0.12], live: k => new DoinkerLive(k),
  build(k) {
    const s = k.v('side') > 0 ? 1 : -1, y = s * DOINK.y, L = DOINK.long; k.fix(box(DOINK.x, y - s * 0.014, 0.1, 0.0254, 0.0064, 0.08), piece('cylinder', DOINK.x - 0.055, y, 0.1, [0, 0, 0], { scale: [1, 0.55, 0.8] }));
    k.body('doink', [DOINK.x, y, DOINK.z], 0.1, [box(0, 0, L / 2, 0.0127, 0.0127, L), box(0.012, 0, L - 0.004, 0.036, 0.05, 0.005, { look: 'clear', hit: true, extra: 'friction=".25 .001 .0001"' }), box(0.022, 0, L - 0.012, 0.012, 0.0127, 0.014, { look: 'steel' }), bar(0, 0, 0, 0.0032, 0.03)], { type: 'hinge', axis: [0, 1, 0], lo: 0, hi: DOINK.down, damping: 0.02, armature: 0.002 }, { com: [0.004, 0, L * 0.7], inertia: [4e-4, 4e-4, 1e-4] });
  },
};
addMechType(DOINKER, doinker); addMechType(HANG1, hang); addMechType(HOOKS, hooks); addMechType(CLAMP, clamp); addMechType(ARM, arm); addMechType(CLIMB, climb);
export const partsOf = (r: RobotSim) => ({ hooks: find(r, HOOKS, HooksLive), clamp: find(r, CLAMP, ClampLive), arm: find(r, ARM, ArmLive), climb: find(r, CLIMB, ClimbLive) ?? find(r, HANG1, ClimbLive), doinker: find(r, DOINKER, DoinkerLive) });
export const hasType = (c: RobotConfig, t: string) => mechsOf(c).some(m => m.type === t);
export { HALF, RING };
