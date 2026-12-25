import { LOADER_BORE, HALF, LOADERS, QUADS, inMidfield, isSkills, quadAlliance, type Alliance, type Color, type MatchKind } from './field.ts';
import { TICK, type RobotSim, type Sim } from './sim.ts';
import { autonBonus, score, winCheck, type Score, type ScoreInput, type WinCheck } from './scoring.ts';
import { hasClaw, outline } from './robot.ts';
import { clampy, mechBox, mechsOf, riding } from './mechs.ts';
import { Referee, type Verdict, type Violation } from './referee.ts';
export type { Violation, Warning, Disqualified, Verdict } from './referee.ts';

export type Phase = 'ready' | 'auton' | 'pause' | 'driver' | 'settling' | 'done';
export type LoadItem = 'pin' | 'cup' | 'both';
const INNER = HALF - 0.04;

export class Match {
  phase: Phase = 'ready'; clock = 0; elapsed = 0;
  readonly referee: Referee; bonus = { red: 0, blue: 0 }; awp = { red: false, blue: false }; private awpCheck: Record<Alliance, WinCheck> | null = null;
  loads: Record<Alliance, { pins: number[]; cups: number[] }> = { red: { pins: [], cups: [] }, blue: { pins: [], cups: [] } };
  /** Points after penalties, who won and who is disqualified. A 0 may be a disqualification: `score` has what was on the field. */ final: ({ score: Score } & Verdict) | null = null;
  onPhase: (p: Phase) => void = () => {}; /** a head-to-head match begins with driver control */ skipAuton = false;
  private lost = new Map<number, number>();
  /** Preloads of robots that did not come. They stay beside the field. */ private spare: number[] = [];
  /** Bodies of the pieces that wait beside the field: match loads, spare preloads and whatever this kind of match does not use. They are not drawn. */ readonly aside: ReadonlySet<number>; private wait = new Set<number>();
  constructor(readonly sim: Sim, readonly kind: MatchKind) {
    const out = (o: { q: number }) => Math.abs(sim.data.qpos[o.q]) > 1.9, x = (o: { q: number }) => sim.data.qpos[o.q];
    const pre: Record<Alliance, number[]> = { red: [], blue: [] };
    const alliancePins: Record<Alliance, number[]> = { red: [], blue: [] }, yellow: Record<Alliance, number[]> = { red: [], blue: [] };
    sim.pins.forEach((p, i) => { if (!out(p)) return; const a: Alliance = x(p) < 0 ? 'red' : 'blue'; (p.top === 'Y' && p.bottom === 'Y' ? yellow : alliancePins)[a].push(i); });
    const cups: Record<Alliance, number[]> = { red: [], blue: [] }, off = (o: { q: number }) => Math.max(Math.abs(sim.data.qpos[o.q]), Math.abs(sim.data.qpos[o.q + 1])) > HALF + 0.05;
    sim.cups.forEach((c, i) => { if (out(c)) cups[x(c) < 0 ? 'red' : 'blue'].push(i); });
    for (const r of sim.robots) { const p = alliancePins[r.place.alliance].pop(); if (p !== undefined && !sim.bare) { pre[r.place.alliance].push(p); this.preload(r, p); } }
    this.spare = [...alliancePins.red.slice(10), ...alliancePins.blue.slice(10)].map(i => sim.pins[i].body);
    if (isSkills(kind)) this.loads.red = { pins: [...alliancePins.red.slice(0, 3), ...alliancePins.blue.slice(0, 4)], cups: cups.red.slice(0, 7) }; // RSC4b
    else for (const a of ['red', 'blue'] as const) this.loads[a] = { pins: [...yellow[a], ...alliancePins[a].slice(0, 10)], cups: cups[a] };
    for (const o of [...sim.pins, ...sim.cups]) if (off(o)) this.wait.add(o.body); // preloads are with their robots by now
    this.aside = this.wait; this.referee = new Referee(this);
  }
  get violations(): Violation[] { return this.referee.violations; }
  /** Offences about to happen, such as a pin count. */
  get warnings() { return this.referee.warnings; }
  /** Held 5 mm off the floor. A pin gripped while it touches the floor carries part of the robot and drags. */
  private preload(r: RobotSim, pin: number) {
    const [x, y] = r.pos, w = r.yaw, o = outline(r.cfg), d = o.gripX;
    const colorUp = this.sim.pins[pin].top === 'Y' ? -1 : 1, hold = r.holder;
    if (hold) { const { p, axis } = hold.hold(); this.sim.place(this.sim.pins[pin], p, axis.map(v => v * colorUp) as [number, number, number]); if (clampy(hold.m.type)) hold.set(true); return; }
    if (!hasClaw(r.cfg)) { const f = o.front + 0.05; this.sim.place(this.sim.pins[pin], [x + f * Math.cos(w), y + f * Math.sin(w), 0.0835], [0, 0, colorUp]); return; } // nothing to hold it with: it stands against the robot
    this.sim.place(this.sim.pins[pin], [x + d * Math.cos(w), y + d * Math.sin(w), Math.max(0.088, o.gripZ + 0.028)], [0, 0, colorUp]); r.setClaw(true);
  }
  get autonLength() { return this.kind === 'skills-auton' ? 60 : this.kind === 'h2h' ? 15 : 0; }
  get driverLength() { return this.kind === 'h2h' ? 105 : this.kind === 'skills-driver' ? 60 : 0; }
  get endgame() { return this.kind === 'h2h' && this.phase === 'driver' && this.clock <= 10; }
  private set(p: Phase, clock: number) { this.phase = p; this.clock = clock; this.onPhase(p); }
  start() { if (this.phase === 'ready') this.autonLength && !(this.skipAuton && this.kind === 'h2h') ? this.set('auton', this.autonLength) : this.set('driver', this.driverLength || Infinity); }
  resume() { if (this.phase === 'pause') this.set('driver', this.driverLength); }
  stop() { if (this.phase === 'auton' || this.phase === 'driver') this.set('settling', 5); }
  /** Call after every 10 ms simulator tick. */
  tick() {
    if (this.phase === 'ready' || this.phase === 'done') return;
    this.elapsed += 0.01;
    if (this.phase !== 'pause') this.clock -= 0.01;
    if (this.sim.steps % (TICK * 10) === 0) this.watch();
    if (this.clock > 1e-6) return;
    if (this.phase === 'auton') {
      if (this.kind === 'skills-auton') return this.set('settling', 5);
      const s = this.score(true), bad = { red: !this.referee.clean('red'), blue: !this.referee.clean('blue') };
      this.bonus = autonBonus(s.red, s.blue, bad);
      this.awpCheck = this.winChecks(s); this.awp = { red: this.awpCheck.red.ok, blue: this.awpCheck.blue.ok };
      this.set('pause', Infinity);
    } else if (this.phase === 'driver') this.set('settling', 5);
    else if (this.phase === 'settling') { const at = this.snapshot(), sc = score(at); this.final = { score: sc, ...this.referee.verdict(at, sc, this.bonus, score) }; for (const a of ['red', 'blue'] as const) if (this.final.dq.some(d => d.alliance === a) && this.final[a] === 0) this.awp[a] = false; this.set('done', 0); }
  }
  /** Any part of the robot's outline inside the Midfield (SC6). */
  corners(r: RobotSim): [number, number][] {
    const [x, y] = r.pos, c = Math.cos(r.yaw), s = Math.sin(r.yaw), pts: [number, number][] = [], o = outline(r.cfg), arm = r.kin.grip(r.liftQ)[0], claw = hasClaw(r.cfg) ? arm + 0.035 : 0;
    for (let i = 0; i <= 4; i++) { const k = i / 4, X = o.rear + k * (o.front - o.rear), Y = (k - 0.5) * 2 * o.half; for (const [px, py] of [[o.rear, Y], [o.front, Y], [X, o.half], [X, -o.half], [Math.max(o.front, claw), (k - 0.5) * 0.13]]) pts.push([x + c * px - s * py, y + s * px + c * py]); }
    for (const [lo, hi, up] of this.reach(r)) for (const px of [lo[0], hi[0]]) for (const py of [lo[1], hi[1]]) { const X = px + (up ? arm - o.gripX : 0); pts.push([x + c * X - s * py, y + s * X + c * py]); }
    return pts;
  }
  private boxes = new Map<number, [number[], number[], boolean][]>();
  /** Added mechanisms as boxes in the robot's frame, folded as at the start, and whether the lift carries them. */
  private reach(r: RobotSim) { let l = this.boxes.get(r.index); if (!l) this.boxes.set(r.index, (l = mechsOf(r.cfg).map((m, k) => [...mechBox(r.cfg, k), riding(r.cfg, m)]))); return l; }
  snapshot(): ScoreInput {
    const s = this.sim, touched = new Set<number>();
    for (const [a, b] of s.contacts()) for (const [t, o] of [[a, b], [b, a]]) if (s.bodyKind[t].startsWith('toggle') && /^r\d_/.test(s.bodyKind[o])) touched.add(t);
    const mid = { red: 0, blue: 0 };
    for (const r of s.robots) if (!this.referee.noMidfield(r.index) && this.corners(r).some(([x, y]) => inMidfield(x, y))) mid[r.place.alliance]++;
    return { kind: this.kind, midfield: mid, pins: s.pins.map(p => ({ ...s.state(p), top: p.top, bottom: p.bottom })), cups: s.cups.map(c => s.state(c)),
      toggles: Object.fromEntries(QUADS.map(q => [q, touched.has(s.toggles[q].body) ? 'Y' : s.toggleColor(q)])) as ScoreInput['toggles'] };
  }
  score(auton = false) { return score(this.snapshot(), auton); }
  /** How both alliances stand with the win point, now or, once autonomous is over, as it was decided. */
  winChecks(s = this.score(true)): Record<Alliance, WinCheck> { if (this.awpCheck) return this.awpCheck; const wall = this.touchingWall(), of = (a: Alliance) => winCheck(s, a, wall[a], !this.referee.clean(a)); return { red: of('red'), blue: of('blue') }; }
  private touchingWall() {
    const out = { red: false, blue: false };
    for (const r of this.sim.robots) if (this.corners(r).some(([x, y]) => Math.max(Math.abs(x), Math.abs(y)) > HALF - 0.003)) out[r.place.alliance] = true;
    return out;
  }
  private watch() {
    this.referee.watch(0.1); const s = this.sim, skills = isSkills(this.kind);
    // SG4: objects that leave the field come back against the nearest wall. RSC1a: not in Skills. A cleared floor stays clear.
    const waiting = new Set([...this.loads.red.pins, ...this.loads.blue.pins].map(i => s.pins[i].body).concat([...this.loads.red.cups, ...this.loads.blue.cups].map(i => s.cups[i].body), this.spare));
    if (!skills && !s.bare) for (const o of [...s.pins, ...s.cups]) {
      const [x, y] = s.state(o).p; if (waiting.has(o.body) || !s.outOfField(o) || Math.hypot(x, y) > 2.6 && !this.lost.has(o.body) && this.elapsed < 0.2) continue;
      if (!this.lost.has(o.body)) this.referee.left(o.body); const t = this.lost.get(o.body) ?? this.elapsed; this.lost.set(o.body, t);
      if (this.elapsed - t > 2) { this.lost.delete(o.body); const lim = (v: number) => Math.max(-INNER, Math.min(INNER, v)); s.place(o, [lim(x), lim(y), 0.0835]); }
    }
  }
  /** Drive team drops a match load into a loader. Returns an explanation when it is not allowed. */
  load(loader: number, item: LoadItem, color: Color | 'any' = 'any', flip = false, grayUp = true): string | null {
    const l = LOADERS[loader], inv = this.loads[l.alliance];
    if (this.phase !== 'driver' && !(isSkills(this.kind) && this.phase === 'auton')) return 'Match loads are only allowed while driving (SG11).';
    if (isSkills(this.kind) && l.alliance !== 'red') return 'Skills runs only use the red loaders.';
    const bx = l.x + (l.alliance === 'red' ? 1 : -1) * LOADER_BORE;
    if ([...this.sim.pins, ...this.sim.cups].some(o => { const p = this.sim.state(o).p; return Math.hypot(p[0] - bx, p[1] - l.y) < 0.07 && p[2] < 0.5; })) return 'That loader is still full. Collect what is in it first.';
    let pin: number | null = null, cup: number | null = null;
    if (item !== 'cup') {
      const k = inv.pins.findIndex(i => { const p = this.sim.pins[i]; return color === 'any' || (color === 'Y' ? p.top === 'Y' && p.bottom === 'Y' : p.top === color || p.bottom === color); });
      if (k < 0) return 'No matching pins left.'; pin = inv.pins.splice(k, 1)[0];
    }
    if (item !== 'pin') { if (!inv.cups.length) { if (pin !== null) inv.pins.push(pin); return 'No cups left.'; } cup = inv.cups.pop()!; }
    const top = pin !== null && this.sim.pins[pin].top !== 'Y' ? 1 : -1;
    if (pin !== null) this.wait.delete(this.sim.pins[pin].body); if (cup !== null) this.wait.delete(this.sim.cups[cup].body);
    this.sim.load(loader, pin, cup, (flip ? -top : top) as 1 | -1, grayUp); return null;
  }
}
export const homeQuadrants = (a: Alliance) => QUADS.filter(q => quadAlliance(q) === a);
