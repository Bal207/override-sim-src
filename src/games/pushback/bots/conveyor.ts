// The conveyors of the Push Back robots. A block is a real loose body the whole time: rubber drives it along the line of the
// design with a grip that has a limit, side plates and rollers keep it on the line, and blocks push each other by contact.
// Whatever pushes a block pushes the robot back, and loads the motor that turns the roller. ESTIMATE: how hard rubber grips.
import { addMechType } from '../../../core/mechs.ts';
import type { MechSim, Torque } from '../../../core/mechsim.ts';
import type { MechAct } from '../../../core/routine.ts';
import type { V3 } from '../../../core/sim.ts';
import type { MechLive, MechPlugin, BuildKit } from '../../mech.ts';
import { AHEAD, BACK, DESIGNS, FRONT, LOW, upperToo, type Design } from './designs.ts';
import { HOOD, TONGUE, type HoodLive, type PistonLive } from './extras.ts';
import { buildLook } from './look.ts';
import type { Track } from './track.ts';

export type Mode = 'stop' | 'in' | 'long' | 'upper' | 'lower' | 'out';
export type Goal3 = 'long' | 'upper' | 'lower';
export interface Held { body: number; v: number; on: Track; s: number; /** still in front of the rollers, not on the line yet */ mouth: boolean }
/** How stiffly plates and rollers keep a block on the line, N/m, and what stops it swinging. */ const KEEP = 420, CALM = 6, ALIGN = 0.06, TURN = 3e-3, PULL = 9, J = 0.35;
/** Where the intake can grip: the middle of a block ahead of the frame, with the tongue up and down, and to the side. */ const REACH = 0.1, FAR = 0.128, WIDE = 0.12;
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v));
export class ConveyorLive implements MechLive {
  readonly d: Design; mode: Mode = 'stop'; held: Held[] = []; /** share of full power */ power = 1;
  protected s: MechSim; protected speed = [0, 0]; protected way = [0, 0]; protected volts = [NaN, NaN]; protected load = [0, 0]; protected n = 0; protected close: { body: number; v: number }[] = []; protected prev = new Map<number, number[]>(); protected on = false; protected quiet = 0; protected still = 0; protected back = 0; protected lastIn = -1; protected spin: { j: { q: number; v: number }; motor: number; k: number }[]; protected front: number;
  constructor(s: MechSim, d: Design) {
    this.s = s; this.d = d; const r = s.r, p = `r${r.index}_m${s.k}_`; this.front = FRONT; this.spin = d.rollers.map((q, i) => ({ j: r.sim.joint(`${p}roll${i}`), motor: q.motor, k: (d.gear[q.motor] / q.r) * -q.side }));
this.near(); this.adopt();
  }
  /** A block that lies between the plates without the conveyor having brought it there, such as the preload. */
  protected adopt() { for (const o of this.close) { if (this.held.some(h => h.body === o.body)) continue; const [x, y, z] = this.local(o.body); if (x > this.front - 0.01 || Math.abs(y) > 0.02) continue; const f = this.d.line.find(x, z); if (f.off < 0.02 && f.s > 0.05 && f.s < this.d.line.length - 0.03) this.held.push({ ...o, on: this.d.line, s: f.s, mouth: false }); } }
  // ---------- places ----------
  protected local(body: number): V3 { const r = this.s.r, o = r.pos, R = r.sim.data.xmat, b = r.body * 9, x = r.sim.data.xpos, q = [x[body * 3] - o[0], x[body * 3 + 1] - o[1], x[body * 3 + 2] - o[2]]; return [0, 1, 2].map(k => q[0] * R[b + k] + q[1] * R[b + 3 + k] + q[2] * R[b + 6 + k]) as V3; }
  protected near() { const r = this.s.r, o = r.pos, x = r.sim.data.xpos; this.close = r.sim.loose.filter(f => Math.abs(x[f.body * 3] - o[0]) < 0.42 && Math.abs(x[f.body * 3 + 1] - o[1]) < 0.42 && x[f.body * 3 + 2] < 0.6).map(f => ({ body: f.body, v: f.v })); }
  protected get tongue() { const m = this.s.r.mechs.find(k => k.m.type === TONGUE); return !!m && !!this.s.r.adi[m.m.adi]; }
  /** Held on the line, the one that leaves first at a long goal first. */ get row() { return this.held.filter(h => !h.mouth).sort((a, b) => (b.on === this.d.line ? b.s : this.d.upper!.from) - (a.on === this.d.line ? a.s : this.d.upper!.from)); }
  loaded() { return this.row.map(h => h.body); }
  get full() { return this.row.length >= this.d.cap; }
  get word() { const n = this.row.length; return { stop: 'stopped', in: 'taking in', long: 'out at the top', upper: 'out at the middle', lower: 'out at the bottom', out: 'out in front' }[this.mode] + (n ? `, ${n} block${n > 1 ? 's' : ''}` : ''); }
  /** On the way down to the front and none is near the way out yet: full speed. */ private get low() { return !this.d.bin && this.held.every(h => h.mouth || h.s > 0.34); }
  /** Share of the voltage for a long goal: at full speed a block climbs on the one before it in the open end of the goal and wedges. The last one goes slower still, or it slides on. */ protected get gentle() { return Math.min(1, (this.d.out === 'front' ? 0.0143 : 0.0168) / this.d.gear[1]) * (this.row.length < 2 ? 0.55 : 1); }
  // ---------- what its own code decides every 10 ms ----------
  /** Which way each motor turns, by mode: the first pushes from the floor up to the split, the second from there to the way out. */
  protected want(): [number, number] {
    const u = this.d.upper, above = u ? this.held.some(h => !h.mouth && h.on === this.d.line && h.s > u.from + 0.012) : false, lead = u ? Math.max(0, ...this.held.filter(h => !h.mouth && h.on === this.d.line && h.s <= u.from + 0.012).map(h => h.s)) : 0; /* blocks below the door back off while others come down past it */ switch (this.mode) {
      case 'in': return [1, this.quiet > 0.3 ? 0 : 1]; case 'long': return [1, 1]; case 'lower': case 'out': return [-1, -1];
      case 'upper': return above ? [lead > u!.from - 0.095 ? -0.5 : 0, -1] : [this.held.some(h => u && h.on === u.line) ? (lead > u!.from - 0.095 ? -0.4 : 0) : 1, -1]; default: return [0, 0]; }
  }
  protected think() {
    this.near(); if (!this.full && (this.mode === 'stop' || this.mode === 'in')) this.adopt(); const r = this.s.r, hood = r.mechs.find(k => k.m.type === HOOD); if (hood) r.adi[hood.m.adi] = this.mode === 'long' || (hood.live as HoodLive).open; if (this.d.upper && this.s.m.spread) r.adi[this.s.m.spreadAdi] = this.mode === 'upper';
    // The upper rollers only run while something moves: packed blocks would stall the motor for nothing.
    const n = this.row.length, top = this.row[0]; if (n !== this.lastIn || (top && top.s < this.d.stop - 0.02 && this.moving())) this.quiet = 0; else this.quiet += 0.01; this.lastIn = n;
    // Stuck while pushing out: run backwards for a moment and try again, as team code does when a motor stalls.
    const out = this.mode === 'long' || this.mode === 'upper' || this.mode === 'lower' || this.mode === 'out'; if (this.back > 0) this.back -= 0.01; else if (out && this.loaded().length && !this.moving()) { if ((this.still += 0.01) > 0.3) { this.still = 0; this.back = 0.2; this.jammed(); } } else this.still = 0;
    this.want().forEach((q, i) => { const w = this.back > 0 ? -q : q, v = w * 12000 * this.power * (this.mode === 'lower' ? (this.low ? 1 : 0.5) : this.mode === 'upper' ? 0.42 : this.mode === 'long' && !this.d.lever ? this.gentle : 1), def = this.s.m.motors[i]; if (!def || v === this.volts[i]) return; this.volts[i] = v; r.command(def.port, v ? 'voltage' : 'hold', v); });
  }
  protected moving() { return this.held.some(h => !h.mouth && this.along(h) > 0.04); }
  /** Speed of a block along its line, over the robot. */ private along(h: Held) { const [v, p] = this.speedOf(h); return v[0] * p.tx + v[2] * p.tz; }
  protected speedOf(h: Held): [V3, ReturnType<Track['point']>] { const r = this.s.r, d = r.sim.data, qv = d.qvel, R = d.xmat, b = r.body * 9, l = this.local(h.body), w = [qv[r.v + 3], qv[r.v + 4], qv[r.v + 5]], u = [0, 1, 2].map(k => qv[h.v + k] - qv[r.v + k]), a = [0, 1, 2].map(k => u[0] * R[b + k] + u[1] * R[b + 3 + k] + u[2] * R[b + 6 + k]); return [[a[0] - (w[1] * l[2] - w[2] * l[1]), a[1] - (w[2] * l[0] - w[0] * l[2]), a[2] - (w[0] * l[1] - w[1] * l[0])], h.on.point(h.s)]; }
  // ---------- one physics step ----------
  step(torque: Torque, qf: Float64Array) {
    const d = this.s.r.sim.data, D = this.d; if (this.n++ % 10 === 0) this.think();
    for (const [v, f] of this.prev) for (let k = 0; k < 6; k++) { const q = qf[v + k] - f[k]; qf[v + k] = Math.abs(q) < 1e-9 ? 0 : q; } this.prev.clear(); this.load = [0, 0];
    if (this.mode === 'in' && !this.full) this.gather();
    this.before(qf);
    for (const h of this.held.slice()) this.carry(h, qf);
    this.s.m.motors.slice(0, 2).forEach((def, i) => { const f = torque([def], 1, D.gear[i], this.way[i], this.speed[i]) * 0.8; this.speed[i] += (0.001 * (f - this.load[i])) / J; this.way[i] += 0.001 * this.speed[i]; });
    for (const q of this.spin) { d.qvel[q.j.v] = (this.speed[q.motor] / D.gear[q.motor]) * q.k; }
  }
  /** For designs with more than rollers: what else happens in a step, whether rubber touches a block, and what else pushes it. */
  protected before(_qf: Float64Array) {} protected jammed() {} protected rubber(_h: Held) { return true; } protected shove(_h: Held, _vt: number) { return 0; }
  /** Blocks that come under the front rollers. */
  protected gather() { const reach = this.tongue ? FAR : REACH; for (const o of this.close) { if (this.held.some(h => h.body === o.body)) continue; const [x, y, z] = this.local(o.body); if (x > this.front - 0.02 && x < this.front + reach && Math.abs(y) < (x > this.front + 0.05 ? WIDE : 0.06) && z < 0.085) this.held.push({ ...o, on: this.d.line, s: 0, mouth: true }); } }
  protected carry(h: Held, qf: Float64Array) {
    const D = this.d, l = this.local(h.body), [x, y, z] = l, u = D.upper;
    if (h.mouth) { if (this.mode !== 'in' || x > this.front + FAR + 0.02 || Math.abs(y) > WIDE + 0.02 || z > 0.12) { this.drop(h); return; } if (x < this.front + 0.035 && Math.abs(y) < 0.018) { h.mouth = false; h.s = D.line.find(x, z, 0.05).s; } }
    // The door: a block that comes to it from below or from above leaves the line.
    if (!h.mouth && this.mode === 'upper' && u && h.on === D.line && Math.abs(h.s - u.from) < 0.014) { h.on = u.line; h.s = 0; }
    if (!h.mouth && this.mode !== 'upper' && u && h.on === u.line) { const f = D.line.find(x, z, u.from); if (h.s < 0.05) { h.on = D.line; h.s = f.s; } }
    if (!h.mouth) { const f = h.on.find(x, z, h.s); if (f.off > 0.05 || Math.abs(y) > 0.05) { this.drop(h); return; } h.s = f.s; }
    const [v, p] = this.speedOf(h), F: V3 = [0, 0, 0], low = this.mode === 'lower' || this.mode === 'out';
    if (h.mouth) { // rollers pull it back, funnels bring it to the middle
      const f = clamp(PULL * (this.speed[0] + v[0]), D.grip[0]); if (this.speed[0] > 0) { F[0] = -f; this.load[0] += f; } F[1] = clamp(-60 * y, 1.6) - 0.6 * v[1];
    } else {
      const branch = h.on !== D.line, i = branch || h.s > D.split ? 1 : 0, gone = this.gone(h, x); if (gone === 2) { this.drop(h); return; }
      const end = branch || h.s > D.stop - 0.03 || h.s < 0.16, cap = this.mode === 'in' ? (h.s < 0.2 ? D.grip[0] : D.grip[1]) : end ? D.grip[2] : D.grip[1] * (low ? 0.8 : 1.6), run = branch ? -this.speed[1] : this.speed[i] * (low && h.s > 0.2 && !this.low ? 0.6 : 1); // out in front: the ones behind come slower, or they press the first one down on the edge of the goal
      const vt = v[0] * p.tx + v[2] * p.tz, f = this.rubber(h) ? clamp(PULL * (run - vt), cap) : 0, by = this.shove(h, vt); this.load[i] += branch ? -f : f; F[0] += f * p.tx; F[2] += f * p.tz; if (by) { F[0] += by * p.tx; F[2] += by * p.tz; this.load[1] += by; }
      if (!branch && this.mode !== 'long' && h.s > D.stop) { const e = Math.min(40, 1500 * (h.s - D.stop) + 12 * Math.max(0, vt)); F[0] -= e * p.tx; F[2] -= e * p.tz; } // the hood, or a roller that stands still
      if (!gone) { // on the line
        const want = low && h.s < 0.2 ? Math.max(p.z, LOW + 0.005) : p.z, ex = p.x - x, ez = want - z, off = -ex * p.tz + ez * p.tx, vn = -v[0] * p.tz + v[2] * p.tx, soft = Math.min(1, Math.max(0, (this.front + 0.05 - x) / 0.04)), /* half way out the walls of the goal lead it */ free = low ? 1 : this.edge(h, x) ? 0.2 : 1, n = free * (clamp(KEEP * off, 14) - CALM * vn) * (low ? 1 : soft); F[0] -= n * p.tz; F[2] += n * p.tx; F[1] = (clamp(-KEEP * y, 14) - CALM * v[1]) * (low ? 1 : Math.max(0.25, soft)) * free;
      }
      this.steady(h, qf, p.tx, p.tz, 1);
    }
    this.push(h, l, F, qf);
  }
  /** 0: inside; 1: at the way out, where only the last roller touches it; 2: out. */
  protected gone(h: Held, x: number): 0 | 1 | 2 {
    const low = this.mode === 'lower' || this.mode === 'out'; if (low || (this.mode === 'stop' && x > this.front + 0.03)) return x > this.front + 0.072 ? 2 : x > this.front + 0.02 ? 1 : 0; if (this.mode === 'in' && x > this.front + FAR) return 2;
    if (this.d.out === 'back' && (h.on !== this.d.line || h.s > this.d.stop - 0.05)) return x < BACK - 0.036 ? 2 : x < BACK - 0.02 ? 1 : 0;
    if (this.d.out === 'front' && (h.on !== this.d.line || h.s > this.d.stop - 0.05)) return x > this.front + AHEAD + 0.036 ? 2 : x > this.front + AHEAD + 0.02 ? 1 : 0; return 0;
  }
  /** Its front is already in the goal. */ private edge(h: Held, x: number) { if (h.on === this.d.line && h.s < this.d.stop - 0.05) return false; return this.d.out === 'back' ? x < BACK + 0.035 : x > this.front + AHEAD - 0.035; }
  /** Plates and rubber on two sides turn a block until its faces lie along the line. */
  protected steady(h: Held, qf: Float64Array, tx: number, tz: number, k: number) {
    const r = this.s.r, d = r.sim.data, R = d.xmat, b = r.body * 9, m = h.body * 9, T: V3 = [0, 0, 0], world = (q: number[]) => [0, 1, 2].map(i => R[b + i * 3] * q[0] + R[b + i * 3 + 1] * q[1] + R[b + i * 3 + 2] * q[2]);
    for (const to of [world([tx, 0, tz]), world([0, 1, 0])]) { let best = [0, 0, 0], dot = 0; for (let c = 0; c < 3; c++) { const a = [R[m + c], R[m + 3 + c], R[m + 6 + c]], q = a[0] * to[0] + a[1] * to[1] + a[2] * to[2]; if (Math.abs(q) > Math.abs(dot)) { dot = q; best = a.map(v => v * Math.sign(q)); } } T[0] += ALIGN * k * (best[1] * to[2] - best[2] * to[1]); T[1] += ALIGN * k * (best[2] * to[0] - best[0] * to[2]); T[2] += ALIGN * k * (best[0] * to[1] - best[1] * to[0]); }
    const f = this.mine(h.v); for (let c = 0; c < 3; c++) { const a = T[0] * R[m + c] + T[1] * R[m + 3 + c] + T[2] * R[m + 6 + c] - TURN * k * d.qvel[h.v + 3 + c]; qf[h.v + 3 + c] += a; f[3 + c] += a; } // a turning block is so light that its push on the robot is left out
  }
  protected mine(v: number) { let f = this.prev.get(v); if (!f) this.prev.set(v, (f = [0, 0, 0, 0, 0, 0])); return f; }
  /** A force on a block in the robot's frame, and the same one back on the robot. */
  protected push(h: Held, at: V3, F: V3, qf: Float64Array) {
    const r = this.s.r, R = r.sim.data.xmat, b = r.body * 9, f = this.mine(h.v); for (let k = 0; k < 3; k++) { const w = R[b + k * 3] * F[0] + R[b + k * 3 + 1] * F[1] + R[b + k * 3 + 2] * F[2]; qf[h.v + k] += w; f[k] += w; qf[r.v + k] -= w; }
    qf[r.v + 3] -= at[1] * F[2] - at[2] * F[1]; qf[r.v + 4] -= at[2] * F[0] - at[0] * F[2]; qf[r.v + 5] -= at[0] * F[1] - at[1] * F[0]; r.sim.rouse(h.body);
  }
  protected drop(h: Held) { this.held.splice(this.held.indexOf(h), 1); }
  // ---------- orders ----------
  set(m: Mode, power = 1) { if (m !== this.mode) { this.quiet = 0; this.still = 0; this.back = 0; } this.mode = m; this.power = power; }
  act(a: MechAct, v: number) { if (a === 'run') this.set(v > 0 ? 'in' : v < 0 ? 'lower' : 'stop', Math.min(1, Math.abs(v) / 100 || 1)); else if (a === 'grip') this.set(v ? 'long' : 'stop'); else if (a === 'spread') this.set(v ? 'upper' : 'stop'); }
  drive(down: (k: never) => boolean, hit: (k: never) => boolean) { const k = this.s.m.keys; if (hit(k.a as never)) this.on = !this.on; const b = down(k.b as never), c = down(k.spread as never) && upperToo(this.d), f = down(k.turn as never); if (b || c || f) this.on = false; this.set(b ? 'long' : c ? 'upper' : f ? 'lower' : this.on ? 'in' : 'stop'); }
  stop() { this.on = false; this.set('stop'); }
  hold() { const r = this.s.r, o = r.pos, R = r.mat, p = this.d.line.point(0.26); return { p: [0, 1, 2].map(n => o[n] + R[n * 3] * p.x + R[n * 3 + 2] * p.z) as V3, axis: [R[2], R[5], R[8]] as V3 }; }
  took(body: number) { const o = this.s.r.sim.loose.find(f => f.body === body); if (o) this.held.push({ body, v: o.v, on: this.d.line, s: 0.26, mouth: false }); }
}
/** The lever bot: rollers only on the first part, then an arm that sweeps along the round part and pushes what lies there. */
class LeverLive extends ConveyorLive {
  /** angle of the arm over level, and which way it goes */ private at: number; private up = false; private wait = 0; private arm: { q: number; v: number }; private s0: number;
  constructor(s: MechSim, d: Design) { super(s, d); this.at = d.lever!.rest; this.arm = s.r.sim.joint(`r${s.r.index}_m${s.k}_lever`); this.s0 = d.split; }
  /** where along the line it pushes */ private get tip() { return this.s0 + this.at * this.d.gear[1]; }
  protected want(): [number, number] {
    const top = Math.PI / 2 + 0.06, back = this.at <= this.d.lever!.rest + 0.01; if (this.mode === 'long') { const l = this.row, low = l.length ? l[l.length - 1].s : 0, ready = l.length > 0 && (low > this.s0 - 0.06 || this.wait > 0.5); this.wait += 0.01; if (back && ready) this.up = true; if (this.up || !back) this.wait = 0; if (this.at >= top - 0.01) this.up = false; } else this.up = false;
    return [this.mode === 'in' ? (this.up || !back ? 0 : 1) : this.mode === 'lower' || this.mode === 'out' ? -1 : this.mode === 'long' && !this.up ? 1 : 0, this.up ? 1 : back ? 0 : -0.7];
  }
  protected before() {
    const d = this.s.r.sim.data, top = Math.PI / 2 + 0.06, low = this.d.lever!.rest; this.at += 0.001 * this.speed[1]; if (this.at > top) { this.at = top; this.speed[1] = Math.min(0, this.speed[1]); } if (this.at < low) { this.at = low; this.speed[1] = Math.max(0, this.speed[1]); }
    d.qpos[this.arm.q] = this.at - low; d.qvel[this.arm.v] = this.speed[1];
  }
  protected rubber(h: Held) { return h.s < this.s0 + 0.03 && !(this.up && h.s > this.tip - 0.02); }
  protected shove(h: Held, vt: number) { if (!this.up || h.s < this.tip - 0.02 || this.held.some(o => o !== h && !o.mouth && o.s < h.s && o.s >= this.tip - 0.02)) return 0; return Math.max(0, Math.min(16, 2500 * (this.tip + 0.041 - h.s) + 8 * (this.speed[1] * this.d.gear[1] - vt))); }
}
/** The snail: a basket of loose blocks, and a column that fills it over the top and empties it from below. */
class BasketLive extends ConveyorLive {
  private bin: number[] = []; /** the block it could not get out last */ private shun = -1; /** the tongue is still in the way */ private shut = false; get row() { return this.held.filter(h => !h.mouth); }
  loaded() { const x = (q: number) => { const l = this.local(q); return l[2] - l[0]; }; return [...this.held.filter(h => !h.mouth).map(h => h.body), ...this.bin.filter(q => !this.held.some(h => h.body === q)).sort((p, q) => x(p) - x(q))]; }
  get full() { return this.loaded().length >= this.d.cap; }
  get word() { const n = this.loaded().length; return this.shut ? 'the tongue is in the way, put it down' : { stop: 'stopped', in: 'taking in', long: 'out at the top', upper: 'out in the middle', lower: 'out at the bottom', out: 'out in front' }[this.mode] + (n ? `, ${n} block${n > 1 ? 's' : ''}` : ''); }
  private get exit() { const b = this.d.bin!; return this.mode === 'long' ? b.long : this.mode === 'upper' ? b.upper : this.mode === 'lower' || this.mode === 'out' ? b.lower : null; }
  protected want(): [number, number] { return this.mode === 'stop' ? [0, 0] : [1, 1]; }
  protected think() {
    super.think(); const b = this.d.bin!; this.bin = this.close.filter(o => { const [x, y, z] = this.local(o.body); return x > b.x0 - 0.01 && x < b.x1 + 0.005 && Math.abs(y) < b.y && z > 0 && z < b.z1 + 0.06; }).map(o => o.body);
    const r = this.s.r, tongue = r.mechs.find(k => k.m.type === TONGUE); this.shut = false; if (tongue && this.mode === 'upper') this.shut = (tongue.live as PistonLive).part < 0.6; // folded up it stands in front of the way out
  }
  protected before(qf: Float64Array) {
    const D = this.d.bin!, way = this.exit, to = way ?? (this.mode === 'in' ? this.d.line : null);
    // A flap at the bottom of the basket keeps the blocks in while it is being filled.
    if (!way) for (const q of this.bin) { const o = this.close.find(k => k.body === q), l = this.local(q), over = l[0] - (D.x1 - 0.043); if (!o || over < 0 || l[2] > 0.18 || this.held.some(h => h.body === q)) continue; const h: Held = { ...o, on: this.d.line, s: 0.2, mouth: false }, vx = this.speedOf(h)[0][0]; this.push(h, l, [-Math.min(8, 500 * over + 4 * Math.max(0, vx)), 0, 0], qf); }
    // What is in the column when it changes its mind goes on along the new way.
    if (to) for (const h of this.held) if (!h.mouth && h.on !== to) { const [x, , z] = this.local(h.body), f = to.find(x, z); if (f.off < 0.045) { h.on = to; h.s = f.s; } }
    if (to && (way || !this.full)) for (const o of this.close) { const [x, y, z] = this.local(o.body); if (x > D.x1 + 0.01 && x < this.front + 0.02 && Math.abs(y) < (way ? 0.07 : 0.04) && z < 0.42 && !this.held.some(h => h.body === o.body)) { const f = to.find(x, z); if (f.off < 0.03) this.held.push({ ...o, on: to, s: f.s, mouth: false }); } } // a loose one that lies in the column
    if (!way || this.shut || this.held.some(h => h.on === way && h.s < 0.09)) return;
    // The rollers at the bottom of the basket catch the next one.
    let best = -1, near = 0.14; for (const q of this.bin) { if (this.held.some(h => h.body === q)) continue; const [x, y, z] = this.local(q), e = Math.hypot(x + 0.01, y * 0.7, z - 0.08); if (this.back <= 0 && e + (q === this.shun ? 0.06 : 0) < near) { near = e; best = q; } }
    if (best >= 0) { const o = this.close.find(k => k.body === best); if (o) this.held.push({ ...o, on: way, s: 0, mouth: false }); }
  }
  /** lets go of the one at the bottom of the basket, so that another can be caught */ protected jammed() { this.shun = -1; const h = this.held.find(q => q.on !== this.d.line && !q.mouth && q.s < 0.09); if (h) { this.shun = h.body; this.drop(h); } }
  protected carry(h: Held, qf: Float64Array) {
    const D = this.d, l = this.local(h.body), [x, y, z] = l, b = D.bin!; if (h.mouth) { super.carry(h, qf); return; }
    const f0 = h.on.find(x, z, h.s < 0.06 ? undefined : h.s), out = h.on !== D.line; h.s = f0.s; if (f0.off > 0.07 || Math.abs(y) > b.y) { this.drop(h); return; }
    if (!out && x < b.x1 - 0.035 && h.s > D.split) { this.drop(h); return; } // over the top and into the basket
    const end = out ? x - this.front - (this.mode === 'lower' || this.mode === 'out' ? 0 : AHEAD) : -1; if (end > 0.036) { this.drop(h); return; }
    const [v, p] = this.speedOf(h), F: V3 = [0, 0, 0], i = z > 0.33 ? 1 : 0, vt = v[0] * p.tx + v[2] * p.tz, f = clamp(PULL * (this.speed[i] * (this.mode === 'lower' ? 0.5 : 0.8) - vt), D.grip[0] * 0.6); this.load[i] += f; F[0] = f * p.tx; F[2] = f * p.tz;
    if (end < (this.mode === 'lower' ? 0.004 : 0.02)) { const off = -(p.x - x) * p.tz + (p.z - z) * p.tx, vn = -v[0] * p.tz + v[2] * p.tx, k = out && h.s < 0.07 ? 3 : 14, n = clamp(KEEP * off, k) - CALM * vn; F[0] -= n * p.tz; F[2] += n * p.tx; F[1] = (clamp(-KEEP * y, Math.max(8, k)) - CALM * v[1]) * (out && this.mode !== 'lower' && end > -0.035 ? 0.2 : 1); }
    this.steady(h, qf, p.tx, p.tz, 1); this.push(h, l, F, qf);
  }
}
const live = (s: MechSim, d: Design) => (d.bin ? new BasketLive(s, d) : d.lever ? new LeverLive(s, d) : new ConveyorLive(s, d));
const plugin = (d: Design): MechPlugin => ({
  name: `${d.name} conveyor`, about: d.about, games: ['pushback'], fields: [], power: ['motor'], turns: ['none'], rubber: false, spreads: upperToo(d), holds: true, does: ['Take in', 'Long goal'], out: 0, up: 1.6, ratio: 1, through: d.bin ? 0.098 : 0.057,
  buttons: [['a', 'Take in, on or off'], ['b', 'Push out into a long goal'], ...(upperToo(d) ? [['spread', 'Push out into the upper center goal'] as ['spread', string]] : []), ['turn', 'Push out in front, lower center goal']],
  acts: ['run', 'grip', ...(upperToo(d) ? ['spread' as const] : [])], names: { grip: ['Score in a long goal', 'Stop', 'Push out'], spread: ['Score in the upper center goal', 'Stop', 'Push out'] },
  say: (m, a, v) => (!v ? `Stop ${m.name}` : a === 'grip' ? `Push blocks into a long goal with ${m.name}` : a === 'spread' ? `Push blocks into the upper center goal with ${m.name}` : v > 0 ? `Take blocks in with ${m.name}` : `Push blocks out in front with ${m.name}`),
  kg: m => 1.15 + m.motors.reduce((a, q) => a + (q.half ? 0.1 : 0.16), 0), com: () => [-FRONT, 0, 0.17], build: (k: BuildKit) => buildLook(k, d), live: s => live(s, d),
});
for (const d of DESIGNS) addMechType(`pushback:${d.id}`, plugin(d));
