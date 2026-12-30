// What a Push Back robot does over and over: empty a loader, push its blocks into a goal, park. Written once, for the steps of
// a routine and for tests. It steers by where the robot believes it is and by feeling that it stands against something.
import { HALF, IN, type Alliance } from '../../core/field.ts';
import { outline, type RobotConfig } from '../../core/robot.ts';
import { driveRobot, topSpeed, wrap, type Spot, type Step } from '../../core/routine.ts';
import type { RobotSim } from '../../core/sim.ts';
import type { GameStep, StepKind } from '../game.ts';
import { CLOSED, GOALS, LOADERS, PARK, TUBE, goalEnd, type Goal, type Loader } from './facts.ts';
import { abilities, control, type GoalKind, type Way } from './abilities.ts';

export type Task = Generator<void, boolean, void>;
/** Inches and compass degrees. */ export interface At { pose(): Spot; drive(fwd: number, right: number, turn: number): void }
/** What the robot really is, for tests and the computer: no odometry error. */
export const trueAt = (r: RobotSim): At => ({ pose: () => ({ x: r.pos[0] / IN, y: r.pos[1] / IN, heading: 90 - (r.yaw * 180) / Math.PI }), drive: (f, s, t) => driveRobot(r, f, s, t) });
const spin = (e: number) => Math.sign(e) * Math.min(300, Math.abs(e) * 6, Math.sqrt(1800 * Math.abs(e))), clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v)), head = (x: number, y: number) => (Math.atan2(x, y) * 180) / Math.PI;
const half = (c: RobotConfig) => outline(c).front / IN;
export const kindOf = (g: Goal): GoalKind => (g.long ? 'long' : g.shape === 'v' ? 'upper' : 'lower');
/** How this robot scores there, or undefined when it cannot. */ export const wayTo = (c: RobotConfig, g: Goal): Way | undefined => abilities(c)?.score.find(w => w.goal === kindOf(g));
export function* turnTo(at: At, heading: number, within = 2): Task { let ok = 0, was = at.pose().heading; for (let t = 0; t < 2.5; t += 0.01) { const h = at.pose().heading, e = wrap(heading - h), rate = Math.abs(wrap(h - was)) * 100; was = h; ok = Math.abs(e) < within && rate < 40 ? ok + 1 : 0; if (ok > 2) break; at.drive(0, 0, spin(e)); yield; } return true; }
/** Along a straight line to a point, forwards or backwards. */
export function* goTo(r: RobotSim, at: At, x: number, y: number, o: { back?: boolean; speed?: number; through?: boolean } = {}): Task {
  const top = topSpeed(r.cfg) * (o.speed ?? 0.85), k = o.back ? 180 : 0, p = at.pose(), far = Math.hypot(x - p.x, y - p.y); if (far < 1) return true; const way = head(x - p.x, y - p.y); if (Math.abs(wrap(way + k - p.heading)) > 8) yield* turnTo(at, way + k, 4); let v = 0;
  for (let t = 0; t < 1.5 + far / 12; t += 0.01) { const q = at.pose(), dx = x - q.x, dy = y - q.y, a = (way * Math.PI) / 180, left = dx * Math.sin(a) + dy * Math.cos(a), side = dx * Math.cos(a) - dy * Math.sin(a); if (left < (o.through ? 3 : 0.6)) { if (!o.through) at.drive(0, 0, 0); return true; }
    v = Math.min(v + 1.4, top, o.through ? top : Math.sqrt(2 * 60 * Math.max(0.1, left - 0.3 - v * 0.03))); at.drive(o.back ? -v : v, 0, spin(wrap(way + k + clamp(side * Math.min(5, 140 / Math.max(v, 1)), 25) - q.heading))); yield; }
  return false;
}
/** Leans against something until it stands still. Keeps to the line through (x, y). */
function* lean(at: At, heading: number, v: number, line: { x: number; y: number }, most: number, gain = 5, quick = 1): Task {
  let still = 0, p = at.pose(); const a = (heading * Math.PI) / 180, back = v < 0 ? -1 : 1; for (let t = 0; t < most; t += 0.01) { const q = at.pose(), side = (line.x - q.x) * Math.cos(a) - (line.y - q.y) * Math.sin(a), gone = Math.hypot(q.x - p.x, q.y - p.y); p = q; still = t > 0.2 && gone < 0.03 ? still + 1 : 0; if (still > 8) return true; at.drive(v, 0, spin(quick * wrap(heading + back * clamp(side * gain, 15) - q.heading))); yield; } return false;
}
const push = (at: At, heading: number, v: number) => at.drive(v, 0, spin(wrap(heading - at.pose().heading)) * 0.5);
/** Where a robot stands when it leans on a loader, inches, and the way out (dx, dy). */
export function tubeTouch(c: RobotConfig, l: Loader) { return { x: l.x / IN + l.out * ((TUBE.out + (abilities(c)?.load.gap ?? 0)) / IN + half(c)), y: l.y / IN, dx: l.out, dy: 0, heading: l.out > 0 ? 270 : 90 }; }
/** Takes up to `n` blocks from a loader. */
export function* takeLoader(r: RobotSim, at: At, id: number, n: number, sec: number): Task {
  const c = control(r), A = abilities(r.cfg), l = LOADERS[id]; if (!c || !A) return false; const { heading: face, y: Y, x: touch } = tubeTouch(r.cfg, l), stage = touch + l.out * 8, p = at.pose(), slim = A.load.tongue; if (slim) c.tongue(true);
  if (Math.abs(p.y - Y) > 0.8 || Math.abs(wrap(p.heading - face)) > 8 || Math.abs(p.x - touch) < 4) yield* goTo(r, at, stage, Y, { back: Math.abs(wrap(head(stage - p.x, Y - p.y) - p.heading)) > 100 }); yield* turnTo(at, face, 1.5); const had = c.loaded().length; c.intake(true); yield* lean(at, face, slim ? 22 : 26, { x: stage, y: Y }, 1.8, 8); if (Math.abs(at.pose().x - touch) > 3) { c.stop(); c.tongue(false); return false; }
  let idle = 0, rocks = 0, last = c.loaded().length; for (let t = 0; t < sec && idle < 1.6; t += 0.01) { const k = c.loaded().length; if (k >= Math.min(had + n, A.cap)) break; idle = k > last ? 0 : idle + 0.01; last = Math.max(last, k); if (idle > 0.45 * (rocks + 1)) { rocks++; for (let u = 0; u < 0.35; u += 0.01) { push(at, face, u < 0.13 ? -24 : 28); yield; } t += 0.35; } push(at, face, 11); yield; } // a block can hang behind the lip of the loader: let go and grab it again
  if (slim || had + n < 5) c.stop();
  for (let t = 0; t < 0.35; t += 0.01) { push(at, face, -30); yield; } c.stop(); c.tongue(false); return c.loaded().length > had;
}
/** Where a robot stands against the end of a goal, and where it lines up for it, inches. */
export function dock(c: RobotConfig, g: Goal, end: 1 | -1) { const w = wayTo(c, g), e = goalEnd(g, end), front = !!w?.front, d = half(c) + (w?.off ?? 0) / IN, run = g.shape === 'u' ? 13 : abilities(c)?.load.tongue ? 12 : 9, out = head(e.dx, e.dy); return { front, heading: front ? out + 180 : out, x: e.x / IN + e.dx * d, y: e.y / IN + e.dy * d, sx: e.x / IN + e.dx * (d + run), sy: e.y / IN + e.dy * (d + run), dx: e.dx, dy: e.dy }; }
/** The old tower at the lower goal: knocks when no block has left for this long, seconds; then so long back, so long forward, and how fast, inches a second. The rubber rollers hold a block down in front of the goal's floor, 19 mm up; let go of and knocked it slides up on its slanted edge. */ const KNOCK = { idle: 0.05, back: 0.15, on: 0.2, v: 24 };
/** A block that caught the edge of the goal: after this long without one going in the robot backs off a little and comes again, seconds, and inches a second. */ const FREE = { idle: 0.45, back: 0.16, on: 0.3, v: 14 };
/** Pushes `n` blocks, or all it has, into one end of a goal. */
export function* scoreIn(r: RobotSim, at: At, id: number, end: 1 | -1, n: number, sec: number): Task {
  const c = control(r), g = GOALS[id], w = wayTo(r.cfg, g), d = dock(r.cfg, g, end); if (!c || !w || !c.loaded().length) return false; const slim = !!abilities(r.cfg)!.load.tongue, p = at.pose(), v = d.front ? 1 : -1, dist = (p.x - d.x) * d.dx + (p.y - d.y) * d.dy, off = Math.abs((p.x - d.x) * d.dy - (p.y - d.y) * d.dx), low = g.shape === 'u'; c.tongue(!!w.tongue);
  if (off > (low ? 0.4 : 0.7) || dist < 4 || Math.abs(wrap(p.heading - d.heading)) > 12) yield* goTo(r, at, d.sx, d.sy, { back: Math.abs(wrap(head(d.sx - p.x, d.sy - p.y) - p.heading)) > 100 }); yield* turnTo(at, d.heading, 1.2);
  if (!slim && kindOf(g) === 'upper') r.mechs.forEach(k => k.live?.act('spread', 1)); yield* lean(at, d.heading, v * (slim ? 13 : g.long ? 26 : 12), d, 2.6, low ? 12 : 8, low ? 1.8 : 1.3); // the lower goal is only 8 mm wider than a block on either side
  { const q = at.pose(); if ((q.x - d.x) * d.dx + (q.y - d.y) * d.dy > 2.5 || Math.abs((q.x - d.x) * d.dy - (q.y - d.y) * d.dx) > 2) { at.drive(0, 0, 0); c.stop(); return false; } }
  const out = (q: Spot) => (q.x - d.x) * d.dx + (q.y - d.y) * d.dy, /** where it feels the goal, whatever its odometry says */ stood = out(at.pose());
  const had = c.loaded().length, goal = Math.max(0, had - n), knocks = !slim && d.front, soft = v * (slim ? 3 : g.long ? 8 : d.front ? 6 : 3); c.score(kindOf(g)); let idle = 0, last = had, empty = 0, tries = 0;
  for (let t = 0; t < sec && idle < 1.4; t += 0.01) {
    const k = c.loaded().length; if (k < last) { last = k; idle = 0; tries = 0; } else idle += 0.01; empty = k <= goal ? empty + 1 : 0; if (empty > (goal ? 1 : slim ? 12 : 25)) break;
    if (knocks && (idle > KNOCK.idle || k <= goal)) { for (let u = 0; u < KNOCK.back + KNOCK.on; u += 0.01) { push(at, d.heading, u < KNOCK.back ? -KNOCK.v : KNOCK.v * 1.3); yield; } t += KNOCK.back + KNOCK.on; const n = c.loaded().length; if (k <= goal && n <= goal) break; idle = n < last ? 0 : idle + 0.2; last = Math.min(last, n); continue; }
    if (slim && k > goal && idle > FREE.idle * (w.rate < 3 ? 1.6 : 1) && tries < 4) { tries++; for (let u = 0; u < FREE.back + FREE.on; u += 0.01) { push(at, d.heading, u < FREE.back ? -v * FREE.v : v * FREE.v); yield; } t += FREE.back + FREE.on; idle = 0; continue; }
    const q = at.pose(), gap = slim ? clamp(out(q) - stood - 0.15, 0.6) : 0; push(at, d.heading, soft + (gap > 0 ? v * gap * 15 : 0)); yield; // a full goal pushes it away: then harder
  }
  c.stop(); for (let t = 0; t < 0.3; t += 0.01) { push(at, d.heading, -v * 30); yield; } c.tongue(false); at.drive(0, 0, 0); return c.loaded().length < had;
}
/** Where the robot begins to drag blocks out of one half of a long goal with its wing, and which way it goes, inches. */
export function sweepLine(c: RobotConfig, g: Goal, end: 1 | -1) { const w = abilities(c)?.wing; if (!w || !g.long) return null; const side = end * w.side; /* the finger is to the left when it drives towards +x with the goal on its left */ return { heading: end > 0 ? 90 : 270, y: (g.y - side * w.across) / IN, x0: (g.x + end * (CLOSED + 0.012 - w.along)) / IN, x1: (g.x + end * (g.half + 0.05 - w.along)) / IN }; }
/** How far beside the slot the finger may come down, inches. */ const OFF = 0.33;
/** Drags the blocks out of one open half of a long goal, whatever their colour: along the goal with the finger of the wing in the slot. */
export function* descore(r: RobotSim, at: At, id: number, end: 1 | -1): Task {
  const c = control(r), g = GOALS[id], l = sweepLine(r.cfg, g, end); if (!c || !l) return false; const p = at.pose(), x0 = l.x0; c.wing(false); c.tongue(false); c.stop();
  // It turns 5 in. further away from the goal, or a corner of the robot hits it, and comes in at an angle with its back swinging away.
  if (Math.hypot(p.x - x0, p.y - l.y) > 0.8 || Math.abs(wrap(p.heading - l.heading)) > 4) { const off = Math.sign(l.y - g.y / IN), ax = x0 - end * 11, ay = l.y + off * 5; if (Math.abs(p.x - ax) > 5 || (p.y - ay) * off < -2.8 || Math.abs(p.y - ay) > 5 || Math.abs(wrap(p.heading - l.heading)) > 60) yield* goTo(r, at, ax, ay, { back: Math.abs(wrap(head(ax - p.x, ay - p.y) - p.heading)) > 100 }); yield* goTo(r, at, x0, l.y, { speed: 0.4 }); yield* turnTo(at, l.heading, 1); }
  // The finger may land on the edge of the closed middle. It starts slowly, so that it drops behind the first block and not on top of it. When a block has wedged itself under the plastic it lets go, backs up and pulls again.
  const line = function* (v: number, most: number, done: (q: Spot, t: number) => boolean, gain = 5): Task { for (let t = 0; t < most; t += 0.01) { const q = at.pose(); if (done(q, t)) return true; at.drive(v, 0, spin(wrap(l.heading + Math.sign(v) * clamp((q.y - l.y) * end * gain, 14) - q.heading))); yield; } return false; };
  for (let n = 0; n < 2; n++) {
    // The slot is narrow. More than a third of an inch beside it the finger would slide down the outside: then once back and forth along the line.
    for (let k = 0; k < 2; k++) { const q = at.pose(); if (Math.abs(q.y - l.y) < OFF && (q.x - x0) * end < 1.5) break; yield* line(-18, 1.6, q => (q.x - x0) * end < -5, 20); yield* line(18, 1.2, q => (q.x - x0) * end > -1, 20); yield* turnTo(at, l.heading, 1); }
    c.wing(true); for (let t = 0; t < 0.3; t += 0.01) { push(at, l.heading, 0); yield; } let still = 0, was = at.pose().x, out = false; const pull = (q: Spot, t: number) => { still = t > 0.4 && Math.abs(q.x - was) < 0.02 ? still + 1 : 0; was = q.x; return (out = (q.x - l.x1) * end > 0) || still > 25; };
    yield* line(7, 0.3, pull); if (!out) yield* line(20, 3.2, (q, t) => pull(q, t + 0.3)); if (out) break; c.wing(false);
  }
  c.wing(false); for (let t = 0; t < 0.15; t += 0.01) { at.drive(12, 0, 0); yield; } at.drive(0, 0, 0); return (at.pose().x - l.x1) * end > -4;
}
/** In front of a park zone, facing it or with its back to it. */
function* before(r: RobotSim, at: At, k: number, face: number, y = 0): Task { const sx = k * ((HALF - PARK.deep) / IN - half(r.cfg) - 6), p = at.pose(); if (Math.abs(p.y - y) > 0.6 || Math.abs(wrap(p.heading - face)) > 8 || (p.x - sx) * k > 1) yield* goTo(r, at, sx, y, { back: Math.abs(wrap(head(sx - p.x, y - p.y) - p.heading)) > 100 }); return yield* turnTo(at, face, 1); }
/** Along a line through a park zone until it is `to` inches from the middle of the field. From a standstill the motors cannot lift the robot over the barrier, so when it stops there it rocks back for a new run. */
function* along(at: At, k: number, face: number, to: number, v: number, y = 0): Task {
  const way = Math.sign(to - at.pose().x * k), fwd = way * k * (Math.sin((face * Math.PI) / 180) > 0 ? 1 : -1); let still = 0, was = at.pose().x, rocks = 0;
  for (let t = 0; t < 5; t += 0.01) {
    const q = at.pose(), left = (to - q.x * k) * way, turn = spin(wrap(face + way * k * clamp((q.y - y) * 7, 15) - q.heading)); if (left < 0) return true; still = t > 0.3 && Math.abs(q.x - was) < 0.03 ? still + 1 : 0; was = q.x; if (Math.abs(wrap(face - q.heading)) > 30) return false;
    if (still > 14) { if (left < 2.5 || rocks++ > 3) return false; for (let u = 0; u < 0.3; u += 0.01) { at.drive(-fwd * 40, 0, turn / 2); yield; } t += 0.3; still = -30; } at.drive(fwd * (rocks ? 75 : left < 4 ? v / 2 : v), 0, turn); yield;
  } return false;
}
/** Drives into a park zone nose first with the conveyor running and backs out with what it took. `y` is how far beside the middle it goes in, inches. */
export function* takePark(r: RobotSim, at: At, a: Alliance, y: number, sec = 1.2): Task {
  const c = control(r), k = a === 'red' ? -1 : 1, face = k < 0 ? 270 : 90, had = c?.loaded().length ?? 0; if (!c) return false; yield* before(r, at, k, face, y); c.intake(true); yield* along(at, k, face, 61.5, 42, y);
  const W = 22, P = 14; for (const swing of [0, W, -W, 0]) { let idle = 0, last = c.loaded().length; for (let t = 0; t < 2.5 && idle < (swing ? sec : sec * 0.6) && last < abilities(r.cfg)!.cap; t += 0.01) { const n = c.loaded().length, e = wrap(face + swing - at.pose().heading); if (n > last) { last = n; idle = 0; } else idle += 0.01; at.drive(P, 0, spin(e)); yield; } for (let t = 0; t < 0.15; t += 0.01) { at.drive(-20, 0, 0); yield; } }
  yield* turnTo(at, face, 6); yield* along(at, k, face, 40, 45, y); at.drive(0, 0, 0); c.stop(); return c.loaded().length > had;
}
/** Pushes the blocks out of a park zone: backwards along the wall, in over one side of the barrier and out over the other. The front hangs too low to get over it. `from` is the side it begins on, 1 is the far one; left out, the nearer. */
export function* clearPark(r: RobotSim, at: At, a: Alliance, from?: 1 | -1): Task {
  const k = a === 'red' ? -1 : 1, x = k * SWEEP, x0 = k * Math.min(SWEEP, 58.2), q = at.pose(), s = from ?? (q.y > 0 ? 1 : -1), face = s > 0 ? 0 : 180, y0 = s * (PARK.half / IN + half(r.cfg) + 4); control(r)?.stop();
  if (Math.abs(q.x - x0) > 1 || Math.abs(q.y - y0) > 3 || Math.abs(wrap(q.heading - face)) > 6) { yield* goTo(r, at, x0, y0, { back: Math.abs(wrap(head(x0 - q.x, y0 - q.y) - q.heading)) > 100 }); yield* turnTo(at, face, 1.5); }
  let still = 0, was = at.pose().y; for (let t = 0; t < 5; t += 0.01) { const p = at.pose(); if (p.y * s < -Math.abs(y0) + 1) { at.drive(0, 0, 0); return true; } still = t > 0.4 && Math.abs(p.y - was) < 0.02 ? still + 1 : 0; was = p.y; if (still > 25) { still = 0; for (let u = 0; u < 0.35; u += 0.01) { at.drive(40, 0, 0); yield; } t += 0.35; } at.drive(-PLOUGH, 0, spin(wrap(face + s * clamp((x - p.x) * -5, 12) - p.heading))); yield; } return false;
}
/** Inches from the middle of the field at which it drives along the wall, and how fast. */ const SWEEP = 57, PLOUGH = 75;
/** Over the barrier into a park zone, back first: there is more room behind the back wheels than behind the rollers in front. Takes another run when it gets stuck. Blocks that lie in the zone can keep it out: `clearPark` first. */
export function* parkIn(r: RobotSim, at: At, a: Alliance): Task {
  const k = a === 'red' ? -1 : 1, face = k < 0 ? 90 : 270, enough = (HALF - PARK.deep + Math.max(...r.wheelDefs.map(w => w.x))) / IN + 0.05, /** blocks can push it aside or turn it: then a wheel stands outside */ square = () => Math.abs(at.pose().y) < 2.4 && Math.abs(wrap(face - at.pose().heading)) < 14; control(r)?.stop(); control(r)?.park(true); for (let n = 0; n < 4; n++) { if (n) yield* along(at, k, face, 36, 50); yield* before(r, at, k, face); if (((yield* along(at, k, face, 59.4, 42)) || at.pose().x * k > enough) && square()) break; } for (let t = 0; t < 0.4; t += 0.01) { at.drive(0, 0, 0); yield; } return at.pose().x * k > enough && square();
}

const numOf = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : +(v as string) || d), side = (v: unknown): 1 | -1 => (v === 'blue' ? 1 : -1), none = (_: GameStep, c: RobotConfig) => (abilities(c) ? null : 'This robot has no conveyor for blocks.'), cannot = (s: GameStep, c: RobotConfig) => none(s, c) ?? (wayTo(c, GOALS[goalNo(s.set.goal)]) ? null : `This robot cannot score in the ${GOALS[goalNo(s.set.goal)].name.toLowerCase()}.`);
const goalNo = (v: unknown) => { const n = Math.round(+(v as string)); return n >= 0 && n < 4 ? n : 0; }, loaderNo = goalNo, flip = (v: unknown) => (v === 'blue' ? 'red' : 'blue');
export const STEPS_PB: Record<string, StepKind> = {
  'pushback:load': {
    name: 'Empty a loader', about: 'Drives up to a loader, leans on it and takes blocks out at the bottom, with the tongue down if the robot has one.', timeout: 14, usual: 5, fields: [{ key: 'loader', label: 'Loader', def: '1', options: LOADERS.map(l => [String(l.id), l.name] as [string, string]) }, { key: 'n', label: 'Blocks', def: 6, lo: 1, hi: 10, step: 1 }, { key: 'sec', label: 'At most', unit: 's', def: 5, lo: 1, hi: 10, step: 0.5 }],
    say: s => `Take ${numOf(s.set.n, 6)} blocks from the loader ${LOADERS[loaderNo(s.set.loader)].name.toLowerCase()}`, problem: none, run: (r, s, at) => takeLoader(r, at, loaderNo(s.set.loader), numOf(s.set.n, 6), numOf(s.set.sec, 5)), other: s => ({ ...s, set: { ...s.set, loader: String(3 - loaderNo(s.set.loader)) } }),
    goes: (_f, s, c) => { const l = LOADERS[loaderNo(s.set.loader)]; return { x: l.x / IN + l.out * (TUBE.out / IN + half(c) + 8), y: l.y / IN, heading: l.out > 0 ? 270 : 90 }; },
  },
  'pushback:score': {
    name: 'Score in a goal', about: 'Drives or backs up to the end of a goal, whichever way this robot scores there, and pushes its blocks in.', timeout: 12, usual: 3.5, fields: [{ key: 'goal', label: 'Goal', def: '1', options: GOALS.map(g => [String(g.id), g.name] as [string, string]) }, { key: 'end', label: 'End', def: 'red', options: [['red', "On red's side"], ['blue', "On blue's side"]] }, { key: 'n', label: 'Blocks at most', def: 10, lo: 1, hi: 10, step: 1 }, { key: 'sec', label: 'At most', unit: 's', def: 4, lo: 1, hi: 8, step: 0.5 }],
    say: s => `Push ${numOf(s.set.n, 10) >= 9 ? 'all' : numOf(s.set.n, 10)} blocks into the ${GOALS[goalNo(s.set.goal)].name.toLowerCase()}, ${s.set.end === 'blue' ? 'blue' : 'red'} side`, problem: cannot, run: (r, s, at) => scoreIn(r, at, goalNo(s.set.goal), side(s.set.end), numOf(s.set.n, 10), numOf(s.set.sec, 4)),
    other: s => ({ ...s, set: { ...s.set, goal: ['1', '0', '2', '3'][goalNo(s.set.goal)], end: flip(s.set.end) } }), goes: (_f, s, c) => { const d = dock(c, GOALS[goalNo(s.set.goal)], side(s.set.end)); return { x: d.x + d.dx * 7, y: d.y + d.dy * 7, heading: (d.heading + 360) % 360 }; },
  },
  'pushback:descore': {
    name: 'Drag blocks out of a long goal', about: 'Lowers the wing into the slot of a long goal and drives outwards along one open half. Whatever lies there comes out, of either colour. The closed middle cannot be reached.', timeout: 12, usual: 4.5, fields: [{ key: 'goal', label: 'Goal', def: '1', options: GOALS.filter(g => g.long).map(g => [String(g.id), g.name] as [string, string]) }, { key: 'end', label: 'Half', def: 'red', options: [['red', "On red's side"], ['blue', "On blue's side"]] }],
    say: s => `Drag the blocks out of the ${GOALS[goalNo(s.set.goal) % 2].name.toLowerCase()}, ${s.set.end === 'blue' ? 'blue' : 'red'} side`, problem: (_s, c) => (abilities(c)?.wing ? null : 'This robot has no descore wing.'), run: (r, s, at) => descore(r, at, goalNo(s.set.goal) % 2, side(s.set.end)),
    other: s => ({ ...s, set: { ...s.set, goal: ['1', '0'][goalNo(s.set.goal) % 2], end: flip(s.set.end) } }), goes: (f, s, c) => { const l = sweepLine(c, GOALS[goalNo(s.set.goal) % 2], side(s.set.end)); return l ? { x: l.x1, y: l.y, heading: l.heading } : f; },
  },
  'pushback:take': { name: 'Take blocks from a park zone', about: 'Drives into a park zone nose first with the conveyor running, turns a little to both sides, and backs out with what it took. It gets two or three blocks at a time.', timeout: 14, usual: 5.5, fields: [{ key: 'zone', label: 'Park zone', def: 'red', options: [['red', 'Red'], ['blue', 'Blue']] }, { key: 'y', label: 'Beside the middle', unit: 'in', def: 0, lo: -3, hi: 3, step: 0.5 }], say: s => `Take blocks from the ${s.set.zone === 'blue' ? 'blue' : 'red'} park zone`, problem: none, run: (r, s, at) => takePark(r, at, s.set.zone === 'blue' ? 'blue' : 'red', numOf(s.set.y, 0)), other: s => ({ ...s, set: { ...s.set, zone: flip(s.set.zone), y: -numOf(s.set.y, 0) } }), goes: (_f, s) => ({ x: s.set.zone === 'blue' ? 40 : -40, y: numOf(s.set.y, 0), heading: s.set.zone === 'blue' ? 90 : 270 }) },
  'pushback:clear': { name: 'Sweep a park zone', about: 'Drives backwards along the wall through a park zone and pushes the blocks out at the other side. In a match about one try in three empties the zone. The zones of the skills field hold too many blocks for it.', timeout: 11, usual: 5, fields: [{ key: 'zone', label: 'Park zone', def: 'red', options: [['red', 'Red'], ['blue', 'Blue']] }, { key: 'from', label: 'Begins at', def: 'near', options: [['near', 'The nearer side'], ['up', 'The far side'], ['down', 'The side of the audience']] }], say: s => `Sweep the blocks out of the ${s.set.zone === 'blue' ? 'blue' : 'red'} park zone`, problem: none, run: (r, s, at) => clearPark(r, at, s.set.zone === 'blue' ? 'blue' : 'red', s.set.from === 'up' ? 1 : s.set.from === 'down' ? -1 : undefined), other: s => ({ ...s, set: { ...s.set, zone: flip(s.set.zone), from: s.set.from === 'up' ? 'down' : s.set.from === 'down' ? 'up' : 'near' } }), goes: (f, s, c) => { const e = s.set.from === 'up' ? -1 : s.set.from === 'down' ? 1 : f.y > 0 ? -1 : 1; return { x: s.set.zone === 'blue' ? SWEEP : -SWEEP, y: e * (PARK.half / IN + half(c) + 4), heading: e < 0 ? 0 : 180 }; } },
  'pushback:park': { name: 'Park', about: 'Backs over the barrier into a park zone and stays there. Blocks lying in the zone can keep it out, so clear them first.', timeout: 14, usual: 2.5, fields: [{ key: 'zone', label: 'Park zone', def: 'red', options: [['red', 'Red'], ['blue', 'Blue']] }], say: s => `Park in the ${s.set.zone === 'blue' ? 'blue' : 'red'} park zone`, run: (r, s, at) => parkIn(r, at, s.set.zone === 'blue' ? 'blue' : 'red'), other: s => ({ ...s, set: { ...s.set, zone: flip(s.set.zone) } }), goes: (_f, s) => ({ x: s.set.zone === 'blue' ? 59 : -59, y: 0, heading: s.set.zone === 'blue' ? 270 : 90 }) },
};
/** What the routine editor offers where someone clicked, inches as red sees it. */
export function offers(x: number, y: number, _pieces: unknown, c: RobotConfig): { x: number; y: number; items: [string, Step][] } | null {
  const g = (act: string, set: GameStep['set']): Step => ({ t: 'game', act: `pushback:${act}`, set }); if (none({} as GameStep, c)) return null;
  const l = LOADERS.find(q => Math.hypot(q.x / IN - x, q.y / IN - y) < 5); if (l) return { x: l.x / IN, y: l.y / IN, items: [['Take blocks from this loader', g('load', { loader: String(l.id), n: 3, sec: 5 })]] };
  for (const q of GOALS) for (const end of [-1, 1] as const) { const e = goalEnd(q, end); if (Math.hypot(e.x / IN - x, e.y / IN - y) < (q.long ? 9 : 6)) { const items = [[`Score in the ${q.name.toLowerCase()} here`, g('score', { goal: String(q.id), end: end > 0 ? 'blue' : 'red', n: 10, sec: 4 })] as [string, Step], ...(q.long && abilities(c)?.wing ? [['Drag the blocks out of this half', g('descore', { goal: String(q.id), end: end > 0 ? 'blue' : 'red' })] as [string, Step]] : [])].filter(([, k]) => !(k.t === 'game' && STEPS_PB[k.act].problem?.(k, c))); return items.length ? { x: e.x / IN, y: e.y / IN, items } : null; } }
  if (Math.abs(x) > (HALF - PARK.deep) / IN && Math.abs(y) < PARK.half / IN) { const zone = x > 0 ? 'blue' : 'red'; return { x: zone === 'blue' ? 61 : -61, y: 0, items: [['Park here', g('park', { zone })], ['Take blocks from this park zone', g('take', { zone, y: 0 })], ['Sweep this park zone', g('clear', { zone, from: 'near' })]] }; }
  return null;
}
