// System identification for a robot: fits mass, balance height, grip, rolling drag and drive efficiency
// to measurements from the real robot by running the same MuJoCo rigid-body model that the match uses.
import type { MainModule } from '@mujoco/mujoco';
import { HALF } from './field.ts';
import { Sim } from './sim.ts';
import { driveRobot } from './routine.ts';
import { robotTree, wheelWidth } from './parts.ts';
import { wheels, type RobotConfig } from './robot.ts';

const LB = 0.45359237, FT = 0.3048;
/** Tests that can be measured on a real robot. Leave out what you have not measured. */
export interface Measurements {
  /** With the battery in, pounds. */
  weightLb?: number;
  /** Tilt the robot sideways on a board until it tips. Degrees from level. */
  tipAngleDeg?: number;
  /** Tilt the robot with omni or mecanum wheels blocked until it slides. Degrees. */
  slideRollerDeg?: number;
  /** The same test on traction wheels. Degrees. */
  slideTractionDeg?: number;
  /** Full throttle straight on the tiles, feet per second. */
  topSpeedFps?: number;
  /** Time to cross 6 ft from a stop at full throttle, seconds. */
  sprintTimeS?: number;
  /** Speed where the robot starts to coast, feet per second. */
  coastSpeedFps?: number;
  /** Distance it rolls from that speed until it stops, feet. */
  coastDistanceFt?: number;
  /** Steady turn on the spot at full throttle, degrees per second. */
  spinDps?: number;
}
export interface ReportRow { label: string; unit: string; measured: number; simulated: number }
export interface Identified { config: RobotConfig; rows: ReportRow[]; notes: string[]; tests: string[] }

/** A fresh, empty field with the robot placed for a straight run towards +x. */
function lab(mj: MainModule, config: RobotConfig, x = -HALF + 0.32) {
  const s = new Sim(mj, { kind: 'h2h', bare: true, seed: 1, robots: [{ config, alliance: 'red', x, y: 0, heading: 90 }] });
  for (let i = 0; i < 20; i++) s.tick();
  return s;
}
/** Forward speed in m/s. Robot heading 90 points along +x. */
const forward = (s: Sim) => {
  const r = s.robots[0], d = s.data.qvel, h = (r.heading * Math.PI) / 180;
  return d[r.v] * Math.sin(h) + d[r.v + 1] * Math.cos(h);
};
const allCoast = (s: Sim) => { for (const g of s.robots[0].cfg.drive.groups) for (const m of g.motors) s.robots[0].command(m.port, 'coast'); };

/** Full throttle straight for a little over a second. Returns steady speed in m/s and whether a wall cut it short. */
function topSpeed(mj: MainModule, config: RobotConfig) {
  const s = lab(mj, config), r = s.robots[0]; let sum = 0, n = 0, wall = false;
  try {
    for (let i = 0; i < 110; i++) {
      driveRobot(r, 240, 0, 0); s.tick();
      if (i >= 90) { sum += forward(s); n++; }
      if (r.pos[0] > HALF - 0.42) { wall = true; break; }
    }
  } finally { s.dispose(); }
  return { v: n ? sum / n : 0, wall };
}

/** Time to cross 6 ft from a stop at full throttle. Returns seconds, or null if the field is too short. */
function sprint(mj: MainModule, config: RobotConfig) {
  const s = lab(mj, config), r = s.robots[0], x0 = r.pos[0];
  try {
    for (let i = 1; i <= 400; i++) {
      driveRobot(r, 240, 0, 0); s.tick();
      if (r.pos[0] - x0 >= 6 * FT) return i / 100;
      if (r.pos[0] > HALF - 0.38) return null;
    }
  } finally { s.dispose(); }
  return null;
}

/** Accelerates to `releaseMps`, coasts in neutral and reports the release speed and distance in metres. */
function coast(mj: MainModule, config: RobotConfig, releaseMps: number) {
  const s = lab(mj, config), r = s.robots[0]; let release = 0, dist = 0, wall = false;
  try {
    for (let i = 0; i < 350 && forward(s) < releaseMps; i++) {
      driveRobot(r, 240, 0, 0); s.tick();
      if (r.pos[0] > HALF - 0.75) { wall = true; break; }
    }
    release = forward(s);
    const x0 = r.pos[0]; allCoast(s);
    for (let i = 0; i < 600; i++) {
      s.tick(); dist = Math.max(dist, r.pos[0] - x0);
      if (forward(s) < 0.04) break;
      if (r.pos[0] > HALF - 0.36) { wall = true; break; }
    }
  } finally { s.dispose(); }
  return { release, dist, wall };
}

/** Steady turn on the spot at full throttle, degrees per second. */
function spin(mj: MainModule, config: RobotConfig) {
  const s = lab(mj, config), r = s.robots[0]; let sum = 0, n = 0;
  try {
    for (let i = 0; i < 85; i++) {
      driveRobot(r, 0, 0, 7200); s.tick();
      if (i >= 55) { sum += Math.abs(s.data.qvel[r.v + 5]) * (180 / Math.PI); n++; }
    }
  } finally { s.dispose(); }
  return n ? sum / n : 0;
}

/** Sideways support distance from the centre of mass to the outer edge of the wheels, metres. */
function supportEdge(c: RobotConfig) {
  const ws = wheels(c), edge = ws.length ? Math.max(...ws.map(w => Math.abs(w.y) + wheelWidth(w.type, w.r * 2) / 2)) : (c.frame.widthIn * 0.0254) / 2;
  const comY = robotTree(c).bodies[0].com[1];
  return Math.max(0.01, edge - Math.abs(comY));
}

/** Sideways tip angle of the rigid body as built, degrees. */
export const tipAngleOf = (c: RobotConfig) => (Math.atan2(supportEdge(c), c.comHeightIn * 0.0254) * 180) / Math.PI;

/** Runs selected tests on a robot model. Used to check identification against a known model. */
export function observe(mj: MainModule, config: RobotConfig, what: { topSpeed?: boolean; sprint?: boolean; coast?: boolean; spin?: boolean; coastSpeedFps?: number }): Measurements {
  const out: Measurements = {};
  if (what.topSpeed) out.topSpeedFps = +(topSpeed(mj, config).v / FT).toFixed(4);
  if (what.sprint) { const t = sprint(mj, config); if (t !== null) out.sprintTimeS = +t.toFixed(4); }
  if (what.coast) { const q = coast(mj, config, (what.coastSpeedFps ?? 3) * FT); out.coastSpeedFps = +(q.release / FT).toFixed(4); out.coastDistanceFt = +(q.dist / FT).toFixed(4); }
  if (what.spin) out.spinDps = +spin(mj, config).toFixed(2);
  return out;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * Finds the root of a smooth error that rises with the setting, on [lo, hi]. `f` returns the signed error.
 * Keeps `start` when it is already within `tol`, so a flat model does not drift without cause.
 */
function solve(f: (v: number) => number, lo: number, hi: number, start: number, log: boolean, tol: number, iters = 5) {
  const map = (t: number) => (log ? Math.exp(t) : t), inv = (v: number) => (log ? Math.log(v) : v);
  if (Math.abs(f(start)) <= tol) return start;
  let a = inv(lo), b = inv(hi), x = inv(clamp(start, lo, hi));
  for (let i = 0; i < iters; i++) {
    x = (a + b) / 2; const e = f(map(x));
    if (!Number.isFinite(e)) break;
    if (e < 0) a = x; else b = x;
  }
  return clamp(map((a + b) / 2), lo, hi);
}

/**
 * Fits a robot to real measurements. Weight, balance height and grip come straight from their tests.
 * Rolling drag and drive efficiency are fitted by running the rigid-body simulator on the tests you give.
 */
export function identify(mj: MainModule, config: RobotConfig, m: Measurements, opts: { passes?: number } = {}): Identified {
  const c = structuredClone(config), notes: string[] = [], tests: string[] = [], rows: ReportRow[] = [];
  // ---- direct measurements ----
  if (m.weightLb && m.weightLb > 0) { c.massKg = clamp(m.weightLb * LB, 1, 25); tests.push('weight'); }
  if (m.tipAngleDeg && m.tipAngleDeg > 2 && m.tipAngleDeg < 85) {
    const edge = supportEdge(c), h = edge / Math.tan((m.tipAngleDeg * Math.PI) / 180);
    c.comHeightIn = clamp(h / 0.0254, 1, 14); tests.push('tip');
  }
  if (m.slideRollerDeg && m.slideRollerDeg > 0 && m.slideRollerDeg < 80) {
    c.drive.mu = clamp(Math.tan((m.slideRollerDeg * Math.PI) / 180), 0.2, 1.6); tests.push('rollerGrip');
  }
  if (m.slideTractionDeg && m.slideTractionDeg > 0 && m.slideTractionDeg < 80) {
    c.drive.tractionMu = clamp(Math.tan((m.slideTractionDeg * Math.PI) / 180), 0.2, 1.8); tests.push('tractionGrip');
  }
  const wantCoast = !!(m.coastSpeedFps && m.coastSpeedFps > 0 && m.coastDistanceFt && m.coastDistanceFt > 0);
  const wantTop = !!(m.topSpeedFps && m.topSpeedFps > 0);
  const wantSprint = !!(m.sprintTimeS && m.sprintTimeS > 0);
  const wantSpin = !!(m.spinDps && m.spinDps > 0);
  if (wantCoast) tests.push('coast');
  if (wantTop) tests.push('topSpeed');
  if (wantSprint) tests.push('sprint');
  if (wantSpin) tests.push('spin');
  if (m.coastDistanceFt && !m.coastSpeedFps) notes.push('A coast speed was not given, so the coast test uses 3 ft/s.');
  const coastSpeed = clamp(m.coastSpeedFps || 3, 0.3, 5) * FT;

  /** Simulates the tests needed by one set of drive settings. */
  const drive = (cfg: RobotConfig, what: { top?: boolean; sprint?: boolean; spin?: boolean; coast?: boolean }) => {
    let top: ReturnType<typeof topSpeed> | null = null, sp: ReturnType<typeof sprint> | null = null, co: ReturnType<typeof coast> | null = null, sn = 0;
    if (what.top) top = topSpeed(mj, cfg);
    if (what.sprint) sp = sprint(mj, cfg);
    if (what.spin) sn = spin(mj, cfg);
    if (what.coast) co = coast(mj, cfg, coastSpeed);
    return { top, sprint: sp, coast: co, spin: sn };
  };

  // ---- drive efficiency from top speed, sprint and spin; rolling drag from coast distance ----
  const passes = Math.max(1, opts.passes ?? 1);
  for (let pass = 0; pass < passes; pass++) {
    if (wantCoast) {
      // More rolling drag stops the robot sooner, so target minus simulated distance rises with drag.
      const err = (rr: number) => { const q = structuredClone(c); q.drive.rollingResistance = rr; const out = drive(q, { coast: true }).coast!; return (m.coastDistanceFt! - out.dist / FT) / Math.max(0.2, m.coastDistanceFt!); };
      c.drive.rollingResistance = solve(err, 0.001, 0.2, clamp(c.drive.rollingResistance, 0.001, 0.2), true, 0.006);
    }
    if (wantTop || wantSprint || wantSpin) {
      // More efficiency makes top speed and spin higher and the sprint shorter, so each signed term rises with it.
      const err = (eff: number) => {
        const q = structuredClone(c); q.drive.efficiency = eff;
        const out = drive(q, { top: wantTop, sprint: wantSprint, spin: wantSpin }); let e = 0, n = 0;
        if (wantTop) { e += (out.top!.v / FT - m.topSpeedFps!) / m.topSpeedFps!; n++; }
        if (wantSprint && out.sprint !== null) { e += (m.sprintTimeS! - out.sprint) / m.sprintTimeS!; n++; }
        if (wantSpin) { e += (out.spin - m.spinDps!) / m.spinDps!; n++; }
        return n ? e / n : 0;
      };
      c.drive.efficiency = solve(err, 0.4, 1, clamp(c.drive.efficiency, 0.4, 1), false, 0.004);
    }
  }

  // ---- final report from the fitted robot ----
  c.massKg = +c.massKg.toPrecision(4); c.comHeightIn = +c.comHeightIn.toPrecision(3);
  c.drive.mu = +c.drive.mu.toPrecision(3); c.drive.tractionMu = +c.drive.tractionMu.toPrecision(3);
  c.drive.rollingResistance = +c.drive.rollingResistance.toPrecision(3); c.drive.efficiency = +c.drive.efficiency.toPrecision(3);
  const final = drive(c, { top: wantTop, sprint: wantSprint, spin: wantSpin, coast: wantCoast });
  if (m.weightLb && m.weightLb > 0) rows.push({ label: 'Weight', unit: 'lb', measured: m.weightLb, simulated: +(c.massKg / LB).toFixed(2) });
  if (m.tipAngleDeg && m.tipAngleDeg > 2 && m.tipAngleDeg < 85) rows.push({ label: 'Tip angle', unit: '°', measured: m.tipAngleDeg, simulated: +tipAngleOf(c).toFixed(1) });
  if (m.slideRollerDeg && m.slideRollerDeg > 0 && m.slideRollerDeg < 80) rows.push({ label: 'Roller grip angle', unit: '°', measured: m.slideRollerDeg, simulated: +((Math.atan(c.drive.mu) * 180) / Math.PI).toFixed(1) });
  if (m.slideTractionDeg && m.slideTractionDeg > 0 && m.slideTractionDeg < 80) rows.push({ label: 'Traction grip angle', unit: '°', measured: m.slideTractionDeg, simulated: +((Math.atan(c.drive.tractionMu) * 180) / Math.PI).toFixed(1) });
  if (wantTop) rows.push({ label: 'Top speed', unit: 'ft/s', measured: m.topSpeedFps!, simulated: +(final.top!.v / FT).toFixed(2) });
  if (wantSprint) rows.push({ label: '6 ft sprint', unit: 's', measured: m.sprintTimeS!, simulated: final.sprint === null ? NaN : +final.sprint.toFixed(2) });
  if (wantCoast) {
    rows.push({ label: 'Coast release speed', unit: 'ft/s', measured: m.coastSpeedFps!, simulated: +(final.coast!.release / FT).toFixed(2) });
    rows.push({ label: 'Coast distance', unit: 'ft', measured: m.coastDistanceFt!, simulated: +(final.coast!.dist / FT).toFixed(2) });
  }
  if (wantSpin) rows.push({ label: 'Spin speed', unit: '°/s', measured: m.spinDps!, simulated: +final.spin.toFixed(0) });
  if (wantCoast && final.coast!.wall) notes.push('The simulated coast reached the wall, so shorten the coast test or use a lower speed.');
  if (wantSprint && final.sprint === null) notes.push('The simulated sprint reached the wall before 6 ft. Check the wheel size and gearing.');
  if (final.top?.wall) notes.push('The simulated top-speed run reached the wall. Its result may be low.');
  if (wantTop && final.top!.v / FT < m.topSpeedFps! * 0.8) notes.push('The measured top speed is well above what this gearing can reach. Check wheel size, gear ratio and motor cartridge.');
  if (!rows.length) notes.push('No usable measurements were given.');
  return { config: c, rows, notes, tests };
}
