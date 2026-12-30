// The computer playing Push Back. It only gives commands a driver could give, and asks its drive team for match loads; what it
// knows better is where every block lies. Whenever it is free it weighs all jobs by points per second: empty a loader, take
// blocks from the floor, push what it carries into one of the eight ends of the goals. For a goal it works out beforehand
// which blocks a push moves, into the control zone or out at the other end. Metres and radians, 0 = +x; the steps use inches.
import { HALF, IN, type Alliance } from '../../core/field.ts';
import type { Level } from '../../core/ai.ts';
import { everywhere, route, type Pt } from '../../core/pilot.ts';
import { outline } from '../../core/robot.ts';
import { driveRobot, topSpeed } from '../../core/routine.ts';
import { steady } from '../../core/steady.ts';
import type { RobotSim } from '../../core/sim.ts';
import type { GameBrain } from '../game.ts';
import { abilities, control, type Abilities, type Control } from './abilities.ts';
import { BLOCK, CLOSED, GOALS, LOADERS, PARK, POINTS, PROTECTED, TUBE, ZONE, goalEnd, inPark, other, own, type BlockColor, type Goal } from './facts.ts';
import type { PushMatch } from './match.ts';
import { descore, parkIn, scoreIn, sweepLine, takeLoader, trueAt, wayTo, type At, type Task } from './steps.ts';
import type { BlockBody, PushWorld } from './world.ts';

interface Job { key: string; say: string; /** points it is worth */ value: number; /** seconds it takes */ time: number; /** what its partner leaves alone meanwhile */ claims: string[]; run(): Task }
interface Skill { /** share of top speed */ speed: number; /** seconds of thought between jobs */ think: number; /** how often it misjudges what is best */ fuzz: number; /** how many blocks it carries at once */ carry: number; /** match loads from its drive team whenever they pay, not only when the field is bare */ loads: boolean; /** goals it knows: long ones, or the center ones too */ center: boolean; /** plans ahead what a push does to the control zone and to blocks at the other end */ plans: boolean; /** what a point of the opponents counts */ deny: number; /** drags the opponents' blocks out of the long goals with its wing */ wing: boolean; /** weighs what to fetch by what it can do with it afterwards */ ahead?: boolean; parks: boolean }
export const PB_LEVELS: Record<Level, Skill> = {
  easy: { speed: 0.45, think: 1.5, fuzz: 0.5, carry: 3, loads: false, center: false, plans: false, deny: 0, wing: false, parks: false }, medium: { speed: 0.62, think: 0.7, fuzz: 0.25, carry: 5, loads: false, center: true, plans: false, deny: 0, wing: false, parks: true },
  hard: { speed: 0.68, think: 0.8, fuzz: 0.35, carry: 7, loads: true, center: true, plans: true, deny: 0.5, wing: true, parks: true }, extreme: { speed: 1, think: 0, fuzz: 0, carry: 10, loads: true, center: true, plans: true, deny: 1, wing: true, ahead: true, parks: true },
};
export const PB_LEVEL_ABOUT: Record<Level, string> = { easy: 'Slow, with pauses. Uses the long goals only and does not park.', medium: 'Uses all four goals and parks at the end.', hard: 'Quick. Takes match loads, clears its loaders, plans its pushes for the control zones and drags your blocks out with the wing.', extreme: 'Full speed, no pauses. Fetches the blocks it can do most with, and pushes and drags yours out of the goals.' };
const far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y), turnTo = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Seconds a drag takes once it is there. */ const DRAG = 3.6;
/** What every robot of a match is busy with. */ const plans = new WeakMap<PushMatch, Map<number, string[]>>();

// ---------- what a push does ----------
/** A block in a goal: how far its middle is from the end that is looked at, and its colour. */ export interface InTube { s: number; c: BlockColor }
/** Between blocks that touch, and where the last one pushed in comes to rest. */ const PITCH = BLOCK + 5e-4, REST = 0.035;
/** The blocks of a goal after `add` went in at one end, the first one first. What passes the other end falls out. */
export function pushed(g: Goal, l: InTube[], add: BlockColor[]): InTube[] { const out: InTube[] = [...add].reverse().map((c, i) => ({ s: REST + i * PITCH, c })); let last = out.length ? out[out.length - 1].s : -1; for (const b of [...l].sort((a, q) => a.s - q.s)) { const s = Math.max(b.s, last + PITCH); last = s; out.push({ s, c: b.c }); } return out.filter(b => b.s < 2 * g.half + 0.005); }
/** Points of both sides in one goal. */
export function worth(g: Goal, l: InTube[]): Record<Alliance, number> { const n = { R: 0, B: 0 }, z = { R: 0, B: 0 }; for (const b of l) { n[b.c]++; if (!g.long || Math.abs(b.s - g.half) < ZONE - BLOCK / 2 + 1e-3) z[b.c]++; } return { red: n.R * POINTS.block + (z.R > z.B ? g.bonus : 0), blue: n.B * POINTS.block + (z.B > z.R ? g.bonus : 0) }; }

export class PushBrain implements GameBrain {
  say = 'waiting'; readonly pilot: { aim: Pt | null } = { aim: null }; private readonly w: PushWorld; private readonly k: Skill; private readonly me: Alliance; private readonly mine: BlockColor; /** towards the opponents, along x */ private readonly s: 1 | -1; private readonly o: ReturnType<typeof outline>; private readonly top: number; private readonly claims: Map<number, string[]>; private readonly at: At; private readonly slow: At; private readonly c: Control | null; private readonly A: Abilities | null; /** how many blocks it carries at once */ private readonly carry: number;
  private task: Task | null = null; private job: Job | null = null; private time = 0; private began = 0; private rest = 0; private v = 0; private turnV = 0; private still = 0; private shun = new Map<string, number>(); private asked = 0; /** nothing left to do without match loads: now every level takes them */ private bare = false; /** how often in a row it came loose in one spot, and where */ private held = 0; private heldAt: Pt = { x: 9, y: 9 }; /** in its park zone for good */ private home = false;
  constructor(readonly r: RobotSim, readonly m: PushMatch, level: Level, private rand: () => number) {
    this.w = m.w; this.k = PB_LEVELS[level]; this.me = r.place.alliance; this.mine = own(this.me); this.s = this.me === 'red' ? 1 : -1; this.o = outline(r.cfg); this.top = Math.min(1.9, topSpeed(r.cfg) * IN * 0.95) * this.k.speed; this.c = control(r); this.A = abilities(r.cfg); this.carry = Math.min(this.k.carry, this.A?.cap ?? 0); let c = plans.get(m); if (!c) plans.set(m, (c = new Map())); this.claims = c;
    this.at = trueAt(r); const f = 0.3 + 0.7 * this.k.speed; this.slow = { pose: this.at.pose, drive: (a, b, t) => driveRobot(r, a * f, b * f, t * f) };
  }
  reset() { this.task = null; this.job = null; this.v = this.turnV = 0; this.home = false; this.claims.delete(this.r.index); this.shun.clear(); this.pilot.aim = null; this.fold(); }
  /** Everything still and folded up. */ private fold() { this.c?.stop(); this.c?.tongue(false); if (!this.home) this.c?.wing(false); }
  // ---------- what it sees ----------
  private get pos(): Pt { const [x, y] = this.r.pos; return { x, y }; }
  private get auton() { return this.m.phase === 'auton' && this.m.kind === 'h2h'; }
  private get left() { return this.m.kind === 'practice' ? 999 : this.m.clock; }
  /** The other park zone is out of bounds, or will be before it is done there. */ private get guarded() { return this.m.kind === 'h2h' && this.m.phase === 'driver' && this.left < PROTECTED + 4; }
  private others() { return this.r.sim.robots.filter(q => q !== this.r); }
  private taken(key: string) { if ((this.shun.get(key) ?? 0) > this.time) return true; for (const [i, l] of this.claims) if (i !== this.r.index && this.r.sim.robots[i].place.alliance === this.me && l.includes(key)) return true; return false; }
  private near(p: Pt, d: number) { return this.others().some(q => far(p, { x: q.pos[0], y: q.pos[1] }) < d); }
  /** Colours of what it carries, the first to leave into a long goal first. */
  private load(): BlockColor[] { return (this.c?.loaded() ?? []).map(b => this.w.byBody.get(b)?.color ?? this.mine); }
  private tube(g: Goal, end: 1 | -1): InTube[] { const P = this.w.sim.data.xpos, c = Math.cos(g.a), s = Math.sin(g.a); return this.w.inGoals().flatMap((l, i) => { if (l?.goal !== g.id) return []; const b = this.w.pieces[i], u = (P[b.body * 3] - g.x) * c + (P[b.body * 3 + 1] - g.y) * s; return [{ s: g.half - u * end, c: b.color }]; }); }
  /** Own blocks on the floor that it can get at. In autonomous not those where it would shove others over the line. */
  private floor(): (Pt & { b: BlockBody })[] {
    const inG = this.w.inGoals(), held = new Set<number>(); for (const q of this.r.sim.robots) for (const k of q.mechs) for (const b of k.live?.loaded() ?? []) held.add(b);
    return this.w.pieces.flatMap((b, i) => { if (b.color !== this.mine || inG[i] || held.has(b.body) || this.m.aside.has(b.body)) return []; const [x, y, z] = this.w.pos(b), p = { x, y, b }; if (z > 0.06 || Math.max(Math.abs(x), Math.abs(y)) > HALF || (['red', 'blue'] as const).some(a => inPark(a, x, y, 0.06)) || offGoals(p) < 0.17 || LOADERS.some(l => far(l, p) < 0.2) || (this.auton && this.s * x > (b.line ? -0.09 : -0.35)) || (this.guarded && inPark(other(this.me), x, y, 0.5))) return []; return [p]; });
  }
  /** Seconds to get somewhere, roughly. */
  private eta(to: Pt) { return hop(this.pos, to) / (this.top * 0.7) + 0.4; }
  // ---------- wheels ----------
  private drive(v: number, w: number) {
    const want = v; if (v) for (const q of this.others()) { if (q.place.alliance !== this.me) continue; const dx = q.pos[0] - this.r.pos[0], dy = q.pos[1] - this.r.pos[1], d = Math.hypot(dx, dy); if (d < 0.5 && ((dx * Math.cos(this.r.yaw) + dy * Math.sin(this.r.yaw)) / d) * Math.sign(v) > 0.6) v = this.v = 0; } // never into its partner
    if (this.auton) { const c = Math.cos(this.r.yaw), nose = this.s * this.r.pos[0] + Math.abs(c) * (this.o.front + 0.06) + Math.abs(Math.sin(this.r.yaw)) * this.o.half; if (nose > -0.03 && v * c * this.s > 0) v = this.v = 0; } // never over the Autonomous Line
    const most = 4.5, dv = clamp(v - this.v, -most * 0.01, most * 0.01); this.v += dv * steady(this.r, dv * 100, 0); this.turnV += clamp(w - this.turnV, -0.4, 0.4);
    if (Math.abs(want) > 0.12 || Math.abs(w) > 1.5) this.still = this.r.speed < 0.05 && Math.abs(this.r.velocity[2]) < 0.35 ? this.still + 0.01 : 0; driveRobot(this.r, this.v / IN, 0, (-this.turnV * 180) / Math.PI);
  }
  private halt() { this.drive(0, 0); }
  private aim(to: Pt, back: boolean, v: number, end = 0) { const p = this.pos, d = far(p, to), e = turnTo(Math.atan2(to.y - p.y, to.x - p.x) + (back ? Math.PI : 0) - this.r.yaw), f = Math.min(v, Math.sqrt(2 * 2 * d + end * end)) * (Math.abs(e) > 0.9 ? 0 : Math.cos(e) ** 5); this.drive(back ? -f : f, clamp(e * 7, -5.5, 5.5)); }
  private *face(yaw: number, tol = 0.05): Task { for (let t = 0; t < 1.6; t += 0.01) { const e = turnTo(yaw - this.r.yaw); if (Math.abs(e) < tol && Math.abs(this.r.velocity[2]) < 0.6) return true; this.drive(0, clamp(Math.sign(e) * Math.min(Math.abs(e) * 7, Math.sqrt(2 * 16 * Math.abs(e))), -5.5, 5.5)); yield; } return Math.abs(turnTo(yaw - this.r.yaw)) < 0.12; }
  /** Straight on along a line through `through` in direction `yaw`, until `stop` says so or it stands still for `push` seconds. */
  private *line(through: Pt, yaw: number, back: boolean, v: number, most: number, stop: () => boolean, push = 0.35): Task {
    this.still = 0; for (let t = 0; t < most; t += 0.01) { if (stop()) return true; if (this.still > push) return false; const p = this.pos, off = -(p.x - through.x) * Math.sin(yaw) + (p.y - through.y) * Math.cos(yaw), lean = clamp(off * (back ? 3 : -3), -0.35, 0.35); this.drive(back ? -v : v, clamp(turnTo(yaw + lean - this.r.yaw) * 7, -3, 3)); yield; } return stop();
  }
  private *wait(sec: number, until?: () => boolean): Task { for (let t = 0; t < sec; t += 0.01) { if (until?.()) return true; this.halt(); yield; } return !until; }
  /** Out of whatever holds it: away from where it was going, with a twist; longer and harder each time it is still in the same spot. */
  private *loose(): Task { const p = this.pos; this.held = far(p, this.heldAt) < 0.25 ? this.held + 1 : 0; this.heldAt = p; const n = this.held, dir = (this.v >= 0 ? -1 : 1) * (n % 2 && n > 1 ? -1 : 1), v = dir * Math.min(1.2, 0.7 + n * 0.15), w = (this.rand() < 0.5 ? -1 : 1) * (n % 3 === 2 ? 0 : 1 + this.rand() * 1.5), most = 0.45 + Math.min(n, 5) * 0.12; for (let t = 0; t < most; t += 0.01) { this.drive(v, w); yield; } this.still = 0; return true; }
  /** Extra price of driving over a spot. */
  private price(to: Pt): (x: number, y: number) => number {
    const near: { x: number; y: number; hard: number; soft: number; p: number }[] = [], me = this.pos, auton = this.auton, late = this.guarded, edge = HALF - 0.23;
    for (const q of this.others()) { const [x, y] = q.pos, v = q.velocity, t = clamp(Math.hypot(x - me.x, y - me.y) / 2, 0, 0.4); near.push({ x: x + v[0] * t, y: y + v[1] * t, hard: 0.42, soft: 0.6, p: 6 }); }
    for (const l of LOADERS) near.push({ x: l.x, y: l.y, hard: 0.27, soft: 0.34, p: 4 }); const lie = this.w.pieces.filter(b => b.color !== this.mine && !this.m.aside.has(b.body) && this.w.pos(b)[2] < 0.06).map(b => this.w.pos(b)); for (const [x, y] of lie) if (Math.hypot(x - to.x, y - to.y) > 0.1) near.push({ x, y, hard: 0, soft: 0.24, p: 1 });
    return (x, y) => {
      if (Math.hypot(x - to.x, y - to.y) < 0.09) return 0; let c = 0; if (Math.abs(x) > edge || Math.abs(y) > edge) c += 6; if (auton && this.s * x > -0.2) c += 60; const g = offGoals({ x, y }); if (g < 0.25) c += 45; else if (g < 0.33) c += 5 * (1 - (g - 0.25) / 0.08);
      if (inPark(x < 0 ? 'red' : 'blue', x, y, 0.2)) c += 25 + (late && this.s * x > 0 ? 60 : 0); else if (late && inPark(other(this.me), x, y, 0.36)) c += 60;
      for (const n of near) { const dx = x - n.x, dy = y - n.y; if (dx > n.soft || dx < -n.soft || dy > n.soft || dy < -n.soft) continue; const d = Math.hypot(dx, dy); if (d < n.hard) c += 40 * (1.2 - d / n.hard) + 12; else if (d < n.soft) c += n.p * (1 - (d - n.hard) / (n.soft - n.hard)); } return c;
    };
  }
  /** Drives somewhere round everything. `until` ends it early. */
  private *go(to: () => Pt | null, o: { tol?: number; most?: number; back?: boolean; end?: number; until?: () => boolean } = {}): Task {
    let way: Pt[] = [], at = -9, back = o.back, jams = 0, turned = 0; this.still = 0; const most = o.most ?? 9;
    for (let t = 0; t < most; t += 0.01) {
      if (o.until?.()) return true; const e = to(); if (!e) return false; const p = this.pos; this.pilot.aim = e; if (far(p, e) < (o.tol ?? 0.06)) return true;
      if (t - at > 0.2) { at = t; way = route(p, e, everywhere(this.price(e))); } while (way.length > 2 && far(p, way[1]) < 0.1) way.splice(1, 1); const n = way[1] ?? e, dir = Math.atan2(n.y - p.y, n.x - p.x), b = turnTo(dir - this.r.yaw);
      if (o.back === undefined && (back === undefined || (t - turned > 0.7 && Math.abs(turnTo(b + (back ? Math.PI : 0))) > 2))) { back = Math.abs(b) > Math.PI / 2; turned = t; }
      const next = way[2], bend = next ? Math.abs(turnTo(Math.atan2(next.y - n.y, next.x - n.x) - dir)) : 0; this.aim(n, !!back, this.top, next ? this.top * Math.max(0.25, 1 - bend * 0.8) : o.end ?? 0);
      if (this.still > 0.45) { if (++jams > 3) return false; yield* this.loose(); at = -9; } yield;
    } return false;
  }
  // ---------- jobs ----------
  /** Whether the drive team may bring in blocks here: a loader of its own station that holds nothing of the opponents. */
  private feeds(id: number) { return (this.k.loads || this.bare) && this.m.phase === 'driver' && this.m.kind !== 'skills-driver' && LOADERS[id].alliance === this.me && this.m.stock()[this.me].block > 0; }
  /** The drive team keeps the loader full while it stands there. */
  private ask(id: number) { if (this.time - this.asked < 0.35 || !this.feeds(id)) return; const l = this.w.tubes(this.m.aside)[id]; if (l.length > 4 || l.some(b => b.color !== this.mine)) return; this.asked = this.time; this.m.load({ at: LOADERS.filter(q => q.alliance === this.me).findIndex(q => q.id === id), by: this.me }); }
  private *atLoader(id: number, n: number): Task { const g = takeLoader(this.r, this.slow, id, n, 5); for (;;) { this.ask(id); const q = g.next(); if (q.done) { this.v = this.turnV = 0; return q.value; } yield; } }
  private stage(id: number): Pt { const l = LOADERS[id]; return { x: l.x + l.out * (TUBE.out + this.o.front + 0.27), y: l.y }; }
  private *fromLoader(id: number, n: number, foes: number): Task {
    if (!(yield* this.go(() => (this.near(this.stage(id), 0.38) ? null : this.stage(id)), { tol: 0.09 }))) return false; if (!foes) return yield* this.atLoader(id, n);
    if (!(yield* this.atLoader(id, foes))) return false; yield* this.dump(id); return true;
  }
  /** Puts what it carries down at the side wall, where it is in nobody's way. */
  private *dump(id?: number): Task { const p = this.pos, Y = Math.sign(p.y || 1), yaw = (Y * Math.PI) / 2 + (id === undefined ? 0 : -Y * LOADERS[id].out * 0.35); yield* this.line(p, this.r.yaw, true, this.top * 0.6, 0.8, () => far(this.pos, p) > 0.12); yield* this.face(yaw, 0.15); this.c!.eject(); yield* this.wait(1.5 + this.load().length * 0.3, () => !this.c!.loaded().length); yield* this.wait(0.25); this.c!.stop(); return true; }
  /** Drops blocks of the other colour on the spot: in front the ones that came in last, at the top the ones that came in first. */
  private *purge(): Task {
    const c = this.c!, foe = (q: BlockColor | undefined) => q !== undefined && q !== this.mine, had = this.load().length; if (foe(this.load().at(-1))) { c.eject(); yield* this.wait(1.6, () => !foe(this.load().at(-1))); c.stop(); const p = this.pos; yield* this.line(p, this.r.yaw, true, this.top * 0.6, 0.6, () => far(this.pos, p) > 0.15); }
    else { c.score('long'); yield* this.wait(1.6, () => !foe(this.load()[0])); c.stop(); } return this.load().length < had;
  }
  /** Blocks a second into this goal. */ private speed(g: Goal) { return wayTo(this.r.cfg, g)?.rate ?? 2; }
  /** Seconds for lining up with a goal and pushing `n` blocks in. */ private filling(g: Goal, n: number) { return 1.6 + n / this.speed(g); }
  /** Seconds for driving up to a loader and taking `n` blocks. */ private emptying(n: number) { return this.A!.load.tongue ? 1.6 + n * 0.2 : 1.3 + n * 0.5; }
  /** Where it starts to drag blocks out of an open half of a long goal. */ private sweep(g: Goal, end: 1 | -1): Pt | null { const l = sweepLine(this.r.cfg, g, end); return l && { x: l.x0 * IN - end * 0.28, y: l.y * IN + Math.sign(l.y * IN - g.y) * 0.127 }; }
  /** It arrives with its nose already pointing out of the goal, so it need not turn round beside it. A drag that moved nothing is not tried again at once. */
  private *rake(g: Goal, end: 1 | -1): Task { const p = this.sweep(g, end)!, open = () => this.tube(g, end).filter(b => b.s < g.half - CLOSED - 0.02).length, had = open(); if (!(yield* this.go(() => (this.near(p, 0.36) ? null : p), { tol: 0.09, back: (this.pos.x - p.x) * end > 0 }))) return false; yield* descore(this.r, this.slow, g.id, end); this.v = this.turnV = 0; if (open() < had) return true; this.shun.set(`goal${g.id}${end}`, this.time + 12); return true; }
  private dock(g: Goal, end: 1 | -1): Pt { const e = goalEnd(g, end), d = this.o.front + 0.24; return { x: e.x + e.dx * d, y: e.y + e.dy * d }; }
  private *into(g: Goal, end: 1 | -1, n: number): Task { const p = this.dock(g, end); if (far(this.pos, p) > 0.25 && !(yield* this.go(() => (this.near(p, 0.36) ? null : p), { tol: 0.09 }))) return false; const ok = yield* scoreIn(this.r, this.slow, g.id, end, n, 1.8 + (n / this.speed(g)) * 1.5); this.v = this.turnV = 0; return ok; }
  /** Where a block that lies against something can be taken from. */
  private from(p: Pt): Pt | null { let x = 0, y = 0; const near = HALF - 0.32; if (Math.abs(p.x) > near) x = -Math.sign(p.x); if (Math.abs(p.y) > near) y = -Math.sign(p.y); if (this.auton && this.s * p.x > -0.45) x = -this.s; if (!x && !y) for (const g of GOALS) { const c = Math.cos(g.a), s = Math.sin(g.a), u = clamp((p.x - g.x) * c + (p.y - g.y) * s, -g.half, g.half), qx = p.x - g.x - u * c, qy = p.y - g.y - u * s, d = Math.hypot(qx, qy); if (d < 0.45) { x += qx / d; y += qy / d; } } const n = Math.hypot(x, y); return n > 0.1 ? { x: x / n, y: y / n } : null; }
  private *pick(b: BlockBody): Task {
    const c = this.c!, spot = () => { const [x, y] = this.w.pos(b); return { x, y }; }, had = c.loaded().length, got = () => c.loaded().includes(b.body), lies = () => got() || (this.w.pos(b)[2] < 0.07 && offGoals(spot()) > 0.13 && !(this.auton && this.s * spot().x > -0.06)), n = this.from(spot()), f = this.o.front;
    const pre = () => { if (!lies() || got()) return null; const p = spot(), q = this.pos, d = far(p, q) || 1, u = n ?? { x: (q.x - p.x) / d, y: (q.y - p.y) / d }; return { x: p.x + u.x * (f + 0.17), y: p.y + u.y * (f + 0.17) }; };
    if (!(yield* this.go(pre, { tol: n ? 0.07 : 0.1, end: 0.3 }))) return false; const p = spot(), q = this.pos, yaw = Math.atan2(p.y - q.y, p.x - q.x); c.intake(true); yield* this.face(yaw, 0.06); const wall = Math.max(Math.abs(p.x), Math.abs(p.y)) > HALF - 0.32;
    yield* this.line(p, yaw, false, Math.min(1.2, this.top * 0.75), 1.6, () => got() || !lies() || far(this.pos, q) > far(p, q) + 0.02 || offGoals(this.pos) < Math.min(this.o.front + 0.06, offGoals(q) - 0.01), 0.5); if (!got()) yield* this.wait(0.35, got); if (wall) { const e = this.pos; yield* this.line(e, yaw, true, this.top * 0.6, 0.7, () => far(this.pos, e) > 0.15); } return c.loaded().length > had;
  }
  private *park(): Task { const x = -this.s * (HALF - PARK.deep - this.o.front - 0.2); if (!(yield* this.go(() => ({ x, y: 0 }), { tol: 0.1 }))) return false; this.fold(); if (yield* parkIn(this.r, this.at, this.me)) this.home = true; this.v = this.turnV = 0; return this.home; }
  /** It has ended up in a park zone. */
  private get trapped() { const [x, y, z] = this.r.pos; return z > 0.012 && (['red', 'blue'] as const).some(a => inPark(a, x, y, 0.05)); }
  /** Out over the barrier, straight along whichever way it stands: there is no room to turn in there. It takes a run each time it gets stuck, and tries the other way after a while. */
  private *leave(): Task {
    this.c?.park(true); const yaw = Math.round(this.r.yaw / (Math.PI / 2)) * (Math.PI / 2), out = -Math.sign(this.pos.x) * Math.cos(yaw), v = this.A?.load.tongue ? 1.9 : 1.2; let still = 0, was = this.pos, tries = 0, way = Math.abs(out) > 0.5 ? Math.sign(out) : -1;
    for (let t = 0; t < 9; t += 0.01) {
      const p = this.pos; if (!(['red', 'blue'] as const).some(a => inPark(a, p.x, p.y, 0.24))) return true; still = far(p, was) < 0.0008 ? still + 1 : 0; was = p;
      if (still > 12) { still = 0; if (++tries % 4 === 3) way = -way; for (let u = 0; u < 0.35; u += 0.01) { driveRobot(this.r, (-way * v) / IN, 0, clamp(turnTo(yaw - this.r.yaw) * -300, -120, 120)); yield; } t += 0.35; } driveRobot(this.r, (way * v) / IN, 0, clamp(turnTo(yaw - this.r.yaw) * -300, -120, 120)); yield;
    } return false;
  }
  /** Two feet away from the nearest opponent, forwards or backwards, whichever leads away. */
  private *letGo(): Task { const p = this.pos, q = this.others().filter(o => o.place.alliance !== this.me).sort((a, b) => far(p, { x: a.pos[0], y: a.pos[1] }) - far(p, { x: b.pos[0], y: b.pos[1] }))[0]; if (!q) return false; const way = (q.pos[0] - p.x) * Math.cos(this.r.yaw) + (q.pos[1] - p.y) * Math.sin(this.r.yaw) > 0 ? -1 : 1; this.still = 0; yield* this.line(p, this.r.yaw, way < 0, Math.min(1, this.top), 1.6, () => far(this.pos, p) > 0.65); return true; }
  private *off(way: number): Task { const n = (this.held = far(this.pos, this.heldAt) < 0.25 ? this.held + 1 : 0); this.heldAt = this.pos; if (n % 2) way = -way; // a block can lie under it: the other way next time, faster and with a twist. When it leans on its nose against a goal no wheel touches the floor: then the tongue lifts it and the wing lets go
    if (n || this.r.normal.every(q => q < 0.5)) { this.c?.tongue(true); this.c?.wing(true); }
    for (let t = 0; t < 1.2; t += 0.01) { if (t > 0.35 && Math.abs(this.r.mat[6]) < 0.03) break; if (Math.abs(t - 0.6) < 0.005) this.c?.tongue(false); driveRobot(this.r, (way * (n ? 1.6 : 0.9)) / IN, 0, n > 1 ? Math.sin(t * 9) * 150 * (n % 4 < 2 ? 1 : -1) : 0); yield; } this.v = this.turnV = 0; return true; }
  /** Where the opponents are and how many blocks each carries. */ private foes() { return this.others().filter(q => q.place.alliance !== this.me).map(q => ({ x: q.pos[0], y: q.pos[1], n: q.mechs.reduce((k, u) => k + (u.live?.loaded().length ?? 0), 0) })); }
  /** Everything it could do now. */
  private options(): Job[] {
    const l: Job[] = [], h = this.load(), left = this.left, C = this.c; if (!C) return l; const room = this.carry - h.length, reserve = this.auton ? 0.6 : this.parker() ? this.homing() : 0.5, fits = (t: number) => t < left - reserve, side = (x: number) => !this.auton || this.s * x < 0, tubes = this.w.tubes(this.m.aside), /** too late to score it in autonomous, but good to have when driver control begins */ early = (t: number) => this.auton && fits(t);
    // ---- goals ----
    const ends = GOALS.flatMap(g => ([1, -1] as const).flatMap(end => { const key = `goal${g.id}${end}`, p = this.dock(g, end); return (!g.long && !this.k.center) || !wayTo(this.r.cfg, g) || !side(p.x) ? [] : [{ g, end, key, p, before: this.tube(g, end), free: !this.taken(key) && !this.near(p, 0.4) }]; }));
    /** The best push of these blocks there: points, and how many of them. */
    const push = ({ g, before }: (typeof ends)[0], load: BlockColor[]): [number, number] => { const was = worth(g, before), foe = other(this.me), q = wayTo(this.r.cfg, g)!.order === 'last' ? [...load].reverse() : load; let best = 0, n = 0; for (let i = 1; i <= q.length; i++) { if (!this.k.plans && i < q.length && q[i] === this.mine) continue; const now = worth(g, pushed(g, before, q.slice(0, i))), v = this.k.plans ? now[this.me] - was[this.me] - this.k.deny * (now[foe] - was[foe]) : q.slice(0, i).filter(c => c === this.mine).length * 3 - q.slice(0, i).filter(c => c !== this.mine).length * 3; if (v > best) { best = v; n = i; } } return [best, n]; };
    /** Points a second when it first spends `t` seconds, ends at `p` carrying `load`, and then scores that. */
    const seen = new Map<string, [number, number][]>(), rate = (t: number, p: Pt, load: BlockColor[]) => { const k = load.join(''); let v = seen.get(k); if (!v) seen.set(k, (v = ends.map(e => push(e, load)))); let top = 0; ends.forEach((e, i) => { const [b, n] = v[i]; if (!n) return; const s = t + hop(p, e.p) / (this.top * 0.7) + 0.6 + this.filling(e.g, n); if (fits(s)) top = Math.max(top, (b / s) * (e.free ? 1 : 0.7)); }); return top; }, more = (n: number): BlockColor[] => [...h, ...Array<BlockColor>(n).fill(this.mine)], ahead = this.k.ahead;
    if (h.length) { const ours = h.filter(c => c === this.mine).length; for (const e of ends) {
      const { g, end, key, p } = e, [best, n] = push(e, h); if (!n || !e.free) continue; const t = this.eta(p) + this.filling(g, n), fill = ours >= this.carry - 1 || left < 22 ? 1 : 0.55 + 0.1 * ours; if (fits(t)) l.push({ key, say: `scoring in the ${g.name.toLowerCase()}`, value: best * (ahead ? 1 : fill), time: t, claims: [key], run: () => this.into(g, end, n) });
    } if (ours < h.length) l.push({ key: 'purge', say: "getting rid of the opponents' blocks", value: ahead ? 0.9 * 2.4 * rate(1.8, this.pos, h.filter(c => c === this.mine)) + (room < 2 ? 1.5 : 0) : (h.length - ours) * (room < 2 ? 2.2 : 1.1), time: 1.6, claims: [], run: () => this.purge() }); }
    // ---- the opponents' blocks in the open halves of the long goals ----
    // A pull takes about 15 points away whenever it happens. With blocks of its own on board it also counts what it can push into the emptied half right after.
    if (this.k.wing && !this.auton && this.A!.wing) for (const e of ends) {
      const { g, end, key, before } = e, p = g.long ? this.sweep(g, end) : null; if (!p || this.taken(key) || this.near(p, 0.4)) continue; const after = before.filter(b => b.s > g.half - CLOSED - 0.02), was = worth(g, before), now = worth(g, after), foe = other(this.me), v = now[this.me] - was[this.me] - this.k.deny * (now[foe] - was[foe]), t = this.eta(p) + DRAG; if (v <= 2) continue; let value = v * (this.foes().some(q => far(q, goalEnd(g, end)) < 1 && q.n > 2) ? 0.7 : 1), time = t; // less when one stands there ready to fill it again
      if (h.length) { const [b, n] = push({ ...e, before: after }, h), more = 1.2 + this.filling(g, n); if (n && fits(t + more) && (value + b) / (t + more + 0.8) > value / (t + 0.8)) { value += b; time += more; } }
      // Its park zone is worth 8 points. Pulling out more than that at the very end beats parking when there is no time for both.
      if (fits(t) || (v > 11 && t < left - 0.4)) l.push({ key, say: `dragging blocks out of the ${g.name.toLowerCase()}`, value: fits(t) ? value : value - 8, time, claims: [key], run: () => this.rake(g, end) });
    }
    // ---- loaders ----
    if (room > 0) for (const q of LOADERS) {
      const key = `loader${q.id}`, p = this.stage(q.id), t = tubes[q.id]; if (!side(q.x) || this.taken(key) || this.near(p, 0.4)) continue; let n = 0; while (n < t.length && t[n].color === this.mine) n++; const pure = n === t.length, stock = this.feeds(q.id) ? this.m.stock()[this.me].block : 0; if (pure) n += Math.min(stock, 5); n = Math.min(n, room); const time = this.eta(p) + this.emptying(n);
      if (n > 0) { if (fits(time + 4) || early(time)) l.push({ key, say: 'emptying a loader', value: ahead ? Math.max(early(time) ? 0.3 * n : 0, rate(time, p, more(n)) * (time + 0.8)) : 3 * n * (fits(time + 4) ? 0.62 : 0.1), time, claims: [key], run: () => this.fromLoader(q.id, n, 0) }); continue; }
      let foes = 0; while (foes < t.length && t[foes].color !== this.mine) foes++; if (!foes || h.length || foes > 5 || this.auton || !(this.k.loads || this.bare)) continue; const gain = Math.min(5, t.length - foes + (foes === t.length ? stock : 0)); if (gain && fits(time + 14)) l.push({ key, say: "clearing the opponents' blocks out of a loader", value: ahead ? rate(time + 7, p, Array<BlockColor>(gain).fill(this.mine)) * (time + 6.8) * (1 + stock * 0.04) : 3 * gain * 0.55 + stock * 0.8, time: time + 6, claims: [key], run: () => this.fromLoader(q.id, 0, foes) });
    }
    // ---- floor ----
    if (room > 0) { const lie = this.floor(); for (const q of lie) { const key = `block${q.b.i}`; if (this.taken(key) || this.near(q, 0.4)) continue; const mates = lie.filter(k => k !== q && far(k, q) < 0.35).length, t = this.eta(q) + (this.from(q) ? 1.2 : 0.7); if (fits(t + 3.5) || early(t)) l.push({ key, say: 'going for a block', value: !fits(t + 3.5) ? 0.3 : ahead ? Math.max(rate(t, q, more(1)), mates && room > 1 ? rate(t + 1.5 * Math.min(mates, room - 1), q, more(1 + Math.min(mates, room - 1))) : 0) * (t + 0.8) : 3 * 0.62 + Math.min(mates, room - 1) * 0.6, time: t, claims: [key], run: () => this.pick(q.b) }); } }
    return l.filter(j => !this.taken(j.key));
  }
  /** Seconds it needs to get into its park zone. */ private homing() { return this.eta({ x: -this.s * 1.1, y: 0 }) + (this.A?.load.tongue ? 4 : 5.5); }
  private parking(): Job { return { key: 'park', say: 'going to park', value: 8, time: 5, claims: ['park'], run: () => this.park() }; }
  /** One robot of an alliance fits into the zone: the one that is nearer, unless it cannot. */
  private parker() { if (!this.k.parks || this.auton || this.m.kind !== 'h2h' || (this.shun.get('park') ?? 0) > this.time) return false; const p = { x: -this.s * 1.2, y: 0 }, mates = this.others().filter(q => q.place.alliance === this.me && !q.tipped); return !this.taken('park') && !mates.some(q => inPark(this.me, q.pos[0], q.pos[1])) && !mates.some(q => far({ x: q.pos[0], y: q.pos[1] }, p) + 0.05 * (q.index < this.r.index ? 1 : 0) < far(this.pos, p) && this.claims.has(q.index)); }
  // ---------- 100 times a second ----------
  tick() {
    this.time += 0.01; if (this.r.tipped) { driveRobot(this.r, 0, 0, 0); this.say = 'tipped over'; this.task = null; this.claims.delete(this.r.index); return; } if (this.home) { driveRobot(this.r, 0, 0, 0); this.say = 'parked'; return; }
    if (this.job?.key !== 'park' && Math.round(this.time * 100) % 20 === 0 && this.left < PROTECTED && this.parker() && this.left < this.homing()) this.begin(this.parking());
    if (this.trapped && this.job?.key !== 'park' && this.job?.key !== 'leave') { const own = inPark(this.me, this.pos.x, this.pos.y, 0); if (own && this.left < 12 && !this.auton && this.m.kind === 'h2h') { this.finish(); this.home = this.k.parks; if (this.home) return; } this.begin({ key: 'leave', say: 'getting out of the park zone', value: 1, time: 3, claims: [], run: () => this.leave() }); }
    // The referee counts: away from the opponent it holds.
    if (this.job && !['park', 'leave', 'climb', 'let go'].includes(this.job.key) && this.m.warnings.some(q => q.robot === this.r.index && (q.rule === 'GG17' || q.rule === 'SG10'))) { this.shun.set(this.job.key, this.time + 6); this.begin({ key: 'let go', say: 'backing away from an opponent', value: 1, time: 1.5, claims: [], run: () => this.letGo() }); }
    // It climbs up on something, such as the plastic of a goal: at once back the way it came, before it falls over.
    if (Math.abs(this.r.mat[6]) > 0.16 && this.job && !['park', 'leave', 'climb'].includes(this.job.key)) { const way = this.v >= 0 ? -1 : 1, key = this.job.key; this.shun.set(key, this.time + 6); this.begin({ key: 'climb', say: 'backing off', value: 1, time: 1, claims: [], run: () => this.off(way) }); }
    if (this.task && this.time - this.began > 6 + 2.5 * this.job!.time) { this.shun.set(this.job!.key, this.time + 8); this.finish(); }
    if (!this.task) {
      if (this.rest > 0) { this.rest -= 0.01; this.halt(); return; } let best: Job | null = null, top = 0; for (const j of this.options()) { const v = (j.value / (j.time + 0.8)) * (1 + (this.rand() - 0.5) * 2 * this.k.fuzz); if (v > top) { top = v; best = j; } } if (!best && this.left < PROTECTED && this.parker()) best = this.parking(); if (!best) { if (this.say === 'waiting' && this.m.phase === 'driver') this.bare = true; this.say = 'waiting'; this.pilot.aim = null; this.rest = 0.2; this.claims.delete(this.r.index); this.halt(); return; } this.begin(best);
    }
    const n = this.task!.next(); if (!n.done) return; if (!n.value) this.shun.set(this.job!.key, this.time + 2.5 + this.rand() * 2); this.finish(); this.rest = this.k.think * (0.5 + this.rand());
  }
  private begin(j: Job) { this.fold(); this.job = j; this.task = j.run(); this.began = this.time; this.say = j.say; this.claims.set(this.r.index, j.claims); }
  private finish() { this.task = null; this.job = null; this.claims.delete(this.r.index); this.fold(); this.halt(); }
}
/** Metres from here to there, with something for going round the goals. */
function hop(p: Pt, to: Pt) { const d = far(p, to), n = Math.max(1, Math.ceil(d / 0.2)); let cut = 0; for (let i = 1; i < n; i++) if (offGoals({ x: p.x + ((to.x - p.x) * i) / n, y: p.y + ((to.y - p.y) * i) / n }) < 0.2) cut += 0.15; return d * 1.1 + Math.min(cut, 0.8); }
/** Distance from the nearest goal's middle line, metres. */
function offGoals(p: Pt) { let d = 9; for (const g of GOALS) { const c = Math.cos(g.a), s = Math.sin(g.a), u = clamp((p.x - g.x) * c + (p.y - g.y) * s, -g.half, g.half); d = Math.min(d, Math.hypot(p.x - g.x - u * c, p.y - g.y - u * s)); } return d; }
