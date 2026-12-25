// How hard a robot can speed up, brake or swing round before wheels leave the floor. A raised lift moves the balance point up,
// and on tyres that grip well (tanks, H-drives) full power then throws the robot over.
import { ratioOf } from './robot.ts';
import type { RobotSim } from './sim.ts';

/** The lines between the outermost wheels: the way out of each and how far it is from the robot's middle, metres. */
type Edge = { x: number; y: number; d: number };
const edges = new WeakMap<RobotSim, Edge[]>();
function outer(r: RobotSim): Edge[] {
  let l = edges.get(r); if (l) return l; const p = r.wheelDefs; l = [];
  for (const a of p) for (const b of p) { const dx = b.x - a.x, dy = b.y - a.y, n = Math.hypot(dx, dy); if (n < 1e-3) continue; const x = dy / n, y = -dx / n, d = a.x * x + a.y * y; if (p.every(q => q.x * x + q.y * y <= d + 1e-6)) l.push({ x, y, d }); }
  edges.set(r, l); return l;
}
/** The most its motors and tyres can speed it up along a direction of the robot, m/s². `kg`: with everything on it. */
function able(r: RobotSim, x: number, y: number, kg: number): number {
  const D = r.cfg.drive, grip = D.mu * 9.81 / Math.max(1, r.wheelDefs.length); let a = 0, rubber = false;
  for (const w of r.wheelDefs) { const g = D.groups[w.group], along = Math.abs(w.ux * x + w.uy * y); rubber ||= w.type === 'traction'; a += along * Math.min(grip, (g.motors.reduce((t, m) => t + ((m.half ? 0.175 : 0.35) * 600) / (m.half ? 200 : m.cartridge) / ratioOf(g, m), 0) * D.efficiency) / g.wheels.length / (w.r * w.gain) / kg); }
  return rubber ? Math.max(a, D.tractionMu * 9.81) : a;
}
/** Share of a speed-up (m/s², ahead and to the left) that it can take without lifting a wheel, 0 to 1. Always 1 where it is too weak to tip itself over. */
export function steady(r: RobotSim, ahead: number, left: number, keep = 0.75): number {
  const n = Math.hypot(ahead, left); if (n < 1e-6) return 1; const D = r.sim.data, m = r.sim.model, c = D.subtree_com, i = r.body * 3, [px, py, pz] = r.pos, dx = c[i] - px, dy = c[i + 1] - py, s = Math.sin(r.yaw), k = Math.cos(r.yaw), x = dx * k + dy * s, y = dy * k - dx * s, h = Math.max(0.03, c[i + 2] - pz);
  let most = Infinity; for (const e of outer(r)) { const push = (-(ahead * e.x + left * e.y) / n) * h; if (push > 1e-6) most = Math.min(most, (9.81 * Math.max(0.005, e.d - x * e.x - y * e.y)) / push); }
  return most > able(r, ahead / n, left / n, m.body_subtreemass[r.body]) ? 1 : Math.min(1, (most * keep) / n);
}
