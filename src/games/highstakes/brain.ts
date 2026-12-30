// The computer playing High Stakes. It only gives commands a driver could give; what it knows better is where everything lies.
// Every second or so it weighs all jobs it could do now by points per second: fetch a goal, take a ring, bring a goal into a
// corner, put a ring on a wall stake, spoil a goal of the opponents. In the closing seconds it climbs. Metres and radians, 0 = +x.
import { HALF, IN, type Alliance } from '../../core/field.ts';
import type { Level } from '../../core/ai.ts';
import { everywhere, route, type Pt } from '../../core/pilot.ts';
import { outline } from '../../core/robot.ts';
import { driveRobot, topSpeed } from '../../core/routine.ts';
import { steady } from '../../core/steady.ts';
import type { RobotSim } from '../../core/sim.ts';
import type { GameBrain } from '../game.ts';
import { other } from '../referee.ts';
import { CORNERS, MAX, POST, RUNG_T, colorOf, type Ring } from './field.ts';
import { ARM_GAP, partsOf } from './mechs.ts';
import type { HighMatch } from './match.ts';
import type { GoalBody, HighStakes, RingBody, Stake } from './world.ts';

type Task = Generator<void, boolean, void>;
interface Job { key: string; say: string; /** points it is worth */ value: number; /** seconds it takes */ time: number; /** bodies nobody of the same alliance should go for meanwhile */ claims: string[]; run(): Task }
interface Skill { /** share of top speed */ speed: number; /** seconds of thought between jobs */ think: number; /** how far off it lines up, metres (1 sigma) */ sloppy: number; /** how often it misjudges what is best */ fuzz: number; /** highest level it climbs to */ climb: number; /** goes for the goal on the Autonomous Line at once */ rush: boolean; /** stands in the way of opponents when it has nothing better to do */ block: boolean; corners: boolean; stakes: boolean; /** how much it cares about the opponents' goals */ deny: number }
export const HS_LEVELS: Record<Level, Skill> = {
  easy: { speed: 0.42, think: 1.3, sloppy: 0.02, fuzz: 0.5, climb: 1, rush: false, block: false, corners: false, stakes: false, deny: 0 }, medium: { speed: 0.54, think: 0.9, sloppy: 0.012, fuzz: 0.35, climb: 2, rush: false, block: false, corners: true, stakes: true, deny: 0 },
  hard: { speed: 0.78, think: 0.25, sloppy: 0.006, fuzz: 0.12, climb: 3, rush: true, block: true, corners: true, stakes: true, deny: 0.15 }, extreme: { speed: 1, think: 0, sloppy: 0, fuzz: 0, climb: 3, rush: true, block: true, corners: true, stakes: true, deny: 1 },
};
const D = Math.SQRT1_2, far = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y), turnTo = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** Distance of a point from the planes of the ladder's rungs, metres; negative inside. */ const offLadder = (p: Pt) => (Math.abs(p.x) + Math.abs(p.y) - POST) * D;
/** Seconds from the hooks taking hold to hanging at each level: with a winch of its own or the drive motors. */ const CLIMBING = [0, 1, 5.5, 10];
/** The Positive Corners are closed for the last 30 seconds (SG11); it is out of them a little before. */ const CLOSED = 31.5;
/** What every robot of a match is busy with. */ const plans = new WeakMap<HighMatch, Map<number, string[]>>();

/** Rings that lie on top of each other. */
interface Pile extends Pt { rings: RingBody[]; /** from the floor up */ colors: Ring[] }

export class HighBrain implements GameBrain {
  say = 'Waiting'; readonly pilot: { aim: Pt | null } = { aim: null }; private readonly w: HighStakes; private readonly k: Skill; private readonly me: Alliance; private readonly mine: Ring; /** towards the opponents, along x */ private readonly s: 1 | -1; private readonly parts: ReturnType<typeof partsOf>; private readonly o: ReturnType<typeof outline>; private readonly top: number; private readonly claims: Map<number, string[]>;
  private task: Task | null = null; private job: Job | null = null; private time = 0; private rest = 0; private v = 0; private turnV = 0; private still = 0; /** the way it last wanted to go: 1 ahead, -1 back */ private way = 1; private shun = new Map<string, number>(); private gulp = false; private shut = 0; private done = false;
  constructor(readonly r: RobotSim, readonly m: HighMatch, level: Level, private rand: () => number) {
    this.w = m.w; this.k = HS_LEVELS[level]; this.me = r.place.alliance; this.mine = colorOf(this.me); this.s = this.me === 'red' ? 1 : -1; this.parts = partsOf(r); this.o = outline(r.cfg); this.top = Math.min(1.9, topSpeed(r.cfg) * IN * 0.95) * this.k.speed; let c = plans.get(m); if (!c) plans.set(m, (c = new Map())); this.claims = c;
  }
  reset() { this.task = null; this.job = null; this.v = this.turnV = 0; this.gulp = false; this.done = false; this.claims.delete(this.r.index); this.shun.clear(); this.pilot.aim = null; }
  // ---------- what it sees ----------
  private get pos(): Pt { const [x, y] = this.r.pos; return { x, y }; }
  private get auton() { return this.m.phase === 'auton' && this.m.kind === 'h2h'; }
  private get left() { return this.m.clock; }
  private spot(body: number): Pt { const P = this.w.sim.data.xpos; return { x: P[body * 3], y: P[body * 3 + 1] }; }
  private get goal(): GoalBody | null { return this.w.goalOf(this.r.index); }
  private noise() { return (this.rand() + this.rand() + this.rand() - 1.5) * 1.6 * this.k.sloppy; }
  private others() { return this.r.sim.robots.filter(q => q !== this.r); }
  private taken(key: string) { if ((this.shun.get(key) ?? 0) > this.time) return true; for (const [i, l] of this.claims) if (i !== this.r.index && this.r.sim.robots[i].place.alliance === this.me && l.includes(key)) return true; return false; }
  private piles(): Pile[] {
    const P = this.w.sim.data.xpos, M = this.w.sim.data.xmat, l: Pile[] = []; for (const r of this.w.rings) { if (r.on || r.rest > 0 || this.m.aside.has(r.body) || Math.abs(M[r.body * 9 + 8]) < 0.75) continue; const p = this.spot(r.body); if (Math.max(Math.abs(p.x), Math.abs(p.y)) > HALF) continue; const q = l.find(k => far(k, p) < 0.07); if (q) q.rings.push(r); else l.push({ ...p, rings: [r], colors: [] }); }
    for (const q of l) { q.rings.sort((a, b) => P[a.body * 3 + 2] - P[b.body * 3 + 2]); q.colors = q.rings.map(r => r.color); } return l.filter(q => P[q.rings[0].body * 3 + 2] < 0.06);
  }
  /** What one more ring of its own on top of a stake is worth. */
  private gain(s: Stake) { const t = s.rings[s.rings.length - 1]; return t === undefined ? 3 : this.w.rings[t].color === this.mine ? 1 : 5; }
  /** Points of an alliance on a stake, corners aside. */
  private worth(s: Stake, a: Alliance) { const c = colorOf(a), l = s.rings.map(i => this.w.rings[i].color); return l.filter(q => q === c).length + (l.at(-1) === c ? 2 : 0); }
  /** Seconds to get somewhere, roughly. */
  private eta(to: Pt) { const p = this.pos, d = far(p, to), n = Math.max(1, Math.ceil(d / 0.15)); let cut = false; for (let i = 0; i <= n; i++) if (offLadder({ x: p.x + ((to.x - p.x) * i) / n, y: p.y + ((to.y - p.y) * i) / n }) < 0.2) cut = true; return (d * 1.15 + (cut ? 0.7 : 0)) / (this.top * 0.75) + 0.5; }
  // ---------- wheels ----------
  /** Speed ahead in m/s and turning to the left in rad/s, no harder than it stays on its wheels. */
  private drive(v: number, w: number) {
    const asked = v; if (Math.abs(v) > 0.05) this.way = Math.sign(v);
    if (this.auton) { const x = this.s * this.r.pos[0], ahead = this.s * v * Math.cos(this.r.yaw); if (ahead > 0 && x + ahead * 0.22 > -0.21) v = 0; } // SG7, whatever the plan was
    const tow = this.goal; if (tow && v) { const p = this.pos, t = this.spot(tow.body), c = Math.cos(this.r.yaw) * Math.sign(v), n = Math.sin(this.r.yaw) * Math.sign(v); for (const g of this.w.goals) { if (g === tow || g.by !== null) continue; const q = this.spot(g.body); if ((far(q, t) < 0.29 && (q.x - t.x) * c + (q.y - t.y) * n > 0.05) || (far(q, p) < 0.37 && (q.x - p.x) * c + (q.y - p.y) * n > 0.12)) v = 0; } } // SG6b
    const most = 5, dv = clamp(v - this.v, -most * 0.01, most * 0.01); this.v += dv * steady(this.r, dv * 100, 0); this.turnV += clamp(w - this.turnV, -0.4, 0.4);
    if (!v && Math.abs(asked) > 0.05 && Math.abs(w) < 1) this.still += 0.01; else if (Math.abs(v) > 0.12 && !this.shoved()) this.still = this.r.speed < 0.05 && Math.abs(this.r.velocity[2]) < 0.35 ? this.still + 0.01 : 0; if (Math.abs(v) <= 0.12 && Math.abs(w) > 1.5 && this.r.speed < 0.05 && Math.abs(this.r.velocity[2]) < 0.35) this.still += 0.02; driveRobot(this.r, this.v / IN, 0, (-this.turnV * 180) / Math.PI);
  }
  private halt() { this.drive(0, 0); }
  /** An opponent leans on it: waiting is better than wriggling. */ private shoved() { return false; }
  private aim(to: Pt, back: boolean, v: number, end = 0) {
    const p = this.pos, d = far(p, to), e = turnTo(Math.atan2(to.y - p.y, to.x - p.x) + (back ? Math.PI : 0) - this.r.yaw), f = Math.min(v, Math.sqrt(2 * 2.2 * d + end * end)) * (Math.abs(e) > 0.9 ? 0 : Math.cos(e) ** 5); this.drive(back ? -f : f, clamp(e * 7, -5.5, 5.5)); return e;
  }
  private *face(yaw: number, tol = 0.035): Task { for (let t = 0; t < 1.6; t += 0.01) { const e = turnTo(yaw - this.r.yaw); if (Math.abs(e) < tol && Math.abs(this.r.velocity[2]) < 0.5) return true; this.drive(0, clamp(Math.sign(e) * Math.min(Math.abs(e) * 7, Math.sqrt(2 * 16 * Math.abs(e))), -5.5, 5.5)); yield; } return Math.abs(turnTo(yaw - this.r.yaw)) < 0.12; }
  /** Straight on along a line through `through` in direction `yaw`, until `stop` says so or it stands still for `push` seconds. */
  private *line(through: Pt, yaw: number, back: boolean, v: number, most: number, stop: () => boolean, push = 0.35): Task {
    this.still = 0; for (let t = 0; t < most; t += 0.01) { if (stop()) return true; if (this.still > push) return false; const p = this.pos, off = -(p.x - through.x) * Math.sin(yaw) + (p.y - through.y) * Math.cos(yaw), lean = clamp(off * (back ? 2.5 : -2.5), -0.35, 0.35); this.drive(back ? -v : v, clamp(turnTo(yaw + lean - this.r.yaw) * 7, -3, 3)); yield; } return stop();
  }
  private *wait(sec: number, until?: () => boolean): Task { for (let t = 0; t < sec; t += 0.01) { if (until?.()) return true; this.halt(); yield; } return !until; }
  /** Out of whatever holds it: away from where it was going, with a twist. */
  private *loose(): Task { const v = -0.7 * this.way, w = (this.rand() < 0.5 ? -1 : 1) * (1 + this.rand() * 1.5); for (let t = 0; t < 0.4; t += 0.01) { this.drive(v, w); yield; } this.still = 0; return true; }
  /** Extra price of driving over a spot. */
  private price(to: Pt): (x: number, y: number) => number {
    const near: { x: number; y: number; hard: number; soft: number; p: number }[] = [], tow = this.goal, long = tow ? 0.06 : 0, late = this.left <= CLOSED + 1 && this.m.kind === 'h2h' && !this.auton, me = this.pos, W = this.w;
    for (const g of W.goals) { if (g.by !== null || this.m.aside.has(g.body)) continue; const p = this.spot(g.body), c = CORNERS.some(k => k.positive && Math.hypot(p.x - k.x * HALF, p.y - k.y * HALF) < 0.5); near.push({ ...p, hard: 0.34 + long * 1.3 + (late && c ? 0.1 : 0), soft: 0.46 + long * 2, p: 7 }); }
    for (const q of this.others()) { const [x, y] = q.pos, v = q.velocity, t = clamp(Math.hypot(x - me.x, y - me.y) / 2, 0, 0.4), up = W.hanging(q.index); near.push({ x: x + v[0] * t, y: y + v[1] * t, hard: up ? 0.5 : 0.42, soft: 0.62 + long, p: 6 }); if (W.goalOf(q.index)) { const g = this.spot(W.goalOf(q.index)!.body); near.push({ ...g, hard: 0.34, soft: 0.44, p: 5 }); } }
    for (const s of W.stakes) if (s.kind === 'alliance' && s.own !== this.me && this.m.kind === 'h2h') near.push({ x: s.x, y: s.y, hard: 0.36, soft: 0.5, p: 20 }); // SG10
    for (const q of this.piles()) if (far(q, to) > 0.1 && (q.colors.length > 1 || q.colors[0] !== this.mine)) near.push({ x: q.x, y: q.y, hard: 0, soft: 0.25, p: q.colors.length > 1 ? 4 : 1.2 });
    const edge = HALF - 0.23 - long, auton = this.auton;
    return (x, y) => {
      if (Math.hypot(x - to.x, y - to.y) < 0.1) return 0; let c = 0; if (Math.abs(x) > edge || Math.abs(y) > edge) c += 6; if (auton && this.s * x > -0.24) c += 60; const l = Math.abs((Math.abs(x) + Math.abs(y) - POST) * D), inside = Math.abs(x) + Math.abs(y) < POST; if (inside || l < 0.23) c += 45; else if (l < 0.34 + long) c += 6 * (1 - (l - 0.23) / (0.11 + long));
      for (const n of near) { const dx = x - n.x, dy = y - n.y; if (dx > n.soft || dx < -n.soft || dy > n.soft || dy < -n.soft) continue; const d = Math.hypot(dx, dy); if (d < n.hard) c += 40 * (1.2 - d / n.hard) + 12; else if (d < n.soft) c += n.p * (1 - (d - n.hard) / (n.soft - n.hard)); } return c;
    };
  }
  /** Drives somewhere round everything. `until` ends it early. */
  private *go(to: () => Pt | null, o: { tol?: number; most?: number; back?: boolean; end?: number; until?: () => boolean } = {}): Task {
    let way: Pt[] = [], at = -9, back = o.back, jams = 0, turned = 0; this.still = 0; const most = o.most ?? 9;
    for (let t = 0; t < most; t += 0.01) {
      if (o.until?.()) return true; const e = to(); if (!e) return false; const p = this.pos; this.pilot.aim = e; if (far(p, e) < (o.tol ?? 0.06)) return true;
      if (t - at > 0.2) { at = t; way = route(p, e, everywhere(this.price(e))); } while (way.length > 2 && far(p, way[1]) < 0.1) way.splice(1, 1); const n = way[1] ?? e, dir = Math.atan2(n.y - p.y, n.x - p.x), b = turnTo(dir - this.r.yaw);
      if (o.back === undefined && (back === undefined || (t - turned > 0.7 && Math.abs(turnTo(b + (back ? Math.PI : 0))) > 2))) { back = Math.abs(b) > Math.PI / 2 + (this.goal ? -0.1 : 0.1); turned = t; }
      const next = way[2], bend = next ? Math.abs(turnTo(Math.atan2(next.y - n.y, next.x - n.x) - dir)) : 0; this.aim(n, !!back, this.top, next ? this.top * Math.max(0.25, 1 - bend * 0.8) : o.end ?? 0);
      if (this.still > 0.45) { if (++jams > 3) return false; yield* this.loose(); at = -9; } yield;
    } return false;
  }
  // ---------- jobs ----------
  /** Backs onto a goal and clamps it. */
  private *fetch(g: GoalBody): Task {
    const free = () => g.by === null && this.w.upright(g), clampIt = this.parts.clamp!; if (clampIt.closed) clampIt.set(false); let pre: Pt & { yaw: number } | null = null, at = -9; const off = this.noise();
    const pick = () => { const c = this.spot(g.body), price = this.price({ x: 9, y: 9 }); let low = Infinity; for (let i = 0; i < 24; i++) { const a = (i * Math.PI) / 12, reach = -this.o.tail + 0.31, q = { x: c.x + reach * Math.cos(a), y: c.y + reach * Math.sin(a), yaw: a }, mid = { x: c.x + 0.42 * Math.cos(a), y: c.y + 0.42 * Math.sin(a) }; if (Math.max(Math.abs(q.x), Math.abs(q.y)) > HALF - 0.23 || offLadder(q) < 0.24 || offLadder(mid) < 0.2 || (this.auton && this.s * q.x > -0.26)) continue; const cost = far(this.pos, q) + Math.min(9, price(q.x, q.y)) * 0.15 + (pre && Math.abs(turnTo(a - pre.yaw)) > 0.3 ? 0.35 : 0); if (cost < low) { low = cost; pre = q; } } return pre; };
    if (!(yield* this.go(() => { if (!free()) return null; if (this.time - at > 0.4) { at = this.time; pick(); } return pre; }, { tol: 0.09, end: 0.2 }))) return false; if (!pre) return false;
    const c = this.spot(g.body), q = this.pos, yaw = Math.atan2(q.y - c.y, q.x - c.x) + off * 3; yield* this.face(yaw); let shutAt = -1;
    const ok = yield* this.line(c, yaw, true, Math.min(0.6, this.top * 0.6), 2.2, () => { if (!free()) return true; if (shutAt < 0 && clampIt.inMouth() === g && far(this.pos, this.spot(g.body)) < -this.o.tail + 0.14) { clampIt.set(true); shutAt = this.time; } return shutAt >= 0 && this.time - shutAt > 0.35; }, 0.8); void ok;
    if (this.goal === g) return true; clampIt.set(false); yield* this.go(() => ({ x: this.pos.x, y: this.pos.y }), { most: 0.05 }); return false;
  }
  private count() { return (this.parts.hooks ? this.parts.hooks.rings.length : 0) + (this.parts.arm?.ring ? 1 : 0); }
  /** Walls, or in autonomous the line, that a pile lies against: the way back from it. */
  private from(p: Pt): Pt | null { let x = 0, y = 0; const near = HALF - 0.33; if (Math.abs(p.x) > near) x = -Math.sign(p.x); if (Math.abs(p.y) > near) y = -Math.sign(p.y); if (this.auton && this.s * p.x > -0.42) x = -this.s; if (!x && !y && offLadder(p) < 0.45) { x = Math.sign(p.x) || 1; y = Math.sign(p.y) || 1; } const n = Math.hypot(x, y); return n ? { x: x / n, y: y / n } : null; }
  /** Takes the rings of a pile that are worth having. */
  private *take(pile: Pile): Task {
    const ring = pile.rings[0], lies = () => !ring.on && !(this.auton && this.s * this.spot(ring.body).x > 0.02), n = this.from(pile), off = this.noise() * 2; let got = false; const mine = () => { const had = ring.on && 'robot' in ring.on && ring.on.robot === this.r.index; got ||= !!had; return got || !lies(); };
    const f = this.o.front; if (n) {
      const pre = () => { if (!lies()) return null; const p = this.spot(ring.body); return { x: p.x + n.x * (f + 0.36), y: p.y + n.y * (f + 0.36) }; }; if (!(yield* this.go(pre, { tol: 0.08 }))) return false; const p = this.spot(ring.body), q = this.pos, yaw = Math.atan2(p.y - q.y, p.x - q.x) + off; yield* this.face(yaw); this.gulp = true; let last = 0, had = this.count(), seen = pile.rings.length; const here = this.time, wanted = () => pile.rings.some(r => !r.on && r.color === this.mine) && (this.count() < 2 || !!this.goal);
      yield* this.line(p, yaw, false, Math.min(0.7, this.top * 0.8), 4.5, () => { mine(); const c = this.count(); if (c !== had) { had = c; last = this.time; } const s = pile.rings.filter(r => !r.on).length; if (s !== seen) { seen = s; last = this.time; } return (got && !wanted()) || this.time - Math.max(last, here + 0.6) > 1.3; }, 9);
      this.gulp = false; const c = this.pos; yield* this.line(c, yaw, true, this.top * 0.7, 0.8, () => far(this.pos, c) > 0.28); return got;
    }
    yield* this.go(() => { if (!lies()) return null; const p = this.spot(ring.body); this.gulp = far(this.pos, p) < f + 0.32; return { x: p.x + off, y: p.y - off }; }, { back: false, tol: f + 0.01, end: this.top * 0.6, until: mine, most: 6 }); mine(); if (!got) yield* this.wait(0.15, mine); this.gulp = false; return got;
  }
  /** Backs a goal into a corner and leaves it there. */
  private *corner(k: number): Task {
    const c = CORNERS[k], g = this.goal, tip = { x: c.x * HALF, y: c.y * HALF }, out = { x: -c.x * D, y: -c.y * D }, yaw = Math.atan2(out.y, out.x); if (!g) return false; const ok = () => this.goal === g && !(c.positive && this.left < CLOSED && this.m.kind === 'h2h');
    if (!(yield* this.go(() => (ok() ? { x: tip.x + out.x * 0.98, y: tip.y + out.y * 0.98 } : null), { tol: 0.1 }))) return false; yield* this.face(yaw); yield* this.line(tip, yaw, true, Math.min(0.75, this.top * 0.7), 2.5, () => !ok() || this.w.reach(g, c) > 0.07, 0.3); if (!ok()) return false; const inside = this.w.reach(g, c) > 0.004;
    if (!inside) this.shun.set(`corner${k}`, this.time + 12); this.parts.clamp!.set(false); yield* this.wait(0.12); const p = this.pos; yield* this.line(p, yaw, false, this.top * 0.8, 1.2, () => far(this.pos, p) > 0.42); return inside;
  }
  private *leave(): Task { const g = this.goal; if (g) this.shun.set('mogo' + g.i, this.time + 20); const p = this.pos, yaw = this.r.yaw; this.parts.clamp!.set(false); yield* this.wait(0.12); yield* this.line(p, yaw, false, this.top * 0.8, 1, () => far(this.pos, p) > 0.4); return true; }
  /** Puts a held ring on a wall stake with the arm. */
  private *hang(s: Stake): Task {
    const arm = this.parts.arm!, low = s.kind === 'alliance', n = { x: s.x ? -Math.sign(s.x) : 0, y: s.x ? 0 : -Math.sign(s.y) }, yaw = Math.atan2(-n.y, -n.x), end = this.o.front + (low ? ARM_GAP.low : ARM_GAP.high) * IN, fit = () => this.w.room(s); arm.to(arm.ring ? arm.pose : 'load'); const e = this.noise(), ways = { x: s.x + n.x * (end + 0.3) + (n.x ? 0 : e), y: s.y + n.y * (end + 0.3) + (n.x ? e : 0) };
    if (!(yield* this.go(() => (fit() ? ways : null), { tol: 0.05 }))) { arm.to('rest'); return false; } if (!arm.ring) yield* this.wait(1.6, () => !!arm.ring); if (!arm.ring) { arm.to('rest'); return false; } yield* this.face(yaw, 0.025); arm.to(low ? 'low' : 'high'); yield* this.wait(0.7); const ring = arm.ring; if (!ring) { arm.to('rest'); return false; } const on = () => !!ring.on && 'stake' in ring.on && ring.on.stake === s.i;
    const gap = () => Math.abs(n.x ? this.pos.x - s.x : this.pos.y - s.y); yield* this.line(s, yaw, false, 0.32, 2.2, () => on() || gap() < end + 0.003, 0.4); yield* this.wait(0.9, on); const got = on(), p = this.pos; yield* this.line(p, yaw, true, this.top * 0.6, 1, () => far(this.pos, p) > 0.25); arm.to('rest'); return got;
  }
  /** The two or four sides of the ladder: the middle of each, seen from outside. */
  private sides() { return ([[1, 1], [1, -1], [-1, 1], [-1, -1]] as const).filter(([x]) => !this.auton || x === -this.s).map(([x, y]) => ({ x: x * D, y: y * D, name: `side${x}${y}` })).filter(q => !this.taken(q.name) && ![...this.claims].some(([i, l]) => i !== this.r.index && l.includes(q.name)) && this.others().every(r => { const [x, y] = r.pos; return Math.hypot(x - q.x * 0.65, y - q.y * 0.65) > (this.w.hanging(r.index) ? 0.45 : 0.3); })); }
  private at(q: Pt, more: number): Pt { const d = POST * D + RUNG_T + this.o.front + more; return { x: q.x * d, y: q.y * d }; }
  private *climb(q: Pt, level: number): Task {
    const hooks = this.parts.climb!, yaw = Math.atan2(-q.y, -q.x); if (this.goal) { this.parts.clamp!.set(false); yield* this.wait(0.12); const p = this.pos; yield* this.line(p, this.r.yaw, false, this.top * 0.8, 0.7, () => far(this.pos, p) > 0.2); } if (!(yield* this.go(() => this.at(q, 0.24), { tol: 0.07 }))) return false; this.parts.arm?.to('rest'); yield* this.face(yaw); yield* this.line({ x: 0, y: 0 }, yaw, false, 0.45, 1.6, () => !!hooks.near() && far(this.pos, { x: 0, y: 0 }) < far(this.at(q, 0.05), { x: 0, y: 0 }), 0.25);
    hooks.go(level); if (!hooks.at) return false; this.done = true; while (hooks.at) { driveRobot(this.r, 0, 0, 0); this.v = this.turnV = 0; yield; } this.done = false; return false;
  }
  /** Drives up to the ladder and stays in touch with it, for the win point. */
  private *touch(q: Pt): Task { const yaw = Math.atan2(-q.y, -q.x); if (!(yield* this.go(() => this.at(q, 0.16), { tol: 0.07 }))) return false; yield* this.face(yaw, 0.08); yield* this.line({ x: 0, y: 0 }, yaw, false, 0.4, 1.6, () => false, 0.2); for (;;) { this.drive(0.1, 0); this.still = 0; yield; } }
  /** Nothing left to score: a goal of its own is kept away from the opponents, otherwise it drives where rings may turn up. */
  private *roam(): Task {
    const P = Array.from({ length: 12 }, (_, i) => { const a = (i * Math.PI) / 6 + this.rand() * 0.3; return { x: 1.12 * Math.cos(a), y: 1.12 * Math.sin(a) }; }).filter(p => far(p, this.pos) > 0.3 && !(this.auton && this.s * p.x > -0.45)), foes = this.others().filter(q => q.place.alliance !== this.me), room = (p: Pt) => Math.min(2, ...foes.map(q => Math.hypot(p.x - q.pos[0], p.y - q.pos[1]))), best = P.map(p => ({ p, v: room(p) * (this.goal ? 2 : 0.7) - far(p, this.pos) * 0.4 + this.rand() * 0.4 })).sort((a, b) => b.v - a.v)[0]; if (!best) return false;
    const was = this.time; yield* this.go(() => best.p, { tol: 0.15, most: 2.5, until: () => this.time - was > 1.2 && this.options().length > 0 }); yield* this.wait(0.4 + this.rand() * 0.5); return true;
  }
  /** Turns until the ring of the other colour that waits on the hooks can be thrown out into the field. */
  private *toss(): Task { const H = this.parts.hooks!, bad = () => { const q = H.rings[0]; return !!q && q.r.color !== this.mine; }; for (let t = 0; t < 2.5 && bad(); t += 0.01) { const over = this.overWall(); this.drive(0, over ? 3 : 0); yield; } return !bad(); }
  /** Stands between an opponent and where it wants to go, without pinning it. `at` gives the place, null when it is over. */
  private *block(at: () => Pt | null): Task { const t0 = this.time; yield* this.go(() => (this.time - t0 < 3.5 ? at() : null), { tol: 0.1, most: 3.5 }); yield* this.wait(1.2, () => { const p = at(); return !p || far(p, this.pos) > 0.3; }); return true; }
  /** Things to do against the opponents, worth little: only for when nothing scores. */
  private against(l: Job[]) {
    if (!this.k.block || this.auton || this.m.kind !== 'h2h') return; const W = this.w, placed = W.placed(), left = this.left, tip = (k: number, d: number) => ({ x: CORNERS[k].x * (HALF - d * D), y: CORNERS[k].y * (HALF - d * D) });
    CORNERS.forEach((c, k) => { const g = placed[k], key = 'guard' + k; if (!c.positive || g === null || left < CLOSED || this.taken(key)) return; const s = W.stakes[g]; if (this.worth(s, this.me) - this.worth(s, other(this.me)) < 4) return; const p = tip(k, 0.95); l.push({ key, say: 'Guarding a goal in the corner', value: 1.3, time: 4 + this.eta(p) * 0.5, claims: [key], run: () => this.block(() => (this.left > CLOSED ? p : null)) }); });
    for (const q of this.others()) { const g = W.goalOf(q.index), key = 'block' + q.index; if (q.place.alliance === this.me || !g || q.tipped || W.hanging(q.index) || this.taken(key) || left < CLOSED || this.worth(W.stakes[g.i], q.place.alliance) < 4) continue;
      const at = () => { if (W.goalOf(q.index) !== g || this.left < CLOSED) return null; const [x, y] = q.pos, to = CORNERS.map((c, k) => ({ c, k })).filter(({ c, k }) => c.positive && W.placed()[k] === null).map(({ k }) => tip(k, 0.6)).sort((a, b) => far(a, { x, y }) - far(b, { x, y }))[0]; if (!to) return null; const d = far(to, { x, y }); return d < 0.7 ? to : { x: x + ((to.x - x) * 0.62) / d, y: y + ((to.y - y) * 0.62) / d }; }; const p = at(); if (p) l.push({ key, say: 'Blocking an opponent', value: 1.4, time: 4 + this.eta(p) * 0.5, claims: [key], run: () => this.block(at) }); }
  }
  /** Everything it could do now. */
  private options(): Job[] {
    const W = this.w, l: Job[] = [], g = this.goal, st = g && W.stakes[g.i], room = !!st && W.room(st), H = this.parts.hooks, held = H ? H.rings.filter(q => q.r.color === this.mine).length : 0, ownRing = held > 0 || !!this.parts.arm?.ring, piles = this.piles(), left = this.left, h2h = this.m.kind === 'h2h', limit = this.auton ? 1.5 : 2.5;
    const near = (p: Pt) => this.others().some(q => far(p, { x: q.pos[0], y: q.pos[1] }) < 0.45), locked = (p: Pt) => h2h && !this.auton && left - this.eta(p) - 4 < CLOSED && CORNERS.some(c => c.positive && Math.hypot(p.x - c.x * HALF, p.y - c.y * HALF) < 0.62), side = (p: Pt, by: number) => !this.auton || this.s * p.x < by, rush = (p: Pt) => this.auton && this.k.rush && Math.abs(p.x) < 0.12 && this.others().every(q => q.place.alliance !== this.me || !!W.goalOf(q.index) || far(p, this.pos) < Math.hypot(p.x - q.pos[0], p.y - q.pos[1]));
    if (this.parts.clamp && !g) for (const q of W.goals) {
      const p = this.spot(q.body), s = W.stakes[q.i], key = 'mogo' + q.i; if (q.by !== null || !W.upright(q) || this.m.aside.has(q.body) || this.taken(key) || locked(p) || !(side(p, -0.3) || rush(p)) || near(p) || Math.max(Math.abs(p.x), Math.abs(p.y)) > HALF) continue; const own = this.worth(s, this.me), foe = this.worth(s, other(this.me)), c = CORNERS.find(k => W.placed()[CORNERS.indexOf(k)] === q.i), full = !W.room(s); if (c?.positive && own >= foe) continue; if (full && (foe <= own || !this.k.deny || !(c?.positive || (h2h && !this.auton && this.openNegative(piles) && left > this.eta(p) + 12)))) continue; if (c && !c.positive && foe >= own) continue;
      if (foe > own && !this.k.deny && foe > 3) continue; const value = (rush(p) && this.left > 11 ? 5 : 0) + 3.5 + (MAX.goal - s.rings.length) * 0.4 + (ownRing ? this.gain(s) : 0) + (c?.positive ? (foe - own) * this.k.deny : 0) + (c && !c.positive ? 2 * (own - foe) : 0); l.push({ key, say: foe > own ? "Taking an opponent's goal" : 'Fetching a goal', value, time: this.eta(p) + 1.6, claims: [key], run: () => this.fetch(q) });
    }
    if (H && this.count() < 2) for (const q of piles) {
      const first = q.colors.indexOf(this.mine), sorts = this.sorts(), key = 'ring' + q.rings[0].i; if (first < 0 || (first > 0 && !sorts) || this.taken(key) || !side(q, -0.03) || near(q) || offLadder(q) < 0.12 || locked(q)) continue; const wall = this.from(q); if (this.auton && !this.k.rush && wall && Math.max(Math.abs(q.x), Math.abs(q.y)) > HALF - 0.2) continue;
      if (!room && (held || (g && !st))) continue; const v = room ? (held ? 1 : this.gain(st!)) * 1.4 : g ? 0.6 : 1.6, extra = q.colors.filter(k => k === this.mine).length - 1 + piles.filter(k => k !== q && k.colors[0] === this.mine && far(k, q) < 0.7).length * 0.5; l.push({ key, say: 'Going for a ring', value: v + extra * (room ? 0.7 : 0.2), time: this.eta(q) + (wall ? 1.7 : 0.4) + first * 0.9 + extra * 0.3, claims: q.rings.map(r => 'ring' + r.i), run: () => this.take(q) });
    }
    if (g && st && h2h && !this.auton && this.k.corners) { const own = this.worth(st, this.me), foe = this.worth(st, other(this.me)), placed = W.placed(), fill = st.rings.length >= 5 || left < 50 || !piles.some(q => q.colors.includes(this.mine)) ? 1 : 0.3; CORNERS.forEach((c, k) => {
      const key = `corner${k}`, tip = { x: c.x * HALF, y: c.y * HALF }, value = c.positive ? own - foe : this.k.deny * 1.5 * (foe - own), t = this.eta({ x: tip.x * 0.7, y: tip.y * 0.7 }) + 2.6; if (value < 2 || placed[k] !== null || this.taken(key) || near({ x: tip.x * 0.85, y: tip.y * 0.85 }) || piles.some(q => far(q, tip) < 0.3 && q.rings.length > 1) || piles.filter(q => far(q, tip) < 0.3).length > 1 || (c.positive && left - t < CLOSED)) return; l.push({ key, say: `Bringing a goal to the ${c.positive ? 'Positive' : 'Negative'} Corner`, value: value * fill, time: t, claims: [key], run: () => this.corner(k) });
    });
      // A pile of rings keeps goals out of a corner. Take it away first, even when half of it is no use.
      const open = CORNERS.some((c, k) => c.positive && placed[k] === null && !piles.some(p => p.rings.length > 1 && Math.hypot(p.x - c.x * HALF, p.y - c.y * HALF) < 0.3)), home = CORNERS.map((c, k) => ({ c, k, d: far(this.pos, { x: c.x * HALF, y: c.y * HALF }) })).filter(q => q.c.positive && placed[q.k] === null && !this.taken(`clear${q.k}`)).sort((a, b) => a.d - b.d)[0]?.k; if (room && !open && this.sorts() && left > CLOSED + 8) CORNERS.forEach((c, k) => { if (k !== home || this.taken(`corner${k}`)) return; const tip = { x: c.x * HALF, y: c.y * HALF }, q = piles.find(p => far(p, tip) < 0.3 && p.rings.length > 1); if (!q || this.taken('ring' + q.rings[0].i) || this.count() > 1) return; const n = q.colors.filter(x => x === this.mine).length; if (st.rings.length + n > MAX.goal) return; l.push({ key: 'ring' + q.rings[0].i, say: 'Clearing a corner', value: 2 + st.rings.length * 0.4 + n * 1.4, time: this.eta({ x: tip.x * 0.7, y: tip.y * 0.7 }) + 2 + q.rings.length * 0.8, claims: [`clear${k}`, ...q.rings.map(r => 'ring' + r.i)], run: () => this.take(q) }); }); }
    if (g && st && !this.auton && !room) l.push({ key: 'leave', say: 'Leaving a goal', value: W.goals.some(q => q !== g && q.by === null && W.room(W.stakes[q.i]) && !this.taken('mogo' + q.i) && !locked(this.spot(q.body))) && piles.some(q => q.colors.includes(this.mine)) && left > 22 ? 2.2 : 0.25, time: 1, claims: [], run: () => this.leave() });
    if (this.parts.arm && this.k.stakes) for (const s of W.stakes) { // a wall stake; whatever lies in front of the own one has to go first
      if (s.kind !== 'alliance' || s.own !== this.me || !W.room(s) || (this.auton && !this.k.rush)) continue; const q = piles.find(p => Math.abs(p.y - s.y) < 0.2 && Math.abs(p.x - s.x) < 0.38); if (q && this.sorts() && !held && !this.taken('ring' + q.rings[0].i) && !near(q)) l.push({ key: 'ring' + q.rings[0].i, say: 'Clearing the way to its wall stake', value: 2.2, time: this.eta(q) + 1.2, claims: q.rings.map(r => 'ring' + r.i), run: () => this.take(q) }); }
    if (this.parts.arm && this.k.stakes && (this.parts.arm.ring || (held && (this.auton ? this.k.rush : !room)))) for (const s of W.stakes) { if ((s.kind !== 'neutral' && !(s.kind === 'alliance' && s.own === this.me)) || (this.auton && s.kind !== 'alliance') || (s.kind === 'alliance' && piles.some(p => Math.abs(p.y - s.y) < 0.2 && Math.abs(p.x - s.x) < 0.38)) || !W.room(s) || this.taken('stake' + s.i) || near(s)) continue; const p = { x: s.x * 0.75, y: s.y * 0.75 }; l.push({ key: 'stake' + s.i, say: 'Going to a wall stake', value: this.gain(s), time: this.eta(p) + 3, claims: ['stake' + s.i], run: () => this.hang(s) }); }
    if (H?.rings[0] && H.rings[0].r.color !== this.mine && this.overWall()) l.push({ key: 'toss', say: 'Throwing a ring out', value: 5, time: 0.8, claims: [], run: () => this.toss() });
    this.against(l); return l.filter(j => !this.taken(j.key) && (j.time < left - limit || !this.m.clock || this.m.kind === 'practice'));
  }
  /** A Negative Corner that a goal could still go into. */ private openNegative(piles: Pile[]) { const placed = this.w.placed(); return CORNERS.some((c, k) => !c.positive && placed[k] === null && !this.taken(`corner${k}`) && !piles.some(q => Math.hypot(q.x - c.x * HALF, q.y - c.y * HALF) < 0.3)); }
  private sorts() { return (this.r.cfg.mechs ?? []).some(m => m.type === 'highstakes:hooks' && (m.set.sort ?? 0) > 0); }
  /** The end is near: up the ladder, or in autonomous up to it. */
  private closing(): Job | null {
    const left = this.left; if (this.m.kind === 'practice') return null; const l = this.sides().map(q => ({ q, t: this.eta(this.at(q, 0.24)) })).sort((a, b) => a.t - b.t)[0]; if (!l) return null;
    if (this.auton) { const mates = this.others().filter(r => r.place.alliance === this.me).some(r => { const [x, y] = r.pos; return Math.hypot(x, y) < Math.hypot(this.pos.x, this.pos.y) - 0.02 && !r.tipped; }); return !mates && left < l.t + 1.9 ? { key: l.q.name, say: 'Touching the ladder', value: 9, time: l.t, claims: [l.q.name], run: () => this.touch(l.q) } : null; }
    const top = Math.min(this.k.climb, this.parts.climb?.most ?? 0); for (let n = top; n > 0; n--) if (left > l.t + 1.6 + CLIMBING[n]) return left < l.t + 5.5 + CLIMBING[top] ? { key: l.q.name, say: 'Climbing the ladder', value: 12, time: 12, claims: [l.q.name], run: () => this.climb(l.q, n) } : null; return null;
  }
  // ---------- 100 times a second ----------
  tick() {
    this.time += 0.01; if (this.r.tipped) { driveRobot(this.r, 0, 0, 0); this.say = 'Tipped over'; this.task = null; this.claims.delete(this.r.index); return; }
    this.rollers(); if (!this.done && !/ladder/.test(this.job?.say ?? '') && Math.round(this.time * 100) % 25 === 0) { const c = this.closing(); if (c) this.begin(c); }
    if (!this.task) { if (this.rest > 0) { this.rest -= 0.01; this.halt(); return; } let best: Job | null = null, top = 0; for (const j of this.options()) { const v = (j.value / (j.time + 0.8)) * (1 + (this.rand() - 0.5) * 2 * this.k.fuzz); if (v > top) { top = v; best = j; } } if (!best && !this.auton) best = { key: 'roam', say: this.goal ? 'Keeping a goal away from the opponents' : 'Looking for something to do', value: 0, time: 1, claims: [], run: () => this.roam() }; if (!best) { this.say = 'Waiting'; this.pilot.aim = null; this.rest = 0.2; this.claims.delete(this.r.index); this.halt(); return; } this.begin(best); }
    const n = this.task!.next(); if (!n.done) return; this.gulp = false; const j = this.job; if (j && !n.value) this.shun.set(j.key, this.time + 4 + this.rand() * 2); this.task = null; this.job = null; this.claims.delete(this.r.index); this.rest = this.k.think * (0.5 + this.rand()); if (n.value === false) this.halt();
  }
  private begin(j: Job) { this.gulp = false; this.job = j; this.task = j.run(); this.say = j.say; this.claims.set(this.r.index, j.claims); }
  /** The next thing to come over the top is thrown to the back and left. From here it would leave the field (SG4). */
  private overWall() { const H = this.parts.hooks!, q = H.rings[0]; if (!q || q.r.color === this.mine || q.s < H.path.wait - 0.12) return false; const p = this.pos, c = Math.cos(this.r.yaw), s = Math.sin(this.r.yaw), u = this.o.tail - 0.4, v = 0.62; return Math.max(Math.abs(p.x + u * c - v * s), Math.abs(p.y + u * s + v * c)) > HALF - 0.1; }
  /** The hooks run while there is a ring to take, or one on the way to a stake. */
  private rollers() {
    const H = this.parts.hooks; if (!H) return; const g = this.goal, room = !!g && this.w.room(this.w.stakes[g.i]), arm = this.parts.arm, lead = H.rings[0]; if (this.shut > 0) this.shut -= 0.01; const full = this.count() > 1 && !!arm?.ring, on = (this.gulp && !full) || (!!lead && (room || !!arm?.ready || lead.s < H.path.wait - 0.06)); if (on) this.shut = 0.25; H.run((on || this.shut > 0) && !(full && !room) && !this.overWall() ? 100 : 0);
  }
}

