// The floor intake of this season's front-to-back robots (474G, 2498B, 16610A): rollers at the back knock a pin or cup over and
// pull it in lengthwise, a low channel takes it through the robot, and at the other end it stands up inside the open claw.
// How fast it goes follows from the motors. A piece on its way is moved along the channel instead of being pressed by every
// roller, like the rings on the hooks in High Stakes: it meets nothing until the claw has room for it. It never takes more
// than SG6 allows, one pin and one cup, counting what the claw holds.
import { CUP_H, GOALS, IN, LOADERS, LOADER_BORE, NEST, type Color } from '../../core/field.ts';
import { ratedRpm, outline, hasClaw, type RobotConfig } from '../../core/robot.ts';
import { addMechType, type Field } from '../../core/mechs.ts';
import { handOf } from '../../core/hand.ts';
import type { MechSim } from '../../core/mechsim.ts';
import type { MechAct } from '../../core/routine.ts';
import type { Free, RobotSim, V3 } from '../../core/sim.ts';
import type { Geom } from '../../core/parts.ts';
import type { MechLive, MechPlugin } from '../mech.ts';

export const THROUGH = 'override:through';
const F = (key: string, label: string, unit: string, lo: number, hi: number, step: number, def: number, about?: string): Field => ({ key, label, unit, lo, hi, step, def, about });
/** Half the length and the radius of a piece, how far its lowest point stays off the floor, how far ahead of the frame the rollers reach, and how long it takes to turn a piece over, seconds. The last two are estimates. */
const LONG = 0.0825, THICK = 0.041, RAMP = 0.012, MOUTH = 0.13, FLIP = 0.4, /** half the channel */ WIDE = 0.052, LEVEL = CUP_H / 2 + NEST, WHEEL = IN;
/** Places along the robot, metres from its middle: where the middle of a piece is when the rollers have it, where it waits, and where it is handed over. */
export function lane(c: RobotConfig) { const o = outline(c), end = hasClaw(c) ? o.gripX : o.front + 0.07; return { from: o.tail - 0.105, wait: Math.min(o.front - 0.07, end - 0.17), end }; }
type Q = [number, number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** The shortest turn that brings direction `a` onto `b`, put in front of `q`. */
function bring(q: Q, a: V3, b: V3): Q {
  let r: Q; const d = dot(a, b); if (d < -0.9999) { const n = Math.hypot(a[1], a[0]) || 1; r = Math.abs(a[2]) > 0.9 ? [0, 1, 0, 0] : [0, -a[1] / n, a[0] / n, 0]; } else { const s = Math.sqrt((1 + d) * 2); r = [s / 2, (a[1] * b[2] - a[2] * b[1]) / s, (a[2] * b[0] - a[0] * b[2]) / s, (a[0] * b[1] - a[1] * b[0]) / s]; }
  const o: Q = [r[0] * q[0] - r[1] * q[1] - r[2] * q[2] - r[3] * q[3], r[0] * q[1] + r[1] * q[0] + r[2] * q[3] - r[3] * q[2], r[0] * q[2] - r[1] * q[3] + r[2] * q[0] + r[3] * q[1], r[0] * q[3] + r[1] * q[2] - r[2] * q[1] + r[3] * q[0]], n = Math.hypot(...o); return o.map(v => v / n) as Q;
}
const toward = (a: V3, b: V3, by: number): V3 => { const d = Math.acos(Math.max(-1, Math.min(1, dot(a, b)))); if (d <= by) return b; const k = by / d, m = a.map((v, i) => v + (b[i] - v) * k) as V3, n = Math.hypot(...m); return n < 1e-3 ? [b[2], 0, -b[0]] : (m.map(v => v / n) as V3); };

export class ThroughLive implements MechLive {
  /** What is on its way: the pieces, the first one leads; where along the robot it is; which way round. */ load: { l: Free[]; x: number; p: V3; /** the end of it that goes first is its upper one */ up: 1 | -1; /** 0 to 1 while it is being turned over */ flip: number; checked: boolean } | null = null;
  /** Set by a computer player: which way up the next pin or cup should stand, whatever the settings say. */ aim: 1 | -1 | null = null;
  /** pieces handed to the claw so far */ passed = 0; private j: { q: number; v: number }; private r: RobotSim; private s: MechSim; private want = 0; private running = false; private t = 0; private other = false; private masks = new Map<number, [number, number]>(); readonly lane: ReturnType<typeof lane>;
  constructor(k: MechSim) { this.r = k.r; this.s = k; this.j = k.r.sim.joint(`r${k.r.index}_m${k.k}_r0`); this.lane = lane(k.r.cfg); }
  private get sim() { return this.r.sim; }
  /** Speed of the wheels, m/s, in is positive. */ get speed() { return this.sim.data.qvel[this.j.v] * WHEEL; }
  get word() { const v = this.speed; return this.load ? (this.load.flip > 0 ? 'turning a piece over' : v > 0.05 && this.load.x < this.lane.wait ? 'running in, 1 load' : this.load.x >= this.lane.wait - 0.002 ? 'waiting for the claw' : v < -0.05 ? 'running out' : 'holding') : v > 0.05 ? 'running in' : v < -0.05 ? 'running out' : 'stopped'; }
  loaded() { return this.load?.l.map(o => o.body) ?? []; }
  run(power: number) { if (power === this.want) return; this.want = power; for (const d of this.s.m.motors) this.r.command(d.port, power ? 'voltage' : 'hold', power * 120); }
  act(a: MechAct, v: number) { if (a === 'run') this.run(v); else if (a === 'turn') this.other = !!v; }
  drive(down: (k: never) => boolean, hit: (k: never) => boolean) { const k = this.s.m.keys; if (hit(k.a as never)) this.running = !this.running; if (hit(k.turn as never)) this.other = !this.other; const out = down(k.b as never); if (out) this.running = false; if (this.done) { this.running = false; this.done = false; } this.run(out ? -100 : this.running ? 100 : 0); }
  private done = false;
  stop() { this.running = false; this.want = 0; for (const d of this.s.m.motors) this.r.command(d.port, 'hold'); }
  // ---------- frames ----------
  private world(p: V3): V3 { const m = this.r.mat, o = this.r.pos; return [0, 1, 2].map(i => o[i] + m[i * 3] * p[0] + m[i * 3 + 1] * p[1] + m[i * 3 + 2] * p[2]) as V3; }
  private dir(p: V3): V3 { const m = this.r.mat; return [0, 1, 2].map(i => m[i * 3] * p[0] + m[i * 3 + 1] * p[1] + m[i * 3 + 2] * p[2]) as V3; }
  private local(p: V3): V3 { const o = this.r.pos; return this.undir([p[0] - o[0], p[1] - o[1], p[2] - o[2]]); }
  private undir(d: V3): V3 { const m = this.r.mat; return [0, 1, 2].map(c => m[c] * d[0] + m[3 + c] * d[1] + m[6 + c] * d[2]) as V3; }
  // ---------- taking a piece ----------
  /** Pins and cups the claw holds now. */
  private inClaw() { const h = this.r.cfg.game ? null : handOf(this.r), out = { pin: false, cup: false }; if (!h?.kind || !(h.kind === 'claw' ? this.r.clawClosed : h.closed)) return out; const [gx, gz] = h.at(this.r.liftQ), near = (o: Free) => { const p = this.local(this.sim.state(o).p); return Math.hypot(p[0] - gx, p[1]) < 0.06 && Math.abs(p[2] - gz) < 0.13; }; return { pin: this.sim.pins.some(near), cup: this.sim.cups.some(near) }; }
  private free(o: Free) { return !this.sim.carried.has(o.body); }
  private look() {
    if (this.load || this.speed < 0.15 || this.r.tipped) return; const { tail } = outline(this.r.cfg), S = this.sim, wide = (this.s.m.set.wide ?? 7) * IN / 2; let best: Free | null = null, near = 9;
    for (const o of S.loose) { if (!this.free(o)) continue; const w = S.state(o).p; if (w[2] > 0.13) continue; const p = this.local(w); if (p[0] > tail + 0.02 || p[0] < tail - MOUTH || Math.abs(p[1]) > wide || p[2] < 0) continue; if (GOALS.some(g => !S.bare && Math.hypot(g.x - w[0], g.y - w[1]) < 0.1) || LOADERS.some(l => Math.hypot(l.x - Math.sign(l.x) * LOADER_BORE - w[0], l.y - w[1]) < 0.05)) continue; const d = tail - p[0] + Math.abs(p[1]); if (d < near) { near = d; best = o; } }
    if (!best) return; const isCup = (o: Free) => S.cups.includes(o), axis = (o: Free) => S.state(o).axis, a = this.undir(axis(best)), lead: 1 | -1 = Math.abs(a[2]) > 0.7 ? (a[2] > 0 ? 1 : -1) : a[0] >= 0 ? 1 : -1; // knocked over from above its top goes first; lying, whichever end is nearer
    /** A pin that stands in a cup comes along with it, when it leads the way. */ const cup = isCup(best) ? best : S.cups.find(c => this.free(c) && nested(S.state(c), S.state(best!).p)) ?? null, pin = isCup(best) ? S.pins.find(p => this.free(p) && nested(S.state(best!), S.state(p).p)) ?? null : best, pair = cup && pin && dot(this.dir([Math.abs(a[2]) > 0.7 ? 0 : 1, 0, Math.abs(a[2]) > 0.7 ? 1 : 0]), S.state(pin).p.map((v, i) => v - S.state(cup).p[i]) as V3) > 0;
    const l = pair ? [cup!, pin!] : [best], has = this.inClaw(); if (l.some(o => (isCup(o) ? has.cup : has.pin))) return; // SG6
    const c = l[0], u = this.undir(axis(c)); this.load = { l, x: Math.max(this.lane.from - 0.03, this.local(S.state(c).p)[0]), p: this.local(S.state(c).p), up: Math.abs(u[2]) > 0.7 ? (u[2] > 0 ? 1 : -1) : pair ? (u[0] >= 0 ? 1 : -1) : lead, flip: 0, checked: false }; for (const o of l) this.hits(o, false);
  }
  private hits(o: Free, on: boolean) { const m = this.sim.model, a = m.body_geomadr[o.body], n = m.body_geomnum[o.body]; for (let g = a; g < a + n; g++) { if (on) { const k = this.masks.get(g)!; m.geom_contype[g] = k[0]; m.geom_conaffinity[g] = k[1]; } else { this.masks.set(g, [m.geom_contype[g], m.geom_conaffinity[g]]); m.geom_contype[g] = 0; m.geom_conaffinity[g] = 0; } } if (on) this.sim.carried.delete(o.body); else this.sim.carried.set(o.body, this.r.index); }
  private release(v: V3) { const q = this.load!; this.load = null; for (const o of q.l) { this.hits(o, true); this.velocity(o, v); } this.sim.rouse(...q.l.map(o => o.body)); }
  /** Moves with the robot, and `v` in the robot's own directions on top. */
  private velocity(o: Free, v: V3) { const d = this.sim.data.qvel, u = this.r.velocity, w = u[2], P = this.sim.data.qpos, c = this.r.pos, e = this.dir(v); d[o.v] = u[0] + e[0] - w * (P[o.q + 1] - c[1]); d[o.v + 1] = u[1] + e[1] + w * (P[o.q] - c[0]); d[o.v + 2] = e[2]; d[o.v + 3] = d[o.v + 4] = 0; d[o.v + 5] = 0; }
  /** The claw is open, down, the right way up, and nothing is in it. */
  private get ready() {
    const r = this.r, h = handOf(r); if (!h.kind) return true; if (r.liftIn > 0.7 || (h.kind === 'claw' ? r.clawClosed || r.clawGap > 0.012 : h.closed) || Math.abs(Math.sin((r.wristDeg * Math.PI) / 180)) > 0.2) return false;
    return !this.sim.loose.some(o => { if (this.load?.l.includes(o)) return false; const p = this.local(this.sim.state(o).p); return Math.hypot(p[0] - this.lane.end, p[1]) < 0.085 && p[2] < 0.2; });
  }
  /** What the colour sensor wants: true when the piece has to be turned over. */
  private wrong(): boolean {
    const q = this.load!, S = this.sim, o = q.l[0]; let turn = false; if (q.l.length > 1) return false; /* a pin would fall out of its cup */ if (this.aim) return q.up !== this.aim; const i = S.pins.indexOf(o as never), set = this.s.m.set, up = q.up > 0;
    if (i >= 0) { const p = S.pins[i], own: Color = this.r.place.alliance === 'red' ? 'R' : 'B', top = up ? p.top : p.bottom, low = up ? p.bottom : p.top, like = set.pin ?? 0; if (like === 1) turn = top !== own && low === own; else if (like === 2) turn = top !== 'Y' && low === 'Y'; }
    else { const like = set.cup ?? 0; if (like) turn = up !== (like === 1); } return turn !== this.other;
  }
  step(torque: Parameters<MechLive['step']>[0], qf: Float64Array) {
    const S = this.sim, m = this.s.m, w = S.data.qvel[this.j.v], DT = 0.001; qf[this.j.v] = m.motors.length ? torque(m.motors, m.ratio, m.ratio, S.data.qpos[this.j.q], w) - (this.load ? Math.tanh(w * 2) * 0.06 : 0) : 0; if (++this.t % 5 === 0) this.look();
    const q = this.load; if (!q) return; const L = this.lane, v = this.speed;
    if (this.r.tipped) return this.release([0, 0, 0]);
    if (q.flip > 0) { q.flip += DT / FLIP; if (q.flip >= 1) { q.flip = 0; q.up = -q.up as 1 | -1; this.other = false; } } else { let x = q.x + Math.max(-0.9, Math.min(1.1, v * 0.8)) * DT; if (x > L.wait && q.x <= L.wait + 1e-6 && v > 0) { if (!q.checked) { q.checked = true; if (this.wrong()) q.flip = 1e-6; else this.other = false; } if (q.flip || !this.ready) x = L.wait; } q.x = x; }
    // Lying in the channel, and standing up over the last bit of the way.
    const k = Math.max(0, Math.min(1, (q.x - L.wait) / (L.end - L.wait))), a = (k * k * (3 - 2 * k) * Math.PI) / 2, turn = a + q.flip * Math.PI, c = Math.abs(Math.cos(turn)), s = Math.abs(Math.sin(turn)), z = 0.004 + RAMP * (1 - k) + THICK * c + LONG * s, u: V3 = [Math.cos(turn), 0, Math.sin(turn)], to: V3 = [Math.min(q.x, L.end), 0, z];
    const step = (Math.abs(v) + 0.5) * DT, d = to.map((e, i) => e - q.p[i]) as V3, n = Math.hypot(...d); q.p = n <= step ? to : (q.p.map((e, i) => e + (d[i] * step) / n) as V3);
    const first = q.l[0], old = S.state(first).axis, want = this.dir(u.map(e => e * q.up) as V3), now = toward(old, want, 9 * DT), P = S.data.qpos, at = this.world(q.p);
    for (const o of q.l) { const h = o === first ? 0 : LEVEL * q.up, r = bring([P[o.q + 3], P[o.q + 4], P[o.q + 5], P[o.q + 6]], S.state(o).axis, dot(S.state(o).axis, old) < 0 ? (now.map(e => -e) as V3) : now); P.set(at.map((e, i) => e + now[i] * h) as V3, o.q); P.set(r, o.q + 3); this.velocity(o, [0, 0, 0]); }
    S.rouse(...q.l.map(o => o.body));
    if (q.x < L.from - 0.02 && v < 0) return this.release([-0.5, 0, 0]);
    if (q.x >= L.end - 1e-4 && Math.hypot(...(to.map((e, i) => e - q.p[i]) as V3)) < 0.003 && dot(now, want) > 0.9995) { this.release([0, 0, 0]); this.passed++; this.done = true; }
  }
}
/** A pin that sits in the upper end of a cup. */
function nested(c: { p: V3; axis: V3 }, p: V3) { const d = p.map((v, i) => v - c.p[i]) as V3, a = dot(d, c.axis); return Math.abs(Math.abs(a) - LEVEL) < 0.02 && Math.hypot(...d.map((v, i) => v - c.axis[i] * a)) < 0.03; }

const box = (x: number, y: number, z: number, dx: number, dy: number, dz: number, o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [dx, dy, dz], look: 'beam', ...o });
const shaft = (x: number, z: number, len: number): Geom => ({ s: 'cyl', p: [x, 0, z], d: [0.0032, len, 0], look: 'steel' });
/** Solid to the field, the floor and the other robots, so the mouth stops at a wall as the chassis does; not to a piece, for what lies in the channel is carried and what lies on the floor is taken by the rollers. */
const solid = { hit: true, noPieces: true };
const through: MechPlugin = {
  name: 'Floor intake', about: 'Rollers at the back knock a pin or cup over and pull it in, also one that already lies on the floor. It goes through the robot and stands up inside the open claw. Drive backwards to use it.', games: ['override'],
  power: ['motor'], turns: ['none'], rubber: false, spreads: false, holds: true, does: ['Take in', 'Push out'], out: 0, up: 3, ratio: 2, place: () => 'back', through: WIDE,
  fields: [F('wide', 'Mouth width', 'in', 4, 10, 0.5, 7), F('pin', 'Pins come out', '', 0, 2, 1, 0, '0: the end that goes in first is on top. 1: a colour sensor puts your own colour on top. 2: yellow on top.'), F('cup', 'Cups come out', '', 0, 2, 1, 0, '0: the end that goes in first is on top. 1: the solid end on top. 2: the clear end on top. Turning a piece over takes 0.4 s; a cup with a pin in it stays as it is.')],
  buttons: [['a', 'Take in'], ['b', 'Push out'], ['turn', 'Other way up, for the next piece']],
  acts: ['run', 'turn'], names: { turn: ['Turn the next piece over', 'Turn it over', 'Leave it'] }, say: (m, a, v) => (a === 'turn' ? (v ? `${m.name}: turn the next piece over` : `${m.name}: leave the next piece as it comes`) : v ? `${m.name} ${v > 0 ? 'in' : 'out'} at ${Math.abs(Math.round(v))}%` : `Stop the ${m.name.toLowerCase()}`),
  kg: m => 0.32 + m.motors.reduce((a, d) => a + (d.half ? 0.1 : 0.16), 0), com: c => [(outline(c).front - outline(c).tail) / -2, 0, 0.06], live: k => new ThroughLive(k),
  build(k) {
    const long = k.length, half = (k.v('wide') * IN) / 2, z = 0.105, X = (x: number) => -(x - k.edge[0]), l = lane(k.c), o = outline(k.c), free = { free: true, lo: 0, hi: 0, type: 'hinge' as const, axis: [0, 1, 0] as V3, damping: 5e-4, armature: 4e-4 };
    // Two clear walls with a floor between them, and arms that carry the first roller out over the mouth. All of it is solid to the field, so that the mouth stops at a wall as the chassis does; the motors and the shafts are drawn only.
    for (const s of [-1, 1]) k.fix(box(-long / 2, s * (WIDE + 0.001), 0.055, long, 0.0016, 0.075, { look: 'clear', ...solid }), box(-0.02, s * (half + 0.012), z, 0.075, 0.0127, 0.0127, solid), box(-0.01, s * (half + 0.004), 0.05, 0.05, 0.0016, 0.06, { look: 'clear', r: [0, 0, s * 18], ...solid })); k.fix(box(-long / 2 - 0.02, 0, 0.0095, long - 0.06, WIDE * 2, 0.0016, { look: 'clear', ...solid }), box(-0.02, 0, z + 0.0127, 0.0127, half * 2 + 0.036, 0.0127, solid));
    k.m.motors.forEach((d, i) => k.fix({ ...box(i === 2 ? -long * 0.5 : 0.034 - i * 0.0, i === 1 ? -half - 0.02 : half + 0.02, z, 0, 0, 0, { look: 'part', part: d.half ? 'half' : 'motor' }), r: i === 1 ? [180, 0, 0] : [0, 0, 0], rpm: ratedRpm(d) }));
    const roll = (n: string, x: number, h: number, r: number, wide: number, dir: 1 | -1) => k.body(n, [x, 0, h], 0.07, [{ s: 'cyl', p: [0, 0, 0], d: [r, wide, 0], look: 'flex', wheels: Math.max(2, Math.round(wide / 0.03)), ...solid }, shaft(0, 0, wide + 0.03)], { ...free, axis: [0, dir, 0] });
    const a = roll('r0', -0.004, z, WHEEL, half * 2, 1), rest = [[X(o.tail + long * 0.22), 0.122], [X(o.tail + long * 0.52), 0.122], [X(l.wait + 0.075), 0.128]].map(([x, h], i) => roll(`r${i + 1}`, x, h, 0.0206, 0.07, 1)); for (const b of rest) k.link(b, a, 1);
  },
};
addMechType(THROUGH, through);
