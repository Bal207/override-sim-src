// Mechanisms a robot can carry besides its built-in claw and toggle roller: intakes, conveyors, forks, clamps, pushers and
// wings. Each becomes bodies, joints and solid shapes, so pieces are moved by contact and friction and by nothing else.
import { IN, TOGGLE_Z } from './field.ts';
import { HAND, hasClaw, isArm, liftKin, outline, ratedRpm, wheels, type MotorDef, type RobotConfig } from './robot.ts';
import type { Body, Geom, Joint, RobotTree } from './parts.ts';

export type MechType = 'side' | 'intake' | 'conveyor' | 'fork' | 'claw' | 'flipper' | 'pusher' | 'wing' | 'toggle';
export type Side = 'front' | 'back' | 'left' | 'right';
export type Turn = 'none' | 'pitch' | 'roll';
export type Rubber = '30A' | '45A' | '60A';
/** Buttons a mechanism can use, as on a V5 controller. */
export const KEYS = ['', 'L1', 'L2', 'R1', 'R2', 'UP', 'DOWN', 'LEFT', 'RIGHT', 'X', 'B', 'Y', 'A'] as const;
export type Key = (typeof KEYS)[number];
export interface Mechanism {
  /** stays the same when others are added or removed, so routines can name it */ id: number; type: MechType; name: string;
  on: 'chassis' | 'lift'; at: Side;
  /** Inches: where a held piece is, out from the frame's edge and to the left; and the height of the part that touches it. */ out: number; side: number; up: number;
  power: 'motor' | 'piston'; motors: MotorDef[]; ratio: number; adi: string;
  turn: Turn; turnBy: 'motor' | 'piston'; turnMotor: MotorDef; turnRatio: number; turnAdi: string; /** degrees at the start of a match, and turned */ rest: number; turned: number;
  /** A piston that moves the two sides of an intake apart. */ spread: boolean; spreadAdi: string;
  rubber: Rubber; keys: { a: Key; b: Key; turn: Key; spread: Key }; set: Record<string, number>;
}
export interface Field { key: string; label: string; unit: string; lo: number; hi: number; step: number; def: number; about?: string }
export interface MechSpec { name: string; about: string; fields: Field[]; /** what drives it */ power: ('motor' | 'piston')[]; turns: Turn[]; /** has rubber wheels */ rubber: boolean; /** can a piston move its sides apart */ spreads: boolean; /** keeps hold of a piece */ holds: boolean;
  /** names of what the first two buttons do */ does: [string, string?]; out: number; up: number; ratio: number; upHi?: number; outLo?: number }
const F = (key: string, label: string, unit: string, lo: number, hi: number, step: number, def: number, about?: string): Field => ({ key, label, unit, lo, hi, step, def, about });
const DIA = F('dia', 'Wheel size', 'in', 1.625, 4, 0.125, 2, 'VEX flex wheels come in 1.625, 2, 3 and 4 in.');
const PUSH = F('push', 'Power when pushing out', '%', 20, 100, 5, 50);
export const MECHS: Record<MechType, MechSpec> = {
  side: { name: 'Side roller intake', about: 'Two upright rollers pull a standing piece in from the front and hold it.', power: ['motor'], turns: ['none', 'pitch', 'roll'], rubber: true, spreads: true, holds: true, does: ['Take in', 'Push out'], out: 2.4, up: 4.3, ratio: 1,
    fields: [F('gap', 'Gap between rollers', 'in', 0.8, 4, 0.05, 1.7, 'A pin is 2.4 in wide and its rim 3.1 in. A cup is 2.3 in at the waist and 3.1 in at the ends.'), DIA, F('rows', 'Wheels per roller', '', 1, 4, 1, 2), PUSH, F('open', 'Opens by, each side', 'in', 0.5, 2.5, 0.1, 1.6), F('stop', 'Back stop', '', 0, 1, 1, 1, 'A plate behind the rollers that the piece rests against. Take it off when the rollers feed something behind them.')] },
  intake: { name: 'Top and bottom roller intake', about: 'Two level rollers pull a piece in lengthwise: a lying piece from the front, or a standing one from above when it is turned down.', power: ['motor'], turns: ['none', 'pitch'], rubber: true, spreads: false, holds: true, does: ['Take in', 'Push out'], out: 0.4, up: 3, ratio: 1, outLo: -3, upHi: 14,
    fields: [F('gap', 'Gap between rollers', 'in', 1.2, 4, 0.05, 2.6), DIA, F('wide', 'Roller length', 'in', 1, 8, 0.5, 2.5), PUSH, F('reach', 'Rollers ahead of the back plate', 'in', 1.5, 7, 0.1, 3.7)] },
  conveyor: { name: 'Conveyor', about: 'Two rubber belts open by air, close on a standing piece, carry it up and forward, and let it go over a goal.', power: ['motor'], turns: ['none'], rubber: true, spreads: true, holds: true, does: ['Carry up', 'Carry down'], out: 0.9, up: 3.9, ratio: 0.5, outLo: -2, upHi: 8,
    fields: [F('gap', 'Gap between the belts', 'in', 1.2, 3.4, 0.05, 1.7), { ...DIA, label: 'Pulley size', def: 1.625, hi: 2 }, PUSH, F('rise', 'Height gained', 'in', 3, 12, 0.5, 7.5), F('straight', 'Straight up first', 'in', 0, 8, 0.1, 3), F('lean', 'Then leans forward', '°', 0, 50, 1, 28), F('open', 'Opens by, each side', 'in', 0.5, 2.5, 0.1, 1.2)] },
  fork: { name: 'Fork', about: 'Two fixed tines slide under the rim of a piece. It needs a lift to pick anything up.', power: [], turns: ['none', 'pitch'], rubber: false, spreads: false, holds: true, does: [''], out: 2.4, up: 2.9, ratio: 1,
    fields: [F('gap', 'Gap between tines', 'in', 2.3, 3.1, 0.02, 2.64, 'The body of a pin is 2.4 in wide and its rim 2.9 to 3.2 in.'), F('tip', 'Tines past the piece', 'in', 0.5, 3, 0.1, 1.8), F('lip', 'Raised tips', 'in', 0, 0.4, 0.02, 0.16)] },
  claw: { name: 'Claw', about: 'Two rubber pads close on a piece.', power: ['piston', 'motor'], turns: ['none', 'pitch', 'roll'], rubber: false, spreads: false, holds: true, does: ['Open or close'], out: 2.6, up: 4.4, ratio: 1,
    fields: [F('force', 'Grip force', 'N', 5, 60, 1, 25), F('mu', 'Pad grip', '', 0.3, 1.4, 0.05, 1)] },
  flipper: { name: 'Flipper', about: 'A clamp on a turning shaft. It turns a pin or cup upside down, which changes the colour on top.', power: ['piston', 'motor'], turns: ['roll', 'pitch'], rubber: false, spreads: false, holds: true, does: ['Open or close'], out: 2.6, up: 4.4, ratio: 1,
    fields: [F('force', 'Grip force', 'N', 5, 60, 1, 25), F('mu', 'Pad grip', '', 0.3, 1.4, 0.05, 1)] },
  pusher: { name: 'Pusher', about: 'A flat plate that moves out. It pushes pieces without holding them, which SG6a allows.', power: ['piston', 'motor'], turns: ['none'], rubber: false, spreads: false, holds: false, does: ['In or out'], out: 0.5, up: 3, ratio: 1, outLo: 0.3,
    fields: [F('wide', 'Width', 'in', 2, 16, 0.5, 8), F('high', 'Height', 'in', 1, 6, 0.5, 3), F('stroke', 'Travel', 'in', 1, 8, 0.25, 4), F('force', 'Force', 'N', 5, 90, 5, 40)] },
  wing: { name: 'Wing', about: 'A hinged plate that folds flat for the start and swings out to sweep pieces along.', power: ['piston', 'motor'], turns: ['none'], rubber: false, spreads: false, holds: false, does: ['Fold or unfold'], out: 0.5, up: 3, ratio: 0.2, outLo: 0.3,
    fields: [F('long', 'Length', 'in', 3, 12, 0.5, 7), F('high', 'Height', 'in', 1, 6, 0.5, 3), F('angle', 'Swings out by', '°', 30, 160, 5, 90), F('force', 'Piston force', 'N', 5, 90, 5, 40), F('hinge', 'Hinge end (1 or -1)', '', -1, 1, 2, 1)] },
  toggle: { name: 'Toggle roller', about: 'A sprung roller at the height of the toggles. One press at a toggle turns it by one face.', power: ['motor'], turns: ['none'], rubber: false, spreads: false, holds: false, does: ['Turn one way', 'Turn the other way'], out: -0.6, up: 13.2, ratio: 1, outLo: -2, upHi: 15,
    fields: [F('wide', 'Roller length', 'in', 2, 10, 0.5, 4), F('mu', 'Roller grip', '', 0.3, 1.4, 0.05, 1.1)] },
};
export const SIDES: [Side, string][] = [['front', 'Front'], ['back', 'Back'], ['left', 'Left'], ['right', 'Right']];
/** How stiffly one side of an intake gives way, rubber and arm together, N/m, and how well it grips plastic. Estimates: VEX publishes the hardness only. */
export const RUBBER: Record<Rubber, { k: number; mu: number; name: string }> = { '30A': { k: 700, mu: 1.2, name: 'Soft, 30A' }, '45A': { k: 1200, mu: 1.05, name: 'Medium, 45A' }, '60A': { k: 2200, mu: 0.9, name: 'Firm, 60A' } };
export const MAX_MECHS = 6;
/** Inches a piece on the lift has to be ahead of the frame, so that the frame stays clear of the goal under it. */
export const CLEAR = 3.1;
export const mechsOf = (c: RobotConfig): Mechanism[] => c.mechs ?? [];
export const val = (m: Mechanism, key: string) => m.set[key] ?? MECHS[m.type].fields.find(f => f.key === key)!.def;
export const clampy = (t: MechType) => t === 'claw' || t === 'flipper';
export const rollers = (t: MechType) => t === 'side' || t === 'intake' || t === 'conveyor';
const small = (port: number): MotorDef => ({ port, cartridge: 200, half: true });
export function newMech(type: MechType, id: number, o: Partial<Mechanism> = {}): Mechanism {
  const s = MECHS[type], flip = type === 'flipper', ahead = o.on === 'lift' && s.holds && type !== 'intake' ? CLEAR : s.out;
  return { id, type, name: s.name, on: 'chassis', at: type === 'toggle' ? 'back' : type === 'wing' ? 'left' : 'front', out: ahead, side: 0, up: s.up, power: s.power[0] ?? 'motor', motors: s.power[0] === 'motor' ? [small(1)] : [], ratio: s.ratio, adi: 'B',
    turn: flip ? 'roll' : 'none', turnBy: 'motor', turnMotor: small(1), turnRatio: 0.5, turnAdi: 'C', rest: 0, turned: flip ? 180 : 90, spread: type === 'conveyor', spreadAdi: 'D', rubber: '45A', keys: { a: '', b: '', turn: '', spread: '' }, ...o, set: { ...Object.fromEntries(s.fields.map(f => [f.key, f.def])), ...o.set } };
}
// ---------- what it uses ----------
export const usesMotor = (m: Mechanism) => MECHS[m.type].power.length > 0 && m.power === 'motor';
export const usesPiston = (m: Mechanism) => MECHS[m.type].power.length > 0 && m.power === 'piston';
export const mechMotors = (c: RobotConfig) => mechsOf(c).flatMap(m => [...(usesMotor(m) ? m.motors.map(def => ({ role: m.name, def, drive: false })) : []), ...(m.turn !== 'none' && m.turnBy === 'motor' ? [{ role: `${m.name} turn`, def: m.turnMotor, drive: false }] : [])]);
export const mechPistons = (c: RobotConfig): [string, string][] => mechsOf(c).flatMap(m => [...(usesPiston(m) ? [[m.adi, m.name]] : []), ...(m.turn !== 'none' && m.turnBy === 'piston' ? [[m.turnAdi, `${m.name} turn`]] : []), ...(m.spread && MECHS[m.type].spreads ? [[m.spreadAdi, `${m.name} opening`]] : [])] as [string, string][]);
/** Buttons in use: button, mechanism, what it does. */
export const mechKeys = (m: Mechanism): [keyof Mechanism['keys'], string][] => { const s = MECHS[m.type]; return [...(s.does[0] ? [['a', s.does[0]]] : []), ...(s.does[1] ? [['b', s.does[1]]] : []), ...(m.turn !== 'none' ? [['turn', m.type === 'flipper' ? 'Turn over' : 'Turn']] : []), ...(m.spread && s.spreads ? [['spread', 'Open or close']] : [])] as [keyof Mechanism['keys'], string][]; };
/** Speed of the wheel surface with no load, in/s. */
export const surfaceSpeed = (m: Mechanism) => (m.motors[0] ? ((ratedRpm(m.motors[0]) * 1.1 * m.ratio * Math.PI) / 60) * (m.type === 'toggle' ? 2.2 : val(m, 'dia')) : 0);
export const mechKg = (m: Mechanism) => 0.14 + (usesMotor(m) ? m.motors.reduce((a, d) => a + (d.half ? 0.1 : 0.16), 0) : usesPiston(m) ? 0.05 : 0) + (m.turn === 'none' ? 0 : m.turnBy === 'motor' ? 0.1 : 0.05) + (m.type === 'conveyor' ? 0.2 : 0);

// ---------- shape ----------
type V = [number, number, number];
type Q = [number, number, number, number];
const mulQ = (a: Q, b: Q): Q => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
const about = (axis: 0 | 1 | 2, a: number): Q => { const q: Q = [Math.cos(a / 2), 0, 0, 0]; q[axis + 1] = Math.sin(a / 2); return q; };
const spin = (q: Q, v: V): V => { const p = mulQ(mulQ(q, [0, ...v]), [q[0], -q[1], -q[2], -q[3]]); return [p[1], p[2], p[3]]; };
const D = Math.PI / 180, ones = [1, -1], INSET = 0.0415;
const b = (x: number, y: number, z: number, dx: number, dy: number, dz: number, o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [dx, dy, dz], look: 'beam', hit: true, ...o });
const motorAt = (d: MotorDef, x: number, y: number, z: number, r: V): Geom => ({ s: 'box', p: [x, y, z], d: [0, 0, 0], r, look: 'part', part: d.half ? 'half' : 'motor', rpm: ratedRpm(d) });
const partAt = (part: string, x: number, y: number, z: number, r: V = [0, 0, 0], o: Partial<Geom> = {}): Geom => ({ s: 'box', p: [x, y, z], d: [0, 0, 0], r, look: 'part', part, ...o });
/** Turn of each side: the way out points along +x of the mechanism's own frame. */
export const sideYaw: Record<Side, number> = { front: 0, back: 180, left: 90, right: -90 };
/** The frame a mechanism is laid out in: the middle of its edge of the robot, on the floor, with the lift down. */
export function edgeOf(c: RobotConfig, at: Side, /** a toggle roller has to reach past wheels that stick out */ type?: MechType): V { const o = outline(c); return at === 'front' ? [type === 'toggle' ? Math.max(o.front, ...wheels(c).map(k => k.x + k.r * Math.abs(Math.cos(k.angle)) + 0.012 * Math.abs(Math.sin(k.angle)))) : o.front, 0, 0] : at === 'back' ? [o.tail, 0, 0] : at === 'left' ? [0, o.half, 0] : [0, -o.half, 0]; }
/** The carriage's own origin with the lift down, in the robot's frame. */
function carriageAt(c: RobotConfig): V { if (!isArm(c.lift.type)) return [outline(c).front - 0.155, 0, outline(c).gripZ]; const [x, z] = liftKin(c).grip(0); return [x - HAND.x, 0, z - HAND.z]; }
/** Mechanisms only ride on a lift that exists, and only at its front. */
export const riding = (c: RobotConfig, m: Mechanism) => m.on === 'lift' && c.lift.type !== 'none';
export const sideOf = (c: RobotConfig, m: Mechanism): Side => (riding(c, m) ? 'front' : m.at);
/** Where a held piece is with the lift down and nothing turned, in the mechanism's own frame. */
function holdLocal(m: Mechanism): V { const x = m.out * IN, y = m.side * IN, z = m.up * IN; return m.type === 'intake' ? [x + val(m, 'reach') * IN, y, z] : [x, y, z]; }
const pivotOf = (m: Mechanism): V => { const [x, y, z] = holdLocal(m); return m.type === 'intake' ? [m.out * IN, y, z] : [x - 0.075, y, z]; };

/** Bodies of mechanism number k. Names start with `m{k}`; joints: `_r0` the driven roller, `_turn`, `_sL`/`_sR` the sprung arms that carry the rollers, `_fingerL`/`_fingerR` clamp pads, `_out` a pusher or wing. */
export function mechBodies(c: RobotConfig, k: number): { bodies: Body[]; links: RobotTree['links'] } {
  const m = mechsOf(c)[k], n = `m${k}`, bodies: Body[] = [], links: RobotTree['links'] = [], onLift = riding(c, m), at = sideOf(c, m), edge = edgeOf(c, at, m.type), yaw = about(2, sideYaw[at] * D), kg = mechKg(m);
  const [X, Y, Z] = holdLocal(m), pivot: V = m.turn === 'none' ? [0, 0, 0] : pivotOf(m), v = (key: string) => val(m, key), g: Geom[] = [];
  const parent = onLift ? 'carriage' : 'base', o = onLift ? carriageAt(c) : [0, 0, 0], pv = spin(yaw, pivot), p: V = [edge[0] + pv[0] - o[0], edge[1] + pv[1] - o[1], edge[2] + pv[2] - o[2]];
  const rel = (q: V): V => [q[0] - pivot[0], q[1] - pivot[1], q[2] - pivot[2]], move = (q: Geom): Geom => ({ ...q, p: rel(q.p) });
  // Parts that do not turn hold the pivot; they join the robot itself.
  const stay: Geom[] = [], hold = m.turn === 'none' ? g : stay;
  /** From the lift's carriage, or up from the chassis, to a cross-beam at x, z. */
  const reachTo = (x: number, z: number, half: number) => {
    if (onLift) { const from = o[0] + (isArm(c.lift.type) ? 0.012 : 0.106) - edge[0], len = x - from; if (len > 0.012) for (const s of ones) hold.push(b(from + len / 2, Y + s * Math.min(half, 0.045), z, len, 0.0127, 0.0127)); if (z > o[2] + 0.02) hold.push(...ones.map(s => b(from + 0.006, Y + s * Math.min(half, 0.045), (z + o[2]) / 2, 0.0127, 0.0127, z - o[2] + 0.0127))); }
    else for (const s of ones) { const h = z - 0.07; if (h > 0.02) hold.push(b(Math.min(x, -0.0064), Y + s * half, 0.07 + h / 2, 0.0127, 0.0127, h + 0.0127, { open: -s as 1 })); if (x > 0.004) hold.push(b(x / 2, Y + s * half, z, x + 0.0127, 0.0127, 0.0127)); }
  };
  const body = (name: string, par: string, at: V, kg: number, geoms: Geom[], joint?: Joint, quat?: Q, size = 0.05): Body => { const i = kg * size * size * 0.3 + 2e-6; const q: Body = { name, parent: par, p: at, kg, com: [0, 0, 0], inertia: [i, i, i], geoms, joint, quat }; bodies.push(q); return q; };
  const root = body(n, parent, p, kg * 0.7, g, undefined, yaw, 0.12); root.com = rel([Math.max(0, X - 0.04), Y, Math.max(0.04, Z)]);
  if (m.turn !== 'none') {
    const roll = m.turn === 'roll', rest = m.rest * D, go = (m.turned - m.rest) * D, slack = m.turnBy === 'motor' ? 0.09 : 0, motor = m.turnBy === 'motor';
    root.quat = mulQ(yaw, about(roll ? 0 : 1, rest)); root.joint = { name: n + '_turn', type: 'hinge', axis: roll ? [1, 0, 0] : [0, 1, 0], lo: Math.min(0, go) - slack, hi: Math.max(0, go) + slack, damping: motor ? 0.02 : 0.06, armature: 0.004 };
    hold.push(b(pivot[0] - (roll ? 0.03 : 0.012), Y, Z, 0.0127, 0.1, 0.0254)); reachTo(pivot[0] - (roll ? 0.03 : 0.012), Z, 0.044);
    if (roll) hold.push(motor ? motorAt(m.turnMotor, pivot[0] - 0.012, Y, Z, [90, 90, 0]) : partAt('cylinder', pivot[0] - 0.012, Y, Z - 0.022, [0, 0, 0], { scale: [1, 0.6, 1] }));
    else hold.push(...ones.map(s => b(pivot[0], Y + s * 0.05, Z, 0.0254, 0.0032, 0.0254)), motor ? motorAt(m.turnMotor, pivot[0], Y + 0.052, Z, [180, 0, 0]) : partAt('cylinder', pivot[0], Y + 0.058, Z, [0, 0, 0], { scale: [1, 0.6, 1] }));
    if (!roll) g.push({ s: 'cyl', p: [pivot[0], Y, Z], d: [0.0032, 0.1, 0], look: 'steel' });
  }
  const rub = RUBBER[m.rubber], tyre = `priority="2" friction="${rub.mu} .008 .0005" condim="4" solref=".004 1"`;
  /** A side of an intake: it gives way to a piece like rubber wheels on a slightly springy arm. */
  const arm = (L: boolean, org: V, axis: V, kg: number, geoms: Geom[], open = 0, soft = 1, extra = '') => { const name = `${n}_s${extra}${L ? 'L' : 'R'}`; body(name, n, rel(org), kg, geoms.map(q => ({ ...q, p: [q.p[0] - org[0], q.p[1] - org[1], q.p[2] - org[2]] as V })), { name, type: 'slide', axis, lo: 0, hi: Math.max(GIVE, open), damping: 14, armature: 0.04, stiffness: rub.k * soft }); return name; };
  let first = '';
  /** One roller. `axle` turns its own y axis onto the axle; `dir` makes positive turns pull a piece in. */
  const roller = (i: number, par: string, at: V, axle: Q, r: number, len: number, wheels: number, dir: 1 | -1, shaft: number) => {
    const name = `${n}_r${i}`, main = !first; if (main) first = name; const mk = 0.016 * Math.max(0.3, wheels) * (r / 0.0254) ** 1.5 + 0.01, J = 0.5 * mk * r * r;
    bodies.push({ name, parent: par, p: at, quat: axle, kg: mk, com: [0, 0, 0], inertia: [J + mk * len * len / 12, J, J + mk * len * len / 12], joint: { name, type: 'hinge', axis: [0, dir, 0], lo: 0, hi: 0, free: true, damping: 3e-4, armature: main ? 3.2e-4 * Math.max(1, m.motors.length) / m.ratio ** 2 : 2e-5 },
      geoms: [{ s: 'cyl', p: [0, 0, 0], d: [r, len, 0], look: wheels ? 'flex' : undefined, wheels, hit: true, extra: tyre }, { s: 'cyl', p: [0, 0, 0], d: [0.0032, shaft, 0], look: 'steel' }] });
    if (!main) links.push({ a: name, b: first, k: 1 });
  };
  switch (m.type) {
    case 'side': {
      const r = (v('dia') * IN) / 2, half = (v('gap') * IN) / 2, rows = Math.round(v('rows')), len = rows * 0.0165, ax = X + 0.008, back = X - 0.055, top = Z + len / 2 + 0.011, y = half + r, wide = y + 0.012;
      const stop = v('stop') > 0.5, from = stop ? back : 0.006; if (m.turn === 'none' && stop) reachTo(back, Z, Math.min(wide, 0.09));
      if (stop) g.push(b(back, Y, Z, 0.0127, wide * 2, 0.0254), b(X - 0.0316, Y, Z + 0.0035, 0.0032, 0.05, 0.035, { extra: 'friction=".25"' }), b(X - 0.041, Y, Z, 0.02, 0.0254, 0.0127));
      ones.forEach((s, i) => {
        const bits: Geom[] = [b((from + ax) / 2, Y + s * y, top, ax - from + 0.022, 0.0127, 0.0127, { open: 1 }), stop ? b(back + 0.004, Y + s * y, (Z + top) / 2, 0.0127, 0.0127, top - Z + 0.012) : b(from, Y + s * (y + 0.024), top, 0.0127, 0.048, 0.0127), partAt('bearing', ax, Y + s * y, top + 0.0068, [90, 0, 0])];
        const d = m.motors[i] ?? m.motors[0]; if (i < m.motors.length) bits.push(motorAt(d, ax, Y + s * y, top + 0.0085, s > 0 ? [-90, 0, 90] : [-90, 0, -90])); else bits.push(partAt('gear24', ax, Y + s * y, top + 0.012, [90, 0, 0]));
        roller(i, arm(s > 0, [ax, Y + s * y, Z], [0, s, 0], 0.08, bits, m.spread ? v('open') * IN : 0), [0, 0, 0], about(0, Math.PI / 2), r, len, rows, s > 0 ? -1 : 1, len + 0.03);
      });
      if (m.spread && stop) { g.push(partAt('cylinder', back - 0.01, Y, Z + 0.024, [0, 0, 90], { scale: [1, 0.6, 1] })); }
      break;
    }
    case 'intake': {
      const r = (v('dia') * IN) / 2, half = (v('gap') * IN) / 2, len = v('wide') * IN, back = X - 0.0855, wide = len / 2 + 0.014, wheels = Math.max(1, Math.round(len / 0.021)), root = Math.min(back, pivot[0] || back);
      if (m.turn === 'none') reachTo(back - 0.008, Z, Math.min(0.09, wide + 0.006));
      g.push(b(back - 0.0016, Y, Z, 0.0032, 0.07, 0.07, { extra: 'friction=".25"' }));
      for (const s of ones) { const x0 = Math.min(root, back - 0.008); g.push(b((x0 + X) / 2, Y + s * wide, Z, X - x0 + 0.02, 0.0032, 0.0254), b(X, Y + s * wide, Z, 0.0254, 0.0032, (half + r) * 2 + 0.022), partAt('bearing', X, Y + s * (wide + 0.003), Z + half + r, [0, 90, 0]), partAt('bearing', X, Y + s * (wide + 0.003), Z - half - r, [0, 90, 0])); }
      g.push(b(back - 0.008, Y, Z, 0.0127, wide * 2, 0.0254)); m.motors.forEach((d, i) => { const s = i ? -1 : 1; g.push(motorAt(d, X, Y - (wide + 0.004), Z + s * (half + r), [0, 0, 0])); }); if (m.motors.length < 2) for (const s of ones) g.push(partAt('gear36', X, Y + wide + 0.008, Z + s * (half + r)));
      ones.forEach((s, i) => roller(i, arm(s > 0, [X, Y, Z + s * (half + r)], [0, 0, s], 0.06, []), [0, 0, 0], [1, 0, 0, 0], r, len, wheels, s as 1, wide * 2 + 0.01)); break;
    }
    case 'conveyor': {
      const r = (v('dia') * IN) / 2, half = (v('gap') * IN) / 2, a = v('lean') * D, rise = v('rise') * IN, up = Math.min(v('straight') * IN, rise - 0.0127), y = half + r, len = 0.034, wall = y + r + 0.004, open = v('open') * IN, fat = wall + (m.spread ? open : GIVE) + 0.012;
      // Straight up until both rims of a piece are between the belts, then forward: held at one rim only, it would swing.
      const legs = [{ x: 0, z: 0, a: 0, l: up }, { x: 0, z: up, a, l: (rise - up) / Math.cos(a) }].filter(q => q.l > 0.004), on = (q: (typeof legs)[0], t: number, off = 0): [number, number] => [q.x + Math.sin(q.a) * t + Math.cos(q.a) * off, q.z + Math.cos(q.a) * t - Math.sin(q.a) * off], top = legs.at(-1)!;
      const walls = ones.map(s => { const g0 = legs.flatMap(q => { const tilt: V = [0, q.a / D, 0], [mx, mz] = on(q, q.l / 2); return [...ones.map(e => { const [px, pz] = on(q, q.l / 2, e * 0.024); return b(px, s * (wall - 0.0064), pz, 0.0127, 0.0127, q.l + 0.02, { r: tilt, open: -s as 1 }); }), ...[half + 0.0015, half + 2 * r - 0.0015].map(e => b(mx, s * e, mz, len, 0.003, q.l, { r: tilt, look: 'pad', hit: false }))]; }), [ex, ez] = on(top, top.l, -0.03); m.motors.forEach((d, i) => { if ((i ? -1 : 1) === s) g0.push(motorAt(d, ex, s * (wall - 0.008), ez, [180, 0, s > 0 ? 90 : -90])); });
        return arm(s > 0, [X, Y + s * y, Z], [0, s, 0], 0.15, g0.map(q => ({ ...q, p: [q.p[0] + X, q.p[1] + Y, q.p[2] + Z] as V })), m.spread ? open : 0, 0.5); });
      const spots = legs.flatMap((q, i) => { const n = Math.max(1, Math.round(q.l / 0.021)); return Array.from({ length: n + (i === legs.length - 1 ? 1 : 0) }, (_, k) => ({ at: on(q, (q.l * k) / n), a: q.a })); }); // rollers this close together stand for a belt
      spots.forEach((q, i) => ones.forEach((s, w) => roller(i * 2 + w, walls[w], [q.at[0], 0, q.at[1]], mulQ(about(1, q.a), about(2, -Math.PI / 2)), r, len, i % (spots.length - 1) ? 0 : 2, s > 0 ? -1 : 1, len + 0.02)));
      const bx = Math.min(X - 0.05, -0.0064), [tx, tz] = on(top, top.l * 0.3); for (const s of ones) g.push(b(bx, Y + s * fat, (0.07 + Z + tz) / 2, 0.0127, 0.0127, Z + tz - 0.07, { open: -s as 1 }), b((bx + X + tx) / 2, Y + s * fat, Z + tz, X + tx - bx, 0.0127, 0.0127));
      g.push(b(bx, Y, Z + tz, 0.0127, fat * 2, 0.0127), partAt('cylinder', bx - 0.012, Y, Z + tz, [0, 0, 90], { scale: [1, 0.6, 1] })); break;
    }
    case 'fork': {
      const half = (v('gap') * IN) / 2, tip = v('tip') * IN, x0 = X - 0.052, len = tip + 0.052, lip = v('lip') * IN; if (m.turn === 'none') reachTo(x0, Z + 0.006, 0.05);
      for (const s of ones) { g.push(b(x0 + len / 2, Y + s * (half + 0.005), Z - 0.0032, len, 0.01, 0.0064, { look: 'steel', extra: 'friction=".25"' })); if (lip > 0.0005) g.push(b(X + tip - 0.002, Y + s * (half + 0.005), Z + lip / 2, 0.004, 0.01, lip, { look: 'steel', extra: 'friction=".25"' })); }
      g.push(b(x0, Y, Z + 0.006, 0.0127, half * 2 + 0.03, 0.0254), b(X - INSET - 0.0016, Y, Z + 0.0105, 0.0032, 0.07, 0.021, { extra: 'friction=".25"' })); break;
    }
    case 'claw': case 'flipper': {
      const x0 = X - 0.063; if (m.turn === 'none') reachTo(x0, Z, 0.05); g.push(b(x0, Y, Z, 0.008, 0.14, 0.032), m.power === 'motor' && m.motors[0] ? motorAt(m.motors[0], x0 - 0.008, Y + 0.022, Z - 0.034, [0, 0, 0]) : partAt('cylinder', x0 - 0.012, Y, Z - 0.024, [0, 0, 0], { scale: [1, 0.55, 1] }));
      const grip = `priority="2" friction="${v('mu')} .01 .001" condim="6" solref=".004 1"`;
      for (const s of ones) bodies.push({ name: `${n}_finger${s > 0 ? 'L' : 'R'}`, parent: n, p: rel([X, Y + s * 0.058, Z]), kg: 0.08, com: [0, 0, 0], inertia: [4e-5, 4e-5, 4e-5], joint: { name: `${n}_finger${s > 0 ? 'L' : 'R'}`, type: 'slide', axis: [0, -s, 0], lo: 0, hi: 0.05, damping: 6, armature: 0.05 },
        geoms: [...[-1, 1].map((k): Geom => b(k * 0.0155, 0, 0, 0.038, 0.006, 0.042, { look: 'pad', extra: grip, r: [0, 0, -k * s * 25] })), b(-0.036, s * 0.0105, 0, 0.05, 0.003, 0.0127, { hit: false })] });
      links.push({ a: `${n}_fingerR`, b: `${n}_fingerL`, k: 1 }); break;
    }
    case 'pusher': {
      const w = v('wide') * IN, h = v('high') * IN; if (Z > 0.09 || onLift) reachTo(-0.004, Z, Math.min(0.06, w / 2)); g.push(...(usesMotor(m) ? m.motors.map((d, i) => motorAt(d, -0.03, Y + (i ? -0.04 : 0.04), Z + 0.02, [90, 0, 0])) : ones.map(s => partAt('cylinder', -0.035, Y + s * Math.min(0.05, w / 4), Z, [0, 0, 0], { scale: [1.2, 0.6, 1] }))));
      bodies.push({ name: n + '_out', parent: n, p: rel([X, Y, Z]), kg: 0.18, com: [0, 0, 0], inertia: [3e-4, 3e-4, 3e-4], joint: { name: n + '_out', type: 'slide', axis: [1, 0, 0], lo: 0, hi: v('stroke') * IN, damping: 20, armature: 0.1 },
        geoms: [b(0, 0, 0, 0.0032, w, h, { extra: 'friction=".25"' }), ...ones.map(s => b(-v('stroke') * IN / 2, s * Math.min(0.05, w / 4), 0, v('stroke') * IN, 0.0064, 0.0064, { look: 'steel', hit: false }))] }); break;
    }
    case 'wing': {
      const L = v('long') * IN, h = v('high') * IN, e = v('hinge') < 0 ? -1 : 1; if (Z > 0.09 || onLift) reachTo(-0.004, Z, 0.04); g.push(b(X - 0.004, Y + e * L / 2, Z, 0.0127, 0.0127, h + 0.012, { look: 'steel' }), usesMotor(m) && m.motors[0] ? motorAt(m.motors[0], X - 0.004, Y + e * L / 2, Z + h / 2 + 0.008, [-90, 0, 0]) : partAt('cylinder', X - 0.022, Y + e * L * 0.2, Z, [0, 0, 90], { scale: [1.2, 0.6, 1] }));
      bodies.push({ name: n + '_out', parent: n, p: rel([X + 0.004, Y + e * L / 2, Z]), kg: 0.12, com: [0, -e * L / 2, 0], inertia: [0.12 * L * L / 12 + 1e-5, 2e-5 + 0.12 * h * h / 12, 0.12 * L * L / 12 + 1e-5], joint: { name: n + '_out', type: 'hinge', axis: [0, 0, e], lo: 0, hi: v('angle') * D, damping: 0.05, armature: 0.002 }, geoms: [b(0.002, -e * L / 2, 0, 0.0032, L, h, { extra: 'friction=".25"' })] }); break;
    }
    case 'toggle': {
      const half = (v('wide') * IN) / 2; for (const s of ones) g.push(b(X - 0.015, Y + s * (half + 0.05), Z / 2 + 0.01, 0.0127, 0.0127, Z - 0.12)); g.push(b(X - 0.025, Y, Z - 0.05, 0.0127, half * 2 + 0.1, 0.0254));
      bodies.push({ name: n + '_arm', parent: n, p: [X, Y, Z], kg: 0.05, com: [0, 0, 0], inertia: [2e-5, 2e-5, 2e-5], joint: { name: n + '_arm', type: 'slide', axis: [-1, 0, 0], lo: 0, hi: 0.03, damping: 8, armature: 0.02, stiffness: 600 }, geoms: ones.map(s => b(-0.012, s * (half + 0.03), -0.01, 0.03, 0.004, 0.0254, { hit: false })) });
      first = n + '_r0'; bodies.push({ name: first, parent: n + '_arm', p: [0, 0, 0], kg: 0.1, com: [0, 0, 0], inertia: [4e-5, 5e-5, 4e-5], joint: { name: first, type: 'hinge', axis: [0, -1, 0], lo: 0, hi: 0, free: true, damping: 5e-4, armature: 0 },
        geoms: [{ s: 'cyl', p: [0, 0, 0], d: [0.028, half * 2, 0], look: 'flex', wheels: Math.max(1, Math.round(half * 2 / 0.024)), hit: true, extra: `priority="2" friction="${v('mu')} .005 .0005" solref=".006 1"` }, { s: 'cyl', p: [0, 0, 0], d: [0.004, half * 2 + 0.08, 0], look: 'steel' }] });
    }
  }
  root.geoms = g.map(move);
  if (stay.length) bodies.push({ name: n + '_post', parent, p: [edge[0] - o[0], edge[1] - o[1], edge[2] - o[2]], quat: yaw, kg: kg * 0.3, com: [pivot[0] - 0.03, Y, Z], inertia: [1e-4, 1e-4, 1e-4], geoms: stay }); else root.kg = kg;
  return { bodies, links };
}
/** Furthest a sprung side moves out for a piece, metres. */
const GIVE = 0.024;
export type Box = [V, V];
/** The box round every solid shape of a mechanism as it starts the match, in the robot's frame, metres. */
export function mechBoxes(c: RobotConfig, k: number): Box[] {
  const out: Box[] = [], { bodies } = mechBodies(c, k), o = riding(c, mechsOf(c)[k]) ? carriageAt(c) : [0, 0, 0], where = new Map<string, { p: V; q: Q }>();
  for (const q of bodies) {
    const up = where.get(q.parent!) ?? { p: o as V, q: [1, 0, 0, 0] as Q }, d = spin(up.q, q.p), me = { p: [up.p[0] + d[0], up.p[1] + d[1], up.p[2] + d[2]] as V, q: mulQ(up.q, q.quat ?? [1, 0, 0, 0]) }; where.set(q.name, me);
    for (const s of q.geoms) { if (!s.hit) continue; const e: V = s.s === 'box' ? [s.d[0] / 2, s.d[1] / 2, s.d[2] / 2] : [s.d[0], s.d[1] / 2, s.d[0]], rot = s.r ? mulQ(about(2, s.r[2] * D), mulQ(about(1, s.r[1] * D), about(0, s.r[0] * D))) : ([1, 0, 0, 0] as Q), all = mulQ(me.q, rot), mid = spin(me.q, s.p), ax = [spin(all, [e[0], 0, 0]), spin(all, [0, e[1], 0]), spin(all, [0, 0, e[2]])];
      const h = [0, 1, 2].map(i => Math.abs(ax[0][i]) + Math.abs(ax[1][i]) + Math.abs(ax[2][i])); out.push([[0, 1, 2].map(i => me.p[i] + mid[i] - h[i]) as V, [0, 1, 2].map(i => me.p[i] + mid[i] + h[i]) as V]); }
  }
  return out;
}
/** One box round all of it. */
export const mechBox = (c: RobotConfig, k: number): Box => mechBoxes(c, k).reduce((a, q) => [a[0].map((v, i) => Math.min(v, q[0][i])) as V, a[1].map((v, i) => Math.max(v, q[1][i])) as V], [[9, 9, 9], [-9, -9, -9]] as Box);
/** The place in the robot's frame where mechanism k holds a piece when the lift is down and it is not turned, and how a piece starts there. */
export function holdPoint(c: RobotConfig, k: number): V { const m = mechsOf(c)[k], e = edgeOf(c, sideOf(c, m)), h = spin(about(2, sideYaw[sideOf(c, m)] * D), holdLocal(m)); return [e[0] + h[0], e[1] + h[1], h[2]]; }
/** How far the chassis is cut back for a piece, or for the goal under a piece on the lift. */
const depth = (c: RobotConfig, m: Mechanism) => (m.type === 'intake' && m.turn === 'none' ? 0 : (riding(c, m) ? 0.074 : 0.056) - m.out * IN);
/** Length in x and half width of the channel a recessed mechanism cuts into the chassis, by side. */
export function channel(c: RobotConfig, side: 'front' | 'back'): { deep: number; half: number; y: number } | null {
  let best: { deep: number; half: number; y: number } | null = null; mechsOf(c).forEach(m => { if (sideOf(c, m) !== side || m.type === 'toggle' || !MECHS[m.type].holds) return; const deep = depth(c, m); if (deep < 0.004) return; const half = Math.max(riding(c, m) ? 0.076 : 0, m.type === 'conveyor' ? (val(m, 'gap') * IN) / 2 + val(m, 'dia') * IN + 0.026 : m.type === 'side' ? (val(m, 'gap') * IN) / 2 + val(m, 'dia') * IN + 0.012 : 0.075); if (!best || deep > best.deep) best = { deep: Math.min(deep, 0.11), half, y: m.side * IN }; }); return best;
}
// ---------- does it fit ----------
/** Room the built-in parts take at the start. */
function builtinBoxes(c: RobotConfig): [string, Box][] {
  const o = outline(c), out: [string, Box][] = []; if (hasClaw(c)) out.push(['the claw', [[o.gripX - 0.1, -0.09, o.gripZ - 0.02], [o.gripX + 0.035, 0.09, o.gripZ + 0.13]]]);
  if (c.roller.on) out.push(['the toggle roller', [[o.tail - 0.004, -0.106, TOGGLE_Z - 0.28], [o.tail + 0.05, 0.106, TOGGLE_Z + 0.028]]]); return out;
}
const meet = (a: Box, b: Box, slack = 0.006) => [0, 1, 2].every(i => Math.min(a[1][i], b[1][i]) - Math.max(a[0][i], b[0][i]) > slack);
/** The box round the whole robot at the start, metres: [lowest corner, highest corner]. */
export function startBox(c: RobotConfig): Box {
  const o = outline(c), lo: V = [c.roller.on ? o.tail - 0.013 : o.tail, -o.half, 0], hi: V = [Math.max(o.front, o.reach), o.half, 0.44]; mechsOf(c).forEach((_, k) => { const q = mechBox(c, k); for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], q[0][i]); hi[i] = Math.max(hi[i], q[1][i]); } }); return [lo, hi];
}
export function mechProblems(c: RobotConfig): string[] {
  const out: string[] = [], l = mechsOf(c); if (!l.length) return out; const shapes = l.map((_, k) => mechBoxes(c, k)), boxes = l.map((_, k) => mechBox(c, k)), o = outline(c), clash = (a: Box[], q: Box[]) => a.some(x => q.some(y => meet(x, y)));
  if (l.length > MAX_MECHS) out.push(`The robot has ${l.length} added mechanisms. The simulator takes up to ${MAX_MECHS}.`);
  l.forEach((m, k) => {
    const s = MECHS[m.type], side = sideOf(c, m), deep = depth(c, m); if (usesMotor(m) && !m.motors.length) out.push(`${m.name} has no motor.`); if (m.type === 'conveyor' && !m.spread) out.push(`${m.name} needs the piston that opens it. Without it a piece tips over before it is between the belts.`);
    if (s.holds && deep > 0.004) { if (side === 'left' || side === 'right') out.push(`${m.name} reaches into the side of the chassis, where the wheels are. Move it out.`); else if (deep > 0.11) out.push(`${m.name} reaches ${(deep / IN).toFixed(1)} in into the chassis. There is room for 4.3 in.`);
      else { const ch = channel(c, side)!, x0 = side === 'front' ? o.front - ch.deep : -9, x1 = side === 'front' ? 9 : o.tail + ch.deep; if (wheels(c).some(w => { const e = w.r * Math.abs(Math.cos(w.angle)) + 0.013 * Math.abs(Math.sin(w.angle)), h = 0.013 * Math.abs(Math.cos(w.angle)) + w.r * Math.abs(Math.sin(w.angle)); return w.x + e > x0 && w.x - e < x1 && Math.abs(w.y - ch.y) - h < ch.half - 0.004; })) out.push(`${m.name} runs into a wheel. Make its channel narrower, move it out, or move the wheel.`); } }
    for (const [who, q] of builtinBoxes(c)) if (clash(shapes[k], [q])) out.push(`${m.name} and ${who} are in the same place.`);
    for (let j = 0; j < k; j++) if (meet(boxes[k], boxes[j]) && clash(shapes[k], shapes[j])) out.push(`${m.name} and ${l[j].name}${l[j].name === m.name ? ' (the other one)' : ''} are in the same place.`);
    if (boxes[k][0][2] < 0.001) out.push(`${m.name} reaches into the floor. Raise it by ${((0.003 - boxes[k][0][2]) / IN).toFixed(1)} in.`);
  }); return out;
}
/** Things that are legal but worth knowing. */
export function notes(c: RobotConfig): string[] {
  const out: string[] = [], l = mechsOf(c), used = new Map<string, string>();
  if (!canToggle(c)) out.push('Nothing on this robot can turn a toggle. Toggles decide who gets the points of yellow pins, so add a toggle roller.');
  if (!hasClaw(c) && !l.some(m => MECHS[m.type].holds)) out.push('Nothing on this robot can hold a pin or cup.');
  for (const m of l) {
    if (m.on === 'lift' && c.lift.type === 'none') out.push(`There is no lift, so ${m.name} sits on the chassis.`);
    if (MECHS[m.type].holds && m.type !== 'conveyor' && !riding(c, m) && m.turn === 'none') out.push(`${m.name} cannot reach the top of a goal from the chassis. Put it on the lift, or use it to feed something that is.`);
    for (const [key, does] of mechKeys(m)) { const k = m.keys[key], who = `${m.name}: ${does.toLowerCase()}`; if (!k) continue; const o = used.get(k); if (o && !o.endsWith(does.toLowerCase())) out.push(`${k} does two things: ${o}, and ${who}.`); else used.set(k, who); }
  }
  const taken: [boolean, string, string][] = [[hasClaw(c), 'L1', 'the claw'], [c.wrist.on, 'L2', 'the wrist'], [c.wrist.on, 'X', 'the wrist'], [c.lift.type !== 'none', 'R1', 'the lift'], [c.lift.type !== 'none', 'R2', 'the lift'], [c.roller.on, 'LEFT', 'the toggle roller'], [c.roller.on, 'RIGHT', 'the toggle roller']];
  for (const [on, k, who] of taken) if (on && used.has(k)) out.push(`${k} already moves ${who}, and also does this: ${used.get(k)}.`);
  const p = mechPistons(c).length + (c.claw.drive === 'piston' && hasClaw(c) ? 1 : 0); if (p > 3) out.push(`${p} pistons share the air of at most two tanks (R25). The simulator does not run out of air; a real robot does.`);
  const ai = aiProblem(c); if (ai) out.push(ai); return out;
}
export const canToggle = (c: RobotConfig) => c.roller.on || mechsOf(c).some(m => m.type === 'toggle');
/** Whether the computer players know how to pick up pieces with this robot. The same choice as `Hand` makes for a robot on the field. */
export function aiHand(c: RobotConfig): boolean {
  if (hasClaw(c)) return true; const front = mechsOf(c).filter(m => m.at === 'front' && Math.abs(m.side) < 3.9), up = front.filter(m => m.on === 'lift' && c.lift.type !== 'none');
  return up.some(m => m.type === 'claw' || m.type === 'flipper' || m.type === 'side') || (up.some(m => m.type === 'fork') && front.some(m => m.type === 'side')) || up.some(m => m.type === 'intake' && m.turn === 'pitch' && [m.rest, m.turned].some(a => Math.abs(a - 90) < 15));
}
/** Why the computer cannot play this robot fully, or null. */
export const aiProblem = (c: RobotConfig) => (aiHand(c) ? null : `The computer cannot pick up pieces with this robot. It needs a claw, flipper, side rollers, or an intake that turns down, in front and on the lift. ${c.roller.on ? 'It still turns toggles.' : 'Without the toggle roller it does nothing at all.'}`);
/** A button nobody uses yet. */
export function freeKey(c: RobotConfig, want: Key[] = []): Key { const t = new Set<string>([...(hasClaw(c) ? ['L1'] : []), ...(c.wrist.on ? ['L2', 'X'] : []), ...(c.lift.type !== 'none' ? ['R1', 'R2'] : []), ...(c.roller.on ? ['LEFT', 'RIGHT'] : []), ...mechsOf(c).flatMap(m => mechKeys(m).map(([k]) => m.keys[k]))]); return [...want, 'L1', 'L2', 'Y', 'B', 'A', 'UP', 'DOWN', 'X', 'R1', 'R2', 'LEFT', 'RIGHT'].find(k => !t.has(k)) as Key ?? ''; }
// ---------- reading saved or foreign settings ----------
const num = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : or), one = <T,>(v: unknown, of: readonly T[], or: T): T => (of.includes(v as T) ? (v as T) : or);
const cleanMotor = (v: unknown, or: MotorDef): MotorDef => { if (!v || typeof v !== 'object') return or; const o = v as Record<string, unknown>, p = Math.round(num(o.port, -21, 21, or.port)) || 1; return { port: p, cartridge: one(o.cartridge, [100, 200, 600] as const, 200), ...(o.half === true ? { half: true } : {}) }; };
/** Rebuilds a mechanism from known fields only, inside their limits. Null when its type is unknown. */
export function cleanMech(v: unknown): Mechanism | null {
  if (!v || typeof v !== 'object') return null; const o = v as Record<string, unknown>; if (typeof o.type !== 'string' || !Object.hasOwn(MECHS, o.type)) return null;
  const type = o.type as MechType, s = MECHS[type], d = newMech(type, 1), set = (o.set && typeof o.set === 'object' ? o.set : {}) as Record<string, unknown>, k = (o.keys && typeof o.keys === 'object' ? o.keys : {}) as Record<string, unknown>, ADI = [...'ABCDEFGH'], key = (n: string) => one(k[n], KEYS, '' as Key);
  return { id: Math.round(num(o.id, 1, 9999, 1)), type, name: (typeof o.name === 'string' ? o.name.slice(0, 200).replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '') || s.name, on: one(o.on, ['chassis', 'lift'] as const, 'chassis'), at: one(o.at, ['front', 'back', 'left', 'right'] as const, d.at),
    out: num(o.out, s.outLo ?? 0, 8, d.out), side: num(o.side, -8, 8, 0), up: num(o.up, 0.5, s.upHi ?? 12, d.up), power: one(o.power, s.power, d.power), motors: (Array.isArray(o.motors) ? o.motors.slice(0, 2) : d.motors).map(q => cleanMotor(q, small(1))), ratio: num(o.ratio, 0.1, 5, d.ratio), adi: one(o.adi, ADI, d.adi),
    turn: one(o.turn, s.turns, d.turn), turnBy: one(o.turnBy, ['motor', 'piston'] as const, 'motor'), turnMotor: cleanMotor(o.turnMotor, d.turnMotor), turnRatio: num(o.turnRatio, 0.05, 2, d.turnRatio), turnAdi: one(o.turnAdi, ADI, d.turnAdi), rest: num(o.rest, -180, 180, 0), turned: num(o.turned, -180, 180, d.turned),
    spread: o.spread === true && s.spreads, spreadAdi: one(o.spreadAdi, ADI, d.spreadAdi), rubber: one(o.rubber, ['30A', '45A', '60A'] as const, '45A'), keys: { a: key('a'), b: key('b'), turn: key('turn'), spread: key('spread') },
    set: Object.fromEntries(s.fields.map(f => [f.key, f.key === 'hinge' ? (num(set.hinge, -1, 1, 1) < 0 ? -1 : 1) : num(set[f.key], f.lo, f.hi, f.def)])) };
}
