// The robot as a tree of bodies and simple shapes. The physics model and the 3D view are both built from this list,
// so everything that looks solid is solid.
import { IN, TOGGLE_Z } from './field.ts';
import { PLUGINS, channel, mechBodies, mechKg, mechsOf, startBox } from './mechs.ts';
import { DR_GAP, HAND, MOUNT, clawBands, clawMotor, hasClaw, isArm, liftKin, outline, ratedRpm, pistonsOf, wheels, type MotorDef, type RobotConfig, type Wheel, type WheelType } from './robot.ts';

/** `part` draws the real VEX part named in `part`; `beam` is aluminium channel, angle or plate cut to the box. */
export type Look = 'beam' | 'steel' | 'pad' | 'flex' | 'wheel' | 'part' | 'clear' | 'band';
type V = [number, number, number];
/** Box: d = full lengths. Cylinder along y: d = [radius, length, 0]. `r` turns about x, then y, then z in degrees. */
export interface Geom { s: 'box' | 'cyl'; p: V; d: V; r?: V; look?: Look; hit?: boolean; /** solid to the field, the floor and other robots, but not to pins and cups: what it meets is carried or taken, never pushed */ noPieces?: boolean; extra?: string; wheel?: number;
  /** flex wheels along the roller */ wheels?: number; part?: string; rpm?: number; /** side a channel's flanges point to */ open?: 1 | -1; scale?: V; /** a gear on this wheel's shaft and the motor gear that drives it */ gear?: { teeth: number; y: number }; /** turns with wheel `by`, `k` times as far */ spin?: { by: number; k: number } }
export interface Joint { name: string; type: 'slide' | 'hinge'; axis: V; lo: number; hi: number; free?: boolean; damping: number; armature: number; stiffness?: number }
/** `tilt` is a turn about y in radians; positive points the nose down. */
export interface Body { name: string; parent: string | null; p: V; tilt?: number; /** any other turn at rest, w x y z */ quat?: [number, number, number, number]; joint?: Joint; kg: number; com: V; inertia: V; geoms: Geom[] }
export interface RobotTree { bodies: Body[]; links: { a: string; b: string; k: number }[]; /** drawn copies that follow a body, shifted in the chassis frame */ ghosts: { like: string; shift: V; /** a point on that body to hang from while staying upright */ hang?: V; geoms: Geom[] }[] }

const b = (x: number, y: number, z: number, dx: number, dy: number, dz: number, look: Look = 'beam', o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [dx, dy, dz], look, ...o });
const P = (part: string, x: number, y: number, z: number, r: V = [0, 0, 0], o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [0, 0, 0], r, look: 'part', part, ...o });
const motor = (d: MotorDef, x: number, y: number, z: number, r: V): Geom => P(d.half ? 'half' : 'motor', x, y, z, r, { rpm: ratedRpm(d) });
/** Real widths in metres, taken from the CAD. */
export const wheelWidth = (t: WheelType, dia: number) => (t === 'omni' ? 0.0248 : t === 'traction' ? 0.0225 : dia > 0.075 ? 0.0516 : 0.0381);
/** High strength gears, 24 teeth per inch of pitch diameter. `ratio` is output speed over motor speed. */
const GEARS = [24, 36, 48, 60, 72, 84], mesh = (a: number, b: number) => ((a + b) / 48) * IN;
export function gearPair(ratio: number, maxTeeth = 84): [number, number] | null {
  if (Math.abs(ratio - 1) < 0.04) return null; let best: [number, number] = [36, 36], e = Infinity;
  for (const a of GEARS) for (const b of GEARS) if (a <= maxTeeth && b <= maxTeeth) { const c = Math.abs(a / b / ratio - 1) + (a + b) / 4000; if (c < e) { e = c; best = [a, b]; } } return best;
}
const hit = { hit: true }, sides = [1, -1];
/** Weight of the lift itself as the motors feel it: the carriage in full, and each part below it by how far it rises with it. */
export function liftedKg(c: RobotConfig): number {
  const l = c.lift, m = l.stageKg, n = liftKin(c).stages; if (l.type === 'none') return 0; if (l.type === 'dr4b') return m + m / 4 + 0.15 / 2 + (m * 3) / 4; if (l.type === 'arm') return m; /* what it carries turns with it and sits nearer than the claw */ return isArm(l.type) ? m * 1.5 : m + (m * (n - 1)) / 2;
}
export function robotTree(c: RobotConfig): RobotTree {
  const o = outline(c), dx = o.front - 0.155, rx = o.tail + 0.155, l = c.lift, kin = liftKin(c), arm = isArm(l.type), W = o.half, py = Math.min(0.125, W - 0.045), back = (v => v < 0 ? v - 0.009 : 0)(Math.min(0, startBox(c)[0][0] - (o.tail - 0.013)));
  const bodies: Body[] = [], links: RobotTree['links'] = [], ghosts: RobotTree['ghosts'] = [];
  const mechs = mechsOf(c), grab = hasClaw(c), claw = grab ? 0.35 : 0.01, added = mechs.reduce((a, m) => a + mechKg(m), 0), moving = l.type === 'none' ? 0 : l.type === 'dr4b' ? 3 : kin.stages > 2 ? 3 : l.type === 'elevator' ? 1 : 2, kg = Math.max(1, c.massKg - moving * l.stageKg - claw - (c.roller.on ? 0.15 : 0) - added);
  const size = ((o.front * 2) ** 2 + (W * 2) ** 2) / (0.31 ** 2 + 0.34 ** 2);
  // ---- chassis ----
  const g: Geom[] = [{ s: 'box', p: [0, 0, (o.clearance + o.top) / 2], d: [o.front * 2, W * 2, o.top - o.clearance], hit: true, extra: 'friction=".35"' }];
  const ws = wheels(c), drive = driveParts(c, ws, W, o.front); g.push(...drive.geoms); const deck = drive.deck;
  if (l.type === 'none') g.push(b(0.045 + dx, 0, deck - 0.0064, 0.0254, W * 1.2, 0.0127, 'beam', { open: -1 }));
  const bx = -0.075 + rx * 0.5; g.push(P('brain', bx, 0, deck, [0, 0, 90]), P('radio', bx + 0.066, 0, deck, [0, 0, 90]), b(bx, 0.045, deck - 0.0008, 0.12, 0.0127, 0.0016), b(bx, -0.045, deck - 0.0008, 0.12, 0.0127, 0.0016));
  const mid = ws.some(k => Math.abs(k.x) < 0.09 && Math.abs(k.y) < 0.09); g.push(P('battery', mid ? bx + 0.09 : 0, 0, mid ? deck + 0.022 : 0.017, [0, 0, 90]));
  const way = Math.max(0, ...mechs.map(m => PLUGINS[m.type]?.through ?? 0));
  if (pistonsOf(c).length) g.push(way ? P('reservoir', Math.max(o.tail + 0.105, Math.min(o.front - 0.105, -0.01)), -(way + 0.06), deck + 0.022, [0, 0, 90]) : arm ? P('reservoir', bx + 0.115, 0, deck + 0.022) : P('reservoir', bx - 0.05, 0, deck + 0.054), P('solenoid', arm ? bx + 0.115 : bx + 0.066, 0.07, arm ? deck + 0.04 : deck + 0.021, [0, 0, 90]));
  // Lift motors sit inside the towers; each turns a 12-tooth pinion against the lift's own gear.
  const pair: [number, number] = [12, l.ratio >= 0.25 ? 36 : l.ratio >= 0.17 ? 60 : 84], C = mesh(...pair), pin = pair[1] === 84 || pair[1] === 60 || pair[1] === 36 ? 'pinion12' : 'gear24';
  const liftMotor = (x: number, z: number, y: number, gy: number) => l.motors.forEach((d, i) => { const s = i % 2 ? -1 : 1, k = Math.floor(i / 2), px = x - k * C, pz = k ? z : z - C; g.push(motor(d, px, s * y, pz, s > 0 ? [0, 0, 0] : [180, 0, 0]), P(pin, px, s * gy, pz), b(px, s * (y + (gy + 0.008 - y) / 2), pz, 0.0064, gy + 0.008 - y, 0.0064, 'steel')); });
  if (!arm && l.type !== 'none') {
    const tower = Math.max(0.44, kin.stages === 1 ? kin.max + 0.16 : 0.44), x = 0.045 + dx;
    for (const s of sides) g.push(b(x, s * py, (tower + 0.07) / 2, 0.0254, 0.0127, tower - 0.07, 'beam', { hit: true, open: -s as 1 }), b(x - 0.075, s * py, 0.2, 0.0127, 0.0127, 0.31, 'beam', { r: [0, 26, 0] }), P(`gear${pair[1]}`, x, s * (py + 0.0135), 0.1 + C), P('collar', x, s * (py + 0.0235), 0.1 + C), P('bearing', x, s * (py + 0.0085), 0.1 + C, [0, 90, 0]));
    g.push(b(x, 0, tower - 0.01, 0.0254, py * 2 + 0.012, 0.0127, 'beam', hit)); liftMotor(x, 0.1 + C, py - 0.008, py + 0.0135); g.push(b(x, 0, 0.1 + C, 0.0064, py * 2 + 0.05, 0.0064, 'steel'));
  } else {
    const x = l.pivotXIn * IN, z = l.pivotZIn * IN, y = py + 0.02, dr4 = l.type === 'dr4b';
    for (const s of sides) g.push(b(x, s * y, (z + 0.02 + 0.07) / 2, 0.0254, 0.0127, z + 0.02 - 0.07, 'beam', hit), b(x + (x < 0 ? 0.05 : -0.05), s * y, 0.07 + (z - 0.07) * 0.42, 0.0127, 0.0127, Math.hypot(0.1, (z - 0.07) * 0.8), 'beam', { r: [0, (x < 0 ? -1 : 1) * Math.atan2(0.1, (z - 0.07) * 0.8) * (180 / Math.PI), 0] }));
    g.push(b(x, 0, z - 0.07, 0.0127, y * 2, 0.0254)); const gy = dr4 ? y + 0.0135 : y - 0.0127; liftMotor(x, z, y - 0.035, gy); g.push(b(x, 0, z, 0.0064, y * 2 + 0.04, 0.0064, 'steel'), ...sides.flatMap(s => [P('bearing', x, s * (y + (dr4 ? -0.0085 : 0.0085)), z, [0, 90, 0]), P('collar', x, s * (y + 0.022), z)]));
  }
  ws.forEach((k, i) => g.push({ s: 'cyl', p: [k.x, k.y, k.r], d: [k.r, 0.024, 0], r: [0, 0, (k.angle * 180) / Math.PI], look: 'wheel', hit: true, wheel: i, extra: 'friction=".6"', gear: drive.gears[i] }));
  bodies.push({ name: 'base', parent: null, p: [0, 0, 0], kg, com: [-0.02, 0, c.comHeightIn * IN], inertia: [kg * 0.0125 * size, kg * 0.0125 * size, kg * 0.019 * size], geoms: g });
  // ---- toggle roller at the back ----
  if (c.roller.on) {
    for (const s of sides) g.push(b(-0.125 + rx + back, s * 0.1, TOGGLE_Z / 2 + 0.01, 0.0127, 0.0127, TOGGLE_Z - 0.12, 'beam', hit)); g.push(b(-0.115 + rx + back, 0, TOGGLE_Z - 0.05, 0.0127, 0.2, 0.0254, 'beam', hit));
    bodies.push({ name: 'roller_arm', parent: 'base', p: [-0.14 + rx + back, 0, TOGGLE_Z], joint: { name: 'spring', type: 'slide', axis: [1, 0, 0], lo: 0, hi: 0.03, damping: 8, armature: 0.02, stiffness: 600 }, kg: 0.05, com: [0, 0, 0], inertia: [2e-5, 2e-5, 2e-5], geoms: sides.map(s => b(0.012, s * 0.09, -0.01, 0.03, 0.004, 0.0254)) });
    bodies.push({ name: 'roller', parent: 'roller_arm', p: [0, 0, 0], joint: { name: 'roll', type: 'hinge', axis: [0, 1, 0], lo: 0, hi: 0, free: true, damping: 5e-4, armature: 0 }, kg: 0.1, com: [0, 0, 0], inertia: [4e-5, 5e-5, 4e-5],
      geoms: [{ s: 'cyl', p: [0, 0, 0], d: [0.028, 0.1, 0], look: 'flex', hit: true, extra: `priority="2" friction="${c.roller.mu} .005 .0005" solref=".006 1"` }, { s: 'cyl', p: [0, 0, 0], d: [0.004, 0.2, 0], look: 'steel' }] });
  }
  // ---- lift ----
  const slide = (name: string, i: number): Joint => ({ name, type: 'slide', axis: [0, 0, 1], lo: 0, hi: kin.max, damping: 4, armature: i ? 0.1 : 0.3 }), hinge = (name: string, up: boolean, lo: number, hi: number, armature = 0.02): Joint => ({ name, type: 'hinge', axis: [0, up ? -1 : 1, 0], lo, hi, damping: 0.05, armature });
  // `at` moves the claw assembly from the carriage's own origin to the claw's place.
  let parent = 'base', at: V = [dx, 0, o.gripZ], shift: V = [0, 0, 0], tilt = 0, joint: Joint | undefined;
  if (!arm && l.type !== 'none') {
    for (let i = 1; i < kin.stages; i++) {
      const x = kin.stages > 2 ? 0.045 + i * 0.017 : 0.075, y = py - i * 0.0125; bodies.push({ name: `stage${i}`, parent, p: [i > 1 ? 0 : dx, 0, 0], joint: slide(`lift${i}`, i - 1), kg: l.stageKg, com: [0.045, 0, 0.27], inertia: [0.008, 0.008, 0.004],
        geoms: [...sides.map(s => b(x, s * y, 0.28, 0.0254, 0.0127, 0.32, 'beam', { hit: true, open: -s as 1 })), b(x, 0, 0.432, 0.0127, y * 2, 0.0254, 'beam', hit), b(x, 0, 0.127, 0.0127, y * 2, 0.0127, 'beam', hit)] }); parent = `stage${i}`; if (i > 1) links.push({ a: `lift${i}`, b: 'lift1', k: 1 });
    }
    joint = slide(`lift${kin.stages}`, kin.stages - 1); if (kin.stages > 1) links.push({ a: `lift${kin.stages}`, b: 'lift1', k: 1 }); at = [kin.stages > 1 ? 0 : dx, 0, o.gripZ];
  } else if (arm) {
    const L = l.armIn * IN, base: V = [l.pivotXIn * IN, 0, l.pivotZIn * IN], y = py - 0.005, dr = l.type === 'dr4b', J = (k: number) => (k * L * L) / 12, six = l.type === 'sixbar';
    const bars = (sx: number, yy: number, cross: boolean): Geom[] => [...sides.map(s => b((sx * L) / 2, s * yy, 0, L, 0.0127, 0.0254, 'beam', hit)), ...(cross ? [b(sx * L * 0.72, 0, 0, 0.0254, yy * 2, 0.0127, 'beam', hit)] : [])];
    const thin = (sx: number, yy: number): Geom[] => sides.map(s => b((sx * L) / 2, s * yy, 0, L, 0.0127, 0.0127)); shift = [-MOUNT.x, 0, HAND.z];
    const mk = (name: string, par: string, p: V, t: number, j: Joint, sx: number, geoms: Geom[], m = l.stageKg) => bodies.push({ name, parent: par, p, tilt: t, joint: j, kg: m, com: [(sx * L) / 2, 0, 0], inertia: [2e-4 * m + 4e-3 * m, J(m) + 1e-4, J(m) + 4e-3 * m], geoms });
    if (dr) {
      mk('arm1', 'base', base, kin.lo, hinge('lift1', false, 0, kin.max, 0.05), -1, [...bars(-1, y + 0.013, false), ...sides.flatMap(s => [P(`gear${pair[1]}`, 0, s * (py + 0.0335), 0), P('gear48', -L, s * (y + 0.0265), 0)])]);
      bodies.push({ name: 'middle', parent: 'arm1', p: [-L, 0, 0], tilt: -kin.lo, joint: hinge('keep1', false, -4, 4), kg: 0.15, com: [0, 0, 0], inertia: [4e-4, 2e-4, 4e-4], geoms: sides.map(s => b(0, s * y, DR_GAP / 2, 0.0254, 0.0127, DR_GAP + 0.07, 'beam', hit)) }); links.push({ a: 'keep1', b: 'lift1', k: -1 });
      mk('arm2', 'middle', [0, 0, DR_GAP], -kin.lo, hinge('up2', true, -4, 4), 1, [...bars(1, y - 0.013, true), ...sides.map(s => P('gear48', 0, s * (y + 0.0265), 0))]); links.push({ a: 'up2', b: 'lift1', k: 1 });
      ghosts.push({ like: 'arm1', shift: [0, 0, -0.045], geoms: thin(-1, y + 0.013) }, { like: 'arm2', shift: [0, 0, 0.045], geoms: thin(1, y - 0.013) }); parent = 'arm2';
    } else {
      mk('arm1', 'base', base, -kin.lo, hinge('lift1', true, 0, kin.max, 0.05), 1, [...bars(1, y, true), ...sides.map(s => P(`gear${pair[1]}`, 0, s * (py + 0.0073), 0))]); parent = 'arm1';
      if (l.type !== 'arm') ghosts.push({ like: 'arm1', shift: [0, 0, -0.05], geoms: six ? sides.map(s => b(L * 0.25, s * y, 0, L * 0.5, 0.0127, 0.0127)) : thin(1, y) });
      if (six) ghosts.push({ like: 'arm1', shift: [0, 0, 0], hang: [L * 0.47, 0, 0], geoms: sides.map(s => b(0, s * (y + 0.0127), 0, 0.0254, 0.0127, 0.125)) });
      if (six) ghosts.push({ like: 'arm1', shift: [0, 0, 0.05], geoms: sides.map(s => b(L * 0.72, s * y, 0, L * 0.56, 0.0127, 0.0127)) });
    }
    at = [L, 0, 0]; tilt = kin.lo; if (l.type !== 'arm') { joint = hinge('keep2', true, -4, 4); links.push({ a: 'keep2', b: 'lift1', k: -1 }); }
  }
  const S = (q: Geom): Geom => ({ ...q, p: [q.p[0] + shift[0], q.p[1], q.p[2] + shift[2]] }), cg: Geom[] = [];
  if (l.type !== 'none') { for (const s of sides) cg.push(b(0.1, s * 0.09, 0.06, 0.0127, 0.0127, 0.13, 'beam', hit)); cg.push(b(0.1, 0, 0.12, 0.0127, 0.193, 0.0254, 'beam', hit)); }
  if (grab || l.type !== 'none') cg.push(b(0.1, 0, 0, 0.0127, 0.193, 0.0254, 'beam', hit)); if (grab) cg.push(...sides.map(s => b(0.125, s * 0.03, 0, 0.05, 0.0127, 0.0127)));
  if (c.wrist.on && grab) cg.push({ ...motor(c.wrist.motor, 0.15, 0, 0, [90, 90, 0]) });
  bodies.push({ name: 'carriage', parent, p: at, tilt: tilt || undefined, joint, kg: l.stageKg, com: [0.1 + shift[0], 0, 0.05 + shift[2]], inertia: [0.003, 0.003, 0.003], geoms: cg.map(S) });
  // ---- claw ----
  bodies.push({ name: 'wrist', parent: 'carriage', p: [0.16 + shift[0], 0, shift[2]], joint: c.wrist.on && grab ? { name: 'wrist', type: 'hinge', axis: [1, 0, 0], lo: -190 * (Math.PI / 180), hi: 190 * (Math.PI / 180), damping: 0.02, armature: 0.004 } : undefined, kg: grab ? claw - 0.16 : claw, com: [0.01, 0, 0], inertia: [2e-4, 1e-4, 1e-4],
    geoms: !grab ? [] : [b(0.012, 0, 0, 0.008, 0.14, 0.032, 'beam', hit), ...(clawMotor(c) ? [motor(c.claw.motor, 0.004, 0.022, -0.034, [0, 0, 0])] : [P('cylinder', 0, 0, -0.024, [0, 0, 0], { scale: [1, 0.55, 1] })]), ...(clawBands(c) ? [0.022, 0.028].map(z => b(0.018, 0, z, 0.0025, 0.1, 0.0025, 'band')) : []), ...(c.claw.drive === 'ratchet' ? sides.map(s => P('gear24', 0.012, s * 0.0127, 0.02, [90, 0, 0])) : [])] });
  const grip = `priority="2" friction="${c.claw.mu} .01 .001" condim="6" solref=".004 1"`;
  if (grab) for (const s of sides) bodies.push({ name: s > 0 ? 'fingerL' : 'fingerR', parent: 'wrist', p: [HAND.x - 0.06, s * 0.058, 0], joint: { name: s > 0 ? 'fL' : 'fR', type: 'slide', axis: [0, -s, 0], lo: 0, hi: 0.05, damping: 6, armature: 0.05 }, kg: 0.08, com: [0, 0, 0], inertia: [4e-5, 4e-5, 4e-5],
    geoms: [...[-1, 1].map((k): Geom => b(k * 0.0155, 0, 0, 0.038, 0.006, 0.042, 'pad', { hit: true, extra: grip, r: [0, 0, -k * s * 25] })), b(-0.036, s * 0.0105, 0, 0.05, 0.003, 0.0127)] });
  if (grab) links.push({ a: 'fR', b: 'fL', k: 1 });
  mechs.forEach((_, k) => { const q = mechBodies(c, k); bodies.push(...q.bodies); links.push(...q.links); });
  for (const side of ['front', 'back'] as const) { const ch = channel(c, side); if (ch) bodies[0].geoms = bodies[0].geoms.flatMap(q => notch(q, side === 'front' ? [o.front - ch.deep, 9] : [-9, o.tail + ch.deep], [ch.y - ch.half, ch.y + ch.half])); }
  // A mechanism that runs through the whole robot: the frame is split in two, and what stood in the middle moves onto the sides.
  if (way) bodies[0].geoms = bodies[0].geoms.flatMap(q => { const room = q.part && q.part !== 'reservoir' && ASIDE[q.part]; return room ? [{ ...q, p: [q.p[0], room > 0 ? way + room : -way + room, Math.max(q.p[2], deck + 0.004)] as V }] : notch(q, [-9, 9], [-way, way]); });
  // The frame takes what is left of the weight in the settings, so the whole robot weighs just that, whatever is built on.
  const over = bodies.reduce((a, q) => a + q.kg, 0) - c.massKg; if (Math.abs(over) > 1e-6) { const f = bodies[0], to = Math.max(1, f.kg - over), k = to / f.kg; f.kg = to; f.inertia = f.inertia.map(v => v * k) as V; }
  return { bodies, links, ghosts };
}
/** How far beside a channel through the robot these go, to the left or the right. */
const ASIDE: Record<string, number> = { brain: 0.052, radio: -0.03, battery: -0.06, solenoid: -0.03 };
/** Cuts the channel of a recessed intake out of a chassis part: what is left of a straight beam or box on either side of it. */
function notch(q: Geom, x: [number, number], y: [number, number]): Geom[] {
  if (q.s !== 'box' || q.look === 'part' || q.r?.some(v => v) || q.p[2] - q.d[2] / 2 > 0.2) return [q]; const x0 = q.p[0] - q.d[0] / 2, x1 = q.p[0] + q.d[0] / 2, y0 = q.p[1] - q.d[1] / 2, y1 = q.p[1] + q.d[1] / 2; if (x1 <= x[0] || x0 >= x[1] || y1 <= y[0] || y0 >= y[1]) return [q];
  const cut = (a0: number, a1: number, b0: number, b1: number): Geom[] => (a1 - a0 > 0.004 && b1 - b0 > 0.004 ? [{ ...q, p: [(a0 + a1) / 2, (b0 + b1) / 2, q.p[2]], d: [a1 - a0, b1 - b0, q.d[2]] }] : []), l = Math.max(x0, x[0]), r = Math.min(x1, x[1]);
  return [...cut(x0, l, y0, y1), ...cut(r, x1, y0, y1), ...cut(l, r, y0, y[0]), ...cut(l, r, y[1], y1)];
}
/** Motors, gears, axles and rails around the wheels. Drawn only: the physics uses the wheels and one chassis box. */
function driveParts(c: RobotConfig, ws: Wheel[], W: number, front: number) {
  const g: Geom[] = [], gears: Geom['gear'][] = [], placed: { x: number; y: number; z: number; ax: number; ay: number }[] = [], deg = 180 / Math.PI, half = (k: Wheel) => wheelWidth(k.type, k.r * 2) / 2;
  const side = ws.filter(k => Math.abs(Math.sin(k.angle)) < 0.1 && Math.abs(k.y) > 0.07), rails = side.length > 3 && ws.every(k => side.includes(k) || Math.abs(k.y) < 0.07), rMax = Math.max(0.03, ...ws.map(k => k.r));
  const inner = Math.min(W - 0.05, ...side.map(k => Math.abs(k.y) - half(k) - 0.0225)), outer = Math.max(0, ...side.map(k => Math.abs(k.y) + half(k))) + 0.002 < W - 0.0127; let top = 0;
  ws.forEach((k, i) => {
    // `s`: the inside of the robot is this way along the axle, which points left of where the wheel rolls.
    const ux = Math.cos(k.angle), uy = Math.sin(k.angle), s = k.x * uy - k.y * ux > 0 ? 1 : -1, gr = c.drive.groups[k.group], mates = ws.filter(q => q.group === k.group), n = mates.indexOf(k), mine = gr.motors.filter((_, q) => q % mates.length === n), h = half(k);
    const at = (along: number, axle: number): [number, number] => [k.x + ux * along - uy * axle * s, k.y + uy * along + ux * axle * s], yaw = k.angle * deg, gy = h + 0.0084, room = Math.floor(((k.r - 0.002) / IN) * 48), face = rails ? h + 0.029 : h + 0.0165;
    const first = mine[0], pair = first ? gearPair(first.ratio ?? gr.ratio, room) : null; gears[i] = pair ? { teeth: pair[1], y: s * gy } : undefined;
    const [ax, ay] = at(0, 0.006); g.push(b(ax, ay, k.r, 0.0064, h * 2 + 0.05, 0.0064, 'steel', { r: [0, 0, yaw] }));
    if (rails) { const [bx, by] = at(0, h + 0.0305); g.push(P('bearing', bx, by, k.r, [0, 0, yaw])); }
    mine.forEach(d => {
      const p = gearPair(d.ratio ?? gr.ratio, room), C = p && pair ? mesh(p[0], pair[1]) : 0, inward = -Math.sign(k.x * ux + k.y * uy) || 1, center = Math.hypot(k.x, k.y) < 0.09, spots: [number, number][] = !C ? [[0, 0]] : center ? [[0, C], [C, 0], [-C, 0]] : [[inward * C, 0], [0, C], [-inward * C, 0], [inward * C * 0.7, C * 0.72]];
      const spot = spots.find(([a, z]) => { const [x, y] = at(a, face + 0.036); return !placed.some(q => { const par = Math.abs(q.ax * ux + q.ay * uy), dx = Math.abs((q.x - x) * ux + (q.y - y) * uy), dy = Math.abs((q.x - x) * -uy + (q.y - y) * ux); return Math.abs(q.z - k.r - z) < 0.034 && (par > 0.7 ? dx < 0.057 && dy < 0.07 : dx < 0.06 && dy < 0.06); }); }) ?? spots[1] ?? spots[0];
      const [x, y] = at(spot[0], face), [mx, my] = at(spot[0], face + 0.036), z = k.r + spot[1]; placed.push({ x: mx, y: my, z, ax: ux, ay: uy }); top = Math.max(top, z + 0.0168);
      // The model's body reaches away from -x; turn it over when that would point outwards.
      const back = (spot[0] ? Math.sign(spot[0]) : inward) > 0, flip = s > 0 === back; g.push(motor(d, x, y, z, flip ? [0, 0, s > 0 ? yaw + 180 : yaw] : [180, 0, s > 0 ? yaw : yaw + 180]));
      if (p && pair) { const [px, py] = at(spot[0], gy), [qx, qy] = at(spot[0], (gy + face) / 2); g.push(P(`gear${p[0]}`, px, py, z, [0, 0, yaw], { spin: { by: i, k: -pair[1] / p[0] } }), b(qx, qy, z, 0.0064, face - gy + 0.024, 0.0064, 'steel', { r: [0, 0, yaw] })); }
      if (!rails) { const [sx, sy] = at(spot[0], face + 0.03), hi = rMax * 2 + 0.008; g.push(b(sx, sy, (z + 0.0165 + hi) / 2, 0.0127, 0.0127, hi - z - 0.0165, 'steel')); }
    });
  });
  const len = front * 2, clear = (x: number) => !ws.some(k => Math.abs(k.y) > 0.07 && Math.abs(k.x - x) < k.r + 0.013);
  if (rails) {
    const z = side.reduce((a, k) => a + k.r, 0) / side.length; for (const s of sides) { g.push(b(0, s * inner, z, len, 0.0127, 0.0254, 'beam', { open: s as 1 })); if (outer) g.push(b(0, s * (W - 0.0064), z, len, 0.0127, 0.0254, 'beam', { open: -s as 1 })); }
    for (const x of [-front + 0.0127, front - 0.0127, 0.045 + front - 0.155]) g.push(b(x, 0, z + 0.0191, 0.0254, (clear(x) && outer ? W : inner + 0.0064) * 2, 0.0127, 'beam', { open: -1 }));
    const deck = Math.max(z + 0.034, top + 0.003); for (const x of [-front + 0.03, -0.03]) for (const s of sides) g.push(b(x, s * 0.062, (deck + z + 0.0254) / 2, 0.0064, 0.0064, deck - z - 0.0254, 'steel')); return { geoms: g, gears, deck };
  }
  const z = Math.max(rMax * 2 + 0.0144, top + 0.007); for (const s of sides) g.push(b(0, s * (W - 0.0127), z, len, 0.0254, 0.0127, 'beam', { open: -1 }), b(0, s * 0.085, z, len, 0.0254, 0.0127, 'beam', { open: -1 }));
  for (const x of [-front + 0.0127, front - 0.0127]) g.push(b(x, 0, z, 0.0254, (W - 0.0254) * 2, 0.0127, 'beam', { open: -1 })); g.push(b(0.045 + front - 0.155, 0, z - 0.0127, 0.0254, W * 2 - 0.0254, 0.0127, 'beam', { open: -1 })); return { geoms: g, gears, deck: z + 0.0072 };
}
/** Frame that sensors on a mount are measured from: the chassis centre on the floor, or the middle of the grip. */
export function mountOrigin(c: RobotConfig, on: 'base' | 'carriage' | 'wrist'): V {
  if (on === 'base') return [0, 0, 0]; if (on === 'wrist') return [HAND.x - 0.06, 0, 0];
  return isArm(c.lift.type) ? [HAND.x, 0, HAND.z] : [MOUNT.x + HAND.x, 0, 0];
}
