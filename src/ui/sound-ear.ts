// Works out what there is to hear in a match: which sound, where and how strong, and how fast every motor turns. Makes no sound
// itself, so tests can hold its list against the match clock. It takes the pictures of the field (live, over the network or from a
// replay) and uses the worker's own report of blows, valves and motors where there is one.
import { HALF, IN } from '../core/field.ts';
import { Jolts } from '../core/jolts.ts';
import { clampy, mechsOf, rollers, usesPiston } from '../core/mechs.ts';
import { robotTree } from '../core/parts.ts';
import { CLAW_RACK, RATCHET_RACK, liftKin, motorsOf, pistonsOf, ratioOf, wheels, type MotorDef, type RobotConfig, type Wheel } from '../core/robot.ts';
import { THROUGH } from '../games/override/through.ts';
import type { FromWorker, Setup, Status, Taps } from '../worker/protocol.ts';
import type { Ground, Piece, Shot } from './sound-bank.ts';

type Ready = Extract<FromWorker, { t: 'ready' }>;
/** `v`: 0 to 1. `at`: metres; missing for signals, which are heard everywhere. `by`: the robot it belongs to. */
export interface Heard { s: Shot; v: number; at?: [number, number, number]; by?: number }
/** Motors that turn together. `ext`: turns of the outgoing shaft for one of the motor, 1 without gears. */
export interface Gang { role: 'drive' | 'lift' | 'spin' | 'move' | 'intake'; motors: number; cart: 100 | 200 | 600; half: boolean; ext: number }
/** `rpm` of the motor's shaft, never negative. `load` 0 to 1, from the current. */
export interface Turning { rpm: number; load: number }
export interface Bot { x: number; y: number; z: number; gangs: Turning[]; /** turns a second of the fastest wheel */ wheel: number; /** m/s between rubber and floor */ slip: number }
export interface Scene { time: number; /** simulated seconds per real second, 0 while paused */ speed: number; phase: Status['phase']; clock: number; buf: Float32Array; robots?: Status['robots']; /** how many rules were broken so far */ broken: number; taps?: Taps }
interface Joint { body: number; parent: number; hinge: boolean; axis: number[] }
interface Plan { base: number; ws: Wheel[]; from: number; gangs: (Gang & { ports: number[]; /** first wheel it turns */ wheel: number; joint: Joint | null; /** joint travel per radian of motor */ k: number })[]; omni: boolean; valves: { joint: Joint | null; was: number; still: number }[]; reach: number }

/** Seconds left when the warning sounds. Heard at every V5RC event, see README. */ export const WARN = 30;
const TOGGLE = (2 * Math.PI) / 3, clip = (v: number, hi = 1) => Math.max(0, Math.min(hi, v));

export function gangsOf(c: RobotConfig): Omit<Plan['gangs'][number], 'joint' | 'k'>[] {
  const of = (role: Gang['role'], d: MotorDef[], ext: number, wheel = -1) => ({ role, motors: d.length, cart: d[0].cartridge, half: !!d[0].half, ext, ports: d.map(m => Math.abs(m.port)), wheel }), ws = wheels(c);
  const out = c.drive.groups.map((g, i) => g.motors.length ? of('drive', g.motors, ratioOf(g, g.motors[0]), ws.findIndex(w => w.group === i)) : null).filter(g => g !== null), rest = new Map<string, MotorDef[]>(); for (const m of motorsOf(c)) if (!m.drive) rest.set(m.role, [...(rest.get(m.role) ?? []), m.def]);
  const mech = mechsOf(c); for (const [role, d] of rest) { const m = mech.find(q => q.name === role); out.push(of(role === 'Lift' ? 'lift' : role === 'Wrist' || role === 'Claw' || / turn$/.test(role) || (m && (clampy(m.type) || m.type === 'pusher' || m.type === 'wing')) ? 'move' : m && (rollers(m.type) || m.type === THROUGH) ? 'intake' : 'spin', d, role === 'Lift' ? c.lift.ratio : m?.ratio ?? 1)); } return out;
}
function planOf(c: RobotConfig, i: number, body: (n: string) => number, from: number): Plan {
  const tree = robotTree(c), ws = wheels(c), at = (test: (n: string, j: NonNullable<(typeof tree)['bodies'][number]['joint']>) => boolean): Joint | null => { const b = tree.bodies.find(q => q.joint && test(q.name, q.joint)); if (!b) return null; const k = body(`r${i}_${b.name}`), p = body(`r${i}_${b.parent ?? 'base'}`); return k < 0 || p < 0 ? null : { body: k, parent: p, hinge: b.joint!.type === 'hinge', axis: b.joint!.axis }; };
  const mechs = mechsOf(c), roles = [...new Set(motorsOf(c).filter(m => !m.drive).map(m => m.role))]; let r = 0;
  const gangs = gangsOf(c).map(g => {
    if (g.role === 'drive') return { ...g, joint: null, k: g.ext }; const role = roles[r++];
    if (role === 'Lift') return { ...g, joint: at((_, j) => j.name === 'lift1'), k: liftKin(c).perRad }; if (role === 'Wrist') return { ...g, joint: at((_, j) => j.name === 'wrist'), k: c.wrist.ratio }; if (role === 'Toggle roller') return { ...g, joint: at((_, j) => j.name === 'roll'), k: 1 }; if (role === 'Claw') return { ...g, joint: at((_, j) => j.name === 'fL'), k: c.claw.drive === 'ratchet' ? RATCHET_RACK : CLAW_RACK };
    const turn = / turn$/.test(role), n = mechs.findIndex(m => m.name === (turn ? role.slice(0, -5) : role)), m = mechs[n], own = (s: string) => s.startsWith(`m${n}_`); if (turn) return { ...g, joint: at((_, j) => j.name === `m${n}_turn`), k: m?.turnRatio || 1 };
    return { ...g, joint: at((s, j) => own(s) && !!j.free && j.type === 'hinge') ?? at((s, j) => own(s) && j.type === 'hinge'), k: m?.ratio || 1 };
  });
  const valves = pistonsOf(c).map(([adi, what]) => {
    if (what === 'claw piston') return at((_, j) => j.name === 'fL'); const n = mechs.findIndex(m => (usesPiston(m) && m.adi === adi) || (m.turnBy === 'piston' && m.turn !== 'none' && m.turnAdi === adi) || (m.spread && m.spreadAdi === adi)), m = mechs[n], own = (s: string) => s.startsWith(`m${n}_`);
    return !m ? null : m.spread && m.spreadAdi === adi ? at((_, j) => j.name === `m${n}_sL` || j.name === `m${n}_door`) : m.turnAdi === adi && m.turn !== 'none' && m.turnBy === 'piston' ? at((_, j) => j.name === `m${n}_turn`) : at((s, j) => own(s) && !j.free && !/_s[LR]$|_turn$/.test(j.name));
  });
  const seen = new Set<string>(), once = pistonsOf(c).map(p => !seen.has(p[0]) && !!seen.add(p[0])); // two parts on one valve switch once; numbered as the worker does
  return { base: body(`r${i}_base`), ws, from, gangs, omni: ws.some(w => w.type !== 'traction'), valves: valves.filter((_, k) => once[k]).map(joint => ({ joint, was: 0, still: 0 })), reach: Math.hypot(c.frame.lengthIn, c.frame.widthIn) * 0.5 * IN };
}
export class Ear {
  readonly plans: Plan[]; /** what the last picture had to hear */ readonly bots: Bot[]; private loose: { body: number; kind: Piece }[]; private jolt: Jolts; private bump: Jolts; private toggles: { body: number; /** how it hung at first, on one of its faces */ rest: Q | null; face: number }[] = []; private was: Float32Array | null = null; private last = 0; private phase: Status['phase'] | null = null; private clock = 0; private broken = -1;
  private kinds: string[]; private n: number;
  constructor(readonly ready: Ready, readonly setup: Setup) {
    const of = new Map(ready.kinds.map((k, i) => [k, i])), body = (n: string) => of.get(n) ?? -1; let from = ready.nbody * 7; this.kinds = ready.kinds;
    this.plans = setup.robots.map((r, i) => { const p = planOf(r.config, i, body, from); from += p.ws.length; return p; }); this.n = from; this.bots = this.plans.map(p => ({ x: 0, y: 0, z: 0, gangs: p.gangs.map(() => ({ rpm: 0, load: 0 })), wheel: 0, slip: 0 }));
    this.loose = [...ready.pins.map(p => ({ body: p.body, kind: 'pin' as Piece })), ...ready.cups.map(b => ({ body: b, kind: 'cup' as Piece })), ...(ready.pieces ?? []).map(p => ({ body: p.body, kind: (p.kind in { ring: 1, goal: 1, block: 1 } ? p.kind : 'block') as Piece }))];
    this.jolt = new Jolts(this.loose.length, 0.32, 0.1); this.bump = new Jolts(this.plans.length, 0.34, 0.25, true); for (const [k, b] of of) if (/^toggle[NESW]$/.test(k)) this.toggles.push({ body: b, rest: null, face: NaN });
  }
  /** Same match as this one? */ fits(ready: Ready, setup: Setup) { return ready === this.ready && setup === this.setup; }
  private speed(j: Joint, b: Float32Array, a: Float32Array, dt: number): number {
    const c = j.body * 7, p = j.parent * 7; if (!j.hinge) { const now = local(b, p, b, c), old = local(a, p, a, c); return ((now[0] - old[0]) * j.axis[0] + (now[1] - old[1]) * j.axis[1] + (now[2] - old[2]) * j.axis[2]) / dt; }
    const q = mul(inv(mul(inv(at4(a, p)), at4(a, c))), mul(inv(at4(b, p)), at4(b, c))), s = q[0] < 0 ? -1 : 1, d = (q[1] * j.axis[0] + q[2] * j.axis[1] + q[3] * j.axis[2]) * s; return (2 * Math.atan2(d, Math.abs(q[0]))) / dt;
  }
  /** Listens to one more picture. `fresh`: the match starts with it, so its first signal is due. */
  feed(f: Scene, fresh = false): Heard[] {
    const out: Heard[] = [], { buf: b } = f, a = this.was, dt = f.time - this.last; if (b.length < this.n) return out;
    if (dt < -1e-6 || dt > 1) { this.phase = null; this.broken = -1; } // another run, or somebody jumped to another moment: old signals are not made up for
    this.signals(f, fresh, out); if (dt >= -1e-6 && dt < 1e-6) { if (!f.speed) this.calm(); this.report(f, out); return out; } // nothing has moved since
    const gap = !a || dt < 0 || dt > 0.13; this.was = b; this.last = f.time;
    this.plans.forEach((p, i) => { const t = this.bots[i], o = p.base * 7; if (o < 0) return; t.x = b[o]; t.y = b[o + 1]; t.z = b[o + 2]; }); this.report(f, out);
    if (gap) { this.loose.forEach((_, k) => this.jolt.forget(k)); this.plans.forEach((_, i) => this.bump.forget(i)); this.calm(); for (const t of this.toggles) t.face = NaN; return out; }
    if (!f.taps) this.look(b, a, dt, out); this.turn(b, out);
    this.plans.forEach((p, i) => this.motors(p, this.bots[i], i, f, b, a, dt)); return out;
  }
  private calm() { for (const t of this.bots) { t.wheel = t.slip = 0; for (const g of t.gangs) g.rpm = g.load = 0; } }
  // ---------- field signals ----------
  private signals(f: Scene, fresh: boolean, out: Heard[]) {
    const was = this.phase ?? (fresh ? 'ready' : null), now = f.phase, kind = this.setup.kind; const left = this.clock; this.phase = now; this.clock = f.clock;
    if (f.broken > this.broken && this.broken >= 0 && now !== 'done') out.push({ s: 'flag', v: 1 }); this.broken = f.broken; if (was === null || kind === 'practice') return;
    if (was !== now) { // "End now" ends a period early, which Tournament Manager treats like the clock running out
      if (was === 'ready' && (now === 'auton' || now === 'driver')) out.push({ s: 'bell', v: 1 }); else if (now === 'driver') out.push({ s: 'change', v: 1 });
      else if (was === 'auton' && kind === 'h2h') out.push({ s: 'pause', v: 1 }); else if (was === 'auton' || was === 'driver') out.push({ s: 'buzzer', v: 1 });
    } else if ((now === 'driver' || (now === 'auton' && kind === 'skills-auton')) && left > WARN && f.clock <= WARN && left - f.clock < 2 && f.clock > 0) out.push({ s: 'warning', v: 1 });
  }
  // ---------- blows ----------
  private report(f: Scene, out: Heard[]) {
    const t = f.taps, b = f.buf; if (!t) return; for (let i = 0; i + 2 < t.hits.length; i += 3) { const [body, by, v] = [t.hits[i], t.hits[i + 1], t.hits[i + 2]], k = this.loose.findIndex(o => o.body === body); if (k >= 0) this.knock(k, v, b, by, out); else { const r = this.plans.findIndex(p => p.base === body); if (r >= 0) this.crash(r, v, by, out); } }
    for (let i = 0; i + 2 < t.air.length; i += 3) this.valve(t.air[i], !!t.air[i + 2], out);
  }
  private valve(i: number, on: boolean, out: Heard[]) { const t = this.bots[i]; if (t) out.push({ s: on ? 'air.on' : 'air.off', v: 1, at: [t.x, t.y, t.z + 0.15], by: i }); }
  /** `by`: the body it hit, 0 for something fixed, or -1 when only the picture is known. */
  private knock(k: number, v: number, b: Float32Array, by: number, out: Heard[]) {
    const { body, kind } = this.loose[k], o = body * 7, x = b[o], y = b[o + 1], z = b[o + 2], edge = Math.max(Math.abs(x), Math.abs(y)); if (z < -1) return; let g: Ground = 'hard', owner: number | undefined;
    const robot = by > 0 ? /^r(\d)_/.exec(this.kinds[by] ?? '')?.[1] : undefined, near = this.bots.findIndex((r, i) => Math.hypot(r.x - x, r.y - y) < this.plans[i].reach + 0.06);
    if (robot !== undefined) { g = 'robot'; owner = +robot; } else if (by <= 0 && z < 0.1) g = 'floor'; else if (by <= 0 && edge > HALF - 0.11) g = 'wall'; else if (by < 0 && near >= 0) { g = 'robot'; owner = near; }
    const strong = clip((v - 0.2) / 2.6) ** 1.1 * (g === 'robot' ? 0.4 : 1); if (strong > 0.05) out.push({ s: `${kind}.${g}`, v: strong, at: [x, y, z], ...(owner === undefined ? {} : { by: owner }) }); // small hits fade fast; hard ones still come through
  }
  private crash(i: number, v: number, by: number, out: Heard[]) {
    const t = this.bots[i], reach = this.plans[i].reach, other = by > 0 ? /^r(\d)_/.test(this.kinds[by] ?? '') : by < 0 && this.bots.some((r, k) => k !== i && Math.hypot(r.x - t.x, r.y - t.y) < reach + this.plans[k].reach + 0.03), wall = Math.max(Math.abs(t.x), Math.abs(t.y)) > HALF - reach - 0.05; if (by < 0 && !other && !wall && v < 0.5) return; // only a hard stop: it may have run into a goal
    out.push({ s: other ? 'bump.robot' : wall ? 'bump.wall' : 'bump.goal', v: clip((v - 0.15) / 1.7), at: [t.x, t.y, t.z + 0.08], by: i }); // a robot stop is a thud, proportional to how hard it was
  }
  private look(b: Float32Array, a: Float32Array, dt: number, out: Heard[]) {
    this.loose.forEach(({ body }, k) => { const o = body * 7, x = (b[o] - a[o]) / dt, y = (b[o + 1] - a[o + 1]) / dt, z = (b[o + 2] - a[o + 2]) / dt; if (Math.abs(x) + Math.abs(y) + Math.abs(z) > 9) return this.jolt.forget(k); const v = this.jolt.feed(k, dt, x, y, z); if (v) this.knock(k, v, b, -1, out); });
    this.plans.forEach((p, i) => { const o = p.base * 7; if (o < 0) return; const v = this.bump.feed(i, dt, (b[o] - a[o]) / dt, (b[o + 1] - a[o + 1]) / dt, 0); if (v) this.crash(i, v, -1, out); });
    this.plans.forEach((p, i) => { for (const w of p.valves) if (w.joint) { const v = this.speed(w.joint, b, a, dt), quick = Math.abs(v) > (w.joint.hinge ? 1.5 : 0.09); if (quick && w.still > 0.08) this.valve(i, v > 0, out); w.still = quick ? 0 : w.still + dt; } });
  }
  /** A toggle clacks as it falls onto its next face. */
  private turn(b: Float32Array, out: Heard[]) {
    for (const t of this.toggles) { const o = t.body * 7, q = mul(inv((t.rest ??= at4(b, o))), at4(b, o)), ang = 2 * Math.atan2(q[2], q[0]), k = Math.round(ang / TOGGLE), face = ((k % 3) + 3) % 3; if (t.face !== t.face) t.face = face; if (face !== t.face && Math.abs(ang - k * TOGGLE) < 0.45) { t.face = face; out.push({ s: 'toggle', v: 0.8, at: [b[o], b[o + 1], b[o + 2]] }); } }
  }
  // ---------- motors and wheels ----------
  private motors(p: Plan, t: Bot, i: number, f: Scene, b: Float32Array, a: Float32Array, dt: number) {
    const told = f.robots?.[i]?.motors, o = p.base * 7; if (o < 0) return; const w = p.ws.map((_, k) => (b[p.from + k] - a[p.from + k]) / dt);
    p.gangs.forEach((g, k) => {
      const now = t.gangs[k], m = told?.length ? g.ports.map(q => told.find(x => x.port === q)).filter(x => x !== undefined) : []; let rpm: number;
      if (m.length) { rpm = Math.abs(m[0].rpm); now.load = clip(m.reduce((s, x) => s + Math.abs(x.amps), 0) / m.length / (g.half ? 1.25 : 2.5)); }
      else { const v = g.wheel >= 0 ? w[g.wheel] : g.joint ? this.speed(g.joint, b, a, dt) : 0; rpm = Math.min((Math.abs(v) / g.k) * (30 / Math.PI), (g.half ? 200 : g.cart) * 1.25); now.load += (clip(0.22 + Math.abs(rpm - now.rpm) / dt / (g.cart * 5)) - now.load) * 0.35; } // nobody tells its current: speeding up takes some, going along little
      now.rpm = rpm < 0.8 ? 0 : rpm;
    });
    t.wheel = Math.max(0, ...w.map(Math.abs)) / (2 * Math.PI); const s = f.robots?.[i]; if (s && told?.length) { t.slip = s.slip * IN; return; }
    const q = at4(b, o), c = 1 - 2 * (q[2] * q[2] + q[3] * q[3]), n = 2 * (q[1] * q[2] + q[0] * q[3]), qa = at4(a, o), yaw = Math.atan2(n, c), old = Math.atan2(2 * (qa[1] * qa[2] + qa[0] * qa[3]), 1 - 2 * (qa[2] * qa[2] + qa[3] * qa[3])), om = Math.atan2(Math.sin(yaw - old), Math.cos(yaw - old)) / dt, X = (b[o] - a[o]) / dt, Y = (b[o + 1] - a[o + 1]) / dt, fwd = X * c + Y * n, left = -X * n + Y * c;
    let slip = 0; p.ws.forEach((h, k) => { slip = Math.max(slip, Math.abs(w[k] * h.r * h.gain - ((fwd - om * h.y) * h.ux + (left + om * h.x) * h.uy))); }); t.slip = slip;
  }
}
type Q = [number, number, number, number];
const at4 = (b: Float32Array, o: number): Q => [b[o + 3], b[o + 4], b[o + 5], b[o + 6]], inv = (q: Q): Q => [q[0], -q[1], -q[2], -q[3]];
const mul = (a: Q, b: Q): Q => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
/** Where body `c` is, seen from body `p`. */
function local(P: Float32Array, p: number, C: Float32Array, c: number) { const q = inv(at4(P, p)), v: Q = [0, C[c] - P[p], C[c + 1] - P[p + 1], C[c + 2] - P[p + 2]], r = mul(mul(q, v), inv(q)); return [r[1], r[2], r[3]]; }
