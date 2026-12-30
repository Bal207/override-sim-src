// The steps of a routine that only High Stakes has. They drive by where the robot believes it is, like every other step; the
// clamp and the hooks notice by themselves when something arrives, as a limit switch or a colour sensor would tell a real robot.
import { HALF, IN } from '../../core/field.ts';
import { outline, type RobotConfig } from '../../core/robot.ts';
import { mechsOf } from '../../core/mechs.ts';
import { fixBy, topSpeed, type Spot, type Step } from '../../core/routine.ts';
import { steady } from '../../core/steady.ts';
import type { RobotSim } from '../../core/sim.ts';
import type { GameStep, StepField, StepKind } from '../game.ts';
import { FIXED, POST, RUNG_T } from './field.ts';
import { ARM, ARM_GAP, CLAMP, CLIMB, DOINKER, HANG1, HOOKS, hasType, partsOf } from './mechs.ts';

type At = Parameters<StepKind['run']>[2]; type Run<T = boolean> = Generator<void, T, void>; interface P { x: number; y: number }
const D = Math.SQRT1_2, clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)), wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), far = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y), deg = (yaw: number) => +((((90 - (yaw * 180) / Math.PI) % 360) + 360) % 360).toFixed(1), num = (s: GameStep, k: string, d = 0) => (typeof s.set[k] === 'number' ? s.set[k] as number : d), yawTo = (a: P, b: P) => Math.atan2(b.y - a.y, b.x - a.x);
/** Wheels of a robot during one step, metres and radians, 0 = +x. */
class Wheels {
  private v = 0; private w = 0; still = 0; readonly top: number; readonly o: ReturnType<typeof outline>;
  constructor(readonly r: RobotSim, private at: At) { this.top = Math.min(1.9, topSpeed(r.cfg) * IN * 0.95); this.o = outline(r.cfg); const p = this.pos; this.v = r.velocity[0] * Math.cos(p.yaw) + r.velocity[1] * Math.sin(p.yaw); }
  private off: P = { x: 0, y: 0 };
  get pos() { const p = this.at.pose(); return { x: p.x * IN + this.off.x, y: p.y * IN + this.off.y, yaw: Math.PI / 2 - (p.heading * Math.PI) / 180 }; }
  drive(v: number, w: number) { const dv = clamp(v - this.v, -0.05, 0.05); this.v += dv * steady(this.r, dv * 100, 0); this.w += clamp(w - this.w, -0.4, 0.4); this.still = Math.abs(v) > 0.12 && this.r.speed < 0.04 ? this.still + 0.01 : 0; this.at.drive(this.v / IN, 0, (-this.w * 180) / Math.PI); }
  /** Looks at the side walls with the robot's distance sensors, if it has any, and corrects where this step believes the robot is. A reading more than 3 in off is a goal or a robot in the way, not the wall. Teams reset their position this way. */
  *look(): Run { const q = this.r.cfg.sensors.flatMap((s, i) => (s.kind === 'distance' ? [{ s, i, last: null as unknown }] : [])), l = { x: [] as number[], y: [] as number[] }; if (!q.length) return false; this.r.rig.prime();
    for (let t = 0; t < 0.3 && l.x.length + l.y.length < 12; t += 0.01) { this.drive(0, 0); const o = this.at.pose(); for (const k of q) { const g = this.r.rig.list[k.i]?.r; if (!g || g === k.last) continue; k.last = g; for (const wall of ['N', 'E', 'S', 'W'] as const) { const c = fixBy(this.r.cfg, k.s, g.v, o, wall); if (typeof c !== 'string' && Math.hypot(c.x, c.y) < 3) { if (wall === 'E' || wall === 'W') l.x.push(c.x); else l.y.push(c.y); } } } yield; }
    for (const a of ['x', 'y'] as const) if (l[a].length > 2) { l[a].sort((m, n) => m - n); this.off[a] = l[a][l[a].length >> 1] * IN; } return true; }
  *wait(sec: number, until?: () => boolean): Run { for (let t = 0; t < sec; t += 0.01) { if (until?.()) return true; this.drive(0, 0); yield; } return !until; }
  *face(yaw: number, tol = 0.035): Run { for (let t = 0; t < 1.6; t += 0.01) { const e = wrap(yaw - this.pos.yaw); if (Math.abs(e) < tol && Math.abs(this.r.velocity[2]) < 0.6) return true; this.drive(0, clamp(Math.sign(e) * Math.min(Math.abs(e) * 6, Math.sqrt(2 * 9 * Math.abs(e))), -5.5, 5.5)); yield; } return false; }
  /** Along a line through `to` in direction `yaw`, so that the middle of the robot stops `short` metres before it. `stop` ends it early, `end` is the speed at the end. */
  *line(to: P, yaw: number, back: boolean, v: number, o: { short?: number; end?: number; stop?: () => boolean; push?: number } = {}): Run {
    const s = back ? -1 : 1, c = Math.cos(yaw), n = Math.sin(yaw); this.still = 0;
    for (let t = 0; t < 6; t += 0.01) { if (o.stop?.()) return true; const p = this.pos, left = s * ((to.x - p.x) * c + (to.y - p.y) * n) - (o.short ?? 0); if (left < 0.012) return !o.stop; if (this.still > (o.push ?? 0.35)) return false; const off = -(p.x - to.x) * n + (p.y - to.y) * c, lean = clamp(off * -2.5 * s, -0.35, 0.35), f = Math.min(v, Math.sqrt(2 * 2.4 * left + (o.end ?? 0.1) ** 2)); this.drive(s * f, clamp(wrap(yaw + lean - p.yaw) * 7, -4, 4)); yield; } return false;
  }
  /** Straight to a place, forwards or backwards, whichever needs less turning. */
  *go(to: P, v: number, back?: boolean): Run { const p = this.pos; if (far(p, to) < 0.05) return true; const dir = yawTo(p, to); back ??= Math.abs(wrap(dir - p.yaw)) > Math.PI / 2; const yaw = dir + (back ? Math.PI : 0); yield* this.face(yaw, 0.09); return yield* this.line(to, yaw, back, v); }
}
const SPEED: StepField = { key: 'speed', label: 'Speed', unit: '%', def: 80, lo: 20, hi: 100, step: 5 }, X: StepField = { key: 'x', label: 'x', unit: 'in', def: -23.6, lo: -70, hi: 70, step: 0.5 }, Y: StepField = { key: 'y', label: 'y', unit: 'in', def: 23.6, lo: -70, hi: 70, step: 0.5 };
const speed = (w: Wheels, s: GameStep) => (w.top * clamp(num(s, 'speed', 80), 20, 100)) / 100, spotOf = (s: GameStep): P => ({ x: num(s, 'x') * IN, y: num(s, 'y') * IN }), said = (s: GameStep) => `${num(s, 'x')}, ${num(s, 'y')}`, other = (s: GameStep): GameStep => ({ ...s, set: { ...s.set, x: -num(s, 'x') || 0 } });
const needs = (t: string, what: string) => (_s: GameStep, c: RobotConfig) => (hasType(c, t) ? null : `the robot has no ${what}`), pose = (x: number, y: number, yaw: number): Spot => ({ x: +(x / IN).toFixed(2), y: +(y / IN).toFixed(2), heading: deg(yaw) });

// ---------- places, by which side they are on: the same words fit red and blue ----------
export const SIDES: [string, string][] = [['own-near', 'Own side, near the audience'], ['own-far', 'Own side, far from the audience'], ['other-near', 'Other side, near the audience'], ['other-far', 'Other side, far from the audience']];
/** Signs of x and y. Red's own side is at negative x. */ const signs = (side: unknown, red: boolean): P => ({ x: (String(side).startsWith('other') ? 1 : -1) * (red ? 1 : -1), y: String(side).endsWith('far') ? 1 : -1 });
const sideWord = (s: GameStep) => (SIDES.find(q => q[0] === s.set.side) ?? SIDES[0])[1].toLowerCase();
export const STAKES: [string, string][] = [['own', 'Own Alliance Wall Stake'], ['near', 'Neutral stake near the audience'], ['far', 'Neutral stake far from the audience']];
const stakeAt = (which: unknown, red: boolean) => FIXED.find(f => (which === 'near' ? f.kind === 'neutral' && f.y < 0 : which === 'far' ? f.kind === 'neutral' && f.y > 0 : f.own === (red ? 'red' : 'blue')))!;
const inward = (f: P): P => (Math.abs(f.x) > Math.abs(f.y) ? { x: -Math.sign(f.x), y: 0 } : { x: 0, y: -Math.sign(f.y) });
/** Middle of the robot to the middle of the field when it touches the ladder. */ const LADDER = (c: RobotConfig) => POST * D + RUNG_T + outline(c).front;
const isRed = (r: RobotSim) => r.place.alliance === 'red';

/** Where the doinker last let go of a goal, as the robot believes. The clamp takes it from there, even when it slid a little. */ const left = new WeakMap<RobotSim, P>();

export const HS_STEPS: Record<string, StepKind> = {
  'highstakes:goal': {
    name: 'Fetch a goal', about: 'Turns its back to a mobile goal, backs onto it and clamps it. A goal that the doinker has just let go of near this place is taken from where it was left.', fields: [X, Y, SPEED], timeout: 5, usual: 1.8, other, say: s => `Fetch the goal at ${said(s)}`, problem: needs(CLAMP, 'goal clamp'),
    goes(from, s, c) { const g = spotOf(s), p = { x: from.x * IN, y: from.y * IN }, yaw = yawTo(g, p), d = -outline(c).tail + 0.09; return pose(g.x + d * Math.cos(yaw), g.y + d * Math.sin(yaw), yaw); },
    *run(r, s, at) {
      const jaws = partsOf(r).clamp, w = new Wheels(r, at), was = left.get(r), g = was && far(was, spotOf(s)) < 0.25 ? was : spotOf(s); left.delete(r); if (!jaws || jaws.goal) return false; if (jaws.closed) { jaws.set(false); yield* w.wait(0.1); } const yaw = yawTo(g, w.pos); yield* w.face(yaw);
      yield* w.line(g, yaw, true, speed(w, s), { short: -w.o.tail + 0.02, end: 0.5, push: 0.6, stop: () => { const m = jaws.inMouth(); return !!m && far(w.pos, g) < -w.o.tail + 0.135; } }); jaws.set(true); if (yield* w.wait(0.4, () => !!jaws.goal)) return true; jaws.set(false); return false;
    },
  },
  'highstakes:rush': {
    name: 'Hook a goal with the doinker', about: 'Drives forward at a goal, swings the doinker down behind its rim, pulls the goal back and lets it go. This wins the goal on the Autonomous Line, or gets one out of a corner. Fetch it with the clamp afterwards.', fields: [X, Y, { key: 'inches', label: 'Pulls it back', unit: 'in', def: 18, lo: 0, hi: 60, step: 1 }, { ...SPEED, def: 100 }], timeout: 6, usual: 2.6, other, say: s => `Hook the goal at ${said(s)} and pull it ${num(s, 'inches', 18)} in`, problem: needs(DOINKER, 'doinker'),
    goes(from, s, c) { const g = spotOf(s), yaw = yawTo({ x: from.x * IN, y: from.y * IN }, g), d = outline(c).front + 0.16 + num(s, 'inches', 18) * IN; return pose(g.x - d * Math.cos(yaw), g.y - d * Math.sin(yaw), yaw); },
    *run(r, s, at) {
      const q = partsOf(r).doinker, w = new Wheels(r, at), g = spotOf(s); if (!q) return false; const tip = q.tip, p0 = w.pos, side = tip[1] * 0.35, yaw = yawTo(p0, g) - Math.asin(clamp(side / Math.max(0.2, far(p0, g)), -0.9, 0.9)), to = { x: g.x + side * Math.sin(yaw), y: g.y - side * Math.cos(yaw) }, gap = () => { const p = w.pos; return (g.x - p.x) * Math.cos(yaw) + (g.y - p.y) * Math.sin(yaw) - tip[0]; }; yield* w.face(yaw);
      yield* w.line(to, yaw, false, speed(w, s), { short: tip[0] + 0.012, end: 0.15, push: 0.3, stop: () => { if (gap() < 0.03 + r.speed * 0.1) q.set(true); return !!q.goal; } }); q.set(true); if (!(yield* w.wait(0.35, () => !!q.goal))) { q.set(false); return false; }
      const p = w.pos, d = num(s, 'inches', 18) * IN; if (d > 0.01) yield* w.line({ x: p.x - d * Math.cos(p.yaw), y: p.y - d * Math.sin(p.yaw) }, p.yaw, true, speed(w, s) * 0.8, { push: 0.5 }); const got = !!q.goal; yield* w.wait(0.15); const e = w.pos, f = 0.36, l = tip[1] * 0.4; if (got) left.set(r, { x: e.x + f * Math.cos(e.yaw) - l * Math.sin(e.yaw), y: e.y + f * Math.sin(e.yaw) + l * Math.cos(e.yaw) }); q.set(false); yield* w.wait(0.25); return got;
    },
  },
  'highstakes:ring': {
    name: 'Take rings', about: 'Drives straight at a ring or a stack with the hooks running. They keep running afterwards, so the rings go on to the goal in the clamp.', fields: [X, Y, { key: 'n', label: 'How many of the stack', def: 1, lo: 1, hi: 4, step: 1 }, SPEED], timeout: 7, usual: 1.4, other, say: s => `Take ${num(s, 'n', 1) > 1 ? `${num(s, 'n', 1)} rings` : 'the ring'} at ${said(s)}`, problem: needs(HOOKS, 'ring hooks'),
    goes(from, s, c) { const g = spotOf(s), yaw = yawTo({ x: from.x * IN, y: from.y * IN }, g), d = outline(c).front - 0.01; return pose(g.x - d * Math.cos(yaw), g.y - d * Math.sin(yaw), yaw); },
    *run(r, s, at) {
      const H = partsOf(r).hooks, w = new Wheels(r, at), g = spotOf(s), n = clamp(Math.round(num(s, 'n', 1)), 1, 4); if (!H) return false; let got = 0; const yaw = yawTo(w.pos, g), past = () => { const p = w.pos; return (p.x - g.x) * Math.cos(yaw) + (p.y - g.y) * Math.sin(yaw) + w.o.front; }, known = new Set(H.loaded()), look = () => { for (const b of H.loaded()) if (!known.has(b)) { known.add(b); got++; } return got >= n; };
      yield* w.face(yaw); H.run(100); yield* w.line(g, yaw, false, speed(w, s), { short: w.o.front - 0.015, end: n > 1 ? 0.3 : 0.45, push: 0.5, stop: () => { look(); return got > 0; } });
      for (let t = 0, last = 0, had = got; t < 6 && t - last < 1.3; t += 0.01) { if (look()) return true; if (got > had) { had = got; last = t; } w.drive(t - last > (n > 1 ? 0.15 : 0.35) && past() < (n > 1 ? 0.33 : 0.075) ? (n > 1 ? 0.35 : 0.2) : 0, 0); yield; } return look();
    },
  },
  'highstakes:drop': {
    name: 'Let go of the goal', about: 'Waits until the rings on the hooks are on the goal, opens the clamp and drives forward, away from it.', fields: [{ key: 'inches', label: 'Drives off', unit: 'in', def: 6, lo: 0, hi: 30, step: 1 }], timeout: 5, usual: 1, say: s => `Let go of the goal${num(s, 'inches', 6) ? ` and drive off ${num(s, 'inches', 6)} in` : ''}`, problem: needs(CLAMP, 'goal clamp'),
    goes: (from, s) => { const a = (from.heading * Math.PI) / 180, d = num(s, 'inches', 6); return { x: +(from.x + d * Math.sin(a)).toFixed(2), y: +(from.y + d * Math.cos(a)).toFixed(2), heading: from.heading }; },
    *run(r, s, at) { const q = partsOf(r), w = new Wheels(r, at), H = q.hooks; if (!q.clamp?.goal) return false; if (H) yield* w.wait(2.5, () => !H.rings.length); q.clamp.set(false); yield* w.wait(0.1); const p = w.pos, d = num(s, 'inches', 6) * IN; if (d > 0.01) yield* w.line({ x: p.x + d * Math.cos(p.yaw), y: p.y + d * Math.sin(p.yaw) }, p.yaw, false, w.top * 0.8); return true; },
  },
  'highstakes:corner': {
    name: 'Goal into a corner', about: 'Drives in front of a corner, backs the clamped goal over the tape, with another push when rings are in the way, lets go and drives out.', fields: [{ key: 'side', label: 'Corner', def: 'own-near', options: SIDES }, SPEED], timeout: 9, usual: 3.2, say: s => `Bring the goal into the corner: ${sideWord(s)}`, problem: needs(CLAMP, 'goal clamp'),
    goes(_f, s) { const q = signs(s.set.side, true), d = HALF - 0.86 * D; return pose(q.x * d, q.y * d, Math.atan2(-q.y, -q.x)); },
    *run(r, s, at) {
      const q = partsOf(r), w = new Wheels(r, at), H = q.hooks, k = signs(s.set.side, isRed(r)), tip = { x: k.x * HALF, y: k.y * HALF }, yaw = Math.atan2(-k.y, -k.x), v = speed(w, s), by = (d: number) => ({ x: tip.x - k.x * D * d, y: tip.y - k.y * D * d }); if (!q.clamp?.goal) return false;
      yield* w.go(by(0.98), v); yield* w.face(yaw); const left = () => { const p = w.pos; return (tip.x - p.x) * k.x * D + (tip.y - p.y) * k.y * D - 0.17 + w.o.tail; }, push = () => w.line(tip, yaw, true, Math.min(v, 0.9), { short: 0.17 - w.o.tail, end: 0.35, push: 0.25 }); yield* push(); for (let n = 0; n < 2 && left() > 0.22; n++) { yield* w.line(by(0.95), yaw, false, v); yield* push(); } if (H) yield* w.wait(1.5, () => !H.rings.length); q.clamp.set(false); yield* w.wait(0.12); return yield* w.line(by(0.86), yaw, false, v);
    },
  },
  'highstakes:stake': {
    name: 'Ring on a wall stake', about: 'Takes a ring from the hooks with the arm, drives up to a wall stake and puts it on. Rings that lie in front of the stake have to be taken away first.', fields: [{ key: 'stake', label: 'Stake', def: 'own', options: STAKES }, SPEED], timeout: 10, usual: 4, say: s => `Ring on the ${(STAKES.find(q => q[0] === s.set.stake) ?? STAKES[0])[1].replace(/^N/, 'n').replace(/^O/, 'o')}`, problem: needs(ARM, 'wall stake arm'),
    goes(_f, s, c) { const f = stakeAt(s.set.stake, true), n = inward(f), d = outline(c).front + 0.28; return pose(f.x + n.x * d, f.y + n.y * d, Math.atan2(-n.y, -n.x)); },
    *run(r, s, at) {
      const q = partsOf(r), w = new Wheels(r, at), arm = q.arm, H = q.hooks, f = stakeAt(s.set.stake, isRed(r)), n = inward(f), low = f.kind === 'alliance', yaw = Math.atan2(-n.y, -n.x), end = w.o.front + (low ? ARM_GAP.low : ARM_GAP.high) * IN, by = (d: number) => ({ x: f.x + n.x * d, y: f.y + n.y * d }); if (!arm) return false;
      if (!arm.ring) arm.to('load'); H?.run(100); yield* w.go(by(end + 0.3), speed(w, s)); if (Math.abs((w.pos.x - f.x) * n.y - (w.pos.y - f.y) * n.x) > 0.045) { yield* w.go(by(end + 0.55), speed(w, s)); yield* w.go(by(end + 0.3), speed(w, s)); } if (!arm.ring && !(yield* w.wait(2, () => !!arm.ring))) { arm.to('rest'); H?.run(0); return false; } H?.run(0); arm.to(low ? 'low' : 'high'); yield* w.face(yaw, 0.02); if (!(yield* w.look())) yield* w.wait(0.45); else if (Math.abs((w.pos.x - f.x) * n.y - (w.pos.y - f.y) * n.x) > 0.02) { yield* w.go(by(end + 0.55), speed(w, s)); yield* w.go(by(end + 0.25), speed(w, s)); yield* w.face(yaw, 0.02); }
      yield* w.line(f, yaw, false, 0.35, { short: end - 0.012, end: 0.25, push: 0.2, stop: () => !arm.ring }); const ok = yield* w.wait(0.9, () => !arm.ring); yield* w.line(by(end + 0.25), yaw, true, w.top * 0.6); arm.to('rest'); return ok;
    },
  },
  'highstakes:ladder': {
    name: 'Ladder', about: 'Drives up to one side of the ladder. Level 0 only touches it, which the win point asks for. Level 1 needs the small hang or climbing hooks, higher levels need climbing hooks. It also works in autonomous; while driving by hand, hold UP to keep climbing and let go to hold your height.', fields: [{ key: 'side', label: 'Side', def: 'own-near', options: SIDES }, { key: 'level', label: 'Level', def: 0, options: [['0', 'Only touch it'], ['1', 'Level 1'], ['2', 'Level 2'], ['3', 'Level 3']] }, SPEED], timeout: 18, usual: 2, say: s => (+(s.set.level ?? 0) ? `Climb the ladder to level ${s.set.level}: ${sideWord(s)}` : `Touch the ladder: ${sideWord(s)}`),
    problem(s, c) { const to = +(s.set.level ?? 0), most = Math.max(hasType(c, HANG1) ? 1 : 0, ...mechsOf(c).filter(m => m.type === CLIMB).map(m => Math.round(m.set.level ?? 2))); return to <= most ? null : most ? `the robot only gets up to level ${most}` : 'the robot has no climbing hooks'; }, goes(_f, s, c) { const q = signs(s.set.side, true), d = LADDER(c); return pose(q.x * D * d, q.y * D * d, Math.atan2(-q.y, -q.x)); },
    *run(r, s, at) {
      const w = new Wheels(r, at), k = signs(s.set.side, isRed(r)), hooks = partsOf(r).climb, yaw = Math.atan2(-k.y, -k.x), d = LADDER(r.cfg), by = (m: number) => ({ x: k.x * D * (d + m), y: k.y * D * (d + m) }), level = Math.round(+(s.set.level ?? 0)); yield* w.go(by(0.2), speed(w, s)); yield* w.face(yaw, 0.06);
      if (!level) { yield* w.line({ x: 0, y: 0 }, yaw, false, 0.45, { push: 0.08 }); for (let t = 0; t < 0.15; t += 0.01) { w.drive(0.15, 0); yield; } return true; }
      if (!hooks) return false; yield* w.line(by(-0.2), yaw, false, 0.4, { end: 0.2, push: 0.25, stop: () => !!hooks.near() }); partsOf(r).arm?.to('rest'); hooks.go(level); if (!hooks.at) return false; while (hooks.at && hooks.level < level) { at.drive(0, 0, 0); yield; } return !!hooks.at;
    },
  },
};

/** What the routine editor offers where someone clicked, inches as red sees it. */
export function offers(x: number, y: number, pieces: { name: string; x: number; y: number; z: number }[], c: RobotConfig): { x: number; y: number; items: [string, Step][] } | null {
  const step = (act: string, set: GameStep['set']): Step => ({ t: 'game', act: `highstakes:${act}`, set }), can = (l: [string, Step][]) => l.filter(([, s]) => s.t === 'game' && !HS_STEPS[s.act].problem?.(s, c)), r1 = (v: number) => +v.toFixed(1), side = `${x > 0 ? 'other' : 'own'}-${y > 0 ? 'far' : 'near'}`, out = (px: number, py: number, l: [string, Step][]) => ({ x: px, y: py, items: can(l) });
  const f = FIXED.find(s => s.kind !== 'high' && s.own !== 'blue' && Math.hypot(s.x / IN - x, s.y / IN - y) < 6), rings = pieces.filter(p => /ring/i.test(p.name) && Math.hypot(p.x - x, p.y - y) < 4).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)); if (f) return out(f.x / IN, f.y / IN, [[`Put a ring on the ${f.name}`, step('stake', { stake: f.own ? 'own' : f.y < 0 ? 'near' : 'far', speed: 80 })]]);
  const g = pieces.filter(p => /goal/i.test(p.name)).find(p => Math.hypot(p.x - x, p.y - y) < 5.5); if (g) return out(g.x, g.y, [['Fetch this goal', step('goal', { x: r1(g.x), y: r1(g.y), speed: 80 })], ['Hook this goal with the doinker', step('rush', { x: r1(g.x), y: r1(g.y), inches: 18, speed: 100 })]]);
  if (rings.length) { const q = rings[0], n = rings.filter(p => Math.hypot(p.x - q.x, p.y - q.y) < 1.5).length, take = (k: number): Step => step('ring', { x: r1(q.x), y: r1(q.y), n: k, speed: 80 }); return out(q.x, q.y, n > 1 ? [['Take the lowest ring of this stack', take(1)], [`Take all ${n} rings of this stack`, take(Math.min(4, n))]] : [['Take this ring', take(1)]]); }
  if (Math.abs(x) + Math.abs(y) > (2 * HALF) / IN - 14) return out(x, y, [['Bring the goal into this corner', step('corner', { side, speed: 80 })]]);
  const d = Math.abs(x) + Math.abs(y) - POST / IN; return Math.abs(d) < 5 && Math.abs(x) > 3 && Math.abs(y) > 3 ? out(x, y, [['Touch the ladder on this side', step('ladder', { side, level: 0, speed: 80 })], ...[3, 2, 1].filter(level => !HS_STEPS['highstakes:ladder'].problem!({ t: 'game', act: 'highstakes:ladder', set: { level } }, c)).slice(0, 1).map((level): [string, Step] => ['Climb the ladder on this side', step('ladder', { side, level, speed: 80 })])]) : null;
}
