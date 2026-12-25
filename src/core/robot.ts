// What a robot is made of: drive groups, lift, claw, sensors and imported CAD. Inches and degrees here, metres in the physics.
import { IN, type Alliance } from './field.ts';
import type { Cartridge } from './motor.ts';
import type { GameId } from '../games/game.ts';
import { cleanMech, mechMotors, mechPistons, mechProblems, mechsOf, startBox, type Mechanism } from './mechs.ts';

/** A negative port is reversed, as in PROS. `ratio` overrides the group's ratio for this one motor. */
export interface MotorDef { port: number; cartridge: Cartridge; half?: boolean; ratio?: number }
export type WheelType = 'omni' | 'traction' | 'mecanum';
/** Position from the robot centre, +x forward, +y left. `angle` is where the wheel rolls, counter-clockwise from forward. */
export interface WheelDef { x: number; y: number; angle: number; type: WheelType; dia: number; roller?: 45 | -45 }
/** Motors and wheels geared to one shaft. */
export interface DriveGroup { name: string; motors: MotorDef[]; ratio: number; wheels: WheelDef[] }
export type DrivePreset = 'x' | 'mecanum' | 'tank4' | 'tank6' | 'tank8' | 'h' | 'kiwi' | 'x6' | 'custom';
export interface Drive { preset: DrivePreset; groups: DriveGroup[]; mu: number; tractionMu: number; rollingResistance: number; efficiency: number }

export type LiftType = 'none' | 'elevator' | 'cascade' | 'arm' | 'fourbar' | 'sixbar' | 'dr4b';
export interface LiftConfig {
  type: LiftType; motors: MotorDef[]; ratio: number; stageKg: number; assist: number; // assist: share of the lift's weight carried by rubber bands
  stages: number; spoolIn: number; travelIn: number;                  // elevators
  armIn: number; pivotXIn: number; pivotZIn: number; topDeg: number;  // arms
}
export type SensorKind = 'imu' | 'rotation' | 'distance' | 'optical' | 'gps' | 'vision' | 'aivision' | 'encoder' | 'pot' | 'switch' | 'line' | 'ultrasonic' | 'gyro' | 'accel';
export type Mount = 'base' | 'carriage' | 'wrist';
export type Reads = 'wheel' | 'lift' | 'wrist' | 'bottom' | 'top' | 'touch' | 'x' | 'y' | 'z';
/** Smart sensors use `port`. 3-wire sensors use `adi` (and `adi2`), where `port` is 0 for the Brain or a 3-Wire Expander's Smart Port. */
export interface Sensor { kind: SensorKind; port: number; adi?: string; adi2?: string; on: Mount; x: number; y: number; z: number; yaw: number; pitch: number; reads?: Reads; dia?: number }
/** An imported model. Its triangles stay in the browser; the physics only needs `hull`, in metres before pos, rot and scale. */
export interface CadPart { id: string; name: string; on: Mount | 'field'; pos: [number, number, number]; rot: [number, number, number]; scale: number; collide: 'none' | 'box' | 'hull'; hull: number[][]; color?: string }
export interface RobotConfig {
  /** the game it is for. Missing: Override */ game?: GameId; v: 2; name: string; massKg: number; comHeightIn: number;
  frame: { lengthIn: number; widthIn: number; /** gap between the floor and the chassis, when it is not the usual 0.6 in. */ clearIn?: number };
  drive: Drive; lift: LiftConfig;
  wrist: { on: boolean; motor: MotorDef; ratio: number };
  roller: { on: boolean; motor: MotorDef; mu: number };
  claw: { /** false takes the claw and its wrist off */ on?: boolean; drive: ClawDrive; adi: string; motor: MotorDef; forceN: number; mu: number };
  /** Intakes and everything else added to the robot. Missing on robots saved before they existed. */ mechs?: Mechanism[];
  sensors: Sensor[]; cad: CadPart[]; hideBuiltin: boolean;
  noise: { imuDegPerMin: number; imuScale: number; motorSpread: number; sensors: number };
}

/** What works the claw. Air both ways; air against rubber bands that close it; a motor both ways; a motor that opens it through a ratchet, against rubber bands that close it. */
export type ClawDrive = 'piston' | 'spring' | 'motor' | 'ratchet';
/** Name, what it means for the driver, and the usual force per side in N. */
export const CLAWS: Record<ClawDrive, { name: string; about: string; force: number }> = {
  piston: { name: 'Piston', about: 'Air opens and closes it. Quick and strong, but every move uses air.', force: 25 },
  spring: { name: 'Piston and rubber bands', about: 'Rubber bands close it, air opens it. It uses half the air and still holds when the tank is empty.', force: 15 },
  motor: { name: 'Motor', about: 'A motor opens and closes it, and can stop part way. It has to keep pushing to hold a piece.', force: 25 },
  ratchet: { name: 'Ratchet', about: 'Rubber bands close it, a motor opens it through a ratchet and slips the other way. The motor rests while a piece is held, but works to keep the claw open.', force: 12 },
};
export const clawMotor = (c: RobotConfig) => c.claw.drive === 'motor' || c.claw.drive === 'ratchet';
export const clawAir = (c: RobotConfig) => !clawMotor(c);
export const clawBands = (c: RobotConfig) => c.claw.drive === 'spring' || c.claw.drive === 'ratchet';
/** Force of the bands on each side, `q` metres in from wide open: they pull hardest there, and as much as the setting says on a pin. */
export const bandForce = (forceN: number, q: number) => forceN * (1.3 - 10 * q);
/** Finger travel per radian of the motor behind a ratchet, metres. */
export const RATCHET_RACK = 0.008;
/** Force per side a ratchet claw's motor can open against, N (estimate, with a fifth lost in the gears). */
export const ratchetOpens = (d: MotorDef) => (0.4 * 1.05 * (d.half ? 1 : 200 / d.cartridge)) / (d.half ? 2 : 1) / RATCHET_RACK;
/** Motor turn that opens or releases a ratchet claw from anywhere, degrees. */
export const RATCHET_TURN = 400;
/** Inches between the pads of the open claw. */
export const CLAW_WIDE = 4.3;
/** The smallest opening a step can ask for: a little less and a pin does not fit. */
export const CLAW_LEAST = 2;
/** Finger travel per radian of a claw motor, metres. */
export const CLAW_RACK = 0.032;
/** How far in from the widest each finger stands then, metres. */
export const clawPart = (open: number) => Math.max(0, ((CLAW_WIDE - open) * IN) / 2);
/** Degrees the claw motor stands at, from wide open, with `open` inches between the pads. */
export const clawTurn = (open: number) => (clawPart(open) / CLAW_RACK) * (180 / Math.PI);
export const hasClaw = (c: RobotConfig) => c.claw.on !== false;
/** Everything held by air: 3-wire port and what it moves. */
export const pistonsOf = (c: RobotConfig): [string, string][] => [...(hasClaw(c) && clawAir(c) ? [[c.claw.adi, 'claw piston'] as [string, string]] : []), ...mechPistons(c).map(([a, n]) => [a, `${n} piston`] as [string, string])];
// ---------- drivetrains ----------
const w = (x: number, y: number, angle = 0, type: WheelType = 'omni', dia = 3.25, roller?: 45 | -45): WheelDef => ({ x, y, angle, type, dia, ...(roller ? { roller } : {}) });
const m = (port: number, cartridge: Cartridge = 600): MotorDef => ({ port, cartridge });
const small = (port: number, ratio?: number): MotorDef => ({ port, cartridge: 200, half: true, ...(ratio ? { ratio } : {}) });
export const DRIVE_NAMES: Record<DrivePreset, string> = { x: 'X-drive', mecanum: 'Mecanum', tank4: 'Tank, 4 wheels', tank6: 'Tank, 6 wheels', tank8: 'Tank, 8 wheels', h: 'H-drive', kiwi: 'Three-wheel (kiwi)', x6: 'X-drive with 2 power wheels', custom: 'Custom' };
export function driveGroups(p: DrivePreset): DriveGroup[] {
  const L = 5.125, W = 4.55, g = (name: string, motors: MotorDef[], ratio: number, ...ws: WheelDef[]): DriveGroup => ({ name, motors, ratio, wheels: ws });
  const x = () => [g('Front left', [m(-3)], 0.5, w(L, W, -45)), g('Front right', [m(2)], 0.5, w(L, -W, 45)), g('Back left', [m(-4)], 0.5, w(-L, W, 45)), g('Back right', [m(1)], 0.5, w(-L, -W, -45))];
  const S = 5.4, tank = (xs: [number, WheelType][], half: boolean, dia = 3.25) => [1, -1].map(s => g(s > 0 ? 'Left' : 'Right', [...(s > 0 ? [m(-3), m(-4)] : [m(2), m(1)]), ...(half ? [small(s > 0 ? -5 : 6, 1.8)] : [])], 0.6, ...xs.map(([a, t]) => w(a, s * S, 0, t, dia))));
  switch (p) {
    case 'mecanum': return [g('Front left', [m(-3)], 0.5, w(L, S, 0, 'mecanum', 4, -45)), g('Front right', [m(2)], 0.5, w(L, -S, 0, 'mecanum', 4, 45)), g('Back left', [m(-4)], 0.5, w(-L + 1, S, 0, 'mecanum', 4, 45)), g('Back right', [m(1)], 0.5, w(-L + 1, -S, 0, 'mecanum', 4, -45))];
    case 'tank4': return tank([[4.5, 'omni'], [-4.5, 'omni']], false);
    case 'tank6': return tank([[4.4, 'omni'], [0, 'traction'], [-4.4, 'omni']], true);
    case 'tank8': return tank([[4.7, 'omni'], [1.55, 'traction'], [-1.55, 'traction'], [-4.7, 'omni']], true, 2.75);
    case 'h': return [...tank([[4.5, 'omni'], [-4.5, 'omni']], false), g('Strafe', [m(-5)], 0.6, w(0, 0, -90))];
    case 'kiwi': return [g('Front left', [m(-3)], 0.5, w(3.6, 4.7, -30)), g('Front right', [m(2)], 0.5, w(3.6, -4.7, 30)), g('Back', [m(-4)], 0.5, w(-4.9, 0, -90))];
    case 'x6': return [...x(), g('Left power', [small(-5, 2.1)], 0.7, w(0, S)), g('Right power', [small(6, 2.1)], 0.7, w(0, -S))];
    default: return x();
  }
}
// ---------- lifts ----------
export const LIFT_NAMES: Record<LiftType, string> = { none: 'No lift', elevator: 'Elevator, one stage', cascade: 'Cascade elevator', arm: 'Single arm', fourbar: 'Four-bar', sixbar: 'Six-bar', dr4b: 'Double reverse four-bar' };
export function liftPreset(type: LiftType): Omit<LiftConfig, 'motors' | 'stageKg' | 'assist'> {
  const arm = (armIn: number, pivotXIn: number, pivotZIn: number, topDeg: number, ratio: number) => ({ type, stages: 2, spoolIn: 1.5, travelIn: 27, armIn, pivotXIn, pivotZIn, topDeg, ratio });
  if (type === 'arm') return arm(11, -4.8, 11, 55, 12 / 84); if (type === 'fourbar') return arm(12, -5.3, 12, 65, 12 / 84);
  if (type === 'sixbar') return arm(14.8, -5.8, 15.6, 70, 12 / 84); if (type === 'dr4b') return arm(10, 3.9, 11.8, 70, 12 / 84);
  return { ...arm(12, -5, 12, 65, 12 / 84), travelIn: type === 'elevator' ? 11.5 : 27 };
}
export const isArm = (t: LiftType) => t === 'arm' || t === 'fourbar' || t === 'sixbar' || t === 'dr4b';
export const liftCartridge = (t: LiftType): Cartridge => (isArm(t) ? 200 : 600);

export const SENSORS: Record<SensorKind, { name: string; wire: 'smart' | 'adi' | 'pair'; reads?: Reads[]; aimed: boolean; about: string }> = {
  imu: { name: 'Inertial sensor', wire: 'smart', aimed: false, about: 'Heading, tilt and acceleration, with drift.' },
  rotation: { name: 'Rotation sensor', wire: 'smart', reads: ['wheel', 'lift', 'wrist'], aimed: false, about: 'Angle of a tracking wheel, the lift or the wrist.' },
  distance: { name: 'Distance sensor', wire: 'smart', aimed: true, about: 'Range to the nearest surface, 20 to 2000 mm.' },
  optical: { name: 'Optical sensor', wire: 'smart', aimed: true, about: 'Colour and closeness of what is right in front of it.' },
  gps: { name: 'GPS sensor', wire: 'smart', aimed: true, about: 'Field position. Needs GPS code strips on the walls and a clear view of them.' },
  vision: { name: 'Vision sensor', wire: 'smart', aimed: true, about: 'Colour blobs that match your signatures.' },
  aivision: { name: 'AI Vision sensor', wire: 'smart', aimed: true, about: 'Colours, AprilTags and game objects.' },
  encoder: { name: 'Shaft encoder', wire: 'pair', reads: ['wheel', 'lift', 'wrist'], aimed: false, about: '360 counts per turn.' },
  pot: { name: 'Potentiometer', wire: 'adi', reads: ['lift', 'wrist'], aimed: false, about: 'Absolute angle as 0 to 4095.' },
  switch: { name: 'Limit or bumper switch', wire: 'adi', reads: ['bottom', 'top', 'touch'], aimed: true, about: 'Reads 1 while pressed.' },
  line: { name: 'Line tracker', wire: 'adi', aimed: true, about: 'Low over white tape, high over dark surfaces.' },
  ultrasonic: { name: 'Ultrasonic range finder', wire: 'pair', aimed: true, about: 'Range with a wide cone.' },
  gyro: { name: 'Yaw rate gyro', wire: 'adi', aimed: false, about: 'Older 3-wire gyro. Drifts faster than the inertial sensor.' },
  accel: { name: 'Accelerometer', wire: 'adi', reads: ['x', 'y', 'z'], aimed: false, about: 'One axis of the 3-wire accelerometer.' },
};
export const newSensor = (kind: SensorKind, port: number, adi: string, adi2: string): Sensor => {
  const s: Sensor = { kind, port, on: 'base', x: 0, y: 0, z: 5, yaw: 0, pitch: 0 }, i = SENSORS[kind];
  if (i.wire !== 'smart') s.adi = adi; if (i.wire === 'pair') s.adi2 = adi2; if (i.reads) s.reads = i.reads[0];
  if (s.reads === 'wheel') { s.dia = 2; s.z = 1; }
  if (kind === 'distance' || kind === 'ultrasonic') Object.assign(s, { x: 6.3, y: 5, z: 3 }); if (kind === 'optical') Object.assign(s, { on: 'carriage', x: -2.2, z: 0 });
  if (kind === 'gps') Object.assign(s, { x: -5.5, z: 9, yaw: 180 }); if (kind === 'vision' || kind === 'aivision') Object.assign(s, { x: 5, y: 4.5, z: 10, pitch: -25 });
  if (kind === 'line') Object.assign(s, { x: 4, z: 0.4, pitch: -90 }); return s;
};
export const DEFAULT_ROBOT: RobotConfig = {
  v: 2, name: 'X-drive and cascade', massKg: 6.8, comHeightIn: 4, frame: { lengthIn: 12.2, widthIn: 13.4 },
  drive: { preset: 'x', groups: driveGroups('x'), mu: 0.9, tractionMu: 1.05, rollingResistance: 0.025, efficiency: 0.9 },
  lift: { ...liftPreset('cascade'), motors: [m(18), m(19)], stageKg: 0.55, assist: 0 },
  wrist: { on: true, motor: small(8), ratio: 0.5 }, roller: { on: true, motor: small(9), mu: 1.1 },
  claw: { drive: 'piston', adi: 'A', motor: small(7), forceN: 25, mu: 1.0 },
  sensors: [{ kind: 'imu', port: 10, on: 'base', x: 0, y: 0, z: 4, yaw: 0, pitch: 0 }], cad: [], hideBuiltin: false,
  noise: { imuDegPerMin: 0.4, imuScale: 0.002, motorSpread: 0.015, sensors: 1 },
};
/** What a drift tank finds its place with: a tracking wheel each way, and distance sensors on its diagonals that look over the pieces at the walls when it stands at 45 degrees. */
export const DRIFT_SENSORS: Sensor[] = [{ ...newSensor('rotation', 11, '', ''), yaw: 90 }, { ...newSensor('rotation', 12, '', ''), x: 0, y: 0, yaw: 0 }, ...[[45, 5, 5.5], [135, -5, 5.5], [-135, -5, -5.5], [-45, 5, -5.5]].map(([yaw, x, y], i) => ({ ...newSensor('distance', 13 + i, '', ''), x, y, z: 10, yaw }))];
/** The robot of examples/drift-mpc: four omni wheels, tracking wheels and distance sensors. */
export const DRIFT_ROBOT: RobotConfig = { ...structuredClone(DEFAULT_ROBOT), name: 'Drift tank', drive: { ...DEFAULT_ROBOT.drive, preset: 'tank4', groups: driveGroups('tank4') }, sensors: [...structuredClone(DEFAULT_ROBOT.sensors), ...structuredClone(DRIFT_SENSORS)] };
/** A smaller drift tank that turns quicker and fits between the pieces. Its claw has a motor, so it can open part of the way where cups stand close together, and two more distance sensors look straight to the sides. With this claw motor it uses all the power the rules allow. */
export const COMPACT_ROBOT: RobotConfig = ((): RobotConfig => {
  const c = structuredClone(DRIFT_ROBOT), L = 10, W = 12, edge = (v: number, most: number) => (Math.abs(v) > most ? Math.sign(v) * most : v); c.name = 'Compact drift tank'; c.frame.lengthIn = L; c.frame.widthIn = W; c.claw.drive = 'motor'; c.claw.motor = { port: 7, cartridge: 200 };
  for (const g of c.drive.groups) for (const w of g.wheels) { w.x = Math.sign(w.x) * (L / 2 - 1.6); w.y = Math.sign(w.y) * (W / 2 - 1.3); } for (const s of c.sensors) { s.x = edge(s.x ?? 0, L / 2 - 0.6); s.y = edge(s.y ?? 0, W / 2 - 0.6); }
  for (const side of [1, -1]) c.sensors.push({ ...newSensor('distance', side > 0 ? 17 : 20, '', ''), x: L / 2 - 1, y: side * (W / 2 - 0.6), z: 10, yaw: side * 90 }); return c;
})();
export interface RobotPlacement { config: RobotConfig; alliance: Alliance; x: number; y: number; heading: number } // metres, compass degrees (0 = +y)

// ---------- drive geometry ----------
/** A wheel in metres. (ux, uy) is the direction it can push; `gain` is how much of the rim speed acts along it. */
export interface Wheel { x: number; y: number; ux: number; uy: number; gain: number; r: number; type: WheelType; group: number; angle: number }
export function wheels(c: RobotConfig): Wheel[] {
  return c.drive.groups.flatMap((g, group) => g.wheels.map(k => {
    const roll = (k.angle * Math.PI) / 180, a = k.type === 'mecanum' ? roll + ((k.roller ?? 45) * Math.PI) / 180 : roll;
    return { x: k.x * IN, y: k.y * IN, ux: Math.cos(a), uy: Math.sin(a), gain: k.type === 'mecanum' ? Math.SQRT1_2 : 1, r: (k.dia * IN) / 2, type: k.type, group, angle: roll };
  }));
}
export const ratioOf = (g: { ratio: number }, d: MotorDef) => d.ratio ?? g.ratio;
export const ratedRpm = (d: MotorDef) => (d.half ? 200 : d.cartridge);
/** No-load shaft speed of a drive group in rad/s; motors that disagree fight, so the slowest wins. */
export const groupFree = (g: DriveGroup) => (g.motors.length ? Math.min(...g.motors.map(d => ratedRpm(d) * 1.1 * ratioOf(g, d))) * (Math.PI / 30) : 0);
/** Fastest speed along a robot-frame direction (forward, left), in inches per second. */
export function speedAlong(c: RobotConfig, f: number, l: number) {
  let best = Infinity; for (const k of wheels(c)) { const g = c.drive.groups[k.group], d = Math.abs(k.ux * f + k.uy * l); if (d > 0.05 && g.motors.length) best = Math.min(best, (groupFree(g) * k.r * k.gain) / d); }
  return Number.isFinite(best) ? best / IN : 0;
}
/** Fastest turn on the spot, degrees per second. Unpowered wheels do not limit it. */
export function turnRate(c: RobotConfig) {
  let best = Infinity;
  for (const k of wheels(c)) {
    const g = c.drive.groups[k.group]; if (!g.motors.length) continue;
    const lever = Math.abs(k.x * k.uy - k.y * k.ux); if (lever <= 1e-6) continue;
    best = Math.min(best, (Math.abs(groupFree(g)) * k.r * k.gain) / lever);
  }
  return Number.isFinite(best) ? (best * 180) / Math.PI : 0;
}
/** True when the powered wheels can move the robot in every direction without turning. */
export function holonomic(c: RobotConfig) {
  const ws = wheels(c), p = ws.filter(k => c.drive.groups[k.group].motors.length); if (ws.some(k => k.type === 'traction')) return false;
  const a = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; for (const k of p) { const v = [k.ux, k.uy, (k.x * k.uy - k.y * k.ux) / 0.15]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) a[i][j] += v[i] * v[j]; }
  return a[0][0] * (a[1][1] * a[2][2] - a[1][2] ** 2) - a[0][1] * (a[0][1] * a[2][2] - a[1][2] * a[0][2]) + a[0][2] * (a[0][1] * a[1][2] - a[1][1] * a[0][2]) > 0.02;
}
// ---------- lift geometry ----------
/** Where the arm or carriage holds the claw at rest, metres. */
export const MOUNT = { x: 0.1, z: 0.115 }, HAND = { x: 0.135, z: -0.06 }, DR_GAP = 0.05;
export interface LiftKin { stages: number; max: number; lo: number; perRad: number; height(q: number): number; coord(inches: number): number; grip(q: number): [number, number]; topIn: number }
/** Relates the lift's own coordinate (metres of one stage, or radians of the arm) to claw height and motor turns. */
export function liftKin(c: RobotConfig): LiftKin {
  const l = c.lift, dx = (c.frame.lengthIn * IN) / 2 - 0.155, gx = MOUNT.x + HAND.x + dx, gz = MOUNT.z + HAND.z;
  if (!isArm(l.type)) {
    const n = l.type === 'none' ? 0 : l.type === 'elevator' ? 1 : Math.max(2, Math.min(3, Math.round(l.stages))), max = n ? (l.travelIn * IN) / n : 0;
    return { stages: n, max, lo: 0, perRad: l.ratio * l.spoolIn * IN, height: q => (q * n) / IN, coord: h => (n ? Math.max(0, Math.min(max, (h * IN) / n)) : 0), grip: q => [gx, gz + q * n], topIn: n ? l.travelIn : 0 };
  }
  const L = l.armIn * IN, px = l.pivotXIn * IN, pz = l.pivotZIn * IN, dr = l.type === 'dr4b', gap = dr ? DR_GAP : 0;
  const lo = Math.asin(Math.max(-0.97, Math.min(0.6, (MOUNT.z - pz - gap) / (dr ? 2 * L : L)))), max = Math.max(0.15, (l.topDeg * Math.PI) / 180 - lo);
  const grip = (q: number): [number, number] => {
    const t = lo + q, x = dr ? px : px + L * Math.cos(t), z = pz + gap + (dr ? 2 : 1) * L * Math.sin(t), r = l.type === 'arm' ? q : 0; // a plain arm tilts the claw as it rises
    return [x + HAND.x * Math.cos(r) - HAND.z * Math.sin(r), z + HAND.z * Math.cos(r) + HAND.x * Math.sin(r)];
  };
  const z0 = grip(0)[1], height = (q: number) => (grip(q)[1] - z0) / IN;
  let end = max; for (let q = 0.05; q < max; q += 0.02) if (height(q) > height(end)) end = q;
  const coord = (h: number) => { let a = 0, b = end; if (h >= height(end)) return end; for (let i = 0; i < 24; i++) { const k = (a + b) / 2; if (height(k) < h) a = k; else b = k; } return (a + b) / 2; };
  return { stages: 1, max, lo, perRad: l.ratio, height, coord, grip, topIn: height(end) };
}
/** Outline of the robot in metres: chassis box and how far the claw reaches when the lift is down. */
export function outline(c: RobotConfig) {
  const front = (c.frame.lengthIn * IN) / 2, half = (c.frame.widthIn * IN) / 2, [gx, gz] = liftKin(c).grip(0), tail = Math.min(-front, ...wheels(c).map(k => k.x - k.r * Math.abs(Math.cos(k.angle)) - 0.012 * Math.abs(Math.sin(k.angle))));
  return { tail, front, rear: -front, half, clearance: c.frame.clearIn === undefined ? 0.015 : c.frame.clearIn * IN, top: 0.11, gripX: gx, gripZ: gz, reach: hasClaw(c) ? gx + 0.035 : front };
}
// ---------- rules ----------
export interface Role { role: string; def: MotorDef; drive: boolean }
export function motorsOf(c: RobotConfig): Role[] {
  return [...c.drive.groups.flatMap(g => g.motors.map(def => ({ role: g.name, def, drive: true }))), ...(c.lift.type === 'none' ? [] : c.lift.motors.map(def => ({ role: 'Lift', def, drive: false }))),
    ...(c.wrist.on ? [{ role: 'Wrist', def: c.wrist.motor, drive: false }] : []), ...(c.roller.on ? [{ role: 'Toggle roller', def: c.roller.motor, drive: false }] : []), ...(hasClaw(c) && clawMotor(c) ? [{ role: 'Claw', def: c.claw.motor, drive: false }] : []), ...mechMotors(c)];
}
export const watts = (d: MotorDef) => (d.half ? 5.5 : 11);
/** Motor power against rules R10 and R11 of manual 2.2. */
export function power(c: RobotConfig) { const l = motorsOf(c); return { total: l.reduce((a, r) => a + watts(r.def), 0), drive: l.reduce((a, r) => a + (r.drive ? watts(r.def) : 0), 0) }; }
export const MAX_TOTAL_W = 88, MAX_DRIVE_W = 55;
/** Override limits the drivetrain too. In Push Back and High Stakes only the sum of all motors counts. */ export const driveLimit = (c: RobotConfig) => (c.game && c.game !== 'override' ? MAX_TOTAL_W : MAX_DRIVE_W);
/** Everything wrong with a robot, in plain words. */
export function problems(c: RobotConfig): string[] {
  const out: string[] = [], p = power(c), used = new Map<string, string>(), take = (k: string, who: string) => { const o = used.get(k); if (o) out.push(`${/^\d/.test(k) ? 'Port' : '3-wire port'} ${k} is used by both ${o} and ${who}.`); else used.set(k, who); };
  if (p.drive > driveLimit(c)) out.push(`The drivetrain uses ${p.drive} W of motors. Rule R11 allows ${MAX_DRIVE_W} W.`);
  if (p.total > MAX_TOTAL_W) out.push(`The robot uses ${p.total} W of motors. ${c.game === 'pushback' ? 'Rule R12 allows' : c.game && c.game !== 'override' ? 'The manual allows' : 'Rule R10 allows'} ${MAX_TOTAL_W} W.`);
  for (const r of motorsOf(c)) take(String(Math.abs(r.def.port)), `the ${r.role.toLowerCase()} motor`);
  for (const [a, who] of pistonsOf(c)) take(a, `the ${who === 'claw piston' ? who : who.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}`); const boxes = new Set<number>();
  for (const s of c.sensors) { const i = SENSORS[s.kind], who = `the ${i.name.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}`; if (i.wire === 'smart') take(String(s.port), who); else { if (s.port) boxes.add(s.port); for (const a of [s.adi, i.wire === 'pair' ? s.adi2 : undefined]) if (a) take(s.port ? `${a} on expander ${s.port}` : a, who); if (i.wire === 'pair' && !['AB', 'CD', 'EF', 'GH'].includes(`${s.adi}${s.adi2}`)) out.push(`${i.name} needs a neighbouring pair of 3-wire ports: AB, CD, EF or GH.`); } }
  for (const b of boxes) take(String(b), 'the 3-Wire Expander');
  if (!c.drive.groups.some(g => g.motors.length && g.wheels.length)) out.push('The drivetrain has no powered wheels.');
  const ws = wheels(c); if (ws.length < 3) out.push('The robot needs at least three wheels to stand on.');
  else { const cx = -0.02 * 0.7, hull = ws.map(k => Math.atan2(k.y, k.x - cx)).sort((a, b) => a - b); let gap = 0; hull.forEach((a, i) => { gap = Math.max(gap, (i + 1 < hull.length ? hull[i + 1] : hull[0] + 2 * Math.PI) - a); }); if (gap > Math.PI) out.push('The balance point is outside the wheels, so the robot will tip over.'); }
  const o = outline(c), len = (Math.max(o.front, o.reach) - (c.roller.on ? o.tail - 0.013 : o.tail)) / IN; if (len > 18.02 || c.frame.widthIn > 18.02) out.push(`The robot starts ${Math.max(len, c.frame.widthIn).toFixed(2)} in long. It must fit in an 18 in cube at the start.`);
  if (mechsOf(c).length) { const [lo, hi] = startBox(c), size = hi.map((v, i) => (v - lo[i]) / IN), names = ['long', 'wide', 'tall']; size.forEach((v, i) => { if (v > 18.02 && !(i === 0 && len > 18.02) && !(i === 1 && c.frame.widthIn > 18.02)) out.push(`The robot starts ${v.toFixed(2)} in ${names[i]}. It must fit in an 18 in cube at the start.`); }); }
  return out.concat(mechProblems(c));
}
export const freePort = (c: RobotConfig) => { const t = new Set([...motorsOf(c).map(r => Math.abs(r.def.port)), ...c.sensors.map(s => s.port)]); for (let p = 1; p <= 21; p++) if (!t.has(p)) return p; return 21; };
/** A free 3-wire port, or null when every one (or every pair) is taken. Never hands out a port that is already used. */
export const freeAdi = (c: RobotConfig, pair = false): string | null => { const t = new Set([...pistonsOf(c).map(p => p[0]), ...c.sensors.flatMap(s => (s.port && SENSORS[s.kind].wire !== 'smart' ? [] : [s.adi, s.adi2]))]); for (const a of pair ? 'ACEG' : 'HGFEDCBA') if (!t.has(a) && (!pair || !t.has(String.fromCharCode(a.charCodeAt(0) + 1)))) return a; return null; };

/** Turns settings saved by the first version into the current format. Returns null when there is nothing usable. */
export function upgradeRobot(o: any): RobotConfig | null { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!o || typeof o !== 'object') return null; const d = structuredClone(DEFAULT_ROBOT);
  try {
    if (o.v === 2) { const r = { ...d, ...o, frame: { ...d.frame, ...o.frame }, drive: { ...d.drive, ...o.drive }, lift: { ...d.lift, ...o.lift }, wrist: { ...d.wrist, ...o.wrist }, roller: { ...d.roller, ...o.roller }, claw: { ...d.claw, ...o.claw }, noise: { ...d.noise, ...o.noise } } as RobotConfig; if (o.mechs !== undefined) { r.mechs = (Array.isArray(o.mechs) ? o.mechs : []).map(cleanMech).filter((q: Mechanism | null): q is Mechanism => !!q); r.mechs!.forEach((q, i) => { if (r.mechs!.some((p, j) => j < i && p.id === q.id)) q.id = 1 + Math.max(...r.mechs!.map(p => p.id)); }); } if (r.claw.on === false) r.wrist.on = false; return Array.isArray(r.drive.groups) && r.drive.groups.every(g => Array.isArray(g.motors) && Array.isArray(g.wheels)) && Array.isArray(r.sensors) && Array.isArray(r.cad) && Array.isArray(r.lift.motors) ? r : null; }
    const q = o.drive, L = q.wheelbaseIn / 2, W = q.trackIn / 2; if (![L, W, q.ratio, q.wheelDiaIn].every(Number.isFinite)) return null;
    const at: Record<string, [string, number, number, number]> = { fl: ['Front left', L, W, -45], fr: ['Front right', L, -W, 45], bl: ['Back left', -L, W, 45], br: ['Back right', -L, -W, -45] };
    let g: DriveGroup[] = Object.entries(at).map(([k, [name, x, y, a]]) => ({ name, ratio: q.ratio, motors: q.ports[k].map((p: number) => m(p, q.cartridge)), wheels: [q.type === 'x' ? w(x, y, a, 'omni', q.wheelDiaIn) : q.type === 'mecanum' ? w(x, y, 0, 'mecanum', q.wheelDiaIn, a as 45) : w(x, y, 0, 'omni', q.wheelDiaIn)] }));
    if (q.type === 'tank') g = [[0, 2, 'Left'], [1, 3, 'Right']].map(([a, b, name]) => ({ name: name as string, ratio: q.ratio, motors: [...g[a as number].motors, ...g[b as number].motors], wheels: [...g[a as number].wheels, ...g[b as number].wheels] }));
    d.name = String(o.name ?? d.name).replace(' + ', ' and '); d.massKg = o.massKg; d.comHeightIn = o.comHeightIn; d.drive = { ...d.drive, preset: q.type === 'tank' ? 'tank4' : q.type, groups: g, mu: q.mu, rollingResistance: q.rollingResistance, efficiency: q.efficiency };
    d.lift = { ...d.lift, motors: o.lift.ports.map((p: number) => m(p, o.lift.cartridge)), ratio: o.lift.ratio, spoolIn: o.lift.spoolIn, travelIn: o.lift.travelIn, stageKg: o.lift.stageKg };
    d.wrist.motor.port = o.wrist.port; d.wrist.ratio = o.wrist.ratio; d.roller.motor.port = o.roller.port; d.roller.mu = o.roller.mu; d.claw.adi = o.claw.adi; d.claw.forceN = o.claw.forceN; d.claw.mu = o.claw.mu; d.noise = { ...d.noise, ...o.noise };
    d.sensors = [{ ...d.sensors[0], port: o.imuPort }]; for (const t of o.sensors?.rotation ?? []) d.sensors.push({ ...newSensor('rotation', t.port, '', ''), x: t.x, y: t.y, yaw: t.angle, dia: t.diaIn }); for (const t of o.sensors?.distance ?? []) d.sensors.push({ ...newSensor('distance', t.port, '', ''), x: t.x, y: t.y, z: t.z, yaw: t.angle });
    if (o.sensors?.gpsPort) d.sensors.push(newSensor('gps', o.sensors.gpsPort, '', '')); return d;
  } catch { return null; }
}
