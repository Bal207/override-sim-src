// Built-in autonomous routines: data format, runner, and HoloLib export. Inches and compass degrees.
import { GOALS, HALF, IN, QUADS, TOGGLES, startLayout, type Alliance, type Color, type Quadrant } from './field.ts';
import type { RobotSim } from './sim.ts';
import { limitsOf, planPath, sample, voltTorque, type Limits, type Node, type Timed, type XY } from './path.ts';
import { SwingPlan } from './swing.ts';
import { DRIFT_SLIP, Drifter, driftModel, driftProblem } from './drift.ts';
import { MECHS, PLUGINS, aligner, clampy, edgeOf, holdPoint, mechBox, mechsOf, rollers, sideOf, sideYaw, usesMotor, usesPiston, type Mechanism } from './mechs.ts';
import { outDeg } from './mechsim.ts';
import type { Reading } from './sensors.ts';
import { LONGEST, active as actives, changeOf, course as follow, follows, groupAt, idle, isHead, unlink, unroll as writeOut, under, type Unrolled } from './blocks.ts';
import { share, usersOf, type Shared } from './knobs.ts';
import { JOIN, WITHIN, condProblem, isMany, leaves, colourOf, holds, isRef, needsDrive, readsOf, sayCond, sensorAt, turnCond, valueOf, type Cond, type SensorRef, type Senses } from './conds.ts';
import { mountOrigin } from './parts.ts';
import { MIRRORED, STEPS } from '../games/registry.ts';
import type { GameId, GameStep } from '../games/game.ts';
import { CLAW_LEAST, CLAW_WIDE, RATCHET_TURN, clawAir, clawTurn, groupFree, hasClaw, holonomic, liftKin, outline, ratedRpm, ratioOf, SENSORS, speedAlong, wheels as wheelsOf, type MotorDef, type RobotConfig, type Sensor } from './robot.ts';

type Action =
  /** `dir` matters to drives that cannot strafe; without it the runner picks the shorter way. `wait: false` starts the drive and goes straight on to the next steps. The next drive or turn still waits for it. */
  | { t: 'move'; x: number; y: number; heading?: number; speed?: number; through?: boolean; wait?: boolean; timeout?: number; dir?: 'forward' | 'back'; slow?: Slow; marks?: Mark[] }
  /** `at` turns to face a point instead, with its back when `tail`. `way` forces the direction. `swing` keeps the wheels of that side still, for drives that cannot strafe. */
  | { t: 'turn'; heading: number; at?: XY; tail?: boolean; way?: 'left' | 'right'; swing?: 'left' | 'right'; speed?: number; timeout?: number }
  /** Drives a smooth curve through `points` to x, y. 'pursuit' steers at a point `look` inches ahead on the curve. 'profile' times the whole curve first (2D motion profiling) and tracks where the robot should be at each moment, with at most `accel` in/s². 'drift' slides a tank through the curve, nose up to `slip` degrees into the turn (drift.ts). 'swing' drifts from pose to pose with the nose free on the way, so it can back off, spin while it slides and arrive nose first (swing.ts); `leave` and `arrive` are the inches it goes straight at each end. */
  | { t: 'path'; mode: 'pursuit' | 'profile' | 'drift' | 'swing'; slip?: number; spin?: 'left' | 'right'; leave?: number; arrive?: number; /** a swing keeps strictly to its straight parts */ firm?: boolean; /** where a swing was planned from. The robot follows that plan from wherever it stands nearby, and plans anew only when it is far off */ from?: XY & { heading: number }; /** inches a swing ends beside its plan, for wheels that slip the same way each time */ nudge?: XY; points: XY[]; x: number; y: number; heading?: number; speed?: number; accel?: number; look?: number; dir?: 'forward' | 'back'; wait?: boolean; timeout?: number; slow?: Slow; marks?: Mark[] }
  /** Holds the next steps until a condition is true. After `timeout` seconds it carries on, or ends the routine with `stop`. Routines saved before conditions existed only have `inches`: how far the running drive has to get, with no limit of its own. */
  | { t: 'until'; inches?: number; on?: Cond; timeout?: number; stop?: boolean }
  /** Drives straight in one direction, keeping its heading, until a condition is true. `most` inches or `timeout` seconds are the end of it either way. */
  | { t: 'seek'; dir: Way; on: Cond; speed?: number; most?: number; timeout?: number; stop?: boolean }
  /** Runs the next `n` steps only when a condition is true at that moment. Steps that are switched off count too. */
  | { t: 'if'; on: Cond; n: number }
  /** Right after the steps of an "if": runs its own `n` steps when that one was not true. */
  | { t: 'else'; n: number }
  /** Runs the next `n` steps `times` times, or until a condition is true. It looks before every pass. */
  | { t: 'repeat'; times: number; on?: Cond; n: number }
  /** Gives the next `n` steps a name, to fold them away and to run them again elsewhere. */
  | { t: 'group'; name: string; n: number; /** folded in the list */ fold?: boolean }
  /** Runs the steps of a group again, mirrored to the other half of the side and moved by some inches if wanted. */
  | { t: 'call'; name: string; as?: 'mirror'; dx?: number; dy?: number }
  /** Turns a toggle to a colour: backs the roller up to it, turns it and drives off again. */
  | { t: 'toggle'; q: Quadrant; color: Color; timeout?: number }
  /** Corrects where the robot thinks it is, from a GPS sensor or from a range sensor that looks at a wall. */
  | { t: 'fix'; at: SensorRef; wall?: Quadrant; /** false: the next steps go on, and it measures until the robot drives off */ wait?: boolean }
  /** Drives into the wall on that side until it stands against it, and takes its position and heading from the wall. Needs no sensor. */
  | { t: 'square'; dir: Way; timeout?: number }
  | { t: 'lift'; height: number; wait?: boolean }
  | { t: 'claw'; closed: boolean; /** opens only this far, inches between the pads. A motor claw can, a piston opens all the way */ open?: number; wait?: boolean }
  | { t: 'wrist'; deg: number; wait?: boolean }
  | { t: 'roller'; power: number }
  /** Works one of the added mechanisms, by its id. 'run' turns wheels at `v` %. The others are switches, `v` 1 or 0: 'grip' closes a clamp or sends a pusher or wing out, 'turn' turns it over or back, 'spread' opens or closes an intake's sides. */
  | { t: 'mech'; id: number; act: MechAct; v: number; wait?: boolean }
  /** something only one game has, see `StepKind` in src/games/game.ts */
  | GameStep
  | { t: 'wait'; ms: number };
/** The last inches of a drive at another speed. */
export interface Slow { inches: number; speed: number }
/** Something to do while a drive runs, `at` % of the way. */
export interface Mark { at: number; do: Quick }
export type Quick = Extract<Action, { t: 'lift' | 'claw' | 'wrist' | 'roller' | 'mech' }>;
export const QUICK = ['lift', 'claw', 'wrist', 'roller', 'mech'] as const, MARKS = 8;
export type Way = 'forward' | 'back' | 'left' | 'right';
export type MechAct = 'run' | 'grip' | 'turn' | 'spread';
/** `off` leaves a step out of the run without deleting it. */
export type Step = Action & { off?: boolean; note?: string; /** numbers of this step that follow a shared value: their name (knobs.ts), and the name of the value */ use?: Record<string, string> };
/** `vars` are shared values. Steps hold the numbers themselves too, so that whoever runs a routine need not know about them. */
export interface Routine { name: string; start: { x: number; y: number; heading: number }; steps: Step[]; vars?: Shared[]; /** the game it is for. Missing: Override */ game?: GameId }
/** What happened to one step. Times in seconds. `off` is how far the real robot was from the point, in inches. `stray` is the farthest it got from the curve of a path. `hit` names what the chassis ran into on the way. `saw` is what a condition read when the step began and when it ended, `met` whether it was true. `skip`: an "if" left the step out. `stop`: the routine ended here. `fix`: inches the position was corrected by. */
export interface StepLog { start: number; end: number; late?: boolean; off?: number; stray?: number; hit?: string; saw?: [number | null, number | null]; met?: boolean; skip?: boolean; stop?: boolean; fix?: number; why?: string; /** inches its position was already wrong when the drive began */ was?: number; /** when it ran each time, for a step that ran more than once */ laps?: { start: number; end: number }[] }
/** Seconds a drive or turn may take before the routine gives up on it, as in HoloLib and LemLib. */
export const TIMEOUT = 5, PATH_TIMEOUT = 10, LOOK = 10;
/** Seconds a wait, a drive until something and a toggle may take, and how far and fast such a drive goes at most, when the step does not say. */
/** Readings a robot takes of a wall before the match, when its routine opens with that. */
const WAITED = 30;
export const WAIT = 3, SEEK_TIMEOUT = 5, TOGGLE_TIMEOUT = 6, SQUARE_TIMEOUT = 4, SEEK = 48, SEEK_SPEED = 0.3;
/** Goal names by id, as the score panel shows them. */
export const GOAL_NAMES = ['Midfield', 'Red 2', 'Red 1', 'Red 3', 'Red 4', 'Blue 2', 'Blue 1', 'Blue 3', 'Blue 4'];
/** Ending farther than this from a point, in inches, is worth telling about. */
export const MISS = 4;
export const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** A sensor on a wheel that rolls freely over the floor. */
export const isTracker = (s: Sensor) => (s.kind === 'rotation' || s.kind === 'encoder') && s.reads === 'wheel';
/** Odometry from the IMU, the motor encoders and any tracking wheels, the same information robot code has. Tracking wheels do not slip, so in the directions they roll they count far more than the driven ones. */
export class Odometry {
  x = 0; y = 0; heading = 0; vx = 0; vy = 0;
  private last: number[]; private r0: number; private free: { i: number; ux: number; uy: number; lever: number; per: number; at: number }[];
  constructor(private r: RobotSim, s: { x: number; y: number; heading: number }) {
    this.free = r.cfg.sensors.flatMap((q, i) => { if (!isTracker(q)) return []; const a = (q.yaw * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a); return [{ i, ux, uy, lever: q.x * uy - q.y * ux, per: ((q.kind === 'rotation' ? 0.01 : 1) * Math.PI * (q.dia ?? 2)) / 360, at: 0 }]; });
    if (this.free.length) r.rig.prime(); for (const f of this.free) f.at = this.rolled(f); this.x = s.x; this.y = s.y; this.heading = s.heading; this.last = this.rims(); this.r0 = r.imu.rotation - s.heading;
  }
  /** The heading is really this, for example because the robot stands square against a wall. */
  face(h: number) { this.r0 += this.heading - h; this.heading = h; }
  private rolled(f: { i: number; per: number }) { return (this.r.rig.list[f.i].r.v[0] ?? 0) * f.per; }
  private rims() { const g = this.r.cfg.drive.groups; return this.r.wheelDefs.map(w => (g[w.group].motors.length ? shaftAngle(this.r, w.group) * (w.r / IN) * w.gain : 0)); }
  update() {
    const now = this.rims(), h = this.r.imu.rotation - this.r0, dth = (-(h - this.heading) * Math.PI) / 180;
    let a = 0, b = 0, c = 0, p = 0, q = 0; // least squares for forward and left motion
    this.r.wheelDefs.forEach((w, i) => {
      if (!this.r.cfg.drive.groups[w.group].motors.length) return;
      const lever = (w.x * w.uy - w.y * w.ux) / IN, m = now[i] - this.last[i] - lever * dth;
      a += w.ux * w.ux; b += w.ux * w.uy; c += w.uy * w.uy; p += w.ux * m; q += w.uy * m;
    });
    for (const f of this.free) { const now = this.rolled(f), m = now - f.at - f.lever * dth, k = 400; f.at = now; a += k * f.ux * f.ux; b += k * f.ux * f.uy; c += k * f.uy * f.uy; p += k * f.ux * m; q += k * f.uy * m; }
    const det = a * c - b * b, f = Math.abs(det) > 1e-6 ? (c * p - b * q) / det : p / Math.max(a, 1e-9), l = Math.abs(det) > 1e-6 ? (a * q - b * p) / det : 0;
    const mid = (((h + this.heading) / 2) * Math.PI) / 180, dx = f * Math.sin(mid) - l * Math.cos(mid), dy = f * Math.cos(mid) + l * Math.sin(mid);
    this.x += dx; this.y += dy; this.vx = dx / 0.01; this.vy = dy / 0.01; this.heading = h; this.last = now;
  }
}
/** Commands field-relative velocity (in/s, deg/s clockwise) through motor voltages. */
export function driveField(r: RobotSim, heading: number, vx: number, vy: number, w: number, ax = 0, ay = 0, aw = 0) {
  const h = (heading * Math.PI) / 180, s = Math.sin(h), c = Math.cos(h); driveRobot(r, vx * s + vy * c, vx * c - vy * s, w, ax * s + ay * c, ax * c - ay * s, aw);
}
/** Angle of a drive group's shaft in radians, read from its first motor's encoder. */
const shaftAngle = (r: RobotSim, gi: number, what: 'pos' | 'vel' = 'pos') => { const g = r.cfg.drive.groups[gi], d = g.motors[0]; return Math.sign(d.port) * r.motors.get(Math.abs(d.port))![what] * ratioOf(g, d); };
export const topSpeed = (c: RobotConfig) => speedAlong(c, 1, 0) * 0.955;
/** `aFwd` and `aRight` (in/s²) add the voltage that speeding up the robot's weight takes, `aTurn` (deg/s² clockwise) what spinning it up takes. */
export function driveRobot(r: RobotSim, fwd: number, right: number, w: number, aFwd = 0, aRight = 0, aTurn = 0) {
  const G = r.cfg.drive.groups, om = (-w * Math.PI) / 180, P = r.wheelDefs.filter(k => G[k.group].motors.length), sx = P.reduce((a, k) => a + k.ux ** 2, 0), sy = P.reduce((a, k) => a + k.uy ** 2, 0), kg = r.cfg.massKg * IN, twist = P.reduce((a, k) => a + (k.x * k.uy - k.y * k.ux) ** 2, 0), spin = ((-aTurn * Math.PI) / 180) * r.cfg.massKg * 0.0155 / Math.max(1e-6, twist);
  const volts = G.map((g, gi) => {
    const ws = r.wheelDefs.filter(k => k.group === gi); if (!g.motors.length || !ws.length) return 0;
    const rad = ws.reduce((a, k) => a + k.r, 0) / ws.length / IN, free = groupFree(g) * rad;
    const want = ws.reduce((a, k) => a + ((fwd * k.ux - right * k.uy + (om * (k.x * k.uy - k.y * k.ux)) / IN) / k.gain) * ((rad * IN) / k.r), 0) / ws.length;
    const pull = aFwd || aRight || aTurn ? ws.reduce((a, k) => a + ((sx > 0.01 ? (aFwd * k.ux) / sx : 0) - (sy > 0.01 ? (aRight * k.uy) / sy : 0)) * kg * k.r * k.gain + spin * (k.x * k.uy - k.y * k.ux) * k.r * k.gain, 0) / (voltTorque(g) * r.cfg.drive.efficiency) : 0;
    return pull * 1000 + (want / free) * 12000 + (Math.abs(want) > 0.2 ? Math.sign(want) * 900 : 0) + (want - shaftAngle(r, gi, 'vel') * rad) * 110;
  });
  const k = Math.min(1, 12000 / Math.max(1, ...volts.map(Math.abs)));
  G.forEach((g, gi) => { for (const d of g.motors) r.command(d.port, 'voltage', volts[gi] * k); });
}
// ---------- toggles ----------
/** How far a toggle roller turns while it pushes a toggle on by one face. Measured in the simulation: anything from 100 to 130 works, and the toggle's own detent does the rest. */
export const FACE_DEG = 120;
/** A roller that turns toggles: its motor, the side of the robot it is on (radians from the front, counter-clockwise), and how far that side is from the middle in inches. */
interface Turner { port: number; ratio: number; yaw: number; edge: number; side: number }
export function turnerOf(c: RobotConfig): Turner | null {
  if (c.roller.on) return { port: c.roller.motor.port, ratio: 1, yaw: Math.PI, edge: -outline(c).tail / IN, side: 0 };
  for (const m of mechsOf(c)) if (m.type === 'toggle' && m.motors[0]) { const at = sideOf(c, m), e = edgeOf(c, at, 'toggle'); if (holonomic(c) || at === 'front' || at === 'back') return { port: m.motors[0].port, ratio: m.motors[0].ratio ?? m.ratio, yaw: (sideYaw[at] * Math.PI) / 180, edge: Math.abs(e[0] + e[1]) / IN, side: m.side }; } return null;
}
/** Where the robot's middle is when its roller side touches the wall under a toggle, as near as possible to where it stands. `nx`, `ny` point from the wall into the field. */
export function besideToggle(c: RobotConfig, T: Turner, q: Quadrant, from: XY): Spot & { nx: number; ny: number } {
  const g = TOGGLES[q], side = q === 'W' || q === 'E', nx = side ? -Math.sign(g.x) : 0, ny = side ? 0 : -Math.sign(g.y), wall = (Math.atan2(-nx, -ny) * 180) / Math.PI, room = Math.max(0, Math.min(5, 17.5 - c.frame.widthIn / 2)); // the cups beside the toggle start 18.8 in from its middle
  const shift = (side ? -nx : ny) * T.side, k = Math.max(-room, Math.min(room, (side ? from.y : from.x) + shift)) - shift, d = HALF / IN - T.edge; return { x: side ? -nx * d : k, y: side ? k : -ny * d, heading: (((wall + (T.yaw * 180) / Math.PI) % 360) + 360) % 360, nx, ny };
}
/** Faces to turn a toggle by, positive or negative, to get from one colour to another. */
export function faceTurns(q: Quadrant, from: Color, to: Color): -1 | 0 | 1 { const own = q === 'W' || q === 'S' ? 'R' : 'B', at = (k: Color) => (k === 'Y' ? 0 : k === own ? 1 : 2), d = (at(to) - at(from) + 3) % 3; return d === 2 ? -1 : (d as 0 | 1); }
/** Heights at which an optical sensor looks at the face of a toggle that counts, inches. Lower down it sees the next one. */
export const EYE: [number, number] = [13.3, 14];
/** An optical sensor that looks at the toggle while the roller is on it, or null. */
export function lookout(c: RobotConfig, T: Turner): SensorRef | null {
  const s = c.sensors.find(k => { const a = T.yaw - (k.yaw * Math.PI) / 180, out = k.x * Math.cos(T.yaw) + k.y * Math.sin(T.yaw); return k.kind === 'optical' && k.on === 'base' && Math.cos(a) > 0.94 && Math.abs(k.pitch) < 8 && k.z >= EYE[0] && k.z <= EYE[1] && out > T.edge - 3 && out < T.edge + 0.6; }); return s ? { kind: 'optical', port: s.port } : null;
}
// ---------- position from sensors ----------
/** Farthest a range sensor may move the position, in inches: more than that means it saw something else than the wall. */
export const WALL_TRUST = 8;
const WALL_AT: Record<Quadrant, number> = { N: 0, E: 90, S: 180, W: 270 };
/** How far a reading says the robot is from where it thinks it is, in inches, or why it cannot say. */
export function fixBy(c: RobotConfig, s: Sensor, v: number[], o: Spot, wall: Quadrant = 'W'): XY | string {
  const at = mountOrigin(c, s.on), f = at[0] / IN + s.x, l = at[1] / IN + s.y, h = (o.heading * Math.PI) / 180, mx = f * Math.sin(h) - l * Math.cos(h), my = f * Math.cos(h) + l * Math.sin(h);
  if (s.kind === 'gps') return v[3] / IN > 2 ? 'The GPS sensor does not see enough of the code strips.' : { x: v[0] / IN - mx - o.x, y: v[1] / IN - my - o.y };
  if (s.kind !== 'distance' && s.kind !== 'ultrasonic') return 'This sensor cannot tell where the robot is.'; const d = s.kind === 'distance' ? v[0] / 25.4 : v[0] / 254, max = s.kind === 'distance' ? 78 : 118; if (d < 0 || d > max) return 'Nothing was in range of the sensor.';
  const to = WALL_AT[wall], skew = wrap(o.heading - s.yaw - to); if (Math.abs(skew) > 25) return `The sensor did not point at that wall. It was ${Math.abs(skew).toFixed(0)}° off.`;
  const nx = Math.sin((to * Math.PI) / 180), ny = Math.cos((to * Math.PI) / 180), e = HALF / IN - d * Math.cos((skew * Math.PI) / 180) * Math.cos((s.pitch * Math.PI) / 180) - (mx * nx + my * ny) - (o.x * nx + o.y * ny);
  return Math.abs(e) > WALL_TRUST ? `The reading was ${Math.abs(e).toFixed(0)} in off, so the sensor saw something else than the wall.` : { x: e * nx || 0, y: e * ny || 0 };
}
const WAYS: Record<Way, number> = { forward: 0, right: 90, back: 180, left: -90 };
/** How far one side of the robot is from its middle, in inches, or why it cannot stand against a wall with that side. `height`: how high the claw is. */
export function flank(c: RobotConfig, dir: Way): number | string {
  const o = outline(c), side = dir === 'left' || dir === 'right'; if (side && !holonomic(c)) return 'this drivetrain cannot slide sideways';
  const out = mechsOf(c).find((m, i) => { const [lo, hi] = mechBox(c, i); return m.type !== 'toggle' && (side ? (dir === 'left' ? hi[1] : -lo[1]) > o.half + 0.004 : dir === 'back' ? lo[0] < o.tail - 0.004 : hi[0] > o.front + 0.004); }); if (out) return `the ${out.name.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())} would touch the wall first. Use another side`; if (side) return o.half / IN;
  if (dir === 'back') return -o.tail / IN; return hasClaw(c) && o.reach > o.front + 0.005 ? 'its claw would touch the wall first. Use another side' : Math.max(o.front, o.reach) / IN;
}
/** The wall a robot faces with one side, and how far that side is turned away from it. */
export function wallOf(heading: number, dir: Way): { wall: Quadrant; skew: number } { const d = heading + WAYS[dir], wall = (['N', 'E', 'S', 'W'] as const)[((Math.round(d / 90) % 4) + 4) % 4]; return { wall, skew: wrap(d - WALL_AT[wall]) }; }
/** Motor degrees that bring the claw to a height. */
export const liftDeg = (c: RobotConfig, inches: number, d: MotorDef = c.lift.motors[0]) => { const k = liftKin(c); return ((k.coord(inches) / k.perRad) * 180 * c.lift.ratio) / Math.PI / (d?.ratio ?? c.lift.ratio); };
export const setLift = (r: RobotSim, inches: number) => { if (r.kin.stages) for (const d of r.cfg.lift.motors) r.command(d.port, 'position', ((r.kin.coord(inches) / r.kin.perRad) * 180 * r.cfg.lift.ratio) / Math.PI / (d.ratio ?? r.cfg.lift.ratio), ratedRpm(d)); };
export const setWrist = (r: RobotSim, deg: number) => { if (r.cfg.wrist.on) r.command(r.cfg.wrist.motor.port, 'position', deg / r.cfg.wrist.ratio, ratedRpm(r.cfg.wrist.motor)); };

const hasSensor = (q: Cond) => leaves(q).some(k => k.c === 'sensor');
const STANDING = startLayout('h2h').cups.filter(q => Math.abs(q.p[0]) < 1.8 && Math.abs(q.p[1]) < 1.8).map(q => ({ x: q.p[0] / IN, y: q.p[1] / IN }));
/** Seconds a robot rolls on before it slows down as told. */
const LAG = 0.05;
/** Whether a robot that cannot strafe goes straight to a point and turns there: it cannot curve in when it would have to arrive sideways or the other way round, and on rollers alone a long curve ends inches off. */
export function straight(from: XY & { heading: number }, s: { x: number; y: number; heading?: number; dir?: 'forward' | 'back' }, grips: boolean): { to: number; back: boolean } | null {
  const ex = s.x - from.x, ey = s.y - from.y, d = Math.hypot(ex, ey), th = ((s.heading ?? 0) * Math.PI) / 180, along = ex * Math.sin(th) + ey * Math.cos(th); if (d < 0.5 || s.heading === undefined) return null;
  const to = (Math.atan2(ex, ey) * 180) / Math.PI; return (!grips && (d > 8 || Math.abs(wrap(s.heading - from.heading)) > 25)) || (s.dir ? (s.dir === 'back' ? -along : along) : Math.abs(along)) < d / 2 ? { to, back: s.dir ? s.dir === 'back' : Math.abs(along) > d / 2 ? along < 0 : Math.abs(wrap(to - from.heading)) > 100 } : null;
}
export class RoutineRunner {
  i = -1; done = false; time = 0; odom: Odometry; trace: [number, number][] = []; private raw: (StepLog | undefined)[] = []; /** what really runs, with every repeat written out */ readonly routine: Routine; private src: number[] | null;
  private t0 = 0; private settled = 0; private hold: { x: number; y: number; heading: number; free?: boolean; spin?: boolean; /** the heading is counted on past a full turn, so it cannot take the shorter way */ whole?: boolean; swing?: 'left' | 'right'; dir?: 'forward' | 'back'; /** goes straight there and turns there, instead of curving in: the bearing it drives on, and whether backwards */ line?: { to: number; back: boolean }; /** it did, and only turns now */ turning?: boolean };
  private cmd = { x: 0, y: 0, w: 0 }; private push = 0; /** measured turning speed, deg/s clockwise */ private rate = 0; /** and driving speed, in/s, smoothed */ private flow = 0;
  /** The drive or turn that is running. Other steps can run beside it. */
  private drive: { i: number; t0: number; gone: number; speed: number; through: boolean; limit: number; from: XY; total: number; slow?: Slow; /** what is still to do on the way */ marks: Mark[] } | null = null; private begun = -1;
  /** Traction wheels away from the middle have to slide sideways to turn. */
  private scrubs: boolean; private grips: boolean;
  constructor(private r: RobotSim, private written: Routine) { const w = unroll(written), routine = (this.routine = w.src ? { ...written, steps: w.steps } : written); this.src = w.src; if (routine.steps.some(s => (s.t === 'fix' || ((s.t === 'until' || s.t === 'seek' || s.t === 'if') && !!s.on && hasSensor(s.on))) && !s.off)) r.rig.prime(); this.grips = r.wheelDefs.some(w => w.type === 'traction'); this.scrubs = r.wheelDefs.some(w => w.type === 'traction' && Math.abs(w.x) > 0.03); this.odom = new Odometry(r, routine.start); this.hold = { ...routine.start }; }
  /** The step of the routine that runs now. */
  get step() { return this.src ? this.src[this.i] ?? this.i : this.i; }
  /** When the last step ended. */ get ended() { return Math.max(0, ...this.raw.map(l => l?.end ?? 0)); }
  /** What happened to each step of the routine as it was written. */
  get log(): (StepLog | undefined)[] {
    const src = this.src, S = this.written.steps; if (!src) return this.raw; const out: (StepLog | undefined)[] = S.map(() => undefined), bad = (l: StepLog) => l.late || l.why || l.stop || (l.off ?? 0) > MISS;
    S.forEach((s, i) => {
      const all = this.raw.flatMap((l, k) => (l && src[k] === i ? [{ l, k }] : [])), ran = all.filter(q => !q.l.skip); if (!all.length) return; if (!ran.length) { out[i] = all[0].l; return; } const w = ran.find(q => bad(q.l)) ?? ran[0];
      if (s.t !== 'call') { out[i] = ran.length < 2 ? w.l : { ...w.l, laps: ran.map(q => ({ start: q.l.start, end: q.l.end })) }; return; }
      const l = w.l, q = this.routine.steps[w.k]; out[i] = { start: ran[0].l.start, end: Math.max(...ran.map(x => x.l.end)), ...(ran.some(x => x.l.stop) ? { stop: true } : {}), ...(bad(l) ? { late: true, why: `${say(q, this.r.cfg)}: ${l.why ?? (l.late ? `it was not done after ${(l.end - l.start).toFixed(1)} s${l.off ? `, ${l.off.toFixed(1)} in from the point` : ''}.` : `it ended ${l.off!.toFixed(1)} in from the point.`)}` } : {}) };
    });
    for (let i = S.length - 1; i >= 0; i--) if (isHead(S[i]) && S[i].t !== 'if') { const l = out.slice(i + 1, i + 1 + under(S, i)).filter(q => !!q), ran = l.filter(q => !q.skip), at = ran.flatMap(q => q.laps ?? [q]); if (l.length) out[i] = ran.length ? { start: Math.min(...at.map(q => q.start)), end: Math.max(...at.map(q => q.end)) } : { start: l[0].start, end: l[0].end, skip: true }; }
    return out;
  }
  /** Does something that needs no waiting. */
  private quick(s: Quick) {
    if (s.t === 'lift') setLift(this.r, s.height); else if (s.t === 'wrist') setWrist(this.r, s.deg); else if (s.t === 'claw') this.r.setClaw(s.closed, s.open); else if (s.t === 'roller') { if (this.r.cfg.roller.on) this.r.command(this.r.cfg.roller.motor.port, s.power ? 'voltage' : 'brake', s.power * 120); }
    else { const k = this.r.mechs.find(q => q.m.id === s.id); if (k && mechActs(k.m).includes(s.act)) { if (k.live) k.live.act(s.act, s.v); else if (s.act === 'run') k.run(s.v); else if (s.act === 'grip') k.set(!!s.v); else if (s.act === 'spread') k.spread(!!s.v); else k.turnTo(s.v ? k.m.turned : k.m.rest); } }
  }
  /** Does what is due on the way of the running drive, and at its end whatever is left. */
  private along(all = false) {
    const d = this.drive, T = this.track; if (!d?.marks.length) return; const part = all || d.total < 1 ? 1 : T && !T.drift ? T.nodes[T.at].s / d.total : T ? d.gone / d.total : 1 - Math.hypot(this.hold.x - this.odom.x, this.hold.y - this.odom.y) / d.total;
    while (d.marks.length && d.marks[0].at / 100 <= part + 1e-9) this.quick(d.marks.shift()!.do);
  }
  private next(late = false) { this.sure = 0; const l = this.raw[this.i]; if (l && this.drive?.i !== this.i && this.begun !== this.i) { l.end = this.time; if (late) l.late = true; } this.i++; this.t0 = this.time; if (this.routine.steps[this.i] && !this.routine.steps[this.i].off) this.raw[this.i] = { start: this.time, end: this.time }; }
  // ---------- conditions and longer manoeuvres ----------
  /** Steps still to leave out after an "if" that was not true. */ private pass = 0; /** ticks in a row the condition of this step was true */ private sure = 0;
  /** A step that steers by itself. It runs until the next `yield` every 10 ms and returns whether it worked. */ private task: Generator<void, boolean, void> | null = null; private at = -1; private seeking = 0;
  /** The colour each toggle should show, from the steps so far. A robot cannot see this without an optical sensor. */ private faces: Record<Quadrant, Color> = { W: 'Y', S: 'Y', E: 'Y', N: 'Y' };
  private reading = (at: SensorRef) => this.r.rig.list.find(e => isRef(e.s, at))?.r;
  private get senses(): Senses {
    const o = this.odom, d = this.drive, T = this.track; return { x: o.x, y: o.y, heading: o.heading, time: this.time, driving: !!d || this.seeking > 0, gone: d ? d.gone : this.seeking, left: !d ? 0 : T && !T.drift ? T.nodes.at(-1)!.s - T.nodes[T.at].s : Math.hypot(this.hold.x - o.x, this.hold.y - o.y), lift: this.r.liftIn, cfg: this.r.cfg, reading: this.reading };
  }
  /** Checks the condition of the running step. A sensor has to agree three times in a row, so one noisy reading does not count. */
  private met(q: Cond, once = false): boolean {
    const w = this.senses, yes = holds(q, w), l = this.raw[this.i], v = valueOf(q, w); if (l) l.saw = [l.saw ? l.saw[0] : v, v];
    this.sure = yes ? this.sure + 1 : 0; const ok = yes && (once || !hasSensor(q) || this.sure >= 3); if (l) l.met = ok; return ok;
  }
  /** Ends the routine where the robot is. */
  private halt() {
    this.done = true; this.drive = null; this.track = null; this.task = null; this.stay(); const l = this.raw[this.i]; if (l) { l.end = this.time; l.stop = true; l.late = true; }
    if (this.r.cfg.roller.on) this.r.command(this.r.cfg.roller.motor.port, 'brake'); for (const k of this.r.mechs) if (rollers(k.m.type) || k.m.type === 'toggle') k.run(0);
  }
  /** The next step in use is a drive, so this one does not have to come to rest first. */
  private get drivesOn() { const n = this.routine.steps.slice(this.i + 1).find(k => !k.off); return n?.t === 'move' || n?.t === 'path'; }
  private stay() { const o = this.odom; this.hold = { x: o.x, y: o.y, heading: o.heading, free: !this.r.holonomic }; }
  /** Drives at a speed over the ground along a compass direction, facing `face`. A tank only goes along its own front. */
  private roll(dir: number, v: number, face: number | null) {
    const a = (dir * Math.PI) / 180, w = face === null ? 0 : this.spinRate(wrap(face - this.odom.heading)); if (!this.r.holonomic) return this.tank(Math.cos(((dir - this.odom.heading) * Math.PI) / 180) >= 0 ? v : -v, w);
    const dx = v * Math.sin(a) - this.cmd.x, dy = v * Math.cos(a) - this.cmd.y, k = Math.min(1, (90 * Math.min(1, this.r.cfg.drive.mu) * 0.0125) / Math.max(1e-9, Math.hypot(dx, dy))); this.cmd.x += dx * k; this.cmd.y += dy * k; this.cmd.w += Math.max(-14, Math.min(14, w - this.cmd.w)); driveField(this.r, this.odom.heading, this.cmd.x, this.cmd.y, this.cmd.w);
  }
  private get pace() { return Math.hypot(this.odom.vx, this.odom.vy); }
  private *brake(face: number): Generator<void, void, void> { for (let t = 0; t < 0.4 && (t < 0.03 || this.pace > 1.5); t += 0.01) { this.roll(face, 0, face); yield; } this.stay(); }
  /** A step that belongs to one game, for as long as it may take. */
  private *special(s: GameStep): Generator<void, boolean, void> {
    const k = STEPS[s.act]; if (!k) return false; const run = k.run(this.r, s, { pose: () => ({ x: this.odom.x, y: this.odom.y, heading: this.odom.heading }), drive: (f, r, t) => driveRobot(this.r, f, r, t) });
    for (let t = 0; t < k.timeout; t += 0.01) { const q = run.next(); if (q.done) { this.stay(); return q.value; } yield; } this.stay(); return false;
  }
  private *seek(s: Extract<Step, { t: 'seek' }>): Generator<void, boolean, void> {
    const o = this.odom, face = o.heading, dir = face + (this.r.holonomic ? { forward: 0, right: 90, back: 180, left: -90 }[s.dir] : s.dir === 'back' ? 180 : 0), a = (dir * Math.PI) / 180, x0 = o.x, y0 = o.y, most = s.most ?? SEEK, top = topSpeed(this.r.cfg) * 0.85 * (s.speed ?? SEEK_SPEED), acc = 90 * Math.min(1, this.r.cfg.drive.mu); let ok = false;
    for (let t = 0; t < (s.timeout ?? SEEK_TIMEOUT); t += 0.01) {
      const along = (o.x - x0) * Math.sin(a) + (o.y - y0) * Math.cos(a), off = (o.x - x0) * Math.cos(a) - (o.y - y0) * Math.sin(a); this.seeking = Math.max(1e-6, along); if ((ok = this.met(s.on))) break; if (along > most - 0.3) break;
      this.roll(dir - (this.r.holonomic ? Math.max(-20, Math.min(20, off * 8)) : 0), Math.min(top, Math.sqrt(2 * acc * Math.max(0.05, (s.on.c === 'driven' ? Math.min(most, s.on.inches) : most) - along))), face); yield;
    } this.seeking = 0; yield* this.brake(face); return ok;
  }
  /** Drives to a point without stopping the routine's other bookkeeping. */
  private *reach(x: number, y: number, heading: number, sec: number): Generator<void, boolean, void> {
    this.hold = { x, y, heading }; for (let t = 0; t < sec; t += 0.01) { const d = Math.hypot(x - this.odom.x, y - this.odom.y), e = Math.abs(wrap(heading - this.odom.heading)); if (d < (this.r.holonomic ? 1.2 : 2.3) && Math.abs(this.ahead()) < 1.2 && e < 4 && Math.abs(this.rate) < 60) return true; this.steer(1, false); yield; } return false;
  }
  private *flip(s: Extract<Step, { t: 'toggle' }>): Generator<void, boolean, void> {
    const T = turnerOf(this.r.cfg), l = this.raw[this.i]!, limit = s.timeout ?? TOGGLE_TIMEOUT, t0 = this.time; if (!T) { l.why = 'This robot has no roller that can reach a toggle.'; return false; }
    const eye = lookout(this.r.cfg, T), sees = () => { const g = eye && this.reading(eye), k = g && g.v.length ? colourOf(g) : null; return k ? ({ red: 'R', blue: 'B', yellow: 'Y' } as const)[k] : null; }, m = this.r.motors.get(Math.abs(T.port))!; if (!eye && this.faces[s.q] === s.color) return true;
    const on = this.drivesOn, next = this.routine.steps.slice(this.i + 1).find(k => !k.off && k.t !== 'lift' && k.t !== 'roller'), swings = next?.t === 'path' && next.mode === 'swing'; // a drive that follows takes over as soon as the roller is clear
    let spot: XY = this.odom; for (let tries = 0; tries < 3; tries++) {
      const p = besideToggle(this.r.cfg, T, s.q, spot), wall = (Math.atan2(-p.nx, -p.ny) * 180) / Math.PI, away = wall + 180, out = this.r.holonomic ? 2 : 5, sx = p.x + p.nx * out, sy = p.y + p.ny * out;
      const there = tries === 0 && Math.abs((this.odom.x - p.x) * p.ny - (this.odom.y - p.y) * p.nx) < 0.5 && (this.odom.x - p.x) * p.nx + (this.odom.y - p.y) * p.ny < 8 && Math.abs(wrap(p.heading - this.odom.heading)) < 8; // already in front of it
      if (!there && !(yield* this.reach(sx, sy, p.heading, Math.min(4, limit - (this.time - t0))))) { l.why = 'It could not get to the toggle. If something is in the way, add a drive around it first.'; this.stay(); return false; }
      // Lean on the wall until nothing moves any more. The bumpers square the robot up and the spring behind the roller sets the pressure, so inches of position error do not matter.
      const lean = (face: number | null, fast = false) => this.roll(wall, fast ? Math.max(9, Math.min(45, Math.sqrt(220 * Math.max(0, (this.odom.x - p.x) * p.nx + (this.odom.y - p.y) * p.ny - 0.8)))) : 9, face), far = (this.odom.x - p.x) * p.nx + (this.odom.y - p.y) * p.ny, X = this.odom.x, Y = this.odom.y; let still = 0; for (let t = 0; t < 1.6 && still < 0.06; t += 0.01) { lean(t < 0.25 ? p.heading : null, true); still = t > 0.15 && this.pace < 2.5 && Math.abs(this.rate) < 10 ? still + 0.01 : 0; yield; }
      const went = Math.hypot(this.odom.x - X, this.odom.y - Y); for (let t = 0; t < 0.05; t += 0.01) { lean(null); yield; }
      const short = went < far - 1.6 || Math.abs(wrap(this.odom.heading - p.heading)) > 5; // it stopped early or came in crooked: something stands between the robot and the wall
      if (!short) this.against(s.q, T.edge, p.heading); const shows = sees() ?? this.faces[s.q], turns = faceTurns(s.q, shows, s.color), from = m.pos, need = ((FACE_DEG * Math.abs(turns)) / T.ratio) * (Math.PI / 180); let rolled = !turns && !short;
      let spun = 0; for (let t = 0; t < 1.2 && !rolled && !short; t += 0.01) { spun = t; lean(null); this.r.command(T.port, 'voltage', -Math.sign(turns) * 5000); yield; rolled = Math.abs(m.pos - from) >= need; }
      this.r.command(T.port, 'brake'); for (let t = 0; t < (on || swings ? 0.06 : 0.12); t += 0.01) { lean(null); yield; }
      const now = sees();
      for (let t = 0; t < 0.9 && !(swings && (now ? now === s.color : rolled && !short)) && Math.hypot(this.odom.x - sx, this.odom.y - sy) > (on ? out - 0.7 : 0.8) && (this.odom.x - sx) * p.nx + (this.odom.y - sy) * p.ny < 0; t += 0.01) { this.roll(away, 26, p.heading); yield; } this.r.command(T.port, 'brake');
      if (now) this.faces[s.q] = now; else if (rolled && !short) this.faces[s.q] = s.color; if (on || swings) this.stay(); else yield* this.brake(p.heading); // a toggle that catches on the frame lets the roller slip, which takes about twice as long
      if (!now && rolled && turns && this.r.cfg.roller.on && spun > 0.42) { l.why = 'The roller slipped, so the toggle may not have turned. Parts of the robot beside the roller may be catching it.'; return false; }
      if (now ? now === s.color : rolled && !short) return true; if (this.time - t0 > limit) break;
      spot = p.nx ? { x: p.x, y: p.y > 0 ? -3 : 3 } : { x: p.x > 0 ? -3 : 3, y: p.y }; // try beside whatever is there
    } l.why = 'The roller did not turn the toggle. Something may be in the way.'; return false;
  }
  /** The robot stands flat against a wall, so its distance from there and its heading are known. Returns the inches this moved the position by. */
  private against(wall: Quadrant, edge: number, heading: number) { const o = this.odom, a = (WALL_AT[wall] * Math.PI) / 180, nx = Math.round(Math.sin(a)), ny = Math.round(Math.cos(a)), e = HALF / IN - edge - (o.x * nx + o.y * ny); o.x += e * nx; o.y += e * ny; o.face(o.heading + wrap(heading - o.heading)); return Math.abs(e); }
  private *square(s: Extract<Step, { t: 'square' }>): Generator<void, boolean, void> {
    const l = this.raw[this.i]!, o = this.odom, edge = flank(this.r.cfg, s.dir), { wall, skew } = wallOf(o.heading, s.dir), to = WALL_AT[wall], face = to - WAYS[s.dir], a = (to * Math.PI) / 180; if (typeof edge === 'string') { l.why = `It cannot do this: ${edge}.`; return false; }
    if (Math.abs(skew) > 30) { l.why = 'This side does not point at a wall. Turn the robot first.'; return false; }
    const gap = () => HALF / IN - edge - (o.x * Math.sin(a) + o.y * Math.cos(a)), top = topSpeed(this.r.cfg) * 0.6; let still = 0;
    for (let t = 0; t < (s.timeout ?? SQUARE_TIMEOUT); t += 0.01) { // fast up to the wall, then lean on it until nothing moves
      const g = gap(), near = g < 2; this.roll(to, Math.max(12, Math.min(top, Math.sqrt(2 * 55 * Math.max(0, g - 1.5)))), near && Math.abs(wrap(face - o.heading)) < 8 ? null : face); still = t > 0.15 && this.pace < 2 && Math.abs(this.rate) < 8 ? still + 0.01 : 0; yield; if (still > 0.07 || g < -3) break; // wheels that spin without getting anywhere only spoil the position
    }
    const off = Math.abs(wrap(face - o.heading)), e = Math.abs(gap()); if (still < 0.07 || e > 3 || off > 6) { yield* this.brake(o.heading); l.why = gap() < -3 ? 'Something kept it from reaching the wall.' : still < 0.07 ? 'It did not reach the wall in time.' : `It stopped ${off > 6 ? `${off.toFixed(0)}° crooked` : `${e.toFixed(0)} in from where the wall should be`}, so something stands in between. The position was left as it was.`; return false; }
    l.fix = this.against(wall, edge, face); this.cmd = { x: 0, y: 0, w: 0 }; if (this.drivesOn) this.stay(); else yield* this.brake(face); return true;
  }
  private *correct(s: Extract<Step, { t: 'fix' }>): Generator<void, boolean, void> {
    const l = this.raw[this.i]!, k = sensorAt(this.r.cfg, s.at), sum = [0, 0]; let n = 0, last: unknown = null; if (!k) { l.why = 'The sensor is not on this robot.'; return false; }
    for (let t = 0; t < 0.4 && n < 8; t += 0.01) {
      const g = this.reading(s.at); if (g && g !== last && g.v.length) { last = g; const c = fixBy(this.r.cfg, k, g.v, this.odom, s.wall); if (typeof c !== 'string') { sum[0] += c.x; sum[1] += c.y; n++; } else l.why = c; } this.steer(this.drive?.speed ?? 1, !!this.drive?.through); yield;
    } if (n < 3) return false; delete l.why; const x = sum[0] / n, y = sum[1] / n; this.odom.x += x; this.odom.y += y; l.fix = Math.hypot(x, y); if (!this.drive) { this.hold.x += x; this.hold.y += y; } return true;
  }
  /** Sensors that measure while the robot stands and the steps go on, with what they found so far. */
  private looks: { i: number; at: SensorRef; wall?: Quadrant; last: unknown; sum: number[]; n: number }[] = [];
  /** Variance of the position in square inches. It grows with every drive and shrinks with every look at a wall, whose readings scatter by about 1% of the distance. */
  private doubt = { x: 0.1, y: 0.1, at: null as XY | null };
  private look() {
    for (const k of this.looks) { const q = sensorAt(this.r.cfg, k.at), g = this.reading(k.at); if (!q || !g || g === k.last || !g.v.length || Math.hypot(this.odom.vx, this.odom.vy) > 3 || Math.abs(this.rate) > 20) continue; k.last = g; this.take(k, q, g); }
  }
  /** Adds one reading of a wall to a measurement. */
  private take(k: { wall?: Quadrant; sum: number[]; n: number }, q: Sensor, g: Reading) { if (!g.v.length) return; const c = fixBy(this.r.cfg, q, g.v, this.odom, k.wall); if (typeof c === 'string' || Math.hypot(c.x, c.y) > 3) return; k.sum[0] += c.x; k.sum[1] += c.y; k.sum[2] += (0.012 * g.v[0]) / 25.4; k.n++; }
  /** The readings from while it waited for the start. When their middle is far from where the robot was put, something stands in the way of the sensor. */
  private before(k: { wall?: Quadrant; sum: number[]; n: number }, q: Sensor) {
    const off = (g: Reading) => { const c = g.v.length ? fixBy(this.r.cfg, q, g.v, this.odom, k.wall) : ''; return typeof c === 'string' ? Infinity : c.x + c.y; }, l = this.r.rig.waited(q, WAITED).map(g => ({ g, e: off(g) })).sort((a, b) => a.e - b.e), mid = l[l.length >> 1]?.e;
    if (mid !== undefined && Math.abs(mid) < 1.5) for (const { g, e } of l) if (Math.abs(e - mid) < 3) this.take(k, q, g);
  }
  private settle() {
    const o = this.odom, d = this.doubt, away = d.at ? Math.hypot(o.x - d.at.x, o.y - d.at.y) : 0; d.x += (0.012 * away) ** 2 + 0.003; d.y += (0.012 * away) ** 2 + 0.003;
    for (const k of this.looks) { const l = this.raw[k.i]!; if (k.n < 2) { l.why = 'It got too few readings of the wall.'; l.late = true; continue; } l.fix = 0; (['x', 'y'] as const).forEach((a, i) => { if (Math.abs(k.sum[i]) < 1e-6) return; const w = d[a] / (d[a] + (k.sum[2] / k.n) ** 2 / k.n), e = (w * k.sum[i]) / k.n; o[a] += e; d[a] *= 1 - w; l.fix = Math.hypot(l.fix!, e); }); } this.looks = []; d.at = { x: o.x, y: o.y };
  }
  /** The curve being driven. `t` is the time along a profile, `at` the nearest point of the curve so far. */
  private track: { nodes: Timed[]; mode: 'pursuit' | 'profile'; drift?: Drifter; back: boolean; aim: number | null; t: number; at: number; look: number; l: Limits } | null = null;
  /** Cups, with or without a pin, that stand on the tiles at the start and that no earlier drive went up to. Those right next to a place it went to are still there, and only the claw may go between them. */
  private standing(s: { x: number; y: number; heading?: number }): (XY & { beside?: boolean })[] {
    if (this.r.sim.bare) return []; const reach = outline(this.r.cfg).gripX / IN, tips = [...this.routine.steps.slice(0, this.i).filter(k => !k.off && (k.t === 'move' || k.t === 'path')) as { x: number; y: number; heading?: number }[], s].map(k => ({ x: k.x + reach * Math.sin(((k.heading ?? 0) * Math.PI) / 180), y: k.y + reach * Math.cos(((k.heading ?? 0) * Math.PI) / 180) }));
    return STANDING.flatMap(q => { const d = Math.min(...tips.map(t => Math.hypot(t.x - q.x, t.y - q.y))); return d < 2 ? [] : [d < 4 ? { ...q, beside: true } : q]; });
  }
  private hit?: string; /** a swing has ended, and with it the drive */ private landed = false;
  /** What the chassis touches: a goal, a wall, or nothing. */
  private touching(): string | undefined {
    const r = this.r, [x, y] = r.pos, c = Math.cos(r.yaw), s = Math.sin(r.yaw), o = outline(r.cfg), near = 0.004, G = 0.08;
    const g = !r.sim.bare && GOALS.find(g => { const dx = g.x - x, dy = g.y - y, u = dx * c + dy * s, v = dy * c - dx * s; return Math.hypot(u - Math.max(o.tail, Math.min(o.front, u)), v - Math.max(-o.half, Math.min(o.half, v))) < G + near; });
    if (g) return g.id ? `goal ${GOAL_NAMES[g.id]}` : 'the midfield goal';
    return [o.tail, o.front].some(u => [-o.half, o.half].some(v => Math.max(Math.abs(x + u * c - v * s), Math.abs(y + u * s + v * c)) > HALF - near)) ? 'the wall' : undefined;
  }
  private stray = { nodes: [] as Node[], at: 0, max: 0 };
  /** Index of the nearest point of a curve, looking only a little way on so loops are not cut short. */
  private nearest(n: Node[], from: number, x: number, y: number) { let best = from, d = Infinity; for (let i = Math.max(0, from - 4); i < n.length && n[i].s < n[from].s + 14; i++) { const q = Math.hypot(n[i].x - x, n[i].y - y); if (q < d) { d = q; best = i; } } return { i: best, d }; }
  private follow(): void {
    if (this.track!.drift) { const d = this.track!.drift; d.tick(); Object.assign(this.odom, { x: d.pose.x, y: d.pose.y, vx: d.pose.vx, vy: d.pose.vy }); this.cmd = { x: 0, y: 0, w: 0 }; if (d.done) { this.track = null; if (d.plan instanceof SwingPlan) this.landed = true; } return; }
    const T = this.track!, o = this.odom, holo = this.r.holonomic, D = Math.PI / 180, flip = T.back ? 180 : 0;
    if (T.aim !== null) { // face along the curve before setting off
      const e = wrap(T.aim - o.heading); if (Math.abs(e) > (this.grips ? 5 : 2) || Math.abs(this.rate) > 30 || Math.abs(this.cmd.y) > 1) return this.tank(0, this.spinRate(e)); T.aim = null;
    }
    const near = this.nearest(T.nodes, T.at, o.x, o.y), end = T.nodes.at(-1)!; T.at = Math.max(T.at, near.i);
    if (T.mode === 'profile') {
      const q = sample(T.nodes, (T.t += 0.01)), ex = q.x - o.x, ey = q.y - o.y; if (T.t >= end.t) this.track = null;
      if (holo && T.l.asked) { // it was told how hard to speed up, so it keeps closer to the curve: the position it knows is 20 ms old, and turning takes force too
        const late = sample(T.nodes, T.t - 0.02), vx = q.v * Math.sin(q.th * D) + (late.x - o.x) * 14, vy = q.v * Math.cos(q.th * D) + (late.y - o.y) * 14, bend = q.v * q.v * q.k, ax = q.a * Math.sin(q.th * D) + bend * Math.cos(q.th * D), ay = q.a * Math.cos(q.th * D) - bend * Math.sin(q.th * D);
        this.cmd = { x: vx, y: vy, w: q.w + wrap(late.head - o.heading) * 14 }; return driveField(this.r, o.heading, vx, vy, this.cmd.w, ax, ay, (sample(T.nodes, T.t + 0.01).w - q.w) * 100);
      }
      if (holo) {
        const vx = q.v * Math.sin(q.th * D) + ex * 6, vy = q.v * Math.cos(q.th * D) + ey * 6, bend = q.v * q.v * q.k, ax = q.a * Math.sin(q.th * D) + bend * Math.cos(q.th * D), ay = q.a * Math.cos(q.th * D) - bend * Math.sin(q.th * D);
        this.cmd = { x: vx, y: vy, w: q.w + wrap(q.head - o.heading) * 6 }; return driveField(this.r, o.heading, vx, vy, this.cmd.w, ax, ay);
      }
      // RAMSETE: correct along the robot, across it and in heading, harder the faster the reference moves. Metres and radians inside.
      const h = o.heading * D, dir = T.back ? -1 : 1, v = q.v * dir * IN, w = q.w * D, ahead = (ex * Math.sin(h) + ey * Math.cos(h)) * IN, right = (ex * Math.cos(h) - ey * Math.sin(h)) * IN, eh = wrap(q.head - o.heading) * D;
      const b = 20, k = 2 * 0.8 * Math.sqrt(w * w + b * v * v) + 1, sinc = Math.abs(eh) < 1e-4 ? 1 : Math.sin(eh) / eh; this.cmd.y = (v * Math.cos(eh) + (k + 2) * ahead) / IN;
      return this.wheelsTo(this.cmd.y, (w + k * eh + b * v * sinc * right) / D, q.a * dir);
    }
    const left = end.s - T.nodes[T.at].s; if (left < 1) { this.track = null; return this.steer(this.drive?.speed ?? 1, false); }
    const goal = T.nodes[T.at].s + T.look, S = this.drive?.slow; let j = T.at; while (j < T.nodes.length - 1 && T.nodes[j].s < goal) j++; const past = Math.max(0, goal - end.s), px = T.nodes[j].x + past * Math.sin(end.th * D), py = T.nodes[j].y + past * Math.cos(end.th * D); // aim past the end so it still arrives along the curve
    const v = Math.min(S ? Math.sqrt((topSpeed(this.r.cfg) * 0.85 * S.speed) ** 2 + 2 * T.l.accel * Math.max(0, left - S.inches)) : Infinity, Math.max(T.nodes[T.at].v, Math.min(T.l.v, Math.sqrt(2 * T.l.accel * Math.min(2, left))))), dx = px - o.x, dy = py - o.y, L = Math.max(1, Math.hypot(dx, dy));
    if (holo) {
      const tx = (dx / L) * v, ty = (dy / L) * v, n = Math.hypot(tx - this.cmd.x, ty - this.cmd.y), g = Math.min(1, (T.l.accel * 0.0125) / Math.max(n, 1e-9)), q = T.nodes[T.at]; this.cmd = { x: this.cmd.x + (tx - this.cmd.x) * g, y: this.cmd.y + (ty - this.cmd.y) * g, w: (q.w * v) / Math.max(q.v, 5) + wrap(q.head - o.heading) * 6 };
      return driveField(this.r, o.heading, this.cmd.x, this.cmd.y, this.cmd.w);
    }
    const h = (o.heading + flip) * D, right = dx * Math.cos(h) - dy * Math.sin(h), bend = (2 * right) / (L * L), cap = Math.min(v, Math.sqrt(T.l.side / Math.max(1e-6, Math.abs(bend)))), f = (T.back ? -1 : 1) * cap;
    this.cmd.y += Math.max(-T.l.accel * 0.0125, Math.min(T.l.accel * 0.0125, f - this.cmd.y)); this.wheelsTo(this.cmd.y, (Math.abs(this.cmd.y) * bend) / D);
  }
  private begin(s: { speed?: number; timeout?: number; slow?: Slow; marks?: Mark[] }, through: boolean) { this.begun = this.i; this.settled = 0; this.hit = undefined; this.drive = { i: this.i, t0: this.time, gone: 0, speed: s.speed ?? 1, through, limit: s.timeout ?? (this.track ? PATH_TIMEOUT : TIMEOUT), from: { x: this.odom.x, y: this.odom.y }, total: this.track ? this.stray.nodes.at(-1)?.s ?? 0 : Math.hypot(this.hold.x - this.odom.x, this.hold.y - this.odom.y), slow: s.slow, marks: [...(s.marks ?? [])].sort((a, b) => a.at - b.at) }; this.raw[this.i]!.was = Math.hypot(this.odom.x - this.r.pos[0] / IN, this.odom.y - this.r.pos[1] / IN); this.check(); }
  /** Ends the running drive once it has arrived or run out of time. */
  private check() {
    const d = this.drive; if (!d) return; const l = this.raw[d.i]!, el = this.time - d.t0, there = this.arrived(d.through); l.end = this.time; if (!there && el <= d.limit) return;
    if (!there) l.late = true; const kind = this.routine.steps[d.i].t; this.track = null; this.along(true); if (kind === 'turn' && this.hold.swing) { this.hold.x = this.odom.x; this.hold.y = this.odom.y; } if (kind === 'path') l.stray = this.stray.max; if (kind !== 'turn') l.off = Math.hypot(this.hold.x - this.r.pos[0] / IN, this.hold.y - this.r.pos[1] / IN); if (this.hit) l.hit = this.hit; this.drive = null;
  }
  tick() {
    const was = this.odom.heading; this.odom.update(); this.rate = (this.odom.heading - was) / 0.01; this.flow += (Math.hypot(this.odom.vx, this.odom.vy) - this.flow) * 0.2; this.time += 0.01; if (this.looks.length) this.look(); if (this.drive) this.drive.gone += Math.hypot(this.odom.vx, this.odom.vy) * 0.01; this.check();
    if (this.drive && this.routine.steps[this.drive.i].t === 'path') { const n = this.nearest(this.stray.nodes, this.stray.at, this.r.pos[0] / IN, this.r.pos[1] / IN); this.stray.at = Math.max(this.stray.at, n.i); this.stray.max = Math.max(this.stray.max, n.d); }
    if (this.drive) this.hit ??= this.touching(); this.along();
    if (this.i < 0) this.next();
    for (let guard = 0; guard < 200 && !this.done; guard++) {
      const s = this.routine.steps[this.i], el = this.time - this.t0; if (!s) { if (this.drive) break; this.done = true; break; }
      if (this.pass > 0) { this.pass--; this.next(); this.raw[this.i - 1] = { start: this.time, end: this.time, skip: true }; continue; }
      if (s.off) { this.next(); continue; } let late = false;
      if (s.t === 'move' || s.t === 'turn' || s.t === 'path') {
        if (this.begun !== this.i) {
          if (this.drive) break; // the last drive has to finish first
          const l = this.raw[this.i]!; l.start = this.time; this.settle();
          if (s.t === 'path') {
            const c = this.r.cfg, p = planPath(c, this.odom, s.mode === 'swing' ? { ...s, clear: this.standing(s) } : s), end = p.nodes.at(-1)!; this.hold = { x: s.x + (s.nudge?.x ?? 0), y: s.y + (s.nudge?.y ?? 0), heading: s.heading ?? end.head, free: s.heading === undefined && !this.r.holonomic };
            this.track = { ...p, mode: s.mode === 'pursuit' ? 'pursuit' : 'profile', drift: p.drift && new Drifter(this.r, p.drift, this.odom), t: 0, at: 0, look: s.look ?? LOOK, l: limitsOf(c, s.speed, s.accel) }; this.stray = { nodes: p.nodes, at: 0, max: 0 }; this.begin(s, false);
          } else if (s.t === 'move') { this.hold = { x: s.x, y: s.y, heading: s.heading ?? this.hold.heading, free: s.heading === undefined && !this.r.holonomic, dir: s.dir }; if (!this.r.holonomic && s.heading !== undefined) { const k = straight(this.odom, s, this.grips); if (k) this.hold.line = k; } this.begin(s, !!s.through); } else { this.hold = { x: this.hold.x, y: this.hold.y, heading: s.heading, spin: true, ...(s.at || s.way || s.swing ? this.aim(s) : {}) }; if (this.hold.swing) this.cmd.w = 0; this.begin(s, false); }
        }
        if (this.drive && !(s.t !== 'turn' && s.wait === false)) break;
      } else if (s.t === 'until') {
        if (!s.on) { if (this.drive && this.drive.gone < (s.inches ?? 0)) break; } else if (!this.met(s.on)) { if (s.on.c === 'time' || el < (s.timeout ?? WAIT)) break; if (s.stop) { this.halt(); break; } late = true; }
      } else if (s.t === 'if') { if (!this.met(s.on, true)) this.pass = Math.max(0, Math.round(s.n)); }
      else if (s.t === 'fix' && s.wait === false) { if (this.drive) break; const k = { i: this.i, at: s.at, wall: s.wall, last: this.reading(s.at), sum: [0, 0, 0], n: 0 }, q = sensorAt(this.r.cfg, s.at); this.looks.push(k); if (q && this.routine.steps.slice(0, this.i).every(p => p.off || p.t === 'fix')) this.before(k, q); }
      else if (s.t === 'seek' || s.t === 'toggle' || s.t === 'fix' || s.t === 'square' || s.t === 'game') {
        if (this.at !== this.i) { if (this.drive && (s.t !== 'fix' || this.track?.drift)) break; this.at = this.i; this.raw[this.i]!.start = this.time; this.task = s.t === 'seek' ? this.seek(s) : s.t === 'toggle' ? this.flip(s) : s.t === 'square' ? this.square(s) : s.t === 'game' ? this.special(s) : this.correct(s); }
        const q = this.task!.next(); if (!q.done) break; this.task = null; if (!q.value) { if (s.t === 'seek' && s.stop) { this.halt(); break; } late = true; }
      }
      else if (s.t === 'lift') { setLift(this.r, s.height); if (s.wait !== false && Math.abs(this.r.liftIn - Math.min(s.height, this.r.kin.topIn)) > 0.35) { if (el < 3) break; late = true; } }
      else if (s.t === 'wrist') { setWrist(this.r, s.deg); if (this.r.cfg.wrist.on && s.wait !== false && Math.abs(this.r.wristDeg - s.deg) > 4) { if (el < 2.5) break; late = true; } }
      else if (s.t === 'claw') { this.r.setClaw(s.closed, s.open); if (el < 0.25 && s.wait !== false) break; }
      else if (s.t === 'roller') { if (this.r.cfg.roller.on) this.r.command(this.r.cfg.roller.motor.port, s.power ? 'voltage' : 'brake', s.power * 120); }
      else if (s.t === 'mech') {
        const k = this.r.mechs.find(q => q.m.id === s.id); if (k && mechActs(k.m).includes(s.act)) {
          if (k.live) { k.live.act(s.act, s.v); if (s.act !== 'run' && el < 0.25 && s.wait !== false) break; }
          else if (s.act === 'run') k.run(s.v); else if (s.act === 'grip') { k.set(!!s.v); if (el < 0.25 && s.wait !== false) break; } else if (s.act === 'spread') { k.spread(!!s.v); if (el < 0.25 && s.wait !== false) break; }
          else { const to = s.v ? k.m.turned : k.m.rest; k.turnTo(to); if (s.wait !== false && Math.abs(k.deg - to) > 5) { if (el < 2.5) break; late = true; } }
        }
      }
      else if (s.t === 'wait' && el < s.ms / 1000) break;
      this.next(late);
    }
    if (!this.task) this.steer(this.drive?.speed ?? 1, !!this.drive?.through);
    if (this.trace.length === 0 || this.time * 20 > this.trace.length) this.trace.push([this.odom.x, this.odom.y]);
  }
  /** Where a turn ends that faces a point, goes round one way or keeps one side still. */
  private aim(s: Extract<Step, { t: 'turn' }>) {
    const o = this.odom; let e = wrap((s.at && Math.hypot(s.at.x - o.x, s.at.y - o.y) > 0.5 ? (Math.atan2(s.at.x - o.x, s.at.y - o.y) * 180) / Math.PI + (s.tail ? 180 : 0) : s.at ? o.heading : s.heading) - o.heading); if (s.way === 'right' && e < -2) e += 360; if (s.way === 'left' && e > 2) e -= 360;
    return { heading: o.heading + e, whole: !!s.way, swing: this.r.holonomic ? undefined : s.swing };
  }
  private arrived(through: boolean) {
    if (this.track) return false; if (this.landed) { this.landed = false; this.stay(); return true; }
    const d = Math.hypot(this.hold.x - this.odom.x, this.hold.y - this.odom.y), turn = this.hold.heading - this.odom.heading, a = Math.abs(this.hold.whole ? turn : wrap(turn));
    if (through) { const f = this.drive!.from; return d < 4 || (this.hold.x - this.odom.x) * (this.hold.x - f.x) + (this.hold.y - this.odom.y) * (this.hold.y - f.y) < 0; } // past the point counts too: circling back to it would only cost time
    if (this.hold.line) return false;
    if (this.hold.spin && !this.r.holonomic) { this.settled = a < 1.5 && Math.abs(this.rate) < 40 ? this.settled + 0.01 : 0; return this.settled > 0.06; } // a turn turns where it stands, wherever that is
    if (this.r.holonomic ? d < 0.4 && a < 1.5 : Math.abs(this.ahead()) < 0.5 && (d < 2.5 || this.hold.turning) && (this.hold.free || a < 1.5)) this.settled += 0.01; else this.settled = 0;
    return this.settled > 0.06;
  }
  /** Distance still to go along the direction the robot faces. */
  private ahead() { const h = (this.odom.heading * Math.PI) / 180; return (this.hold.x - this.odom.x) * Math.sin(h) + (this.hold.y - this.odom.y) * Math.cos(h); }
  /** Drives a robot that cannot strafe, within what its tyres can hold in a curve. `f` in in/s, `t` in deg/s clockwise. */
  private tank(f: number, t: number) {
    const c = this.r.cfg, acc = 90 * Math.min(1, c.drive.mu), h = (this.odom.heading * Math.PI) / 180, v = Math.abs(this.odom.vx * Math.sin(h) + this.odom.vy * Math.cos(h)), deg = 180 / Math.PI;
    const side = this.grips ? 160 : 10; // in/s²: rollers slide out of fast curves
    f = Math.sign(f) * Math.min(Math.abs(f), Math.max(2, (side * deg) / Math.max(1, Math.abs(t)))); // slow down for the turn it wants
    const lim = (side * deg) / Math.max(1, v, Math.abs(this.cmd.y)); t = Math.max(-lim, Math.min(lim, t)); // and turn no faster than its speed allows
    this.cmd.y += Math.max(-acc * 0.0125, Math.min(acc * 0.0125, f - this.cmd.y));
    this.wheelsTo(this.cmd.y, t);
  }
  private spinRate(e: number) { return Math.sign(e) * Math.min(300, Math.abs(e) * 6, Math.sqrt(2 * 900 * Math.abs(e))); }
  private wheelsTo(f: number, t: number, a = 0) {
    // Tyres that scrub need more push than the speed alone says. Build it up until the robot turns as asked.
    if (!this.scrubs || Math.abs(t) < 1 || this.push * t < 0) this.push = 0; else this.push = Math.max(-500, Math.min(500, this.push + (t - this.rate) * 0.2));
    driveRobot(this.r, f, 0, t + this.push, a);
  }
  private steer(speed: number, through: boolean): void {
    if (this.track) return this.follow();
    const c = this.r.cfg, ex = this.hold.x - this.odom.x, ey = this.hold.y - this.odom.y, d = Math.hypot(ex, ey), top = topSpeed(c) * 0.85, S = this.drive?.slow, acc = 90 * Math.min(1, c.drive.mu), max = Math.min(top * speed, S ? Math.sqrt((top * S.speed) ** 2 + 1.4 * acc * Math.max(0, d - S.inches)) : Infinity);
    const v = through ? max : Math.min(max, d * 7, Math.sqrt(2 * acc * Math.max(0, d)));
    const e = this.hold.whole ? this.hold.heading - this.odom.heading : wrap(this.hold.heading - this.odom.heading), most = 300 * speed, w = this.hold.spin ? Math.max(-most, Math.min(most, this.spinRate(e))) : this.spinRate(e);
    if (!this.r.holonomic) { // no sideways motion: curve in so the robot arrives facing the right way. On rollers alone a curve ends inches off, so go straight and turn there
      const H = this.hold, th = (H.heading * Math.PI) / 180, along = ex * Math.sin(th) + ey * Math.cos(th), now = this.odom.heading; let f: number, t: number;
      if (H.spin && H.swing) { // one side stands still, so the middle of the robot goes round it
        const half = limitsOf(c).half, side = Math.min(most, (Math.sqrt((this.grips ? 120 : 20) / half) * 180) / Math.PI), to = Math.max(-side, Math.min(side, w)); this.cmd.w += Math.max(-9, Math.min(9, to - this.cmd.w)); this.cmd.y = (H.swing === 'left' ? -1 : 1) * this.cmd.w * (Math.PI / 180) * half; return this.wheelsTo(this.cmd.y, this.cmd.w);
      }
      if (H.line) {
        const L = H.line, from = this.drive?.from ?? this.odom; if (d > 2) L.to = (Math.atan2(ex, ey) * 180) / Math.PI;
        const k = (L.to * Math.PI) / 180, left = ex * Math.sin(k) + ey * Math.cos(k) - (through ? 0 : (this.odom.vx * Math.sin(k) + this.odom.vy * Math.cos(k)) * LAG), b = wrap(L.to + (L.back ? 180 : 0) - now);
        if (left < 0.3 || ex * (H.x - from.x) + ey * (H.y - from.y) < 0) { delete H.line; H.turning = true; f = 0; t = 0; } else { f = (L.back ? -1 : 1) * (through ? max : Math.min(v, left * 7, Math.sqrt(1.3 * acc * Math.max(0, left)))) * Math.max(0, Math.cos((b * Math.PI) / 180)) ** 3; t = Math.max(-260, Math.min(260, b * 7)); }
      } else if (H.spin) { f = 0; t = w; }
      else if (H.turning) { f = this.ahead() * 6 * Math.max(0, Math.cos((e * Math.PI) / 180)) ** 3; t = this.flow > 3 && Math.abs(e) > 20 ? 0 : w; }
      else if (d > 2) {
        const to = wrap((Math.atan2(ex, ey) * 180) / Math.PI - now), back = H.dir ? H.dir === 'back' : H.free ? Math.abs(to) > 115 : along < 0, lead = H.free ? 0 : Math.min(d * 0.5, 20) * (back ? -1 : 1);
        let b = wrap((Math.atan2(ex - lead * Math.sin(th), ey - lead * Math.cos(th)) * 180) / Math.PI + (back ? 180 : 0) - now);
        if (lead && Math.abs(e) < 25) { const most = 12 + 3 * d; b = wrap(H.heading + Math.max(-most, Math.min(most, wrap(now + b - H.heading))) - now); } // already facing right with little way left: swinging out to get in line would turn it into whatever stands beside
        if (lead && d < 6 && Math.abs(e) < 8 && Math.abs(ex * Math.cos(th) - ey * Math.sin(th)) < 0.5) b = e; // nearly there and nearly in line: hold the heading, the aim at the point would turn it further the closer it gets
        f = (back ? -1 : 1) * v * Math.max(0, Math.cos((b * Math.PI) / 180)) ** 3; t = Math.max(-260, Math.min(260, b * 7));
      } else { f = through ? this.cmd.y : this.ahead() * 6; t = H.free ? 0 : w; }
      return this.tank(f, t);
    }
    // Ramp the command so the wheels keep their grip; slip is what ruins wheel odometry.
    const tx = d > 0.05 ? (ex / d) * v : 0, ty = d > 0.05 ? (ey / d) * v : 0, dx = tx - this.cmd.x, dy = ty - this.cmd.y, n = Math.hypot(dx, dy), k = Math.min(1, (acc * 0.0125) / Math.max(n, 1e-9));
    this.cmd.x += dx * k; this.cmd.y += dy * k; this.cmd.w += Math.max(-14, Math.min(14, w - this.cmd.w));
    driveField(this.r, this.odom.heading, this.cmd.x, this.cmd.y, this.cmd.w);
  }
}
const gears = (d: MotorDef) => ({ 100: 'red', 200: 'green', 600: 'blue' })[ratedRpm(d) as 100];
const remark = (t: string) => t.replace(/[\r\n\\]+/g, ' ');
export type Library = 'HoloLib' | 'LemLib' | 'RW-Template' | 'EZ-Template' | 'JAR-Template';
export const LIBRARIES: Library[] = ['HoloLib', 'LemLib', 'RW-Template', 'EZ-Template', 'JAR-Template'];
/** The library that suits a drive: HoloLib when it can strafe, LemLib when it cannot. */
export const usualLibrary = (c: RobotConfig): Library => (holonomic(c) ? 'HoloLib' : 'LemLib');
/** C++ for the user's own project. */
export function exportCode(rt: Routine, c: RobotConfig, lib: Library = usualLibrary(c)): string {
  const n = (v: number) => String(+v.toFixed(2)), holo = lib === 'HoloLib', rw = lib === 'RW-Template', ez = lib === 'EZ-Template', jar = lib === 'JAR-Template', strafes = holonomic(c), L = c.lift, lift = L.type !== 'none' && L.motors.length > 0, fn = rt.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^(\d)/, '_$1') || 'routine', cm = c.claw.motor, holder = hasClaw(c) ? null : mechsOf(c).find(m => MECHS[m.type].holds);
  /** EZ-Template takes speeds as whole numbers from 1 to 127, so a shared value goes through this instead. */
  const ezSpd = (sp: string) => (/^\d+(\.\d+)?$/.test(sp) ? String(Math.max(1, Math.round(+sp))) : (tops.some(t => t.startsWith('static int sim_spd')) || tops.push('static int sim_spd(double v) { return v < 1 ? 1 : v > 127 ? 127 : (int)v; }'), `sim_spd(${sp})`));
  /** JAR-Template is VEXcode, not PROS: its gear cartridges are named by ratio. */
  const cart = (d: MotorDef) => ({ red: 'ratio36_1', green: 'ratio18_1', blue: 'ratio6_1' })[gears(d) as 'red'] ?? 'ratio6_1';
  const out = [jar && '#include <cmath>', `// "${rt.name}" exported from BSIM for ${lib}. Origin: field centre, +y away from the audience, inches, compass degrees.`,
    lift && (jar ? `static motor ${L.motors.map((d, i) => `sim_lift_${i + 1}(${d.port}, ${cart(d)})`).join(', ')}; static motor_group sim_lift(${L.motors.map((_, i) => `sim_lift_${i + 1}`).join(', ')}); // check the ports and cartridges` : `static pros::MotorGroup sim_lift({${L.motors.map(d => d.port).join(', ')}}, pros::MotorGears::${gears(L.motors[0])});`), c.wrist.on && (jar ? `static motor sim_wrist(${c.wrist.motor.port}, ${cart(c.wrist.motor)}); // check the port and cartridge` : `static pros::Motor sim_wrist(${c.wrist.motor.port}, pros::MotorGears::${gears(c.wrist.motor)});`), c.roller.on && (jar ? `static motor sim_roller(${c.roller.motor.port}, ${cart(c.roller.motor)}); // check the port and cartridge` : `static pros::Motor sim_roller(${c.roller.motor.port}, pros::MotorGears::${gears(c.roller.motor)});`),
    !hasClaw(c) ? false : clawAir(c) ? (jar ? `static digital_out sim_claw(Brain.ThreeWirePort.${c.claw.adi}); // put the claw on this 3-wire port` : `static pros::adi::DigitalOut sim_claw('${c.claw.adi}', true); // starts closed to hold the preload`) : (jar ? `static motor sim_claw(${cm.port}, ${cart(cm)}); // check the port and cartridge` : `static pros::Motor sim_claw(${cm.port}, pros::MotorGears::${gears(cm)});`),
    ...mechsOf(c).flatMap(m => (jar ? [] : mechCode(m, m === holder))), lift && (jar ? `static void wait_lift(double deg) { for (int t = 0; std::abs(sim_lift.position(degrees) - deg) > 15 && t < 3000; t += 10) task::sleep(10); }` : 'static void wait_lift(double deg) { for (int t = 0; std::abs(sim_lift.get_position() - deg) > 15 && t < 3000; t += 10) pros::delay(10); }'), c.wrist.on && (jar ? `static void wait_wrist(double deg) { for (int t = 0; std::abs(sim_wrist.position(degrees) - deg) > 8 && t < 2500; t += 10) task::sleep(10); }` : 'static void wait_wrist(double deg) { for (int t = 0; std::abs(sim_wrist.get_position() - deg) > 8 && t < 2500; t += 10) pros::delay(10); }'), '',
    `void ${fn}() {`, ...(jar ? [`  chassis.set_coordinates(${n(rt.start.x)}, ${n(rt.start.y)}, ${n(rt.start.heading)});`, hasClaw(c) && c.claw.drive === 'motor' && '  sim_claw.spin(fwd, 8, volt); // hold the preload', hasClaw(c) && clawAir(c) && '  sim_claw.set(true); // hold the preload'] : ez ? [`  chassis.odom_xyt_set(${n(rt.start.x)}, ${n(rt.start.y)}, ${n(rt.start.heading)});`, `  chassis.drive_angle_set(${n(rt.start.heading)}); // turns and odometry now count from the field, as here`] : [`  ${rw ? '' : 'chassis.'}setPose(${n(rt.start.x)}, ${n(rt.start.y)}, ${n(rt.start.heading)});`, hasClaw(c) && c.claw.drive === 'motor' && '  sim_claw.move_voltage(8000); // hold the preload'])].filter((x): x is string => typeof x === 'string');
  const S = rt.steps, flat = unroll(rt).steps, tops: string[] = [], shared = new Map((rt.vars ?? []).map(v => [v.name, `${v.name.replace(/[^A-Za-z0-9]+/g, '_').replace(/^(\d)/, '_$1')}_value`])); let profiles = 0;
  /** A number of a step in C++: the shared value it follows by name, or as it is. `k`: what the library wants instead of 100%. */
  const val = (s: Step, key: string, raw: number, k = 0) => { const id = shared.get(s.use?.[key] ?? ''), v = rt.vars?.find(q => q.name === s.use?.[key]); return !id || !v || Math.abs(v.value * (k ? 0.01 : 1) - raw) > 1e-6 ? n(k ? k * raw : raw) : k ? `${k} * ${id} / 100` : id; };
  let h = rt.start.heading, px = rt.start.x, py = rt.start.y, busy = false, sliding = false; const drifts = !driftProblem(c) && !jar ? flat.filter(s => s.t === 'path' && s.mode === 'drift' && !s.off) : [], builds: string[] = [], shown: Record<Quadrant, Color> = { W: 'Y', S: 'Y', E: 'Y', N: 'Y' };
  /** Hands the position back once a drift has ended. */
  const settle = () => { if (sliding) out.push('  drifter.waitUntilDone();', rw ? '  { const auto at = drifter.getPose(); setPose(at.x, at.y, at.heading); }' : ez ? '  { const auto at = drifter.getPose(); chassis.odom_xyt_set(at.x, at.y, at.heading); chassis.drive_angle_set(at.heading); }' : '  { const auto at = drifter.getPose(); chassis.setPose(at.x, at.y, at.heading); }'); if (sliding) busy = false; sliding = false; };
  const tail = (o: (string | false | undefined)[]) => o.filter(Boolean).join(', ');
  const X = new CodeBits(c, lib, !jar && flat.some(s => (s.t === 'until' || s.t === 'if') && !s.off && !!s.on && leaves(s.on).some(k => k.c === 'driven')));
  /** Waits for a drive that still runs. */ const wait = () => { settle(); if (busy) out.push(rw ? '  waitForMotion();' : '  chassis.waitUntilDone();'); busy = false; };
  /** The lines that something writes, taken out again. */ const grab = (f: () => void) => { const at = out.length; f(); return out.splice(at); }, deeper = (l: string[]) => l.map(x => x.split('\n').map(q => (q ? `  ${q}` : q)).join('\n'));
  const funcs = new Map<string, string[]>(), called = new Set(S.flatMap(s => (s.t === 'call' && !s.off ? [s.name] : [])));
  /** Writes the steps from `a` up to `b`, with everything inside them. */
  const part = (a: number, b: number, how: (s: Step) => Step, open: string[], depth: number) => {
    for (let j = a; j < b; j++) {
      const s = S[j], m = Math.min(under(S, j), b - 1 - j), inside = (d = depth) => part(j + 1, j + 1 + m, how, open, d), note = () => { if (s.note) out.push(`  // ${remark(s.note)}`); };
      if (s.t === 'if' && !s.off) {
        const q = how(s) as typeof s; note(); if (sliding) wait(); const was = { h, px, py }, always = jar ? !!q.on : needsDrive(q.on) && !busy, e = S[j + 1 + m], other = e?.t === 'else' && j + 1 + m < b ? e : null, going = busy; if (jar && q.on) out.push('  // JAR-Template is VEXcode and cannot test this condition, so the steps below run always'); out.push(always ? '  {' : `  if (${X.cond(q.on, [px, py], busy)}) {`, ...deeper(grab(() => { inside(); wait(); }))); j += m;
        if (other) { j++; const k = Math.min(under(S, j), b - 1 - j), then = { h, px, py }; if (!other.off && !always) { ({ h, px, py } = was); busy = going; out.push('  } else {', ...deeper(grab(() => { part(j + 1, j + 1 + k, how, open, depth); wait(); }))); ({ h, px, py } = then); } j += k; }
        busy = going; out.push('  }');
      } else if (s.t === 'if') { inside(); j += m; const e = S[j + 1]; if (e?.t === 'else' && j + 1 < b) j += 1 + under(S, j + 1); }
      else if (s.t === 'else') j += m;
      else if (s.t === 'repeat') {
        if (s.off) { inside(); j += m; continue; } note(); const i = 'ijkmpq'[depth] ?? `i${depth}`, q = how(s) as typeof s, laps: { text: string; on: string }[] = [], times = Math.min(s.times, Math.max(1, Math.floor(LONGEST / Math.max(1, m))));
        if (jar && q.on) out.push('  // JAR-Template is VEXcode and cannot test this condition, so every pass runs');
        for (let k = 0; k < times; k++) { if (sliding && q.on) wait(); const on = q.on && !jar ? X.cond(q.on, [px, py], busy) : ''; laps.push({ on, text: grab(() => { inside(depth + 1); if (q.on && !jar) wait(); }).join('\n') }); }
        for (let k = 0; k < laps.length;) { let to = k + 1; while (to < laps.length && laps[to].text === laps[k].text && laps[to].on === laps[k].on) to++; const lines = laps[k].text.split('\n'), { on } = laps[k]; if (to - k > 1) out.push(`  for (int ${i} = 0; ${i} < ${to - k}${on && ` && !(${on})`}; ${i}++) {`, ...deeper(lines), '  }'); else if (on) out.push(`  if (!(${on})) {`, ...deeper(lines), '  }'); else out.push(...(laps.length > 1 ? [`  // pass ${k + 1}`] : []), ...lines); k = to; } j += m; // passes that come out the same become one loop
      } else if (s.t === 'group' || s.t === 'call') {
        const g = s.t === 'group' ? j : groupAt(S, s.name); if (s.t === 'group') j += m; if (s.off || g < 0 || open.includes(s.name)) continue; const own = s.t === 'call' ? changeOf(s, mirrorStep) : (q: Step) => q, name = `${fn}_${s.name.replace(/[^A-Za-z0-9]+/g, '_')}`; note();
        const lines = grab(() => part(g + 1, g + 1 + under(S, g), q => how(own(q)), [...open, s.name], 0)); if (!lines.length) continue; const plain = called.has(s.name) && !lines.some(x => /\breturn;/.test(x)), had = funcs.get(name); if (plain && !had) funcs.set(name, lines);
        if (plain && (!had || had.join('\n') === lines.join('\n'))) out.push(`  ${name}();`); else out.push(`  // ${remark(say(s, c))}`, ...lines); // a call that comes out differently is written out
      } else emit(how(s));
    }
  }; part(0, S.length, q => q, [], 0);
  /** What a drive does on its way. `at` is in inches from where the last call began. */
  function during(marks: { at: number; do: Quick }[]): string[] {
    const l2: string[] = []; let was = 0; for (const m of marks) { const l = grab(() => emit({ ...m.do, wait: false } as Step)).filter(x => !/^\s*(?:pros::delay|task::sleep)\(\d+\);$/.test(x)); if (!l.length) continue; if (m.at > 0.5 && m.at - was > 0.05 && (rw || sliding || !(ez || jar))) l2.push(rw ? `  waitUntilTraveled(${n(m.at)});` : sliding ? `  drifter.waitUntil(${n(m.at)});` : `  chassis.waitUntil(${n(m.at)});`); was = Math.max(was, m.at); l2.push(...l); } return l2;
  }
  function emit(s: Step): void {
    if (s.off) return; if (s.note) out.push(`  // ${remark(s.note)}`);
    if (jar && (s.t === 'until' || s.t === 'seek' || s.t === 'toggle' || s.t === 'square' || s.t === 'fix' || s.t === 'mech')) { out.push(`  // BSIM: ${remark(say(s, c))} — JAR-Template is VEXcode, not PROS, so add this step by hand`); return; } // these need PROS sensors and motor calls
    if (s.t === 'move' && s.slow) { // no library slows down for the last part, so it goes out as two drives
      const { slow, note: _, marks = [], ...q } = s, D = Math.hypot(s.x - px, s.y - py), a = ((s.heading ?? 0) * Math.PI) / 180, first = D - slow.inches, back = !strafes && s.heading !== undefined && (s.dir ? s.dir === 'back' : (s.x - px) * Math.sin(a) + (s.y - py) * Math.cos(a) < 0); if (first < 2) return emit({ ...q, marks, speed: slow.speed });
      const [ux, uy] = strafes || s.heading === undefined ? [(s.x - px) / D, (s.y - py) / D] : [Math.sin(a) * (back ? -1 : 1), Math.cos(a) * (back ? -1 : 1)], at = marks.map(m => ({ ...m, at: (m.at / 100) * D })), { wait: __, ...lead } = q;
      emit({ ...lead, x: +(s.x - ux * slow.inches).toFixed(2), y: +(s.y - uy * slow.inches).toFixed(2), through: true, marks: at.filter(m => m.at <= first).map(m => ({ ...m, at: (m.at / first) * 100 })) }); return emit({ ...q, speed: slow.speed, marks: at.filter(m => m.at > first).map(m => ({ ...m, at: ((m.at - first) / slow.inches) * 100 })) });
    }
    const marks = (len: number) => ((s.t === 'move' || s.t === 'path') && s.marks ? [...s.marks].sort((a, b) => a.at - b.at).map(m => ({ at: (m.at / 100) * len, do: m.do })) : []);
    /** Writes what happens on the way of a drive that has just begun: at once when the code waits for the drive anyway, else in a task. */ const beside = (len: number, on: boolean) => { const l = during(marks(len)); if (l.length) out.push(...(on ? l : ['  pros::Task([] {', ...deeper(l), '  });'])); };
    if (s.t === 'move' || s.t === 'turn' || s.t === 'path') { settle(); if (s.t !== 'turn') X.mark(out, busy); }
    if (s.t === 'move') {
      const len = Math.hypot(s.x - px, s.y - py), X0 = val(s, 'x', s.x), Y0 = val(s, 'y', s.y), H0 = s.heading === undefined ? n(h) : val(s, 'heading', s.heading), pace = (k: number) => val(s, 'speed', s.speed ?? 1, k), line = holo || strafes || s.wait === false ? null : straight({ x: px, y: py, heading: h }, s, wheelsOf(c).some(w => w.type === 'traction')), free = s.heading === undefined || !!line, ms = Math.round((s.timeout ?? TIMEOUT) * 1000), slow = !!s.speed && s.speed < 1, pass = s.through && '.minSpeed = 40, .earlyExitRange = 4'; h = s.heading ?? h;
      const to = (Math.atan2(s.x - px, s.y - py) * 180) / Math.PI, back = line ? line.back : s.dir ? s.dir === 'back' : Math.abs(wrap(to - h)) > (free ? 115 : 90), face = line && !s.through; // it cannot curve in: straight there, then turn
      if (rw) { // moves block unless they run through runAsync; false leaves the robot rolling into the next move
        const end = `${ms}, ${!s.through}${slow ? `, ${pace(12)}` : ''}`, call = strafes ? `strafeToPose(${X0}, ${Y0}, ${H0}, ${end});` : free ? `moveToPoint(${X0}, ${Y0}, ${back ? -1 : 1}, ${end});` : `boomerang(${X0}, ${Y0}, ${back ? -1 : 1}, ${H0}, 0.5, ${end});`;
        if (busy) out.push('  waitForMotion();'); out.push(s.wait === false || s.marks?.length ? `  runAsync([]{ ${call} });` : `  ${call}`); if (s.marks?.length) { beside(len, s.wait !== false); if (s.wait !== false) out.push('  waitForMotion();'); } if (free && !strafes && !line) h = back ? to + 180 : to; if (face) out.push(`  turnToAngle(${n(h)}, 2000);`); px = s.x; py = s.y; busy = s.wait === false; return;
      }
      if (jar) { // every JAR-Template motion blocks, and it drives forward to the point
        if (back) out.push('  // JAR-Template cannot back up; it drives forward to the point.');
        out.push(strafes ? `  chassis.holonomic_drive_to_pose(${X0}, ${Y0}${free ? '' : `, ${H0}`});` : free ? `  chassis.drive_to_point(${X0}, ${Y0});` : `  chassis.drive_to_pose(${X0}, ${Y0}, ${H0});`);
        if (s.marks?.length) { out.push('  // JAR-Template motions block, so the things on the way run after the drive.'); out.push(...during(marks(len))); }
        if (free && !strafes && !line) h = to; if (face) out.push(`  chassis.turn_to_angle(${n(h)});`); px = s.x; py = s.y; return;
      }
      if (ez) { // EZ-Template motions do not block until chassis.pid_wait()
        out.push(`  chassis.pid_odom_set({{${X0}, ${Y0}${free ? '' : `, ${H0}`}}, ${back ? 'ez::rev' : 'ez::fwd'}, ${ezSpd(pace(127))}});`, '  chassis.pid_wait();');
        if (s.marks?.length) { out.push('  // EZ-Template motions block, so the things on the way run after the drive.'); out.push(...during(marks(len))); }
        if (free && !line) h = back ? to + 180 : to; if (face) out.push(`  chassis.pid_turn_set(${n(h)}, 127);`, '  chassis.pid_wait();'); px = s.x; py = s.y; return;
      }
      if (holo) out.push(`  chassis.moveToPose(${X0}, ${Y0}, ${H0}, {${tail([slow && `.maxTranslationSpeed = ${pace(127)}`, pass, !!s.timeout && `.timeout = ${ms}`])}});`);
      else { const o = tail([back && '.forwards = false', slow && `.maxSpeed = ${pace(127)}`, pass]); out.push(free ? `  chassis.moveToPoint(${X0}, ${Y0}, ${ms}, {${o}});` : `  chassis.moveToPose(${X0}, ${Y0}, ${H0}, ${ms}, {${o}});`); if (free && !line) h = back ? to + 180 : to; }
      px = s.x; py = s.y; busy = s.wait === false; beside(len, !busy); if (!busy) out.push('  chassis.waitUntilDone();'); if (face) out.push(`  chassis.turnToHeading(${n(h)}, 2000);`, '  chassis.waitUntilDone();');
    } else if (s.t === 'path') {
      if (s.mode === 'drift' && drifts.length) {
        const k = s.speed ?? 1, name = `${fn}_drift${builds.length + 1}`, end = planPath(c, { x: px, y: py, heading: h }, s).nodes.at(-1)!;
        builds.push(`  ${name}.build({${[{ x: px, y: py }, ...s.points, { x: s.x, y: s.y }].map(p => `{${n(p.x)}, ${n(p.y)}}`).join(', ')}}, drift_robot, {.maxSpeed = ${n(55 * k)}, .maxAccel = ${n(Math.min(110, s.accel ?? 110))}, .cornering = ${n(80 * k * k)}, .maxSlip = ${n(s.slip ?? DRIFT_SLIP)}});`);
        if (busy) out.push(rw ? '  waitForMotion();' : '  chassis.waitUntilDone();');
        out.push(rw ? `  drifter.setPose(${n(px)}, ${n(py)}, ${n(h)});` : ez ? `  drifter.setPose(chassis.odom_x_get(), chassis.odom_y_get(), chassis.odom_theta_get());` : `  { const auto at = chassis.getPose(); drifter.setPose(at.x, at.y, at.theta); }`, `  drifter.follow(${name});`); sliding = true; busy = s.wait === false && !ez; beside(end.s, !busy); if (!busy) settle();
        h = s.heading ?? end.head; px = s.x; py = s.y; if (s.heading !== undefined) { settle(); out.push(rw ? `  turnToAngle(${n(h)}, 2000);` : ez ? `  chassis.pid_turn_set(${n(h)}, 127);` : `  chassis.turnToHeading(${n(h)}, 2000);`); if (!rw) out.push(ez ? '  chassis.pid_wait();' : '  chassis.waitUntilDone();'); }
        return;
      }
      // No library takes this curve as it is, so it goes out as a chain of points. The timed points let you run the profile with your own tracker.
      const p = planPath(c, { x: px, y: py, heading: h }, s), end = p.nodes.at(-1)!, ms = Math.round((s.timeout ?? PATH_TIMEOUT) * 1000), N = Math.max(1, Math.round(end.s / 8)), dir = p.back ? -1 : 1, limit = !!s.timeout, face = s.heading !== undefined;
      const at = Array.from({ length: N }, (_, i) => p.nodes[Math.round(((i + 1) / N) * (p.nodes.length - 1))]), pose = (q: Timed) => n((q.head % 360 + 360) % 360);
      if (s.mode === 'swing') out.push('  // This is a swing: a drift with the nose free. The library cannot slide, so the lines below only drive the same way without it.');
      if (s.mode === 'profile' || s.mode === 'swing') { const k = Math.max(1, Math.ceil(end.t / 0.05)); tops.push(`// Motion profile: seconds, x, y, heading, in/s, deg/s clockwise. For a tracker such as RAMSETE.`, `static const double ${fn}_profile${++profiles}[][6] = {${Array.from({ length: k + 1 }, (_, i) => { const q = sample(p.nodes, (end.t * i) / k); return `{${[q.t, q.x, q.y].map(n).join(', ')}, ${pose(q)}, ${n(q.v * dir)}, ${n(q.w)}}`; }).join(', ')}};`, ''); }
      if (ez || jar) { // EZ-Template follows a list of points with pure pursuit; JAR-Template gets the points one by one
        const own0 = marks(end.s), note = s.mode === 'profile' || s.mode === 'swing' ? `; its timing is in ${fn}_profile${profiles}` : '', pace0 = (q: Timed) => String(Math.max(1, Math.round(127 * (s.t !== 'path' ? 1 : s.slow && end.s - q.s < s.slow.inches - 4 ? s.slow.speed : s.speed ?? 1))));
        if (ez) { const pts = at.map((q, i) => `{{${n(q.x)}, ${n(q.y)}${i === N - 1 && face ? `, ${pose(q)}` : ''}}, ${dir < 0 ? 'ez::rev' : 'ez::fwd'}, ${pace0(q)}}`);
          out.push(`  // the curve as ${N} points of pure pursuit${note}`, `  chassis.pid_odom_set({${pts.join(', ')}});`, '  chassis.pid_wait();');
          if (own0.length) { out.push('  // EZ-Template motions block, so the things on the way run after the drive.'); out.push(...during(own0)); } }
        else { out.push(`  // the curve as ${N} points${note}`);
          for (let i = 0; i < N; i++) { const q = at[i], last = i === N - 1; out.push(`  chassis.${strafes ? `holonomic_drive_to_pose(${n(q.x)}, ${n(q.y)}${last && face ? `, ${pose(q)}` : ''});` : last && face ? `drive_to_pose(${n(q.x)}, ${n(q.y)}, ${pose(q)});` : `drive_to_point(${n(q.x)}, ${n(q.y)});`}`); }
          if (own0.length) { out.push('  // JAR-Template motions block, so the things on the way run after the drive.'); out.push(...during(own0)); } }
        h = end.head; px = s.x; py = s.y; return;
      }
      const own = marks(end.s); let done = 0; const calls = at.flatMap((q, i) => { const from = i ? at[i - 1].s : 0, here = own.slice(done).filter(m => m.at <= q.s + 1e-6 || i === N - 1).map(m => ({ ...m, at: rw ? 0 : m.at - from })); done += here.length; return [point(q, i), ...during(here).map(x => x.slice(2))]; });
      function point(q: Timed, i: number) { const last = i === N - 1, speed = s.t !== 'path' ? 1 : s.slow && end.s - q.s < s.slow.inches - 4 ? s.slow.speed : s.speed ?? 1, slow = speed < 1, x = `${n(q.x)}, ${n(q.y)}`;
        if (rw) { const e = `${ms}, ${last}${slow ? `, ${n(12 * speed)}` : ''}`; return strafes ? `strafeToPose(${x}, ${pose(q)}, ${e});` : last && face ? `boomerang(${x}, ${dir}, ${pose(q)}, 0.5, ${e});` : `moveToPoint(${x}, ${dir}, ${e});`; }
        const o = tail([!holo && p.back && '.forwards = false', slow && `.${holo ? 'maxTranslationSpeed' : 'maxSpeed'} = ${n(127 * speed)}`, !last && '.minSpeed = 40, .earlyExitRange = 4', holo && limit && `.timeout = ${ms}`]);
        return holo ? `chassis.moveToPose(${x}, ${pose(q)}, {${o}});` : last && face ? `chassis.moveToPose(${x}, ${pose(q)}, ${ms}, {${o}});` : `chassis.moveToPoint(${x}, ${ms}, {${o}});`; }
      if (busy && rw) out.push('  waitForMotion();'); out.push(`  // the curve as ${N} points${s.mode === 'profile' || s.mode === 'swing' ? `; its timing is in ${fn}_profile${profiles}` : ''}`);
      if (rw && s.wait === false) out.push('  runAsync([]{', ...calls.map(t => `    ${t}`), '  });'); else out.push(...calls.map(t => `  ${t}`));
      h = end.head; px = s.x; py = s.y; busy = s.wait === false; if (!busy && !rw) out.push('  chassis.waitUntilDone();');
    } else if (s.t === 'turn') {
      const to = s.at ? (((Math.atan2(s.at.x - px, s.at.y - py) * 180) / Math.PI + (s.tail ? 180 : 0)) % 360 + 360) % 360 : s.heading, by = wrap(to - h), slow = !!s.speed && s.speed < 1, H1 = s.at ? n(to) : val(s, 'heading', s.heading), ms = Math.round((s.timeout ?? 2) * 1000), fast = val(s, 'speed', s.speed ?? 1, rw ? 12 : 127), long = !!s.way && Math.abs(by) > 2 && by > 0 !== (s.way === 'right'), swing = strafes ? undefined : s.swing;
      if (busy && (rw || swing || s.at || s.way)) out.push(rw ? '  waitForMotion();' : '  chassis.waitUntilDone();'); busy = false; if (swing && lib !== 'LemLib' && !ez && !jar) out.push('  // This is a swing: one side stands still. The line below turns on the spot instead.');
      const go = (deg: string) => out.push(...(rw ? [`  turnToAngle(${deg}, ${ms}${slow ? `, true, ${fast}` : ''});`] : jar ? [`  chassis.turn_to_angle(${deg});`] : [holo ? `  chassis.turnToHeading(${deg}${s.timeout ? `, {.timeout = ${ms}}` : ''});` : `  chassis.turnToHeading(${deg}, ${ms}${slow ? `, {.maxSpeed = ${fast}}` : ''});`, '  chassis.waitUntilDone();']));
      if (ez) { const es = ezSpd(fast), beh = s.way ? `, ez::${s.way === 'right' ? 'cw' : 'ccw'}` : ''; // EZ-Template can pick the way round itself
        out.push(...(s.at ? [`  chassis.pid_turn_set({${val(s, 'at.x', s.at.x)}, ${val(s, 'at.y', s.at.y)}}, ${s.tail ? 'ez::rev' : 'ez::fwd'}, ${es}${beh});`] : swing ? [`  chassis.pid_swing_set(ez::${swing === 'left' ? 'LEFT' : 'RIGHT'}_SWING, ${H1}, ${es}${beh});`] : [`  chassis.pid_turn_set(${H1}, ${es}${beh});`]), '  chassis.pid_wait();'); }
      else if (jar) { if (s.at) out.push(`  chassis.turn_to_point(${val(s, 'at.x', s.at.x)}, ${val(s, 'at.y', s.at.y)}${s.tail ? ', 180' : ''});`); else if (swing) out.push(`  chassis.${swing}_swing_to_angle(${H1});`); else { if (long) { const total = 360 - Math.abs(by), k = Math.ceil(total / 150), sign = s.way === 'right' ? 1 : -1; for (let i = 1; i < k; i++) go(n((((h + (sign * total * i) / k) % 360) + 360) % 360)); } go(H1); } } // these always take the shorter way, so the long one goes in parts
      else if (lib === 'LemLib' && (s.at || s.way || swing)) { const o = tail([s.at && !swing && s.tail && '.forwards = false', s.way && `.direction = lemlib::AngularDirection::${s.way === 'right' ? 'CW_CLOCKWISE' : 'CCW_COUNTERCLOCKWISE'}`, slow && `.maxSpeed = ${fast}`]); out.push(swing ? `  chassis.swingToHeading(${H1}, lemlib::DriveSide::${swing.toUpperCase()}, ${ms}, {${o}});` : s.at ? `  chassis.turnToPoint(${val(s, 'at.x', s.at.x)}, ${val(s, 'at.y', s.at.y)}, ${ms}, {${o}});` : `  chassis.turnToHeading(${H1}, ${ms}, {${o}});`, '  chassis.waitUntilDone();'); }
      else { if (long) { const total = 360 - Math.abs(by), k = Math.ceil(total / 150), sign = s.way === 'right' ? 1 : -1; for (let i = 1; i < k; i++) go(n((((h + (sign * total * i) / k) % 360) + 360) % 360)); } go(H1); } // these always take the shorter way, so the long one goes in parts
      if (swing) { const half = limitsOf(c).half * (swing === 'left' ? 1 : -1), a = (h * Math.PI) / 180, b = (to * Math.PI) / 180; px += half * (Math.cos(b) - Math.cos(a)); py -= half * (Math.sin(b) - Math.sin(a)); } h = to;
    }
    else if (s.t === 'until' && s.on) {
      if (sliding) wait(); if (needsDrive(s.on) && !busy) return; const q = X.cond(s.on, [px, py], busy), ms = s.on.c === 'time' ? 60000 : Math.round((s.timeout ?? WAIT) * 1000); X.use('wait'); const call = `sim_wait([&] { return ${q}; }, ${ms}${hasSensor(s.on) ? ', 3' : ''})`;
      if (s.stop && s.on.c !== 'time') { X.use('halt'); out.push(`  if (!${call}) { sim_halt(); return; }`); } else out.push(`  ${call};`); if (s.on.c === 'arrived') busy = false;
    } else if (s.t === 'seek') {
      wait(); X.use('seek'); const v = topSpeed(c) * 0.85 * (s.speed ?? SEEK_SPEED), way = !strafes && (s.dir === 'left' || s.dir === 'right') ? 'forward' : s.dir, f = way === 'forward' ? v : way === 'back' ? -v : 0, side = way === 'right' ? v : way === 'left' ? -v : 0, call = `sim_seek([&] { return ${X.cond(s.on, [px, py], true)}; }, ${n(f)}, ${n(side)}, ${n(s.most ?? SEEK)}, ${Math.round((s.timeout ?? SEEK_TIMEOUT) * 1000)}${hasSensor(s.on) ? ', 3' : ''})`;
      if (s.stop) { X.use('halt'); out.push(`  if (!${call}) { sim_halt(); return; }`); } else out.push(`  ${call};`); const a = ((h + { forward: 0, right: 90, back: 180, left: -90 }[way]) * Math.PI) / 180, d = s.on.c === 'driven' ? s.on.inches : 0; px += d * Math.sin(a); py += d * Math.cos(a);
    } else if (s.t === 'toggle') {
      const T = turnerOf(c); if (!T) return; wait(); const turns = faceTurns(s.q, shown[s.q], s.color), p = besideToggle(c, T, s.q, { x: px, y: py }), o = strafes ? 2 : 5, x = p.x + p.nx * o, y = p.y + p.ny * o; if (!turns) { out.push(`  // the ${TOGGLE_NAMES[s.q]} toggle already shows this colour`); return; } X.use('toggle'); shown[s.q] = s.color;
      emit({ t: 'move', x, y, heading: p.heading, timeout: 4 }); const a = T.yaw, f = Math.cos(a), side = -Math.sin(a); h = p.heading; px = x; py = y;
      out.push(`  sim_toggle(${T.port}, ${n(f)}, ${n(side)}, ${n((-turns * FACE_DEG) / T.ratio)}, ${WALL_AT[s.q]}, ${n(T.edge)}); // turns the ${TOGGLE_NAMES[s.q]} toggle ${{ R: 'red', B: 'blue', Y: 'yellow' }[s.color]}`);
    } else if (s.t === 'square') {
      const e = flank(c, s.dir), { wall } = wallOf(h, s.dir), to = WALL_AT[wall]; if (typeof e === 'string') return; wait(); X.use('square'); const w = (WAYS[s.dir] * Math.PI) / 180; h = to - WAYS[s.dir]; const a = (to * Math.PI) / 180, k = HALF / IN - e; if (wall === 'W' || wall === 'E') px = Math.sin(a) * k; else py = Math.cos(a) * k;
      out.push(`  sim_square(${n(Math.cos(w))}, ${n(Math.sin(w))}, ${to}, ${n(e)}, ${Math.round((s.timeout ?? SQUARE_TIMEOUT) * 1000)}); // the ${WALL_NAMES[wall]} wall`);
    } else if (s.t === 'fix') {
      const k = sensorAt(c, s.at); if (!k) return; if (sliding) wait(); out.push(...X.fix(k, s.wall ?? 'W'));
    } else if (s.t === 'until') { if (busy) out.push(sliding ? `  drifter.waitUntil(${n(s.inches ?? 0)});` : rw ? `  waitUntilTraveled(${n(s.inches ?? 0)});` : `  chassis.waitUntil(${n(s.inches ?? 0)});`); }
    else if (s.t === 'lift') { if (!lift) return; const d = n(liftDeg(c, s.height)); out.push(jar ? `  sim_lift.spinToPosition(${d}, degrees, ${ratedRpm(L.motors[0])}, rpm); // ${n(s.height)} in` : `  sim_lift.move_absolute(${d}, ${ratedRpm(L.motors[0])}); // ${n(s.height)} in`); if (s.wait !== false) out.push(`  wait_lift(${d});`); }
    else if (s.t === 'wrist') { if (!c.wrist.on) return; const d = n(s.deg / c.wrist.ratio); out.push(jar ? `  sim_wrist.spinToPosition(${d}, degrees, ${ratedRpm(c.wrist.motor)}, rpm); // ${n(s.deg)} deg` : `  sim_wrist.move_absolute(${d}, ${ratedRpm(c.wrist.motor)}); // ${n(s.deg)} deg`); if (s.wait !== false) out.push(`  wait_wrist(${d});`); }
    else if (s.t === 'mech') out.push(...(PLUGINS[mechsOf(c).find(q => q.id === s.id)?.type ?? '']?.code?.(c, s) ?? mechCall(c, s)));
    else if (s.t === 'game') out.push(`  // ${say(s, c)}: add the code of your own robot here`);
    else if (s.t === 'claw' && !hasClaw(c)) return;
    else if (s.t === 'claw') out.push(clawAir(c) ? `  sim_claw.set${jar ? '' : '_value'}(${s.closed}); // ${s.closed ? 'close' : 'open'}` : c.claw.drive === 'ratchet' ? `  sim_claw.${jar ? `spinFor(${s.closed ? 'fwd' : 'reverse'}, ${RATCHET_TURN}, degrees, ${ratedRpm(c.claw.motor)}, rpm)` : `move_relative(${s.closed ? RATCHET_TURN : -RATCHET_TURN}, ${ratedRpm(c.claw.motor)})`}; // ${s.closed ? 'let the rubber bands close it' : 'open through the ratchet'}` : !s.closed && s.open !== undefined ? `  sim_claw.${jar ? `spinToPosition(${n(clawTurn(s.open))}, degrees, ${c.claw.motor.cartridge}, rpm)` : `move_absolute(${n(clawTurn(s.open))}, ${c.claw.motor.cartridge})`}; // open to ${s.open} in; the motor counts from wide open` : `  sim_claw.${jar ? `spin(${s.closed ? 'fwd' : 'reverse'}, ${s.closed ? 8 : 6}, volt)` : `move_voltage(${s.closed ? 8000 : -6000})`}; // ${s.closed ? 'close' : 'open'}`, jar ? '  task::sleep(250);' : '  pros::delay(250);');
    else if (s.t === 'roller') { if (c.roller.on) out.push(s.power ? (jar ? `  sim_roller.spin(fwd, ${n((s.power * 120) / 1000)}, volt);` : `  sim_roller.move_voltage(${n(s.power * 120)});`) : jar ? '  sim_roller.stop();' : '  sim_roller.brake();'); }
    else if (s.t === 'wait') out.push(jar ? `  task::sleep(${val(s, 'ms', s.ms)});` : `  pros::delay(${val(s, 'ms', s.ms)});`);
  }
  settle(); if (busy) out.push(rw ? '  waitForMotion();' : '  chassis.waitUntilDone();');
  { const at = out.findIndex(x => x === `void ${fn}() {`), top = X.start(), before = X.code(), names = (rt.vars ?? []).filter(v => usersOf(rt, v.name).length).map(v => `static constexpr double ${shared.get(v.name)} = ${n(v.value)};`); out.splice(at + 1, 0, ...top); out.splice(at, 0, ...names, ...(names.length ? [''] : []), ...tops, ...before); }
  if (builds.length) {
    const m = driftModel(c), side = c.sensors.find(q => q.reads === 'wheel' && q.kind === 'rotation' && Math.abs(Math.sin((q.yaw * Math.PI) / 180)) > 0.99), imu = c.sensors.find(q => q.kind === 'imu'), G = c.drive.groups, left = c.drive.groups.findIndex(g => g.wheels[0].y > 0), f = (v: number) => (Number.isInteger(+v.toFixed(4)) ? `${v.toFixed(0)}.f` : `${+v.toFixed(5)}f`), d = G[left].motors[0], same = (q: MotorDef) => ratedRpm(q) === ratedRpm(d) && ratioOf(G[left], q) === ratioOf(G[left], d), firsts = G[left].motors.filter(same).length, strength = m.perAmp / ((c.drive.efficiency * 84) / ratedRpm(d) / ratioOf(G[left], d) / m.radius);
    out.splice(1, 0, '#include "drift/chassis.hpp" // from examples/drift-mpc: copy include/drift and src/drift into your project');
    const head = out.indexOf(`void ${fn}() {`);
    out.splice(head, 0, `// ---- drift: call ${fn}_init() at the end of initialize(), after chassis.calibrate() ----`, ...['left', 'right'].map((s, i) => `static pros::MotorGroup drift_${s}({${[...G[i ? 1 - left : left].motors].sort((a, b) => +same(b) - +same(a)).map(q => q.port).join(', ')}}${G[left].motors.every(q => ratedRpm(q) === ratedRpm(d)) ? `, pros::MotorGears::${gears(G[i ? 1 - left : left].motors[0])}` : ''});`),
      `static pros::Imu drift_imu(${imu?.port ?? 10});`, side ? `static pros::Rotation drift_side(${side.yaw > 0 ? '' : '-'}${side.port}); // must count up when the robot moves left` : '#error "The drift library reads its sideways tracking wheel through a V5 Rotation sensor."',
      `static drift::RobotModel drift_robot{.mass = ${f(m.mass)}, .yawInertia = ${f(m.inertia)}, .comX = ${f(m.comX)}, .wheelRadius = ${f(m.radius)}, .halfTrack = ${f(m.track)}, .halfBase = ${f(m.base)}, .rollerDrag = ${f(m.rollers)}, .rollingDrag = ${f(m.rolling)}, .tyreGrip = ${f(m.grip)}, ${m.tread ? `.treadGrip = ${f(m.tread)}, .treadFront = ${f(m.treadFront)}, .treadBack = ${f(m.treadBack)}, .headingLag = 0.01f, ` : ''}.spinMass = ${f(m.spin)}, .motors = ${f(strength)}, .encoders = ${firsts}, .cartridge = ${f(ratedRpm(d))}, .gearing = ${f(ratioOf(G[left], d))}, .efficiency = ${f(c.drive.efficiency)}};`,
      `static drift::DriftChassis drifter(drift_left, drift_right, drift_imu, drift_side, drift_robot, {.diameter = ${f(side?.dia ?? 2)}, .ahead = ${f(side?.x ?? 0)}});`, `static drift::DriftPath ${builds.map((_, i) => `${fn}_drift${i + 1}`).join(', ')};`, `void ${fn}_init() {`, '  drifter.calibrate(false); // the chassis has already reset the inertial sensor', ...builds, '}', '');
  }
  out.splice(out.indexOf(`void ${fn}() {`), 0, ...[...funcs].flatMap(([name, l]) => [`static void ${name}() {`, ...l, '}', '']));
  return out.concat('}', '').join('\n');
}

/** The C++ that conditions, toggles and position fixes need besides the library: only what a routine really uses. */
class CodeBits {
  private used = new Set<string>(); private sensors = new Map<string, Sensor>(); 
  /** `marks`: some condition asks how far a drive has got. */ constructor(private c: RobotConfig, private lib: Library, private marks: boolean) {}
  use(...k: string[]) { for (const q of k) this.used.add(q); }
  /** Name of a sensor's object. */
  private name(s: Sensor) { const id = SENSORS[s.kind].wire === 'smart' ? `sim_s${s.port}` : `sim_s${s.port ? `${s.port}_` : ''}${s.adi}`; this.sensors.set(id, s); return id; }
  /** Remembers where a drive begins, for distances driven. */
  mark(out: string[], busy: boolean) { if (!this.marks) return; if (busy) out.push(this.lib === 'RW-Template' ? '  waitForMotion();' : '  chassis.waitUntilDone();'); out.push('  sim_mark();'); }
  /** A condition as a C++ expression. `to`: where the running drive ends. */
  cond(q: Cond, to: [number, number], busy: boolean): string {
    if (isMany(q)) { const l = q.of.map(k => { const t = this.cond(k, to, busy); return isMany(k) ? `(${t})` : t; }); return q.c === 'not' ? `!(${l.join(' || ')})` : l.join(q.c === 'all' ? ' && ' : ' || ') || 'false'; } if (needsDrive(q) && !busy) return 'true';
    const n = (v: number) => String(+v.toFixed(3)); if (q.c !== 'time' && q.c !== 'lift' && q.c !== 'sensor') this.use('at');
    switch (q.c) {
      case 'driven': return `sim_gone() >= ${n(q.inches)}`; case 'left': return `sim_off(${n(to[0])}, ${n(to[1])}) <= ${n(q.inches)}`; case 'arrived': this.use('idle'); return 'sim_idle()'; case 'time': this.use('clock'); return `pros::millis() - sim_t0 >= ${Math.round(q.s * 1000)}`;
      case 'near': return `sim_off(${n(q.x)}, ${n(q.y)}) <= ${n(q.inches)}`; case 'heading': return `std::abs(sim_turn(${n(q.deg)})) <= ${n(q.within ?? WITHIN)}`; case 'lift': return this.c.lift.type === 'none' || !this.c.lift.motors.length ? 'false' : `sim_lift.get_position() * ${Math.sign(liftDeg(this.c, 1)) || 1} ${q.cmp === 'lt' ? '<' : '>'} ${n(liftDeg(this.c, q.inches))}`;
      case 'sensor': { const s = sensorAt(this.c, q.at), r = s && readsOf(s).find(k => k.id === q.read); if (!s || !r) return 'false /* this sensor is not on the robot */'; if (r.help) this.use(r.help); const e = r.cpp(this.name(s)); return q.cmp === 'yes' ? `${e}` : q.cmp === 'no' ? `!${e}` : `${e} ${q.cmp === 'lt' ? '<' : '>'} ${n(q.v ?? 0)}`; }
    }
  }
  fix(s: Sensor, wall: Quadrant): string[] {
    const at = mountOrigin(this.c, s.on), n = (v: number) => String(+v.toFixed(3)), id = this.name(s), f = n(at[0] / IN + s.x), l = n(at[1] / IN + s.y); this.use('at', 'set', 'fix');
    if (s.kind === 'gps') return [`  sim_fix([] { const auto p = ${id}.get_position(); return SimFix{p.x / 0.0254, p.y / 0.0254, ${id}.get_error() < 0.05}; }, ${f}, ${l});`]; if (s.kind === 'ultrasonic') this.use('sonic');
    return [`  sim_wall([] { return ${readsOf(s)[0].cpp(id)}; }, ${f}, ${l}, ${n(s.yaw)}, ${WALL_AT[wall]}); // the ${WALL_NAMES[wall]} wall`];
  }
  /** Lines for the top of the routine. */
  start(): string[] {
    const out: string[] = []; if (this.used.has('clock')) out.push('  sim_t0 = pros::millis();');
    for (const [id, s] of this.sensors) { if (s.kind === 'optical') out.push(`  ${id}.set_led_pwm(100);`); if (s.kind === 'imu') out.push(`  ${id}_0 = ${id}.get_rotation();`);
      if (s.kind === 'vision') out.push(...['1, 7935, 9111, 8523, -1077, -319, -698', '2, -3000, -2200, -2600, 5500, 7500, 6500', '3, 1500, 2500, 2000, -5500, -4500, -5000'].map((v, i) => `  { auto sig = pros::Vision::signature_from_utility(${v}, 3.0, 0); ${id}.set_signature(${i + 1}, &sig); }`));
      if (s.kind === 'aivision') out.push(`  ${id}.enable_detection_types(pros::AivisionModeType::all);`, ...['{1, 208, 18, 44, 20, 0.5}', '{2, 0, 134, 207, 20, 0.5}', '{3, 246, 210, 0, 20, 0.5}'].map(v => `  ${id}.set_color(${v});`)); }
    return out;
  }
  /** Everything that goes in front of the routine. */
  code(): string[] {
    const u = this.used, c = this.c, rw = this.lib === 'RW-Template', holo = this.lib === 'HoloLib', ez = this.lib === 'EZ-Template', n = (v: number) => String(+v.toFixed(2)), out: string[] = []; if (u.has('toggle') || u.has('square')) this.use('wall'); if (u.has('toggle') || u.has('seek') || u.has('square')) this.use('drive', 'at'); if (u.has('wall') || u.has('fix')) this.use('at', 'set'); if (!u.size && !this.sensors.size) return [];
    if ([...this.sensors.values()].some(s => s.kind === 'aivision')) out.push('#include "pros/ai_vision.hpp"');
    for (const [id, s] of this.sensors) { const adi = (cls: string, two = false) => `static pros::adi::${cls} ${id}(${s.port ? `pros::adi::ext_adi_port_${two ? 'tuple' : 'pair'}_t{${s.port}, '${s.adi}'${two ? `, '${s.adi2}'` : ''}}` : `'${s.adi}'${two ? `, '${s.adi2}'` : ''}`});`;
      out.push({ distance: `static pros::Distance ${id}(${s.port});`, optical: `static pros::Optical ${id}(${s.port});`, rotation: `static pros::Rotation ${id}(${s.port});`, imu: `static pros::Imu ${id}(${s.port}); static double ${id}_0 = 0;`, gps: `static pros::Gps ${id}(${s.port});`, vision: `static pros::Vision ${id}(${s.port});`, aivision: `static pros::AIVision ${id}(${s.port});`, encoder: adi('Encoder', true), pot: adi('AnalogIn'), line: adi('AnalogIn'), accel: adi('AnalogIn'), gyro: adi('Gyro'), switch: adi('DigitalIn'), ultrasonic: adi('Ultrasonic', true) }[s.kind]); }
    if (u.has('clock')) out.push('static std::uint32_t sim_t0 = 0;');
    if (u.has('at')) out.push('struct SimAt { double x, y, h; };', rw ? 'static SimAt sim_at() { const auto [x, y, h] = getPose(); return {x, y, h}; } // inches and compass degrees' : ez ? 'static SimAt sim_at() { return {chassis.odom_x_get(), chassis.odom_y_get(), chassis.odom_theta_get()}; } // inches and compass degrees' : 'static SimAt sim_at() { const auto at = chassis.getPose(); return {at.x, at.y, at.theta}; } // inches and compass degrees',
      'static SimAt sim_from{0, 0, 0}; // where the last drive began', 'static void sim_mark() { sim_from = sim_at(); }', 'static double sim_off(double x, double y) { const SimAt a = sim_at(); return std::hypot(a.x - x, a.y - y); }', 'static double sim_gone() { return sim_off(sim_from.x, sim_from.y); } // in a straight line', 'static double sim_turn(double to) { return std::remainder(to - sim_at().h, 360.0); }');
    if (u.has('idle')) out.push(rw ? 'static bool sim_idle() { waitForMotion(); return true; }' : ez ? 'static bool sim_idle() { chassis.pid_wait(); return true; } // a motion is over when pid_wait returns' : holo ? 'static bool sim_idle() { return chassis.motion.isQueueEmpty() && !chassis.motion.isInMotion(); }' : 'static bool sim_idle() { return !chassis.isInMotion(); }');
    if (u.has('sees')) out.push('static bool sim_sees(pros::Optical& eye, double from, double to) { const double h = eye.get_hue(); return eye.get_proximity() > 60 && eye.get_saturation() > 0.45 && (from <= to ? h >= from && h <= to : h >= from || h <= to); }');
    if (u.has('sonic')) out.push('static double sim_sonic(int v) { return v < 0 ? 394 : v / 254.0; } // inches');
    if (u.has('patch')) { const K = [...this.sensors.values()].map(s => s.kind); if (K.includes('vision')) out.push('static double sim_patch(pros::Vision& eye, int sig) { const auto o = eye.get_by_sig(0, sig); return o.signature == sig ? o.width * 100.0 / VISION_FOV_WIDTH : 0; } // % of the picture');
      if (K.includes('aivision')) out.push('static double sim_patch(pros::AIVision& eye, pros::AivisionDetectType what, int id) { double w = 0; for (auto& o : eye.get_all_objects()) if (pros::AIVision::is_type(o, what) && o.id == id) w = std::max(w, o.object.element.width / 3.2); return w; } // % of the picture', 'static bool sim_tag(pros::AIVision& eye) { for (auto& o : eye.get_all_objects()) if (pros::AIVision::is_type(o, pros::AivisionDetectType::tag)) return true; return false; }'); }
    if (u.has('wait')) out.push('/** Waits until `ready` has been true `times` times in a row, 10 ms apart. False after `ms`. */', 'template <class F> static bool sim_wait(F ready, int ms, int times = 1) { for (int t = 0, ok = 0; t <= ms; t += 10) { ok = ready() ? ok + 1 : 0; if (ok >= times) return true; pros::delay(10); } return false; }');
    if (u.has('drive')) out.push(...driveCode(c));
    if (u.has('seek')) out.push('/** Drives in/s forward and to the right, keeping its heading, until `ready`. False after `most` inches or `ms`. */', 'template <class F> static bool sim_seek(F ready, double fwd, double right, double most, int ms, int times = 1) {', '  sim_mark(); const double h = sim_from.h; bool done = false;', '  for (int t = 0, ok = 0; t < ms && !done && sim_gone() < most; t += 10) { ok = ready() ? ok + 1 : 0; done = ok >= times; if (!done) { sim_drive(fwd, right, std::clamp(sim_turn(h) * 6, -120.0, 120.0)); pros::delay(10); } }', '  sim_drive(0, 0, 0); pros::delay(150); return done;', '}');
    if (u.has('set')) out.push(rw ? 'static void sim_set(double x, double y, double h) { setPose(x, y, h); }' : ez ? 'static void sim_set(double x, double y, double h) { chassis.odom_xyt_set(x, y, h); chassis.drive_angle_set(h); }' : 'static void sim_set(double x, double y, double h) { chassis.setPose(x, y, h); }');
    if (u.has('wall')) out.push('/** The robot stands flat against a wall, so its distance from there and its heading are known. `wall`: compass direction of it. `edge`: from the middle of the robot to that side. False when it cannot be the wall. */', 'static bool sim_against(double wall, double edge, double fwd, double right) {', `  const SimAt a = sim_at(); const double k = wall * M_PI / 180, e = ${n(HALF / IN)} - edge - a.x * std::sin(k) - a.y * std::cos(k), turn = sim_turn(wall - std::atan2(right, fwd) * 180 / M_PI);`, `  if (std::abs(e) > ${WALL_TRUST} || std::abs(turn) > 6) return false; sim_set(a.x + e * std::sin(k), a.y + e * std::cos(k), a.h + turn); return true;`, '}');
    if (u.has('square')) out.push('/** Drives into a wall until it stands against it and takes its position and heading from there. `fwd`, `right`: the way to the wall. */', 'static bool sim_square(double fwd, double right, double wall, double edge, int ms) {', '  const double face = wall - std::atan2(right, fwd) * 180 / M_PI, k = wall * M_PI / 180; int still = 0;',
      `  for (int t = 0; t < ms && still < 100; t += 10) { const SimAt a = sim_at(); const double gap = ${n(HALF / IN)} - edge - a.x * std::sin(k) - a.y * std::cos(k), v = std::clamp(std::sqrt(110 * std::max(0.0, gap - 1.5)), 12.0, ${n(Math.max(12, topSpeed(c) * 0.6))}); sim_drive(fwd * v, right * v, gap < 2 && std::abs(sim_turn(face)) < 8 ? 0 : std::clamp(sim_turn(face) * 6, -120.0, 120.0)); pros::delay(10); still = t > 200 && sim_off(a.x, a.y) < 0.012 ? still + 10 : 0; }`, '  sim_drive(0, 0, 0); const SimAt a = sim_at(); return still >= 100 && std::abs(' + n(HALF / IN) + ' - edge - a.x * std::sin(k) - a.y * std::cos(k)) < 3 && sim_against(wall, edge, fwd, right); // further off, something stood in between', '}');
    if (u.has('toggle')) out.push('/** Leans the roller on the toggle, turns it by `deg` motor degrees and backs off. `fwd`, `right`: the way to the wall. */', 'static void sim_toggle(int port, double fwd, double right, double deg, double wall, double edge) {', '  const double h = sim_at().h; auto lean = [&](double v, bool hold) { sim_drive(fwd * v, right * v, hold ? std::clamp(sim_turn(h) * 6, -60.0, 60.0) : 0); pros::delay(10); };', '  for (int t = 0; t < 900; t += 10) lean(9, t < 250); // the wall squares the robot up', '  sim_against(wall, edge, fwd, right);', '  const double from = pros::c::motor_get_position(port);', '  for (int t = 0; t < 1200 && std::abs(pros::c::motor_get_position(port) - from) < std::abs(deg); t += 10) { pros::c::motor_move_voltage(port, deg > 0 ? 5000 : -5000); lean(9, false); }', '  pros::c::motor_brake(port); for (int t = 0; t < 120; t += 10) lean(9, false);', '  const SimAt a = sim_at(); for (int t = 0; t < 900 && sim_off(a.x, a.y) < 3; t += 10) lean(-16, true); // clear of it: the detent finishes the turn', '  sim_drive(0, 0, 0); pros::delay(150);', '}');
    if (u.has('fix')) { out.push('struct SimFix { double x, y; bool ok; };', '/** Averages how far a position sensor says the robot is from where it thinks it is. The sensor sits `f` in forward and `l` in left of the middle. */', 'template <class F> static void sim_fix(F read, double f, double l) {', '  double dx = 0, dy = 0; int n = 0; for (int i = 0; i < 8; i++) { const SimFix p = read(); const SimAt a = sim_at(); const double h = a.h * M_PI / 180; if (p.ok) { dx += p.x - (f * std::sin(h) - l * std::cos(h)) - a.x; dy += p.y - (f * std::cos(h) + l * std::sin(h)) - a.y; n++; } pros::delay(20); }', '  if (n >= 3) { const SimAt a = sim_at(); sim_set(a.x + dx / n, a.y + dy / n, a.h); }', '}',
        '/** The same with the range to a wall. `yaw`: where the sensor looks, counter-clockwise from the front. `wall`: compass direction of the wall. */', 'template <class F> static void sim_wall(F range, double f, double l, double yaw, double wall) {', '  sim_fix([=] {', `    const double d = range(); const SimAt a = sim_at(); const double h = a.h * M_PI / 180, k = wall * M_PI / 180, off = std::remainder(a.h - yaw - wall, 360.0), sx = f * std::sin(h) - l * std::cos(h), sy = f * std::cos(h) + l * std::sin(h);`, `    const double e = ${n(HALF / IN)} - d * std::cos(off * M_PI / 180) - (a.x + sx) * std::sin(k) - (a.y + sy) * std::cos(k); return SimFix{a.x + sx + e * std::sin(k), a.y + sy + e * std::cos(k), d < 100 && std::abs(off) < 25 && std::abs(e) < ${WALL_TRUST}};`, '  }, f, l);', '}'); }
    if (u.has('halt')) out.push(rw ? 'static void sim_halt() { waitForMotion(); }' : ez ? 'static void sim_halt() { chassis.pid_wait(); } // EZ-Template has no cancel; this waits for the motion to finish' : 'static void sim_halt() { chassis.cancelAllMotions(); }'); out.push(''); return out;
  }
}
/** Drives every motor straight from speeds, for the moves no library has. */
function driveCode(c: RobotConfig): string[] {
  const n = (v: number) => String(+v.toFixed(2)), W = wheelsOf(c), rows = c.drive.groups.map((g, gi) => {
    const ws = W.filter(k => k.group === gi); if (!g.motors.length || !ws.length) return null; const rad = ws.reduce((a, k) => a + k.r, 0) / ws.length / IN, mv = 12000 / (groupFree(g) * rad), sum = (f: (k: (typeof ws)[number]) => number) => (ws.reduce((a, k) => a + (f(k) / k.gain) * ((rad * IN) / k.r), 0) / ws.length) * mv;
    return { ports: g.motors.map(d => d.port), f: sum(k => k.ux), r: sum(k => -k.uy), t: sum(k => (-Math.PI / 180) * ((k.x * k.uy - k.y * k.ux) / IN)) };
  }).filter(x => !!x), ports = rows.map(x => `{${x.ports.join(', ')}}`), most = Math.max(...rows.map(x => x.ports.length));
  return [`/** Speeds in in/s forward and to the right, and in deg/s clockwise, as motor voltages. */`, 'static void sim_drive(double fwd, double right, double turn) {', `  static const double k[][3] = {${rows.map(x => `{${n(x.f)}, ${n(x.r)}, ${n(x.t)}}`).join(', ')}}; static const int ports[][${most}] = {${ports.join(', ')}};`, `  for (int i = 0; i < ${rows.length}; i++) { const double v = k[i][0] * fwd + k[i][1] * right + k[i][2] * turn, mv = std::clamp(v + (std::abs(v) > 20 ? (v > 0 ? 900 : -900) : 0), -12000.0, 12000.0); for (int p : ports[i]) if (p) { if (v) pros::c::motor_move_voltage(p, mv); else pros::c::motor_brake(p); } }`, '}'];
}
/** What a routine can ask of a mechanism. */
export const mechActs = (m: Mechanism): MechAct[] => PLUGINS[m.type]?.acts ?? [...(rollers(m.type) || m.type === 'toggle' ? ['run' as const] : m.type === 'fork' || m.type === 'bar' || aligner(m.type) ? [] : ['grip' as const]), ...(m.spread && MECHS[m.type].spreads ? ['spread' as const] : []), ...(m.turn !== 'none' ? ['turn' as const] : [])];
/** Declarations of a mechanism's motors and pistons in C++. `held`: it starts with the preload. */
function mechCode(m: Mechanism, held: boolean): string[] {
  const id = `sim_m${m.id}`, note = ` // ${m.name.replace(/[^\w ,.()-]/g, '')}`;
  return [...(usesMotor(m) && m.motors.length ? [`static pros::MotorGroup ${id}({${m.motors.map(d => d.port).join(', ')}}, pros::MotorGears::${gears(m.motors[0])});${note}`] : []), ...(usesPiston(m) ? [`static pros::adi::DigitalOut ${id}('${m.adi}', ${held && clampy(m.type)});${note}`] : []),
    ...(m.spread && MECHS[m.type].spreads ? [`static pros::adi::DigitalOut ${id}_open('${m.spreadAdi}', false);`] : []), ...(m.turn === 'none' ? [] : m.turnBy === 'piston' ? [`static pros::adi::DigitalOut ${id}_turn('${m.turnAdi}', false);`] : [`static pros::Motor ${id}_turn(${m.turnMotor.port}, pros::MotorGears::${gears(m.turnMotor)});`])];
}
function mechCall(c: RobotConfig, s: Extract<Step, { t: 'mech' }>): string[] {
  const m = mechsOf(c).find(q => q.id === s.id), id = `sim_m${s.id}`, n = (v: number) => String(+v.toFixed(2)), wait = s.wait === false ? [] : ['  pros::delay(250);']; if (!m || !mechActs(m).includes(s.act)) return [];
  if (s.act === 'run') return [s.v ? `  ${id}.move_voltage(${n(s.v * 120)});` : `  ${id}.move_velocity(0);`];
  if (s.act === 'spread') return [`  ${id}_open.set_value(${!!s.v});`, ...wait]; if (s.act === 'turn') { if (m.turnBy === 'piston') return [`  ${id}_turn.set_value(${!!s.v});`, ...(s.wait === false ? [] : ['  pros::delay(500);'])]; const d = n(s.v ? (m.turned - m.rest) / m.turnRatio : 0); return [`  ${id}_turn.move_absolute(${d}, ${ratedRpm(m.turnMotor)});`, ...(s.wait === false ? [] : [`  for (int t = 0; std::abs(${id}_turn.get_position() - ${d}) > 8 && t < 2500; t += 10) pros::delay(10);`])]; }
  return [usesPiston(m) ? `  ${id}.set_value(${!!s.v});` : clampy(m.type) ? `  ${id}.move_voltage(${s.v ? 8000 : -6000});` : `  ${id}.move_absolute(${s.v ? n(outDeg(m)) : 0}, ${ratedRpm(m.motors[0])});`, ...wait];
}
// ---------- help for the editor ----------
const num = (v: number) => String(+v.toFixed(1)).replace('-', '\u2212');
/** Walls and toggles as seen from above with the audience at the bottom, red on the left. */
export const WALL_NAMES: Record<Quadrant, string> = { W: 'red', E: 'blue', S: 'near', N: 'far' };
export const TOGGLE_NAMES = WALL_NAMES;
/** A step in words, as the list, the plan and the messages show it. */
export function say(s: Step, c?: RobotConfig): string {
  switch (s.t) {
    case 'mech': { const m = c && mechsOf(c).find(q => q.id === s.id), who = m?.name ?? `Mechanism ${s.id}`, lower = who.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase()); const plug = m && PLUGINS[m.type]; if (plug) return plug.say(m, s.act, s.v);
      if (s.act === 'run') return s.v ? `${who} ${s.v > 0 ? 'in' : 'out'} at ${num(Math.abs(s.v))}%` : `Stop the ${lower}`; if (s.act === 'turn') return `${s.v ? 'Turn' : 'Turn back'} the ${lower}`; if (s.act === 'spread') return `${s.v ? 'Open' : 'Close'} the ${lower}`;
      return m && !clampy(m.type) ? `${who} ${s.v ? 'out' : 'in'}` : `${s.v ? 'Close' : 'Open'} the ${lower}`; }
    case 'move': return `${s.through ? 'Pass' : s.dir === 'back' ? 'Back up to' : 'Drive to'} ${num(s.x)}, ${num(s.y)}${s.heading === undefined ? '' : ` facing ${num(s.heading)}°`}`;
    case 'path': return `${s.mode === 'profile' ? 'Profiled path' : s.mode === 'drift' ? 'Drift' : s.mode === 'swing' ? 'Swing' : 'Follow a path'} to ${num(s.x)}, ${num(s.y)}${s.heading === undefined ? '' : ` facing ${num(s.heading)}°`}`;
    case 'turn': { const how = s.swing ? `Swing${s.way ? ` ${s.way}` : ''} on the ${s.swing} wheels` : `Turn${s.way ? ` ${s.way}` : ''}`; return s.at ? `${how} ${s.tail ? 'with its back to' : 'to face'} ${num(s.at.x)}, ${num(s.at.y)}` : `${how} to ${num(s.heading)}°`; }
    case 'until': return `Wait until ${s.on ? sayCond(s.on, c) : `${num(s.inches ?? 0)} in into the drive`}`;
    case 'seek': if (s.on.c === 'driven') return `${{ forward: 'Drive forwards', back: 'Drive backwards', left: 'Slide left', right: 'Slide right' }[s.dir]} ${num(s.on.inches)} in`; return `${{ forward: 'Drive forwards', back: 'Drive backwards', left: 'Slide left', right: 'Slide right' }[s.dir]} until ${sayCond(s.on, c)}`;
    case 'if': return `If ${sayCond(s.on, c)}`;
    case 'else': return 'Otherwise';
    case 'repeat': return `Repeat ${s.times === 1 ? 'once' : `${s.times} times`}${s.on ? `, or until ${sayCond(s.on, c)}` : ''}`;
    case 'group': return s.name || 'Group';
    case 'game': return STEPS[s.act]?.say(s, c) ?? 'A step of another game';
    case 'call': return `Run ${s.name || 'a group'} again${s.as === 'mirror' ? ', mirrored' : ''}${s.dx || s.dy ? `, moved by ${num(s.dx ?? 0)}, ${num(s.dy ?? 0)}` : ''}`;
    case 'toggle': return `Turn the ${TOGGLE_NAMES[s.q]} toggle ${{ R: 'red', B: 'blue', Y: 'yellow' }[s.color]}`;
    case 'fix': return s.at.kind === 'gps' ? 'Correct the position by GPS' : `Correct the position from the ${WALL_NAMES[s.wall ?? 'W']} wall`;
    case 'square': return `Square up ${{ forward: 'its front', back: 'its back', left: 'its left side', right: 'its right side' }[s.dir]} on a wall`;
    case 'lift': return `Lift to ${num(s.height)} in`;
    case 'claw': return s.closed ? 'Close the claw' : s.open === undefined ? 'Open the claw' : `Open the claw to ${s.open} in`;
    case 'wrist': return `Wrist to ${num(s.deg)}°`;
    case 'roller': return s.power ? `Roller at ${num(s.power)}%` : 'Stop the roller';
    case 'wait': return `Wait ${num(s.ms / 1000)} s`;
  }
}
export type Spot = Routine['start'];
/** A place of one alliance, as the other has it. The field of Override is the same after half a turn; in some games it is mirrored from side to side instead (src/games/registry.ts). */
export const turned = (p: Spot, game?: string): Spot => (MIRRORED.has(game ?? '') ? { x: -p.x || 0, y: p.y, heading: (360 - p.heading) % 360 } : { x: -p.x || 0, y: -p.y || 0, heading: (p.heading + 180) % 360 });
/** Routines are written for red. Blue runs the turned copy. */
export const forAlliance = (r: Routine, a: Alliance): Routine => { if (a === 'red') return r; const { vars: _, ...q } = r; return { ...q, start: turned(r.start, r.game), steps: r.steps.map(MIRRORED.has(r.game ?? '') ? sidedStep : turnedStep) }; };
/** The same step on a field that is mirrored from left to right. */
const sidedStep = (q: Step): Step => {
  const s = bare(q), head = (d: number) => (((360 - d) % 360) + 360) % 360, at = <P extends XY>(p: P): P => ({ ...p, x: -p.x || 0 });
  return withMarks(s.t === 'move' ? { ...at(s), ...(s.heading === undefined ? {} : { heading: head(s.heading) }) } : s.t === 'path' ? { ...at(s), ...(s.spin ? { spin: SWAP[s.spin] } : {}), ...(s.from ? { from: { ...at(s.from), heading: head(s.from.heading) } } : {}), ...(s.nudge ? { nudge: at(s.nudge) } : {}), points: s.points.map(at), ...(s.heading === undefined ? {} : { heading: head(s.heading) }) } : s.t === 'turn' ? { ...s, heading: head(s.heading), ...(s.at ? { at: at(s.at) } : {}), ...(s.way ? { way: SWAP[s.way] } : {}), ...(s.swing ? { swing: SWAP[s.swing] } : {}) } : s.t === 'call' ? moved(s, -(s.dx ?? 0) || 0, s.dy ?? 0) : s.t === 'wrist' && Math.abs(s.deg) < 179 ? { ...s, deg: -s.deg || 0 } : s.t === 'game' ? STEPS[s.act]?.other?.(s) ?? s : turnStep(s, 'side'), sidedStep);
};
const turnedStep = (q: Step): Step => { const s = bare(q); return withMarks(s.t === 'move' ? { ...s, x: -s.x, y: -s.y, heading: s.heading === undefined ? undefined : (s.heading + 180) % 360 } : s.t === 'path' ? { ...s, x: -s.x, y: -s.y, ...(s.from ? { from: turned(s.from) } : {}), ...(s.nudge ? { nudge: { x: -s.nudge.x || 0, y: -s.nudge.y || 0 } } : {}), points: s.points.map(p => ({ x: -p.x, y: -p.y })), heading: s.heading === undefined ? undefined : (s.heading + 180) % 360 } : s.t === 'turn' ? { ...s, heading: (s.heading + 180) % 360, ...(s.at ? { at: { x: -s.at.x || 0, y: -s.at.y || 0 } } : {}) } : s.t === 'call' ? moved(s, -(s.dx ?? 0) || 0, -(s.dy ?? 0) || 0) : s.t === 'game' ? STEPS[s.act]?.other?.(s) ?? s : turnStep(s, 'half'), turnedStep); };
/** Without the links to shared values, whose numbers a turned copy no longer has. */
const bare = (s: Step): Step => { if (!s.use) return s; const { use: _, ...q } = s; return q as Step; };
const withMarks = (s: Step, f: (q: Step) => Step): Step => ((s.t === 'move' || s.t === 'path') && s.marks ? { ...s, marks: s.marks.map(m => ({ ...m, do: f(m.do) as Quick })) } : s);
const moved = (s: Extract<Step, { t: 'call' }>, dx: number, dy: number): Step => { const { dx: _, dy: __, ...q } = s; return { ...q, ...(dx ? { dx } : {}), ...(dy ? { dy } : {}) }; };
const HALF_TURN: Record<Quadrant, Quadrant> = { W: 'E', E: 'W', S: 'N', N: 'S' }, DIAGONAL: Record<Quadrant, Quadrant> = { W: 'S', S: 'W', E: 'N', N: 'E' }, SIDES: Record<Quadrant, Quadrant> = { W: 'E', E: 'W', S: 'S', N: 'N' };
const SWAP = { left: 'right', right: 'left', forward: 'forward', back: 'back' } as const;
/** The steps with a condition, a toggle or a wall, for the turned (blue) or mirrored copy of a routine. */
function turnStep(s: Step, how: 'half' | 'mirror' | 'side'): Step {
  const to = how === 'half' ? HALF_TURN : how === 'side' ? SIDES : DIAGONAL; if (s.t === 'square') return how !== 'half' ? { ...s, dir: SWAP[s.dir] } : { ...s }; if (s.t === 'toggle') return { ...s, q: to[s.q], color: how === 'mirror' || s.color === 'Y' ? s.color : s.color === 'R' ? 'B' : 'R' }; if (s.t === 'fix') return { ...s, ...(s.wall ? { wall: to[s.wall] } : {}) };
  if ((s.t === 'until' || s.t === 'if' || s.t === 'seek' || s.t === 'repeat') && s.on) { const q = { ...s, on: turnCond(s.on, how) } as typeof s; if (q.t === 'seek' && how !== 'half') q.dir = SWAP[q.dir]; return q; } return { ...s };
}
/** Corners of a robot standing at `p`, in inches. */
function footprint(p: Spot, c: RobotConfig): XY[] { const o = outline(c), a = (p.heading * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a); return [[o.front, o.half], [o.front, -o.half], [o.tail, -o.half], [o.tail, o.half]].map(([f, l]) => ({ x: p.x + (f * s - l * k) / IN, y: p.y + (f * k + l * s) / IN })); }
/** Whether two robots would stand in each other. */
export function overlap(p: Spot, c: RobotConfig, q: Spot, d: RobotConfig): boolean {
  const A = footprint(p, c), B = footprint(q, d);
  return ![A, B].some(P => [0, 1].some(i => { const nx = P[i + 1].y - P[i].y, ny = P[i].x - P[i + 1].x, at = (r: XY[]) => r.map(v => v.x * nx + v.y * ny), a = at(A), b = at(B); return Math.max(...a) <= Math.min(...b) || Math.max(...b) <= Math.min(...a); }));
}
/** Why a red robot cannot begin a match here, or null. */
export function startProblem(p: Spot, c: RobotConfig): string | null {
  const f = footprint(p, c), o = outline(c), a = (p.heading * Math.PI) / 180, s = Math.sin(a), k = Math.cos(a);
  if (f.some(v => Math.max(Math.abs(v.x), Math.abs(v.y)) > HALF / IN + 0.5)) return 'it starts inside the field wall'; if (f.some(v => v.x + v.y > 0)) return "it starts across the Autonomous Line";
  const hit = GOALS.some(g => { const dx = g.x - p.x * IN, dy = g.y - p.y * IN, u = dx * s + dy * k, v = dy * s - dx * k; return Math.hypot(u - Math.max(o.tail, Math.min(o.front, u)), v - Math.max(-o.half, Math.min(o.half, v))) < 0.08; }); return hit ? 'it starts inside a goal' : null;
}
/** The same routine for the other half of the alliance's side. The field is symmetric across its diagonal, loaders aside. */
export const mirrored = (r: Routine): Routine => ({ ...r, start: { x: r.start.y, y: r.start.x, heading: flipped(r.start.heading) }, steps: r.steps.map(mirrorStep) });
const flipped = (d: number) => (((90 - d) % 360) + 360) % 360, MOVED = ['x', 'y', 'heading', 'at.x', 'at.y', 'deg', 'dx', 'dy', 'on.x', 'on.y', 'on.deg', 'on.v'];
/** One step for the other half of the side. Shared values for places are let go, those for speeds and the like stay. */
export function mirrorStep(k: Step): Step {
  const s = unlink(k, MOVED); return withMarks(s.t === 'move' ? { ...s, x: s.y, y: s.x, ...(s.heading === undefined ? {} : { heading: flipped(s.heading) }) } : s.t === 'path' ? { ...s, x: s.y, y: s.x, ...(s.spin ? { spin: SWAP[s.spin] } : {}), ...(s.from ? { from: { x: s.from.y, y: s.from.x, heading: flipped(s.from.heading) } } : {}), ...(s.nudge ? { nudge: { x: s.nudge.y, y: s.nudge.x } } : {}), points: s.points.map(p => ({ x: p.y, y: p.x })), ...(s.heading === undefined ? {} : { heading: flipped(s.heading) }) } : s.t === 'turn' ? { ...s, heading: flipped(s.heading), ...(s.at ? { at: { x: s.at.y, y: s.at.x } } : {}), ...(s.way ? { way: SWAP[s.way] } : {}), ...(s.swing ? { swing: SWAP[s.swing] } : {}) } : s.t === 'call' ? moved(s, s.dy ?? 0, s.dx ?? 0) : s.t === 'wrist' && Math.abs(s.deg) < 179 ? { ...s, deg: -s.deg || 0 } : turnStep(s, 'mirror'), mirrorStep);
}
/** A routine with its repeats, groups and calls written out one after the other. */
export const unroll = (r: Routine): Unrolled => writeOut(r, mirrorStep);
export const course = <P>(r: Routine, start: P, go: (p: P, s: Step, i: number) => P) => follow(r.steps, start, go, mirrorStep);
/** Leaves out the steps that are switched off, and tells every step that holds others how many are left. */
export const active = (steps: Step[]): Step[] => actives(steps, mirrorStep);
/** Where the robot has to stand to hold its claw over a spot. */
export function lineUp(c: RobotConfig, x: number, y: number, heading: number) {
  const k = hasClaw(c) ? -1 : mechsOf(c).findIndex(m => MECHS[m.type].holds), [fx, ly] = k < 0 ? [outline(c).gripX, 0] : holdPoint(c, k), g = fx / IN, l = ly / IN, a = (heading * Math.PI) / 180;
  return { x: +(x - g * Math.sin(a) + l * Math.cos(a)).toFixed(2), y: +(y - g * Math.cos(a) - l * Math.sin(a)).toFixed(2), heading };
}
/** Steps that cannot do what they say, found without running anything. */
export function checkRoutine(r: Routine, c: RobotConfig): { i: number; text: string }[] {
  const out: { i: number; text: string }[] = [], top = liftKin(c).topIn, rest = idle(r.steps), called = new Set(r.steps.flatMap(s => (s.t === 'call' && !s.off ? [s.name] : []))); let busy = false; if (unroll(r).cut) { const i = r.steps.findIndex(s => s.t === 'repeat' && !s.off); out.push({ i: Math.max(0, i), text: `with every repeat written out this routine has more than ${LONGEST} steps` }); }
  r.steps.forEach((s, i) => {
    if (s.off || (rest[i] && !r.steps.some((g, j) => g.t === 'group' && called.has(g.name) && j < i && i <= j + under(r.steps, j)))) return; const bad = (text: string) => out.push({ i, text });
    if ((s.t === 'move' || s.t === 'path') && s.marks) for (const m of s.marks) for (const q of checkRoutine({ name: '', start: r.start, steps: [m.do] }, c)) bad(`${say(m.do, c).replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}, at ${num(m.at)}% of the way: ${q.text}`);
    if (s.t === 'turn' && s.swing && holonomic(c)) bad('this drivetrain cannot keep one side still, so it turns on the spot');
    if (s.t === 'else' && !follows(r.steps, i)) bad('it has to come right after the steps of an "if"'); if (s.t === 'repeat' && s.on) { const inside = r.steps.slice(i + 1, i + 1 + under(r.steps, i)).some(q => q.t === 'call' || ('wait' in q && q.wait === false)), why = condProblem(s.on, c, busy || inside, top); if (why) bad(why); }
    if (s.t === 'group' && r.steps.findIndex(q => q.t === 'group' && q.name === s.name) < i) bad('another group already has this name'); if ((s.t === 'group' || s.t === 'repeat' || s.t === 'else') && !under(r.steps, i)) bad('there are no steps in it yet');
    if (s.t === 'call') { const g = groupAt(r.steps, s.name); if (g < 0) bad(s.name ? `there is no group called ${s.name}` : 'choose the group to run'); else if (i > g && i <= g + under(r.steps, g)) bad('a group cannot run itself'); }
    if (s.t === 'lift') { if (c.lift.type === 'none' || !c.lift.motors.length) bad('this robot has no powered lift'); else if (s.height > top + 0.05) bad(`the lift only reaches ${top.toFixed(1)} in`); }
    if (s.t === 'claw' && !hasClaw(c)) bad('this robot has no claw'); else if (s.t === 'claw' && !s.closed && s.open !== undefined && c.claw.drive !== 'motor') bad(`a ${c.claw.drive === 'ratchet' ? 'ratchet' : 'piston'} claw only opens all the way. Choose the motor claw on the Robots page`);
    if (s.t === 'mech') { const m = mechsOf(c).find(q => q.id === s.id); if (!m) bad('the mechanism it works is no longer on this robot'); else if (!mechActs(m).includes(s.act)) bad(s.act === 'turn' ? `the ${m.name} cannot turn` : s.act === 'spread' ? `the ${m.name} has no piston that opens it` : `the ${m.name} cannot do that`); }
    if (s.t === 'game') { const k = STEPS[s.act], why = k ? k.problem?.(s, c) : 'this step belongs to another game'; if (why) bad(why); }
    if (s.t === 'wrist' && !c.wrist.on) bad('this robot has no wrist'); if (s.t === 'roller' && !c.roller.on) bad('this robot has no toggle roller');
    if (s.t === 'until' && !s.on && !busy) bad('no drive is running. Turn on "Start the next steps while driving" in the drive before it');
    if ((s.t === 'until' || s.t === 'if' || s.t === 'seek') && s.on) {
      const why = condProblem(s.on, c, busy || s.t === 'seek', top); if (why) bad(why); if (s.t === 'seek' && leaves(s.on).some(k => k.c === 'left' || k.c === 'arrived')) bad('this drive has no end of its own to wait for'); const on = s.on; if (s.t === 'seek' && on.c === 'driven' && on.inches > (s.most ?? SEEK)) bad(`it stops after ${num(s.most ?? SEEK)} in, before the condition can be true`);
      if (s.t === 'until' && (on.c === 'near' || on.c === 'heading') && !busy) bad('the robot is not moving here, so this will not change. Turn on "Start the next steps while driving" in the drive before it');
    }
    if (s.t === 'seek' && !holonomic(c) && (s.dir === 'left' || s.dir === 'right')) bad('this drivetrain cannot slide sideways');
    if (s.t === 'if') { const mine = r.steps.slice(i + 1, i + 1 + s.n); if (!mine.length) bad('there are no steps in it yet'); else if (mine.length < s.n) bad(`only ${mine.length} ${mine.length === 1 ? 'step follows' : 'steps follow'} it`); }
    if (s.t === 'toggle' && !turnerOf(c)) bad(mechsOf(c).some(m => m.type === 'toggle') ? 'the toggle roller is on a side this drivetrain cannot push with' : 'this robot has no toggle roller');
    if (s.t === 'square') { const e = flank(c, s.dir); if (typeof e === 'string') bad(e); }
    if (s.t === 'fix') { const k = sensorAt(c, s.at); if (!k) bad(`the sensor it reads is no longer on this robot`); else if (k.kind !== 'gps' && k.kind !== 'distance' && k.kind !== 'ultrasonic') bad('this sensor cannot tell where the robot is'); }
    if (s.t === 'path' && s.mode === 'swing' && !driftProblem(c)) { const o = s.speed !== undefined && s.speed < 0.3; if (o) bad('it is too slow to slide at this speed. Use at least 30%'); }
    if (s.t === 'path' && (s.mode === 'drift' || s.mode === 'swing') && driftProblem(c)) bad(driftProblem(c) === 'wheels' ? 'drifting needs a tank drive, so this runs as a motion profile' : driftProblem(c) === 'scrub' ? 'traction wheels at both ends keep this robot from sliding, so this runs as a motion profile' : 'drifting needs a sideways tracking wheel, so this runs as a motion profile');
    if (s.t === 'move' || s.t === 'path') busy = s.wait === false; if (s.t === 'turn' || s.t === 'seek' || s.t === 'toggle' || s.t === 'square' || (s.t === 'until' && s.on?.c === 'arrived')) busy = false;
  });
  return out;
}

// ---------- what a routine is going to do ----------
/** What a routine uses, and roughly where its robot is over time. */
export interface Targets { /** ids of the goals it scores on */ goals: number[]; toggles: Quadrant[]; /** where its drives end */ points: XY[]; /** inches, and seconds from the start. In order of time */ path: { x: number; y: number; t: number }[] }
/** Reads a routine without running it, so that others can keep out of its way. Give it the routine as it will be driven: `forAlliance` for blue. Waits for a sensor are counted as half of what they may take. */
export function targets(r: Routine, cfg: RobotConfig): Targets {
  const goals = new Set<number>(), toggles = new Set<Quadrant>(), points: XY[] = [], path: Targets['path'] = [], holo = holonomic(cfg), T = turnerOf(cfg), top = Math.max(5, topSpeed(cfg) * 0.85), acc = 90 * Math.min(1, cfg.drive.mu), kin = liftKin(cfg), k = hasClaw(cfg) ? -1 : mechsOf(cfg).findIndex(m => MECHS[m.type].holds), grip = k < 0 ? [outline(cfg).gripX / IN, 0] : holdPoint(cfg, k).map(v => v / IN);
  let at: Spot = { ...r.start }, t = 0, lift = 0, free = 0; const put = (x: number, y: number, when: number) => { if ([x, y, when].every(Number.isFinite)) path.push({ x, y, t: when }); }; put(at.x, at.y, 0);
  /** Seconds for a straight drive. */ const secs = (d: number, v: number) => (d <= (v * v) / acc ? 2 * Math.sqrt(d / acc) : d / v + v / acc), spin = (deg: number) => Math.min(1.2, 0.15 + Math.abs(wrap(deg)) / 260);
  /** Adds a drive that begins now. Steps after it can run beside it, but the next drive waits. */
  const go = (x: number, y: number, heading: number, v: number, wait: boolean) => { const d = Math.hypot(x - at.x, y - at.y), t0 = Math.max(t, free), to = (Math.atan2(x - at.x, y - at.y) * 180) / Math.PI, off = Math.min(Math.abs(wrap(to - at.heading)), Math.abs(wrap(to + 180 - at.heading))), wheel = holo || d < 2 ? 0 : spin(off), sec = secs(d, v) + 0.1, n = Math.max(1, Math.ceil(d / 8)); put(at.x, at.y, t0 + wheel); for (let i = 1; i <= n; i++) put(at.x + ((x - at.x) * i) / n, at.y + ((y - at.y) * i) / n, t0 + wheel + (sec * i) / n); const turnsAfter = holo ? 0 : spin(heading - at.heading) * 0.5; free = t0 + wheel + sec + turnsAfter; at = { x, y, heading }; if (wait) t = free; };
  const scored = () => { const h = (at.heading * Math.PI) / 180, gx = at.x + grip[0] * Math.sin(h) - (grip[1] ?? 0) * Math.cos(h), gy = at.y + grip[0] * Math.cos(h) + (grip[1] ?? 0) * Math.sin(h), g = GOALS.map(q => ({ id: q.id, d: Math.hypot(q.x / IN - gx, q.y / IN - gy) })).sort((a, b) => a.d - b.d)[0]; if (g.d < 7) goals.add(g.id); };
  for (const s of unroll(r).steps) {
    if (s.off) continue;
    if (s.t === 'move') { const to = (Math.atan2(s.x - at.x, s.y - at.y) * 180) / Math.PI, h = s.heading ?? (holo ? at.heading : s.dir === 'back' ? to + 180 : to); go(s.x, s.y, h, top * (s.speed ?? 1), s.wait !== false); if (s.slow) { const more = (Math.min(s.slow.inches, 40) / top) * Math.max(0, 1 / s.slow.speed - 1 / (s.speed ?? 1)); free += more; if (s.wait !== false) t = free; } points.push({ x: s.x, y: s.y }); }
    else if (s.t === 'path') { const p = planPath(cfg, at, s).nodes, end = p.at(-1), t0 = Math.max(t, free); if (!end) continue; p.forEach((q, i) => { if (i % 12 === 0 || i === p.length - 1) put(q.x, q.y, t0 + q.t); }); at = { x: s.x, y: s.y, heading: s.heading ?? end.head }; free = t0 + end.t + 0.1; if (s.wait !== false) t = free; points.push({ x: s.x, y: s.y }); }
    else if (s.t === 'turn') { const h = s.at ? (Math.atan2(s.at.x - at.x, s.at.y - at.y) * 180) / Math.PI + (s.tail ? 180 : 0) : s.heading, by = Math.abs(wrap(h - at.heading)); t = Math.max(t, free) + spin(by) + (s.way && (wrap(h - at.heading) > 0) !== (s.way === 'right') ? (360 - 2 * by) / 260 : 0); free = t; at = { ...at, heading: h }; }
    else if (s.t === 'seek') { const a = ((at.heading + { forward: 0, right: 90, back: 180, left: -90 }[s.dir]) * Math.PI) / 180, d = s.on.c === 'driven' ? s.on.inches : (s.most ?? SEEK) / 2, lim = (v: number) => Math.max(-64, Math.min(64, v)); go(lim(at.x + d * Math.sin(a)), lim(at.y + d * Math.cos(a)), at.heading, top * (s.speed ?? SEEK_SPEED), true); points.push({ x: at.x, y: at.y }); }
    else if (s.t === 'toggle') { toggles.add(s.q); if (T) { const p = besideToggle(cfg, T, s.q, at), out = holo ? 2 : 5; go(p.x + p.nx * out, p.y + p.ny * out, p.heading, top, true); points.push({ x: p.x, y: p.y }); put(p.x, p.y, t + 0.3); t += 1; put(p.x, p.y, t); t += 0.4; free = t; at = { x: p.x + p.nx * out, y: p.y + p.ny * out, heading: p.heading }; put(at.x, at.y, t); } }
    else if (s.t === 'square') { const e = flank(cfg, s.dir), { wall } = wallOf(at.heading, s.dir), a = (WALL_AT[wall] * Math.PI) / 180, nx = Math.round(Math.sin(a)), ny = Math.round(Math.cos(a)), d = typeof e === 'string' ? 0 : Math.max(0, HALF / IN - e - at.x * nx - at.y * ny); go(at.x + d * nx, at.y + d * ny, WALL_AT[wall] - WAYS[s.dir], top * 0.6, true); t += 0.3; free = t; points.push({ x: at.x, y: at.y }); }
    else if (s.t === 'until') { const q = s.on, going = Math.max(0, free - t); t += !q ? Math.min(going, going * 0.5) : q.c === 'time' ? Math.max(0, q.s - t) : q.c === 'arrived' ? going : needsDrive(q) ? going * 0.5 : (s.timeout ?? WAIT) / 2; }
    else if (s.t === 'lift') { const h = Math.min(s.height, kin.topIn); if (s.wait !== false) t += 0.1 + Math.abs(h - lift) / 30; lift = h; } else if (s.t === 'wait') t += s.ms / 1000; else if (s.t === 'wrist') t += s.wait === false ? 0 : 0.5; else if (s.t === 'fix') t += 0.2;
    else if (s.t === 'game') { const k = STEPS[s.act], p = k?.goes?.(at, s, cfg); if (p) { go(p.x, p.y, p.heading, top * 0.7, true); points.push({ x: p.x, y: p.y }); } t += k ? k.usual ?? 1 : 0; free = Math.max(t, free); }
    else if (s.t === 'claw') { t += 0.25; if (!s.closed) scored(); } else if (s.t === 'mech') { if (s.wait !== false && s.act !== 'run') t += 0.25; if ((s.act === 'run' && s.v < 0) || (s.act === 'grip' && !s.v) || (s.act === 'spread' && s.v)) scored(); }
    else if (s.t === 'roller' && s.power && T) for (const q of QUADS) { const p = besideToggle(cfg, T, q, at); if (Math.hypot(p.x - at.x, p.y - at.y) < 4) toggles.add(q); }
  }
  put(at.x, at.y, Math.max(t, free)); path.sort((a, b) => a.t - b.t); return { goals: [...goals], toggles: [...toggles], points: points.filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)), path };
}

// ---------- changing the list of steps ----------
/** How many "if" steps each step belongs to. */
export const depths = (steps: Step[]) => steps.map((_, i) => steps.reduce((n, _q, j) => n + (j < i && i <= j + under(steps, j) ? 1 : 0), 0));
export function insertStep(steps: Step[], at: number, ...add: Step[]) { steps.forEach((s, j) => { if (isHead(s) && at > j) { const n = under(steps, j); if (at <= j + n) s.n = n + add.length; } }); steps.splice(at, 0, ...add); }
export function removeStep(steps: Step[], i: number, count = 1): Step[] { steps.forEach((s, j) => { if (isHead(s) && j < i && i <= j + under(steps, j)) s.n = Math.max(0, under(steps, j) - count); }); return steps.splice(i, count); }
/** Moves a step to another place in the list. An "if" takes its steps along. Returns where it ended up. */
export function moveStep(steps: Step[], from: number, to: number): number { const len = 1 + under(steps, from); if (to >= from && to < from + len) return from; const own = steps[from], n = len - 1, stay = steps.flatMap((s, j) => { const k = under(steps, j); return isHead(s) && j < from && j < to && from <= j + k && to <= j + k ? [{ s, k }] : []; }), part = removeStep(steps, from, len), at = to > from ? to - len + 1 : to; if (isHead(own)) own.n = n; insertStep(steps, at, ...part); for (const { s, k } of stay) s.n = k; return at; }
/** Repairs a saved routine: numbers that are none, and steps of a kind this version does not know. Null when nothing can be saved. */
export function mend(v: unknown): Routine | null {
  const o = v as Partial<Routine> | null, ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x), nr = (x: unknown, d: number, lo = -1e4, hi = 1e4) => (ok(x) ? Math.max(lo, Math.min(hi, x)) : d); if (!o || typeof o !== 'object' || !Array.isArray(o.steps)) return null;
  const xy = (p: { x: number; y: number }) => { p.x = nr(p.x, 0, -72, 72); p.y = nr(p.y, 0, -72, 72); }, cond = (q: Cond | undefined, deep = 0): boolean => {
    if (!q || typeof q !== 'object') return false; switch (q.c) { case 'driven': case 'left': q.inches = nr(q.inches, 12, 0, 200); return true; case 'arrived': return true; case 'time': q.s = nr(q.s, 1, 0, 60); return true; case 'near': xy(q); q.inches = nr(q.inches, 6, 0.5, 72); return true; case 'heading': q.deg = nr(q.deg, 0); if (q.within !== undefined) q.within = nr(q.within, WITHIN, 1, 90); return true;
      case 'lift': q.inches = nr(q.inches, 6, 0, 40); if (q.cmp !== 'lt') q.cmp = 'gt'; return true; case 'sensor': if (!q.at || typeof q.at !== 'object' || !Object.hasOwn(SENSORS, q.at.kind) || !['lt', 'gt', 'yes', 'no'].includes(q.cmp) || typeof q.read !== 'string') return false; if (q.cmp === 'lt' || q.cmp === 'gt') q.v = nr(q.v, 0, -36000, 36000); return true; case 'all': case 'any': case 'not': if (!Array.isArray(q.of) || deep > 2) return false; q.of = q.of.slice(0, JOIN).filter(k => cond(k, deep + 1)); return q.of.length > 0; } return false; };
  const s0 = (o.start && typeof o.start === 'object' ? o.start : { x: -60, y: -6, heading: 90 }) as Spot; xy(s0); s0.heading = nr(s0.heading, 90);
  const extras = (s: Extract<Step, { t: 'move' | 'path' }>) => {
    if (s.slow !== undefined) { if (s.slow && ok(s.slow.inches) && ok(s.slow.speed)) s.slow = { inches: nr(s.slow.inches, 6, 0.5, 60), speed: nr(s.slow.speed, 0.4, 0.05, 1) }; else delete s.slow; }
    if (s.marks !== undefined) { s.marks = (Array.isArray(s.marks) ? s.marks : []).filter(m => m && QUICK.includes(m.do?.t) && fine(m.do)).slice(0, MARKS).map(m => ({ at: nr(m.at, 50, 0, 100), do: m.do })); if (!s.marks.length) delete s.marks; }
  }, fine = (s: Step): boolean => {
    if (!s || typeof s !== 'object') return false; if (s.use !== undefined && (!s.use || typeof s.use !== 'object' || Object.values(s.use).some(n => typeof n !== 'string'))) delete s.use; const lim = (x: { timeout?: number; speed?: number }) => { if (x.timeout !== undefined) { if (ok(x.timeout)) x.timeout = nr(x.timeout, 3, 0.1, 30); else delete x.timeout; } if (x.speed !== undefined) { if (ok(x.speed)) x.speed = nr(x.speed, 1, 0.05, 1); else delete x.speed; } };
    switch (s.t) {
      case 'move': xy(s); lim(s); extras(s); if (s.heading !== undefined && !ok(s.heading)) delete s.heading; return true; case 'path': if (!['pursuit', 'profile', 'drift', 'swing'].includes(s.mode)) s.mode = 'profile'; if (s.spin !== 'left' && s.spin !== 'right') delete s.spin; if (s.firm !== true) delete s.firm; if (s.from !== undefined && !(s.from && ok(s.from.x) && ok(s.from.y) && ok(s.from.heading))) delete s.from; if (s.nudge !== undefined) { if (s.nudge && ok(s.nudge.x) && ok(s.nudge.y)) s.nudge = { x: nr(s.nudge.x, 0, -4, 4), y: nr(s.nudge.y, 0, -4, 4) }; else delete s.nudge; } for (const k of ['leave', 'arrive'] as const) if (s[k] !== undefined) { if (ok(s[k])) s[k] = nr(s[k], 0, -12, 12); else delete s[k]; } if (!Array.isArray(s.points)) s.points = []; s.points = s.points.filter(p => p && ok(p.x) && ok(p.y)); xy(s); lim(s); extras(s); if (s.heading !== undefined && !ok(s.heading)) delete s.heading; return true;
      case 'turn': s.heading = nr(s.heading, 0); lim(s); if (s.at !== undefined) { if (s.at && typeof s.at === 'object') xy(s.at); else delete s.at; } if (s.tail !== true) delete s.tail; for (const k of ['way', 'swing'] as const) if (s[k] !== 'left' && s[k] !== 'right') delete s[k]; return true;
      case 'else': s.n = Math.round(nr(s.n, 0, 0, 120)); return true; case 'repeat': s.n = Math.round(nr(s.n, 0, 0, 120)); s.times = Math.round(nr(s.times, 2, 1, 50)); if (s.on !== undefined && !cond(s.on)) delete s.on; return true;
      case 'group': s.n = Math.round(nr(s.n, 0, 0, 120)); s.name = typeof s.name === 'string' ? s.name.slice(0, 40) : 'Group'; if (s.fold !== true) delete s.fold; return true;
      case 'call': if (typeof s.name !== 'string') return false; s.name = s.name.slice(0, 40); if (s.as !== 'mirror') delete s.as; for (const k of ['dx', 'dy'] as const) if (!ok(s[k]) || !s[k]) delete s[k]; else s[k] = nr(s[k], 0, -140, 140); return true; case 'until': lim(s); if (s.on) return cond(s.on); s.inches = nr(s.inches, 12, 0, 200); return true; case 'seek': lim(s); if (!['forward', 'back', 'left', 'right'].includes(s.dir)) s.dir = 'forward'; if (s.most !== undefined) s.most = nr(s.most, SEEK, 1, 140); return cond(s.on); case 'if': s.n = Math.round(nr(s.n, 1, 0, 120)); return cond(s.on);
      case 'toggle': lim(s); return QUADS.includes(s.q) && ['R', 'B', 'Y'].includes(s.color); case 'square': lim(s); if (!['forward', 'back', 'left', 'right'].includes(s.dir)) s.dir = 'back'; return true; case 'fix': return !!s.at && typeof s.at === 'object' && Object.hasOwn(SENSORS, s.at.kind) && (s.wall === undefined || QUADS.includes(s.wall));
      case 'lift': s.height = nr(s.height, 0, 0, 40); return true; case 'wrist': s.deg = nr(s.deg, 0, -185, 185); return true; case 'roller': s.power = nr(s.power, 0, -100, 100); return true; case 'mech': s.v = nr(s.v, 0, -100, 100); return ok(s.id); case 'game': if (typeof s.act !== 'string') return false; s.set = Object.fromEntries(Object.entries(s.set && typeof s.set === 'object' ? s.set : {}).filter(([, v]) => ok(v) || typeof v === 'string' || typeof v === 'boolean').slice(0, 12)); return true; case 'wait': s.ms = nr(s.ms, 250, 0, 60000); return true; case 'claw': s.closed = !!s.closed; if (s.open !== undefined) { if (ok(s.open) && !s.closed && s.open < CLAW_WIDE) s.open = nr(s.open, CLAW_WIDE, CLAW_LEAST, CLAW_WIDE); else delete s.open; } return true;
    } return false;
  };
  // A step that cannot be saved must not leave the ones around it counting others in.
  const all = o.steps as Step[], good = all.map(s => fine(s)); all.forEach((s, j) => { if (s && good[j] && isHead(s)) { const lost = good.slice(j + 1, j + 1 + s.n).filter(g => !g).length; if (lost) s.n -= lost; } });
  const vars = Array.isArray(o.vars) ? o.vars.filter((v, i, l) => v && typeof v.name === 'string' && v.name && ok(v.value) && l.findIndex(q => q?.name === v.name) === i).slice(0, 40).map(v => ({ name: v.name.slice(0, 30), value: v.value })) : [], out: Routine = { name: typeof o.name === 'string' && o.name ? o.name : 'Routine', start: s0, steps: all.filter((_, j) => good[j]), ...(vars.length ? { vars } : {}), ...(typeof o.game === 'string' && o.game !== 'override' ? { game: o.game } : {}) };
  if (out.steps.some(s => s.use)) share(out); return out;
}
