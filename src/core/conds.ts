// Conditions a routine can wait for, drive until or choose by, and everything the sensors of a robot can tell it.
// They read the simulated sensors, with their noise and update rate, never where things really are.
import { SENSORS, type RobotConfig, type Sensor, type SensorKind } from './robot.ts';
import { hsv, sensorLabel, type Reading } from './sensors.ts';

/** Which sensor of the robot: its kind and where it is plugged in. */
export interface SensorRef { kind: SensorKind; port: number; adi?: string }
export type Cmp = 'lt' | 'gt' | 'yes' | 'no';
export type Cond =
  /** The running drive has covered this distance. */ | { c: 'driven'; inches: number }
  /** The running drive is this close to its end. */ | { c: 'left'; inches: number }
  /** No drive is running. */ | { c: 'arrived' }
  /** Seconds since the routine began. */ | { c: 'time'; s: number }
  | { c: 'near'; x: number; y: number; inches: number }
  | { c: 'heading'; deg: number; within?: number }
  | { c: 'lift'; cmp: 'lt' | 'gt'; inches: number }
  /** One of the things a sensor reads (`readsOf`). 'yes' and 'no' are for reads that are true or false; the others compare with `v`. */
  | { c: 'sensor'; at: SensorRef; read: string; cmp: Cmp; v?: number }
  /** Several at once: every one, at least one, or the opposite of the one in it. */ | { c: 'all' | 'any' | 'not'; of: Cond[] };
export type CondKind = Cond['c'];
export const COND_KINDS: CondKind[] = ['driven', 'left', 'arrived', 'time', 'near', 'heading', 'lift', 'sensor', 'all', 'any', 'not'];
export type Many = Extract<Cond, { of: Cond[] }>; export const isMany = (q: Cond): q is Many => q.c === 'all' || q.c === 'any' || q.c === 'not';
/** The single conditions a condition is made of. */
export const leaves = (q: Cond): Exclude<Cond, Many>[] => (isMany(q) ? q.of.flatMap(leaves) : [q]);
/** Conditions that may be joined to one. */ export const JOIN = 4;
/** Conditions that mean nothing without a running drive. They hold at once then, so nothing ever hangs on them. */
export const needsDrive = (c: Cond) => c.c === 'driven' || c.c === 'left' || c.c === 'arrived';
/** Degrees off that still count as facing a heading, when the step does not say. */
export const WITHIN = 3;

/** One thing a sensor can tell. `yes` marks a read that is true or false, and holds its words for both. */
export interface Read { id: string; name: string; unit: string; lo: number; hi: number; def: number; less?: boolean; yes?: [string, string]; get(r: Reading): number; /** the same in C++, for a sensor called `o` */ cpp(o: string): string; /** needs one of the shared C++ helpers */ help?: 'sees' | 'patch' | 'sonic' }
const num = (v: number) => String(+v.toFixed(1)).replace('-', '−');
/** Hue ranges of the three game colours. Red goes round through 0. */
const HUES: Record<'red' | 'blue' | 'yellow', [number, number]> = { red: [335, 20], blue: [185, 230], yellow: [35, 70] };
const inHue = (h: number, [a, b]: [number, number]) => (a <= b ? h >= a && h <= b : h >= a || h <= b);
/** What an optical sensor sees right in front of it, or null when nothing coloured is close. */
export function colourOf(r: Reading): 'red' | 'blue' | 'yellow' | null { const [h, s, , near] = r.v; return near > 60 && s > 0.45 ? (['red', 'blue', 'yellow'] as const).find(k => inHue(h, HUES[k])) ?? null : null; }
const widest = (r: Reading, ok: (b: NonNullable<Reading['blobs']>[number]) => boolean) => Math.max(0, ...(r.blobs ?? []).filter(ok).map(b => b.w * 100));
const COLOURS = ['red', 'blue', 'yellow'] as const, big = (s: string) => s[0].toUpperCase() + s.slice(1), dia = (s: Sensor) => s.dia ?? 2;
const patch = (k: (typeof COLOURS)[number], i: number, ai: boolean): Read => ({ id: k, name: `${big(k)} patch, width`, unit: '% of the picture', lo: 0, hi: 100, def: 10, get: r => widest(r, b => { const q = hsv(b.rgb); return b.kind === 0 && q.s > 0.45 && inHue(q.h, HUES[k]); }), cpp: o => (ai ? `sim_patch(${o}, pros::AivisionDetectType::color, ${i + 1})` : `sim_patch(${o}, ${i + 1})`), help: 'patch' });
/** Everything a sensor can tell a routine, the most useful first. */
export function readsOf(s: Sensor): Read[] {
  const one = (id: string, name: string, unit: string, lo: number, hi: number, def: number, get: Read['get'], cpp: Read['cpp'], o: Partial<Read> = {}): Read => ({ id, name, unit, lo, hi, def, get, cpp, ...o }), what = s.reads === 'wheel' ? 'Wheel angle' : s.reads === 'lift' ? 'Lift angle' : 'Wrist angle';
  const roll = (deg: (r: Reading) => number, cpp: Read['cpp']) => (s.reads === 'wheel' ? [one('rolled', 'Distance rolled', 'in', -600, 600, 12, r => (deg(r) / 360) * Math.PI * dia(s), o => `(${cpp(o)} * ${+((Math.PI * dia(s)) / 360).toFixed(6)})`)] : []);
  switch (s.kind) {
    case 'distance': return [one('dist', 'Distance', 'in', 0, 78, 6, r => r.v[0] / 25.4, o => `(${o}.get() / 25.4)`, { less: true })]; // 9999 mm when nothing is in range
    case 'ultrasonic': return [one('dist', 'Distance', 'in', 0, 118, 6, r => (r.v[0] < 0 ? 394 : r.v[0] / 254), o => `sim_sonic(${o}.get_value())`, { less: true, help: 'sonic' })];
    case 'optical': return [...COLOURS.map(k => one(k, `Sees ${k}`, '', 0, 1, 1, r => +(colourOf(r) === k), o => `sim_sees(${o}, ${HUES[k].join(', ')})`, { yes: [`sees ${k}`, `does not see ${k}`], help: 'sees' as const })), one('near', 'Closeness', 'of 255', 0, 255, 100, r => r.v[3], o => `${o}.get_proximity()`), one('hue', 'Hue', '°', 0, 360, 180, r => r.v[0], o => `${o}.get_hue()`), one('bright', 'Brightness', '%', 0, 100, 5, r => r.v[2] * 100, o => `(${o}.get_brightness() * 100)`)];
    case 'line': return [one('line', 'Reading', 'of 4095, low is light', 0, 4095, 1500, r => r.v[0], o => `${o}.get_value()`, { less: true })];
    case 'switch': return [one('pressed', 'Pressed', '', 0, 1, 1, r => r.v[0], o => `${o}.get_value()`, { yes: ['is pressed', 'is not pressed'] })];
    case 'rotation': return [...roll(r => r.v[0] / 100, o => `(${o}.get_position() / 100.0)`), one('angle', what, '°', -36000, 36000, 90, r => r.v[0] / 100, o => `(${o}.get_position() / 100.0)`), one('speed', 'Turning speed', '°/s', -6000, 6000, 100, r => r.v[1] / 100, o => `(${o}.get_velocity() / 100.0)`)];
    case 'encoder': return [...roll(r => r.v[0], o => `${o}.get_value()`), one('angle', what, '°', -36000, 36000, 90, r => r.v[0], o => `${o}.get_value()`)];
    case 'pot': return [one('angle', 'Reading', 'of 4095', 0, 4095, 2000, r => r.v[0], o => `${o}.get_value()`)];
    case 'imu': return [one('turned', 'Turned since the start', '°', -3600, 3600, 90, r => r.v[0], o => `(${o}.get_rotation() - ${o}_0)`), one('rate', 'Turning speed', '°/s', -1000, 1000, 100, r => r.v[5], o => `${o}.get_gyro_rate().z`), one('pitch', 'Tilt, front to back', '°', -90, 90, 10, r => r.v[1], o => `${o}.get_pitch()`), one('roll', 'Tilt, side to side', '°', -90, 90, 10, r => r.v[2], o => `${o}.get_roll()`)];
    case 'gyro': return [one('turned', 'Turned since the start', '°', -3600, 3600, 90, r => r.v[0], o => `(${o}.get_value() / 10.0)`)];
    case 'accel': return [one('accel', `Reading, ${s.reads ?? 'x'} axis`, 'of 4095, 2048 is none', 0, 4095, 2400, r => r.v[0], o => `${o}.get_value()`)];
    case 'gps': return [one('x', 'x of the sensor', 'in', -72, 72, 0, r => r.v[0] / 0.0254, o => `(${o}.get_position().x / 0.0254)`), one('y', 'y of the sensor', 'in', -72, 72, 0, r => r.v[1] / 0.0254, o => `(${o}.get_position().y / 0.0254)`), one('error', 'Error it expects', 'in', 0, 40, 1, r => r.v[3] / 0.0254, o => `(${o}.get_error() / 0.0254)`, { less: true })];
    case 'vision': return COLOURS.map((k, i) => patch(k, i, false));
    case 'aivision': return [one('pin', 'Pin, width', '% of the picture', 0, 100, 10, r => widest(r, b => b.kind === 1 && b.id === 0), o => `sim_patch(${o}, pros::AivisionDetectType::object, 0)`, { help: 'patch' }), one('cup', 'Cup, width', '% of the picture', 0, 100, 10, r => widest(r, b => b.kind === 1 && b.id === 1), o => `sim_patch(${o}, pros::AivisionDetectType::object, 1)`, { help: 'patch' }), one('tag', 'Any AprilTag', '', 0, 1, 1, r => +(r.blobs ?? []).some(b => b.kind === 2), o => `sim_tag(${o})`, { yes: ['sees an AprilTag', 'sees no AprilTag'], help: 'patch' }), ...COLOURS.map((k, i) => patch(k, i, true))];
  }
}
export const refOf = (s: Sensor): SensorRef => ({ kind: s.kind, port: s.port, ...(SENSORS[s.kind].wire === 'smart' ? {} : { adi: s.adi }) });
export const isRef = (s: Sensor, r: SensorRef) => s.kind === r.kind && s.port === r.port && (SENSORS[s.kind].wire === 'smart' || s.adi === r.adi);
export const sensorAt = (c: RobotConfig, r: SensorRef) => c.sensors.find(s => isRef(s, r));
const lower = (t: string) => (/^[A-Z][a-z ]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
/** A sensor by name and plug: "Distance sensor, port 12". */
export const sensorName = (r: SensorRef, s?: Sensor) => `${SENSORS[r.kind].name}, ${lower(sensorLabel(s ?? ({ ...r, adi2: '' } as unknown as Sensor)))}`;
/** What an angle sensor turns with, for the list of sensors. */
export const readFor = (c: RobotConfig, q: Extract<Cond, { c: 'sensor' }>) => { const s = sensorAt(c, q.at); return s && readsOf(s).find(r => r.id === q.read); };
/** A new condition on a sensor, with a value to start from. */
export const newSensorCond = (s: Sensor, read = readsOf(s)[0]): Cond => ({ c: 'sensor', at: refOf(s), read: read.id, ...(read.yes ? { cmp: 'yes' } : { cmp: read.less ? 'lt' : 'gt', v: read.def }) });

/** What a condition can look at. Inches, seconds and compass degrees. */
export interface Senses { x: number; y: number; heading: number; time: number; driving: boolean; gone: number; left: number; lift: number; cfg: RobotConfig; reading(at: SensorRef): Reading | undefined }
const off = (a: number, b: number) => Math.abs((((a - b + 180) % 360) + 360) % 360 - 180);
/** The number a condition compares, or null when it has none or its sensor is missing. */
export function valueOf(q: Cond, w: Senses): number | null {
  switch (q.c) { case 'all': case 'any': case 'not': return null; case 'driven': return w.gone; case 'left': return w.left; case 'time': return w.time; case 'near': return Math.hypot(w.x - q.x, w.y - q.y); case 'heading': return ((w.heading % 360) + 360) % 360; case 'lift': return w.lift; case 'arrived': return null;
    case 'sensor': { const s = sensorAt(w.cfg, q.at), r = s && w.reading(q.at), k = s && readsOf(s).find(x => x.id === q.read), v = r?.v.length && k ? k.get(r) : NaN; return Number.isFinite(v) ? v : null; } }
}
/** Whether a condition holds. One about a missing sensor never does. */
export function holds(q: Cond, w: Senses): boolean {
  if (q.c === 'all') return q.of.every(k => holds(k, w)); if (q.c === 'any') return q.of.some(k => holds(k, w)); if (q.c === 'not') return !q.of.some(k => holds(k, w));
  const v = valueOf(q, w); if (needsDrive(q) && !w.driving) return true;
  switch (q.c) { case 'driven': return v! >= q.inches; case 'left': return v! <= q.inches; case 'arrived': return !w.driving; case 'time': return v! >= q.s - 1e-9; case 'near': return v! <= q.inches; case 'heading': return off(w.heading, q.deg) <= (q.within ?? WITHIN); case 'lift': return q.cmp === 'lt' ? v! < q.inches : v! > q.inches;
    case 'sensor': return v !== null && (q.cmp === 'yes' ? v > 0.5 : q.cmp === 'no' ? v < 0.5 : q.cmp === 'lt' ? v < (q.v ?? 0) : v > (q.v ?? 0)); }
}
/** A condition in words that follow "until" or "if". */
export function sayCond(q: Cond, c?: RobotConfig): string {
  switch (q.c) {
    case 'all': case 'any': return q.of.map(k => (isMany(k) && k.of.length > 1 ? `(${sayCond(k, c)})` : sayCond(k, c))).join(q.c === 'all' ? ' and ' : ' or ') || 'nothing'; case 'not': return `not ${q.of.map(k => sayCond(k, c)).join(' or ')}`;
    case 'driven': return `${num(q.inches)} in into the drive`; case 'left': return `${num(q.inches)} in before the drive ends`; case 'arrived': return 'the drive is finished'; case 'time': return `${num(q.s)} s into the routine`;
    case 'near': return `within ${num(q.inches)} in of ${num(q.x)}, ${num(q.y)}`; case 'heading': return `facing ${num(q.deg)}°`; case 'lift': return `the lift is ${q.cmp === 'lt' ? 'below' : 'above'} ${num(q.inches)} in`;
    case 'sensor': { const s = c && sensorAt(c, q.at), r = s && readsOf(s).find(k => k.id === q.read), who = `the ${lower(SENSORS[q.at.kind].name)} (${lower(sensorLabel(s ?? ({ ...q.at, adi2: '' } as unknown as Sensor)))})`; if (!r) return `${who} says so`; if (r.yes) return `${who} ${r.yes[q.cmp === 'no' ? 1 : 0]}`;
      const many = s && readsOf(s).length > 1 ? `${lower(r.name)} of ${who}` : who, u = r.unit.split(',')[0]; return `${many} is ${q.cmp === 'lt' ? 'less' : 'more'} than ${num(q.v ?? 0)}${u === '°' || u === '°/s' ? u : u ? ` ${u}` : ''}`; }
  }
}
/** Why a condition cannot work on this robot, or null. `busy`: a drive is running when it is reached. */
export function condProblem(q: Cond, c: RobotConfig, busy: boolean, lift: number): string | null {
  if (isMany(q)) return q.of.length ? q.of.map(k => condProblem(k, c, busy, lift)).find(t => t) ?? null : 'it has no condition';
  if (needsDrive(q) && !busy) return 'no drive is running. Turn on "Start the next steps while driving" in the drive before it';
  if (q.c === 'lift') { if (c.lift.type === 'none' || !c.lift.motors.length) return 'this robot has no powered lift'; if (q.cmp === 'gt' && q.inches >= lift - 0.05) return `the lift only reaches ${lift.toFixed(1)} in`; if (q.cmp === 'lt' && q.inches <= 0) return 'the lift never goes below 0 in'; }
  if (q.c === 'sensor') {
    const s = sensorAt(c, q.at); if (!s) { const other = c.sensors.filter(k => k.kind === q.at.kind); return `the ${lower(SENSORS[q.at.kind].name)} it reads (${lower(sensorLabel({ ...q.at, adi2: '' } as unknown as Sensor))}) is no longer on this robot${other.length ? `. Choose the one on ${lower(sensorLabel(other[0]))} instead` : ''}`; }
    const r = readsOf(s).find(k => k.id === q.read); if (!r) return `the ${lower(SENSORS[s.kind].name)} no longer measures that`; if (!r.yes === (q.cmp === 'yes' || q.cmp === 'no')) return 'the comparison does not fit what the sensor measures';
    if (s.kind === 'pot' && s.reads !== 'wrist' && c.lift.type === 'none') return 'this robot has no lift for the potentiometer to measure';
  } return null;
}
const other = { lt: 'gt', gt: 'lt', yes: 'yes', no: 'no' } as const, half = (d: number) => (d + 180) % 360;
/** The condition for the turned (blue) or mirrored copy of a routine. */
export function turnCond(q: Cond, how: 'half' | 'mirror' | 'side'): Cond {
  if (isMany(q)) return { ...q, of: q.of.map(k => turnCond(k, how)) };
  if (how === 'side') { if (q.c === 'near') return { ...q, x: -q.x || 0 }; if (q.c === 'heading') return { ...q, deg: (((360 - q.deg) % 360) + 360) % 360 }; if (q.c !== 'sensor') return q; if (q.read === 'red' || q.read === 'blue') return { ...q, read: q.read === 'red' ? 'blue' : 'red' }; return (q.at.kind === 'gps' && q.read === 'x') || q.read === 'turned' || q.read === 'rate' || q.read === 'roll' ? { ...q, cmp: other[q.cmp], ...(q.v === undefined ? {} : { v: -q.v || 0 }) } : q; }
  if (q.c === 'near') return how === 'half' ? { ...q, x: -q.x || 0, y: -q.y || 0 } : { ...q, x: q.y, y: q.x }; if (q.c === 'heading') return { ...q, deg: how === 'half' ? half(q.deg) : (((90 - q.deg) % 360) + 360) % 360 }; if (q.c !== 'sensor') return q;
  const flip = (): Cond => ({ ...q, cmp: other[q.cmp], ...(q.v === undefined ? {} : { v: -q.v || 0 }) });
  if (how === 'half') { if (q.at.kind === 'gps' && (q.read === 'x' || q.read === 'y')) return flip(); return q.read === 'red' ? { ...q, read: 'blue' } : q.read === 'blue' ? { ...q, read: 'red' } : q; }
  if (q.at.kind === 'gps' && (q.read === 'x' || q.read === 'y')) return { ...q, read: q.read === 'x' ? 'y' : 'x' }; return q.read === 'turned' || q.read === 'rate' || q.read === 'roll' ? flip() : q;
}
