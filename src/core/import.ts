// Reads routines from outside: files saved here, LemLib path files and code for HoloLib, LemLib, RW-Template, EZ-Template, JAR-Template or PROS. Whatever cannot be read is named, never guessed.
import { liftDeg, mend, type Routine, type Step } from './routine.ts';
import { SENSORS, clawAir, hasClaw, liftKin, type RobotConfig, type Sensor, type SensorKind } from './robot.ts';
import { refOf, type Cond } from './conds.ts';
import { mechsOf, rollers, type MechType } from './mechs.ts';
import type { XY } from './path.ts';

export interface Found { routines: Routine[]; /** lines that were left out */ left: string[]; /** where it came from, in words */ from: string }
type Pose = Routine['start'];
const MARK = 'override-sim';
/** One routine as text, to save, send to a team mate or paste back in. */
export const routineFile = (r: Routine) => JSON.stringify({ [MARK]: 1, routine: r }, null, 1);
/** `name` is used when the text has none, `start` when it does not say where the robot starts. */
export function readRoutines(text: string, name: string, start: Pose, robot?: RobotConfig): Found | string {
  const t = text.replace(/^\uFEFF/, '').trim(); if (!t) return 'There is nothing in it.';
  if (t[0] === '{' || t[0] === '[') {
    let v: unknown; try { v = JSON.parse(t); } catch { return 'This file is damaged or incomplete.'; } const o = v as { routine?: unknown; routines?: unknown; steps?: unknown }, l = Array.isArray(v) ? v : Array.isArray(o.routines) ? o.routines : o.routine ? [o.routine] : o.steps ? [v] : []; const routines = l.map(mend).filter(r => r !== null);
    return routines.length ? { routines, left: l.length > routines.length ? [`${l.length - routines.length} damaged routines`] : [], from: Array.isArray(o.routines) ? 'a BSIM backup' : 'a BSIM routine' } : 'There is no routine in this file.';
  }
  const lines = t.split(/\r?\n/).map(s => s.trim()).filter(s => s), end = lines.findIndex(s => /^endData/i.test(s)), point = /^-?[\d.]+(e-?\d+)?\s*,\s*-?[\d.]+(e-?\d+)?(\s*,.*)?$/i;
  if (end >= 0 || lines.slice(0, 3).every(s => point.test(s))) { const pts = lines.slice(0, end < 0 ? undefined : end).filter(s => point.test(s)).map(s => s.split(',').map(Number)).filter(p => p.every(Number.isFinite)); return pts.length < 2 ? 'This path has no points.' : { routines: [pathOf(pts, name)], left: [], from: 'a LemLib path' }; }
  return readCode(t, name, start, robot);
}
/** Fewer points for the same curve: only those that a line past them would miss (Ramer, Douglas, Peucker). */
export function thin(p: XY[], off: number): XY[] {
  if (p.length < 3) return p; const a = p[0], b = p.at(-1)!, d = Math.hypot(b.x - a.x, b.y - a.y); let far = 0, k = 0; p.forEach((q, i) => { const e = d < 1e-6 ? Math.hypot(q.x - a.x, q.y - a.y) : Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / d; if (e > far) { far = e; k = i; } }); return far <= off ? [a, b] : [...thin(p.slice(0, k + 1), off).slice(0, -1), ...thin(p.slice(k), off)];
}
/** Most points a path step takes from a file. */ const MOST = 24;
function pathOf(rows: number[][], name: string): Routine {
  const p = rows.map(([x, y]) => ({ x: Math.max(-63.5, Math.min(63.5, x)), y: Math.max(-63.5, Math.min(63.5, y)) })); let off = 0.4, q = thin(p, off); while (q.length > MOST + 2) q = thin(p, (off *= 1.4)); const r = (v: number) => +v.toFixed(2), a = q[0], b = q[1], z = q.at(-1)!, top = Math.max(...rows.map(k => k[2] ?? 127));
  return { name, start: { x: r(a.x), y: r(a.y), heading: Math.round((Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI + 360) % 360 }, steps: [{ t: 'path', mode: 'pursuit', points: q.slice(1, -1).map(k => ({ x: r(k.x), y: r(k.y) })), x: r(z.x), y: r(z.y), ...(top > 0 && top < 125 ? { speed: +(top / 127).toFixed(2) } : {}) }] };
}
// ---------- C++ ----------
/** Where the bracket that opens at `i` closes. */
const close = (s: string, i: number) => { const o = s[i], c = o === '(' ? ')' : '}'; let n = 0; for (let k = i; k < s.length; k++) { if (s[k] === o) n++; else if (s[k] === c && !--n) return k; } return s.length; };
const split = (s: string) => { const out: string[] = []; let n = 0, at = 0; for (let i = 0; i < s.length; i++) { if ('({'.includes(s[i])) n++; else if (')}'.includes(s[i])) n--; else if (s[i] === ',' && !n) { out.push(s.slice(at, i)); at = i + 1; } } out.push(s.slice(at)); return out.map(k => k.trim()).filter(k => k); };
const wrap = (d: number) => +((((d % 360) + 360) % 360).toFixed(2));
/** Where the statement at `i` ends, with everything that belongs to it. */
const past = (s: string, i: number): number => {
  while (/\s/.test(s[i] ?? '')) i++; if (s[i] === '{') return close(s, i) + 1; const head = /^(for|while|if|else)\b\s*/.exec(s.slice(i));
  if (head) { let k = i + head[0].length; if (s[k] === '(') k = close(s, k) + 1; k = past(s, k); const more = head[1] === 'if' && /^\s*else\b/.exec(s.slice(k)); return more ? past(s, k + more[0].length) : k; }
  let n = 0; for (; i < s.length && (n > 0 || s[i] !== ';'); i++) { if ('({'.includes(s[i])) n++; else if (')}'.includes(s[i])) n--; } return i + 1;
};
type Role = { k: 'lift' } | { k: 'wrist' } | { k: 'claw' } | { k: 'clawAir' } | { k: 'roller' } | { k: 'mech'; id: number; type: MechType } | { k: 'switch'; id: number; act: 'grip' | 'spread' | 'turn' } | { k: 'drive' };
function readCode(text: string, name: string, start: Pose, robot?: RobotConfig): Found | string {
  const s = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ').replace(/^\s*#[^\n]*/gm, ' '), names = new Map<string, number>(), left: string[] = [], routines: Routine[] = [];
  /** Objects in the robot's own code: which motor ports or 3-wire port each name stands for, when the robot is known. */
  const roles = new Map<string, Role>();
  if (robot) {
    const decl = new Map<string, { ports: number[]; adi?: string }>();
    for (const m of s.matchAll(/\b(?:MotorGroup|motor_group|Motor|motor)\s+(\w+)\s*\(([^;()]*)\)\s*;/g)) {
      const args = m[2], list = /\{([^}]*)\}/.exec(args)?.[1] ?? args.split(',')[0], nums = list.match(/\d+/g)?.map(Number) ?? [];
      const refs = nums.length ? nums : args.split(',').map(q => q.trim()).filter(q => decl.has(q));
      const ports = refs.flatMap(q => typeof q === 'number' ? [q] : decl.get(q)?.ports ?? []);
      if (ports.length) decl.set(m[1], { ports });
    }
    for (const m of s.matchAll(/\b(?:DigitalOut|digital_out)\s+(\w+)\s*\(\s*(?:Brain\.ThreeWirePort\.)?['"]?([A-Ha-h])['"]?/g)) decl.set(m[1], { ports: [], adi: m[2].toUpperCase() });
    const drive = new Set(robot.drive.groups.flatMap(g => g.motors.map(d => Math.abs(d.port)))), lift = new Set(robot.lift.motors.map(d => Math.abs(d.port)));
    for (const [nm, d] of decl) {
      if (d.adi) {
        if (hasClaw(robot) && clawAir(robot) && robot.claw.adi === d.adi) { roles.set(nm, { k: 'clawAir' }); continue; }
        let hit = false;
        for (const mech of mechsOf(robot)) { if (mech.spread && mech.spreadAdi === d.adi) { roles.set(nm, { k: 'switch', id: mech.id, act: 'spread' }); hit = true; break; } if (mech.turn !== 'none' && mech.turnBy === 'piston' && mech.turnAdi === d.adi) { roles.set(nm, { k: 'switch', id: mech.id, act: 'turn' }); hit = true; break; } if (mech.adi === d.adi && mech.type !== 'side' && mech.type !== 'intake' && mech.type !== 'conveyor') { roles.set(nm, { k: 'switch', id: mech.id, act: 'grip' }); hit = true; break; } }
        if (!hit) roles.set(nm, { k: 'switch', id: -1, act: 'grip' });
        continue;
      }
      const p = d.ports.map(Math.abs);
      if (p.some(x => drive.has(x))) { roles.set(nm, { k: 'drive' }); continue; }
      if (p.some(x => lift.has(x))) { roles.set(nm, { k: 'lift' }); continue; }
      if (robot.wrist.on && p.includes(Math.abs(robot.wrist.motor.port))) { roles.set(nm, { k: 'wrist' }); continue; }
      if (hasClaw(robot) && !clawAir(robot) && p.includes(Math.abs(robot.claw.motor.port))) { roles.set(nm, { k: 'claw' }); continue; }
      if (robot.roller.on && p.includes(Math.abs(robot.roller.motor.port))) { roles.set(nm, { k: 'roller' }); continue; }
      const mech = mechsOf(robot).find(m => m.motors.some(q => p.includes(Math.abs(q.port))));
      if (mech) roles.set(nm, { k: 'mech', id: mech.id, type: mech.type });
    }
  }
  const dirOf = (t: string | undefined) => (/^(?:rev|reverse|back)$/i.test(t ?? '') ? -1 : /^(?:fwd|forward)$/i.test(t ?? '') ? 1 : undefined), truth = (t: string | undefined) => /^true$/i.test(t ?? '') || val2(t) !== undefined && val2(t)! > 0;
  /** A number, a sign word or a simple expression in an argument. */
  function val2(t: string | undefined): number | undefined { if (t === undefined) return; const d = dirOf(t); if (d !== undefined) return d; return /^[-+]?\d*\.?\d+(?:e-?\d+)?$/i.test(t.trim()) ? Number(t) : undefined; }
  let liftH = 0, wristD = 0;
  /** A number, a constant, or a sum of them. Nothing else is worked out. */
  const val = (t: string | undefined): number | undefined => { if (t === undefined) return; let u = t.replace(/\b[A-Za-z_]\w*\b/g, k => (names.has(k) ? `(${names.get(k)})` : k)).replace(/\s+/g, '').replace(/(\d)f\b/g, '$1'); if (!/^[-+*/().\d]+$/.test(u)) return; const next = (): number => { let v = term(); while (u[0] === '+' || u[0] === '-') { const o = u[0]; u = u.slice(1); const w = term(); v = o === '+' ? v + w : v - w; } return v; }, term = (): number => { let v = one(); while (u[0] === '*' || u[0] === '/') { const o = u[0]; u = u.slice(1); const w = one(); v = o === '*' ? v * w : v / w; } return v; }, one = (): number => { if (u[0] === '-') { u = u.slice(1); return -one(); } if (u[0] === '+') { u = u.slice(1); return one(); } if (u[0] === '(') { u = u.slice(1); const v = next(); if (u[0] !== ')') return NaN; u = u.slice(1); return v; } const m = /^\d*\.?\d+\.?/.exec(u) ?? /^\d+\.?/.exec(u); if (!m) return NaN; u = u.slice(m[0].length); return parseFloat(m[0]); }; const v = next(); return u || !Number.isFinite(v) ? undefined : +v.toFixed(4); };
  for (const m of s.matchAll(/\b(?:const|constexpr|auto|double|float|int)\s+(?:(?:double|float|int|auto)\s+)?(\w+)\s*=\s*([^;,(){}]+);/g)) { const v = val(m[2]); if (v !== undefined) names.set(m[1], v); }
  const fns = [...s.matchAll(/\bvoid\s+([\w:]+)\s*\([^)]*\)\s*\{/g)].map(m => { const a = m.index + m[0].length - 1; return { name: m[1].split('::').at(-1)!, body: s.slice(a + 1, close(s, a)) }; }), parts = fns.length ? fns : [{ name: '', body: s }], drives = /(?:(?:\.|->)\s*(?:moveTo\w+|turnTo\w+|swingTo\w+|strafeTo\w+|setPose|drive_to_point|drive_to_pose|drive_distance|turn_to_angle|turn_to_point|set_coordinates|set_heading|holonomic_drive_to_pose|left_swing_to_angle|right_swing_to_angle|pid_drive_set|pid_turn_set|pid_turn_relative_set|pid_swing_set|pid_swing_relative_set|pid_odom_set|odom_xyt_set|drive_angle_set)|\b(?:boomerang|moveToPoint|strafeToPose|turnToAngle|runAsync|waitForMotion|waitUntilTraveled))\s*\(/;
  /** Turns a PROS motor or pneumatic call on a known part into a routine step. False leaves the line for the user. */
  const setPart = (role: Role, what: string, a: string[], nums: (number | undefined)[], line: string, out: Step[]): boolean => {
    const move = what === 'move' || what === 'move_voltage' || what === 'spin' || what === 'move_velocity' || what === 'run', pos = what === 'move_absolute' || what === 'move_relative' || what === 'spinToPosition' || what === 'spin_for' || what === 'spinFor', rel = what === 'move_relative' || what === 'spin_for' || what === 'spinFor', stop = what === 'stop' || what === 'brake';
    if (!move && !pos && !stop && what !== 'set') return false;
    const d = dirOf(a[0]), num = nums[0], sign = (v: number | undefined): number => (d !== undefined ? d : v === undefined ? 0 : Math.sign(v));
    const r2 = (v: number) => +v.toFixed(2);
    if (role.k === 'drive') return false;
    if (role.k === 'lift') {
      if (!pos || !robot) return stop;
      const perIn = liftDeg(robot, 1, robot.lift.motors[0]) || 1, top = liftKin(robot).topIn, now = liftH * perIn, delta = rel ? (what === 'move_relative' ? num ?? 0 : (d ?? 1) * (nums[1] ?? 0)) : 0, deg = rel ? now + delta : num ?? 0, h = Math.max(0, Math.min(top, deg / perIn));
      out.push({ t: 'lift', height: r2(h) }); liftH = h; return true;
    }
    if (role.k === 'wrist') {
      if (!pos || !robot) return stop;
      const ratio = robot.wrist.ratio || 1, delta = rel ? (what === 'move_relative' ? (num ?? 0) : (d ?? 1) * (nums[1] ?? 0)) * ratio : 0, deg = rel ? wristD + delta : (num ?? 0) * ratio;
      out.push({ t: 'wrist', deg: r2(deg) }); wristD = deg; return true;
    }
    if (role.k === 'claw') {
      if (what === 'set' || pos) return false;
      const s = sign(move && what === 'spin' ? (d ?? Math.sign(num ?? 0)) * Math.abs(num ?? 100) : num);
      if (stop || s === 0) return true; out.push({ t: 'claw', closed: s > 0 }); return true;
    }
    if (role.k === 'clawAir') {
      if (what !== 'set') return false;
      out.push({ t: 'claw', closed: truth(a[0]) }); return true;
    }
    if (role.k === 'roller') {
      if (stop) { out.push({ t: 'roller', power: 0 }); return true; }
      if (!move) return false;
      const s = sign(what === 'spin' ? (d ?? Math.sign(num ?? 0)) * Math.abs(num ?? 100) : num);
      out.push({ t: 'roller', power: s }); return true;
    }
    if (role.k === 'switch') {
      if (what !== 'set' || role.id < 0) return false;
      out.push({ t: 'mech', id: role.id, act: role.act, v: truth(a[0]) ? 1 : 0 }); return true;
    }
    if (role.k === 'mech') {
      if (rollers(role.type)) {
        if (stop) { out.push({ t: 'mech', id: role.id, act: 'run', v: 0 }); return true; }
        if (!move) return false;
        const raw = what === 'spin' || what === 'run' ? (d ?? Math.sign(num ?? 0)) * Math.abs(num ?? 100) : what === 'move' ? (num ?? 0) / 127 * 100 : (num ?? 0) / 12000 * 100;
        out.push({ t: 'mech', id: role.id, act: 'run', v: Math.round(Math.max(-100, Math.min(100, raw))) }); return true;
      }
      if (stop) return true;
      if (what === 'set') { out.push({ t: 'mech', id: role.id, act: 'grip', v: truth(a[0]) ? 1 : 0 }); return true; }
      if (!move) return false;
      const s = sign(num); if (s === 0) return true; out.push({ t: 'mech', id: role.id, act: 'grip', v: s > 0 ? 1 : 0 }); return true;
    }
    return false;
  };
  // ---- sensor reads in PROS-style conditions ----
  const HUES: Record<'red' | 'blue' | 'yellow', [number, number]> = { red: [335, 20], blue: [185, 230], yellow: [35, 70] };
  const senses = new Map<string, Sensor>();
  if (robot) {
    for (const q of robot.sensors) { if (SENSORS[q.kind].wire === 'smart') senses.set(`sim_s${q.port}`, q); else senses.set(`sim_s${q.port ? `${q.port}_` : ''}${q.adi}`, q); }
    const kinds: Record<string, SensorKind> = { Distance: 'distance', Optical: 'optical', Rotation: 'rotation', Imu: 'imu', Gps: 'gps', Vision: 'vision', AIVision: 'aivision' };
    for (const m of s.matchAll(/\b(Distance|Optical|Rotation|Imu|Gps|Vision|AIVision)\s+(\w+)\s*\(\s*(-?\d+)/g)) { const q = robot.sensors.find(k => k.kind === kinds[m[1]] && Math.abs(k.port) === Math.abs(Number(m[3]))); if (q) senses.set(m[2], q); }
    const adi: [string, SensorKind[]][] = [['DigitalIn', ['switch']], ['AnalogIn', ['line', 'pot', 'accel']], ['Gyro', ['gyro']], ['Encoder', ['encoder']], ['Ultrasonic', ['ultrasonic']]];
    for (const m of s.matchAll(/\b(DigitalIn|AnalogIn|Gyro|Encoder|Ultrasonic)\s+(\w+)\s*\(([^;]*?)\)/g)) {
      const k = adi.find(q => q[0] === m[1]), arg = m[3], port = /Brain\.ThreeWirePort\.([A-H])/.exec(arg)?.[1] ?? /['"]([A-Ha-h])['"]/.exec(arg)?.[1]?.toUpperCase(); if (!k || !port) continue;
      const q = robot.sensors.find(x => x.adi === port && k[1].includes(x.kind)); if (q) senses.set(m[2], q);
    }
  }
  type Got = { s?: Sensor; lift?: boolean; read?: string; mul: number };
  /** A sensor value in PROS code, or the lift's motor position, with the factor that turns its raw number into the number the editor shows. */
  const numRead = (t: string, whole: string): Got | undefined => {
    t = t.trim();
    const had = (re: RegExp) => re.test(whole);
    let m = /^sim_sonic\(\s*(\w+)\.get_value\(\)\s*\)$/.exec(t); if (m) { const q = senses.get(m[1]); if (q) return { s: q, read: 'dist', mul: 1 }; }
    m = /^sim_patch\(\s*(\w+)\s*(?:,([^)]*))?\)$/.exec(t); if (m) { const q = senses.get(m[1]); if (q) { const rest = m[2] ?? '';
      if (q.kind === 'aivision') { const obj = /object\s*,\s*(\d+)/.exec(rest); if (obj) return { s: q, read: Number(obj[1]) === 1 ? 'cup' : 'pin', mul: 1 }; const c = /color\s*,\s*(\d+)/.exec(rest); if (c) return { s: q, read: ['red', 'blue', 'yellow'][Number(c[1]) - 1] ?? 'red', mul: 1 }; }
      const n = /(\d+)\s*$/.exec(rest); return { s: q, read: ['red', 'blue', 'yellow'][(Number(n?.[1] ?? 1) - 1) % 3], mul: 1 }; } }
    m = /^(\w+)\s*(?:\.|->)\s*(get_position|get_angle|get_velocity|get_hue|get_proximity|get_brightness|get_rotation|get_heading|get_pitch|get_roll|get_gyro_rate|get_value|get|get_distance|get_error|pressed)\s*\([^()]*\)(?:\s*\.\s*([xyz])\b)?/.exec(t);
    if (m) {
      const [, name, meth, ax] = m, role = roles.get(name);
      if (role?.k === 'lift' && meth === 'get_position' && robot) { const per = liftDeg(robot, 1, robot.lift.motors[0]) || 1; return { lift: true, mul: 1 / per }; }
      const q = senses.get(name); if (!q) return;
      const mk = (read: string, mul = 1): Got => ({ s: q, read, mul });
      switch (q.kind) {
        case 'distance': return meth === 'get' || meth === 'get_distance' ? mk('dist', had(/\/\s*25\.4\b/) ? 1 : 1 / 25.4) : undefined;
        case 'optical': return meth === 'get_hue' ? mk('hue') : meth === 'get_proximity' ? mk('near') : meth === 'get_brightness' ? mk('bright', had(/\*\s*100\b/) ? 1 : 100) : undefined;
        case 'rotation': return meth === 'get_position' ? mk('angle', had(/\/\s*100(?:\.0)?\b/) ? 1 : 0.01) : meth === 'get_angle' ? mk('angle') : meth === 'get_velocity' ? mk('speed', had(/\/\s*100(?:\.0)?\b/) ? 1 : 0.01) : undefined;
        case 'encoder': return meth === 'get_value' || meth === 'get' ? (q.reads === 'wheel' ? mk('rolled', (Math.PI * (q.dia ?? 2)) / 360) : mk('angle')) : undefined;
        case 'pot': return meth === 'get_value' ? mk('angle') : undefined;
        case 'line': return meth === 'get_value' ? mk('line') : undefined;
        case 'accel': return meth === 'get_value' ? mk('accel') : undefined;
        case 'ultrasonic': return meth === 'get_value' ? mk('dist', had(/sim_sonic\s*\(/) ? 1 : 1 / 254) : undefined;
        case 'switch': return meth === 'get_value' || meth === 'pressed' ? mk('pressed') : undefined;
        case 'imu': return meth === 'get_rotation' || meth === 'get_heading' ? mk('turned') : meth === 'get_pitch' ? mk('pitch') : meth === 'get_roll' ? mk('roll') : meth === 'get_gyro_rate' ? mk('rate') : undefined;
        case 'gyro': return meth === 'get_value' ? mk('turned', had(/\/\s*10(?:\.0)?\b/) ? 1 : 0.1) : undefined;
        case 'gps': return meth === 'get_position' ? (ax === 'y' ? mk('y', had(/\/\s*0\.0254\b/) ? 1 : 1 / 0.0254) : mk('x', had(/\/\s*0\.0254\b/) ? 1 : 1 / 0.0254)) : meth === 'get_error' ? mk('error', had(/\/\s*0\.0254\b/) ? 1 : 1 / 0.0254) : undefined;
      }
      return;
    }
    m = /^pros::c::(\w+)\s*\(([^)]*)\)/.exec(t); if (m && robot) {
      const fn = m[1], args = split(m[2]), first = args[0]?.trim() ?? '', smart = (kind: SensorKind) => robot!.sensors.find(q => q.kind === kind && SENSORS[kind].wire === 'smart' && Math.abs(q.port) === Math.abs(Number(first))), adiChar = (a: string[]) => a.map(x => /^['"]([A-Ha-h])['"]$/.exec(x.trim())?.[1]?.toUpperCase()).find(Boolean);
      let q: Sensor | undefined, read: string | undefined, mul = 1;
      if (fn === 'optical_get_hue') { q = smart('optical'); read = 'hue'; }
      else if (fn === 'optical_get_proximity') { q = smart('optical'); read = 'near'; }
      else if (fn === 'optical_get_brightness') { q = smart('optical'); read = 'bright'; mul = had(/\*\s*100\b/) ? 1 : 100; }
      else if (fn === 'distance_get') { q = smart('distance'); read = 'dist'; mul = had(/\/\s*25\.4\b/) ? 1 : 1 / 25.4; }
      else if (fn === 'imu_get_rotation' || fn === 'imu_get_heading') { q = smart('imu'); read = 'turned'; }
      else if (fn === 'imu_get_pitch') { q = smart('imu'); read = 'pitch'; }
      else if (fn === 'imu_get_roll') { q = smart('imu'); read = 'roll'; }
      else if (fn === 'rotation_get_position') { q = smart('rotation'); read = 'angle'; mul = had(/\/\s*100(?:\.0)?\b/) ? 1 : 0.01; }
      else if (fn === 'rotation_get_angle') { q = smart('rotation'); read = 'angle'; }
      else if (fn === 'rotation_get_velocity') { q = smart('rotation'); read = 'speed'; mul = had(/\/\s*100(?:\.0)?\b/) ? 1 : 0.01; }
      else if (fn === 'adi_analog_read' || fn === 'adi_analog_read_calibrated') { const c = adiChar(args); q = c ? robot.sensors.find(x => x.adi === c && (x.kind === 'pot' || x.kind === 'line' || x.kind === 'accel')) : undefined; read = q?.kind === 'pot' ? 'angle' : q?.kind === 'line' ? 'line' : q ? 'accel' : undefined; }
      else if (fn === 'adi_digital_read' || fn === 'adi_digital_get_new_press') { const c = adiChar(args); q = c ? robot.sensors.find(x => x.adi === c && x.kind === 'switch') : undefined; read = 'pressed'; }
      if (q && read) return { s: q, read, mul };
    }
    return;
  };
  const stripP = (t: string) => { let q = t.trim(); for (;;) { if (q[0] !== '(') return q; let d = 0, j = 0; for (; j < q.length; j++) { if (q[j] === '(') d++; else if (q[j] === ')' && --d === 0) break; } if (j !== q.length - 1) return q; q = q.slice(1, -1).trim(); } };
  const splitTop = (t: string, sep: string) => { const out: string[] = []; let d = 0, last = 0; for (let i = 0; i < t.length; i++) { const c = t[i]; if (c === '(' || c === '[') d++; else if (c === ')' || c === ']') d--; else if (d === 0 && t.startsWith(sep, i)) { out.push(t.slice(last, i)); last = i + sep.length; i += sep.length - 1; } } out.push(t.slice(last)); return out; };
  const neg = (q: Cond): Cond => (q.c === 'not' && q.of.length === 1 ? q.of[0] : { c: 'not', of: [q] });
  /** The editor condition for a PROS-style sensor expression, or undefined when the expression is not one it can read. */
  const condOf = (raw: string): Cond | undefined => {
    const t = stripP(raw); if (!t) return;
    const ors = splitTop(t, '||'); if (ors.length > 1) { const of = ors.map(q => condOf(q)); return of.every(Boolean) ? { c: 'any', of: of as Cond[] } : undefined; }
    const ands = splitTop(t, '&&'); if (ands.length > 1) { const of = ands.map(q => condOf(q)); return of.every(Boolean) ? { c: 'all', of: of as Cond[] } : undefined; }
    if (t[0] === '!') { const q = condOf(t.slice(1)); if (q) return neg(q); }
    const sSees = /^sim_sees\(\s*(\w+)\s*,\s*([-\d.]+)\s*,\s*([-\d.]+)\s*\)$/.exec(t);
    if (sSees) { const q = senses.get(sSees[1]), key = (Object.keys(HUES) as ('red' | 'blue' | 'yellow')[]).find(k => Math.abs(HUES[k][0] - Number(sSees[2])) < 1 && Math.abs(HUES[k][1] - Number(sSees[3])) < 1); return q && key ? { c: 'sensor', at: refOf(q), read: key, cmp: 'yes' } : undefined; }
    { const m = /^sim_tag\(\s*(\w+)\s*\)$/.exec(t), q = m && senses.get(m[1]); if (q) return { c: 'sensor', at: refOf(q), read: 'tag', cmp: 'yes' }; }
    { const m = /^(\w+)\s*(?:\.|->)\s*get_color\(\s*\)\s*(==|!=)\s*(?:pros::Color::|COLOR_)?(\w+)/i.exec(t); if (m) { const q = senses.get(m[1]), c = /^(red|blue|yellow)/i.exec(m[3])?.[1]?.toLowerCase(); if (q && c) return { c: 'sensor', at: refOf(q), read: c, cmp: m[2] === '!=' ? 'no' : 'yes' }; } }
    { const m = /^(\w+)\s*(?:\.|->)\s*(?:get_value|pressed)\(\s*\)$/.exec(t), q = m && senses.get(m[1]); if (q?.kind === 'switch') return { c: 'sensor', at: refOf(q), read: 'pressed', cmp: 'yes' }; }
    let op: string | undefined, at = -1; for (let i = 0, d = 0; i < t.length; i++) { const c = t[i]; if (c === '(') d++; else if (c === ')') d--; else if (d === 0) { const two = t.slice(i, i + 2); if (['<=', '>=', '==', '!='].includes(two)) { op = two; at = i; break; } if (c === '<' || c === '>') { op = c; at = i; break; } } }
    if (!op || at < 0) return;
    const lhs = stripP(t.slice(0, at)), rhs = stripP(t.slice(at + op.length)), L = numRead(lhs, t), R = numRead(rhs, t), lv = L ? undefined : val(lhs), rv = R ? undefined : val(rhs);
    const holds = (x: number, o: string, y: number) => (o === '<' ? x < y : o === '>' ? x > y : o === '<=' ? x <= y : o === '>=' ? x >= y : o === '==' ? x === y : x !== y);
    const put = (g: Got, o: string, raw: number): Cond | undefined => {
      const q = g.s!;
      if (g.lift) { const cmp = o === '<' || o === '<=' ? 'lt' : o === '>' || o === '>=' ? 'gt' : undefined; return cmp ? { c: 'lift', cmp, inches: +Math.max(0, raw * g.mul).toFixed(2) } : undefined; }
      if (q.kind === 'switch') return { c: 'sensor', at: refOf(q), read: 'pressed', cmp: holds(1, o, raw) ? 'yes' : 'no' };
      const cmp = o === '<' || o === '<=' ? 'lt' : o === '>' || o === '>=' ? 'gt' : undefined;
      return cmp ? { c: 'sensor', at: refOf(q), read: g.read!, cmp, v: +(raw * g.mul).toFixed(2) } : undefined;
    };
    if (L && rv !== undefined) return put(L, op, rv);
    if (R && lv !== undefined && R.lift) { const inv = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' }[op]; return inv ? put(R, inv, lv) : undefined; }
    if (R && lv !== undefined) { const inv = { '<': '>', '>': '<', '<=': '>=', '>=': '<=' }[op]; return inv ? put(R, inv, lv) : undefined; }
    return;
  };
  for (const f of parts.filter(q => fns.length < 2 || drives.test(q.body))) {
    const from = { ...start }, steps: Step[] = []; let told = false;
    // JAR-Template and EZ-Template count angles and odometry points from where the robot starts, clockwise-positive, unless the code puts the odometry on the field.
    const cur = { x: from.x, y: from.y, h: from.heading }; let base = start.heading, abs = false;
    const place = () => { cur.x = from.x; cur.y = from.y; cur.h = from.heading; };
    /** A point in the robot's own frame, as a point of the field. */
    const put = (x: number, y: number) => { if (abs) return { x: +x.toFixed(2), y: +y.toFixed(2) }; const a = (base * Math.PI) / 180; return { x: +(from.x + x * Math.cos(a) + y * Math.sin(a)).toFixed(2), y: +(from.y - x * Math.sin(a) + y * Math.cos(a)).toFixed(2) }; };
    const ang = (d: number) => wrap(base + d), ezSpd = (v?: number) => (v !== undefined && v > 0 && v < 127 ? { speed: +Math.max(0.05, v / 127).toFixed(2) } : {});
    /** The point of a call like pid_turn_set({24, 24}, fwd, 90) or pid_odom_set({{24, 48}, fwd, 110}). */
    const pose0 = (t?: string) => { const m = t && /^\s*\{?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,\s*(-?[\d.]+))?\s*\}?\s*$/.exec(t); return m ? { x: +m[1], y: +m[2], t: m[3] !== undefined ? +m[3] : undefined } : undefined; };
    const walk = (b: string): Step[] => {
      const out: Step[] = []; let i = 0; const odd = (t: string) => { const k = t.replace(/\s+/g, ' ').trim(); if (!k) return; left.push(k); out.push({ t: 'wait', ms: 0, note: `Was: ${k}`.slice(0, 120) }); };
      while (i < b.length) {
        if (/[\s;}]/.test(b[i])) { i++; continue; }
        const asyncCall = /^(?:pros::)?(?:runAsync|Task)\b\s*\(/.exec(b.slice(i));
        if (asyncCall) { const k = i + asyncCall[0].length - 1, e = close(b, k), inner = b.slice(k + 1, e), bs = inner.indexOf('{'), be = bs >= 0 ? close(inner, bs) : -1; if (bs >= 0) { const kids = walk(inner.slice(bs + 1, be)); for (const kid of kids) if ((kid.t === 'move' || kid.t === 'path') && kid.wait === undefined) kid.wait = false; out.push(...kids); } else odd(`${asyncCall[0]}${inner})`); i = e + 1; if (b[i] === ';') i++; continue; }
        const head = /^(for|while|if|else)\b\s*/.exec(b.slice(i));
        if (head) { let k = i + head[0].length, cond = ''; if (b[k] === '(') { const e = close(b, k); cond = b.slice(k + 1, e); k = e + 1; } while (/\s/.test(b[k] ?? '')) k++; const braces = b[k] === '{', e = past(b, k); if (head[1] === 'else') { odd(`else ${b.slice(k, e)}`); i = e; continue; } /* one of two ways only, never both */ const mark = left.length, kids = walk(b.slice(braces ? k + 1 : k, braces ? e - 1 : e)), inner = left.splice(mark), n = head[1] === 'for' ? /=\s*0\s*;\s*\w+\s*<\s*([^;]+);/.exec(cond) : null, stop = n && /^(.+?)\s*&&\s*!\(([\s\S]+)\)$/.exec(n[1].trim());
          if (head[1] === 'if') { const q = condOf(cond); if (q) {
            out.push({ t: 'if', on: q, n: kids.length }); left.push(...inner); out.push(...kids); let end = e;
            const mElse = /^\s*else\b\s*/.exec(b.slice(end)); if (mElse) { const ek = end + mElse[0].length; if (b[ek] === '{') { const ee = past(b, ek), mark2 = left.length, ekids = walk(b.slice(ek + 1, ee - 1)), einner = left.splice(mark2); if (ekids.length) { out.push({ t: 'else', n: ekids.length }); left.push(...einner); out.push(...ekids); end = ee; } } }
            i = end; continue; } }
          if (head[1] === 'while') { const q = condOf(cond); if (q) { const times = Math.max(1, Math.min(50, Math.floor(300 / Math.max(1, kids.length)))); out.push({ t: 'repeat', times, on: neg(q), n: kids.length }); left.push(...inner); out.push(...kids); i = e; continue; } }
          if (head[1] === 'for' && n) { const lim = stop ? stop[1].trim() : n[1].trim(), times = val(lim), q = stop ? condOf(stop[2]) : undefined;
            if (times !== undefined && times >= 1 && times <= 50 && Number.isInteger(times) && (!stop || q)) { out.push({ t: 'repeat', times, ...(q ? { on: q } : {}), n: kids.length }); left.push(...inner); out.push(...kids); i = e; continue; } }
          odd(`${head[1]} (${cond.trim()})`); left.push(...inner); out.push(...kids); i = e; continue; }
        let e = i, n = 0; while (e < b.length && (n > 0 || b[e] !== ';')) { if ('({'.includes(b[e])) n++; else if (')}'.includes(b[e])) n--; e++; } const line = b.slice(i, e).trim(); i = e + 1; statement(line, out, odd);
      } return out;
    };
    const statement = (line: string, out: Step[], odd: (t: string) => void) => {
      if (!line || /^(?:static\s+)?(?:const|constexpr|auto|double|float|int|bool)\b/.test(line) || /^return\b/.test(line) || /^(?:static\s+)?(?:pros::\w+(?:::\w+)*\s+)?(?:MotorGroup|Motor|DigitalOut|Distance|Optical|Rotation|Imu|Gps|Vision|AIVision|DigitalIn|AnalogIn|Gyro|Encoder|Ultrasonic)\b/.test(line) || /^(?:motor|motor_group|digital_out)\s+\w+\s*[({]/.test(line)) return; const m = /^(?:([\w:]+)\s*(\.|->|::)\s*)?(\w+)\s*\(([\s\S]*)\)$/.exec(line); if (!m) return odd(line);
      const what = m[3], a = split(m[4]), nums = a.map(val), opts = a.find(k => k.startsWith('{')) ?? '', opt = (k: string) => new RegExp(`\\.${k}\\s*=\\s*([^,}]+)`).exec(opts)?.[1].trim(), last = out.at(-1), rest = (k: number) => nums.slice(k).find(v => v !== undefined), time = (k: number) => { const v = val(opt('timeout')) ?? rest(k); return v && v >= 100 && v !== 5000 ? { timeout: Math.min(30, v / 1000) } : {}; };
      const speed = () => { const v = val(opt('maxSpeed') ?? opt('maxTranslationSpeed')); return v && v > 0 && v < 127 ? { speed: +Math.max(0.05, v / 127).toFixed(2) } : {}; }, back = opt('forwards') === 'false', sync = a.at(-1) === 'false', way = /COUNTERCLOCKWISE|CCW/.test(opts) ? { way: 'left' as const } : /CLOCKWISE|CW/.test(opts) ? { way: 'right' as const } : {}, pass = (val(opt('minSpeed')) ?? 0) > 0 ? { through: true } : {}, xy = nums[0] !== undefined && nums[1] !== undefined;
      if (what === 'delay' && nums[0] !== undefined) out.push({ t: 'wait', ms: Math.max(0, Math.min(60000, nums[0])) });
      else if (m[1] === 'task' && what === 'sleep' && nums[0] !== undefined) out.push({ t: 'wait', ms: Math.max(0, Math.min(60000, nums[0])) }); // VEXcode
      else if (what === 'setPose' && xy && nums[2] !== undefined) { if (!told && !out.length) { told = true; Object.assign(from, { x: nums[0], y: nums[1], heading: wrap(nums[2]) }); place(); } else odd(line); }
      else if ((what === 'set_coordinates' || what === 'odom_xyt_set') && xy && nums[2] !== undefined) { if (!told && !out.length) { told = true; abs = true; base = 0; Object.assign(from, { x: nums[0], y: nums[1], heading: wrap(nums[2]) }); place(); } else odd(line); } // JAR and EZ now count from the field, as here
      else if (what === 'moveToPoint' && xy && !(m[1] === undefined && a.length >= 3 && /^-?\d+$/.test(a[2] ?? '') && Math.abs(Number(a[2])) === 1)) out.push({ t: 'move', x: nums[0]!, y: nums[1]!, ...speed(), ...pass, ...(back ? { dir: 'back' } : {}), ...time(2), ...(sync ? {} : { wait: false }) });
      else if ((what === 'moveToPose' || what === 'strafeToPose') && xy && nums[2] !== undefined) out.push({ t: 'move', x: nums[0]!, y: nums[1]!, heading: wrap(nums[2]), ...speed(), ...pass, ...(back ? { dir: 'back' } : {}), ...time(3), ...(sync || a[4] === 'false' ? {} : { wait: false }) });
      else if (what === 'turnToHeading' && nums[0] !== undefined) out.push({ t: 'turn', heading: wrap(nums[0]), ...way, ...speed(), ...time(1) });
      else if (what === 'turnToPoint' && xy) out.push({ t: 'turn', heading: 0, at: { x: nums[0]!, y: nums[1]! }, ...(back ? { tail: true } : {}), ...way, ...speed(), ...time(2) });
      else if (what === 'swingToHeading' && nums[0] !== undefined) out.push({ t: 'turn', heading: wrap(nums[0]), swing: /RIGHT/.test(a[1] ?? '') ? 'right' : 'left', ...way, ...speed(), ...time(2) });
      else if (what === 'swingToPoint' && xy) out.push({ t: 'turn', heading: 0, at: { x: nums[0]!, y: nums[1]! }, swing: /RIGHT/.test(a[2] ?? '') ? 'right' : 'left', ...(back ? { tail: true } : {}), ...way, ...speed(), ...time(3) });
      // JAR-Template: inches and degrees, field-centric, every call blocks.
      else if (what === 'turn_to_angle' && nums[0] !== undefined) { const h = ang(nums[0]); cur.h = h; out.push({ t: 'turn', heading: h }); }
      else if (what === 'drive_distance' && nums[0] !== undefined) { const d = nums[0], r = (cur.h * Math.PI) / 180; cur.x = +(cur.x + d * Math.sin(r)).toFixed(2); cur.y = +(cur.y + d * Math.cos(r)).toFixed(2); out.push({ t: 'move', x: cur.x, y: cur.y }); }
      else if ((what === 'left_swing_to_angle' || what === 'right_swing_to_angle') && nums[0] !== undefined) { const h = ang(nums[0]); cur.h = h; out.push({ t: 'turn', heading: h, swing: what === 'left_swing_to_angle' ? 'left' : 'right' }); }
      else if (what === 'drive_to_point' && xy) { const p = put(nums[0]!, nums[1]!); cur.x = p.x; cur.y = p.y; out.push({ t: 'move', x: p.x, y: p.y }); }
      else if (what === 'drive_to_pose' && xy && nums[2] !== undefined) { const p = put(nums[0]!, nums[1]!), h = ang(nums[2]); cur.x = p.x; cur.y = p.y; cur.h = h; out.push({ t: 'move', x: p.x, y: p.y, heading: h }); }
      else if (what === 'turn_to_point' && xy) out.push({ t: 'turn', heading: 0, at: put(nums[0]!, nums[1]!), ...(nums[2] !== undefined && Math.abs(nums[2]) > 90 ? { tail: true } : {}) });
      else if (what === 'holonomic_drive_to_pose' && xy) { const p = put(nums[0]!, nums[1]!), h = nums[2] !== undefined ? ang(nums[2]) : undefined; cur.x = p.x; cur.y = p.y; if (h !== undefined) cur.h = h; out.push({ t: 'move', x: p.x, y: p.y, ...(h !== undefined ? { heading: h } : {}) }); }
      else if (what === 'set_heading' && nums[0] !== undefined) cur.h = ang(nums[0]); // a setter, so no step
      // EZ-Template: pid motions do not block until chassis.pid_wait(), which carries on with nothing.
      else if (what === 'pid_drive_set' && nums[0] !== undefined) { const d = nums[0], r = (cur.h * Math.PI) / 180; cur.x = +(cur.x + d * Math.sin(r)).toFixed(2); cur.y = +(cur.y + d * Math.cos(r)).toFixed(2); out.push({ t: 'move', x: cur.x, y: cur.y, ...ezSpd(nums[1]) }); }
      else if (what === 'pid_turn_set') { const p = pose0(a[0]); if (p) out.push({ t: 'turn', heading: 0, at: put(p.x, p.y), ...(/rev/i.test(a[1] ?? '') ? { tail: true } : {}) }); else if (nums[0] !== undefined) { const h = ang(nums[0]); cur.h = h; out.push({ t: 'turn', heading: h, ...ezSpd(nums[1]) }); } else odd(line); }
      else if (what === 'pid_turn_relative_set' && nums[0] !== undefined) { cur.h = wrap(cur.h + nums[0]); out.push({ t: 'turn', heading: cur.h, ...ezSpd(nums[1]) }); }
      else if (what === 'pid_swing_set' && nums[1] !== undefined) { const h = ang(nums[1]); cur.h = h; out.push({ t: 'turn', heading: h, swing: /RIGHT/i.test(a[0] ?? '') ? 'right' : 'left', ...ezSpd(nums[2]) }); }
      else if (what === 'pid_swing_relative_set' && nums[1] !== undefined) { cur.h = wrap(cur.h + nums[1]); out.push({ t: 'turn', heading: cur.h, swing: /RIGHT/i.test(a[0] ?? '') ? 'right' : 'left', ...ezSpd(nums[2]) }); }
      else if (what === 'pid_odom_set') { const body = a.join(','), pts = [...body.matchAll(/\{\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*(?:,\s*(-?[\d.]+))?\s*\}/g)].map(k => ({ x: +k[1], y: +k[2], t: k[3] !== undefined ? +k[3] : undefined })), rev = /\b(?:ez::)?rev(?:erse)?\b/i.test(body), sp = /(?:fwd|forward|rev|reverse)\s*,\s*(\d+)/i.exec(body)?.[1];
        if (!pts.length) odd(line); else if (pts.length === 1) { const p = put(pts[0].x, pts[0].y), h = pts[0].t !== undefined ? ang(pts[0].t) : undefined; cur.x = p.x; cur.y = p.y; if (h !== undefined) cur.h = h; out.push({ t: 'move', x: p.x, y: p.y, ...(h !== undefined ? { heading: h } : rev ? { dir: 'back' as const } : {}), ...ezSpd(sp ? +sp : undefined) }); }
        else { const q = pts.map(k => put(k.x, k.y)), z = q.at(-1)!, h = pts.at(-1)!.t !== undefined ? ang(pts.at(-1)!.t!) : undefined; cur.x = z.x; cur.y = z.y; if (h !== undefined) cur.h = h; out.push({ t: 'path', mode: 'pursuit', points: q.slice(0, -1), x: z.x, y: z.y, ...(h !== undefined ? { heading: h } : {}), ...ezSpd(sp ? +sp : undefined) }); } }
      else if (what === 'drive_angle_set' && nums[0] !== undefined) base = wrap(base - nums[0]); // a setter, so no step
      // RW-Template: moves take a direction of 1 or -1, and runAsync / waitForMotion say when they block.
      else if (what === 'turnToAngle' && nums[0] !== undefined) out.push({ t: 'turn', heading: wrap(nums[0]), ...time(1) });
      else if (what === 'boomerang' && xy) out.push({ t: 'move', x: nums[0]!, y: nums[1]!, heading: nums[3] !== undefined ? wrap(nums[3]) : undefined, ...(nums[2] !== undefined && nums[2] < 0 ? { dir: 'back' as const } : {}), ...time(5) });
      else if (what === 'moveToPoint' && xy && a.length >= 3 && /^-?\d+$/.test(a[2] ?? '') && Math.abs(Number(a[2])) === 1 && (a.length >= 4 || nums[0] !== undefined)) out.push({ t: 'move', x: nums[0]!, y: nums[1]!, ...(Number(a[2]) < 0 ? { dir: 'back' as const } : {}), ...(nums[3] !== undefined && nums[3] >= 100 ? { timeout: Math.min(30, nums[3] / 1000) } : {}), ...(a[4] === 'false' ? { wait: false } : {}) });
      else if (what === 'sim_wait') { const lam = /return\s+([\s\S]+?);?\s*}\s*$/.exec(a[0] ?? ''), q = lam ? condOf(lam[1]) : undefined, ms = nums[1] ?? 3000; if (q) out.push({ t: 'until', on: q, timeout: Math.max(0.1, Math.min(30, ms / 1000)) }); else odd(line); }
      else if ((what === 'waitUntil' || what === 'waitUntilTraveled') && nums[0] !== undefined) out.push({ t: 'until', on: { c: 'driven', inches: Math.max(0, Math.min(200, nums[0])) }, timeout: 5 });
      else if ((what === 'waitUntil' || what === 'waitFor') && a[0] !== undefined) { const q = condOf(a.join(',')); if (q) out.push({ t: 'until', on: q, timeout: 5 }); else odd(line); }
      else if (what === 'waitUntilDone' || what === 'waitForMotion') { if (last?.t === 'move') delete last.wait; else if (out.some(k => k.t === 'move' && k.wait === false)) out.push({ t: 'until', on: { c: 'arrived' }, timeout: 5 }); }
      // PROS motor and pneumatic calls on an object the robot knows: its working parts become leaves, lift and wrist as the simulator commands them.
      else if (m[1] && roles.has(m[1]) && setPart(roles.get(m[1])!, what, a, nums, line, out)) { return; }
      else if (what !== 'calibrate' && what !== 'setBrakeMode' && what !== 'pid_wait' && what !== 'set_led_pwm' && what !== 'enable_detection_types' && what !== 'set_color' && what !== 'set_signature') odd(line); // EZ-Template motions wait on pid_wait, which carries on with nothing
    };
    steps.push(...walk(f.body)); steps.forEach((k, j) => { const n = steps[j + 1]; if (k.t === 'move' && k.wait === false && (!n || n.t === 'move' || n.t === 'turn' || n.t === 'path')) delete k.wait; }); // the next drive waits for it anyway
    const home = !from.x && !from.y; if (steps.some(k => k.t === 'move' && Math.max(Math.abs(k.x), Math.abs(k.y)) > (home ? 144 : 72))) return 'Some of these points are outside the field. Coordinates have to be in inches from the centre of the field, as LemLib uses them. JAR-Template and EZ-Template points are taken from where the robot starts unless the code sets the odometry.';
    if (!told && !steps.some(k => k.t === 'move' || k.t === 'turn')) continue;
    const got = mend({ name: f.name || name, start: from, steps }); if (got) routines.push(got);
  }
  return routines.length ? { routines, left: [...new Set(left)], from: 'C++ code' } : 'No drives were found in this text. It can read BSIM files, LemLib path files, and code for HoloLib, LemLib, RW-Template, EZ-Template, JAR-Template or PROS, such as chassis.moveToPoint(10, 20, 4000), chassis.drive_to_point(10, 20), chassis.pid_odom_set({{10, 20}, fwd, 110}) or boomerang(10, 20, 1, 90, 0.5, 1000).';
}
/** Code often counts from where the robot starts, with 0 as straight ahead. This puts such a routine where the robot really starts. */
export function placedAt(r: Routine, s: Pose): Routine {
  const a = (s.heading * Math.PI) / 180, on = <T extends XY>(p: T): T => ({ ...p, x: +(s.x + p.x * Math.cos(a) + p.y * Math.sin(a)).toFixed(2), y: +(s.y - p.x * Math.sin(a) + p.y * Math.cos(a)).toFixed(2) }), turn = <T extends { heading?: number }>(p: T): T => (p.heading === undefined ? p : { ...p, heading: wrap(p.heading + s.heading) });
  return { ...r, start: turn(on(r.start)), steps: r.steps.map((k): Step => (k.t === 'move' ? turn(on(k)) : k.t === 'path' ? turn({ ...on(k), points: k.points.map(on) }) : k.t === 'turn' ? turn(k.at ? { ...k, at: on(k.at) } : k) : k)) };
}
