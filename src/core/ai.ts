// The computer players. A Brain weighs everything worth doing by points per second, does the best one with its Pilot, and
// thinks again as soon as that is done or no longer makes sense. It drives a normal robot through its motors.
import { GOALS, HALF, LOADERS, QUADS, TOGGLES, inMidfield, isSkills, quadAlliance, type Alliance, type Color, type Goal, type Quadrant } from './field.ts';
import type { Match } from './match.ts';
import { Board, Pilot, restHeight, type Held, type Pose3, type Pt, type Style, type Task } from './pilot.ts';
import { plan, type PlanState, type Step } from './plan.ts';
import type { RobotSim } from './sim.ts';

export type Level = 'easy' | 'medium' | 'hard' | 'extreme';
export const LEVELS: { id: Level; name: string; about: string }[] = [
  { id: 'easy', name: 'Easy', about: 'Drives slowly and misjudges things. Stacks near its own side, turns its own toggles and leaves yours alone.' },
  { id: 'medium', name: 'Medium', about: 'A steady club driver. Uses the loaders, turns toggles now and then and parks at the end.' },
  { id: 'hard', name: 'Hard', about: 'Quick and precise. Covers your colours, takes your toggles, pins you when it can and plans the closing seconds.' },
  { id: 'extreme', name: 'Extreme', about: 'Full speed, no pauses, no mistakes. Builds its yellows where it can hold them, blocks and pins within the rules, and spoils your best toggle at the buzzer.' },
];
interface Skill extends Style { /** seconds of thought between jobs */ think: number; /** how much it cares about taking points away from you */ deny: number; /** how often it misjudges what is best, 0 to 1 */ fuzz: number; /** goes for toggles on your side */ raid: boolean; /** seconds before the end by which it wants to be parked */ early: number; /** times its toggles against what rivals can still undo, and guards them */ clever: boolean; /** builds its yellows in one quadrant that it can hold */ anchor: boolean; /** drives its autonomous like a routine it has rehearsed: no pauses, at the limit of its tyres */ drilled: boolean }
const SKILL: Record<Level, Skill> = {
  easy: { speed: 0.36, sloppy: 0.006, dwell: 0.25, think: 0.35, deny: 0, fuzz: 0.6, raid: false, early: 6, clever: false, anchor: false, drilled: false },
  medium: { speed: 0.5, sloppy: 0.003, dwell: 0.15, think: 0.25, deny: 0.5, fuzz: 0.25, raid: true, early: 2.5, clever: false, anchor: false, drilled: false },
  hard: { speed: 0.8, sloppy: 0.001, dwell: 0.04, think: 0.08, deny: 1, fuzz: 0.08, raid: true, early: 1, clever: true, anchor: false, drilled: true },
  extreme: { speed: 1, sloppy: 0, dwell: 0, think: 0, deny: 1, fuzz: 0, raid: true, early: 0.5, clever: true, anchor: true, drilled: true },
};
const col = (a: Alliance): Color => (a === 'red' ? 'R' : 'B'), GOAL_NAME = ['the Midfield', 'Red 2', 'Red 1', 'Red 3', 'Red 4', 'Blue 2', 'Blue 1', 'Blue 3', 'Blue 4'];
/** Which half of a standing pin is on top, and which end of a cup is see-through. */
interface Load { up: Color; down: Color; cup: null | { clearTop: boolean } }
/** One thing worth doing. */
interface Job { id: string; text: string; worth: number; time: number; run: () => Task; /** false once it makes no sense any more */ still: () => boolean; claims: string[]; ends: Pt }
/** What team mates have already set their mind on. */
export class Team {
  claims = new Map<string, number>();
  /** Where the computer players of this side started, by robot. */ players = new Map<number, Pt>();
  /** What a partner who runs a routine is going to do in autonomous, by robot. Metres, and seconds from the start. */ routines = new Map<number, { goals: number[]; toggles: Quadrant[]; path: (Pt & { t: number })[] }>();
}
export const teamsFor = () => ({ red: new Team(), blue: new Team() });

export class Brain {
  readonly pilot: Pilot; /** what it is doing, in words */ say = ''; done = { grabs: 0, places: 0, flips: 0, failed: 0 };
  private skill: Skill; private job: Job | null = null; private task: Task | null = null; private pause = 0; private avoid = new Map<string, { until: number; n: number }>(); private parked = false; private col: Color; private can: ReturnType<typeof Pilot.can>;
  constructor(readonly r: RobotSim, readonly match: Match, readonly board: Board, private team: Team, readonly level: Level, private rand: () => number) {
    this.skill = { ...SKILL[level] }; this.pilot = new Pilot(r, match, board, this.skill, rand); this.col = col(r.place.alliance); this.can = Pilot.can(r); this.pilot.first = q => !this.team.players.has(q.index) || q.index < r.index; this.pilot.foresee = (q, t) => this.ahead(q, t); this.from = { x: r.pos[0], y: r.pos[1] }; if (this.can.stack) team.players.set(r.index, this.from);
    this.pilot.keepOut = (x, y) => match.phase === 'auton' && match.kind === 'h2h' && (this.pilot.side * (x + y)) / Math.SQRT2 > -0.03; // SG7
  }
  private get left() { const m = this.match; return !Number.isFinite(m.clock) ? 90 : m.clock; }
  private get last() { return this.match.kind === 'h2h' && this.match.phase === 'driver'; }
  /** Drops whatever it was doing, for example when the period changes. */
  reset() { this.end(); this.pilot.wanted.clear(); this.yielding = false; this.parked = false; this.closing = false; this.pause = 0; }
  private end() { for (const [k, i] of this.team.claims) if (i === this.r.index) this.team.claims.delete(k); for (let i = 0; i < LOADERS.length; i++) if (this.job?.claims.includes('load' + i)) this.r.sim.sleeveUp[i] = false; this.job = null; this.task = null; }
  tick() {
    const P = this.pilot; P.tick(); if (this.r.tipped) { this.end(); this.say = 'Tipped over'; this.r.stopAll(); return; }
    if (this.pinning() && !this.yielding) { const q = this.pinned!; this.yielding = true; this.end(); this.parked = false; this.start({ id: 'yield', text: 'Giving way', worth: 0, time: 1, run: () => P.giveWay({ x: q.pos[0], y: q.pos[1] }), still: () => true, claims: [], ends: P.pos }); }
    if (this.last && !this.parked && !this.yielding && !this.job?.id.startsWith('spoil') /* timed to end with the match */ && this.left < P.eta(this.parkAt() ?? P.pos) + this.skill.early && !(this.job && this.job.time - (P.time - this.began) < this.left - 0.2 && this.job.worth > 14) && !(this.closing && this.job)) { this.closing = true; this.end(); this.think(); if (!this.job) this.park(); }
    this.beached = P.aloft && this.job?.id !== 'rock' ? this.beached + 1 : 0; if (this.beached > 90) { this.parked = false; this.start({ id: 'rock', text: 'Getting off a goal', worth: 0, time: 1, run: () => P.rock(), still: () => true, claims: [], ends: P.pos }); }
    if (Math.round(P.time * 100) % 20 === 0) this.watch();
    if (this.last && this.parked && this.skill.clever && this.job?.id === 'park' && Math.round(P.time * 100) % 10 === 0) { const j = this.evict(); if (j) { this.start(j); this.parked = false; this.closing = true; } }
    if (this.last && this.left > 3 && !this.parked && !this.yielding && this.job?.id !== 'shake' && Math.round(P.time * 100) % 10 === 0) { // a piece that toppled onto its back has to go before the referee counts it (SG6)
      this.riding = P.rider() ? this.riding + 1 : 0; const [x, y] = this.r.pos; if (this.riding > 2 && !this.banned('shake') && Math.max(Math.abs(x), Math.abs(y)) < HALF - 0.32 && GOALS.every(g => Math.hypot(g.x - x, g.y - y) > 0.48) && this.match.sim.robots.every(q => q === this.r || Math.hypot(q.pos[0] - x, q.pos[1] - y) > 0.65)) this.start({ id: 'shake', text: 'Shaking off a piece', worth: 0, time: 1, run: () => P.shake(), still: () => true, claims: [], ends: P.pos });
    }
    if (this.job && !this.parked && Math.round(P.time * 100) % 10 === 0 && !this.job.still()) this.end();
    if (!this.task) { if (this.pause > 0) { this.pause -= 0.01; P.stop(); return; } this.think(); if (!this.task) { this.pause = 0.15; P.stop(); return; } }
    const n = this.task!.next(); if (!n.done) return; const id = this.job?.id ?? '';
    if (n.value) { this.avoid.delete(id); if (id.startsWith('pin')) { this.avoid.set(id, { until: P.time + 7, n: 0 }); this.pinned = null; this.count = 0; const q = this.match.sim.robots[+id.slice(3)]; this.yielding = true; this.start({ id: 'yield', text: 'Letting an opponent go', worth: 0, time: 1, run: () => P.giveWay({ x: q.pos[0], y: q.pos[1] }), still: () => true, claims: [], ends: P.pos }); return; } if (id.startsWith('grab')) this.done.grabs++; else if (id.startsWith('place')) this.done.places++; else if (id.startsWith('flip')) { this.done.flips++; this.flipped.set(id.slice(4) as Quadrant, P.time); } } else { this.done.failed++; this.ban(id); const l = this.job?.claims.find(c => c.startsWith('load')); if (l && l !== id) this.ban(l); }
    this.yielding = false; this.end(); this.pause = this.skill.think * (0.6 + 0.8 * this.rand());
  }
  /** ticks without a wheel on the floor */ private beached = 0; private pinned: RobotSim | null = null; private count = 0; private yielding = false;
  /** GG17: true once a rival has been held against something for two seconds. Counts on until they are two feet apart. */
  private pinning(): boolean {
    const m = this.match; if (m.kind !== 'h2h' || m.phase !== 'driver') { this.count = 0; this.pinned = null; return false; } const [x, y] = this.r.pos;
    if (this.pinned && Math.hypot(this.pinned.pos[0] - x, this.pinned.pos[1] - y) > 0.8) { this.pinned = null; this.count = 0; }
    for (const q of m.sim.robots) {
      if (q.place.alliance === this.r.place.alliance) continue; const dx = q.pos[0] - x, dy = q.pos[1] - y, d = Math.hypot(dx, dy); if (d > 0.5 || q.speed > 0.25) continue; const bx = q.pos[0] + (dx / d) * 0.3, by = q.pos[1] + (dy / d) * 0.3;
      if (Math.abs(bx) > HALF || Math.abs(by) > HALF || GOALS.some(g => Math.hypot(g.x - bx, g.y - by) < 0.14)) { if (this.pinned !== q) { this.pinned = q; this.count = 0; } this.count += 0.01; break; }
    } return this.count > 2;
  }
  /** it has made its last choice: finish that, then park */ private closing = false; private began = 0; /** times each toggle was taken away again */ private lost = new Map<Quadrant, number>(); private had = new Map<Quadrant, Color>(); private flipped = new Map<Quadrant, number>();
  private watch() { for (const q of QUADS) { const c = this.match.sim.toggleColor(q); if (c === 'Y') continue; if (this.had.get(q) === this.col && c !== this.col) this.lost.set(q, (this.lost.get(q) ?? 0) + 1); this.had.set(q, c); } }
  private ban(id: string) { const a = this.avoid.get(id), n = (a?.n ?? 0) + 1; this.avoid.set(id, { until: this.pilot.time + Math.min(20, 3 * n * n), n }); }
  private banned(id: string) { return (this.avoid.get(id)?.until ?? 0) > this.pilot.time; }
  private taken(id: string) { const i = this.team.claims.get(id); return i !== undefined && i !== this.r.index; }
  private start(j: Job) { this.end(); this.job = j; this.task = j.run(); this.say = j.text; this.began = this.pilot.time; for (const c of j.claims) this.team.claims.set(c, this.r.index); }

  // ---------- what things are worth ----------
  /** Who will own the yellow halves of a goal when it counts, from -1 (them) to 1 (us). */
  private owner(g: Goal): number {
    const t = this.left, late = this.match.phase === 'auton' ? 1 : Math.max(0, Math.min(1, (35 - t) / 25)); if (g.quad === 'M') return this.match.phase === 'auton' ? 0 : 0.15; // whoever has more robots there at the end
    if (this.skill.anchor && this.last) return this.bases.includes(g.quad) ? 0.9 : 0.25; // one quadrant can be held to the end, four cannot
    const c = this.match.sim.toggleColor(g.quad), mine = c === this.col, home = quadAlliance(g.quad) === this.r.place.alliance ? 0.1 : 0, fought = this.lost.get(g.quad) ?? 0;
    // Early on nobody owns a toggle for good, least of all one that has already changed hands. Near the end it is what it is.
    const now = (fought ? 0.4 : mine ? 0.7 : c === 'Y' ? 0.35 : this.can.flip && this.skill.raid ? 0.15 : -0.5) + home; return now + ((mine ? 1 : c === 'Y' ? 0 : -1) - now) * late;
  }
  /** The quadrant it builds its yellows in and holds to the end, next to its own loaders. Two partners can hold two. */
  private get bases(): Quadrant[] { const two = this.match.sim.robots.filter(q => q.place.alliance === this.r.place.alliance).length > 1; return this.r.place.alliance === 'red' ? (two ? ['W', 'S'] : ['W']) : two ? ['E', 'N'] : ['E']; }
  private worth(c: Color, g: Goal) { if (c === 'Y') { const o = this.owner(g); return 10 * (o < 0 ? o * this.skill.deny : o); } return c === this.col ? 5 : -5 * this.skill.deny; }
  private look(i: number): [Color, Color] { const p = this.match.sim.pins[i], up = this.match.sim.state(p).axis[2] > 0; return up ? [p.top, p.bottom] : [p.bottom, p.top]; }
  /** Points gained by adding a load to a goal, or null when it does not go there. */
  private gain(goal: number, l: Load): number | null {
    const g = GOALS[goal], st = this.board.stacks[goal], n = st.items.length, top = st.items.at(-1); if (st.junk || (g.color !== 'black' && g.color !== this.r.place.alliance)) return null; if (this.match.endgame && goal === 0) return null; // SG9, SG12
    if (l.cup) { if (n % 2 === 0) return null; const hidden = l.cup.clearTop ? -this.worth(this.look(top!.i)[0], g) : 0; return hidden + this.worth(l.up, g) + (l.cup.clearTop ? this.worth(l.down, g) : 0); }
    if (n % 2) return null; return this.worth(l.up, g) + (top && !top.up ? this.worth(l.down, g) : 0) + (n ? 0 : 2);
  }
  /** Highest the lift can set a load down on this goal. `hang` is how far the piece sits above the grip. */
  private fits(goal: number, hang: number) { const n = this.board.stacks[goal].items.length; return restHeight(goal, n) + 0.095 - hang <= this.pilot.o.gripZ + this.r.kin.topIn * 0.0254; }
  private carrying(h: Held): Load | null { if (h.pin === null) return null; const [up, down] = this.look(h.pin); return { up, down, cup: h.cup === null ? null : { clearTop: this.match.sim.state(this.match.sim.cups[h.cup]).axis[2] < 0 } }; }
  private name = (g: number) => GOAL_NAME[g];

  // ---------- autonomous ----------
  private from: Pt = { x: 0, y: 0 }; /** what it means to do after this step */ private script: Step[] = [];
  /** Its own quadrants, or only the nearer one when a partner looks after the other. */
  private quads(): { mine: Quadrant[]; help: Quadrant[] } {
    const home = QUADS.filter(q => quadAlliance(q) === this.r.place.alliance), mate = this.match.sim.robots.find(q => q !== this.r && q.place.alliance === this.r.place.alliance && !q.tipped); if (!mate) return { mine: home, help: [] };
    if (this.team.routines.has(mate.index)) return { mine: home, help: [] }; if (!this.team.players.has(mate.index)) return { mine: home, help: [] };
    const other = this.team.players.get(mate.index)!, off = (p: Pt) => { const [a, b] = home.map(q => Math.hypot(p.x - TOGGLES[q].x, p.y - TOGGLES[q].y)); return a - b; }, first = off(this.from) - off(other) || this.r.index - mate.index, i = first < 0 ? 0 : 1; return { mine: [home[i]], help: [home[1 - i]] };
  }
  /** Where a partner that runs a routine will be `t` seconds from now. It may run early or late, so its real place on the path counts, not the clock. */
  private ahead(q: RobotSim, t: number): Pt | null {
    const path = this.team.routines.get(q.index)?.path; if (!path || path.length < 2 || this.match.phase !== 'auton') return null; const now = 15 - this.left, [x, y] = q.pos; let best = 0.3, at = -1;
    for (let k = 1; k < path.length; k++) { const a = path[k - 1], b = path[k]; if (b.t < now - 2.5 || a.t > now + 1.5) continue; const dx = b.x - a.x, dy = b.y - a.y, f = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / Math.max(1e-9, dx * dx + dy * dy))), s = a.t + (b.t - a.t) * f, off = Math.hypot(a.x + dx * f - x, a.y + dy * f - y) + 0.05 * Math.abs(s - now); if (off < best) { best = off; at = s; } }
    if (at < 0) return null; const s = at + t, k = path.findIndex(p => p.t >= s); if (k < 0) return path.at(-1)!; if (!k) return path[0]; const a = path[k - 1], b = path[k], f = (s - a.t) / Math.max(1e-6, b.t - a.t); return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
  /** Whether a partner's routine brings it near this place between two moments, in seconds from the start. Once the routine is over its robot stands where it is. */
  private crossed(p: Pt, t0: number, t1: number, near = 0.5): boolean {
    for (const [i, { path }] of this.team.routines) {
      const last = path.at(-1); if (!last) continue; const over = 15 - this.left > last.t + 0.5, [x, y] = this.match.sim.robots[i].pos; if (t1 >= last.t && Math.hypot((over ? x : last.x) - p.x, (over ? y : last.y) - p.y) < near) return true;
      for (let k = 1; k < path.length; k++) { const a = path[k - 1], b = path[k]; if (b.t < t0 || a.t > t1) continue; const dx = b.x - a.x, dy = b.y - a.y, f = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / Math.max(1e-9, dx * dx + dy * dy))); if (Math.hypot(a.x + dx * f - p.x, a.y + dy * f - p.y) < near) return true; }
    }
    return false;
  }
  /** The next step of the best routine from here, for its own quadrants alone. */
  private rehearsed(h: Held): Job | null {
    const P = this.pilot, b = this.board, S = this.skill, a = this.r.place.alliance, side = P.side, { mine, help } = this.quads(), v = 0.75 * Math.min(1.15, P.top / 1.5) * S.speed, slow = S.dwell + S.think * 0.8, tank = P.holo ? 0 : 1;
    const quad = (p: Pt): Quadrant => { const half = help[0] && Math.abs(Math.abs(p.x) - Math.abs(p.y)) < 0.15 ? Math.hypot(p.x, p.y) > 1.2 === ['W', 'E'].includes(mine[0]) : null; /* two stand on the border: partners take one each */ return half !== null ? (half ? mine[0] : help[0]) : Math.abs(p.x) > Math.abs(p.y) ? (p.x < 0 ? 'W' : 'E') : p.y < 0 ? 'S' : 'N'; }, deep = (p: Pt) => (-side * (p.x + p.y)) / Math.SQRT2 > 0.12; // pieces on the line are nobody's
    const mates = [...this.team.routines.values()], now = 15 - this.left, held = this.carrying(h), as = (l: Load) => ({ up: l.up, down: l.down, cup: !!l.cup, clearTop: !!l.cup?.clearTop });
    const busy = (p: Pt, t: number) => this.crossed(p, now + t - 1.2, now + t + 1.2), done = (p: Pt) => mates.every(m => now > Math.max(...m.path.filter(q => Math.hypot(q.x - p.x, q.y - p.y) < 0.5).map(q => q.t), 0) + 0.6);
    const make = (quads: Quadrant[]): PlanState => ({
      time: this.left + 0.3, pos: P.pos, colour: this.col, held: held && as(held), busy: mates.length ? busy : undefined, pace: { v, grab: 0.85 + slow + tank * 0.6, place: 1.2 + slow + tank * 0.8, lift: 0.05, flip: 1.1 + S.think * 0.8 + tank * 1.3 },
      toggles: quads.map(q => ({ quad: q, at: P.atToggle(q), mine: this.match.sim.toggleColor(q) === this.col || (mates.some(m => m.toggles.includes(q)) && !done(P.atToggle(q))), can: this.can.flip && !this.banned('flip' + q) && !this.taken('flip' + q) })),
      goals: GOALS.filter(g => quads.includes(g.quad as Quadrant) && (done(g) || !mates.some(m => m.goals.includes(g.id)))).map(g => {
        const st = b.stacks[g.id], n = st.items.length, top = st.items.at(-1), halves: [number, number, number] = [0, 0, 0], shows = (c: Color) => { halves[c === this.col ? 0 : c === 'Y' ? 1 : 2]++; }; st.items.forEach((q, k) => { if (q.kind !== 'pin') return; const [up, down] = this.look(q.i), over = st.items[k + 1], under = st.items[k - 1]; if (!(over && !over.up)) shows(up); if (under && !under.up) shows(down); });
        let room = n; if (!st.junk && (g.color === 'black' || g.color === a) && !this.banned('place' + g.id) && !this.taken('goal' + g.id)) while (room < 12 && restHeight(g.id, room) + 0.095 + (room % 2 ? 0 : 0.028) <= P.o.gripZ + this.r.kin.topIn * 0.0254) room++;
        return { id: g.id, x: g.x, y: g.y, quad: g.quad as Quadrant, n, top: top?.kind === 'pin' ? this.look(top.i)[0] : null, clearTop: top?.kind === 'cup' && !top.up, halves, room };
      }),
      units: b.units.filter(u => u.loader === null && (u.cup === null || P.hand.cups) && P.gets(u) && this.can.stack && quads.includes(quad(u)) && deep(u) && !(mates.length && this.crossed(u, now + 0.3, 15, 0.42)) /* its partner comes by there: it may want that piece */ && !this.banned('grab' + u.id) && !this.taken(u.id) && !this.taken('pin' + u.pin)).flatMap(u => { const above = u.cup === null && u.z > 0.15 && P.holo && (P.hand.kind === 'claw' || P.hand.kind === 'clamp') /* plucked from its cup, straight at the wall */, st = u.beside || (above && Math.max(Math.abs(u.x), Math.abs(u.y)) > HALF - 0.12) ? { bad: u.beside ? 4 : 1.5 } : P.stance(u, 0.235, [u.id, 'pin' + u.pin, 'cup' + u.cup], 0.12); if (!st || st.bad > 7) return []; const [up, down] = this.look(u.pin); return [{ unit: u, slow: st.bad * 0.12, after: above || u.beside ? quad(u) : undefined, piece: { up, down, cup: u.cup !== null, clearTop: u.cup !== null && this.match.sim.state(this.match.sim.cups[u.cup]).axis[2] < 0 } }]; }),
    });
    let next = plan(make(mine), this.script); if (!next.length && help.length && this.left > 3) next = plan(make([...mine, ...help])); this.script = next.slice(1); const step = next[0]; P.wanted = new Set(this.script.flatMap(q => (q.kind === 'grab' && q.unit.cup !== null ? ['cup' + q.unit.cup, 'pin' + q.unit.pin] : [])));
    if (!step) return null; const m = this.match, stay = { worth: 1, time: 2 };
    if (step.kind === 'flip') { const q = step.quad; return { ...stay, id: 'flip' + q, text: `Turning a toggle ${a}`, run: () => P.flip(q, this.col), still: () => true, claims: ['flip' + q], ends: P.atToggle(q) }; }
    if (step.kind === 'place') { const g = step.goal, n = b.stacks[g].items.length; return { ...stay, id: 'place' + g, text: `Stacking on ${this.name(g)}`, run: () => P.place(g), still: () => b.read().stacks[g].items.length >= n, claims: ['goal' + g], ends: GOALS[g] }; }
    const u = step.unit; return { ...stay, id: 'grab' + u.id, text: u.cup === null ? 'Fetching a pin' : 'Fetching a cup and pin', run: () => P.grab(u), still: () => m.phase === 'auton', claims: [u.id, 'pin' + u.pin], ends: u };
  }

  // ---------- choosing ----------
  private think() {
    const P = this.pilot, b = this.board.read(), m = this.match, h = b.held(this.r), jobs: Job[] = [], me = P.pos, speed = P.top * this.skill.speed * 0.75, trip = (a: Pt, c: Pt) => Math.hypot(a.x - c.x, a.y - c.y) / speed, slow = this.skill.dwell * 2 + this.skill.think;
    const has = h.pin !== null || h.cup !== null, near = has && !m.sim.bare ? GOALS.find(g => Math.hypot(g.x - P.grip.x, g.y - P.grip.y) < 0.06) : undefined, load = this.carrying(h), side = (p: Pt) => !P.keepOut(p.x * 1.05, p.y * 1.05);
    if (near && P.grip.z < restHeight(near.id, b.stacks[near.id].items.length) + 0.05) return this.start({ id: 'letgo', text: 'Letting go', worth: 1, time: 1, run: () => P.letGo(), still: () => true, claims: [], ends: me }); // broke off while placing
    const drill = m.phase === 'auton' && m.kind === 'h2h' && !m.sim.bare; P.style = drill && this.skill.drilled ? { ...this.skill, swift: true } : this.skill; if (drill) { const j = this.rehearsed(h); if (j) return this.start(j); }
    if (drill) { /* its own quadrants have nothing more to give */ } else if (has) for (const g of GOALS) {
      const id = 'place' + g.id; if (this.banned(id) || this.taken('goal' + g.id) || !side(g)) continue; const v = load ? this.gain(g.id, load) : h.cup !== null && b.stacks[g.id].items.length % 2 && m.sim.state(m.sim.cups[h.cup]).axis[2] < 0 ? (g.color === 'black' || g.color === this.r.place.alliance ? -this.worth(this.look(b.stacks[g.id].items.at(-1)!.i)[0], g) : null) : null;
      if (v === null || v <= 0) continue; const s = P.spot(g.id, h); if (!s || (g.id === 0 && this.last && this.left < 10.3 + P.eta(s, s.yaw) + 1.5)) continue; /* SG12 */ const n = b.stacks[g.id].items.length;
      jobs.push({ id, text: `Stacking on ${this.name(g.id)}`, worth: v, time: P.eta(s, s.yaw) + 1.5 + slow + s.bad * 0.2, run: () => P.place(g.id), still: () => b.read().stacks[g.id].items.length >= n && (this.match.phase !== 'driver' || !(m.endgame && g.id === 0)), claims: ['goal' + g.id], ends: g });
    } else if (this.can.stack || (P.hand.kind && this.r.kin.stages)) {
      const best = (from: Pt, hang: number, loads: Load[]) => { let top = { v: 0, t: 1, rate: 0, goal: -1, load: loads[0] }; for (const g of GOALS) { if (this.banned('place' + g.id) || this.taken('goal' + g.id) || !side(g) || !this.fits(g.id, hang - 0.006)) continue; for (const l of loads) { const v = this.gain(g.id, l); if (v === null || v <= 0) continue; const t = trip(from, g) + 1.7 + slow; if (v / (t + 2) > top.rate) top = { v, t, rate: v / (t + 2), goal: g.id, load: l }; } } return top; };
      for (const u of b.units) { if ((u.cup !== null && !P.hand.cups) || !P.gets(u) || (u.beside && ( GOALS.some(g => g.color !== 'black' && g.color !== this.r.place.alliance && Math.hypot(g.x - u.x, g.y - u.y) < 0.66)))) continue; // SG9: no room to pull out without touching their goal

        const id = 'grab' + u.id; if (LOADERS.some(l => l.alliance !== this.r.place.alliance && Math.hypot(l.x - u.x, l.y - u.y) < 0.5)) continue; /* SG13 */ if (this.banned(id) || (u.loader !== null && this.banned('load' + u.loader)) || this.taken(u.id) || this.taken('pin' + u.pin) || !side(u)) continue; if (u.loader !== null && (LOADERS[u.loader].alliance !== this.r.place.alliance || this.taken('load' + u.loader))) continue; const st = u.beside ? { ...P.pos, x: u.x * 0.86, y: u.y * 0.86, yaw: Math.abs(u.x) > Math.abs(u.y) ? (u.x > 0 ? 0 : Math.PI) : (Math.sign(u.y) * Math.PI) / 2, bad: 4 } : u.loader === null ? P.stance(u, 0.235, [u.id, 'pin' + u.pin, 'cup' + u.cup], 0.12) : { x: u.x, y: u.y, yaw: 0, bad: 0 }; if (!st || st.bad > 7) continue;
        const [up, down] = this.look(u.pin), clearTop = u.cup !== null && m.sim.state(m.sim.cups[u.cup]).axis[2] < 0, k = best(u, u.cup === null ? -0.028 : 0, [{ up, down, cup: u.cup === null ? null : { clearTop } }]); if (k.goal < 0) continue; const t = P.eta(st, st.yaw) + 1.0 + slow + st.bad * 0.25;
        jobs.push({ id, text: u.cup === null ? 'Fetching a pin' : 'Fetching a cup and pin', worth: k.v * this.race(u, t), time: t + k.t, run: u.loader === null ? () => P.grab(u) : () => P.collect(u.loader!, () => {}, (this.avoid.get(id)?.n ?? 0) + (this.avoid.get('load' + u.loader)?.n ?? 0) > 0), still: () => b.read().units.some(q => q.id === u.id && Math.hypot(q.x - u.x, q.y - u.y) < 0.08) || this.board.held(this.r).pin !== null || P.hand.closed || P.hand.full || (P.hand.kind !== 'claw' && Math.hypot(P.grip.x - u.x, P.grip.y - u.y) < 0.16) /* rollers pull it along before they have it */ || P.time - this.began < 0.1, claims: [u.id, 'pin' + u.pin, ...(u.loader === null ? [] : ['load' + u.loader])], ends: k.goal < 0 ? u : GOALS[k.goal] });
      }
      const inv = m.loads[this.r.place.alliance]; if (P.hand.cups && P.hand.kind !== 'above' && (m.phase === 'driver' || (isSkills(m.kind) && m.phase === 'auton')) && inv.pins.length && inv.cups.length && Number.isFinite(m.clock)) LOADERS.forEach((l, i) => {
        if (l.alliance !== this.r.place.alliance || this.taken('load' + i) || this.banned('load' + i) || b.units.some(u => u.loader === i)) return; const mess = b.loose.some(o => Math.hypot(o.x - l.x, o.y - l.y) < 0.13); // has to be cleared first
        const pin = m.sim.pins[inv.pins[0]], c = pin.top === 'Y' ? pin.bottom : pin.top, other: Color = pin.top === 'Y' && pin.bottom === 'Y' ? 'Y' : 'Y', from = { x: Math.sign(l.x) * (HALF - 0.051), y: l.y }, k = best(from, 0, [false, true].flatMap(flip => [false, true].map((clearTop): Load => ({ up: flip ? other : c, down: flip ? c : other, cup: { clearTop } })))); if (k.goal < 0) return;
        const stand = { x: l.x - Math.sign(l.x) * 0.4, y: l.y }, t = P.eta(stand, l.x < 0 ? Math.PI : 0) + 1.3 + slow;
        jobs.push({ id: 'load' + i, text: 'Getting a match load', worth: k.v, time: t + k.t + (mess ? 3.5 : P.clutter(i).length ? 2.5 : 0) * (P.holo ? 1 : 2), claims: ['load' + i], ends: GOALS[k.goal], still: () => true, run: () => P.collect(i, () => { m.load(i, 'both', 'any', k.load.up === 'Y' && c !== 'Y', !k.load.cup!.clearTop); }) });
      });
    }
    if (this.can.flip && !drill) for (const q of QUADS) {
      const id = 'flip' + q, home = quadAlliance(q) === this.r.place.alliance, now = m.sim.toggleColor(q), at = P.atToggle(q); if (now === this.col || this.banned(id) || this.taken(id) || !side(at) || (!home && !this.skill.raid)) continue;
      const auton = m.phase === 'auton', yellow = this.yellow(q), fought = this.lost.get(q) ?? 0, late = auton ? 1 : Math.max(0, Math.min(1, (34 - this.left) / 20)), swing = now === 'Y' ? 1 : 1 + this.skill.deny, keep = late + (1 - late) * (fought ? 0.04 : 0.15) * 0.2; if ((late < 0.3 || !this.skill.clever) && P.time - (this.flipped.get(q) ?? -99) < (this.skill.clever ? 14 : 22)) continue; // it would only be turned back
      const eta = P.eta(at, at.yaw) + 1.3, hold = !this.skill.clever || auton ? keep : this.left - eta < this.rival(at) ? 1 : late < 0.05 ? keep : 0.35; const v = 10 * yellow * swing * hold + (this.left > 40 && !fought ? (home ? 6 : 1) * 0.2 : 0);
      if (v > 0) jobs.push({ id, text: `Turning a toggle ${this.r.place.alliance}`, worth: v, time: eta, run: () => P.flip(q, this.col), still: () => (m.sim.toggleColor(q) !== this.col || P.time - this.began > 1) && !(this.skill.clever && this.left > 5 && P.time - this.began > 0.8 && this.guarded(at)), claims: [id], ends: at });
    }
    const end = this.parkAt(), home = this.parkGain(); for (const j of jobs) {
      j.worth *= 1 + this.skill.fuzz * (this.rand() * 2 - 1); if (!this.last) { if (j.time > this.left + 0.3) j.worth *= 0.1; continue; }
      const spare = this.left - j.time; if (spare < 0.3) j.worth = 0; else if (end && spare < trip(j.ends, end) + 0.5 + this.skill.early) j.worth -= home;
    }
    if (this.skill.clever && this.can.flip && this.last && this.left < 6) { const other = jobs.filter(j => !j.id.startsWith('flip') && j.worth > 0).sort((a, b) => b.worth / (b.time + 0.6) - a.worth / (a.time + 0.6))[0], j = this.spoiler() ?? (this.left < 3 /* guarding for longer only lets the rivals turn the others */ ? this.lockdown(jobs, other) : null); if (j) return this.start(j); if (this.parked) return; }
    if (this.skill.clever && this.can.flip && this.last && this.left < 34) { // the closing seconds are a game of their own: think it through
      const other = jobs.filter(j => !j.id.startsWith('flip') && j.worth > 0).sort((a, b) => b.worth / (b.time + 0.6) - a.worth / (a.time + 0.6))[0], plan = this.endgame(other), flip = jobs.find(j => j.id === 'flip' + plan.q);
      if (plan.move === 'flip' && flip) return this.start(flip); if (plan.move === 'other' && other) return this.start(other);
      if (plan.move === 'hold') { const at = this.post(plan.q!), from = P.time; return this.start({ id: 'guard' + plan.q, text: 'Guarding a toggle', worth: 20, time: 1, run: () => P.guard(at, 0.6, () => this.last && this.left < 0.8), still: () => m.sim.toggleColor(plan.q!) === this.col && P.time - from < 4, claims: ['flip' + plan.q], ends: at }); }
      if (other) return this.start(other); if (this.left < 5 || this.parkAt() === null) return this.park();
    }
    let pick: Job | null = null, top = 0; for (const j of jobs) { const rate = j.worth / (j.time + 0.6); if (rate > top) { top = rate; pick = j; } } if (pick) return this.start(pick);
    if (has && this.left > 4) return this.start({ id: 'drop', text: 'Letting go', worth: 1, time: 1, run: () => { this.ban('grab' + (h.cup === null ? 'pin' + h.pin : 'cup' + h.cup)); this.ban('grab' + (h.cup === null ? 'pin' + h.pin : 'cup' + h.cup)); return P.drop(); }, still: () => true, claims: [], ends: me });
    if (this.last && this.left < (this.skill.clever && this.can.flip ? 5 : 25)) return this.park();
    // Nothing to gain: wait near the middle of its own side, out of everybody's way.
    // In autonomous it waits by its own loader, ready for the first match load.
    if (this.last && this.skill.clever && !has) { const j = this.harass(); if (j) return this.start(j); }
    if (m.phase === 'driver' && m.kind === 'h2h' && this.skill.clever && this.can.flip && !has) { // or keep rivals off the toggle that decides the most, one that no partner looks after
      const q = QUADS.filter(q => m.sim.toggleColor(q) === this.col && this.yellow(q) > 0 && !this.taken('flip' + q) && !this.banned('guard' + q)).sort((x, y) => this.yellow(y) - this.yellow(x) || trip(me, P.atToggle(x)) - trip(me, P.atToggle(y)))[0];
      if (q) { const at = this.post(q); return this.start({ id: 'guard' + q, text: 'Guarding a toggle', worth: 1, time: 1, run: () => P.guard(at, 0.5, () => this.last && this.left < 0.8), still: () => m.sim.toggleColor(q) === this.col, claims: ['flip' + q], ends: at }); }
    }
    if (this.last && m.kind === 'h2h' && !this.skill.clever && !has) { // or drives its rounds past its own toggles
      const own = QUADS.filter(q => quadAlliance(q) === this.r.place.alliance), q = [own[this.rounds % 2], own[(this.rounds + 1) % 2]].find(q => !this.taken('spot' + q)); this.rounds++;
      if (q) { const at = P.atToggle(q, 0.3); return this.start({ id: 'round', text: 'Watching its toggles', worth: 0, time: 2, run: function* () { yield* P.go(at, { near: 0.12, turn: 0.5, limit: 5 }); yield* P.guard(at, 0.6); return true; }, still: () => true, claims: ['spot' + q], ends: at }); }
    }
    const idle = m.phase === 'auton' && m.kind === 'h2h' ? 'Waiting for match loads' : 'Waiting'; // in autonomous it has done all that its quadrants allow
    const l = LOADERS.find(q => q.alliance === this.r.place.alliance && Math.sign(q.y) === -P.side)!, away = m.phase === 'auton' && this.crossed(me, 15 - this.left, 15, 0.6), clear = (p: Pt) => m.phase !== 'auton' || !this.crossed(p, 15 - this.left, 15, 0.6), there = (q: RobotSim) => Math.hypot(q.pos[0] - l.x, q.pos[1] - l.y), first = m.phase === 'auton' && l && !this.taken('spot' + l.y) && !m.sim.robots.some(q => q !== this.r && there(q) < Math.min(0.7, there(this.r))) /* one that waits there stays */ && clear({ x: l.x - Math.sign(l.x) * 0.5, y: l.y }), wait = first ? { x: l.x - Math.sign(l.x) * 0.5, y: l.y, yaw: l.x < 0 ? Math.PI : 0 } : { x: -P.side * 0.75, y: -P.side * 0.75, yaw: P.side > 0 ? Math.PI / 4 : (-3 * Math.PI) / 4 }; if (Math.hypot(me.x - wait.x, me.y - wait.y) > (first ? 0.3 : 0.4) && (clear(wait) || away)) this.start({ id: 'wait', text: idle, worth: 0, time: 1, run: () => P.go(wait, { near: first ? 0.15 : 0.3 /* off the wall, or it costs the win point */, turn: 9, limit: 6 }), still: () => true, claims: first ? ['spot' + l.y] : [], ends: me }); else this.say = idle;
  }
  /** With nothing left to score it costs a rival time: pins the busiest one it can reach for as long as GG17 allows, lets it go, and leaves it alone for the 5-count. */
  private harass(): Job | null {
    const P = this.pilot, me = P.pos; let pick: RobotSim | null = null, top = 0;
    for (const q of this.match.sim.robots) {
      if (q.place.alliance === this.r.place.alliance || this.banned('pin' + q.index) || this.taken('pin!' + q.index) || !P.shovable(q)) continue; const d = Math.hypot(q.pos[0] - me.x, q.pos[1] - me.y); if (d > 1.5) continue;
      const h = this.board.held(q), v = (h.pin !== null || h.cup !== null ? 2 : 1) - d * 0.6; if (v > top) { top = v; pick = q; }
    }
    if (!pick) return null; const q = pick, id = 'pin' + q.index; return { id, text: 'Pinning an opponent', worth: 1, time: 3, run: () => P.press(q), still: () => true, claims: ['pin!' + q.index], ends: me };
  }
  /** Shoves a rival out of the Midfield, or keeps it from getting in, while the match runs out. */
  private evict(): Job | null {
    const P = this.pilot, me = P.pos, T = this.left; if (T > 3 || T < 0.4) return null;
    for (const q of this.match.sim.robots) { const [x, y] = q.pos, r = Math.hypot(x, y); if (q.place.alliance === this.r.place.alliance || r > 0.95 || this.taken('pin!' + q.index) || Math.hypot(x - me.x, y - me.y) > 0.9 || !P.shovable(q)) continue; if (Math.hypot(me.x, me.y) > r) continue; // from the inside outwards
      return { id: 'evict' + q.index, text: 'Pushing an opponent out of the Midfield', worth: 8, time: 1, run: () => P.press(q, 2.4, { x: x / (r || 1), y: y / (r || 1) }), still: () => Math.hypot(P.pos.x, P.pos.y) < 0.62, claims: ['pin!' + q.index], ends: me }; }
    return null;
  }
  /** The buzzer beater: arrives at a rich toggle of the rivals just before the end and touches it, so that it counts for nobody. */
  private spoiler(): Job | null {
    const T = this.left, P = this.pilot, m = this.match; if (T > 4.5) return null; let pick: Job | null = null, top = this.parkGain() + 1; const own = QUADS.map(q => ({ q, at: P.atToggle(q) })).find(({ q, at }) => m.sim.toggleColor(q) === this.col && Math.hypot(at.x - P.pos.x, at.y - P.pos.y) < 0.35);
    const risk = own ? 10 * this.yellow(own.q) * this.threat(own.at) : 0; // what a rival could still spoil once it is gone
    for (const q of QUADS) { const c = m.sim.toggleColor(q); if (c === this.col || c === 'Y' || this.taken('spoil' + q) || this.banned('spoil' + q)) continue; const at = P.touch(q), t = P.eta(at, at.yaw) * (Math.hypot(at.x - P.pos.x, at.y - P.pos.y) > 2.4 ? 1.5 /* round the Midfield */ : 1.15) + 0.15, v = 10 * this.yellow(q) - risk; if (t > T || t < T - 0.7 || v <= top) continue; top = v; pick = { id: 'spoil' + q, text: 'Spoiling a toggle at the buzzer', worth: v, time: t, run: () => P.spoil(q), still: () => m.sim.toggleColor(q) !== this.col, claims: ['spoil' + q], ends: at }; }
    return pick;
  }
  /** How likely a rival still spoils a toggle after its guard has left: certain when one is close or on its way, unlikely when they are busy elsewhere. */
  private threat(at: Pt) {
    let p = 0; for (const q of this.match.sim.robots) { if (q.place.alliance === this.r.place.alliance || q.tipped) continue; const dx = at.x - q.pos[0], dy = at.y - q.pos[1], d = Math.hypot(dx, dy) || 1e-6; if (Math.max(0, d - 0.3) / 1.6 + 0.25 > this.left - 0.1) continue; const to = (q.velocity[0] * dx + q.velocity[1] * dy) / d; p = Math.max(p, d < 0.85 || to > 0.5 ? 1 : 0.35); }
    return p;
  }
  /** Seconds until some rival could touch something at a spot. */
  private reachable(p: Pt) { let t = 99; for (const q of this.match.sim.robots) if (q.place.alliance !== this.r.place.alliance && !q.tipped) t = Math.min(t, Math.max(0, Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y) - 0.3) / 1.6 + 0.25); return t; }
  /** The closing half minute the way strong alliances play it: each robot takes one of the richest quadrants and does not let go. A toggle with a robot in front of it cannot be turned, so what is held counts. It only leaves when it is back, or the match is over, before a rival could be there. */
  private lockdown(jobs: Job[], other: Job | undefined): Job | null {
    const T = this.left, P = this.pilot, m = this.match; if (other?.id.startsWith('place') && other.time < 3.5 && other.time + 3 < T) return other; // hands empty first
    let pick: { q: Quadrant; at: Pose3; mine: boolean } | null = null, top = 0;
    for (const q of QUADS) {
      const y = 10 * this.yellow(q), at = this.post(q), mine = m.sim.toggleColor(q) === this.col, t = (Math.hypot(at.x - P.pos.x, at.y - P.pos.y) < 0.25 ? 0 : P.eta(at, at.yaw)) + (mine ? 0 : 1.4), foe = this.reachable(at); /* one touch is enough to spoil it */ if (y <= 0 || this.taken('flip' + q) || (mine && foe > T && T > 0.6) || (!mine && (t > T - 0.2 || this.banned('flip' + q) || this.blocked(at)))) continue;
      const v = y * 2 * (mine && t > foe ? 0.5 : 1) - 3 * t; if (v > top) { top = v; pick = { q, at, mine }; }
    }
    const spot = T < 5 && !(other && other.time < T) ? this.parkAt() : null, gain = this.parkGain(); if (spot && gain > 8 && 2 * gain > top && P.eta(spot, spot.yaw) < T && (!pick || !pick.mine || 10 * this.yellow(pick.q) * this.threat(pick.at) < gain)) { this.park(); return null; }
    if (!pick) return null; const { q, at, mine } = pick; if (!mine) return jobs.find(j => j.id === 'flip' + q) ?? null; const foe = this.rival(at), back = other ? Math.hypot(other.ends.x - at.x, other.ends.y - at.y) / (P.top * this.skill.speed * 0.75) + 0.4 : 0;
    if (other && other.time + back < foe - 0.3 && other.time + back < T) return other; const from = P.time;
    return { id: 'guard' + q, text: 'Guarding a toggle', worth: 20, time: 1, run: () => P.guard(at, T < 6 ? 0.15 : 0.5, () => this.last && this.left < 0.8), still: () => m.sim.toggleColor(q) === this.col && P.time - from < 4 && (T < 2 || this.left > 2), claims: ['flip' + q], ends: at };
  }
  /** Where to stand guard. SC4: a toggle that a robot touches when the match ends is nobody's, so it leaves enough room that a shove at the buzzer does not press it in. */
  private post(q: Quadrant) { return this.pilot.atToggle(q, this.last && this.left < 2 ? 0.15 : 0.1); }
  /** A rival stands in front of a toggle, however far away this robot is. */
  private blocked(at: Pt) { const me = this.pilot.pos; return this.match.sim.robots.some(q => { const d = Math.hypot(q.pos[0] - at.x, q.pos[1] - at.y); return q.place.alliance !== this.r.place.alliance && d < 0.3 && q.speed < 0.3 && d < Math.hypot(me.x - at.x, me.y - at.y); }); }
  /** Best next move for the last seconds, assuming the nearest rival also plays its best: every toggle counts for whoever turns it last. */
  private endgame(other: Job | undefined): { move: 'flip' | 'hold' | 'other' | 'park'; q?: Quadrant } {
    const T = this.left, me = this.pilot.pos, V = 1.15 * Math.min(1, this.skill.speed + 0.1), foes = this.match.sim.robots.filter(q => q.place.alliance !== this.r.place.alliance && !q.tipped && q.cfg.roller.on), pts = QUADS.map(q => this.pilot.atToggle(q)), y = QUADS.map(q => 10 * this.yellow(q)), mid: Pt = { x: 0, y: 0 }, centre = this.parkGain();
    const own = QUADS.map((q): number => { const c = this.match.sim.toggleColor(q); return c === this.col ? 1 : c === 'Y' ? 0 : -1; }), foe = foes.sort((a, b) => Math.hypot(a.pos[0] - me.x, a.pos[1] - me.y) - Math.hypot(b.pos[0] - me.x, b.pos[1] - me.y))[0];
    type Side = { t: number; p: Pt; /** toggle it is standing at */ on: number; done: boolean }; const A: Side = { t: 0, p: me, on: -1, done: false }, B: Side = foe ? { t: 0.3, p: { x: foe.pos[0], y: foe.pos[1] }, on: -1, done: false } : { t: 99, p: mid, on: -1, done: true }, order = [0, 1, 2, 3].sort((a, b) => y[b] - y[a]); for (const s of [A, B]) pts.forEach((p, i) => { if (Math.hypot(p.x - s.p.x, p.y - s.p.y) < 0.3) s.on = i; });
    if (foe) { // the rival is probably finishing the toggle it is driving at
      const [vx, vy] = foe.velocity, soon = { x: B.p.x + vx * 0.5, y: B.p.y + vy * 0.5 }, i = pts.findIndex((p, k) => own[k] !== -1 && y[k] > 0 && !(A.on === k && own[k] === 1) /* not while it stands there itself */ && (Math.hypot(p.x - B.p.x, p.y - B.p.y) < 0.35 || (Math.hypot(p.x - soon.x, p.y - soon.y) < 1.3 && Math.hypot(p.x - soon.x, p.y - soon.y) < Math.hypot(p.x - B.p.x, p.y - B.p.y) - 0.25)));
      if (i >= 0) { const t = Math.hypot(pts[i].x - B.p.x, pts[i].y - B.p.y) / 1.05 + 1.2; if (t < T) { own[i] = -1; B.t = t; B.p = pts[i]; B.on = i; } }
    }
    const go = (a: Pt, b: Pt, v = V) => Math.hypot(a.x - b.x, a.y - b.y) / v; let root: { move: 'flip' | 'hold' | 'other' | 'park'; q?: Quadrant } = { move: 'park' };
    // Points at the end as we see them. Whoever is free first moves next; `lo` and `hi` cut off lines that cannot matter.
    const play = (a: Side, b: Side, ply: number, used: boolean, lo: number, hi: number): number => {
      const open = Math.min(a.done ? 99 : a.t, b.done ? 99 : b.t); if ((a.done && b.done) || ply > 10) { const sure = open > T - 2.5 ? 1 : 0.5; return own.reduce((n, o, i) => n + o * y[i] * ((a.done && a.on === i) || (b.done && b.on === i) ? 1 : sure), 0); }
      const mine = !a.done && (b.done || a.t <= b.t), s = mine ? a : b, o = mine ? b : a, sign = mine ? 1 : -1, v = mine ? V : 1.05; let top = -sign * Infinity;
      const next = (n: Side, gain: number, used2: boolean, move: typeof root) => { if (mine ? lo >= hi : hi <= lo) return; const w = gain + (mine ? play(n, b, ply + 1, used2, lo - gain, hi - gain) : play(a, n, ply + 1, used2, lo - gain, hi - gain)); if (sign * w > sign * top + 1e-6) { top = w; if (!ply) root = move; } if (mine) lo = Math.max(lo, w); else hi = Math.min(hi, w); };
      for (const i of order) { if (own[i] === sign || y[i] === 0 || (o.done && o.on === i) || (mine && (this.taken('flip' + QUADS[i]) || (!ply && T > 5 && this.guarded(pts[i]))))) continue; const t = s.t + go(s.p, pts[i], v) + (mine ? 1.65 : 1.9) + (o.on === i && o.t > s.t ? 1.5 : 0); if (t > T - 0.2) continue; const was = own[i]; own[i] = sign; next({ t, p: pts[i], on: i, done: false }, 0, used, { move: 'flip', q: QUADS[i] }); own[i] = was; }
      if (mine && other && !used) { const t = s.t + (other.id.startsWith('place') ? other.time * 1.2 + 0.4 : other.time * 1.6 + 1); if (t < T) next({ t, p: other.ends, on: -1, done: false }, other.worth, true, { move: 'other' }); }
      for (const i of order) if (own[i] === sign && y[i] > 0 && !(mine && !ply && this.taken('flip' + QUADS[i]))) { const t = s.t + (s.on === i ? 0 : go(s.p, pts[i], v) + 0.4); if (t < T) next({ t, p: pts[i], on: i, done: true }, 0, used, { move: 'hold', q: QUADS[i] }); }
      next({ ...s, on: -1, done: true }, s.t + go(s.p, mid, v) + 0.3 < T ? (mine ? centre : 8) * sign : 0, used, { move: 'park' }); return top;
    }; play(A, B, 0, false, -Infinity, Infinity); return root;
  }
  /** Seconds until some rival could have turned the toggle at a spot. */
  private rival(p: Pt) { let t = 99; for (const q of this.match.sim.robots) if (q.place.alliance !== this.r.place.alliance && !q.tipped) t = Math.min(t, Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y) / 1.3 + 1.2); return t; }
  /** A rival stands where the robot would have to be to turn a toggle. */
  private guarded(at: Pt) { const me = this.pilot.pos, d = Math.hypot(me.x - at.x, me.y - at.y); return d < 0.9 && d > 0.2 && this.match.sim.robots.some(q => q.place.alliance !== this.r.place.alliance && Math.hypot(q.pos[0] - at.x, q.pos[1] - at.y) < Math.min(0.32, d)); }
  /** Less keen on things a rival will reach first. */
  private race(p: Pt, mine: number) { let k = 1; for (const q of this.match.sim.robots) { if (q.place.alliance === this.r.place.alliance) { if (q !== this.r && Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y) < 0.45) k = Math.min(k, 0.5); continue; } const d = Math.hypot(q.pos[0] - p.x, q.pos[1] - p.y); if (d / 1.2 + 0.4 < mine - 1.3) k = Math.min(k, d < 0.5 ? 0.35 : 0.75); } return k; }
  private yellowAt(goal: number) { const st = this.board.stacks[goal]; let n = 0; st.items.forEach((q, k) => { if (q.kind !== 'pin') return; const [up, down] = this.look(q.i), over = st.items[k + 1], under = st.items[k - 1]; if (up === 'Y' && !(over && !over.up)) n++; if (down === 'Y' && under && !under.up) n++; }); return n; }
  /** Yellow halves that a toggle decides about. */
  private yellow(q: Quadrant) { return GOALS.reduce((n, g) => n + (g.quad === q ? this.yellowAt(g.id) : 0), 0); }

  // ---------- the end ----------
  private parkSpot: Pose3 | null = null; private parkRead = -9;
  /** A free place in the Midfield, clear of its goal. */
  private parkAt(): Pose3 | null {
    const P = this.pilot; if (P.time - this.parkRead < 0.5) return this.parkSpot; this.parkRead = P.time; let low = Infinity, pick: Pose3 | null = null;
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4, R = i % 2 ? 0.36 : 0.42, x = R * Math.cos(a), y = R * Math.sin(a), k = `park${i}`; if (this.taken(k) || !inMidfield(x * 0.7, y * 0.7)) continue; for (const yaw of [a, a + Math.PI / 2, a - Math.PI / 2]) { const c = P.fits({ x, y, yaw }) + P.eta({ x, y }, yaw) * 4; if (c < low) { low = c; pick = { x, y, yaw }; } } } return (this.parkSpot = pick);
  }
  /** What it is worth to stand in the Midfield at the end: 8 points, and its yellows when that changes who has more robots there (SC6). */
  private parkGain() {
    let n = 0; for (const q of this.match.sim.robots) if (q !== this.r && (inMidfield(q.pos[0] * 0.8, q.pos[1] * 0.8) || (q.place.alliance === this.r.place.alliance && [0, 1, 2, 3, 4, 5, 6, 7].some(i => this.team.claims.get('park' + i) === q.index)))) n += q.place.alliance === this.r.place.alliance ? 1 : -1;
    return 8 + (n === 0 || n === -1 ? 10 * this.yellowAt(0) : 0);
  }
  private rounds = 0; private riding = 0;
  private park() { const at = this.parkAt(); if (!at || !this.last) return; this.parkRead = this.pilot.time + 99; this.start({ id: 'park', text: 'Parking in the Midfield', worth: 8, time: 2, run: () => this.pilot.park(at), still: () => true, claims: [`park${((Math.round(Math.atan2(at.y, at.x) / (Math.PI / 4)) % 8) + 8) % 8}`], ends: at }); this.parked = true; }
}
