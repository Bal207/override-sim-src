// Everything that arrives from another player's page is checked here before the rest of the server sees it.
import { LEVELS, type Level } from '../../src/core/ai.ts';
import { LOADERS } from '../../src/core/field.ts';
import { CLAW_LEAST, CLAW_WIDE, DEFAULT_ROBOT, SENSORS, problems, type DriveGroup, type MotorDef, type RobotConfig, type Sensor, type SensorKind, type WheelDef } from '../../src/core/robot.ts';
import { cleanMech, type Mechanism } from '../../src/core/mechs.ts';
import { MARKS, QUICK, unroll, type Mark, type Routine, type Step } from '../../src/core/routine.ts';
import { COND_KINDS, JOIN, type Cond, type SensorRef } from '../../src/core/conds.ts';
import { STEPS } from '../../src/games/registry.ts';
import type { StepField } from '../../src/games/game.ts';
import { GAMES } from '../../src/games/index.ts';
import { ROUTINE, SENSOR, tooLong, tooManySensors, type Plan, type ToServer } from '../../src/net/messages.ts';

export class Refused extends Error {}
type Raw = Record<string, unknown>;
const obj = (v: unknown, what: string): Raw => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Refused(`${what} is missing`); return v as Raw; };
const num = (v: unknown, lo: number, hi: number, what: string): number => { if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw new Refused(`${what} must be between ${lo} and ${hi}`); return v; };
const whole = (v: unknown, lo: number, hi: number, what: string) => { const n = num(v, lo, hi, what); if (!Number.isInteger(n)) throw new Refused(`${what} must be a whole number`); return n; };
const one = <T>(v: unknown, of: readonly T[], what: string): T => { if (!of.includes(v as T)) throw new Refused(`${what} is not known`); return v as T; };
const list = (v: unknown, most: number, what: string): unknown[] => { if (!Array.isArray(v) || v.length > most) throw new Refused(`${what}: at most ${most}`); return v; };
/** A short single line of readable text. */
export const plain = (v: unknown, most: number) => (typeof v === 'string' ? v.slice(0, 200).normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim() : '').slice(0, most).trim();

const motor = (v: unknown, what: string): MotorDef => { const o = obj(v, what), p = whole(o.port, -21, 21, `${what}, port`); if (!p) throw new Refused(`${what} has no port`); return { port: p, cartridge: one(o.cartridge, [100, 200, 600] as const, `${what}, cartridge`), ...(o.half === true ? { half: true } : {}), ...(o.ratio === undefined ? {} : { ratio: num(o.ratio, 0.02, 20, `${what}, ratio`) }) }; };
const wheel = (v: unknown): WheelDef => { const o = obj(v, 'Wheel'); return { x: num(o.x, -9, 9, 'Wheel x'), y: num(o.y, -9, 9, 'Wheel y'), angle: num(o.angle, -360, 360, 'Wheel angle'), type: one(o.type, ['omni', 'traction', 'mecanum'] as const, 'Wheel type'), dia: num(o.dia, 1.5, 5, 'Wheel size'), ...(o.roller === undefined ? {} : { roller: one(o.roller, [45, -45] as const, 'Wheel rollers') }) }; };
/** Kind, port and place of a sensor, inside the limits of the Robot tab. */
function sensor(v: unknown): Sensor {
  const o = obj(v, 'Sensor'), kind = one(o.kind, Object.keys(SENSORS) as SensorKind[], 'Sensor type'), i = SENSORS[kind], what = i.name, smart = i.wire === 'smart', wire = (x: unknown) => one(x, [...'ABCDEFGH'], `${what}, 3-wire port`), reads = i.reads && one(o.reads ?? i.reads[0], i.reads, `${what}, what it measures`);
  return { kind, port: whole(o.port, smart ? 1 : 0, 21, `${what}, port`), ...(smart ? {} : { adi: wire(o.adi) }), ...(i.wire === 'pair' ? { adi2: wire(o.adi2) } : {}), on: one(o.on, ['base', 'carriage', 'wrist'] as const, `${what}, place`), x: num(o.x, -12, 12, `${what}, forward`), y: num(o.y, -12, 12, `${what}, left`), z: num(o.z, -10, 24, `${what}, up`), yaw: num(o.yaw, -360, 360, `${what}, direction`), pitch: num(o.pitch, -90, 90, `${what}, tilt`), ...(reads ? { reads } : {}), ...(reads === 'wheel' ? { dia: num(o.dia ?? 2, 1, 4.2, `${what}, wheel size`) } : {}) };
}
/** Rebuilds a robot from checked numbers only, so nothing unexpected gets through. CAD stays at home, and everybody's sensors
 * have the same errors. Friction and strength must be believable, and the robot has to be legal. */
export function cleanRobot(v: unknown): RobotConfig {
  const o = obj(v, 'The robot'), f = obj(o.frame, 'Frame'), d = obj(o.drive, 'Drive'), l = obj(o.lift, 'Lift'), w = obj(o.wrist, 'Wrist'), r = obj(o.roller, 'Roller'), c = obj(o.claw, 'Claw'); if (o.v !== 2) throw new Refused('This robot was saved by another version');
  const game = o.game === undefined ? undefined : one(o.game, GAME_IDS, 'Game');
  const groups = list(d.groups, 10, 'Drive groups').map((g, i): DriveGroup => { const q = obj(g, 'Drive group'); return { name: plain(q.name, 30) || `Group ${i + 1}`, ratio: num(q.ratio, 0.05, 10, 'Drive ratio'), motors: list(q.motors, 8, 'Motors in a group').map(m => motor(m, 'Drive motor')), wheels: list(q.wheels, 8, 'Wheels in a group').map(wheel) }; });
  if (groups.reduce((n, g) => n + g.wheels.length, 0) > 12) throw new Refused('At most 12 wheels');
  const mechs = list(o.mechs ?? [], 8, 'Mechanisms').map((m): Mechanism => { const q = cleanMech(m); if (!q) throw new Refused('A mechanism of this robot is not known here'); return q; }); if (new Set(mechs.map(q => q.id)).size < mechs.length) throw new Refused('Two mechanisms have the same number');
  const out: RobotConfig = {
    v: 2, name: plain(o.name, 40) || 'Robot', massKg: num(o.massKg, 3, 14, 'Weight in kg'), comHeightIn: num(o.comHeightIn, 1.5, 12, 'Height of the balance point'), frame: { lengthIn: num(f.lengthIn, 8, 18, 'Frame length'), widthIn: num(f.widthIn, 8, 18, 'Frame width'), ...(f.clearIn === undefined ? {} : { clearIn: num(f.clearIn, 0.2, 6, 'Ground clearance') }) },
    drive: { preset: one(d.preset, ['x', 'mecanum', 'tank4', 'tank6', 'tank8', 'h', 'kiwi', 'x6', 'custom'] as const, 'Drive type'), groups, mu: num(d.mu, 0.3, 1.1, 'Grip of omni wheels'), tractionMu: num(d.tractionMu, 0.3, 1.3, 'Grip of traction wheels'), rollingResistance: num(d.rollingResistance, 0.005, 0.3, 'Rolling resistance'), efficiency: num(d.efficiency, 0.3, 0.97, 'Drive efficiency') },
    lift: { type: one(l.type, ['none', 'elevator', 'cascade', 'arm', 'fourbar', 'sixbar', 'dr4b'] as const, 'Lift type'), motors: list(l.motors, 6, 'Lift motors').map(m => motor(m, 'Lift motor')), ratio: num(l.ratio, 0.02, 20, 'Lift ratio'), stageKg: num(l.stageKg, 0.1, 5, 'Lift weight'), assist: num(l.assist, 0, 1.5, 'Lift assist'), stages: num(l.stages, 1, 3, 'Lift stages'), spoolIn: num(l.spoolIn, 0.3, 6, 'Spool size'), travelIn: num(l.travelIn, 1, 40, 'Lift travel'), armIn: num(l.armIn, 5, 20, 'Arm length'), pivotXIn: num(l.pivotXIn, -9, 9, 'Arm pivot x'), pivotZIn: num(l.pivotZIn, 3, 24, 'Arm pivot height'), topDeg: num(l.topDeg, -20, 100, 'Arm angle') },
    wrist: { on: w.on === true, motor: motor(w.motor, 'Wrist motor'), ratio: num(w.ratio, 0.05, 10, 'Wrist ratio') }, roller: { on: r.on === true, motor: motor(r.motor, 'Roller motor'), mu: num(r.mu, 0.1, 1.5, 'Roller grip') },
    claw: { ...(c.on === false ? { on: false } : {}), drive: one(c.drive, ['piston', 'spring', 'motor', 'ratchet'] as const, 'Claw drive'), adi: one(c.adi, [...'ABCDEFGH'], 'Claw port'), motor: motor(c.motor, 'Claw motor'), forceN: num(c.forceN, 1, 60, 'Claw force'), mu: num(c.mu, 0.1, 1.5, 'Claw grip') },
    ...(mechs.length ? { mechs } : {}), sensors: list(o.sensors ?? [], SENSOR.all, 'Sensors').map(sensor), cad: [], hideBuiltin: false, noise: { ...DEFAULT_ROBOT.noise }, ...(game ? { game } : {}),
  };
  const bad = tooManySensors(out) ?? problems(out)[0]; if (bad) throw new Refused(bad.replace(/\.$/, '')); return out;
}
const level = (v: unknown): Level | null => (v === null || v === undefined ? null : one(v, LEVELS.map(l => l.id), 'Level')), size = (v: unknown) => one(v, [1, 2] as const, 'Match size'), LOADER = LOADERS.length - 1;
const GAME_IDS = GAMES.map(g => g.id);
const EDGE = 72, at = (v: unknown, what: string) => num(v, -EDGE, EDGE, what), turn = (v: unknown, what: string) => num(v, -3600, 3600, what);
/** Takes over the fields that are there, each through its own check. */
const some = (o: Raw, f: Record<string, (v: unknown) => unknown>) => Object.fromEntries(Object.entries(f).flatMap(([k, g]) => (o[k] === undefined || o[k] === null ? [] : [[k, g(o[k])]])));
const flag = (v: unknown) => v === true, HOW = { speed: (v: unknown) => num(v, 0.05, 1, 'Speed'), timeout: (v: unknown) => num(v, 0.1, 30, 'Time limit'), heading: (v: unknown) => turn(v, 'Heading'), wait: flag, dir: (v: unknown) => one(v, ['forward', 'back'] as const, 'Direction') };
const QUAD = (v: unknown, what: string) => one(v, ['W', 'S', 'E', 'N'] as const, what), SENSOR_KINDS = Object.keys(SENSORS) as SensorKind[];
const ref = (v: unknown): SensorRef => { const o = obj(v, 'Sensor'), kind = one(o.kind, SENSOR_KINDS, 'Sensor kind'); return { kind, port: whole(o.port, 0, 21, 'Sensor port'), ...(SENSORS[kind].wire === 'smart' ? {} : { adi: one(o.adi, [...'ABCDEFGH'], 'Sensor plug') }) }; };
/** What a step waits for, drives until or chooses by. */
function cond(v: unknown, deep = 0): Cond {
  const o = obj(v, 'Condition'), c = one(o.c, COND_KINDS, 'Condition'), far = () => num(o.inches, 0, 200, 'Distance');
  switch (c) {
    case 'all': case 'any': case 'not': { const l = list(o.of, JOIN, 'Joined conditions'); if (!l.length || deep > 2) throw new Refused('Joined conditions are not known here'); return { c, of: l.map(k => cond(k, deep + 1)) }; }
    case 'driven': case 'left': return { c, inches: far() }; case 'arrived': return { c }; case 'time': return { c, s: num(o.s, 0, 60, 'Time') }; case 'near': return { c, x: at(o.x, 'Condition x'), y: at(o.y, 'Condition y'), inches: far() };
    case 'heading': return { c, deg: turn(o.deg, 'Heading'), ...some(o, { within: x => num(x, 0.5, 180, 'Heading') }) }; case 'lift': return { c, cmp: one(o.cmp, ['lt', 'gt'] as const, 'Comparison'), inches: num(o.inches, 0, 40, 'Lift height') };
    case 'sensor': { const cmp = one(o.cmp, ['lt', 'gt', 'yes', 'no'] as const, 'Comparison'); if (typeof o.read !== 'string' || !/^[a-z]{1,12}$/.test(o.read)) throw new Refused('What the sensor reads is not known'); return { c, at: ref(o.at), read: o.read, cmp, ...(cmp === 'yes' || cmp === 'no' ? {} : { v: num(o.v, -36000, 36000, 'Sensor value') }) }; }
  }
}
const SIDE = (v: unknown) => one(v, ['left', 'right'] as const, 'Side'), INSIDE = (v: unknown) => whole(v, 0, ROUTINE.steps, 'Steps inside a step');
/** The slow end of a drive, and what it does on the way. */
const WAY = { slow: (v: unknown) => { const o = obj(v, 'Slow part'); return { inches: num(o.inches, 0.5, 60, 'Slow part'), speed: HOW.speed(o.speed) }; }, marks: (v: unknown) => list(v, MARKS, 'Things to do on the way').map((m): Mark => { const o = obj(m, 'Thing to do on the way'); one(obj(o.do, 'Thing to do on the way').t, QUICK, 'Thing to do on the way'); return { at: num(o.at, 0, 100, 'Place on the way'), do: step(o.do) as Mark['do'] }; }) };
function step(v: unknown): Step {
  const s = obj(v, 'Step'), t = s.t, spot = () => ({ x: at(s.x, 'Step x'), y: at(s.y, 'Step y') }), wait = some(s, { wait: flag });
  if (t === 'move') return { t, ...spot(), ...some(s, { ...HOW, ...WAY, through: flag }) };
  if (t === 'turn') return { t, heading: turn(s.heading, 'Heading'), ...some(s, { speed: HOW.speed, timeout: HOW.timeout, at: x => { const q = obj(x, 'Point to face'); return { x: at(q.x, 'Point x'), y: at(q.y, 'Point y') }; }, tail: flag, way: SIDE, swing: SIDE }) };
  if (t === 'path') return { t, mode: one(s.mode, ['pursuit', 'profile', 'drift', 'swing'] as const, 'Path type'), points: list(s.points, ROUTINE.points, 'Points on a path').map(p => { const q = obj(p, 'Point'); return { x: at(q.x, 'Point x'), y: at(q.y, 'Point y') }; }), ...spot(), ...some(s, { ...HOW, ...WAY, accel: x => num(x, 5, 2000, 'Acceleration'), look: x => num(x, 3, 36, 'Look ahead'), slip: x => num(x, 0, 80, 'Drift angle'), spin: x => one(x, ['left', 'right'] as const, 'Spin'), leave: x => num(x, -12, 12, 'Straight part'), arrive: x => num(x, -12, 12, 'Straight part'), firm: flag, from: x => { const q = obj(x, 'Start of a swing'); return { x: at(q.x, 'Start x'), y: at(q.y, 'Start y'), heading: turn(q.heading, 'Start heading') }; }, nudge: x => { const q = obj(x, 'Slip correction'); return { x: num(q.x, -4, 4, 'Slip correction'), y: num(q.y, -4, 4, 'Slip correction') }; } }) };
  if (t === 'until') return s.on === undefined ? { t, inches: num(s.inches, 0, 200, 'Distance') } : { t, on: cond(s.on), ...some(s, { timeout: HOW.timeout, stop: flag }) };
  if (t === 'seek') return { t, dir: one(s.dir, ['forward', 'back', 'left', 'right'] as const, 'Direction'), on: cond(s.on), ...some(s, { speed: HOW.speed, timeout: HOW.timeout, most: x => num(x, 1, 140, 'Distance'), stop: flag }) };
  if (t === 'if') return { t, on: cond(s.on), n: whole(s.n, 0, ROUTINE.steps, 'Steps of an "if"') };
  if (t === 'else') return { t, n: INSIDE(s.n) };
  if (t === 'repeat') return { t, times: whole(s.times, 1, 50, 'Repeats'), n: INSIDE(s.n), ...some(s, { on: x => cond(x) }) };
  if (t === 'group') return { t, name: plain(s.name, 40), n: INSIDE(s.n) };
  if (t === 'call') return { t, name: plain(s.name, 40), ...some(s, { as: x => one(x, ['mirror'] as const, 'Copy'), dx: x => num(x, -140, 140, 'Distance moved'), dy: x => num(x, -140, 140, 'Distance moved') }) };
  if (t === 'toggle') return { t, q: QUAD(s.q, 'Toggle'), color: one(s.color, ['R', 'B', 'Y'] as const, 'Colour'), ...some(s, { timeout: HOW.timeout }) };
  if (t === 'fix') return { t, at: ref(s.at), ...wait, ...some(s, { wall: x => QUAD(x, 'Wall') }) };
  if (t === 'square') return { t, dir: one(s.dir, ['forward', 'back', 'left', 'right'] as const, 'Direction'), ...some(s, { timeout: HOW.timeout }) };
  if (t === 'lift') return { t, height: num(s.height, 0, 40, 'Lift height'), ...wait };
  if (t === 'claw') return { t, closed: s.closed === true, ...some(s, { open: x => num(x, CLAW_LEAST, CLAW_WIDE, 'Claw opening') }), ...wait };
  if (t === 'wrist') return { t, deg: num(s.deg, -185, 185, 'Wrist angle'), ...wait };
  if (t === 'roller') return { t, power: num(s.power, -100, 100, 'Roller power') };
  if (t === 'mech') return { t, id: whole(s.id, 0, 1e6, 'Mechanism'), act: one(s.act, ['run', 'grip', 'turn', 'spread'] as const, 'Mechanism action'), v: num(s.v, -100, 100, 'Mechanism power'), ...wait };
  if (t === 'wait') return { t, ms: num(s.ms, 0, 60000, 'Wait') };
  if (t === 'game') return gameStep(s);
  throw new Refused('A step of this routine is not known here');
}
/** A step that only one game has, with its numbers checked against what that game says they are. */
const gameField = (f: StepField, v: unknown): number | string | boolean => {
  if (f.options) { if (!f.options.some(o => o[0] === String(v))) throw new Refused(`${f.label} is not a choice`); return v as string | number; }
  if (typeof v !== typeof f.def || (typeof v === 'number' && (f.lo !== undefined && v < f.lo || f.hi !== undefined && v > f.hi))) throw new Refused(`${f.label} is out of range`);
  return v as number | string | boolean;
};
const gameStep = (s: Raw): Step => {
  const k = STEPS[s.act as string]; if (!k) throw new Refused('A step of another game is not known');
  const set = obj(s.set ?? {}, 'Set of a game step'); const out: Record<string, number | string | boolean> = {};
  for (const key of Object.keys(set)) if (!k.fields.some(f => f.key === key)) throw new Refused(`Unknown field of a game step: ${key}`);
  for (const f of k.fields) if (f.key in set) out[f.key] = gameField(f, set[f.key]);
  return { t: 'game', act: s.act as string, set: out };
};
/** How often the repeats ask to go round, all in all. Counted beforehand: repeats inside repeats with nothing in them come to billions of turns and not one step. */
const rounds = (steps: Step[]) => steps.reduce((sum, s, i) => (s.t === 'repeat' ? sum + steps.reduce((n, q, j) => (q.t === 'repeat' && j <= i && i <= j + q.n ? n * q.times : n), 1) : sum), 0);
/** Rebuilds a routine from checked numbers only, like a robot. */
export function cleanRoutine(v: unknown): Routine {
  const o = obj(v, 'The routine'), p = obj(o.start, 'Start of the routine'), game = o.game === undefined ? undefined : one(o.game, GAME_IDS, 'Game'), r: Routine = { name: plain(o.name, 40) || 'Routine', start: { x: at(p.x, 'Start x'), y: at(p.y, 'Start y'), heading: turn(p.heading, 'Start heading') }, steps: list(o.steps, ROUTINE.steps, 'Steps').map(step) };
  if (game) r.game = game;
  if (tooLong(r) || rounds(r.steps) > 5000 || unroll(r).cut) throw new Refused('This routine is too long for an online match'); return r;
}
const plan = (v: unknown): Plan => { if (v === undefined || v === null) return { by: 'computer' }; const o = obj(v, 'Plan'), by = one(o.by, ['computer', 'still', 'routine'] as const, 'Plan'); return by === 'routine' ? { by, routine: cleanRoutine(o.routine) } : { by }; };
/** Turns the text of a message into a message, or throws `Refused`. */
export function parse(text: string): ToServer {
  let v: unknown; try { v = JSON.parse(text); } catch { throw new Refused('Not a message'); } const m = obj(v, 'Message');
  switch (m.t) {
    case 'hello': return { t: 'hello', v: whole(m.v, 0, 1e6, 'Version'), name: plain(m.name, 20), token: typeof m.token === 'string' && /^[0-9a-f]{32}$/.test(m.token) ? m.token : undefined, secret: typeof m.secret === 'string' ? m.secret.slice(0, 64) : undefined };
    case 'name': return { t: 'name', name: plain(m.name, 20) };
    case 'queue': case 'create': return { t: m.t, size: size(m.size), fill: level(m.fill), auton: m.auton === true, ...(m.game === undefined ? {} : { game: one(m.game, GAME_IDS, 'Game') }), robot: cleanRobot(m.robot) };
    case 'join': return { t: 'join', code: plain(m.code, 12).toUpperCase().replace(/[^A-Z]/g, ''), robot: cleanRobot(m.robot) };
    case 'side': return { t: 'side', side: one(m.side, ['red', 'blue'] as const, 'Side') };
    case 'size': return { t: 'size', size: size(m.size) };
    case 'fill': return { t: 'fill', fill: level(m.fill) };
    case 'auton': return { t: 'auton', on: m.on === true };
    case 'bot': return { t: 'bot', seat: whole(m.seat, 0, 3, 'Seat'), level: level(m.level) };
    case 'ready': return { t: 'ready', on: m.on === true, robot: cleanRobot(m.robot), plan: plan(m.plan) };
    case 'kick': return { t: 'kick', seat: whole(m.seat, 0, 3, 'Seat') };
    case 'game': return { t: 'game', game: one(m.game, GAME_IDS, 'Game') };
    case 'list': return { t: 'list', on: m.on === true };
    case 'bring': { const q = obj(m.q, 'Match load'); return { t: 'bring', q: { at: whole(q.at, 0, 7, 'Match load'), ...(q.item === undefined ? {} : { item: plain(q.item, 20) }) } }; }
    case 'leave': return { t: 'leave' };
    case 'pad': { const p = obj(m.pad, 'Controls'), a = list(p.axes, 4, 'Sticks'); if (a.length !== 4) throw new Refused('Sticks: four numbers'); const ax = a.map(x => Math.round(num(x, -128, 128, 'Stick'))) as [number, number, number, number]; return { t: 'pad', pad: { axes: ax, buttons: whole(p.buttons, 0, 4095, 'Buttons'), face: p.face === 'robot' ? 'robot' : typeof p.face === 'number' ? Math.round(num(p.face, -360, 720, 'Camera')) : null }, ...(m.n === undefined ? {} : { n: whole(m.n, 0, 1e9, 'Number'), hits: list(m.hits, 12, 'Presses').map(x => whole(x, 0, 1e9, 'Presses')) }) }; }
    case 'load': return { t: 'load', loader: whole(m.loader, 0, LOADER, 'Loader'), item: one(m.item, ['pin', 'cup', 'both'] as const, 'Match load'), color: one(m.color, ['any', 'R', 'B', 'Y'] as const, 'Colour'), flip: m.flip === true, grayUp: m.grayUp === true };
    case 'sleeve': return { t: 'sleeve', loader: whole(m.loader, 0, LOADER, 'Loader'), up: m.up === true };
    case 'got': return { t: 'got', n: whole(m.n, 0, 1e9, 'Frames') };
    case 'ping': return { t: 'ping', at: num(m.at, 0, 1e15, 'Time') };
  }
  throw new Refused('Unknown message');
}
