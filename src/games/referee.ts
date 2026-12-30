// The part of a referee that every game needs: the list of offences, warnings that add up, how big a robot is, who touches
// whom, holding (5-count), tipping and leaving the field. A game extends it and judges its own rules in `judge`.
// The Override referee (src/core/referee.ts) is older and on its own; the fixed calls here are the same as there.
import { HALF, IN, type Alliance, type MatchKind, isSkills } from '../core/field.ts';
import { outline } from '../core/robot.ts';
import type { Phase } from '../core/match.ts';
import type { Disqualified, Severity, Verdict, Violation, Warning } from '../core/referee.ts';
import type { RobotSim, Sim } from '../core/sim.ts';

/** Judgement calls as numbers. Seconds unless noted. */
export const CALLS = { /** touches shorter than this never add up to a disqualification */ brief: 0.5, /** repeats of one rule that are still only warnings */ warnings: 3, /** two touches this close together are one incident */ gap: 1, /** the 5-count */ hold: 5, holdMajor: 10, holdAgain: 5, /** a robot that tips this soon after a hit was tipped by it */ blame: 1, /** metres per second towards it */ tipSpeed: 0.5 };
/** The rule numbers of one manual. */
export interface RuleNames { /** the whole robot left the field */ left: string; tipping: string; holding: string; /** seconds of holding that are allowed, when it is not the 5-count */ count?: number }
/** Who touches what right now. Bodies are numbers of the physics model; `kind` has their names. */
export interface Touch { kind: string[]; pairs: [number, number][]; /** by robot: other things than robots it touches */ things: Map<number, Set<number>>; /** by robot: robots it touches */ robots: Map<number, Set<number>>; /** by robot: which of its own bodies touch each thing */ parts: Map<string, Set<number>> }
interface Incident { v: Violation; start: number; last: number; counted: boolean; once: boolean }
interface Hold { count: number; a: number[]; b: number[]; ended: number; off: number; v: Violation | null }
export interface Judged { readonly sim: Sim; readonly kind: MatchKind; readonly phase: Phase; readonly elapsed: number; readonly endgame: boolean }
const FT2 = 24 * IN, far = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
export const other = (a: Alliance): Alliance => (a === 'red' ? 'blue' : 'red');
/** Which robot a body belongs to, or -1. */ export const robotOf = (name: string) => { const k = /^r(\d+)_/.exec(name); return k ? +k[1] : -1; };
/** Corners of a robot's chassis on the floor plan, metres. */
export function corners(r: RobotSim): [number, number][] { const o = outline(r.cfg), [x, y] = r.pos, c = Math.cos(r.yaw), s = Math.sin(r.yaw); return [[o.front, o.half], [o.front, -o.half], [o.tail, -o.half], [o.tail, o.half]].map(([u, v]) => [x + c * u - s * v, y + s * u + c * v]); }

export abstract class BaseReferee {
  violations: Violation[] = []; warnings: Warning[] = []; /** robots that are off for the rest of the match */ disabled = new Set<number>();
  private open = new Map<string, Incident>(); private tally = new Map<string, number>(); private clock = new Map<string, number>(); private holds = new Map<string, Hold>(); private wasTipped = new Set<number>(); private hits = new Map<number, { r: number; t: number; v: number }>(); private solids: number[][] | null = null;
  constructor(protected readonly m: Judged, private readonly rules: RuleNames) {}
  protected get skills() { return isSkills(this.m.kind); }
  protected get now() { return this.m.elapsed; }
  /** The rules of this game, ten times a second in autonomous and driver control. */ protected abstract judge(dt: number, t: Touch): void;
  /** Looks at the field in any phase, before `judge`. */ protected look(_dt: number, _t: Touch, _live: boolean): void {}
  /** Places where a robot cannot get past, for the holding rule: metres. */ protected walls(x: number, y: number): boolean { return Math.max(Math.abs(x), Math.abs(y)) > HALF - 0.02; }
  // ---------- offences ----------
  protected add(rule: string, r: RobotSim, text: string, severity: Severity = 'minor'): Violation {
    const phase = this.m.phase === 'auton' ? 'auton' as const : 'driver' as const, v: Violation = { t: this.now, rule, alliance: r.place.alliance, text, robot: r.index, severity: 'minor', phase, consequence: phase === 'auton' && !this.skills ? 'Loses the Autonomous Bonus and win point' : 'Warning' };
    this.violations.push(v); if (severity === 'major') this.major(v); return v;
  }
  protected major(v: Violation, why = '') { if (v.severity === 'major') return; v.severity = 'major'; v.consequence = this.m.kind === 'practice' ? 'Would be a disqualification in a match' : 'Disqualified'; if (why) v.text += why; }
  /** Counts a warning. The fourth for the same rule is Major. Autonomous ones only cost the bonus. */
  protected count(v: Violation) { if (v.phase === 'auton' && !this.skills) return; const k = v.rule + v.robot, n = (this.tally.get(k) ?? 0) + 1; this.tally.set(k, n); if (n > CALLS.warnings) this.major(v, `, after ${CALLS.warnings} warnings`); }
  /** An offence that lasts. Reported once until it has stopped for a second. */
  protected incident(rule: string, r: RobotSim, text: string, key = '', escalates = true): Violation {
    const k = `${rule}/${r.index}/${key}`, i = this.open.get(k); if (!i || this.now - i.last > CALLS.gap) { const v = this.add(rule, r, text); this.open.set(k, { v, start: this.now, last: this.now, counted: false, once: !escalates }); return v; }
    i.last = this.now; if (!i.counted && !i.once && this.now - i.start >= CALLS.brief) { i.counted = true; this.count(i.v); } return i.v;
  }
  /** Seconds something has gone on without a break. */
  protected lasts(key: string, on: boolean, dt: number) { const t = on ? (this.clock.get(key) ?? 0) + dt : 0; if (t) this.clock.set(key, t); else this.clock.delete(key); return t; }
  protected warn(rule: string, r: RobotSim, text: string, count: number, of: number) { this.warnings.push({ rule, robot: r.index, alliance: r.place.alliance, text, count, of }); }
  /** No offence of this alliance in autonomous, so it may have the bonus and the win point. */ clean(a: Alliance) { return !this.violations.some(v => v.phase === 'auton' && v.alliance === a); }
  // ---------- measuring ----------
  /** Average drive voltage as a direction on the field: where a robot is trying to go. */
  protected effort(r: RobotSim): [number, number] {
    let x = 0, y = 0; for (const w of r.wheelDefs) { const g = r.cfg.drive.groups[w.group], n = g.motors.length || 1, u = g.motors.reduce((a, d) => a + Math.sign(d.port) * (r.motors.get(Math.abs(d.port))?.volts ?? 0), 0) / n; x += w.ux * u; y += w.uy * u; }
    const c = Math.cos(r.yaw), s = Math.sin(r.yaw), k = Math.max(1, r.wheelDefs.length); return [(x * c - y * s) / k, (x * s + y * c) / k];
  }
  /** The opponent that is shoving this robot along, if it is not going that way by itself. Nobody can be forced into a penalty. */
  protected forcedBy(r: RobotSim, robots: Touch['robots']): RobotSim | null {
    const mine = this.effort(r); for (const k of robots.get(r.index) ?? []) { const q = this.m.sim.robots[k]; if (q.place.alliance === r.place.alliance) continue; const dx = r.pos[0] - q.pos[0], dy = r.pos[1] - q.pos[1], d = Math.hypot(dx, dy) || 1, his = this.effort(q); if ((his[0] * dx + his[1] * dy) / d > 2 && (mine[0] * dx + mine[1] * dy) / d < 1.5) return q; } return null;
  }
  /** Length and width in the robot's own directions, the lowest and the highest point over the floor, from every solid part as it is now. Metres. */
  size(robot: number): { long: number; wide: number; low: number; top: number } {
    const s = this.m.sim, M = s.model, D = s.data; if (!this.solids) { this.solids = s.robots.map(() => []); for (let g = 0; g < M.ngeom; g++) { const k = robotOf(s.bodyKind[M.geom_bodyid[g]]); if (k >= 0 && (M.geom_contype[g] || M.geom_conaffinity[g])) this.solids[k].push(g); } }
    const B = s.robots[robot].mat, lo = [9, 9], hi = [-9, -9]; let top = -9, low = 9; const box = M.geom_aabb, P = D.geom_xpos, R = D.geom_xmat;
    for (const g of this.solids[robot]) {
      const at = [0, 1, 2].map(i => P[g * 3 + i] + R[g * 9 + i * 3] * box[g * 6] + R[g * 9 + i * 3 + 1] * box[g * 6 + 1] + R[g * 9 + i * 3 + 2] * box[g * 6 + 2]), reach = (d: number[]) => [0, 1, 2].reduce((n, k) => n + Math.abs(d[0] * R[g * 9 + k] + d[1] * R[g * 9 + 3 + k] + d[2] * R[g * 9 + 6 + k]) * box[g * 6 + 3 + k], 0);
      for (const k of [0, 1]) { const d = [B[k], B[3 + k], B[6 + k]], c = d[0] * at[0] + d[1] * at[1] + d[2] * at[2], e = reach(d); lo[k] = Math.min(lo[k], c - e); hi[k] = Math.max(hi[k], c + e); } const e = reach([0, 0, 1]); top = Math.max(top, at[2] + e); low = Math.min(low, at[2] - e);
    }
    return { long: hi[0] - lo[0], wide: hi[1] - lo[1], low, top };
  }
  // ---------- the clock tick ----------
  watch(dt: number) {
    const m = this.m, s = m.sim, live = m.phase === 'auton' || m.phase === 'driver', t = this.touch(); this.warnings = []; this.look(dt, t, live); if (!live) return;
    for (const r of s.robots) {
      if (!this.disabled.has(r.index) && Math.min(...corners(r).map(q => Math.max(Math.abs(q[0]), Math.abs(q[1])))) > HALF + 0.05) { this.disabled.add(r.index); this.add(this.rules.left, r, 'The whole robot left the field').consequence = 'Switched off for the rest of the match'; }
      if (this.skills) continue; const [x, y] = r.pos;
      for (const k of t.robots.get(r.index) ?? []) { const q = s.robots[k]; if (q.place.alliance === r.place.alliance) continue; const dx = q.pos[0] - x, dy = q.pos[1] - y, d = Math.hypot(dx, dy) || 1, [ex, ey] = this.effort(r), v = (r.velocity[0] * dx + r.velocity[1] * dy) / d, h = this.hits.get(k); if ((ex * dx + ey * dy) / d > 2 && (!h || this.now - h.t > CALLS.blame || v > h.v)) this.hits.set(k, { r: r.index, t: this.now, v }); }
      if (m.phase === 'driver') this.holding(r, t, dt);
    }
    if (!this.skills) for (const r of s.robots) { if (!r.tipped) { this.wasTipped.delete(r.index); continue; } if (this.wasTipped.has(r.index)) continue; this.wasTipped.add(r.index); const h = this.hits.get(r.index); if (h && this.now - h.t < CALLS.blame && h.v > CALLS.tipSpeed) this.count(this.add(this.rules.tipping, s.robots[h.r], 'Tipped an opponent over')); }
    this.judge(dt, t);
  }
  /** Contacts of this moment. Sleeping pieces have none. */
  touch(): Touch {
    const s = this.m.sim, kind = s.bodyKind, t: Touch = { kind, pairs: s.contacts(), things: new Map(), robots: new Map(), parts: new Map() }, put = <K>(q: Map<K, Set<number>>, k: K, v: number) => { const x = q.get(k); if (x) x.add(v); else q.set(k, new Set([v])); };
    for (const [a, b] of t.pairs) for (const [u, o] of [[a, b], [b, a]]) { const r = robotOf(kind[u]); if (r < 0) continue; const q = robotOf(kind[o]); if (q < 0) { put(t.things, r, o); put(t.parts, `${r}:${o}`, u); } else if (q !== r) put(t.robots, r, q); } return t;
  }
  /** Pinned, trapped or lifted: a robot that drives but cannot get away because an opponent blocks it against something, or lifts it. */
  private holding(r: RobotSim, t: Touch, dt: number) {
    const s = this.m.sim, now = this.now, rule = this.rules.holding, most = this.rules.count ?? CALLS.hold;
    for (const q of s.robots) {
      if (q.place.alliance === r.place.alliance) continue; const key = `${r.index}>${q.index}`, touching = !!t.robots.get(r.index)?.has(q.index), [ex, ey] = this.effort(q), d = far(q.pos, r.pos) || 1, ux = (q.pos[0] - r.pos[0]) / d, uy = (q.pos[1] - r.pos[1]) / d;
      const behind = [0.3, 0.42].some(k => { const X = q.pos[0] + ux * k, Y = q.pos[1] + uy * k; return this.walls(X, Y) || s.robots.some(o => o !== q && o !== r && Math.hypot(o.pos[0] - X, o.pos[1] - Y) < 0.16); });
      const lifted = touching && !q.tipped && q.pos[2] > 0.03 && this.lifts(r, q, t), held = lifted || (touching && behind && !q.tipped && Math.hypot(ex, ey) > 2.5 && q.speed < 0.12); let h = this.holds.get(key);
      if (!h) { if (!held) continue; h = { count: 0, a: r.pos, b: q.pos, ended: -1, off: 0, v: null }; this.holds.set(key, h); }
      if (h.ended >= 0) { if (now - h.ended > CALLS.holdAgain) { this.holds.delete(key); continue; } if (!held) continue; h.ended = -1; h.a = r.pos; h.b = q.pos; h.off = 0; } // resumed too early: the old count goes on
      h.off = held ? 0 : h.off + dt; if (d > FT2 + 0.4 || far(h.a, r.pos) > FT2 || far(h.b, q.pos) > FT2 || h.off > 1) { h.ended = now; continue; }
      if (held) h.count += dt; if (h.count > most) { if (!h.v) { h.v = this.add(rule, r, `Held an opponent for more than ${most} seconds`); this.count(h.v); } if (h.count > CALLS.holdMajor) this.major(h.v, `, and kept on past ${CALLS.holdMajor}`); }
      else if (h.count > 0.8) this.warn(rule, r, 'Holding an opponent. Back away two feet', h.count, most);
    }
  }
  /** Whether robot `q`, off the floor, was lifted by `r`. A game where robots climb says no for those on the climbing structure. */
  protected lifts(_r: RobotSim, _q: RobotSim, _t: Touch): boolean { return true; }
  // ---------- the end ----------
  /** Who is disqualified and who won. Only the robot at fault is out; an alliance with nobody left has 0 points, as in a Qualification Match. Override it to settle what was match affecting first. */
  verdict(points: Record<Alliance, number>, bonus: Record<Alliance, number>): Verdict {
    const total = { red: points.red + bonus.red, blue: points.blue + bonus.blue }, dq: Disqualified[] = [], robots = this.m.sim.robots; if (this.m.kind !== 'practice') for (const v of this.violations) if (v.severity === 'major' && !dq.some(d => d.robot === v.robot)) dq.push({ robot: v.robot!, alliance: v.alliance, rule: v.rule, reason: v.text });
    const out = { red: dq.some(d => d.alliance === 'red'), blue: dq.some(d => d.alliance === 'blue') }; let winner: Alliance | null = total.red > total.blue ? 'red' : total.blue > total.red ? 'blue' : null;
    if (out.red && out.blue) winner = null; else if (out.red) winner = 'blue'; else if (out.blue) winner = 'red';
    for (const a of ['red', 'blue'] as const) if (out[a] && robots.filter(r => r.place.alliance === a).every(r => dq.some(d => d.robot === r.index))) total[a] = 0; if (this.skills) winner = null; return { ...total, winner, dq };
  }
  /** Whether an alliance only has its result (a win or a tie) because of `worth` points: the test for "match affecting" offences. */
  protected decided(a: Alliance, total: Record<Alliance, number>, worth: number) { const now = total[a] - total[other(a)]; return worth > 0 && now >= 0 && Math.sign(now - worth) < Math.sign(now); }
}
