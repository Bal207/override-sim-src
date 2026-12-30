// The referee of High Stakes, manual 4.0. A human judges intent; here every such call is one fixed rule, written next to it.
// Judged: S3 (leaving the field), G13 (tipping), G16 (holding), SG2, SG3 (size), SG4 (things out of the field), SG6
// (possession), SG7 and SG8 (Autonomous Line), SG9 (climbers), SG10 (Alliance Wall Stakes), SG11 (Positive Corners at the end).
// SG1 and SG5 are met by where robots and preloads are put. Not judged, because it takes people or parts that break off:
// G1 to G4, G6 to G12, G14, G17, S1, S2, R and T rules, damage and entanglement in G13, forcing a penalty (G15) beyond being pushed.
import { HALF, IN, type Alliance } from '../../core/field.ts';
import type { Verdict, Violation } from '../../core/referee.ts';
import type { RobotSim } from '../../core/sim.ts';
import { BaseReferee, corners, other, type Judged, type Touch } from '../referee.ts';
import { AUTON_HALF, CORNERS, RUNGS, colorOf } from './field.ts';
import type { HighStakes } from './world.ts';

export const HS_CALLS = { /** SG6: time to let go of an extra piece, seconds */ excess: 1, /** SG6b: pushing a second goal along while holding one: faster than this, m/s, for this long */ plow: 0.15, plowFor: 0.5, /** SG2b: inches a robot may seem to grow, for wobbling, before it counts */ grow: 0.75, /** SG4: a piece that leaves this soon after a touch was sent there by that robot */ thrown: 3, /** SG4: opponent rings removed in one match before it is Major */ removed: 3, /** SG9: a climber that comes off this soon after a touch was knocked off */ knock: 1, /** SG11: seconds at the end */ protect: 30, /** SG7: pushing an opponent on its side in autonomous */ autonPush: 1, /** SG6: points for each ring scored while over the limit, for match affecting */ ringWorth: 2 };

export class HighReferee extends BaseReferee {
  private last = new Map<number, { r: number; t: number }>(); private side: Map<number, Alliance | null>; private thrown = new Map<number, number>(); private climbed = new Map<number, { t: number; by: number | null; v: Violation | null }>(); private over = new Set<number>(); private worth = new Map<number, { n: number; v: Violation }>(); private guard = new Map<number, string>(); /** a skills run that scored while over the limit (SG6) */ zero = false; /** alliances whose offence in autonomous gives the other one the win point too (SG7b) */ readonly gave = new Set<Alliance>(); private carried = new Map<number, Set<number>>(); private stood: (number | null)[] = []; private start = new Map<number, { long: number; wide: number }>();
  constructor(m: Judged, private w: HighStakes) {
    super(m, { left: 'S3', tipping: 'G13', holding: 'G16' }); const P = w.sim.data.xpos, lie = (b: number): Alliance | null => { const x = P[b * 3]; return Math.abs(x) < AUTON_HALF + 0.09 ? null : x < 0 ? 'red' : 'blue'; }; this.side = new Map(w.pieces.map(p => [p.body, lie(p.body)])); // SG7a: what lies on or over the line is neutral
  }
  protected walls(x: number, y: number) { return super.walls(x, y) || Math.abs(Math.abs(x) + Math.abs(y) - 0.6) < 0.05; }
  protected lifts(_r: RobotSim, q: RobotSim) { return !this.w.hanging(q.index); }
  /** The robot that touched a piece last, if that was a moment ago. */ private toucher(body: number, within: number) { const q = this.last.get(body); return q && this.now - q.t <= within ? this.m.sim.robots[q.r] : null; }
  /** SG6: over the limit right now, so it gets no points for a climb. */ excess(r: number) { return this.over.has(r); }
  /** Rings a robot possesses: on its hooks, in its arm. Rings on a stake do not count (SG6a). */ rings(r: number) { return this.w.heldBy(r).length; }
  protected look(_dt: number, t: Touch) { for (const [r, l] of t.things) for (const b of l) if (/^(ring|mogo)/.test(t.kind[b])) this.last.set(b, { r, t: this.now }); for (const g of this.w.goals) if (g.by !== null) this.last.set(g.body, { r: g.by, t: this.now }); for (const r of this.w.rings) if (r.on && 'robot' in r.on) this.last.set(r.body, { r: r.on.robot, t: this.now }); }
  /** SG4: called when a piece has left the field. */
  gone(body: number, what: 'R' | 'B' | 'goal') {
    if (this.skills) return; let r = this.toucher(body, HS_CALLS.thrown); if (what === 'goal') { if (r) this.add('SG4', r, 'Pushed a mobile goal out of the field', 'major'); return; }
    const foe = what === 'R' ? 'blue' : 'red'; r ??= this.m.sim.robots.find(q => q.place.alliance === foe) ?? null; if (!r || r.place.alliance !== foe) return; // own rings may leave
    const n = (this.thrown.get(r.index) ?? 0) + 1; this.thrown.set(r.index, n); const v = this.add('SG4', r, "Sent an opponent's ring out of the field"); if (n >= HS_CALLS.removed) this.major(v, `, the ${n === 3 ? 'third' : `${n}th`} in this match`);
  }
  protected judge(dt: number, t: Touch) {
    const m = this.m, s = m.sim, W = this.w, auton = m.phase === 'auton', kind = t.kind, placed = W.placed();
    for (const r of s.robots) {
      const i = r.index, a = r.place.alliance, foe = other(a), pushed = this.forcedBy(r, t.robots), things = [...(t.things.get(i) ?? [])], { long, wide, top, low } = this.size(i), hang = W.hanging(i);
      // SG2: 24 by 18 inches, one direction only. SG3: at most two planes, on the floor that is 32.16 inches.
      const big = Math.max(long, wide), small = Math.min(long, wide); if (!r.tipped && (big > 24.05 * IN || small > 18.2 * IN)) this.incident('SG2', r, `Reaches ${(big / IN).toFixed(1)} by ${(small / IN).toFixed(1)} inches. The limit is 24 by 18`, '', false);
      const at = this.start.get(i); if (!at) this.start.set(i, { long, wide }); else if (!r.tipped && !hang && long > at.long + HS_CALLS.grow * IN && wide > at.wide + HS_CALLS.grow * IN) this.incident('SG2', r, 'Got both longer and wider than at the start', 'ways', false); // SG2b
      const planes = RUNGS.filter(h => low < h && top > h).length + (low < 0.004 ? 1 : 0); if (planes > 2) this.incident('SG3', r, 'Breaks more than two planes of the ladder at once', '', false);
      // SG6
      const n = this.rings(i), own = W.goalOf(i), was = this.over.has(i), had = this.carried.get(i), scored = was && had ? [...had].filter(k => { const o = W.rings[k].on; return !!o && 'stake' in o; }).length : 0; this.carried.set(i, new Set(W.heldBy(i).map(q => q.i))); const moves = (b: number) => { const g = W.goals.find(q => q.body === b); if (!g) return false; const v = s.data.qvel; return Math.hypot(v[g.v], v[g.v + 1]) > HS_CALLS.plow; };
      const extra = own ? things.filter(b => kind[b].startsWith('mogo') && b !== own.body && moves(b)) : [], over = this.lasts('SG6' + i, n > 2, dt), plow = this.lasts('SG6g' + i, extra.length > 0 && !pushed, dt);
      if (over > HS_CALLS.excess) { this.over.add(i); this.incident('SG6', r, `Has ${n} rings. Two is the limit`); } else { this.over.delete(i); if (over > 0.2) this.warn('SG6', r, `Has ${n} rings. Let one go`, over, HS_CALLS.excess); }
      if (plow > HS_CALLS.plowFor) this.incident('SG6', r, 'Pushed a second mobile goal while holding one', 'goal'); else if (plow > 0.15) this.warn('SG6', r, 'Holding one goal and pushing another', plow, HS_CALLS.plowFor);
      if (was && this.skills && (scored || placed.some((g, k) => g !== null && g !== this.stood[k] && this.toucher(W.goals[g].body, 1) === r))) this.zero = true; // RSC1
      if (scored) { const q = this.worth.get(i), v = [...this.violations].reverse().find(q => q.rule === 'SG6' && q.robot === i); if (q) q.n += scored; else if (v) this.worth.set(i, { n: scored, v }); }
      if (this.skills) continue; // RSC3: SG10 and SG11 do not apply, and there is no opponent
      // SG10
      if (!pushed) for (const k of W.stakes) if (k.kind === 'alliance' && k.own === foe && (things.some(b => kind[b] === `stake${k.i - W.goals.length}`) || k.rings.some(q => things.includes(W.rings[q].body)))) this.incident('SG10', r, "Touched the opponent's Alliance Wall Stake");
      if (auton) {
        // SG7. SG8b: no offence while both sides are at the same thing on the line.
        const dir = a === 'red' ? 1 : -1, across = r.wheelDefs.some(q => { const c = Math.cos(r.yaw), n2 = Math.sin(r.yaw); return dir * (r.pos[0] + c * q.x - n2 * q.y) > AUTON_HALF; }), rivals = [...(t.robots.get(i) ?? [])].map(k => s.robots[k]).filter(q => q.place.alliance === foe), shared = things.some(b => this.side.get(b) === null && [...(t.things.entries())].some(([k, l]) => s.robots[k].place.alliance === foe && l.has(b)));
        if (pushed || shared) continue; if (across) this.incident('SG7', r, 'Drove onto tiles across the Autonomous Line'); for (const b of things) if (this.side.get(b) === foe) { this.gave.add(a); this.incident('SG7', r, `Touched a ${kind[b].startsWith('ring') ? 'ring' : 'mobile goal'} from the opponent's side in autonomous`, 'thing'); } if (own && this.side.get(own.body) === foe) { this.gave.add(a); this.incident('SG7', r, "Took a mobile goal from the opponent's side in autonomous", 'thing'); }
        const line = (q: RobotSim) => corners(q).some(([x]) => dir * x < AUTON_HALF) || [...(t.things.get(q.index) ?? [])].some(b => this.side.get(b) === null);
        for (const q of rivals) if (!line(q)) { this.gave.add(a); this.incident('SG7', r, 'Touched an opponent that was not at the Autonomous Line', 'robot'); } // SG7b
        const shove = this.lasts('SG7p' + i, across && rivals.some(q => { const [ex, ey] = this.effort(r); return (ex * (q.pos[0] - r.pos[0]) + ey * (q.pos[1] - r.pos[1])) > 0.5; }), dt); if (shove > HS_CALLS.autonPush) this.major(this.incident('SG7', r, 'Drove onto tiles across the Autonomous Line'), ' and kept pushing an opponent there'); continue;
      }
      // SG9
      for (const k of t.robots.get(i) ?? []) { const q = s.robots[k]; if (q.place.alliance === a || !W.hanging(k)) continue; const lower = !hang || r.pos[2] < q.pos[2] - 0.05; if (lower && !pushed && Math.hypot(...this.effort(r)) > 1) this.climbed.set(k, { t: this.now, by: i, v: this.incident('SG9', r, 'Drove into an opponent that is climbing') }); }
      // SG11
      if (m.phase === 'driver' && m.kind === 'h2h' && (m as unknown as { clock: number }).clock <= HS_CALLS.protect) {
        CORNERS.forEach((c, k) => { if (!c.positive) return; const g = placed[k]; if (g !== null && g !== undefined) { const goal = W.goals[g], mine = things.includes(goal.body) || W.stakes[g].rings.some(q => things.includes(W.rings[q].body)); if (mine && !pushed) this.incident('SG11', r, 'Touched a goal in a Positive Corner in the last 30 seconds', String(g)); } });
      }
    }
    this.stood = placed;
    for (const [k, q] of this.climbed) { if (this.now - q.t > HS_CALLS.knock) { this.climbed.delete(k); continue; } if (!W.hanging(k) && q.v) { this.major(q.v, ' and knocked it off the ladder'); this.climbed.delete(k); } }
    this.protect(placed, t);
  }
  /** SG11: what stands in the Positive Corners when the last 30 seconds begin stays there, and nothing new goes in. */
  private protect(placed: (number | null)[], t: Touch) {
    const m = this.m, W = this.w, on = m.phase === 'driver' && m.kind === 'h2h' && (m as unknown as { clock: number }).clock <= HS_CALLS.protect; CORNERS.forEach((c, k) => {
      if (!c.positive) return; const g = placed[k], key = g === null ? '' : `${g}:${W.stakes[g].rings.length}`, was = this.guard.get(k); this.guard.set(k, key); if (!on || was === undefined || was === key) return;
      const [wg, wn] = was ? was.split(':').map(Number) : [-1, 0], who = this.toucher(W.goals[g ?? wg].body, 1); if (!who || this.forcedBy(who, t.robots)) return;
      if (g !== null && g !== wg) this.add('SG11', who, 'Placed a goal in a Positive Corner in the last 30 seconds', 'major'); else if (g === null) this.add('SG11', who, 'Moved a protected goal out of a Positive Corner', 'major'); else if (W.stakes[g].rings.length > wn) this.add('SG11', who, 'Put a ring on a protected goal', 'major'); else if (W.stakes[g].rings.length < wn) this.add('SG11', who, 'Took a ring off a protected goal', 'major');
    });
  }
  verdict(points: Record<Alliance, number>, bonus: Record<Alliance, number>): Verdict {
    if (!this.skills) { const total = { red: points.red + bonus.red, blue: points.blue + bonus.blue }; for (const [i, q] of this.worth) { const a = this.m.sim.robots[i].place.alliance; if (this.decided(a, total, q.n * HS_CALLS.ringWorth)) this.major(q.v, ', which decided the match'); } }
    return super.verdict(this.skills && this.zero ? { red: 0, blue: 0 } : points, bonus);
  }
}
export { HALF, colorOf, corners };
