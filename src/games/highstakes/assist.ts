// A little help for people who drive High Stakes: while the driver heads for a goal, a wall stake or the ladder anyway, the robot
// lines itself up and slows down at the end, as teams' own code did with a heading hold or a distance sensor. The driver always
// wins: with the turn stick moved, or the robot pointing elsewhere, nothing is changed.
import { IN } from '../../core/field.ts';
import { outline } from '../../core/robot.ts';
import type { RobotSim } from '../../core/sim.ts';
import type { Want } from '../game.ts';
import { FIXED, POST, RUNG_T } from './field.ts';
import { ARM_GAP, partsOf } from './mechs.ts';
import type { HighMatch } from './match.ts';

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v: number, most: number) => Math.max(-most, Math.min(most, v)), D = Math.SQRT1_2;
/** Turn stick, degrees a second, from which on the driver steers alone; slowest speed that counts as driving, in/s; the most it turns by itself, degrees a second. */ const HANDS_OFF = 35, MOVING = 4, MOST = 110;
export function assist(r: RobotSim, m: HighMatch, want: Want): Want {
  if (Math.abs(want.turn) > HANDS_OFF || Math.abs(want.fwd) < MOVING || r.tipped || m.w.hanging(r.index)) return want;
  const q = partsOf(r), o = outline(r.cfg), [x, y] = r.pos, yaw = r.yaw, c = Math.cos(yaw), s = Math.sin(yaw), W = m.w, P = W.sim.data.xpos;
  /** `turn` in radians to the left, and the most speed, m/s. */
  const bend = (turn: number, top: number): Want => ({ fwd: clamp(want.fwd, top / IN), right: want.right, turn: want.turn - clamp((turn * 5 * 180) / Math.PI, MOST) });
  const goals = () => W.goals.filter(g => g.by === null && W.upright(g)).map(g => { const dx = P[g.body * 3] - x, dy = P[g.body * 3 + 1] - y; return { a: dx * c + dy * s, l: dy * c - dx * s }; });
  if (want.fwd < 0) { // backing onto a goal: its middle has to meet the jaws
    if (!q.clamp || q.clamp.goal || q.clamp.closed || q.doinker?.goal) return want; const g = goals().map(p => ({ gap: o.tail - p.a, e: Math.atan2(-p.l, -p.a) })).filter(p => p.gap > 0.02 && p.gap < 0.7 && Math.abs(p.e) < 0.42).sort((a, b) => a.gap - b.gap)[0]; return g ? bend(g.e, 0.55 + Math.max(0, g.gap - 0.12) * 3.2) : want;
  }
  if (q.doinker?.on && !q.doinker.goal) { const t = q.doinker.tip, g = goals().filter(p => p.a > t[0] - 0.05 && p.a < t[0] + 0.6).map(p => ({ gap: p.a - t[0], e: Math.atan2(p.l - t[1] * 0.6, p.a) })).filter(p => Math.abs(p.e) < 0.42).sort((a, b) => a.gap - b.gap)[0]; if (g) return bend(g.e, 0.7 + Math.max(0, g.gap) * 3.2); }
  const pose = q.arm?.pose; if (q.arm?.ring && (pose === 'high' || pose === 'low')) for (const f of FIXED) { // a wall stake: straight at the wall, in line with the stake
    if (pose === 'high' ? f.kind !== 'neutral' : f.own !== r.place.alliance) continue; const n = Math.abs(f.x) > Math.abs(f.y) ? { x: Math.sign(f.x), y: 0 } : { x: 0, y: Math.sign(f.y) }, ahead = (f.x - x) * n.x + (f.y - y) * n.y, off = (x - f.x) * -n.y + (y - f.y) * n.x, to = Math.atan2(n.y, n.x), gap = ahead - o.front - (pose === 'high' ? ARM_GAP.high : ARM_GAP.low) * IN;
    if (gap < -0.05 || gap > 0.6 || Math.abs(off) > 0.3 || Math.abs(wrap(to - yaw)) > 0.6) continue; return bend(wrap(to + clamp(off * -3, 0.4) - yaw), gap < 0.004 ? 0.12 : 0.3 + gap * 2);
  }
  if (q.climb && (m.endgame || m.kind === 'practice' || (m.kind === 'skills-driver' && m.clock < 25))) { // the ladder: square to the side in front
    const nx = Math.sign(x) * D, ny = Math.sign(y) * D, gap = nx * x + ny * y - POST * D - RUNG_T - o.front, across = Math.abs(nx * y - ny * x), e = wrap(Math.atan2(-ny, -nx) - yaw); if (gap > -0.03 && gap < 0.3 && across < 0.26 && Math.abs(e) < 0.4) return bend(e, 0.35 + Math.max(0, gap) * 3);
  }
  return want;
}
