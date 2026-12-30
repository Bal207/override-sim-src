// A little help for people who drive Push Back: while the driver heads for the end of a goal or for a loader anyway, the robot
// lines itself up with it and slows down at the end, and it holds its line while the wing drags blocks out of a long goal. The
// driver always wins: with the turn stick moved, or the robot pointing elsewhere, nothing is changed.
import { IN } from '../../core/field.ts';
import type { RobotSim } from '../../core/sim.ts';
import { wrap } from '../../core/routine.ts';
import type { Want } from '../game.ts';
import { abilities } from './abilities.ts';
import { ConveyorLive } from './bots/conveyor.ts';
import { TONGUE, WING, type PistonLive } from './bots/extras.ts';
import { GOALS, LOADERS } from './facts.ts';
import { dock, sweepLine, tubeTouch, wayTo } from './steps.ts';

/** Turn stick, degrees a second, from which on the driver steers alone; slowest speed that counts as driving, in/s; the most it turns by itself, degrees a second. */ const HANDS_OFF = 35, MOVING = 3, MOST = 140; /** How long the robot takes to follow the wheels, seconds. */ const LAG = 0.15, /** gain times speed at most, so that it does not weave */ CAP = 80;
/** It helps this close to the place, this far beside the line, inches, and pointing this far off, degrees. */ const NEAR = 24, BESIDE = 5, OFF = 32;
const clamp = (v: number, m: number) => Math.max(-m, Math.min(m, v)), rad = Math.PI / 180;
export function assist(r: RobotSim, want: Want): Want {
  const A = abilities(r.cfg); if (!A || Math.abs(want.turn) > HANDS_OFF || Math.abs(want.fwd) < MOVING || r.tipped) return want;
  const x = r.pos[0] / IN, y = r.pos[1] / IN, h = 90 - r.yaw / rad, /** where it will point once the wheels have answered */ soon = h - (r.velocity[2] / rad) * LAG, way = Math.sign(want.fwd), air = (t: string) => { const k = r.mechs.find(q => q.m.type === t)?.live as PistonLive | undefined; return !!k?.on; };
  /** Along the line through (px, py) that the robot follows with this heading, at most `top` inches a second. */
  const follow = (px: number, py: number, heading: number, gain: number, top: number, far = 9): Want => { const a = heading * rad, side = (px - x) * Math.cos(a) - (py - y) * Math.sin(a); return { fwd: clamp(want.fwd, top), right: want.right, turn: want.turn + clamp(wrap(heading + way * clamp(side * Math.min(gain, CAP / Math.max(r.speed / IN, 1)), Math.max(0, Math.min(24, far * 5))) - soon) * 6, MOST) }; };
  /** How far it still has to go to a place and how far it is beside its line, or null when it does not head for it. (dx, dy) is the way out. */
  const heads = (p: { x: number; y: number; dx: number; dy: number; heading: number }): number | null => { const far = (x - p.x) * p.dx + (y - p.y) * p.dy, off = (x - p.x) * p.dy - (y - p.y) * p.dx; return far > -2 && far < NEAR && Math.abs(off) < BESIDE && Math.abs(wrap(p.heading - h)) < OFF ? far : null; };
  /** Top speed `far` inches before a place: slower while it is still beside the line, so that it is straight when it arrives. */ const slow = (p: { x: number; y: number; dx: number; dy: number }, far: number, last: number) => { const side = Math.abs((x - p.x) * p.dy - (y - p.y) * p.dx); return last * Math.max(0.4, Math.min(1, 1.25 - side / 2)) + Math.max(0, far - 4 * side) * 3; };
  if (air(WING)) { for (const g of GOALS) for (const end of [1, -1] as const) { const l = sweepLine(r.cfg, g, end); if (l && way > 0 && (x - g.x / IN) * end > 0 && Math.abs(x - g.x / IN) < g.half / IN + 4 && Math.abs(y - l.y) < 3 && Math.abs(wrap(l.heading - h)) < 20) return follow(l.x0, l.y, l.heading, 5, 24); } return want; }
  if (way > 0 && (!A.load.tongue || air(TONGUE))) for (const l of LOADERS) { const p = tubeTouch(r.cfg, l), far = heads(p); if (far !== null) return follow(p.x, p.y, p.heading, 11, far < 0.8 ? 14 : slow(p, far, 18), far); }
  const live = r.mechs.find(k => k.live instanceof ConveyorLive)?.live as ConveyorLive | undefined, out = !!live && live.mode !== 'stop' && live.mode !== 'in';
  for (const g of GOALS) { const w = wayTo(r.cfg, g); if (!w || (w.front ? 1 : -1) !== way) continue; for (const end of [1, -1] as const) { const p = dock(r.cfg, g, end), far = heads(p); if (far !== null) return follow(p.x, p.y, p.heading, 11, far < 0.8 ? (out ? 3 : 12) : slow(p, far, 14), far); } } // leaning hard tips the robot and wedges blocks in the open end
  return want;
}
