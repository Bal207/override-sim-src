// The referee of Push Back, manual 4.0. A human judges intent; here every such call is one fixed rule, written next to it.
// Judged: S3 (leaving the field), GG13 (autonomous), GG14 (tipping), GG15 (nobody is forced into a penalty), GG17 (holding,
// a 3-count), SG2 and SG3 (size), SG4 (blocks out of the field), SG7 and SG8 (Autonomous Line), SG10 (enclosed sections and
// goalkeeping), SG11 (park zones at the end). SG1, SG5 and SG9 cannot be broken: where robots start, preloads and match loads
// are checked before. SG6 has no limit. Not judged, because it takes people, or parts that break or tangle: G rules, S1, S2,
// GG1 to GG5, GG7 to GG12, GG16, T, R and RSC4; deliberate defence in autonomous (SG7e), and what adds up over several matches.
import type { Alliance } from '../../core/field.ts';
import type { Verdict, Violation } from '../../core/referee.ts';
import { IN } from '../../core/field.ts';
import { BaseReferee, corners, other, robotOf, type Judged, type Touch } from '../referee.ts';
import { CLOSED, GOALS, LINE_HALF, LOADERS, PROTECTED, SIZE, V_IN, inGoal, inPark, parkFloor } from './facts.ts';
import { overPark, sideOf, type PushWorld } from './world.ts';

export const PB_CALLS = { /** SG4: a block that leaves this soon after a touch was sent there by that robot, seconds */ thrown: 3, /** SG4: blocks removed in one match before it is Major */ removed: 3, /** SG10: seconds inside an open end with nothing going in or out until the warning, and from there to the violation */ keep: 3, leave: 2, /** SG10: seconds it may still stay after a violation before that is Major */ stay: 5, /** SG7d: a block sent over the line has to move one of the opponents' this far before it counts, metres */ shift: 0.05, /** SG7c: an opponent this far from the line has nothing to do with it, metres */ clear: 0.15, /** SG10: violations of one robot that are Major; and the lead up to which one or two decided the match */ keeps: 3, lead: 10, /** SG11: pushing on in the other park zone or at a robot in it for this long is intent */ intent: 1, /** SG7: the same for pushing an opponent on its side in autonomous */ autonPush: 1 };
interface Keep { left?: boolean; stay: number; t: number; key: string; warned: boolean; v: Violation | null }
export class PushReferee extends BaseReferee {
  private last = new Map<number, { r: number; t: number }>(); private thrown = new Map<number, number>(); private keep = new Map<string, Keep>(); private kept = new Map<number, Violation[]>(); private scored = new Set<number>(); private began: number[][] | null = null; private sent = new Set<number>(); private met = new Map<number, Set<number>>();
  /** SG7c: alliances that get the win point of autonomous because an opponent touched their blocks or a robot away from the line. */ readonly given = new Set<Alliance>();
  /** SG11: points each alliance would have had more with all of its robots parked. The match sets it before the verdict. */ readonly unparked: Record<Alliance, number> = { red: 0, blue: 0 };
  constructor(m: Judged & { clock: number }, private w: PushWorld) { super(m, { left: 'S3', tipping: 'GG14', holding: 'GG17', count: 3 }); }
  protected look(_dt: number, t: Touch) { for (const [r, l] of t.things) for (const b of l) if (this.w.byBody.has(b)) this.last.set(b, { r, t: this.now }); }
  /** SG4: a block has left the field. It is given to its own alliance, whoever it was. */
  gone(body: number) {
    if (this.skills || this.m.phase === 'ready') return; const c = this.w.byBody.get(body)!.color, q = this.last.get(body), who = q && this.now - q.t <= PB_CALLS.thrown ? [this.m.sim.robots[q.r]] : this.m.sim.robots.filter(r => (r.place.alliance === 'red') !== (c === 'R')); // not clear who: every team of the other colour
    for (const r of who) { const n = (this.thrown.get(r.index) ?? 0) + 1; this.thrown.set(r.index, n); const v = this.add('SG4', r, 'Sent a block out of the field'); if (n >= PB_CALLS.removed) this.major(v, `, the ${n === 3 ? 'third' : `${n}th`} in this match`); }
  }
  protected judge(dt: number, t: Touch) {
    const m = this.m, s = m.sim, w = this.w, auton = m.phase === 'auton', kind = t.kind, spots = w.spots();
    if (auton && m.kind === 'h2h') this.crossing(t); const by = new Map<number, number[]>(); if (!auton && m.kind === 'h2h') for (const [a, b] of t.pairs) for (const [u, o] of [[a, b], [b, a]]) if (w.byBody.has(u)) by.set(u, [...(by.get(u) ?? []), o]);
    for (const r of s.robots) {
      const i = r.index, a = r.place.alliance, foe = other(a), pushed = this.forcedBy(r, t.robots), mine = spots.filter(q => q.r === i), { long, wide, top, low } = this.size(i);
      if (!r.tipped && Math.max(long, wide) > SIZE + 0.001) this.incident('SG2', r, `Is ${(Math.max(long, wide) / IN).toFixed(1)} inches long or wide. The limit is 22`, '', false); if (!r.tipped && top - Math.max(0, low) > SIZE + 0.001) this.incident('SG3', r, `Is ${((top - Math.max(0, low)) / IN).toFixed(1)} inches tall. The limit is 22`, '', false);
      if (m.kind !== 'h2h') continue;
      // SG10: blocks in the closed middle of a long goal are out of reach.
      if (!pushed) for (const q of mine) { const b = w.byBody.get(q.body); if (!b) continue; const l = w.inGoals()[b.i], g = l && GOALS[l.goal]; if (g?.long && w.points(b).every(p => Math.abs(inGoal(g, p)[0]) <= CLOSED)) this.mark(r, this.incident('SG10', r, `Touched a block in the closed middle of the ${g.name.toLowerCase()}`, `in${g.id}`, false)); }
      if (auton) {
        const dir = a === 'red' ? 1 : -1, c = Math.cos(r.yaw), n = Math.sin(r.yaw), across = r.wheelDefs.some((q, k) => r.normal[k] > 0.3 && dir * (r.pos[0] + c * q.x - n * q.y) > LINE_HALF), rivals = [...(t.robots.get(i) ?? [])].map(k => s.robots[k]).filter(q => q.place.alliance === foe);
        // SG8b: no offence while both sides are at the same block, or at the open ends of goals by the line.
        const things = t.things.get(i) ?? new Set<number>(), shared = [...things].some(b => (w.byBody.get(b)?.line || /^goal[23]$/.test(kind[b])) && [...t.things.entries()].some(([k, l]) => s.robots[k].place.alliance === foe && l.has(b)));
        if (pushed || shared) continue; const rival = rivals.find(q => corners(q).every(p => dir * p[0] > PB_CALLS.clear)); if (rival) { this.incident('SG7', r, 'Touched an opponent away from the Autonomous Line in autonomous', 'robot'); this.given.add(foe); } if (across) this.incident('SG7', r, 'Drove onto tiles across the Autonomous Line');
        for (const q of mine) { const b = w.byBody.get(q.body), name = kind[q.body]; if (b ? !b.line && sideOf(w.pos(b)[0], b.size) === foe : /^(goal|post)/.test(name) ? sideOf(q.p[0]) === foe : /^loader/.test(name) ? LOADERS[+name[6]].alliance === foe : name.startsWith(`park_${foe}`)) { if (b) this.given.add(foe); this.incident('SG7', r, b ? "Touched a block on the opponent's side in autonomous" : `Touched ${/^(goal|post)/.test(name) ? "the opponent's part of a goal" : /^loader/.test(name) ? "the opponent's loader" : "the opponent's park zone"} in autonomous`, b ? 'block' : name); } }
        const shove = this.lasts(`SG7${i}`, across && rivals.some(q => { const [ex, ey] = this.effort(r); return ex * (q.pos[0] - r.pos[0]) + ey * (q.pos[1] - r.pos[1]) > 0.5; }), dt); if (shove > PB_CALLS.autonPush) this.major(this.incident('SG7', r, 'Drove onto tiles across the Autonomous Line'), ' and kept pushing an opponent there'); continue;
      }
      this.keeping(r, mine.map(q => q.p), dt, !!pushed);
      // SG11
      if (m.phase === 'driver' && (m as unknown as { clock: number }).clock <= PROTECTED) {
        const zone = !pushed && mine.some(q => kind[q.body].startsWith(`park_${foe}`) || (q.body === 0 && parkFloor(foe, q.p[0], q.p[1]))) || (!pushed && r.wheelDefs.some((q, k) => { const c = Math.cos(r.yaw), n = Math.sin(r.yaw); return r.normal[k] > 0.3 && inPark(foe, r.pos[0] + c * q.x - n * q.y, r.pos[1] + n * q.x + c * q.y); })), rival = pushed ? undefined : [...(t.robots.get(i) ?? [])].map(k => s.robots[k]).find(q => q.place.alliance === foe && overPark(q, foe) && Math.hypot(...this.effort(r)) > 1);
        // "Indirectly": it pushes a block, or its partner, that touches the zone or an opponent in it.
        const [ex, ey] = this.effort(r), at = (q: ArrayLike<number>) => ex * (q[0] - r.pos[0]) + ey * (q[1] - r.pos[1]) > 0.2, guarded = (o: number) => { const k = robotOf(kind[o]); return k >= 0 ? s.robots[k].place.alliance === foe && overPark(s.robots[k], foe) : kind[o].startsWith(`park_${foe}`); };
        const through = !pushed && !zone && !rival && ([...(t.things.get(i) ?? [])].some(b => { const q = w.byBody.get(b); if (!q) return false; const p = w.pos(q); return at(p) && ((by.get(b) ?? []).some(guarded) || (p[2] < 0.06 && parkFloor(foe, p[0], p[1]))); }) || [...(t.robots.get(i) ?? [])].some(k => s.robots[k].place.alliance === a && at(s.robots[k].pos) && Math.hypot(ex, ey) > 1 && s.robots[k].wheelDefs.some((q, n) => { const o = s.robots[k], c = Math.cos(o.yaw), z = Math.sin(o.yaw); return o.normal[n] > 0.3 && inPark(foe, o.pos[0] + c * q.x - z * q.y, o.pos[1] + z * q.x + c * q.y); })));
        const on = this.lasts(`SG11${i}`, zone || !!rival || through, dt); if (on) { const v = this.incident('SG11', r, through ? "Pushed something against the opponent's park zone or a robot in it in the last 20 seconds" : zone ? "Touched the opponent's park zone in the last 20 seconds" : 'Touched an opponent in its park zone in the last 20 seconds', '', false); if (on > PB_CALLS.intent) this.major(v, ' and stayed on it'); }
      }
    }
  }
  /** SG7d: a block sent over the line, not through a goal, that meets an opponent or shifts one of the blocks on its side. */
  private crossing(t: Touch) {
    const w = this.w; this.began ??= w.pieces.map(b => w.pos(b)); const G = w.inGoals(); G.forEach((l, i) => { if (l) this.scored.add(i); });
    for (const b of w.pieces) {
      if (b.line || b.role || b.from !== null || this.scored.has(b.i) || this.sent.has(b.i)) continue; const home = this.began[b.i], from: Alliance = home[0] < 0 ? 'red' : 'blue', foe = other(from), q = this.last.get(b.body); if (!q || sideOf(w.pos(b)[0], b.size) !== foe) continue; const r = this.m.sim.robots[q.r]; if (r.place.alliance !== from) continue;
      const at = w.pos(b), met = this.met.get(b.i) ?? new Set<number>(); this.met.set(b.i, met); // near enough at one of ten looks a second: a knock is over between two of them
      for (const p of w.pieces) { const y = this.began[p.i]; if (!p.line && !p.role && p.from === null && !this.scored.has(p.i) && sideOf(y[0], p.size) === foe && Math.hypot(at[0] - y[0], at[1] - y[1]) < 0.13) met.add(p.i); }
      const hit = t.pairs.some(([a, c]) => { const k = a === b.body ? robotOf(t.kind[c]) : c === b.body ? robotOf(t.kind[a]) : -1; return k >= 0 && this.m.sim.robots[k].place.alliance === foe; }) || [...met].some(i => { const x = w.pos(w.pieces[i]), y = this.began![i]; return Math.hypot(x[0] - y[0], x[1] - y[1]) > PB_CALLS.shift; }); if (hit) { this.sent.add(b.i); this.add('SG7', r, 'Sent a block over the Autonomous Line that got in the way of the opponents'); }
    }
  }
  private mark(r: { index: number }, v: Violation) { const l = this.kept.get(r.index) ?? []; if (!l.includes(v)) { l.push(v); this.kept.set(r.index, l); if (l.length >= PB_CALLS.keeps) this.major(v, ', the third in this match'); } }
  /** Goalkeeping: a part of the robot is inside the open end of a goal and no block goes in or out. */
  private keeping(r: BaseReferee['m']['sim']['robots'][number], at: number[][], dt: number, pushed: boolean) {
    const w = this.w; for (const g of GOALS) for (const e of [1, -1]) {
      const k = `${r.index}/${g.id}/${e}`, inside = !pushed && at.some(p => { const [u, v, z] = inGoal(g, p); return u * e > (g.long ? CLOSED : 0) && Math.abs(u) < g.half - 0.012 && Math.abs(v) < V_IN && Math.abs(z) < V_IN * 1.35; }), key = w.inGoals().map((l, i) => (l?.goal === g.id ? `${i}${l.zone ? 'z' : ''}` : '')).join(''); let q = this.keep.get(k);
      if (!inside) { if (q) { const c = corners(r).map(p => inGoal(g, [p[0], p[1], 0])); if (Math.min(...c.map(p => p[0] * e)) > g.half + 0.05 || Math.min(...c.map(p => p[1])) > V_IN + 0.05 || Math.max(...c.map(p => p[1])) < -V_IN - 0.05) this.keep.delete(k); else if (!q.warned) q.t = 0; else q.left = true; } continue; } // SG10c: visible space before it may come back
      if (!q) this.keep.set(k, (q = { stay: 0, t: 0, key, warned: false, v: null })); if (q.key !== key) { q.key = key; if (q.warned && !q.v) { q.v = this.add('SG10', r, `Moved blocks after a goalkeeping warning at the ${g.name.toLowerCase()}`); this.mark(r, q.v); } else if (!q.warned) q.t = 0; } q.t += dt; if (q.left && !q.v) { q.v = this.add('SG10', r, `Reached back into the ${g.name.toLowerCase()} after a goalkeeping warning without backing away`); this.mark(r, q.v); }
      if (!q.warned && q.t > PB_CALLS.keep) { q.warned = true; q.t = 0; } if (q.v) { q.stay += dt; if (q.stay > PB_CALLS.stay) this.major(q.v, ', and stayed there'); } if (q.warned && !q.v) { this.warn('SG10', r, 'Goalkeeping. Leave the goal', q.t, PB_CALLS.leave); if (q.t > PB_CALLS.leave) { q.v = this.add('SG10', r, `Kept a part inside the ${g.name.toLowerCase()} after the warning`); this.mark(r, q.v); } } else if (!q.warned && q.t > 1) this.warn('SG10', r, 'Inside the end of a goal without moving blocks', q.t, PB_CALLS.keep);
    }
  }
  verdict(points: Record<Alliance, number>, bonus: Record<Alliance, number>): Verdict {
    if (!this.skills) { const total = { red: points.red + bonus.red, blue: points.blue + bonus.blue }; for (const [i, l] of this.kept) { const a = this.m.sim.robots[i].place.alliance, lead = total[a] - total[other(a)]; if (l.length && lead >= 0 && lead <= PB_CALLS.lead) this.major(l[l.length - 1], ', and its alliance won or tied by 10 points or less'); }
      for (const v of this.violations) if (v.rule === 'SG11' && v.severity === 'minor' && this.decided(v.alliance, total, this.unparked[other(v.alliance)])) this.major(v, ', and the parking it may have cost decided the match'); } return super.verdict(points, bonus);
  }
}
