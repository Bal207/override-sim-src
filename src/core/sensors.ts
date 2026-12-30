// Every V5 and 3-wire sensor. Each reads the physics state from its own place on the robot, at about the real update rate.
// Noise sizes, camera angles and light levels are estimates; noise.sensors scales the noise (0 = perfect).
import { GOALS, IN, QUADS, TOGGLES, TOGGLE_LEN, TOGGLE_Z, quadAlliance, type Color } from './field.ts';
import { isArm, SENSORS, type Sensor } from './robot.ts';
import { mountOrigin } from './parts.ts';
import shapes from './shapes.json' with { type: 'json' };
import { gauss, type RobotSim, type V3 } from './sim.ts';

export type Rgb = [number, number, number];
export const COLORS: Record<Color | 'gray' | 'clear' | 'tile' | 'white' | 'dark' | 'wall' | 'black', Rgb> = { R: [208, 18, 44], B: [0, 134, 207], Y: [246, 210, 0], gray: [59, 64, 68], clear: [214, 224, 229], tile: [142, 146, 148], white: [238, 240, 240], dark: [40, 43, 46], wall: [190, 197, 201], black: [28, 29, 31] };
/** Something a camera sees, in 0..1 of the picture, x right and y down. Kind 0 is a patch of colour, 1 a whole object (0 pin, 1 cup), 2 an AprilTag. */
export interface Blob { kind: 0 | 1 | 2; id: number; rgb: Rgb; x: number; y: number; w: number; h: number; tag?: number[] }
export interface Reading { v: number[]; text: string; blobs?: Blob[]; beam?: [V3, V3] }
export const VISION_FOV = { vision: [61, 41], aivision: [74, 63] } as const;

const D = Math.PI / 180, add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k], sub = (a: V3, b: V3): V3 => add(a, b, -1), dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a: V3) => Math.sqrt(dot(a, a)), cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: V3): V3 => { const n = len(a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
export function hsv([r, g, b]: Rgb) { const M = Math.max(r, g, b), m = Math.min(r, g, b), d = M - m; let h = 0; if (d) h = M === r ? ((g - b) / d) % 6 : M === g ? (b - r) / d + 2 : (r - g) / d + 4; return { h: (h * 60 + 360) % 360, s: M ? d / M : 0, v: M / 255 }; }
const onTape = (x: number, y: number) => (shapes.whiteTape as number[][][]).some(([a, b, c]) => { const s = (p: number[], q: number[]) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0]), u = s(a, b), v = s(b, c), w = s(c, a); return (u >= 0 && v >= 0 && w >= 0) || (u <= 0 && v <= 0 && w <= 0); });
const TAGS = (shapes.tags as { id: number; c: number[]; ext: number[] }[]).map(t => {
  const g = GOALS.reduce((a, b) => (Math.hypot(a.x - t.c[0], a.y - t.c[1]) < Math.hypot(b.x - t.c[0], b.y - t.c[1]) ? a : b)), k = t.ext[0] < t.ext[1] ? 0 : 1, n: V3 = [0, 0, 0]; n[k] = Math.sign(t.c[k] - (k ? g.y : g.x)) || 1;
  return { id: t.id, c: t.c as V3, n, half: Math.min(t.ext[1 - k], t.ext[2]) * 0.42 };
});
const far = (mm: number) => `${(mm / 25.4).toFixed(1)} in, ${mm.toFixed(0)} mm`;
interface Pose { p: V3; f: V3; l: V3; u: V3; body: number }

export class SensorRig {
  list: { s: Sensor; r: Reading; every: number; mem: Record<string, number> }[]; private n = 0;
  constructor(private bot: RobotSim) {
    const rate: Partial<Record<Sensor['kind'], number>> = { distance: 3, optical: 2, gps: 4, vision: 4, aivision: 4, ultrasonic: 5 };
    this.list = bot.cfg.sensors.map(s => ({ s, r: { v: [], text: 'starting' }, every: rate[s.kind] ?? 1, mem: {} }));
  }
  private noise(k: number) { const a = this.bot.cfg.noise.sensors; return a ? k * a * gauss(this.bot.sim.rand) : 0; }
  private pose(s: Sensor): Pose {
    const sim = this.bot.sim, body = sim.id('body', `r${this.bot.index}_${s.on}`), o = mountOrigin(this.bot.cfg, s.on), P = sim.data.xpos.subarray(body * 3, body * 3 + 3), M = sim.data.xmat.subarray(body * 9, body * 9 + 9);
    const turn = (v: V3): V3 => [M[0] * v[0] + M[1] * v[1] + M[2] * v[2], M[3] * v[0] + M[4] * v[1] + M[5] * v[2], M[6] * v[0] + M[7] * v[1] + M[8] * v[2]];
    const y = s.yaw * D, q = s.pitch * D, f = turn([Math.cos(q) * Math.cos(y), Math.cos(q) * Math.sin(y), Math.sin(q)]), l = turn([-Math.sin(y), Math.cos(y), 0]);
    return { p: add([P[0], P[1], P[2]], turn([o[0] + s.x * IN, o[1] + s.y * IN, o[2] + s.z * IN])), f, l, u: cross(f, l), body };
  }
  /** Rolling parts move every physics step so encoders never miss motion. */
  roll(dt: number) {
    for (const e of this.list) if (e.s.reads === 'wheel') {
      const b = this.bot, [vx, vy, wz] = b.velocity, c = Math.cos(b.yaw), s = Math.sin(b.yaw), a = e.s.yaw * D, v = (vx * c + vy * s - wz * e.s.y * IN) * Math.cos(a) + (-vx * s + vy * c + wz * e.s.x * IN) * Math.sin(a);
      e.mem.w = v / (((e.s.dia ?? 2) * IN) / 2) / D; e.mem.a = (e.mem.a ?? 0) + e.mem.w * dt;
    }
  }
  /** Shaft angle and speed in degrees for anything that turns. */
  private shaft(e: { s: Sensor; mem: Record<string, number> }): [number, number] {
    const b = this.bot; if (e.s.reads === 'wheel') return [e.mem.a ?? 0, e.mem.w ?? 0]; if (e.s.reads === 'wrist') return [b.wristDeg, b.wristVel];
    const k = isArm(b.cfg.lift.type) ? D : b.cfg.lift.spoolIn * IN * D; return [b.liftQ / k, b.liftV / k];
  }
  tick() { this.n++; this.list.forEach((e, i) => { if (!e.r.v.length || (this.n + i) % e.every === 0) e.r = this.read(e, i); }); }
  /** Takes a first reading, so code that starts before the clock sees every sensor. */
  /** What a sensor said over and over while the robot stood waiting for the start. */
  waited(s: Sensor, times: number): Reading[] { const i = this.list.findIndex(e => e.s === s); return i < 0 ? [] : Array.from({ length: times }, () => this.read(this.list[i], i)); }
  prime() { this.list.forEach((e, i) => { if (!e.r.v.length) e.r = this.read(e, i); }); }
  /** Colour of the surface at a point. */
  private look(body: number, p: V3): Rgb {
    const sim = this.bot.sim, k = sim.bodyKind[body], P = sim.data.xpos.subarray(body * 3, body * 3 + 3), M = sim.data.xmat.subarray(body * 9, body * 9 + 9), r: V3 = [p[0] - P[0], p[1] - P[1], p[2] - P[2]], loc = (c: number) => M[c] * r[0] + M[3 + c] * r[1] + M[6 + c] * r[2];
    if (sim.game) { const c = sim.game.colorOf?.(k, sim); return c ? COLORS[c] : k.startsWith('r') && /^r\d+_/.test(k) ? COLORS.dark : p[2] < 0.004 ? (sim.game.tape?.(p[0], p[1]) ? COLORS.white : COLORS.tile) : COLORS.wall; }
    const m = /^(pin|cup|goal|toggle|sleeve|loader)(\w+)$/.exec(k); if (!m) return k.startsWith('r') ? COLORS.dark : p[2] < 0.004 ? (onTape(p[0], p[1]) ? COLORS.white : COLORS.tile) : COLORS.wall;
    if (m[1] === 'pin') return COLORS[loc(2) > 0 ? sim.pins[+m[2]].top : sim.pins[+m[2]].bottom]; if (m[1] === 'cup') return loc(2) > 0 ? COLORS.gray : COLORS.clear;
    if (m[1] === 'goal') { const g = GOALS[+m[2]].color; return g === 'red' ? COLORS.R : g === 'blue' ? COLORS.B : COLORS.black; }
    if (m[1] === 'toggle') { const a = Math.atan2(loc(2), loc(0)) / D, own = quadAlliance(m[2] as 'W') === 'red' ? 'R' : 'B'; return COLORS[a > 0 && a < 120 ? 'Y' : a <= 0 && a > -120 ? (own === 'R' ? 'B' : 'R') : own]; }
    return COLORS.wall;
  }
  private read(e: SensorRig['list'][number], i: number): Reading {
    const b = this.bot, sim = b.sim, s = e.s, k = s.kind, t = sim.time;
    if (k === 'imu') { const u = b.imus[Math.max(0, b.cfg.sensors.filter(x => x.kind === 'imu').indexOf(s))]; return { v: [u.rotation, u.pitch, u.roll, u.rate[0], u.rate[1], -u.rate[2] * (1 + b.cfg.noise.imuScale), ...u.acc.map(a => a + this.noise(0.004))], text: `turned ${u.rotation.toFixed(1)}°` }; }
    if (k === 'rotation') { const [a, w] = this.shaft(e); return { v: [Math.round((a * 100) / 8.8) * 8.8, w * 100], text: `${a.toFixed(1)}°` }; } // 0.088 degree steps
    if (k === 'encoder') { const a = Math.trunc(this.shaft(e)[0]); return { v: [a], text: `${a} counts` }; }
    if (k === 'pot') { const [a] = this.shaft(e), f = s.reads === 'wrist' ? (125 + a) / 250 : isArm(b.cfg.lift.type) ? (30 + a) / 250 : 0.1 + (0.8 * b.liftQ) / (b.kin.max || 1), v = Math.round(Math.max(0, Math.min(4095, 4095 * f + this.noise(4)))); return { v: [v], text: `${v}` }; }
    if (k === 'gyro') { const u = b.imu; e.mem.by ??= gauss(b.sim.rand); /* every gyro drifts at a pace of its own, which stays much the same during a run */ e.mem.d = (e.mem.d ?? 0) + 0.0006 * b.cfg.noise.sensors * e.mem.by; const v = u.rotation * 1.01 + e.mem.d; return { v: [v], text: `${v.toFixed(1)}°` }; }
    if (k === 'accel') { const v = Math.round(Math.max(0, Math.min(4095, 2048 + 819 * b.imu.acc['xyz'.indexOf(s.reads ?? 'x')] / 2 + this.noise(6)))); return { v: [v], text: `${v}` }; }
    if (k === 'switch' && s.reads !== 'touch') { const on = s.reads === 'top' ? b.liftQ > b.kin.max * 0.985 : b.liftQ < b.kin.max * 0.012 + 1e-4; return { v: [+on], text: on ? 'pressed' : 'not pressed' }; }
    const o = this.pose(s), go = (dir: V3) => sim.ray(o.p, dir, o.body), aim = (a: number, c: number) => unit(add(add(o.f, o.l, Math.tan(a * D)), o.u, Math.tan(c * D)));
    if (k === 'switch') { const h = go(o.f), on = !!h && h.d < 0.012; return { v: [+on], text: on ? 'pressed' : 'not pressed', beam: [o.p, add(o.p, o.f, 0.012)] }; }
    if (k === 'line') {
      const h = go(o.f), far = !h || h.d > 0.04, c = far ? 0 : hsv(this.look(h!.body, add(o.p, o.f, h!.d))).v, v = Math.round(Math.max(0, Math.min(4095, far ? 3950 + this.noise(20) : 3600 - 3500 * c * Math.max(0.2, 1 - h!.d / 0.05) + this.noise(35)))); return { v: [v], text: `${v}`, beam: [o.p, add(o.p, o.f, h ? Math.min(h.d, 0.05) : 0.05)] };
    }
    if (k === 'distance' || k === 'ultrasonic') {
      const wide = k === 'ultrasonic', A = wide ? 15 : 7, dirs = [[0, 0], [A, 0], [-A, 0], [0, A], [0, -A]].map(([a, c]) => aim(a, c)), hits = dirs.map(go), max = wide ? 3 : 2, near = hits.reduce((m, h) => (h ? Math.min(m, h.d) : m), Infinity);
      const c = hits[0], d = wide || !c || c.d > max ? near : Math.min(c.d, near + 0.08), beam: [V3, V3] = [o.p, add(o.p, o.f, Math.min(d, max))]; // the closest strong return wins
      if (d > max) return { v: wide ? [-1] : [9999, 0, 0, 0], text: 'nothing in range', beam };
      const mm = Math.max(wide ? 30 : 20, d * 1000 + this.noise(wide ? 6 : d < 0.2 ? 5 : d * 1000 * 0.012)); if (wide) return { v: [mm * 10], text: far(mm), beam };
      const vel = e.mem.d ? (e.mem.d - d) / Math.max(1e-3, t - e.mem.t) : 0; e.mem.v = (e.mem.v ?? 0) * 0.6 + vel * 0.4; e.mem.d = d; e.mem.t = t;
      const share = hits.filter(h => h && Math.abs(h.d - d) < 0.05).length / 5, conf = Math.round(63 * Math.min(1, 1.25 - d / 2.2) * (0.6 + 0.4 * share)); return { v: [Math.round(mm), Math.max(1, conf), Math.round(400 * share * Math.min(1, 0.3 + d)), -e.mem.v], text: far(mm), beam };
    }
    if (k === 'optical') {
      const h = go(o.f), d = h?.d ?? 9, p = add(o.p, o.f, d), c: Rgb = d < 0.12 ? this.look(h!.body, p) : [92, 94, 92], q = hsv(c), prox = d < 0.12 ? Math.min(255, 255 * Math.pow(0.018 / Math.max(d, 0.018), 1.15)) : 0, hue = (q.h + this.noise(2) + 360) % 360, sat = Math.max(0, Math.min(1, q.s * (0.72 + 0.28 * prox / 255) + this.noise(0.01)));
      const near = prox > 60 ? ` ${name(c)}` : ''; return { v: [hue, sat, Math.max(0, 0.07 * q.v * 2 + this.noise(0.004)), Math.round(prox), ...c.map(x => x), q.v * (prox / 255) * 0.8], text: `hue ${hue.toFixed(0)}°, near ${Math.round(prox)}${near}`, beam: [o.p, add(o.p, o.f, Math.min(d, 0.12))] };
    }
    if (k === 'gps') {
      const view = [-30, -15, 0, 15, 30].map(a => { const h = go(aim(a, 0)); return !h || sim.bodyKind[h.body] === 'world' || /^(loader|sleeve|toggle)/.test(sim.bodyKind[h.body]); }).filter(Boolean).length / 5, n = b.cfg.noise.sensors;
      e.mem.err = view > 0.5 ? (e.mem.err ?? 0.01) * 0.6 + 0.0036 : Math.min(0.6, (e.mem.err ?? 0.01) + 0.012 * (1 - view)); // blocked strips: it coasts and drifts
      for (const a of ['x', 'y', 'h']) e.mem[a] = (e.mem[a] ?? 0) * 0.85 + this.noise((a === 'h' ? 0.25 : e.mem.err) * 0.5); const h = ((90 - Math.atan2(o.f[1], o.f[0]) / D + e.mem.h) % 360 + 360) % 360, u = b.imu;
      return { v: [o.p[0] + e.mem.x * n, o.p[1] + e.mem.y * n, h, e.mem.err, u.pitch, u.roll, ...u.rate, ...u.acc], text: `${((o.p[0] + e.mem.x) / IN).toFixed(1)}, ${((o.p[1] + e.mem.y) / IN).toFixed(1)} in${view > 0.5 ? '' : ', view blocked'}`, beam: [o.p, add(o.p, o.f, 0.25)] };
    }
    const blobs = this.see(o, k as 'vision'), objs = blobs.filter(x => x.kind === 1).length, tags = blobs.filter(x => x.kind === 2);
    return { v: [blobs.length], blobs, text: k === 'aivision' ? `${objs} object${objs === 1 ? '' : 's'}${tags.length ? `, tag ${[...new Set(tags.map(x => x.id))].join(', ')}` : ''}` : `${blobs.filter(x => x.kind === 0).length} colour patches`, beam: [o.p, add(o.p, o.f, 0.35)] };
  }
  /** What a camera sees: projects every object, then checks that its middle is not hidden. */
  private see(o: Pose, kind: 'vision' | 'aivision'): Blob[] {
    const sim = this.bot.sim, [fw, fh] = VISION_FOV[kind], tw = Math.tan((fw / 2) * D), th = Math.tan((fh / 2) * D), out: (Blob & { d: number })[] = [], small = kind === 'aivision' ? 0.02 : 0.012;
    const px = (q: V3): [number, number, number] => { const r = sub(q, o.p), z = dot(r, o.f); return [0.5 - dot(r, o.l) / z / tw / 2, 0.5 - dot(r, o.u) / z / th / 2, z]; };
    const box = (pts: V3[]) => { let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const q of pts) { const [x, y, z] = px(q); if (z < 0.03) return null; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(1, x1); y1 = Math.min(1, y1); return x1 - x0 < small || y1 - y0 < small ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }; };
    const clear = (q: V3, body: number) => { const r = sub(q, o.p), d = len(r), h = sim.ray(o.p, unit(r), o.body); return !h || h.body === body || h.d > d - 0.01; };
    const add2 = (c: V3, body: number, k: 0 | 1, id: number, rgb: Rgb, pts: () => V3[]) => { const r = sub(c, o.p), z = dot(r, o.f), d = len(r); if (z < 0.04 || d > 2.6 || Math.abs(dot(r, o.l)) > z * tw + 0.05 || Math.abs(dot(r, o.u)) > z * th + 0.09) return; const q = box(pts()); if (q) out.push({ kind: k, id, rgb, ...q, d, at: c, body } as Blob & { d: number }); };
    const tube = (c: V3, a: V3, z0: number, z1: number, r0: number, r1: number): V3[] => { const x = unit(cross(a, Math.abs(a[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), y = cross(a, x); return [[z0, r0], [z1, r1]].flatMap(([z, r]) => [[r, 0], [-r, 0], [0, r], [0, -r]].map(([u, v]) => add(add(add(c, a, z), x, u), y, v))); };
    if (sim.game) for (const q of sim.world.pieces) { const { p: c, axis: a } = sim.state(q), rgb = sim.game.colorOf?.(sim.bodyKind[q.body], sim); if (rgb) { add2(c, q.body, 0, 0, COLORS[rgb], () => tube(c, a, -0.025, 0.025, q.size, q.size)); if (kind === 'aivision') add2(c, q.body, 1, 0, COLORS[rgb], () => tube(c, a, -0.025, 0.025, q.size, q.size)); } }
    sim.pins.forEach(p => { const { p: c, axis: a } = sim.state(p); for (const s of [1, -1]) add2(add(c, a, s * 0.043), p.body, 0, 0, COLORS[s > 0 ? p.top : p.bottom], () => tube(c, a, s * 0.002, s * 0.082, 0.038, 0.026)); if (kind === 'aivision') add2(c, p.body, 1, 0, COLORS[p.top], () => tube(c, a, -0.082, 0.082, 0.03, 0.03)); });
    if (kind === 'aivision') sim.cups.forEach(p => { const { p: c, axis: a } = sim.state(p); add2(add(c, a, 0.035), p.body, 1, 1, COLORS.gray, () => tube(c, a, -0.082, 0.082, 0.04, 0.04)); });
    if (!sim.bare && !sim.game) for (const g of GOALS) if (g.color !== 'black') { const body = sim.id('body', `goal${g.id}`); add2([g.x, g.y, g.h * 0.6], body, 0, 0, COLORS[g.color === 'red' ? 'R' : 'B'], () => tube([g.x, g.y, 0], [0, 0, 1], 0, g.h, 0.0713, 0.05)); }
    if (!sim.game) for (const q of QUADS) { const T = TOGGLES[q], tg = sim.toggles[q], M = sim.data.xmat.subarray(tg.body * 9, tg.body * 9 + 9), own = quadAlliance(q) === 'red' ? 'R' : 'B', y: V3 = [M[1], M[4], M[7]]; // three long faces
      [[60, 'Y'], [180, own], [-60, own === 'R' ? 'B' : 'R']].forEach(([a, c]) => { const A = (a as number) * D, n: V3 = [M[0] * Math.cos(A) + M[2] * Math.sin(A), M[3] * Math.cos(A) + M[5] * Math.sin(A), M[6] * Math.cos(A) + M[8] * Math.sin(A)], m = add([T.x, T.y, TOGGLE_Z], n, 0.014); if (dot(sub(o.p, m), n) > 0.01) add2(m, tg.body, 0, 0, COLORS[c as Color], () => { const e = cross(n, y); return [1, -1].flatMap(i => [1, -1].map(j => add(add(m, y, (i * TOGGLE_LEN) / 2), e, j * 0.022))); }); }); }
    const list = out.sort((a, b) => a.d - b.d).slice(0, 40).filter(x => { const q = x as unknown as { at: V3; body: number }; return clear(q.at, q.body); }).sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 24).map(({ kind, id, rgb, x, y, w, h }): Blob => ({ kind, id, rgb, x, y, w, h }));
    if (kind === 'aivision') for (const g of TAGS) {
      const r = sub(o.p, g.c), d = len(r); if (d > 1.8 || dot(r, g.n) < 0.3 * d) continue; const side = cross([0, 0, 1], g.n), c = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, z]) => px(add(add(g.c, side, a * g.half), [0, 0, 1], z * g.half))); // corners run clockwise from the top left as seen
      if (c.some(q => q[2] < 0.05 || q[0] < 0 || q[0] > 1 || q[1] < 0 || q[1] > 1)) continue; const w = Math.abs(c[1][0] - c[0][0]), h = Math.abs(c[2][1] - c[1][1]); if (w < 0.022 || h < 0.03 || !clear(add(g.c, g.n, 0.004), -1)) continue;
      list.push({ kind: 2, id: g.id, rgb: COLORS.white, x: Math.min(...c.map(q => q[0])), y: Math.min(...c.map(q => q[1])), w, h, tag: c.flatMap(q => [q[0], q[1]]) });
    }
    return list;
  }
}
const name = (c: Rgb) => ({ R: 'red', B: 'blue', Y: 'yellow', gray: 'gray cup', clear: 'clear cup', tile: 'tile', white: 'white tape', dark: 'robot', wall: 'wall', black: 'black goal' })[(Object.keys(COLORS) as (keyof typeof COLORS)[]).find(k => COLORS[k] === c) ?? 'tile'];
export const sensorLabel = (s: Sensor) => { const i = SENSORS[s.kind]; return i.wire === 'smart' ? `Port ${s.port}` : `${s.port ? `Expander ${s.port}, ` : ''}${s.adi}${i.wire === 'pair' ? s.adi2 : ''}`; };
