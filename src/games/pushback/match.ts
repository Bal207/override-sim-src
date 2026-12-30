// One match of Push Back: preloads, match loads, blocks that leave the field, the score, the bonus and the win point.
import { HALF, type Alliance, type MatchKind } from '../../core/field.ts';
import { outline } from '../../core/robot.ts';
import type { RobotSim, Sim } from '../../core/sim.ts';
import type { Game, Line, LoadRequest, Stock, Task } from '../game.ts';
import { BaseMatch } from '../match.ts';
import { AWP, BLOCK, GOALS, LOADERS, POINTS, PROTECTED, TUBE, own, type BlockColor } from './facts.ts';
import { PushReferee } from './referee.ts';
import { autonBonus, goals, score, skillsScore, winPoint, type GoalScore, type Scored, type Side, type SkillsScore, type WinPoint } from './scoring.ts';
import { isParked, overPark, type BlockBody, type PushWorld } from './world.ts';

/** What the page draws under the field. Plain data. */
export interface PushBoard { goals: (GoalScore & { name: string; /** along it, left to right as on the page; `at` from -1 to 1 */ row: { c: BlockColor; zone: boolean; at: number }[] })[]; loaders: BlockColor[][]; parked: Record<Alliance, number>; /** also meets the list for events that qualify for the World Championship */ worlds: Record<Alliance, boolean>; skills: SkillsScore | null }
const SIDES: Alliance[] = ['red', 'blue'], ofColor = (c: BlockColor): Alliance => (c === 'R' ? 'red' : 'blue');
export class PushMatch extends BaseMatch {
  readonly referee: PushReferee; private out = new Map<number, number>(); private frozen: Record<Alliance, WinPoint> | null = null; private at = -1; private memo!: { l: Scored[]; parked: Record<Alliance, number> }; private from: [number, number][];
  constructor(game: Game, sim: Sim, kind: MatchKind, readonly w: PushWorld) {
    super(game, sim, kind); sim.refresh(); const spare: Record<Alliance, BlockBody[]> = { red: [], blue: [] }; for (const b of w.pieces) { if (b.role === 'preload') spare[ofColor(b.color)].push(b); if (b.role === 'load' || sim.bare) this.wait.add(b.body); }
    for (const r of sim.robots) { const b = spare[r.place.alliance].pop(); if (b) this.preload(r, b); } for (const a of SIDES) for (const b of spare[a]) this.wait.add(b.body); // SG5: the preload of a robot that is not there may be used as a match load
    sim.refresh(); this.from = sim.robots.map(r => [r.pos[0], r.pos[1]]); this.referee = new PushReferee(this, w);
  }
  get endgame() { return this.kind === 'h2h' && this.phase === 'driver' && this.clock <= PROTECTED; }
  /** SC1, SC5: the score counts once everything lies still, or after five seconds. */ protected settleAuton = true;
  protected rested() { const v = this.sim.data.qvel, fast = (b: BlockBody) => !this.wait.has(b.body) && Math.hypot(v[b.v], v[b.v + 1], v[b.v + 2]) > 0.02; return this.sim.robots.every(r => r.speed < 0.02) && !this.w.pieces.some(fast); }
  /** RSC4: when a skills run was ended by hand, seconds. The score of that moment counts, without the five seconds. */ private stopped: number | null = null;
  stop() { if (this.skills && (this.phase === 'auton' || this.phase === 'driver')) { this.stopped = this.elapsed; this.set('settling', 0.01); } else super.stop(); }
  /** SG5: touching its robot. In the conveyor if it has one, otherwise on the floor against the front. */
  private preload(r: RobotSim, b: BlockBody) { this.wait.delete(b.body); const h = r.mechs.find(k => k.live?.hold)?.live?.hold?.(); if (h) return this.w.put(b, h.p, r.yaw); const f = outline(r.cfg).front + BLOCK / 2, [x, y] = r.pos; this.w.put(b, [x + f * Math.cos(r.yaw), y + f * Math.sin(r.yaw), BLOCK / 2 + 5e-4], r.yaw); }
  protected watch(dt: number) {
    for (const b of this.w.pieces) {
      if (this.wait.has(b.body)) continue; const [x, y] = this.w.pos(b); if (Math.max(Math.abs(x), Math.abs(y)) < HALF + 0.045) { this.out.delete(b.body); continue; }
      const t = (this.out.get(b.body) ?? 0) + dt; if (t <= dt) this.referee.gone(b.body); this.out.set(b.body, t); if (t > 1) { this.out.delete(b.body); this.w.put(b, b.home); this.wait.add(b.body); } // SG4: it becomes a match load of its own colour. In skills it stays out.
    }
  }
  // ---------- match loads, SG9 ----------
  stock(): Record<Alliance, Stock> { const n = (a: Alliance) => (this.skills || this.sim.bare && this.kind !== 'practice' ? 0 : this.w.pieces.filter(b => this.wait.has(b.body) && b.color === own(a)).length); return { red: { block: n('red') }, blue: { block: n('blue') } }; }
  /** `at` 0 is the far one of the two loaders beside the own station, 1 the near one. Others cannot be asked for. */
  load(q: LoadRequest): string | null {
    const a = q.by ?? 'red', l = LOADERS.filter(k => k.alliance === a)[q.at]; if (!l) return 'There is no such loader.'; if (this.skills) return 'There are no match loads in skills (RSC3g).'; if (this.kind === 'h2h' && this.phase !== 'driver') return 'Match loads may only come in during driver control (SG9a).';
    if (this.w.pieces.some(b => !this.wait.has(b.body) && Math.hypot(this.w.pos(b)[0] - l.x, this.w.pos(b)[1] - l.y) < 0.09 && this.w.pos(b)[2] < 0.75 && this.w.points(b).some(p => p[2] > TUBE.orange))) return 'A block is still in the orange part of the loader (SG9e).';
    const b = this.w.pieces.find(k => this.wait.has(k.body) && k.color === own(a)); if (!b) return 'No match loads left.'; this.wait.delete(b.body); this.w.put(b, [l.x, l.y, TUBE.tall + BLOCK / 2 - 0.02]); this.sim.refresh(); return null;
  }
  // ---------- the score ----------
  private now() { if (this.at !== this.sim.steps || !this.memo) { this.at = this.sim.steps; const spots = this.w.spots(), parked = { red: 0, blue: 0 }; for (const r of this.sim.robots) if (isParked(this.w, r, spots) && (!this.skills || Math.hypot(r.pos[0] - this.from[r.index][0], r.pos[1] - this.from[r.index][1]) > 0.002 || this.elapsed > 1 && r.mechs.some(k => k.word !== 'stopped'))) parked[r.place.alliance]++; this.memo = { l: this.w.scored(this.wait), parked }; } return this.memo; }
  private sides(auton: boolean): Record<Alliance, Side> { const q = this.now(); return score(q.l, auton ? { red: 0, blue: 0 } : q.parked); }
  private skillsNow(): SkillsScore { const q = this.now(); return skillsScore({ scored: q.l, parks: SIDES.filter(a => this.w.parkCleared(a)).length, loaders: this.w.tubes(this.wait).filter(t => !t.length).length, parked: q.parked.red > 0 }); }
  totals(auton: boolean) { if (this.skills) { const n = this.skillsNow().total; return { red: n, blue: 0 }; } const s = this.sides(auton); return { red: s.red.total, blue: s.blue.total }; }
  private win(): Record<Alliance, WinPoint> { const q = this.now(), spots = this.w.spots(), one = (a: Alliance) => winPoint(q.l, a, { taken: this.w.taken(a), clear: !this.sim.robots.some(r => r.place.alliance === a && (overPark(r, a) || spots.some(s => s.r === r.index && this.sim.bodyKind[s.body].startsWith(`park_${a}`)))), clean: this.referee.clean(a) }); return { red: one('red'), blue: one('blue') }; }
  protected autonOver() { this.at = -1; const s = this.sides(true); this.bonus = autonBonus(s.red.total, s.blue.total, { red: !this.referee.clean('red'), blue: !this.referee.clean('blue') }); this.frozen = this.win(); const won = (a: Alliance) => this.frozen![a].ok || (this.referee.given.has(a) && this.referee.clean(a)); /* SG7c */ this.awp = { red: won('red'), blue: won('blue') }; }
  protected verdict() { this.at = -1; const raw = this.totals(false); for (const a of SIDES) { const all = Math.min(2, this.sim.robots.filter(r => r.place.alliance === a).length); this.referee.unparked[a] = POINTS.park[all] - POINTS.park[Math.min(all, this.now().parked[a])]; } return { ...this.referee.verdict(raw, this.bonus), raw }; }
  // ---------- what the page shows ----------
  lines(): Line[] {
    if (this.skills) { const s = this.skillsNow(); return [{ label: 'Blocks', red: s.blocks, blue: '' }, { label: 'Filled control zones', red: s.zones, blue: '' }, { label: 'Cleared loaders', red: s.loaders, blue: '' }, { label: 'Cleared park zones', red: s.parks, blue: '' }, { label: 'Parked', red: s.park, blue: '' }, ...(this.stopped === null ? [] : [{ label: 'Stop time', red: `${this.stopped.toFixed(1)} s`, blue: '' }])]; }
    const s = this.sides(this.phase === 'auton' && this.kind === 'h2h'); return [{ label: 'Blocks', red: s.red.blocks, blue: s.blue.blocks }, { label: 'Control zones', red: s.red.bonus, blue: s.blue.bonus }, { label: 'Parked', red: s.red.park, blue: s.blue.park }, ...(this.frozen && (this.frozen.red.worlds || this.frozen.blue.worlds) ? [{ label: 'Championship win point', red: this.frozen.red.worlds ? 'yes' : 'no', blue: this.frozen.blue.worlds ? 'yes' : 'no' }] : [])];
  }
  tasks(): Record<Alliance, Task[]> | null {
    if (this.kind !== 'h2h') return null; const w = this.frozen ?? this.win(), u = AWP.usual, list = (q: WinPoint): Task[] => [{ text: 'Own blocks scored', ok: q.blocks >= u.blocks, have: q.blocks, need: u.blocks }, { text: 'Goals with an own block', ok: q.goals >= u.goals, have: q.goals, need: u.goals }, { text: 'Own blocks out of your loaders', ok: q.taken >= u.loaders, have: q.taken, need: u.loaders }, { text: 'No robot at your park zone', ok: q.clear }, { text: 'No rule broken in autonomous', ok: q.clean }]; return { red: list(w.red), blue: list(w.blue) };
  }
  board(): PushBoard {
    const q = this.now(), gs = goals(q.l), in_ = this.w.inGoals(), rows = GOALS.map(g => this.w.pieces.flatMap((b, i) => { const l = in_[i]; return l?.goal === g.id && !this.wait.has(b.body) ? [{ c: b.color, zone: l.zone, x: this.w.pos(b)[0] }] : []; }).sort((a, b) => a.x - b.x).map(({ c, zone, x }) => ({ c, zone, at: Math.round((50 * x) / (g.half * Math.cos(g.a))) / 50 })));
    return { goals: gs.map((g, i) => ({ ...g, name: GOALS[i].name, row: rows[i] })), loaders: this.w.tubes(this.wait).map(t => t.map(b => b.color)), parked: q.parked, worlds: { red: !!this.frozen?.red.worlds, blue: !!this.frozen?.blue.worlds }, skills: this.skills ? this.skillsNow() : null };
  }
}
