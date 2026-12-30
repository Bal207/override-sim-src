// Runs the mechanisms of mechs.ts: motor torque and piston force on their joints, what they hold, and the driver's buttons.
import { GOALS, QUADS, TOGGLES, type Quadrant } from './field.ts';
import { MECHS, PLUGINS, RUBBER, aligner, clampy, edgeOf, mechsOf, rollers, sideOf, sideYaw, usesMotor, usesPiston, val, type Mechanism } from './mechs.ts';
import { IN } from './field.ts';
import { Ratchet } from './ratchet.ts';
import { ratedRpm, type MotorDef } from './robot.ts';
import type { RobotSim, V3 } from './sim.ts';
import type { MechLive } from '../games/mech.ts';

type QV = { q: number; v: number };
/** Torque of a set of motors on a joint that moves `k` per radian of motor. */
export type Torque = (defs: MotorDef[], ratio: number, k: number, q: number, v: number) => number;
const RACK = 0.032, PINION = 0.0127, D = Math.PI / 180;
/** Motor degrees that send a pusher or wing all the way out. */ export const outDeg = (m: Mechanism) => (m.type === 'pusher' ? (val(m, 'stroke') * IN) / (PINION * m.ratio) / D : val(m, 'angle') / m.ratio);
export class MechSim {
  readonly m: Mechanism; private main: QV | null = null; private other: QV | null = null; private turning: QV | null = null; private arms: QV[] = []; private body: number;
  /** middle of a held piece in the mechanism's own frame, metres */ private at: V3; /** the behaviour of a mechanism that a game brought along */ readonly live: MechLive | null;
  constructor(readonly r: RobotSim, readonly k: number) {
    const m = (this.m = mechsOf(r.cfg)[k]), s = r.sim, p = `r${r.index}_m${k}`, j = (n: string) => s.joint(p + n); this.body = s.id('body', p);
    if (rollers(m.type) || m.type === 'toggle') this.main = j('_r0'); else if (clampy(m.type)) { this.main = j('_fingerL'); this.other = j('_fingerR'); } else if (m.type === 'pusher' || m.type === 'wing') this.main = j('_out');
    if (m.turn !== 'none') this.turning = j('_turn'); if (rollers(m.type)) this.arms = [j('_sL'), j('_sR')];
    const reach = m.type === 'intake' ? val(m, 'reach') * IN : 0; this.at = m.turn === 'none' ? [m.out * IN + reach, m.side * IN, m.up * IN] : m.type === 'intake' ? [reach, 0, 0] : [0.075, 0, 0]; this.live = PLUGINS[m.type]?.live(this) ?? null;
  }
  /** Without play the teeth would keep the sides apart while the motor holds, and a pin slips out. Gearing and play are estimates. */ private pawl = new Ratchet(0.006, 0.01);
  private get qp() { return this.r.sim.data.qpos; }
  private get qv() { return this.r.sim.data.qvel; }
  // ---------- state ----------
  /** Speed of the wheels in rpm; positive takes in. */ get rpm() { return this.main && (rollers(this.m.type) || this.m.type === 'toggle') ? (this.qv[this.main.v] * 30) / Math.PI : 0; }
  /** Degrees, 0 to `turned` - `rest` away from where it started. */ get deg() { return this.m.rest + (this.turning ? this.qp[this.turning.q] / D : 0); }
  /** 0 = in, closed or folded; 1 = all the way. */ get travel() { if (!this.main || rollers(this.m.type) || this.m.type === 'toggle') return 0; const q = this.qp[this.main.q], m = this.m; return clampy(m.type) ? q / 0.05 : m.type === 'pusher' ? q / (val(m, 'stroke') * IN) : q / (val(m, 'angle') * D); }
  /** How far the left side has moved out, inches. */ get spreadIn() { return this.arms[0] ? this.qp[this.arms[0].q] / IN : 0; }
  get gripping() { return clampy(this.m.type) && (usesPiston(this.m) ? !!this.r.adi[this.m.adi] : this.travel > 0.12); }
  get extended() { return usesPiston(this.m) ? !!this.r.adi[this.m.adi] : this.travel > 0.5; }
  get opened() { return this.m.ratchet ? this.spreadIn > 0.7 * val(this.m, 'open') : this.m.spread && !!this.r.adi[this.m.spreadAdi]; }
  get isTurned() { const { rest, turned } = this.m; return Math.abs(this.deg - turned) < Math.abs(this.deg - rest); }
  /** What it is doing, in a word or two. */
  get word(): string {
    if (this.live) return this.live.word;
    const t = this.m.type, turned = this.m.turn !== 'none' && this.isTurned ? ', turned' : ''; if (t === 'toggle') return Math.abs(this.rpm) > 15 ? 'turning' : 'still'; if (t === 'bar' || aligner(t)) return 'fixed'; if (t === 'pusher' || t === 'wing') return this.extended ? 'out' : 'in';
    if (clampy(t)) return (this.gripping ? (this.loaded().length ? 'holding' : 'closed') : 'open') + turned; if (this.loaded().length && Math.abs(this.rpm) < 15) return 'holding' + turned; if (t === 'fork') return 'empty' + turned; return (this.opened ? 'open' : this.rpm > 15 ? 'running in' : this.rpm < -15 ? 'running out' : 'stopped') + turned;
  }
  // ---------- commands, the way the robot's own code would give them ----------
  /** Wheels at -100 to 100 % voltage. 0 holds them still. */ run(power: number) { for (const d of usesMotor(this.m) ? this.m.motors : []) this.r.command(d.port, power ? 'voltage' : 'hold', power * 120); }
  /** Closes a clamp, or sends a pusher or wing out. */
  set(on: boolean) { const m = this.m; if (usesPiston(m)) this.r.adi[m.adi] = on; else if (clampy(m.type)) for (const d of m.motors) this.r.command(d.port, 'voltage', on ? 8000 : -6000); else for (const d of m.motors) this.r.command(d.port, 'position', on ? outDeg(m) : 0, ratedRpm(d)); }
  turnTo(deg: number) { const m = this.m; if (m.turn === 'none') return; if (m.turnBy === 'piston') this.r.adi[m.turnAdi] = Math.abs(deg - m.turned) < Math.abs(deg - m.rest); else this.r.command(m.turnMotor.port, 'position', (deg - m.rest) / m.turnRatio, ratedRpm(m.turnMotor)); }
  spread(open: boolean) { if (this.m.spread) this.r.adi[this.m.spreadAdi] = open; }
  /** Holds everything where it is, for the end of a period. */
  stop() { if (this.live) return this.live.stop(); if (usesMotor(this.m)) for (const d of this.m.motors) this.r.command(d.port, this.m.type === 'toggle' ? 'brake' : 'hold'); if (this.m.turn !== 'none' && this.m.turnBy === 'motor') this.r.command(this.m.turnMotor.port, 'hold'); }
  // ---------- physics ----------
  step(torque: Torque, qf: Float64Array) {
    if (this.live) return this.live.step(torque, qf);
    const m = this.m, a = this.main, qp = this.qp, qv = this.qv, q = a ? qp[a.q] : 0, v = a ? qv[a.v] : 0, on = !!this.r.adi[m.adi];
    if (a) {
      if (rollers(m.type) || m.type === 'toggle') qf[a.v] = m.motors.length ? torque(m.motors, m.ratio, m.ratio, q, v) : 0;
      else if (clampy(m.type)) { const f = usesMotor(m) ? torque(m.motors, m.ratio, RACK * m.ratio, q, v) * 0.4 : on ? val(m, 'force') : -val(m, 'force') * 0.6; qf[a.v] = f; qf[this.other!.v] = f; }
      else if (m.type === 'pusher') qf[a.v] = usesMotor(m) ? torque(m.motors, m.ratio, PINION * m.ratio, q, v) * 0.85 : val(m, 'force') * (on ? 1 : -0.8);
      else qf[a.v] = usesMotor(m) ? torque(m.motors, m.ratio, m.ratio, q, v) * 0.9 : val(m, 'force') * 0.03 * (on ? 1 : -0.8);
    }
    if (this.turning) { const t = this.turning, way = Math.sign(m.turned - m.rest) || 1; qf[t.v] = m.turnBy === 'motor' ? torque([m.turnMotor], m.turnRatio, m.turnRatio, qp[t.q], qv[t.v]) * 0.9 : 1.6 * way * (this.r.adi[m.turnAdi] ? 1 : -1); }
    if (m.ratchet && a) { const [l, r] = this.arms, f = this.pawl.push(-q, -v, (qp[l.q] + qp[r.q]) / 2, (qv[l.v] + qv[r.v]) / 2), even = 1500 * (qp[l.q] - qp[r.q]) + 15 * (qv[l.v] - qv[r.v]); qf[a.v] += f * this.pawl.k; qf[l.v] = f ? 0.4 * f - even : 0; qf[r.v] = f ? 0.4 * f + even : 0; } // pushed apart, the arms are geared together; pulled shut, each gives way on its own
    if (m.spread) for (const s of this.arms) qf[s.v] = this.r.adi[m.spreadAdi] ? 25 + RUBBER[m.rubber].k * val(m, 'open') * IN : 0; // air against the springs that close it
  }
  // ---------- pieces ----------
  private frame() { const d = this.r.sim.data, i = this.body, o = d.xpos.subarray(i * 3, i * 3 + 3), R = d.xmat.subarray(i * 9, i * 9 + 9), a = this.at; return { R, p: [0, 1, 2].map(n => o[n] + R[n * 3] * a[0] + R[n * 3 + 1] * a[1] + R[n * 3 + 2] * a[2]) as V3 }; }
  /** Where it holds a piece now: the place, and the way the piece points when it starts the match there. */
  hold(): { p: V3; axis: V3 } {
    if (this.live?.hold) return this.live.hold();
    const { R, p } = this.frame(), t = this.m.type, col = (n: number): V3 => [R[n], R[3 + n], R[6 + n]]; if (t === 'intake') return { p: p.map((v, i) => v - 0.002 * col(0)[i]) as V3, axis: col(0) };
    const up = t === 'fork' ? 0.004 : this.m.turn === 'none' && !this.riding ? 0.088 - this.m.up * IN : Math.max(-0.03, 0.088 - p[2]); return { p: p.map((v, i) => v + up * col(2)[i]) as V3, axis: col(2) };
  }
  /** The side of the robot it works at, radians from the front. */ get side() { return sideYaw[sideOf(this.r.cfg, this.m)] * D; }
  private get riding() { return this.m.on === 'lift' && this.r.cfg.lift.type !== 'none'; }
  /** Where the mechanism takes a piece in, and which way it faces. */
  mouth() { const { R, p } = this.frame(); return { x: p[0], y: p[1], z: p[2], dx: R[0], dy: R[3] }; }
  /** Pieces near the hold point: body, and how far along the way in (x), across (y) and up (z) in the mechanism's own frame. */
  near(x: number, y: number, z: number) {
    const s = this.r.sim, { R, p } = this.frame(), out: { body: number; x: number; y: number; z: number }[] = [];
    for (const o of s.loose) { const q = s.state(o).p, d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = [0, 1, 2].map(n => d[0] * R[n] + d[1] * R[3 + n] + d[2] * R[6 + n]); if (Math.abs(l[0]) < x && Math.abs(l[1]) < y && Math.abs(l[2]) < z && (s.bare || s.game || !GOALS.some(g => Math.hypot(g.x - q[0], g.y - q[1]) < 0.09 && q[2] > g.h - 0.03))) out.push({ body: o.body, x: l[0], y: l[1], z: l[2] }); }
    return out;
  }
  /** Bodies of the pieces that sit where the mechanism holds them. */
  loaded(): number[] {
    if (this.live) return this.live.loaded();
    const t = this.m.type; if (!MECHS[t].holds) return [];
    if (t === 'side' && val(this.m, 'stop') < 0.5) return this.near(0.075, 0.035, 0.08).filter(o => o.x < -0.045).map(o => o.body); if (t === 'side') return this.near(0.034, 0.03, 0.08).filter(o => o.x < 0.014).map(o => o.body); if (t === 'intake') return this.near(0.06, 0.05, 0.05).filter(o => o.x < 0.038).map(o => o.body);
    if (t === 'conveyor') { const up = val(this.m, 'rise') * IN - 0.04, on = Math.tan(val(this.m, 'lean') * D) * Math.max(0, up - val(this.m, 'straight') * IN); return this.near(0.4, 0.04, 0.5).filter(o => o.z > up && Math.abs(o.x - on) < 0.06).map(o => o.body); }
    if (t === 'fork') return this.near(0.04, 0.03, 0.05).filter(o => o.z > -0.004).map(o => o.body); return this.near(0.03, 0.035, 0.07).map(o => o.body);
  }
}
// ---------- driver ----------
/** Belts wait until a piece is this near their middle, metres: off to the front it would hang at an angle. */ const CENTRED = 0.004;
const third = (2 * Math.PI) / 3;
/** Turns toggles by whole faces with a roller on any side of the robot. */
export class FaceTurner {
  private face: { q: Quadrant; to: number; dir: number; t: number; ok: number } | null = null;
  /** `yaw`: the side the roller is on, radians from the robot's front. `edge`: how far that side is from its middle, metres. */
  constructor(private r: RobotSim, private port: number, private yaw: number, private edge: number, private side = 0) {}
  /** The toggle within reach of the roller. */
  private here() { if (this.r.sim.game) return null; const r = this.r, a = r.yaw + this.yaw, [x, y] = r.pos, ox = Math.cos(a), oy = Math.sin(a), sx = x - oy * this.side, sy = y + ox * this.side; return QUADS.find(q => { const t = TOGGLES[q], wall = Math.abs(t.x) > Math.abs(t.y), out = wall ? ox * Math.sign(t.x) : oy * Math.sign(t.y); return out > 0.7 && Math.abs(wall ? t.x - x : t.y - y) < this.edge + 0.145 && Math.abs(wall ? t.y - sy : t.x - sx) < 0.42; }) ?? null; }
  /** One press turns exactly one face, and holding goes on face by face. Away from a toggle the roller just spins. */
  tick(dir: number, pressed: boolean) {
    const r = this.r, q = this.here(), f = this.face; if (!q || (f && f.q !== q)) { this.face = null; r.command(this.port, dir ? 'voltage' : 'brake', dir * 9000); return; }
    const a = r.sim.data.qpos[r.sim.toggles[q].q]; if (dir && (pressed || !f || (f.ok > 0.3 && f.dir === dir))) { const s = -dir, from = f && f.dir === dir && f.ok < 0.05 ? f.to : a; this.face = { q, dir, t: 0, ok: 0, to: s * third * (Math.floor((s * from) / third + 0.25) + 1) }; }
    const n = this.face; if (!n) { r.command(this.port, 'brake'); return; } const e = n.to - a; n.t += 0.01; n.ok = Math.abs(e) < 0.06 ? n.ok + 0.01 : 0; if (!dir && (n.ok > 0.1 || n.t > 1)) this.face = null;
    r.command(this.port, Math.abs(e) < 0.05 ? 'brake' : 'voltage', -Math.sign(e) * Math.min(10000, 2200 + 5200 * Math.abs(e)));
  }
}
const BIT: Record<string, number> = { L1: 1, L2: 2, R1: 4, R2: 8, UP: 16, DOWN: 32, LEFT: 64, RIGHT: 128, X: 256, B: 512, Y: 1024, A: 2048 };
/** The buttons of one mechanism. Clamps close by themselves on a new piece, wheels stop once they hold one, and nothing takes back what was just let go. */
export class MechDriver {
  private on = false; private running = false; private turned: boolean; private open = false; private shut = 0; private still = 0; private quiet = 0; private left = new Set<number>(); private last = 0; private faces: FaceTurner | null = null;
  constructor(private s: MechSim) { const m = s.m, r = s.r; this.on = clampy(m.type) ? s.gripping : s.extended; this.turned = m.turn !== 'none' && s.isTurned; this.open = s.opened; if (m.type === 'toggle' && m.motors[0]) { const at = sideOf(r.cfg, m), e = edgeOf(r.cfg, at, 'toggle'); this.faces = new FaceTurner(r, m.motors[0].port, sideYaw[at] * D, Math.abs(e[0] + e[1]), m.side * IN); } }
  /** Pieces still in reach stay on the list of what was let go. */
  private fresh(l: number[]) { if (this.left.size) { const close = new Set(this.s.near(0.13, 0.1, 9).map(o => o.body)); for (const b of this.left) if (!close.has(b)) this.left.delete(b); } return l.filter(b => !this.left.has(b)); }
  private letGo() { this.left = new Set(this.s.near(0.13, 0.1, 9).map(o => o.body)); this.quiet = 0.3; }
  tick(buttons: number, press: number) {
    const s = this.s, m = s.m, k = m.keys, down = (n: string) => !!(buttons & (BIT[n] ?? 0)), hit = (n: string) => !!(press & (BIT[n] ?? 0)); if (s.live) return s.live.drive(down, hit); this.shut = Math.max(0, this.shut - 0.01); this.quiet = Math.max(0, this.quiet - 0.01);
    if (this.faces) { this.faces.tick(down(k.a) ? -1 : down(k.b) ? 1 : 0, hit(k.a) || hit(k.b)); return; }
    if (hit(k.turn)) this.turned = !this.turned; if (m.turn !== 'none') s.turnTo(this.turned ? m.turned : m.rest);
    if (rollers(m.type)) {
      const have = this.fresh(s.loaded()), x = have.length ? s.near(0.4, 0.2, 0.5).find(o => o.body === have[0])?.x ?? 0 : 9, moving = m.type === 'intake' && Math.abs(x - this.last) > 2e-4; this.last = x; this.still = have.length && this.running && !this.quiet && !moving ? this.still + 0.01 : 0;
      if (hit(k.a)) { this.running = !this.running; if (this.running && m.type === 'conveyor' && s.loaded().length) this.letGo(); } // a second press sends the piece off the top
      if (this.running && this.still > (m.type === 'side' ? 0.12 : m.type === 'intake' ? 0.25 : 0)) this.running = false;
      if (down(k.b)) { this.running = false; this.letGo(); }
      if (m.spread) { if (hit(k.spread) && !this.shut) { this.open = !this.open; if (this.open) { this.running = false; this.letGo(); } } else if (this.open && this.fresh(s.near(0.026, 0.035, 0.08).filter(o => m.type !== 'conveyor' || o.x < CENTRED).map(o => o.body)).length) { this.open = false; this.shut = 0.3; } s.spread(this.open); }
      s.run(down(k.b) ? -val(m, 'push') : this.running ? 100 : 0); return;
    }
    if (clampy(m.type)) { if (hit(k.a) && !this.shut) { this.on = !this.on; if (!this.on) this.letGo(); } else if (!this.on && this.fresh(s.near(0.022, 0.035, 0.07).map(o => o.body)).length) { this.on = true; this.shut = 0.3; } } else if (hit(k.a)) this.on = !this.on;
    if (m.type !== 'fork' && m.type !== 'bar' && !aligner(m.type)) s.set(this.on);
  }
}
