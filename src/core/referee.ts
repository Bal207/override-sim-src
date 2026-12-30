// The referee: watches a match on the physics and judges it by the Override manual, v2.2,
// with the official answers at events.vex.com/V5RC/2026-2027/QA ("Q&A" and a number below). A human referee has to judge intent; here every such call is one fixed rule, written next to it.
// Minor = a warning. Major = that robot is disqualified (Appendix C). Whether a Minor was Match Affecting is settled at the end.
import { AUTON_HALF, CUP_H, GOALS, HALF, IN, LOADERS, LOADER_BORE, MIDFIELD_R, PIN_H, inMidfield, isSkills, quadAlliance, type Alliance, type Quadrant } from './field.ts';
import type { Match } from './match.ts';
import type { Score, ScoreInput } from './scoring.ts';
import type { RobotSim } from './sim.ts';

export type Severity = 'minor' | 'major';
export interface Violation {
  t: number; rule: string; alliance: Alliance; /** what happened, in plain words */ text: string;
  /** index of the robot at fault */ robot?: number; severity?: Severity; /** what it costs, in plain words */ consequence?: string; phase?: 'auton' | 'driver';
}
/** Something that is not an offence yet. `count` of `of` seconds have passed. */
export interface Warning { rule: string; robot: number; alliance: Alliance; text: string; count: number; of: number }
export interface Disqualified { robot: number; alliance: Alliance; rule: string; reason: string }
export interface Verdict { red: number; blue: number; winner: Alliance | null; dq: Disqualified[] }

/** Every judgement call as a number. Seconds unless noted. */
export const LIMITS = {
  /** touches shorter than this are a warning but never add up to a disqualification */ brief: 0.5,
  /** repeats of one rule by one robot in one match that are still only warnings; the next is Major */ warnings: 3,
  /** two touches this close together are one incident */ gap: 1,
  /** SG6: time to let go of an extra piece */ excess: 1, /** SG13: "momentarily" in the other side's Load Zone, and egregious */ zone: 3, zoneMajor: 10,
  /** GG17: a legal hold, and one that is clearly deliberate */ hold: 3, holdMajor: 8, /** GG17: a count goes on when resumed within this */ holdAgain: 5,
  /** GG9, GG14: closed round something it may not hold. The referee warns first, and letting go at once is no offence */ grab: 1.5, /** SG7: pushing an opponent on its own side */ autonPush: 1,
  /** a stack that falls this soon after a touch fell because of it */ blame: 1, /** SG10: pieces lost this close together are one interaction */ interaction: 2,
  /** SG4: a piece that leaves the field this soon after a robot touched it was sent there by that robot */ thrown: 3, /** SG4 forbids doing it on purpose. This many by one robot pass as accidents */ strays: 2, /** Q&A 3250: a piece counts as placed once it has stood on its goal this long, left alone. Before that it was a failed try, not a removal */ attempt: 1, /** GG14: a robot tipping this soon after a hit, metres per second towards it */ tipSpeed: 0.5,
};
/** Outer edge of the tape around the Midfield. The tape belongs to neither side (Q&A 3332). */ const TAPE_R = MIDFIELD_R + 0.0145;
const FT2 = 24 * IN, ZONE_X = 1.495, ZONE_Y = 1.167, other = (a: Alliance): Alliance => (a === 'red' ? 'blue' : 'red'), ROOT = Math.SQRT1_2;
/** Points a robot's side must not owe to pieces it took off neutral goals (SG10): 10 a pin, 50 together from four pins on. */
export const removalValue = (pins: number) => (pins >= 4 ? 50 : 10 * pins);
interface Placed { /** it really was placed: it started there, or was left standing */ sure: boolean; /** seconds it has stood untouched */ rest: number; goal: number; p: number[]; since: number; free: number; settled: boolean; by: number | null; pin: boolean; late: boolean; excess: boolean; /** when it left the goal, and who had touched it just before */ gone?: number; hit?: number | null; stir?: { r: number; t: number } }
interface Incident { v: Violation; start: number; last: number; counted: boolean; once: boolean }
interface Hold { count: number; a: number[]; b: number[]; ended: number; off: number; v: Violation | null }

export class Referee {
  violations: Violation[] = []; warnings: Warning[] = [];
  /** Robots that left the field (S4). They stay off for the rest of the match. */ disabled = new Set<number>();
  private open = new Map<string, Incident>(); private tally = new Map<string, number>(); private placed = new Map<number, Placed>(); private touched = new Map<number, { r: number; t: number }>();
  private onGoal = GOALS.map(() => ({ r: -1, t: -9 })); private takes: { v: Violation; robot: number; goal: number; t: number; pins: number }[] = []; private clock = new Map<string, number>(); private holds = new Map<string, Hold>();
  private line = new Set<number>(); private wasTipped = new Set<number>(); private hits = new Map<number, { r: number; t: number; v: number }>(); private bad = new Map<number, { pins: Set<number>; rule: string; v: Violation }[]>(); private excess = new Set<number>();
  constructor(private m: Match) {
    const s = m.sim; for (const o of [...s.pins, ...s.cups]) { const [x, y] = s.state(o).p; if (Math.abs(x + y) * ROOT < AUTON_HALF + 0.1 && !m.sim.outOfField(o)) this.line.add(o.body); } // SG7b: they belong to neither side
  }
  private get skills() { return isSkills(this.m.kind); }
  private get now() { return this.m.elapsed; }
  /** Average drive voltage as a direction on the field: where a robot is trying to go. */
  private effort(r: RobotSim): [number, number] {
    let x = 0, y = 0; for (const w of r.wheelDefs) { const g = r.cfg.drive.groups[w.group], n = g.motors.length || 1, u = g.motors.reduce((a, d) => a + Math.sign(d.port) * (r.motors.get(Math.abs(d.port))?.volts ?? 0), 0) / n; x += w.ux * u; y += w.uy * u; }
    const c = Math.cos(r.yaw), s = Math.sin(r.yaw), k = Math.max(1, r.wheelDefs.length); return [(x * c - y * s) / k, (x * s + y * c) / k];
  }
  /** GG16: the opponent that is shoving this robot along, if it is not going that way by itself. */
  private forcedBy(r: RobotSim, touching: Map<number, Set<number>>): RobotSim | null {
    const mine = this.effort(r); for (const k of touching.get(r.index) ?? []) { const q = this.m.sim.robots[k]; if (q.place.alliance === r.place.alliance) continue; const dx = r.pos[0] - q.pos[0], dy = r.pos[1] - q.pos[1], d = Math.hypot(dx, dy) || 1, his = this.effort(q); if ((his[0] * dx + his[1] * dy) / d > 2 && (mine[0] * dx + mine[1] * dy) / d < 1.5) return q; } return null;
  }
  private add(rule: string, r: RobotSim, text: string, severity: Severity = 'minor'): Violation {
    const phase = this.m.phase === 'auton' ? 'auton' as const : 'driver' as const, v: Violation = { t: this.now, rule, alliance: r.place.alliance, text, robot: r.index, severity: 'minor', phase, consequence: phase === 'auton' && !this.skills ? 'Loses the Autonomous Bonus and win point' : 'Warning' };
    this.violations.push(v); if (severity === 'major') this.major(v); return v;
  }
  private major(v: Violation, why = '') { v.severity = 'major'; v.consequence = this.m.kind === 'practice' ? 'Would be a disqualification in a match' : 'Disqualified'; if (why) v.text += why; }
  /** Counts a warning. The fourth for the same rule is Major. Autonomous ones only cost the bonus (GG13 note 1). */
  private count(v: Violation) { if (v.phase === 'auton' && !this.skills) return; const k = v.rule + v.robot, n = (this.tally.get(k) ?? 0) + 1; this.tally.set(k, n); if (n > LIMITS.warnings && v.severity !== 'major') this.major(v, `, after ${LIMITS.warnings} warnings`); }
  /** An offence that lasts. Reported once until it has stopped for a second. */
  private incident(rule: string, r: RobotSim, text: string, key = '', escalates = true) {
    const k = `${rule}/${r.index}/${key}`, i = this.open.get(k); if (!i || this.now - i.last > LIMITS.gap) { const v = this.add(rule, r, text); this.open.set(k, { v, start: this.now, last: this.now, counted: false, once: !escalates }); return v; }
    i.last = this.now; if (!i.counted && !i.once && this.now - i.start >= LIMITS.brief) { i.counted = true; this.count(i.v); } return i.v;
  }
  /** How far a pin or cup reaches from its middle towards the Autonomous Line. While any of it is over the line it is on neither side. */
  private span(b: number) { const M = this.m.sim.data.xmat, k = b * 9, d = Math.min(1, Math.abs(M[k + 2] + M[k + 5]) * ROOT), pin = this.m.sim.bodyKind[b].startsWith('pin'); return (pin ? PIN_H : CUP_H) / 2 * d + (pin ? 0.02 : 0.0375) * Math.sqrt(1 - d * d); }
  private parts: number[][] | null = null;
  /** Length and width in the robot's own directions, and the highest point over the floor, from every solid part as it is now. */
  private size(robot: number): [number, number, number] {
    const s = this.m.sim, M = s.model, D = s.data; if (!this.parts) { this.parts = s.robots.map(() => []); for (let g = 0; g < M.ngeom; g++) { const k = /^r(\d+)_/.exec(s.bodyKind[M.geom_bodyid[g]]); if (k && (M.geom_contype[g] || M.geom_conaffinity[g])) this.parts[+k[1]].push(g); } }
    const B = s.robots[robot].mat, lo = [9, 9], hi = [-9, -9]; let top = 0; const box = M.geom_aabb, P = D.geom_xpos, R = D.geom_xmat;
    for (const g of this.parts[robot]) {
      const at = [0, 1, 2].map(i => P[g * 3 + i] + R[g * 9 + i * 3] * box[g * 6] + R[g * 9 + i * 3 + 1] * box[g * 6 + 1] + R[g * 9 + i * 3 + 2] * box[g * 6 + 2]), reach = (d: number[]) => [0, 1, 2].reduce((n, k) => n + Math.abs(d[0] * R[g * 9 + k] + d[1] * R[g * 9 + 3 + k] + d[2] * R[g * 9 + 6 + k]) * box[g * 6 + 3 + k], 0);
      for (const k of [0, 1]) { const d = [B[k], B[3 + k], B[6 + k]], c = d[0] * at[0] + d[1] * at[1] + d[2] * at[2], e = reach(d); lo[k] = Math.min(lo[k], c - e); hi[k] = Math.max(hi[k], c + e); } top = Math.max(top, at[2] + reach([0, 0, 1]));
    }
    return [hi[0] - lo[0], hi[1] - lo[1], top];
  }
  /** Seconds something has gone on without a break. */
  private lasts(key: string, on: boolean, dt: number) { const t = on ? (this.clock.get(key) ?? 0) + dt : 0; if (t) this.clock.set(key, t); else this.clock.delete(key); return t; }
  private warn(rule: string, r: RobotSim, text: string, count: number, of: number) { this.warnings.push({ rule, robot: r.index, alliance: r.place.alliance, text, count, of }); }

  /** Call every `dt` seconds of match time. */
  watch(dt: number) {
    const m = this.m, s = m.sim, kind = s.bodyKind, now = this.now, live = m.phase === 'auton' || m.phase === 'driver', auton = m.phase === 'auton', skills = this.skills, contacts = s.contacts(); this.warnings = [];
    // ---------- who touches what ----------
    const robotOf = (b: number) => { const k = /^r(\d+)_/.exec(kind[b]); return k ? +k[1] : -1; }, isObj = (b: number) => /^(pin|cup)\d/.test(kind[b]), solid = (b: number) => kind[b] === 'world' || kind[b] === '' || /^(goal|loader)/.test(kind[b]);
    const near = new Map<number, Set<number>>(), direct = new Map<number, Set<number>>(), fingers = new Map<string, Set<string>>(), based = new Set<number>(), robots = new Map<number, Set<number>>(), onRobot = new Map<number, Set<number>>(), put = <K, V>(q: Map<K, Set<V>>, k: K, v: V) => { const x = q.get(k); if (x) x.add(v); else q.set(k, new Set([v])); };
    for (const [a, b] of contacts) for (const [u, o] of [[a, b], [b, a]]) {
      const r = robotOf(u); if (r >= 0) { const q = robotOf(o); if (q >= 0) { if (q !== r) put(robots, r, q); } else put(direct, r, o); if (isObj(o)) put(onRobot, o, r); if (/finger|^r\d+_m\d+_r\d+$/.test(kind[u]) && q !== r) put(fingers, `${r}:${q >= 0 ? 'r' + q : o}`, kind[u]); }
      else if (isObj(u)) { if (isObj(o)) put(near, u, o); else if (solid(o)) based.add(u); }
    }
    // Both sides of one claw, or rollers on both sides of one intake (even = left or top, odd = right or bottom). They must press towards each other: a shut claw that only pushes something with both tips does not hold it.
    let push: Map<string, number[][]> | null = null; const dirs = (part: string, o: number | string) => { if (!push) { push = new Map(); for (const [a, b, d] of s.presses()) for (const [u, v, n] of [[a, b, d], [b, a, d.map(x => -x)]] as [number, number, number[]][]) if (/^r/.test(kind[u])) { const q = robotOf(v), k = `${kind[u]}:${q >= 0 ? 'r' + q : v}`; push.set(k, [...(push.get(k) ?? []), n]); } } return push.get(`${part}:${o}`) ?? []; };
    const pinched = (r: number, what: number | string) => {
      const sides = new Map<string, { L?: number[][]; R?: number[][] }>();
      for (const n of fingers.get(`${r}:${what}`) ?? []) { const f = /^(.*)finger([LR])/.exec(n), w = /^(r\d+_m\d+_)r(\d+)$/.exec(n), id = f?.[1] ?? w?.[1]; if (!id) continue; const e = sides.get(id) ?? {}; const side = f ? (f[2] as 'L' | 'R') : +w![2] % 2 ? 'R' : 'L'; e[side] = [...(e[side] ?? []), ...dirs(n, what)]; sides.set(id, e); }
      return [...sides.values()].some(({ L, R }) => L && R && (!L.length || !R.length || L.some(a => R.some(b => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] < -0.3))));
    }, closed = (r: RobotSim) => r.clawClosed || r.mechs.some(k => k.gripping), gripped = new Set<number>(); for (const [o, rs] of onRobot) for (const r of rs) if (pinched(r, o)) gripped.add(o);
    // A resting piece sleeps and has no contacts, so its height decides: the lowest point within 6 mm of the floor.
    for (const o of [...s.pins, ...s.cups]) { const { p, axis } = s.state(o), k = kind[o.body].startsWith('pin') ? PIN_H / 2 : CUP_H / 2, z = Math.abs(axis[2]); if (p[2] - k * z - 0.0375 * Math.sqrt(Math.max(0, 1 - z * z)) < 0.006 || this.placed.get(o.body)?.settled) based.add(o.body); }
    // What rests on the ground, straight or through other pieces. A gripped piece does not pass that on.
    const queue = [...based]; while (queue.length) { const u = queue.pop()!; if (gripped.has(u)) continue; for (const o of near.get(u) ?? []) if (!based.has(o)) { based.add(o); queue.push(o); } }
    const holds = s.robots.map(r => { const mine = new Set<number>(); for (const o of direct.get(r.index) ?? []) if (isObj(o) && (pinched(r.index, o) || !based.has(o))) mine.add(o); const q = [...mine]; while (q.length) for (const o of near.get(q.pop()!) ?? []) if (!mine.has(o) && !based.has(o)) { mine.add(o); q.push(o); } for (const [o, k] of s.carried) if (k === r.index) mine.add(o); return mine; });
    // GG18: a held piece counts as part of the robot.
    const touch = s.robots.map(r => { const t = new Set(direct.get(r.index)); for (const o of holds[r.index]) for (const q of near.get(o) ?? []) if (!holds[r.index].has(q)) t.add(q); return t; });
    if (live) for (const [a, b] of contacts) for (const [u, o] of [[a, b], [b, a]]) if (isObj(u) && !isObj(o) && robotOf(o) < 0) for (const r of s.robots) if (holds[r.index].has(u)) touch[r.index].add(o);
    for (const r of s.robots) for (const o of touch[r.index]) if (isObj(o)) this.touched.set(o, { r: r.index, t: now });
    this.goals(touch, holds, robots, live);
    if (!live) return;

    this.excess.clear();
    for (const r of s.robots) {
      const i = r.index, a = r.place.alliance, side = a === 'red' ? 1 : -1, [x, y] = r.pos, c = Math.cos(r.yaw), n = Math.sin(r.yaw), pushed = this.forcedBy(r, robots), pts = m.corners(r);
      if (Math.min(...pts.map(q => Math.max(Math.abs(q[0]), Math.abs(q[1])))) > HALF + 0.05) { if (!this.disabled.has(i)) { this.disabled.add(i); this.add('S4', r, 'The whole robot left the field').consequence = 'Switched off for the rest of the match'; } }
      // SG2, SG3: size. Swinging or broken parts are Minor and do not add up to more.
      const [long, wide, top] = this.size(i), big = Math.max(long, wide); if (big > 24.05 * IN) this.incident('SG2', r, `Reaches ${(big / IN).toFixed(1)} inches. The limit is 24`, '', false);
      if (top > 50 * IN) this.incident('SG3', r, 'Taller than 50 inches', '', false);
      // SG6: one pin and one cup
      const mine = [...holds[i]].filter(o => { const q = this.placed.get(o); return !q?.settled || q.gone !== undefined; }), pins = mine.filter(q => kind[q].startsWith('pin')).length, cups = mine.length - pins, /* a piece still on its goal is held by the goal */ t = this.lasts('SG6' + i, pins > 1 || cups > 1, dt);
      if (t > 0.25) { const what = pins > 1 ? `${pins} pins` : `${cups} cups`; if (t > LIMITS.excess) { this.excess.add(i); this.incident('SG6', r, `Holding ${what}. One pin and one cup is the limit`); } else this.warn('SG6', r, `Holding ${what}. Let one go`, t, LIMITS.excess); }
      const grips = this.lasts('GG9' + i, closed(r) && [...touch[i]].some(b => /^(goal|loader|sleeve|toggle)/.test(kind[b]) && pinched(i, b)), dt), foe = s.robots.find(q => q.place.alliance !== a && closed(r) && pinched(i, 'r' + q.index) && !(closed(q) && pinched(q.index, 'r' + i))), /* two claws caught in each other: neither holds the other */ grabs = this.lasts('GG14' + i, !!foe, dt);
      for (const [rule, t, text, hint] of [['GG9', grips, 'Holding on to a part of the field', 'Let go of the field'], ['GG14', grabs, 'Holding on to an opponent', 'Let go of the opponent']] as const) if (t > LIMITS.grab) this.incident(rule, r, text); else if (t > 0.3) this.warn(rule, r, hint, t, LIMITS.grab);
      if (skills) continue; // RSC2: in Skills a robot may go anywhere and use every goal
      for (const b of touch[i]) if (!pushed && kind[b].startsWith('goal')) { const g = GOALS[+kind[b].slice(4)]; if (g.color === other(a)) this.incident('SG9', r, "Touched the opponent's Alliance Goal", String(g.id)); }
      if (!pushed) for (const b of touch[i]) { const q = this.placed.get(b); if (q?.settled && GOALS[q.goal].color === other(a)) this.incident('SG9', r, "Touched a stack on the opponent's Alliance Goal", String(q.goal)); }
      const loader = LOADERS.findIndex(l => l.alliance !== a && [...(direct.get(i) ?? [])].some(b => { if (!isObj(b)) return false; const p = s.data.xpos, X = p[b * 3], Y = p[b * 3 + 1]; return Math.hypot(X - Math.sign(l.x) * (HALF - LOADER_BORE), Y - l.y) < 0.045; }));
      if (loader >= 0 && !pushed) this.incident('SG11', r, "Took from the opponent's loader", String(loader));

      if (auton) {
        const over = (X: number, Y: number, more = 0) => side * (X + Y) * ROOT > AUTON_HALF + more && Math.abs(X) + Math.abs(Y) > TAPE_R, across = r.wheelDefs.some(w => over(x + c * w.x - n * w.y, y + n * w.x + c * w.y)); if (pushed) continue;
        if (across) this.incident('SG7', r, 'Crossed the Autonomous Line: a wheel was on the other side');
        for (const b of touch[i]) { const k = kind[b], X = s.data.xpos[b * 3], Y = s.data.xpos[b * 3 + 1]; if (isObj(b) ? !this.line.has(b) && !holds.some(h => h.has(b)) && based.has(b) && over(X, Y, this.span(b)) : /^toggle/.test(k) ? quadAlliance(k.slice(6) as Quadrant) !== a : /^goal[1-8]/.test(k) ? quadAlliance(GOALS[+k.slice(4)].quad as Quadrant) !== a : false) this.incident('SG7', r, `Touched ${isObj(b) ? `a ${k.startsWith('pin') ? 'pin' : 'cup'} lying` : /^goal/.test(k) ? 'a goal' : 'a toggle'} on the opponent's side in autonomous`); }
        const rammed = across && [...(robots.get(i) ?? [])].some(k => { const q = s.robots[k], [ex, ey] = this.effort(r), dx = q.pos[0] - x, dy = q.pos[1] - y; return q.place.alliance !== a && !inMidfield(q.pos[0], q.pos[1]) && (ex * dx + ey * dy) / (Math.hypot(dx, dy) || 1) > 2; });
        const p = this.lasts('SG7p' + i, rammed, dt); if (p > LIMITS.autonPush) { const v = this.incident('SG7', r, 'Crossed the Autonomous Line: a wheel was on the other side'); if (v.severity !== 'major') this.major(v, " and kept pushing an opponent on its own side"); } continue;
      }
      // ---------- driver control only ----------
      const inZone = (q: [number, number][], own: Alliance) => q.some(([X, Y]) => (own === 'red' ? -X : X) > ZONE_X && Math.abs(Y) > ZONE_Y), z = this.lasts('SG13' + i, !pushed && inZone(pts, other(a)), dt);
      if (z > LIMITS.zone) { const v = this.incident('SG13', r, "Stayed in the opponent's Load Zone", 'stay'); if (z > LIMITS.zoneMajor && v.severity !== 'major') this.major(v, ` for more than ${LIMITS.zoneMajor} seconds`); } else if (z > 1) this.warn('SG13', r, "Leave the opponent's Load Zone", z, LIMITS.zone);
      for (const k of robots.get(i) ?? []) { const q = s.robots[k], [ex, ey] = this.effort(r); if (q.place.alliance !== a && !pushed && (Math.hypot(ex, ey) > 1 || r.speed > 0.1) && inZone(m.corners(q), q.place.alliance)) this.incident('SG13', r, 'Hit a robot in its own Load Zone', 'hit'); }
      for (const k of robots.get(i) ?? []) { const q = s.robots[k]; if (q.place.alliance === a) continue; const dx = q.pos[0] - x, dy = q.pos[1] - y, d = Math.hypot(dx, dy) || 1, [ex, ey] = this.effort(r), v = (r.velocity[0] * dx + r.velocity[1] * dy) / d, h = this.hits.get(k); if ((ex * dx + ey * dy) / d > 2 && (!h || now - h.t > LIMITS.blame || v > h.v)) this.hits.set(k, { r: i, t: now, v }); }
      this.holding(r, robots, dt);
    }
    for (const r of s.robots) { // GG14: tipped by an opponent. Around the Midfield at the end that is part of the game (SG12).
      if (!r.tipped) { this.wasTipped.delete(r.index); continue; } if (this.wasTipped.has(r.index)) continue; this.wasTipped.add(r.index); const h = this.hits.get(r.index);
      if (h && now - h.t < LIMITS.blame && h.v > LIMITS.tipSpeed && !(m.endgame && Math.hypot(r.pos[0], r.pos[1]) < 1)) this.count(this.add('GG14', s.robots[h.r], 'Tipped an opponent over'));
    }
  }
  /** GG17. A robot is held when it drives but cannot get away because an opponent blocks it against something, or lifts it. */
  private holding(r: RobotSim, robots: Map<number, Set<number>>, dt: number) {
    const s = this.m.sim, now = this.now, far = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1]);
    for (const q of s.robots) {
      if (q.place.alliance === r.place.alliance) continue; const key = `${r.index}>${q.index}`, touching = !!robots.get(r.index)?.has(q.index), [ex, ey] = this.effort(q), d = far(q.pos, r.pos) || 1, ux = (q.pos[0] - r.pos[0]) / d, uy = (q.pos[1] - r.pos[1]) / d;
      const behind = [0.3, 0.42].some(t => { const X = q.pos[0] + ux * t, Y = q.pos[1] + uy * t; return Math.max(Math.abs(X), Math.abs(Y)) > HALF - 0.02 || GOALS.some(g => !s.bare && Math.hypot(g.x - X, g.y - Y) < 0.12) || s.robots.some(o => o !== q && o !== r && Math.hypot(o.pos[0] - X, o.pos[1] - Y) < 0.16); });
      const lifted = touching && !q.tipped && q.pos[2] > 0.03, held = lifted || (touching && behind && !q.tipped && Math.hypot(ex, ey) > 2.5 && q.speed < 0.12); let h = this.holds.get(key);
      if (!h) { if (!held) continue; h = { count: 0, a: r.pos, b: q.pos, ended: -1, off: 0, v: null }; this.holds.set(key, h); }
      if (h.ended >= 0) { if (now - h.ended > LIMITS.holdAgain) { this.holds.delete(key); continue; } if (!held) continue; h.ended = -1; h.a = r.pos; h.b = q.pos; h.off = 0; } // resumed too early: the old count goes on
      h.off = held ? 0 : h.off + dt; if (d > FT2 + 0.4 || far(h.a, r.pos) > FT2 || far(h.b, q.pos) > FT2 || h.off > 1) { h.ended = now; continue; }
      if (held) h.count += dt; if (h.count > LIMITS.hold) { if (!h.v) { h.v = this.add('GG17', r, `Held an opponent for more than ${LIMITS.hold} seconds`); this.count(h.v); } if (h.count > LIMITS.holdMajor && h.v.severity !== 'major') this.major(h.v, `, and kept on past ${LIMITS.holdMajor}`); }
      else if (h.count > 0.8) this.warn('GG17', r, 'Holding an opponent. Back away two feet', h.count, LIMITS.hold);
    }
  }
  /** Pieces that go on and come off goals: SG4, SG9, SG10 and SG12. */
  private goals(touch: Set<number>[], holds: Set<number>[], robots: Map<number, Set<number>>, live: boolean) {
    const m = this.m, s = m.sim, now = this.now, on = new Map<number, number>(), objs = [...s.pins.map(o => ({ o, pin: true })), ...s.cups.map(o => ({ o, pin: false }))]; if (s.bare) return;
    const sc = m.score(); for (const g of sc.goals) { for (const i of g.pins) on.set(s.pins[i].body, g.id); for (const i of g.cups) on.set(s.cups[i].body, g.id); }
    for (const r of s.robots) for (const b of touch[r.index]) { const g = this.placed.get(b)?.goal ?? (s.bodyKind[b].startsWith('goal') ? +s.bodyKind[b].slice(4) : -1); if (g >= 0) this.onGoal[g] = { r: r.index, t: now }; }
    for (const { o, pin } of objs) {
      const g = on.get(o.body), q = this.placed.get(o.body), p = s.state(o).p, handled = holds.some(h => h.has(o.body)) || touch.some(t => t.has(o.body));
      if (!q) { if (g !== undefined) { const by = this.touched.get(o.body)?.r ?? null; this.placed.set(o.body, { sure: now < 0.15, rest: 0, goal: g, p, since: now, free: 0, settled: now < 0.15, by, pin, late: m.endgame, excess: by !== null && this.excess.has(by) }); } continue; }
      if (!q.settled) { if (g === undefined) { this.placed.delete(o.body); continue; } q.p = p; q.free = handled ? 0 : q.free + 0.1; if (q.free < 0.3) continue; q.settled = true; if (live || m.phase === 'settling') this.added(q); continue; }
      // A stack may lean and sway. A piece is off once it is 15 cm to the side or 6 cm higher or lower, for half a second.
      const own = this.touched.get(o.body), stack = this.onGoal[q.goal];
      if (!q.sure) { q.rest = handled || now - stack.t < 0.05 || Math.hypot(p[0] - q.p[0], p[1] - q.p[1], p[2] - q.p[2]) > 0.003 ? 0 : q.rest + 0.1; if (q.rest >= LIMITS.attempt - 1e-6 || (m.phase === 'settling' && m.clock < 0.5)) { q.sure = true; this.placedLate(o.body, q); } }
      const by = own && now - own.t <= LIMITS.blame ? own.r : now - stack.t <= LIMITS.blame ? stack.r : null, G = GOALS[q.goal];
      if (Math.hypot(p[0] - q.p[0], p[1] - q.p[1]) > 0.03 && by !== null && !(q.stir && now - q.stir.t < 2)) q.stir = { r: by, t: now };
      if (Math.hypot(p[0] - G.x, p[1] - G.y) < 0.15 && Math.abs(p[2] - q.p[2]) < 0.06) { q.gone = undefined; if (!handled) q.p = p; continue; }
      if (q.gone === undefined) { q.gone = now; q.hit = by ?? (q.stir && now - q.stir.t < 2 ? q.stir.r : null); }
      if (now - q.gone < 0.5) continue; this.placed.delete(o.body); if (!(live || (m.phase === 'settling' && m.clock > 4)) || this.skills) continue; // RSC2e
      if (q.hit !== null && q.hit !== undefined) this.removed(s.robots[q.hit], q, robots);
    }
  }
  private added(q: Placed) { if (q.by === null || this.skills) return; const r = this.m.sim.robots[q.by]; if (GOALS[q.goal].color === other(r.place.alliance)) this.add('SG9', r, "Put a piece on the opponent's Alliance Goal", 'major'); }
  /** SG12 and SG6, once a piece really is placed. */
  private placedLate(body: number, q: Placed) {
    if (q.by === null || this.skills) return; const m = this.m, r = m.sim.robots[q.by];
    if (!q.pin && !q.late) return; const tie = (rule: string, text: string) => { const v = this.add(rule, r, text); this.count(v); if (q.pin) this.bad.set(r.index, [...(this.bad.get(r.index) ?? []), { pins: new Set([m.sim.pins.findIndex(p => p.body === body)]), rule, v }]); };
    if (q.goal === 0 && q.late && m.kind === 'h2h') tie('SG12', 'Placed a piece on the Midfield Goal in the last 10 seconds'); else if (q.excess && q.pin) tie('SG6', 'Scored a pin while holding too many pieces');
  }
  private removed(r: RobotSim, q: Placed, robots: Map<number, Set<number>>) {
    const g = GOALS[q.goal], a = r.place.alliance, by = this.forcedBy(r, robots), own = g.color === a, who = by ?? r, mine = g.color !== 'black', rule = own ? 'SG9' : by ? 'GG16' : mine ? 'SG9' : 'SG10';
    if (own && !by) return; // everyone may empty its own Alliance Goal (Q&A 3249), but not shove its owner into it (SG9, Q&A 3219)
    if (!by && !q.sure && q.by === r.index) return; // its own piece never stood: a failed try, not a removal (Q&A 3250)
    if (by && mine && by.place.alliance === g.color) return; // shoved into the shover's own goal: nobody gained by it
    let t = this.takes.find(k => k.robot === who.index && k.goal === g.id && this.now - k.t < LIMITS.interaction && k.v.rule === rule);
    if (!t) { const major = mine && (own || !by), v = this.add(rule, who, '', major ? 'major' : 'minor'); if (!major) this.count(v); t = { v, robot: who.index, goal: g.id, t: this.now, pins: 0 }; this.takes.push(t); }
    t.t = this.now; if (q.pin) t.pins++; const n = t.pins ? `${t.pins} ${t.pins > 1 ? 'pins' : 'pin'}` : 'a cup', tail = t.v.severity === 'major' && /, after/.test(t.v.text) ? `, after ${LIMITS.warnings} warnings` : ''; t.v.text = (own ? `Pushed an opponent into its own Alliance Goal, which knocked off ${n}` : by ? `Pushed an opponent into a goal, which knocked off ${n}` : mine ? `Took ${n} off the opponent's Alliance Goal` : `Knocked ${n} off a neutral goal`) + tail;
  }
  /** SG4: a piece went over the wall. Once or twice is an accident, which v2.2 allows; a robot that keeps doing it means it. */
  left(body: number) { const t = this.touched.get(body), m = this.m; if (t && this.now - t.t < LIMITS.thrown && (m.phase === 'auton' || m.phase === 'driver')) { const r = m.sim.robots[t.r], what = `Sent a ${m.sim.bodyKind[body].startsWith('pin') ? 'pin' : 'cup'} over the field wall`, k = 'stray' + t.r, n = (this.tally.get(k) ?? 0) + 1; this.tally.set(k, n); if (n <= LIMITS.strays) this.warn('SG4', r, what, n, LIMITS.strays + 1); else this.count(this.add('SG4', r, `${what} for the ${n}${n === 3 ? 'rd' : 'th'} time`)); } }
  /** SG6: too many pieces at the end earns nothing for the Midfield. */
  noMidfield(r: number) { return this.excess.has(r); }
  /** Whether an alliance keeps its autonomous bonus and win point (GG13). */
  clean(a: Alliance) { return !this.violations.some(v => v.phase === 'auton' && v.alliance === a); }

  /** Settles which offences changed the result, and who is disqualified. As in a Qualification Match, only the robot at fault is; its partner keeps its points (GG6). */
  verdict(input: ScoreInput, sc: Score, bonus: Record<Alliance, number>, rescore: (i: ScoreInput) => Score): Verdict {
    const total: Record<Alliance, number> = { red: sc.red + bonus.red, blue: sc.blue + bonus.blue }, skills = this.skills, outcome = (r: number, b: number) => Math.sign(r - b), robots = this.m.sim.robots;
    if (this.m.kind !== 'practice') for (const r of robots) {
      const a = r.place.alliance, sign = a === 'red' ? 1 : -1, was = sign * outcome(total.red, total.blue), takes = this.takes.filter(t => t.robot === r.index && t.pins && t.v.phase !== 'auton'), owed = takes.reduce((n, t) => n + removalValue(t.pins), 0), theirs = this.takes.filter(t => robots[t.robot].place.alliance !== a && t.pins && t.v.phase !== 'auton').reduce((n, t) => n + removalValue(t.pins), 0);
      // Q&A 3233: what both sides knocked off is taken away at the same time. Whoever then no longer has the result it had gained from it; a tie counts against both.
      const left = total[a] - owed - (total[other(a)] - theirs), decided = was > 0 ? left <= 0 : was < 0 ? left === 0 && total[a] !== total[other(a)] : left < 0;
      if (!skills && owed && decided && takes.some(t => t.v.severity !== 'major')) for (const t of takes) if (t.v.severity !== 'major') this.major(t.v, `, worth ${owed} points in a match ${was > 0 ? `won by ${total[a] - total[other(a)]}` : was < 0 ? `lost by ${total[other(a)] - total[a]}` : 'that was tied'}`);
      const bad = this.bad.get(r.index) ?? [], pins = new Set(bad.flatMap(b => [...b.pins])); if (!pins.size) continue; // SG12 and SG6: would the result be the same without those pins?
      const less = rescore({ ...input, pins: input.pins.map((p, i) => (pins.has(i) ? { ...p, p: [9, 9, 0] as [number, number, number] } : p)) }), now = skills ? (less.red < sc.red ? -1 : 0) : sign * outcome(less.red + bonus.red, less.blue + bonus.blue) - was;
      if (now < 0) for (const b of bad) if (b.v.severity !== 'major') this.major(b.v, skills ? ', which raised the score' : ', which decided the match');
    }
    const dq: Disqualified[] = []; if (this.m.kind !== 'practice') for (const v of this.violations) if (v.severity === 'major' && !dq.some(d => d.robot === v.robot)) dq.push({ robot: v.robot!, alliance: v.alliance, rule: v.rule, reason: v.text });
    const out = { red: dq.some(d => d.alliance === 'red'), blue: dq.some(d => d.alliance === 'blue') }; let winner: Alliance | null = total.red > total.blue ? 'red' : total.blue > total.red ? 'blue' : null;
    if (out.red && out.blue) winner = null; else if (out.red) winner = 'blue'; else if (out.blue) winner = 'red';
    for (const a of ['red', 'blue'] as const) if (out[a] && robots.filter(r => r.place.alliance === a).every(r => dq.some(d => d.robot === r.index))) total[a] = 0; if (skills) winner = null; return { ...total, winner, dq };
  }
}
