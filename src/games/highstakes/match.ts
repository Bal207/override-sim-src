// One match of High Stakes: preloads, pieces that leave the field, the score on the field, the bonus and the win point.
import { HALF, IN, isSkills, type Alliance, type MatchKind } from '../../core/field.ts';
import { outline } from '../../core/robot.ts';
import type { RobotSim, Sim } from '../../core/sim.ts';
import type { Game, Line, Task } from '../game.ts';
import { BaseMatch } from '../match.ts';
import { corners } from '../referee.ts';
import { AUTON_HALF, CORNERS, GOAL, START_LINE, levelAt, type Ring } from './field.ts';
import { partsOf } from './mechs.ts';
import { HighReferee } from './referee.ts';
import { autonBonus, score, skillsScore, winPoint, type Points, type ScoreIn, type WinPoint } from './scoring.ts';
import type { GoalBody, HighStakes, RingBody } from './world.ts';

/** What the page draws under the field. */
export interface HighBoard { stakes: { name: string; kind: string; own: Alliance | null; rings: Ring[]; corner: 'positive' | 'negative' | null; top: Ring | null; red: number; blue: number }[]; climbs: Record<Alliance, number[]>; held: number[]; /** also meets the list for events that qualify for the World Championship */ worlds: Record<Alliance, boolean>; /** a skills run: every goal in a corner is worth 5 points */ skills: boolean }

export class HighMatch extends BaseMatch {
  readonly referee: HighReferee; private out = new Map<number, number>(); private points: Points | null = null; private at = -1; private how: string = ''; private frozen: Record<Alliance, WinPoint> | null = null;
  constructor(game: Game, sim: Sim, kind: MatchKind, readonly w: HighStakes) {
    super(game, sim, kind); const spare: RingBody[] = [], mine: Record<Alliance, RingBody[]> = { red: [], blue: [] }; for (const i of w.preloads) mine[w.rings[i].color === 'R' ? 'red' : 'blue'].push(w.rings[i]);
    for (const r of sim.robots) { const p = mine[r.place.alliance].pop(); if (!p) continue; if (sim.bare) spare.push(p); else this.preload(r, p); } spare.push(...mine.red, ...mine.blue);
    sim.refresh(); for (const p of spare) if (sim.bare || isSkills(kind)) this.wait.add(p.body); else this.back(p); if (sim.bare) for (const p of w.pieces) this.wait.add(p.body); sim.refresh(); this.referee = new HighReferee(this, w);
  }
  protected settleAuton = true; /** autonomous is on, or its last pieces are coming to rest */ private early = false;
  /** SC1, SC2: nothing on the field moves any more. */ protected rested() { const v = this.sim.data.qvel; return this.w.pieces.every(p => this.wait.has(p.body) || Math.hypot(v[p.v], v[p.v + 1], v[p.v + 2]) < 0.03) && this.sim.robots.every(r => r.speed < 0.02 && Math.abs(r.velocity[2]) < 0.1); }
  get endgame() { return this.kind === 'h2h' && this.phase === 'driver' && this.clock <= 30; }
  private preload(r: RobotSim, p: RingBody) { const h = partsOf(r).hooks; if (h) return h.preload(p); const f = outline(r.cfg).front + 0.09, [x, y] = r.pos; this.sim.place(p, [x + f * Math.cos(r.yaw), y + f * Math.sin(r.yaw), 0.0256]); }
  /** SG4: a ring goes to the wall at its alliance's station, on the floor, clear of goals, robots and corners. */
  private back(p: RingBody) {
    const side = p.color === 'R' ? -1 : 1, x = side * (HALF - 0.094), P = this.sim.data.xpos, clear = (y: number) => this.w.pieces.every(o => o === p || this.wait.has(o.body) || Math.hypot(P[o.body * 3] - x, P[o.body * 3 + 1] - y) > (o.kind === 'goal' ? 0.25 : 0.19)) && this.sim.robots.every(r => Math.hypot(r.pos[0] - x, r.pos[1] - y) > 0.42);
    const y = [-1.0, -0.8, -1.2, 0.8, 1.0, 1.2, -0.6, 0.6, 0.4, -0.4, 0.2, -0.2, 0].find(clear) ?? 0; this.w.drop(p, 0.2); this.sim.place(p, [x, y, 0.0256]); this.sim.refresh();
  }
  private returnGoal(g: GoalBody) { const P = this.sim.data.xpos, clear = (y: number) => this.w.goals.every(o => o === g || Math.hypot(P[o.body * 3], P[o.body * 3 + 1] - y) > 0.3) && this.sim.robots.every(r => Math.hypot(r.pos[0], r.pos[1] - y) > 0.45), y = [-1.2, 1.2, -0.95, 0.95, 1.45, -1.45].find(clear) ?? -1.2; for (const i of [...this.w.stakes[g.i].rings]) { const r = this.w.rings[i]; if (!(this.skills && r.color === 'B')) this.back(r); else this.w.drop(r); } this.w.unclamp(g); this.sim.place(g, [0, y, 0.001]); this.sim.refresh(); if (this.skills) for (const r of this.w.rings) if (r.color === 'B' && !r.on && Math.hypot(P[r.body * 3] - P[g.body * 3], P[r.body * 3 + 1]) > 9) this.back(r); }
  protected watch(dt: number) {
    this.points = null; if (this.phase !== 'settling') this.early = this.phase === 'auton' && this.kind === 'h2h'; if (this.phase === 'auton' && this.early) { const t = this.referee.touch(); this.lean.clear(); for (const r of this.sim.robots) if (this.atLadder(r, t)) this.lean.set(r.index, [r.pos[0], r.pos[1]]); } const out = (b: number) => { const p = this.sim.data.xpos; return Math.abs(p[b * 3]) > HALF + 0.05 || Math.abs(p[b * 3 + 1]) > HALF + 0.05; };
    const gone = (b: number, free: boolean) => { if (!free || !out(b)) { this.out.delete(b); return false; } const t = (this.out.get(b) ?? 0) + dt; this.out.set(b, t); if (Math.abs(t - dt) < 1e-9) return 'now'; if (t > 2) { this.out.delete(b); return 'back'; } return false; };
    for (const r of this.w.rings) { if (this.wait.has(r.body)) continue; const g = gone(r.body, !r.on); if (g === 'now') this.referee.gone(r.body, r.color); else if (g) this.back(r); } for (const o of this.w.goals) { if (this.wait.has(o.body)) continue; const g = gone(o.body, o.by === null); if (g === 'now') this.referee.gone(o.body, 'goal'); else if (g) this.returnGoal(o); }
  }
  // ---------- the score ----------
  /** Level each robot has climbed to (SC7): it hangs on the ladder and touches nothing else. */ level(r: RobotSim) { return this.w.hanging(r.index) && !this.referee.excess(r.index) ? levelAt(this.referee.size(r.index).low) : 0; }
  input(): ScoreIn {
    const w = this.w, placed = w.placed(), P = this.sim.data.xpos; const climbs: Record<Alliance, number[]> = { red: [], blue: [] }; for (const r of this.sim.robots) climbs[r.place.alliance].push(this.level(r));
    return { climbs, stakes: w.stakes.map(s => { const c = s.goal === null ? -1 : placed.indexOf(s.goal), x = s.goal === null ? s.x : P[s.body * 3], clear = Math.abs(x) > AUTON_HALF + GOAL.flat * 1.16; return { kind: s.kind, own: s.own, rings: s.rings.map(i => ({ c: w.rings[i].color })), corner: c < 0 ? null : CORNERS[c].positive ? 'positive' as const : 'negative' as const, side: s.kind === 'neutral' || s.kind === 'high' || !clear ? null : x < 0 ? 'red' as const : 'blue' as const }; }) };
  }
  private now(auton: boolean): Points { const k = String(auton); if (this.points && this.at === this.sim.steps && this.how === k) return this.points; this.at = this.sim.steps; this.how = k; return (this.points = this.skills ? skillsScore(this.input()) : score(this.input(), auton)); }
  totals(auton: boolean) { const p = this.now(auton || this.early); return { red: p.red, blue: p.blue }; }
  /** Robots that touched the ladder when autonomous ended, and where. One that still stands there touches it, even when the physics leaves a hair of air. */ private lean = new Map<number, [number, number]>();
  private atLadder(r: RobotSim, t: ReturnType<HighReferee['touch']>) { return !!this.w.hanging(r.index) || [...(t.things.get(r.index) ?? [])].some(b => t.kind[b] === 'ladder'); }
  private win(): Record<Alliance, WinPoint> {
    const q = this.input(), t = this.referee.touch(), one = (a: Alliance) => { const l = this.sim.robots.filter(r => r.place.alliance === a), dir = a === 'red' ? -1 : 1; return winPoint(q, a, { clean: this.referee.clean(a), onLine: l.some(r => corners(r).some(([x]) => dir * x > START_LINE)), touchesLadder: l.some(r => { const q = this.lean.get(r.index); return this.atLadder(r, t) || (!!q && Math.hypot(r.pos[0] - q[0], r.pos[1] - q[1]) < 0.01); }) }); }; return { red: one('red'), blue: one('blue') };
  }
  protected autonOver() { const s = this.now(true); this.bonus = autonBonus(s.red, s.blue, { red: !this.referee.clean('red'), blue: !this.referee.clean('blue') }); this.frozen = this.win(); const gift = (a: Alliance, foe: Alliance) => this.referee.gave.has(foe) && this.referee.clean(a); this.awp = { red: this.frozen.red.ok || gift('red', 'blue'), blue: this.frozen.blue.ok || gift('blue', 'red') }; this.early = false; }
  protected verdict() { this.points = null; const { red, blue } = this.now(false), raw = { red, blue }; return { ...this.referee.verdict(raw, this.bonus), raw }; }
  // ---------- what the page shows ----------
  lines(): Line[] {
    const p = this.now(this.early), f = this.frozen, yes = (a: Alliance) => (f?.[a].worlds ? 'Yes' : ''); if (this.skills) return [{ label: 'Rings', red: p.rings.red, blue: '' }, { label: 'Goals in corners', red: p.corners, blue: '' }, { label: 'Climb', red: p.climb.red, blue: '' }];
    return [{ label: 'Rings', red: p.rings.red + p.lost.red, blue: p.rings.blue + p.lost.blue }, { label: 'Negative Corner', red: p.lost.red ? -p.lost.red : 0, blue: p.lost.blue ? -p.lost.blue : 0, quiet: true }, { label: 'Climb', red: p.climb.red, blue: p.climb.blue }, { label: 'High Stake climbs', red: p.high.red, blue: p.high.blue, quiet: true }, { label: 'Also meets the harder win point list of World-qualifying events', red: yes('red'), blue: yes('blue'), quiet: true }];
  }
  tasks(): Record<Alliance, Task[]> | null {
    if (this.kind !== 'h2h') return null; const w = this.frozen ?? this.win(), list = (q: WinPoint): Task[] => [{ text: 'Own rings on stakes', ok: q.rings >= 3, have: q.rings, need: 3 }, { text: 'Stakes on your side with an own ring', ok: q.stakes >= 2, have: q.stakes, need: 2 }, { text: 'All robots off the Starting Line', ok: q.left }, { text: 'A robot touches the ladder', ok: q.ladder }, { text: 'No rule broken in autonomous', ok: q.clean }]; return { red: list(w.red), blue: list(w.blue) };
  }
  board(): HighBoard { const q = this.input(), p = this.now(this.early), n = this.sim.robots.map(r => this.referee.rings(r.index)), f = this.frozen; return { stakes: q.stakes.map((s, i) => ({ name: this.w.stakes[i].name, kind: s.kind, own: s.own ?? null, rings: s.rings.map(r => r.c), corner: s.corner ?? null, top: p.stakes[i].top, red: p.stakes[i].red, blue: p.stakes[i].blue })), climbs: q.climbs, held: n, worlds: { red: !!f?.red.worlds, blue: !!f?.blue.worlds }, skills: this.skills }; }
}
export { IN };
