// What a running match looks like from outside: the message that sets up the 3D scene, the frames and the status.
import { IN, QUADS } from '../core/field.ts';
import { TICK } from '../core/sim.ts';
import type { Session } from '../core/session.ts';
import type { FromWorker, GoalView, Piece, PlayView, Status } from './protocol.ts';

/** Height at which a piece counts as not there. Pieces waiting beside the field are sent this far down, so no view, shadow, plan marker or replay shows them. */
export const HIDDEN = -4;

export class Picture {
  private goals: GoalView[] = []; private totals = { red: 0, blue: 0 }; private scoredAt = -1; private win: Status['awpNow']; private play: PlayView | undefined;
  constructor(readonly s: Session, private codeReady: () => boolean = () => true) {}
  ready(): Extract<FromWorker, { t: 'ready' }> { const { sim } = this.s; return { t: 'ready', nbody: sim.model.nbody, kinds: sim.bodyKind, pins: sim.pins.map(p => ({ body: p.body, top: p.top, bottom: p.bottom })), cups: sim.cups.map(c => c.body), ...(sim.game ? { game: sim.game.id, pieces: sim.world.pieces.map(p => ({ body: p.body, kind: p.kind, color: p.color })) } : {}) }; }
  /** `me` is the robot of whoever will look at it. */
  status(rate: number, me = 0): Status {
    const { match: m, sim } = this.s; if (sim.game) return this.other(rate, me);
    if (sim.steps - this.scoredAt >= TICK * 10 || this.scoredAt < 0 || (!this.win && m.kind === 'h2h' && m.phase === 'auton')) {
      this.scoredAt = sim.steps; const sc = m.score(m.phase === 'auton' && m.kind === 'h2h'); this.totals = { red: sc.red, blue: sc.blue }; if (m.kind === 'h2h' && m.phase === 'auton') this.win = m.winChecks(sc);
      this.goals = sc.goals.map(g => ({ red: g.red, blue: g.blue, yellow: g.yellow, owner: g.yellowOwner, stack: [
        ...g.pins.map(i => { const p = sim.state(sim.pins[i]), up = p.axis[2] > 0, q = sim.pins[i]; return { z: p.p[2], v: { pin: up ? [q.bottom, q.top] : [q.top, q.bottom] } as Piece }; }),
        ...g.cups.map(i => { const c = sim.state(sim.cups[i]); return { z: c.p[2], v: { cup: c.axis[2] > 0 ? 'gray' : 'clear' } as Piece }; }) ].sort((a, b) => a.z - b.z).map(x => x.v) }));
    }
    const count = (a: 'red' | 'blue') => { const o = { R: 0, B: 0, Y: 0, cups: m.loads[a].cups.length }; for (const i of m.loads[a].pins) { const p = sim.pins[i]; o[p.top !== 'Y' ? p.top : p.bottom]++; } return o; };
    return { phase: m.phase, clock: Number.isFinite(m.clock) ? m.clock : -1, elapsed: m.elapsed, red: this.totals.red + m.bonus.red, blue: this.totals.blue + m.bonus.blue, bonus: m.bonus, awp: m.awp, ...(this.win ? { awpNow: m.phase === 'pause' ? this.win = m.winChecks() : this.win } : {}), final: m.final && { red: m.final.red, blue: m.final.blue, winner: m.final.winner, dq: m.final.dq, raw: { red: m.final.score.red, blue: m.final.score.blue } }, warnings: m.warnings,
      goals: this.goals, toggles: Object.fromEntries(QUADS.map(q => [q, sim.toggleColor(q)])) as Status['toggles'], loads: { red: count('red'), blue: count('blue') }, violations: m.violations, rate, codeReady: this.codeReady(), endgame: m.endgame, robots: this.robots(me) };
  }
  /** The same for a game that is not Override. */
  private other(rate: number, me: number): Status {
    const m = this.s.play, { sim } = this.s, none = { R: 0, B: 0, Y: 0, cups: 0 };
    if (!this.play || sim.steps - this.scoredAt >= TICK * 10) { this.scoredAt = sim.steps; this.totals = m.totals(m.phase === 'auton' && m.kind === 'h2h'); this.play = { lines: m.lines(), tasks: m.tasks(), board: m.board(), stock: m.stock() }; }
    return { phase: m.phase, clock: Number.isFinite(m.clock) ? m.clock : -1, elapsed: m.elapsed, red: this.totals.red + m.bonus.red, blue: this.totals.blue + m.bonus.blue, bonus: m.bonus, awp: m.awp, final: m.final, warnings: m.warnings, goals: [], toggles: { W: 'Y', E: 'Y', S: 'Y', N: 'Y' }, loads: { red: none, blue: none }, violations: m.violations, rate, codeReady: this.codeReady(), endgame: m.endgame, robots: this.robots(me), play: this.play };
  }
  private robots(me: number): Status['robots'] {
    const { match: m, sim } = this.s;
    return sim.robots.map((r, i) => { const run = this.s.runners[i], live = m.phase === 'auton' || m.phase === 'driver', ai = live ? this.s.brains[i] : null, aim = ai ? (/^(Waiting|Tipped)?/.exec(ai.say)![0] || !ai.say ? null : ai.pilot.aim) : null; return { doing: ai ? ai.say : '', aim: aim && [aim.x / IN, aim.y / IN], x: r.pos[0] / IN, y: r.pos[1] / IN, heading: r.heading, speed: r.speed / IN, lift: r.liftIn, wrist: r.wristDeg, claw: r.clawClosed, ...(r.mechs.length ? { mechs: r.mechs.map((k): [string, string] => [k.m.name, k.word]) } : {}), tipped: r.tipped, volts: r.battery.volts, charge: r.battery.charge,
        slip: Math.max(...r.slip.map(Math.abs)) / IN, motors: [...r.motors].map(([port, q]) => ({ port, rpm: q.rpm, amps: q.current, temp: q.temp })), odom: run ? [run.odom.x, run.odom.y] : null, step: run && !run.done ? run.step : -2, ran: run ? run.time : null,
        ...(i === me ? { held: this.held(r) } : {}), sensors: i !== me ? [] : r.rig.list.map(e => e.r.text), beams: i !== me ? [] : r.rig.list.flatMap(e => (e.r.beam ? [e.r.beam] : [])) }; });
  }
  private held(r: Session['sim']['robots'][number]) { if (this.s.sim.game) return r.mechs.flatMap(k => k.loaded()); const h = this.s.board.held(r), { sim } = this.s; return [...(h.pin === null ? [] : [sim.pins[h.pin].body]), ...(h.cup === null ? [] : [sim.cups[h.cup].body]), ...r.mechs.flatMap(k => k.loaded())]; }
  frame() {
    const { sim } = this.s, n = sim.model.nbody, turns = sim.robots.flatMap(r => [...r.wheelAng]), b = new Float32Array(n * 7 + turns.length), p = sim.data.xpos, q = sim.data.xquat;
    for (let i = 0; i < n; i++) { b.set(p.subarray(i * 3, i * 3 + 3), i * 7); b.set(q.subarray(i * 4, i * 4 + 4), i * 7 + 3); }
    for (const i of this.s.match.aside) b[i * 7 + 2] = HIDDEN;
    b.set(turns, n * 7); return b;
  }
}
