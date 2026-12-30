import type { MainModule, MjData, MjModel } from '@mujoco/mujoco';
import { buildModel, DEFAULT_OBJECTS, quatFromZ, type ObjectProps } from './model.ts';
import { quadAlliance, startLayout, HALF, IN, QUADS, LOADERS, LOADER_BORE, CUP_H, NEST, type Color, type MatchKind, type Quadrant } from './field.ts';
import { V5Motor, Battery, type MotorMode } from './motor.ts';
import { MechSim } from './mechsim.ts';
import { MECHS, mechKg, mechsOf, riding } from './mechs.ts';
import { liftedKg } from './parts.ts';
import { HARD, Ratchet } from './ratchet.ts';
import { CLAW_RACK, CLAW_WIDE, RATCHET_RACK, RATCHET_TURN, bandForce, clawAir, clawPart, clawTurn, hasClaw, holonomic, liftKin, motorsOf, ratioOf, wheels, type LiftKin, type MotorDef, type RobotPlacement, type Wheel } from './robot.ts';
import { SensorRig } from './sensors.ts';
import type { Game, World } from '../games/game.ts';

export const DT = 0.001, TICK = 10; // physics steps per 10 ms device tick
/** MuJoCo gives a fresh typed-array view on every read of these fields. Cache the view, and fetch it again only if WebAssembly memory has grown. */
const VIEW_FIELDS = ['qpos', 'qvel', 'xpos', 'xquat', 'xmat', 'qfrc_applied', 'xfrc_applied', 'geom_xpos', 'geom_xmat', 'sensordata', 'cvel', 'qacc'] as const;
function cacheViews(d: MjData) {
  const proto = Object.getPrototypeOf(d) as object;
  for (const name of VIEW_FIELDS) {
    const desc = Object.getOwnPropertyDescriptor(proto, name); if (!desc?.get) continue;
    const get = desc.get, set = desc.set; let view: Float64Array | undefined;
    Object.defineProperty(d, name, { configurable: true, enumerable: true,
      get() { if (!view || view.buffer.byteLength === 0) view = get.call(d) as Float64Array; return view; },
      set(v) { get.call(d); set?.call(d, v); } });
  }
}
export type Rng = () => number;
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const gauss = (r: Rng) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export type V3 = [number, number, number];
export interface ObjState { p: V3; axis: V3 }
export interface Free { body: number; q: number; v: number }

/** One inertial sensor. Each has its own drift. */
export interface ImuState { rotation: number; pitch: number; roll: number; rate: V3; bias: number; acc: V3 }
export class RobotSim {
  motors = new Map<number, V5Motor>();
  adi: Record<string, boolean> = {};
  battery = new Battery();
  wheelDefs: Wheel[]; kin: LiftKin; holonomic: boolean; slip: number[]; normal: number[];
  /** Speed and angle of each drive group's shaft. */
  shaft: { w: number; a: number }[]; imus: ImuState[]; rig: SensorRig;
  private lastYaw = 0; private lastVel: V3 = [0, 0, 0]; private spread: number[]; private lifting: number;
  /** Live contact record of each wheel, reused every physics step so the step makes no allocations. */
  private at: { rx: number; ry: number; rz: number; ux: number; uy: number; vu: number; vl: number; fl: number; N: number; k: number; max: number; traction: boolean; f: number; slip: number; c: number }[];
  private groupWheels: number[][]; private groupStuck: number[][]; private groupRubber: boolean[];
  body: number; q: number; v: number;
  private j: { lift: QV | null; wrist: QV | null; roll: QV | null; fL: QV | null; fR: QV | null }; /** Everything added to the robot besides the built-in claw and roller. */ readonly mechs: MechSim[]; private sens: number;
  constructor(readonly sim: Sim, readonly index: number, readonly place: RobotPlacement) {
    const c = place.config, p = `r${index}_`, s = sim;
    this.wheelDefs = wheels(c); this.kin = liftKin(c); this.holonomic = holonomic(c); this.slip = this.wheelDefs.map(() => 0); this.normal = this.wheelDefs.map(() => 0);
    this.at = this.wheelDefs.map(() => ({ rx: 0, ry: 0, rz: 0, ux: 0, uy: 0, vu: 0, vl: 0, fl: 0, N: 0, k: 0, max: 0, traction: false, f: 0, slip: 0, c: 0 }));
    this.groupWheels = c.drive.groups.map((_, gi) => this.wheelDefs.flatMap((wh, i) => (wh.group === gi ? [i] : [])));
    this.groupStuck = this.groupWheels.map(m => new Array(m.length).fill(0));
    this.groupRubber = this.groupWheels.map(m => m.some(i => this.wheelDefs[i].type === 'traction'));
    this.body = s.id('body', p + 'base');
    const f = s.joint(p + 'free'); this.q = f.q; this.v = f.v;
    this.j = { lift: this.kin.stages ? s.joint(p + 'lift1') : null, wrist: c.wrist.on && hasClaw(c) ? s.joint(p + 'wrist') : null, roll: c.roller.on ? s.joint(p + 'roll') : null, fL: hasClaw(c) ? s.joint(p + 'fL') : null, fR: hasClaw(c) ? s.joint(p + 'fR') : null };
    this.mechs = mechsOf(c).map((_, k) => new MechSim(this, k));
    this.sens = this.wheelDefs.length ? s.model.sensor_adr[s.id('sensor', p + 'n0')] : 0;
    for (const { def } of motorsOf(c)) this.motors.set(Math.abs(def.port), new V5Motor({ cartridge: def.cartridge, half: def.half }));
    this.shaft = c.drive.groups.map(() => ({ w: 0, a: 0 }));
    this.spread = c.drive.groups.map(() => 1 + c.noise.motorSpread * gauss(s.rand));
    const n = Math.max(1, c.sensors.filter(x => x.kind === 'imu').length);
    this.imus = Array.from({ length: n }, () => ({ rotation: 0, pitch: 0, roll: 0, rate: [0, 0, 0] as V3, bias: (c.noise.imuDegPerMin / 60) * gauss(s.rand), acc: [0, 0, 1] as V3 }));
    this.lastYaw = this.yaw; this.lifting = c.lift.assist * 9.81 * (liftedKg(c) + (hasClaw(c) ? 0.35 : 0) + mechsOf(c).reduce((a, m) => a + (riding(c, m) ? mechKg(m) : 0), 0)); this.rig = new SensorRig(this);
  }
  get cfg() { return this.place.config; }
  get imu() { return this.imus[0]; }
  get wheelAng() { return this.wheelDefs.map(w => this.shaft[w.group].a); }
  get pos(): V3 { const d = this.sim.data.qpos, q = this.q; return [d[q], d[q + 1], d[q + 2]]; }
  get mat(): Float64Array { const x = this.sim.data.xmat, b = this.body * 9; return x.subarray(b, b + 9); }
  get yaw() { const m = this.mat; return Math.atan2(m[3], m[0]); }
  /** Compass heading in degrees, 0 = +y, clockwise positive. */
  get heading() { return ((90 - (this.yaw * 180) / Math.PI) % 360 + 360) % 360; }
  get velocity(): V3 { const d = this.sim.data.qvel, v = this.v; return [d[v], d[v + 1], d[v + 5]]; }
  /** The lift's own coordinate: metres of one stage, or radians of the arm above its rest angle. */
  get liftQ() { return this.j.lift ? this.sim.data.qpos[this.j.lift.q] : 0; }
  get liftV() { return this.j.lift ? this.sim.data.qvel[this.j.lift.v] : 0; }
  get liftIn() { return this.kin.height(this.liftQ); }
  get wristDeg() { return this.j.wrist ? (this.sim.data.qpos[this.j.wrist.q] * 180) / Math.PI : 0; }
  get wristVel() { return this.j.wrist ? (this.sim.data.qvel[this.j.wrist.v] * 180) / Math.PI : 0; }
  get clawGap() { return this.j.fL ? this.sim.data.qpos[this.j.fL.q] : 0; }
  /** False on a robot without the built-in claw. */
  get clawClosed() { return !!this.j.fL && (clawAir(this.cfg) ? !!this.adi[this.cfg.claw.adi] : this.clawGap > this.part + 0.006); }
  /** How far in from the widest each finger was told to stay when it opened, metres. */ private part = 0;
  /** Opens or closes the claw the way the robot's own code would. `open`: inches between the pads, for a motor; a piston only opens all the way. */
  setClaw(closed: boolean, open = CLAW_WIDE) {
    const c = this.cfg.claw; if (!this.j.fL) return; this.part = closed || c.drive !== 'motor' ? 0 : clawPart(open);
    if (clawAir(this.cfg)) this.adi[c.adi] = closed; else if (c.drive === 'ratchet') this.turnRatchet(closed); else if (this.part) this.command(c.motor.port, 'position', clawTurn(open)); else this.command(c.motor.port, 'voltage', closed ? 8000 : -6000);
  }
  private pawl = new Ratchet(RATCHET_RACK); /** motor degrees at which the bands have closed the claw, once told to */ private released: number | null = null;
  /** One turn lets the bands close the claw, then the motor rolls free: standing still, its teeth would carry some of the grip. The other way it stops wide open and holds. */
  private turnRatchet(closed: boolean) {
    const { motor, forceN } = this.cfg.claw, m = this.motors.get(Math.abs(motor.port))!, sg = Math.sign(motor.port), deg = 180 / Math.PI; if (closed && this.released !== null && m.target === this.released && (m.mode === 'position' || m.mode === 'coast')) return; // told again and again while it holds
    this.command(motor.port, 'position', closed ? sg * m.pos * deg + RATCHET_TURN : -this.pawl.angle(bandForce(forceN, 0) / 0.4 / HARD) * deg); this.released = closed ? m.target : null;
  }
  /** Force on each finger of a ratchet claw. The motor turns on its own here, because it slips. */
  private ratchet(q: number, v: number, volts: number, dt: number) {
    const { motor, forceN } = this.cfg.claw, m = this.motors.get(Math.abs(motor.port))!, sg = Math.sign(motor.port), f = this.pawl.push(-sg * m.pos, -sg * m.vel, -q, -v);
    m.vel += (dt * (m.drive(volts, dt) + sg * f * RATCHET_RACK)) / m.inertia; m.pos += m.vel * dt; if (m.mode === 'position' && m.target === this.released && Math.abs((m.pos * 180) / Math.PI - m.target) < 8) m.command('coast', m.target); return bandForce(forceN, q) - 0.4 * f;
  }
  /** What holds the preload on a robot without the built-in claw, or null. */
  get holder() { return this.j.fL ? null : this.mechs.find(k => MECHS[k.m.type].holds) ?? null; }
  get tipped() { return this.mat[8] < 0.5; }
  get speed() { const [x, y] = this.velocity; return Math.hypot(x, y); }
  command(port: number, mode: MotorMode, target = 0, vel?: number) { // sign of port is the code-side direction
    const m = this.motors.get(Math.abs(port)); if (m) m.command(mode, port < 0 ? -target : target, vel);
  }
  stopAll() { for (const m of this.motors.values()) m.command('coast'); }
  tick() { for (const m of this.motors.values()) m.control(); this.updateImu(); this.rig.tick(); }

  private updateImu() {
    const yaw = this.yaw, m = this.mat, n = this.cfg.noise; let d = this.lastYaw - yaw;
    d = Math.atan2(Math.sin(d), Math.cos(d)); this.lastYaw = yaw;
    const v = this.sim.data.qvel, now: V3 = [v[this.v], v[this.v + 1], v[this.v + 2]], a = now.map((x, i) => (x - this.lastVel[i]) / 0.01 / 9.81) as V3; a[2] += 1; this.lastVel = now;
    const acc = [0, 1, 2].map(k => a[0] * m[k] + a[1] * m[3 + k] + a[2] * m[6 + k]) as V3, rate: V3 = [(v[this.v + 3] * 180) / Math.PI, (v[this.v + 4] * 180) / Math.PI, (v[this.v + 5] * 180) / Math.PI];
    for (const u of this.imus) {
      u.rotation += ((d * 180) / Math.PI) * (1 + n.imuScale) + u.bias * 0.01; u.rate = rate; u.acc = acc;
      u.pitch = (Math.asin(Math.max(-1, Math.min(1, m[6]))) * 180) / Math.PI; u.roll = (Math.atan2(m[7], m[8]) * 180) / Math.PI;
    }
  }
  step(dt: number) {
    this.rig.roll(dt);
    const s = this.sim, d = s.data, c = this.cfg, D = c.drive, qf = d.qfrc_applied, qv = d.qvel, qp = d.qpos, m = this.mat;
    const volts = this.battery.update(this.motors.values(), dt);
    // --- drivetrain ---
    const v = this.v, wx = qv[v + 3], wy = qv[v + 4], wz0 = qv[v + 5];
    const w0 = m[0] * wx + m[1] * wy + m[2] * wz0, w1 = m[3] * wx + m[4] * wy + m[5] * wz0, w2 = m[6] * wx + m[7] * wy + m[8] * wz0;
    let F0 = 0, F1 = 0, T0 = 0, T1 = 0, T2 = 0; const stiff = (0.35 * c.massKg) / Math.max(1, this.wheelDefs.length) / dt, up = m[8] > 0.3;
    const at = this.at, senses = d.sensordata;
    for (let i = 0; i < this.wheelDefs.length; i++) {
      const wh = this.wheelDefs[i], q = at[i], N = up ? Math.min(senses[this.sens + i], 200) : 0; this.normal[i] = N;
      const rx = m[0] * wh.x + m[1] * wh.y, ry = m[3] * wh.x + m[4] * wh.y, rz = m[6] * wh.x + m[7] * wh.y;
      const vx = qv[v] + w1 * rz - w2 * ry, vy = qv[v + 1] + w2 * rx - w0 * rz;
      const ux = m[0] * wh.ux + m[1] * wh.uy, uy = m[3] * wh.ux + m[4] * wh.uy, vu = vx * ux + vy * uy, vl = -vx * uy + vy * ux, traction = wh.type === 'traction';
      // Free rollers only drag sideways and keep their push. A traction wheel has one patch of rubber for both, solved with the shaft below.
      const max = (traction ? D.tractionMu : D.mu) * N, drag = D.rollingResistance * 2 * N;
      q.rx = rx; q.ry = ry; q.rz = rz; q.ux = ux; q.uy = uy; q.vu = vu; q.vl = vl; q.fl = traction ? 0 : -Math.max(-drag, Math.min(drag, stiff * vl)); q.N = N; q.k = wh.r * wh.gain; q.max = max; q.traction = traction; q.f = 0; q.slip = 0; q.c = stiff;
    }
    D.groups.forEach((g, gi) => {
      const sh = this.shaft[gi], mine = this.groupWheels[gi]; let tau = 0, J = 1.4e-4 * Math.max(1, g.wheels.length);
      for (const def of g.motors) {
        const mo = this.motors.get(Math.abs(def.port))!, sg = Math.sign(def.port), ratio = ratioOf(g, def); mo.vel = (sg * sh.w) / ratio; mo.pos = (sg * sh.a) / ratio;
        const t = (sg * mo.drive(volts, dt)) / ratio; tau += t * (t * sh.w > 0 ? D.efficiency : 1) * this.spread[gi]; J += mo.inertia / (ratio * ratio);
      }
      // Implicit in shaft speed so the stiff tyre contact stays stable. Wheels that need more than their grip slide instead.
      // Sliding rubber pushes straight against its slip, so a scrubbing traction wheel still drives. `c` is the force per slip speed that gives.
      let om = sh.w; const stuck = this.groupStuck[gi], rubber = this.groupRubber[gi];
      for (let round = 0; round < (rubber ? 12 : 1); round++) {
        const was = om; stuck.fill(0); for (let j = 0; j < mine.length; j++) { const q = at[mine[j]]; if (q.traction) q.c = Math.min(stiff, q.max / Math.max(1e-9, Math.hypot(om * q.k - q.vu, q.vl))); }
        for (let pass = 0; pass <= mine.length; pass++) {
          let a = J * sh.w + dt * tau, b = J; for (let j = 0; j < mine.length; j++) { const q = at[mine[j]]; if (stuck[j]) a -= dt * q.f * q.k; else { a += dt * q.c * q.k * q.vu; b += dt * q.c * q.k * q.k; } } om = a / b;
          let again = false; for (let j = 0; j < mine.length; j++) { if (stuck[j]) continue; const q = at[mine[j]]; q.f = q.c * (om * q.k - q.vu); if (!q.traction && Math.abs(q.f) > q.max) { q.f = Math.sign(q.f) * q.max; stuck[j] = 1; again = true; } } if (!again) break;
        }
        if (Math.abs(om - was) < 1e-4) break;
      }
      for (let j = 0; j < mine.length; j++) { const q = at[mine[j]]; if (!q.traction) continue; q.fl = -q.c * q.vl; const n = Math.hypot(q.f, q.fl); if (n > q.max) { q.f *= q.max / n; q.fl *= q.max / n; } }
      for (let j = 0; j < mine.length; j++) at[mine[j]].slip = om * at[mine[j]].k - at[mine[j]].vu; sh.w = om; sh.a += om * dt;
    });
    for (let i = 0; i < at.length; i++) {
      const q = at[i]; this.slip[i] = q.slip; const f = q.f - D.rollingResistance * q.N * Math.tanh(q.vu / 0.03), fx = f * q.ux - q.fl * q.uy, fy = f * q.uy + q.fl * q.ux;
      F0 += fx; F1 += fy; T0 -= q.rz * fy; T1 += q.rz * fx; T2 += q.rx * fy - q.ry * fx; // acts at the floor contact
    }
    qf[v] = F0; qf[v + 1] = F1; qf[v + 2] = 0;
    qf[v + 3] = m[0] * T0 + m[3] * T1 + m[6] * T2; qf[v + 4] = m[1] * T0 + m[4] * T1 + m[7] * T2; qf[v + 5] = m[2] * T0 + m[5] * T1 + m[8] * T2;
    // --- mechanisms: k is joint travel per radian of motor ---
    const mech = (defs: MotorDef[], ratio: number, k: number, qq: number, vv: number) => {
      let tau = 0; for (const def of defs) { const mo = this.motors.get(Math.abs(def.port))!, sg = Math.sign(def.port), kk = k * ((def.ratio ?? ratio) / ratio); mo.pos = (sg * qq) / kk; mo.vel = (sg * vv) / kk; tau += (sg * mo.drive(volts, dt)) / kk; } return tau;
    };
    const { lift: l, wrist: wr, roll: ro, fL, fR } = this.j;
    if (l) { const q = qp[l.q], e = this.kin.lo ? 0.01 : 0.001; let hold = 0; if (this.lifting) hold = this.lifting * ((this.kin.height(q + e) - this.kin.height(q - e)) / (2 * e)) * IN; qf[l.v] = mech(c.lift.motors, c.lift.ratio, this.kin.perRad, q, qv[l.v]) * 0.9 + hold; }
    if (wr) qf[wr.v] = mech([c.wrist.motor], c.wrist.ratio, c.wrist.ratio, qp[wr.q], qv[wr.v]);
    if (ro) qf[ro.v] = mech([c.roller.motor], 1, 1, qp[ro.q], qv[ro.v]);
    for (const k of this.mechs) k.step(mech, qf); if (!fL || !fR) return;
    const g = c.claw.drive === 'motor' ? mech([c.claw.motor], 1, CLAW_RACK, qp[fL.q], qv[fL.v]) * 0.4 : c.claw.drive === 'ratchet' ? this.ratchet(qp[fL.q], qv[fL.v], volts, dt)
      : c.claw.drive === 'spring' ? bandForce(c.claw.forceN, qp[fL.q]) - (this.clawClosed ? 0 : 2 * c.claw.forceN) : this.clawClosed ? c.claw.forceN : -c.claw.forceN * 0.6;
    const even = this.part ? 1500 * (qp[fL.q] - qp[fR.q]) + 15 * (qv[fL.v] - qv[fR.v]) : 0; // held part way, the gears between the fingers keep them level
    qf[fL.v] = g - even; qf[fR.v] = g + even;
  }
}
type QV = { q: number; v: number };

export interface SimOptions { kind: MatchKind; robots: RobotPlacement[]; objects?: ObjectProps; seed?: number; jitter?: number; bare?: boolean; /** another game than Override */ game?: Game }
/** Compiled models are read-only and costly to build, so sessions with the same XML share one. Kept in this order; the oldest one no session uses is dropped when full.
 *  Each load of the MuJoCo module has its own pointer types, so a model is only shared between sessions on the same load. */
const MODELS = new WeakMap<MainModule, Map<string, { model: MjModel; refs: number }>>(), KEEP_MODELS = 6;
function heldModel(mj: MainModule, xml: string) {
  let map = MODELS.get(mj); if (!map) MODELS.set(mj, (map = new Map()));
  let e = map.get(xml); if (e) { map.delete(xml); map.set(xml, e); e.refs++; return e; }
  const model = mj.MjModel.from_xml_string(xml)!; e = { model, refs: 1 }; map.set(xml, e);
  if (map.size > KEEP_MODELS) for (const [k, v] of map) if (map.size > KEEP_MODELS && v.refs === 0) { v.model.delete(); map.delete(k); }
  return e;
}
export class Sim {
  time = 0; steps = 0; robots: RobotSim[] = [];
  pins: (Free & { top: Color; bottom: Color })[] = []; cups: Free[] = [];
  toggles = {} as Record<Quadrant, { q: number; v: number; body: number }>;
  sleeves: { q: number; v: number }[] = []; sleeveUp = [false, false, false, false];
  model: MjModel; data: MjData; rand: Rng; props: ObjectProps; kind: MatchKind;
  /** Nothing on the floor. */ readonly bare: boolean; /** Set when this is not Override. Then pins, cups, toggles and sleeves are empty and `world` has the things of that game. */ readonly game: Game | null; world!: World; readonly robotCount: number;
  /** Pieces on their way through a robot, and which one: nothing can touch or pick them up there. */ readonly carried = new Map<number, number>();
  private wake = new Set<number>();
  bodyKind: string[] = []; private geomBody: number[] = []; private held: { model: MjModel; refs: number };
  /** Contact pairs of the last physics state, shared by every reader at that step. Treat as read-only. */
  private pairAt = -1; private pairs: [number, number][] = [];
  private pressAt = -1; private pressed: [number, number, number[]][] = [];
  constructor(readonly mj: MainModule, o: SimOptions) {
    this.game = o.game ?? null; this.bare = !!o.bare; this.kind = o.kind; this.props = o.objects ?? DEFAULT_OBJECTS; this.rand = rng(o.seed ?? 1);
    this.held = heldModel(mj, o.game ? o.game.xml(o.kind, o.robots, this.props, this.bare) : buildModel(o.kind, o.robots, this.props, o.bare)); this.model = this.held.model;
    this.data = new mj.MjData(this.model); cacheViews(this.data);
    const lay = startLayout(o.kind), fr = (n: string): Free => { const body = this.id('body', n), ja = this.model.body_jntadr[body]; return { body, q: this.model.jnt_qposadr[ja], v: this.model.jnt_dofadr[ja] }; };
    if (!o.game) { this.pins = lay.pins.map((p, i) => ({ ...fr('pin' + i), top: p.top, bottom: p.bottom }));
    this.cups = lay.cups.map((_, i) => fr('cup' + i));
    for (const q of QUADS) this.toggles[q] = { ...this.joint('toggle' + q), body: this.id('body', 'toggle' + q) };
    this.sleeves = LOADERS.map((_, i) => this.joint('sleeve' + i)); }
    this.geomBody = Array.from(this.model.geom_bodyid); // a plain copy: views break when WebAssembly memory grows
    for (let b = 0; b < this.model.nbody; b++) this.bodyKind.push(mj.mj_id2name(this.model, 1, b) ?? '');
    this.robotCount = o.robots.length; if (o.game) this.world = o.game.world(this, o.kind);
    if (o.jitter) this.scatter(o.jitter);
    mj.mj_forward(this.model, this.data);
    this.robots = o.robots.map((r, i) => new RobotSim(this, i, r));
  }
  /** Small placement errors, `k` metres (1 sigma). A pin in a cup moves with it, and pieces that stand close or touch the wall never end up closer: pushed into each other they would spring apart and topple the rest. */
  private scatter(k: number) {
    if (this.game) return this.world.scatter?.(k);
    const q = this.data.qpos, on = [...this.pins, ...this.cups].filter(f => Math.abs(q[f.q]) < 1.8 && q[f.q + 2] < 0.09).map(f => ({ f, x: q[f.q], y: q[f.q + 1], X: q[f.q] + k * gauss(this.rand), Y: q[f.q + 1] + k * gauss(this.rand) })), edge = HALF - 0.05;
    const near = on.flatMap((a, i) => on.slice(i + 1).map(b => ({ a, b, d: Math.hypot(a.x - b.x, a.y - b.y) })).filter(p => p.d < 0.14)), wall = (v: number, was: number) => (Math.abs(was) > edge ? Math.sign(was) * Math.min(Math.abs(was), Math.abs(v)) : v);
    for (let i = 0; i < 40; i++) { for (const { a, b, d } of near) { const dx = b.X - a.X, dy = b.Y - a.Y, n = Math.hypot(dx, dy) || 1e-6, e = (d - n) / 2 / n; if (e > 0) { a.X -= dx * e; a.Y -= dy * e; b.X += dx * e; b.Y += dy * e; } } for (const a of on) { a.X = wall(a.X, a.x); a.Y = wall(a.Y, a.y); } }
    for (const p of this.pins) if (q[p.q + 2] >= 0.09 && q[p.q + 2] < 0.2) { const c = on.find(a => Math.hypot(a.x - q[p.q], a.y - q[p.q + 1]) < 0.02); if (c) { q[p.q] += c.X - c.x; q[p.q + 1] += c.Y - c.y; } }
    for (const a of on) { q[a.f.q] = a.X; q[a.f.q + 1] = a.Y; }
  }
  id(type: 'body' | 'joint' | 'sensor', name: string) {
    const t = { body: 1, joint: 3, sensor: 20 }[type], id = this.mj.mj_name2id(this.model, t, name);
    if (id < 0) throw new Error(`model has no ${type} "${name}"`); return id;
  }
  joint(name: string) { const j = this.id('joint', name); return { q: this.model.jnt_qposadr[j] as number, v: this.model.jnt_dofadr[j] as number }; }
  step() {
    const d = this.data, qf = d.qfrc_applied;
    if (this.steps % TICK === 0) for (const r of this.robots) r.tick();
    for (const r of this.robots) r.step(DT);
    if (this.game) this.world.step?.(DT); else for (const q of QUADS) { // detent: rests on one of three flats
      const t = this.toggles[q], a = d.qpos[t.q], s = Math.sin(3 * a);
      qf[t.v] = Math.abs(s) < 0.005 && Math.abs(d.qvel[t.v]) < 0.02 ? 0 : -this.props.toggleDetent * s;
    }
    this.sleeves.forEach((s, i) => { qf[s.v] = this.sleeveUp[i] ? 25 : 0; });
    for (const b of this.wake) d.xfrc_applied[b * 6 + 2] = -1e-4;
    this.mj.mj_step(this.model, d);
    for (const b of this.wake) d.xfrc_applied[b * 6 + 2] = 0; this.wake.clear();
    this.steps++; this.time = this.steps * DT;
  }
  /** For the parts of other games: wakes bodies up, brings all positions up to date after something was put somewhere, and random placement errors (1 sigma = 1). */
  rouse(...bodies: number[]) { for (const b of bodies) if (b) this.wake.add(b); }
  refresh() { this.mj.mj_forward(this.model, this.data); this.pairAt = -1; this.pressAt = -1; }
  noise() { return gauss(this.rand); }
  tick() { for (let i = 0; i < TICK; i++) this.step(); }
  /** Every piece that can be moved, in any game. */ get loose(): Free[] { return this.game ? this.world.pieces : [...this.pins, ...this.cups]; }
  state(o: Free): ObjState { const p = this.data.xpos, m = this.data.xmat, b = o.body; return { p: [p[b * 3], p[b * 3 + 1], p[b * 3 + 2]], axis: [m[b * 9 + 2], m[b * 9 + 5], m[b * 9 + 8]] }; }
  place(o: Free, p: V3, axis: V3 = [0, 0, 1]) {
    const q = this.data.qpos, v = this.data.qvel; q.set(p, o.q); q.set(quatFromZ(axis), o.q + 3); for (let k = 0; k < 6; k++) v[o.v + k] = 0;
    this.wake.add(o.body);
  }
  toggleColor(q: Quadrant): Color {
    const t = this.toggles[q], a = this.data.qpos[t.q], k = Math.round(a / ((2 * Math.PI) / 3));
    if (Math.abs(a - (k * 2 * Math.PI) / 3) > 0.09) return 'Y';
    // Manual p. 142: yellow starts up and into the field, the near alliance's colour faces out. +120 deg brings the outer face up.
    const own = quadAlliance(q) === 'red' ? 'R' : 'B';
    return ([ 'Y', own, own === 'R' ? 'B' : 'R'] as Color[])[((k % 3) + 3) % 3];
  }
  /** Drops a pin, a cup, or a cup with a pin nested in its top into a loader. */
  load(loader: number, pin: number | null, cup: number | null, pinTop: 1 | -1, grayUp: boolean) {
    const l = LOADERS[loader], x = l.x + (l.alliance === 'red' ? 1 : -1) * LOADER_BORE, z = 0.2;
    if (cup !== null) this.place(this.cups[cup], [x, l.y, z], [0, 0, grayUp ? 1 : -1]);
    if (pin !== null) this.place(this.pins[pin], [x, l.y, cup !== null ? z + CUP_H / 2 + NEST + 0.001 : z], [0, 0, pinTop]);
  }
  /** Bodies touching each other, as pairs of body ids. The same array for every reader at one physics step: treat it as read-only. */
  contacts(): [number, number][] {
    if (this.pairAt === this.steps) return this.pairs; // every read of data.contact is a copy that must be freed
    const c = this.data.contact, g = this.geomBody, out: [number, number][] = [], n = c.size();
    for (let i = 0; i < n; i++) { const k = c.get(i)!; if (k.dist < 0.001) out.push([g[k.geom1], g[k.geom2]]); k.delete(); }
    c.delete(); this.pairs = out; this.pairAt = this.steps; return out;
  }
  /** Which way bodies press on each other: for each touch, both bodies and the direction from the first to the second. Shared like `contacts`: treat it as read-only. */
  presses(): [number, number, number[]][] {
    if (this.pressAt === this.steps) return this.pressed;
    const c = this.data.contact, g = this.geomBody, out: [number, number, number[]][] = [], n = c.size();
    for (let i = 0; i < n; i++) { const k = c.get(i)!; if (k.dist < 0.001) out.push([g[k.geom1], g[k.geom2], Array.from(k.frame as ArrayLike<number>).slice(0, 3)]); k.delete(); }
    c.delete(); this.pressed = out; this.pressAt = this.steps; return out;
  }
  private hitGeom: { GetView(): Int32Array } | null = null;
  /** First surface along a direction, ignoring one body. Returns null when nothing is there. */
  ray(from: number[], dir: number[], skip: number): { d: number; body: number } | null {
    this.hitGeom ??= new (this.mj as unknown as { IntBuffer: new (n: number) => { GetView(): Int32Array } }).IntBuffer(1);
    const d = this.mj.mj_ray(this.model, this.data, from, dir, null as never, true, skip, this.hitGeom, null as never); return d < 0 ? null : { d, body: this.geomBody[this.hitGeom.GetView()[0]] };
  }
  outOfField(o: Free) { const p = this.data.xpos, b = o.body * 3; return Math.abs(p[b]) > HALF + 0.03 || Math.abs(p[b + 1]) > HALF + 0.03; }
  dispose() { (this.hitGeom as unknown as { delete(): void } | null)?.delete(); this.data.delete(); this.held.refs--; }
}
