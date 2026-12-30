// Turns "pick this up" and "put it on that goal" into ordinary routine steps, and tells beforehand which drives cannot work.
import { AUTON_HALF, CUP_H, GOALS, HALF, IN, MIDFIELD_R, NEST } from './field.ts';
import { holdPoint, mechsOf } from './mechs.ts';
import { gameOf } from '../games/index.ts';
import { blocked } from './start.ts';
import { hasClaw, holonomic, liftKin, outline, wheels, type RobotConfig } from './robot.ts';
import { GOAL_NAMES, lineUp, mechActs, TIMEOUT, topSpeed, type Routine, type Step } from './routine.ts';

export interface Pose { x: number; y: number; heading: number } type XY = { x: number; y: number };
/** A pin or cup, inches. `z` is its middle. */
export interface Loose { x: number; y: number; z: number; name: string }
const rad = (d: number) => (d * Math.PI) / 180, wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180, BASE = 2.9, ROOM = 1, LEVEL = (CUP_H / 2 + NEST) / IN;
/** What holds pieces on this robot, with its height in inches while the lift is down. Null when nothing does. */
export function holder(c: RobotConfig): { claw: boolean; id: number; act: 'run' | 'grip'; z: number } | null {
  if (hasClaw(c)) return { claw: true, id: 0, act: 'grip', z: outline(c).gripZ / IN };
  const k = mechsOf(c).findIndex(m => m.on === 'lift' && c.lift.type !== 'none' && (m.type === 'claw' || m.type === 'flipper' || m.type === 'side') && m.at === 'front'), m = mechsOf(c)[k]; return m ? { claw: false, id: m.id, act: mechActs(m).includes('run') ? 'run' : 'grip', z: holdPoint(c, k)[2] / IN } : null;
}
/** Corners of the chassis at a pose, inches. */
export function corners(c: RobotConfig, p: Pose): XY[] { const o = outline(c), a = rad(p.heading), s = Math.sin(a), k = Math.cos(a); return [[o.front, o.half], [o.front, -o.half], [o.rear, -o.half], [o.rear, o.half]].map(([f, l]) => ({ x: p.x + (f * s - l * k) / IN, y: p.y + (f * k + l * s) / IN })); }
/** Inches between the chassis at a pose and a point, 0 when the point is inside. */
const apart = (c: RobotConfig, p: Pose, q: XY) => { const o = outline(c), a = rad(p.heading), dx = q.x - p.x, dy = q.y - p.y, f = dx * Math.sin(a) + dy * Math.cos(a), l = dx * Math.cos(a) - dy * Math.sin(a); return Math.hypot(Math.max(0, f - o.front / IN, o.rear / IN - f), Math.max(0, Math.abs(l) - o.half / IN)); };
export const goalName = (id: number) => (id ? GOAL_NAMES[id] : 'the Midfield Goal');
/** What the chassis would be inside of at a pose, or null. */
export function clash(c: RobotConfig, p: Pose): string | null {
  if (c.game && c.game !== 'override') return blocked(p, c, 'practice', true, 0.01, c.game);
  const out = Math.max(...corners(c, p).map(q => Math.max(Math.abs(q.x), Math.abs(q.y)))) - HALF / IN; if (out > 0.3) return 'the field wall';
  const g = GOALS.find(q => apart(c, p, { x: q.x / IN, y: q.y / IN }) < BASE - 0.4); return g ? goalName(g.id) : null;
}
/** Whether a wheel is across the Autonomous Line. Routines are written for red. */
export const across = (c: RobotConfig, p: Pose) => { if (c.game && c.game !== 'override') return !!gameOf(c.game).across?.(p, c); const a = rad(p.heading), s = Math.sin(a), k = Math.cos(a); return wheels(c).some(w => { const x = p.x * IN + w.x * s - w.y * k, y = p.y * IN + w.x * k + w.y * s; return (x + y) * Math.SQRT1_2 > AUTON_HALF && Math.abs(x) + Math.abs(y) > MIDFIELD_R; }); };
/** Drives that cannot work as they are written, found without running anything. `poses[i]` is where step i begins, `curves` the planned course of the paths. */
export function forewarn(r: Routine, c: RobotConfig, poses: Pose[], curves: Map<number, { x: number; y: number; head: number }[]>, /** where each step ends, when that is not where the next one begins */ ends = poses.slice(1)): { i: number; text: string }[] {
  const out: { i: number; text: string }[] = [], top = topSpeed(c) * 0.85, holo = holonomic(c);
  r.steps.forEach((s, i) => {
    if (s.off || (s.t !== 'move' && s.t !== 'path')) return; const a = poses[i], b = ends[i], say = (text: string) => out.push({ i, text }), end = clash(c, b); if (end) return say(`At this point the robot would be inside ${end}.`);
    if (clash(c, a)) return; const course = curves.get(i)?.map(k => ({ x: k.x, y: k.y, heading: k.head })) ?? straightCourse(a, b, holo, s.t === 'move' && s.dir === 'back'), hit = course.map(p => clash(c, p)).find(q => q); if (hit) say(`On the way the robot would run into ${hit}. Go round it with another point.`);
    const d = course.reduce((n, p, k) => (k ? n + Math.hypot(p.x - course[k - 1].x, p.y - course[k - 1].y) : 0), 0), need = d / (top * (s.speed ?? 1)); if (s.timeout && need > s.timeout) say(`It is ${d.toFixed(0)} in, which takes at least ${need.toFixed(1)} s at this speed. The drive gives up after ${s.timeout} s.`); else if (s.t === 'move' && !s.timeout && need > TIMEOUT) say(`It is ${d.toFixed(0)} in, which takes at least ${need.toFixed(1)} s at this speed. A drive gives up after ${TIMEOUT} s.`);
  });
  return out;
}
/** Where the robot is along a straight drive. One that cannot strafe faces the way it goes. */
function straightCourse(a: Pose, b: Pose, holo: boolean, back: boolean): Pose[] {
  const d = Math.hypot(b.x - a.x, b.y - a.y), n = Math.max(1, Math.ceil(d)), to = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + (back ? 180 : 0);
  return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n, heading: holo ? a.heading + wrap(b.heading - a.heading) * Math.min(1, i / Math.max(1, n * 0.6)) : d < 1 ? a.heading : to }));
}
/** The best way to stand for a piece or goal at `q`: a short drive and turn, with room for the chassis and the way in. */
function stance(c: RobotConfig, from: Pose, q: XY, room: number, loose: XY[]): { at: Pose; pre: Pose } | null {
  let best: { at: Pose; pre: Pose } | null = null, least = Infinity; const holo = holonomic(c), aim = (Math.atan2(q.x - from.x, q.y - from.y) * 180) / Math.PI;
  for (let k = 0; k < 24; k++) {
    const heading = ((k * 15) % 360 + 360) % 360, at = lineUp(c, q.x, q.y, heading), pre = { x: +(at.x - room * Math.sin(rad(heading))).toFixed(2), y: +(at.y - room * Math.cos(rad(heading))).toFixed(2), heading }; if (clash(c, at) || clash(c, pre) || across(c, at) || across(c, pre) || Math.max(Math.abs(pre.x), Math.abs(pre.y)) > 63.5) continue;
    const others = loose.filter(p => Math.hypot(p.x - q.x, p.y - q.y) > 2), near = Math.min(9, ...others.map(p => Math.min(apart(c, at, p), apart(c, pre, p)))), way = straightCourse(from, pre, holo, false), hits = way.filter(p => clash(c, p)).length, shoves = others.filter(p => way.some(w => apart(c, w, p) < 1.7)).length;
    const cost = Math.hypot(pre.x - from.x, pre.y - from.y) + Math.abs(wrap(heading - from.heading)) / 9 + (holo ? 0 : Math.abs(wrap(aim - from.heading)) / 9) + Math.max(0, 1.7 + ROOM - near) * 12 + (hits ? 30 : 0) + shoves * 5; if (cost < least) { least = cost; best = { at, pre }; }
  }
  return best;
}
/** Drives to a pose, round a goal that stands in the way. */
function go(c: RobotConfig, from: Pose, to: Pose, note: string): Step[] {
  const holo = holonomic(c), calm = holo ? {} : { speed: 0.6 }, end: Step = { t: 'move', ...to, ...calm }, free = (a: Pose, b: Pose) => !straightCourse(a, b, holo, false).slice(1).some(p => clash(c, p)); if (free(from, to)) return [{ ...end, note }]; let best: XY | null = null, least = Infinity;
  for (let x = -60; x <= 60; x += 4) for (let y = -60; y <= 60; y += 4) { const v = { x, y, heading: to.heading }, d = Math.hypot(x - from.x, y - from.y) + Math.hypot(x - to.x, y - to.y); if (d < least && !across(c, v) && !clash(c, v) && free(from, v) && free(v, to)) { least = d; best = v; } }
  return best ? [{ t: 'move', x: best.x, y: best.y, ...(holo ? { heading: to.heading } : {}), ...calm, through: true, note }, end] : [{ ...end, note }];
}
const lower = (c: RobotConfig, inches: number): Step[] => (c.lift.type === 'none' || !c.lift.motors.length ? [] : [{ t: 'lift', height: +Math.max(0, Math.min(liftKin(c).topIn, inches)).toFixed(1) }]);
/** Steps that fetch a pin or cup. A pin standing in a cup comes along with it. A string says why not. */
export function pickUp(c: RobotConfig, from: Pose, q: Loose, loose: Loose[]): Step[] | string {
  const H = holder(c); if (!H) return 'This robot has nothing that picks pieces up.'; const under = loose.filter(p => p.name === 'cup' && Math.hypot(p.x - q.x, p.y - q.y) < 1.5).sort((a, b) => a.z - b.z)[0] ?? q, s = stance(c, from, under, holonomic(c) ? 5 : 10, loose) ?? stance(c, from, under, 5, loose); if (!s) return 'There is no room for the robot to pick this up.';
  const down = lower(c, under.z - H.z), grab: Step[] = H.claw ? [{ t: 'claw', closed: true }] : H.act === 'grip' ? [{ t: 'mech', id: H.id, act: 'grip', v: 1 }] : [{ t: 'wait', ms: 350 }, { t: 'mech', id: H.id, act: 'run', v: 0 }], ready: Step[] = H.claw ? [{ t: 'claw', closed: false }] : H.act === 'grip' ? [{ t: 'mech', id: H.id, act: 'grip', v: 0 }] : [{ t: 'mech', id: H.id, act: 'run', v: 100 }];
  return [...go(c, from, s.pre, `Pick up the ${under.name}`), ...ready, ...down, { t: 'move', ...s.at, speed: 0.4 }, ...grab, ...lower(c, under.z - H.z + 6)];
}
/** Steps that put what the robot holds on a goal, on top of the `stack` it already has. */
export function placeOn(c: RobotConfig, from: Pose, goal: number, stack: ('pin' | 'cup')[], cup: boolean, loose: Loose[]): Step[] | string {
  const n = stack.length, under = stack.at(-1); if (cup && under !== 'pin') return `A cup only fits on a pin. Put a pin on ${goalName(goal)} first.`; if (!cup && under === 'pin') return `${goalName(goal)} has a pin on top. A pin only fits in a cup there.`;
  const H = holder(c), g = GOALS[goal]; if (!H) return 'This robot has nothing that lets pieces go on a goal.'; const top = c.lift.type === 'none' || !c.lift.motors.length ? 0 : liftKin(c).topIn, low = (g.h + 0.002) / IN + n * LEVEL + (cup ? 0.1 - Math.min(H.z, CUP_H / 2 / IN) : 1.1 - H.z), high = low + 3.8; if (low > top + 0.1) return `${goalName(goal)} is too high for this robot now.`;
  const at = { x: g.x / IN, y: g.y / IN }, s = stance(c, from, at, holonomic(c) ? 6 : 10, loose) ?? stance(c, from, at, 6, loose); if (!s) return `There is no room for the robot in front of ${goalName(goal)}.`;
  const drop: Step[] = H.claw ? [{ t: 'claw', closed: false }] : H.act === 'grip' ? [{ t: 'mech', id: H.id, act: 'grip', v: 0 }] : [{ t: 'mech', id: H.id, act: 'run', v: -60 }], stop: Step[] = H.act === 'run' ? [{ t: 'mech', id: H.id, act: 'run', v: 0 }] : [];
  return [...lower(c, high).map((x): Step => ({ ...x, wait: false } as Step)), ...go(c, from, s.pre, `Place on ${goalName(goal)}`), ...lower(c, high), { t: 'move', ...s.at, speed: 0.4 }, ...lower(c, low), ...drop, { t: 'move', ...s.pre, speed: H.act === 'run' ? 0.3 : 0.6, ...(holonomic(c) ? {} : { dir: 'back' as const }) }, ...stop];
}

/** Where a robot that stands at `p` holds things. */
export const grasp = (c: RobotConfig, p: Pose): XY => { const o = lineUp(c, 0, 0, p.heading); return { x: p.x - o.x, y: p.y - o.y }; };
