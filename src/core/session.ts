// One match with every robot's controller attached. Used by the browser worker, headless runs and tests.
import type { MainModule } from '@mujoco/mujoco';
import { Sim, rng, type RobotSim } from './sim.ts';
import { Match } from './match.ts';
import { RoutineRunner, driveRobot, setLift, setWrist, targets, topSpeed, unroll, type Routine } from './routine.ts';
import type { ObjectProps } from './model.ts';
import { GOALS, IN, LOADERS, LOADER_BORE, QUADS, TOGGLES, type MatchKind, type Quadrant } from './field.ts';
import { clawMotor, hasClaw, turnRate, type RobotPlacement } from './robot.ts';
import { MECHS } from './mechs.ts';
import { MechDriver } from './mechsim.ts';
import { Board } from './pilot.ts';
import { steady } from './steady.ts';
import { Brain, teamsFor, type Level } from './ai.ts';
import { gameOf } from '../games/index.ts';
import type { GameId, GameMatch, Want } from '../games/game.ts';

export interface Pad { axes: [number, number, number, number]; buttons: number; /** what stick-up means: a compass heading on the field, or the robot's own front. Null or missing, as in drives saved by earlier versions, leaves it to `SessionOptions.fieldCentric` */ face?: number | 'robot' | null } // LX LY RX RY in -127..127
export const BTN = { L1: 1, L2: 2, R1: 4, R2: 8, UP: 16, DOWN: 32, LEFT: 64, RIGHT: 128, X: 256, B: 512, Y: 1024, A: 2048 };
export const idlePad = (): Pad => ({ axes: [0, 0, 0, 0], buttons: 0 });
/** Seconds the drive team takes to refill a loader in an autonomous skills run. */
const CREW = 1;
/** Stands for `face: 'robot'` in a recorded drive, which holds only numbers. */
export const OWN_FRONT = 999;
export interface Entry extends RobotPlacement { routine?: Routine | null; driver: 'human' | 'none'; code?: boolean; replay?: number[][]; /** played by the computer */ ai?: Level | null; /** the computer drives it in autonomous only, unless a routine does */ autonAi?: Level | null }
export interface SessionOptions { /** Override when left out */ game?: GameId; kind: MatchKind; entries: Entry[]; objects?: ObjectProps; seed?: number; jitter?: number; poseJitter?: { inches: number; deg: number }; /** what stick-up means when a pad does not say: away from the driver's wall, or the robot's front */ fieldCentric?: boolean; /** eases the driver's driving so the robot does not tip over, at any lift height; on when left out */ antiTip?: boolean; practice?: 'driver' | 'auton'; /** nothing on the floor */ bare?: boolean; /** goes straight to driver control */ skipAuton?: boolean }

/** Default driver controls, used when the robot is not running your own opcontrol. */
export class DriverControl {
  lift = 0; wrist = 0; private prev = 0; private closed: boolean; private claw: boolean; private mechs: MechDriver[];
  constructor(private r: RobotSim, private fieldCentric: boolean, /** driver aid of the game */ private aid?: (p: Pad, want: Want) => Want, /** eases the drive at any lift height, so the robot does not tip over; false leaves the easing to a raised lift alone */ private antiTip = true) { this.lift = r.liftIn; this.wrist = r.wristDeg; this.closed = r.clawClosed; this.claw = hasClaw(r.cfg); if (this.claw && r.cfg.claw.drive === 'ratchet' && !this.between(0.075, 0.09).length) r.setClaw(this.closed = false); /* its bands would close it on nothing */ this.mechs = r.mechs.map(m => new MechDriver(m)); }
  /** `ease` off drives without looking after a raised lift. */
  tick(p: Pad, ease = true) {
    this.pad = p;
    const c = this.r.cfg, axis = (v: number) => (Math.abs(v) < 6 ? 0 : Math.max(-1, Math.min(1, v / 127))), max = topSpeed(c), spin = Math.min(turnRate(c) * 0.955, 340); // a full stick turns fast, but not so fast the driver loses the robot
    const [lx, ly, rx] = [axis(p.axes[0]), axis(p.axes[1]), axis(p.axes[2])], press = p.buttons & ~this.prev; this.prev = p.buttons;
    const face = this.r.place.alliance === 'red' ? 90 : -90; // drivers stand at the left (red) or right (blue) wall
    if (typeof p.face === 'number' && this.r.holonomic) this.go(this.r.heading - p.face, lx * max, ly * max, rx * spin, ease);
    else if (p.face !== 'robot' && this.fieldCentric && this.r.holonomic) this.go(this.r.heading - face, lx * max, ly * max, rx * spin, ease); else this.go(0, lx * max, ly * max, rx * spin, ease);
    const up = p.buttons & BTN.R1 ? 1 : p.buttons & BTN.R2 ? -1 : 0;
    if (up) this.lift = Math.max(0, Math.min(this.r.kin.topIn, this.lift + up * 0.26)); // 26 in/s
    setLift(this.r, this.lift);
    for (const m of this.mechs) m.tick(p.buttons, press);
    if (this.claw) { this.shut = Math.max(0, this.shut - 0.01); if (press & BTN.L1 && !this.shut) { this.r.setClaw(this.closed = !this.closed); if (!this.closed) this.dropped = new Set(this.between(0.075, 0.09, 9)); } else if (!this.closed && this.ready()) { this.r.setClaw(this.closed = true); this.shut = 0.3; } }
    if (press & BTN.L2) this.wrist = this.wrist > 90 ? 0 : 180;
    if (press & BTN.X) this.wrist = Math.abs(this.wrist - 90) < 1 ? 0 : 90;
    setWrist(this.r, this.wrist);
    const roll = p.buttons & BTN.RIGHT ? 1 : p.buttons & BTN.LEFT ? -1 : 0; if (c.roller.on) this.roll(roll, !!(press & (BTN.LEFT | BTN.RIGHT)));
  }
  /** Speed asked of the drive while the lift is up, robot frame, in/s. */ private eased: { f: number; r: number } | null = null;
  /** Smoothly changing speed and turn asked for, in/s and deg/s. */ private smooth: { f: number; r: number; w: number } | null = null;
  /** Drives as the sticks say, `heading` away from where stick-up points. With the lift up, and in games whose robots are tall all the time, it speeds up, brakes and swings round only as hard as the robot can take without falling over; with anti-tip on, that is so at any lift height. Drives saved by earlier versions go without that, as they were driven. */
  private pad: Pad = idlePad();
  private go(heading: number, vx: number, vy: number, w: number, ease: boolean) {
    const R = this.r, h = (heading * Math.PI) / 180, s = Math.sin(h), c = Math.cos(h); let f = vx * s + vy * c, r = vx * c - vy * s; if (ease && this.aid) ({ fwd: f, right: r, turn: w } = this.aid(this.pad, { fwd: f, right: r, turn: w }));     if (!ease || (R.liftIn < 6 && !R.sim.game && !this.antiTip)) { this.eased = null; this.smooth = null; return driveRobot(R, f, r, w); }
    // A robot that cannot tip over in any direction takes the request as it is, so easing stays out of its way.
    let tips = false; for (let k = 0; k < 8 && !tips; k++) { const a = (k * Math.PI) / 4; if (steady(R, Math.cos(a) * 1000, Math.sin(a) * 1000) < 1) tips = true; }
    if (!tips) { this.eased = null; this.smooth = null; return driveRobot(R, f, r, w); }
    // Ease the request itself, so a quick stick move does not jerk the robot. Speeding up is gentler than slowing down.
    const q = (this.smooth ??= { f: 0, r: 0, w: 0 }), dt = 0.01, d = Math.hypot(f - q.f, r - q.r);
    if (d > 1e-6) { const rising = Math.hypot(f, r) > Math.hypot(q.f, q.r) && f * q.f + r * q.r >= 0, k = Math.min(1, (rising ? 700 : 2200) * dt / d); q.f += (f - q.f) * k; q.r += (r - q.r) * k; }
    const rise = Math.abs(w) > Math.abs(q.w) && w * q.w >= 0, step = (rise ? 2200 : 4000) * dt; q.w += Math.max(-step, Math.min(step, w - q.w)); f = q.f; r = q.r; w = q.w;
    const a = Math.cos(R.yaw), b = Math.sin(R.yaw), [x, y] = R.velocity, e = (this.eased ??= { f: (x * a + y * b) / IN, r: (x * b - y * a) / IN }), k = steady(R, (f - e.f) * IN * 100, (e.r - r) * IN * 100); e.f += (f - e.f) * k; e.r += (r - e.r) * k;
    const om = (-w * Math.PI) / 180, v = e.f * IN, swing = Math.abs(om * v) > 1 ? Math.max(0.3, steady(R, 0, om * v)) : 1; driveRobot(R, e.f, e.r, w * swing);
  }
  /** seconds after the claw closed by itself in which a press, meant to do the same, does not open it again */ private shut = 0;
  /** pieces just let go: the claw leaves them alone until they are clear of it */ private dropped = new Set<number>();
  /** Bodies of the pieces between the fingers, up to `ahead` and `side` metres from the middle of the grip. Pieces on a goal do not count. */
  private between(ahead: number, side: number, high = 0.05) {
    const r = this.r, s = r.sim, [gx, gz] = r.kin.grip(r.liftQ), [x, y, z] = r.pos, c = Math.cos(r.yaw), n = Math.sin(r.yaw), out: number[] = [];
    for (const o of s.loose) { const [px, py, pz] = s.state(o).p, dx = px - x, dy = py - y; if (Math.abs(dx * c + dy * n - gx) < ahead && Math.abs(dy * c - dx * n) < side && Math.abs(pz - z - gz) < high && (s.bare || s.game || !GOALS.some(g => Math.hypot(g.x - px, g.y - py) < 0.09 && pz > g.h - 0.03))) out.push(o.body); } return out;
  }
  /** True once a new piece sits between the open fingers, so the driver does not have to time it. */
  private ready() { if (this.dropped.size) { const near = new Set(this.between(0.075, 0.09, 9)); for (const b of this.dropped) if (!near.has(b)) this.dropped.delete(b); } return this.between(0.022, 0.035).some(b => !this.dropped.has(b)); }
  private face: { q: Quadrant; to: number; dir: number; t: number; ok: number } | null = null;
  /** The toggle within reach of the roller. */
  private toggleHere() { if (this.r.sim.game) return null; const [x, y] = this.r.pos; return QUADS.find(q => { const t = TOGGLES[q], wall = Math.abs(t.x) > Math.abs(t.y); return Math.abs(wall ? t.x - x : t.y - y) < 0.3 && Math.abs(wall ? t.y - y : t.x - x) < 0.42; }) ?? null; }
  /** At a toggle one press turns exactly one face, and holding goes on face by face. Anywhere else the roller just spins. */
  private roll(dir: number, pressed: boolean) {
    const third = (2 * Math.PI) / 3, port = this.r.cfg.roller.motor.port, q = this.toggleHere(), f = this.face; if (!q || (f && f.q !== q)) { this.face = null; this.r.command(port, dir ? 'voltage' : 'brake', dir * 9000); return; }
    const a = this.r.sim.data.qpos[this.r.sim.toggles[q].q]; if (dir && (pressed || !f || (f.ok > 0.3 && f.dir === dir))) { const s = -dir, from = f && f.dir === dir && f.ok < 0.05 ? f.to : a; this.face = { q, dir, t: 0, ok: 0, to: s * third * (Math.floor((s * from) / third + 0.25) + 1) }; }
    const n = this.face; if (!n) { this.r.command(port, 'brake'); return; } const e = n.to - a; n.t += 0.01; n.ok = Math.abs(e) < 0.06 ? n.ok + 0.01 : 0; if (!dir && (n.ok > 0.1 || n.t > 1)) this.face = null;
    this.r.command(port, Math.abs(e) < 0.05 ? 'brake' : 'voltage', -Math.sign(e) * Math.min(10000, 2200 + 5200 * Math.abs(e)));
  }
}
export class Session {
  /** In other games than Override only the part that every game has (GameMatch) is there; `play` has that type. */ sim: Sim; match: Match; get play(): GameMatch { return this.match as unknown as GameMatch; } pads: Pad[]; runners: (RoutineRunner | null)[]; drivers: (DriverControl | null)[];
  /** The latest routine of each robot. Its log stays here after the driver takes over. */
  ran: (RoutineRunner | null)[];
  private teams = teamsFor();
  /** Computer players, by robot. */ brains: (Brain | null)[]; readonly board: Board;
  /** Set for robots running real code: called instead of the built-in controllers. */
  external = new Set<number>();
  /** Driver input of robot 0, run-length coded as [ticks, LX, LY, RX, RY, buttons, and Pad.face when it is set, with OWN_FRONT for 'robot']. */
  recording: number[][] = []; private replays: { i: number; left: number }[];
  constructor(mj: MainModule, readonly o: SessionOptions) {
    const ent = o.entries.map(e => ({ ...e }));
    this.sim = new Sim(mj, { kind: o.kind, robots: ent, objects: o.objects, seed: o.seed, jitter: o.jitter, bare: o.bare, game: o.game && o.game !== 'override' ? gameOf(o.game) : undefined });
    if (o.poseJitter) for (const r of this.sim.robots) { // real setups are never placed perfectly
      const q = this.sim.data.qpos, g = () => (this.sim.rand() * 2 - 1), a = (g() * o.poseJitter.deg * Math.PI) / 360;
      q[r.q] += g() * o.poseJitter.inches * 0.0254; q[r.q + 1] += g() * o.poseJitter.inches * 0.0254;
      const w = q[r.q + 3], z = q[r.q + 6]; q[r.q + 3] = w * Math.cos(a) - z * Math.sin(a); q[r.q + 6] = w * Math.sin(a) + z * Math.cos(a);
    }
    if (o.poseJitter) this.sim.mj.mj_forward(this.sim.model, this.sim.data);
    this.match = this.sim.game ? (this.sim.game.match(this.sim, o.kind) as unknown as Match) : new Match(this.sim, o.kind); this.match.skipAuton = !!o.skipAuton;
    mj.mj_forward(this.sim.model, this.sim.data); // preloads were just placed
    this.pads = ent.map(idlePad); this.replays = ent.map(() => ({ i: -1, left: 0 })); this.runners = ent.map(() => null); this.ran = ent.map(() => null); this.drivers = ent.map(() => null);
    this.board = new Board(this.match); this.brains = ent.map((e, i) => (e.ai ? this.brain(i, e.ai) : null));
    ent.forEach((e, i) => { if (e.code) this.external.add(i); });
    // Computer partners know what a person is going to do in autonomous, and keep out of the way of it.
    if (!this.sim.game) ent.forEach((e, i) => {
      const r = this.sim.robots[i], team = this.teams[r.place.alliance]; if (e.code) { team.players.set(i, { x: r.pos[0], y: r.pos[1] }); return; } if (!e.routine) { if (!e.ai && !e.autonAi) team.routines.set(i, { goals: [], toggles: [], path: [{ x: r.pos[0], y: r.pos[1], t: 0 }] }); return; } team.players.delete(i);
      const t = targets(e.routine, r.cfg); team.routines.set(i, { goals: t.goals, toggles: t.toggles, path: t.path.map(q => ({ x: q.x * IN, y: q.y * IN, t: q.t })) });
    });
    this.match.onPhase = p => this.sim.robots.forEach((r, i) => {
      if (this.external.has(i)) return; this.brains[i]?.reset();
      if (p === 'auton' && ent[i].autonAi && !ent[i].routine && !this.brains[i]) { this.brains[i] = this.brain(i, ent[i].autonAi!); this.guests.add(i); }
      else if (p !== 'auton' && this.guests.delete(i)) this.brains[i] = null;
      if (p === 'driver' && this.away.has(i)) { this.brains[i] = this.brain(i, this.away.get(i)!); this.away.delete(i); }
      this.runners[i] = p === 'auton' && ent[i].routine ? new RoutineRunner(r, ent[i].routine!) : null;
      this.drivers[i] = p === 'driver' && ent[i].driver === 'human' ? this.driver(i) : null;
      if (p === 'driver' && o.kind === 'practice' && ent[i].routine) { this.runners[i] = new RoutineRunner(r, ent[i].routine!); }
      this.ran[i] = this.runners[i] ?? this.ran[i];
      if (p === 'pause' || p === 'settling' || p === 'done') { r.stopAll(); for (const q of r.cfg.lift.motors) r.command(q.port, 'hold'); r.command(r.cfg.wrist.motor.port, 'hold'); if (hasClaw(r.cfg) && clawMotor(r.cfg)) r.command(r.cfg.claw.motor.port, 'hold'); for (const k of r.mechs) k.stop(); }
    });
  }
  private driver(i: number) { const g = this.sim.game, r = this.sim.robots[i]; return new DriverControl(r, !!this.o.fieldCentric, g?.assist && ((p, w) => g.assist!(r, this.play, p, w)), this.o.antiTip ?? true); }
  /** Robots the computer drives in autonomous only, and those it takes over when driver control begins. */ private guests = new Set<number>(); private away = new Map<number, Level>();
  private brain(i: number, level: Level): Brain | null { const r = this.sim.robots[i], g = this.sim.game; if (g) return (g.brain?.(r, this.play, level, rng((this.o.seed ?? 1) * 977 + i)) ?? null) as unknown as Brain | null; /* a GameBrain has the part of it that is used here */ return new Brain(r, this.match, this.board, this.teams[r.place.alliance], level, rng((this.o.seed ?? 1) * 977 + i)); }
  /** Lets the computer drive a person's robot, for example while they are away. Null gives it back as it stands. Autonomous needs no driver, so it goes on as planned and the change waits for driver control. */
  handOver(i: number, level: Level | null) {
    const p = this.match.phase; if (p === 'auton' || p === 'pause' || (p === 'ready' && this.match.autonLength > 0 && !this.match.skipAuton)) { if (level) this.away.set(i, level); else this.away.delete(i); this.pads[i] = idlePad(); return; }
    const r = this.sim.robots[i]; this.brains[i]?.reset(); this.brains[i] = level ? this.brain(i, level) : null; this.pads[i] = idlePad();
    if (!level) { r.stopAll(); const on = this.match.phase === 'driver' && this.o.entries[i].driver === 'human'; this.drivers[i] = on ? this.driver(i) : null; }
  }
  /** 10 ms of simulated time. */
  tick() {
    if (this.match.phase === 'driver') this.o.entries.forEach((e, i) => {
      const c = this.replays[i]; if (!e.replay) return;
      if (c.left <= 0) c.left = e.replay[++c.i]?.[0] ?? Infinity; c.left--;
      const f = e.replay[c.i]; this.pads[i] = f ? { axes: [f[1], f[2], f[3], f[4]], buttons: f[5], face: f[6] === OWN_FRONT ? 'robot' : f[6] ?? null } : idlePad();
    });
    if (this.match.phase === 'driver' && this.pads[0]) {
      const q = this.pads[0], face = typeof q.face === 'number' ? Math.round(q.face) : q.face ?? (this.o.entries[0].replay || this.sim.robots[0].holonomic ? null : 'robot') /* tells a tank's drive from those of earlier versions */, p: Pad = (this.pads[0] = { axes: q.axes.map(Math.round) as Pad['axes'], buttons: q.buttons, face }), l = this.recording.at(-1), v = [...p.axes, p.buttons, ...(face === null ? [] : [face === 'robot' ? OWN_FRONT : face])]; // drives with exactly what it records
      if (l && l.length === v.length + 1 && v.every((x, k) => x === l[k + 1])) l[0]++; else this.recording.push([1, ...v]);
    }
    const live = this.match.phase === 'auton' || this.match.phase === 'driver';
    this.sim.robots.forEach((r, i) => {
      if (this.match.referee.disabled.has(i)) { r.stopAll(); return; } if (this.brains[i]) { if (live) this.brains[i]!.tick(); return; }
      const run = this.runners[i]; if (run && !run.done) run.tick(); else if (run?.done && this.drivers[i]) { this.runners[i] = null; this.drivers[i] = this.driver(i); } // starts from where the routine left the lift, wrist and claw
       else if (run) run.tick();
      else this.drivers[i]?.tick(this.pads[i], (this.pads[i].face ?? null) !== null || !(r.holonomic || this.o.entries[i].replay));
    });
    if (!this.sim.game) { if (this.match.phase === 'driver') this.sleeves(); else if (this.match.phase === 'auton' && this.o.kind === 'skills-auton') { this.sleeves(); this.crew(); } } this.sim.tick(); this.match.tick();
  }
  /** Every place on a robot that takes pieces in, and the way it faces. */
  private mouths(r: RobotSim) { const [gx] = r.kin.grip(r.liftQ), dx = Math.cos(r.yaw), dy = Math.sin(r.yaw), claw = hasClaw(r.cfg) ? [{ x: r.pos[0] + gx * dx, y: r.pos[1] + gx * dy, dx }] : []; return [...claw, ...r.mechs.filter(k => MECHS[k.m.type].holds).map(k => { const m = k.mouth(), side = k.side; return { x: m.x, y: m.y, dx: Math.cos(r.yaw + side) }; })]; }
  private opened = LOADERS.map(() => false);
  /** Raises a loader's sleeve when one of its own robots comes up to it with the claw or an intake, and lowers it again behind it. Computer players do this themselves. */
  private sleeves() {
    LOADERS.forEach((l, i) => {
      const near = this.sim.robots.some((r, k) => { if (this.brains[k] || r.place.alliance !== l.alliance) return false; return this.mouths(r).some(q => Math.abs(l.x - q.x) < (this.opened[i] ? 0.5 : 0.42) && Math.abs(l.y - q.y) < 0.2 && q.dx * Math.sign(l.x) > 0.7); });
      if (near) this.sim.sleeveUp[i] = this.opened[i] = true; else if (this.opened[i]) this.sim.sleeveUp[i] = this.opened[i] = false;
    });
  }
  /** Points on the field, without the bonus, in any game. */
  totals(auton = false): { red: number; blue: number } { return this.sim.game ? this.play.totals(auton) : this.match.score(auton); }
  /** Red loaders the routine takes a piece from, and how long each has been empty. */ private feeds: { i: number; empty: number }[] | null = null;
  /** The drive team in an Autonomous Coding Skills run: it may load at any time (RSC2e). Each loader the routine drives up to gets a cup with a pin, yellow up, a second after it was emptied. */
  private crew() {
    this.feeds ??= LOADERS.flatMap((l, i) => { const at = this.sim.robots.some((r, k) => { const reach = r.kin.grip(0)[0]; return !!this.o.entries[k].routine && unroll(this.o.entries[k].routine!).steps.some(q => { if ((q.t !== 'path' && q.t !== 'move') || q.off || q.heading === undefined) return false; const h = (q.heading * Math.PI) / 180; return Math.hypot(q.x * IN + reach * Math.sin(h) - l.x - LOADER_BORE, q.y * IN + reach * Math.cos(h) - l.y) < 0.08; }); }); return l.alliance === 'red' && at ? [{ i, empty: CREW }] : []; });
    for (const f of this.feeds) { const l = LOADERS[f.i], full = [...this.sim.pins, ...this.sim.cups].some(o => { const p = this.sim.state(o).p; return Math.hypot(p[0] - l.x - LOADER_BORE, p[1] - l.y) < 0.13 && p[2] < 0.6; }); f.empty = full ? 0 : f.empty + 0.01; if (f.empty >= CREW && this.match.loads.red.cups.length && this.match.loads.red.pins.length) { this.match.load(f.i, 'both', 'any', true, true); f.empty = 0; } }
  }
  dispose() { this.sim.dispose(); }
}
