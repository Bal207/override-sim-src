// What each key, button and stick does. Pure: no page, no devices, so all of it can be tested.
// A profile only holds what the user changed. Everything else follows the defaults below.
import { BTN } from '../core/session.ts';
import { MECHS, mechKeys, mechsOf } from '../core/mechs.ts';
import { hasClaw, type RobotConfig } from '../core/robot.ts';
import { gameOf } from '../games/index.ts';

export type Device = 'keys' | 'pad' | 'vex';
/** The robot runs the built-in controls, or the user's own code, for which every device stands in for a V5 controller. */
export type Mode = 'builtin' | 'code';
export type Button = keyof typeof BTN;
export type Stick = 'LX' | 'LY' | 'RX' | 'RY';
export type Way = 'fwd' | 'back' | 'left' | 'right' | 'turnL' | 'turnR' | 'ryUp' | 'ryDown';
export type MatchAct = 'slow' | 'load1' | 'load2' | 'sleeve1' | 'sleeve2' | 'camera' | 'pause' | 'reset' | 'help';
export type Target = Button | Stick | Way | MatchAct;
/** Keyboard: a key code such as KeyW. Gamepads: b3 = button 3, a1 = axis 1, a1r = axis 1 reversed, a1+ and a1- = one half of it used as a button, h9u = up on the hat in axis 9. */
export type Input = string;
export type Binds = Partial<Record<Target, Input[]>>;
export type Style = 'split' | 'arcade' | 'curvature' | 'tank';
export interface Sticks { dead: number; curve: number; drive: number; turn: number; swap: boolean; style: Style; invert: Record<Stick, boolean> }
export interface Profile { name: string; binds: Record<Device, Record<Mode, Binds>>; sticks: Record<'pad' | 'vex', Sticks> }
/** The camera views, as in scene.ts. */
export type View = 'driver' | 'chase' | 'onboard' | 'free' | 'plan';
/** What "forward" means on robots that can drive sideways: a direction on the field, or the robot's own front. */
export type Steer = 'field' | 'robot';
export type DriveMode = 'easy' | 'direct';
export interface Controls { profiles: Profile[]; current: number; /** id of the gamepad to use when there are several */ use: string; /** for every profile */ steer: Record<View, Steer>; /** easy shapes keys and holds heading; direct passes sticks through */ driving: DriveMode }

export const BUTTONS = Object.keys(BTN) as Button[], STICKS: Stick[] = ['LX', 'LY', 'RX', 'RY'], WAYS: Way[] = ['fwd', 'back', 'left', 'right', 'turnL', 'turnR', 'ryUp', 'ryDown'];
export const MATCH: MatchAct[] = ['slow', 'load1', 'load2', 'sleeve1', 'sleeve2', 'camera', 'pause', 'reset', 'help'], TARGETS: Target[] = [...STICKS, ...WAYS, ...BUTTONS, ...MATCH];
const DEVICES: Device[] = ['keys', 'pad', 'vex'], MODES: Mode[] = ['builtin', 'code'], MOST = 4;

const MOVE: Binds = { fwd: ['KeyW'], back: ['KeyS'], left: ['KeyA'], right: ['KeyD'] };
const GAME: Binds = { slow: ['ShiftLeft', 'ShiftRight'], load1: ['Digit1'], load2: ['Digit2'], sleeve1: ['Digit3'], sleeve2: ['Digit4'], camera: ['KeyV'], pause: ['KeyP'], reset: ['KeyR'], help: ['KeyH'] };
const STICK: Binds = { LX: ['a0'], LY: ['a1r'], RX: ['a2'], RY: ['a3r'] };
/** As printed on the V5 controller, by position in the browser's standard layout. */
const V5: Binds = { ...STICK, L1: ['b4'], L2: ['b6'], R1: ['b5'], R2: ['b7'], UP: ['b12'], DOWN: ['b13'], LEFT: ['b14'], RIGHT: ['b15'], B: ['b0'], A: ['b1'], Y: ['b2'], X: ['b3'] };
export const DEFAULTS: Record<Device, Record<Mode, Binds>> = {
  keys: {
    builtin: { ...MOVE, turnL: ['ArrowLeft', 'KeyJ', 'KeyQ'], turnR: ['ArrowRight', 'KeyL', 'KeyE'], L1: ['KeyC'], L2: ['KeyF'], X: ['KeyG'], R1: ['KeyI', 'ArrowUp'], R2: ['KeyK', 'ArrowDown'], LEFT: ['KeyZ'], RIGHT: ['KeyX'], B: ['KeyB'], Y: ['KeyY'], A: ['KeyT'], UP: ['KeyU'], DOWN: ['KeyN'], ...GAME },
    code: { ...MOVE, fwd: ['KeyW', 'ArrowUp'], back: ['KeyS', 'ArrowDown'], turnL: ['ArrowLeft', 'KeyJ'], turnR: ['ArrowRight', 'KeyL'], R1: ['KeyI'], R2: ['KeyK'], L1: ['Space'], L2: ['KeyF'], X: ['KeyG'], LEFT: ['KeyQ'], RIGHT: ['KeyE'], Y: ['KeyZ'], B: ['KeyX'], A: ['KeyC'], UP: ['KeyT'], DOWN: ['KeyB'], ...GAME },
  },
  pad: { builtin: { ...STICK, L1: ['b1'], L2: ['b2'], X: ['b3'], R1: ['b7', 'b12'], R2: ['b6', 'b13'], LEFT: ['b4', 'b14'], RIGHT: ['b5', 'b15'], Y: ['b10'], B: ['b11'], A: ['b8'] }, code: V5 },
  vex: { builtin: V5, code: V5 },
};
/** Default curve: gentle near the centre, full speed at the edge. */
export const DEFAULT_CURVE = 0.5;
export const plainSticks = (): Sticks => ({ dead: 0, curve: DEFAULT_CURVE, drive: 1, turn: 1, swap: false, style: 'split', invert: { LX: false, LY: false, RX: false, RY: false } });
export const newProfile = (name: string): Profile => ({ name, binds: { keys: { builtin: {}, code: {} }, pad: { builtin: {}, code: {} }, vex: { builtin: {}, code: {} } }, sticks: { pad: plainSticks(), vex: plainSticks() } });
export const VIEWS: [View, string][] = [['driver', 'Driver'], ['chase', 'Chase'], ['onboard', 'Robot'], ['free', 'Free'], ['plan', 'Top']];
export const allSteer = (s: Steer) => Object.fromEntries(VIEWS.map(([v]) => [v, s])) as Record<View, Steer>;
/** Views that stand still on the field drive by the field, views that ride along drive by the robot. */
export const defaultSteer = (): Record<View, Steer> => ({ ...allSteer('field'), chase: 'robot', onboard: 'robot' });
export const usualSteer = (c: Controls) => { const d = defaultSteer(); return VIEWS.every(([v]) => c.steer[v] === d[v]); };
/** What stick-up means in a view (`Pad.face`). By the field it is away from the camera. The two views that turn with the robot have no fixed direction, so there it is away from the driver's own wall. `free` is the compass heading of the free camera. */
export const faceOf = (v: View, s: Steer, alliance: 'red' | 'blue', free: number): number | 'robot' => (s === 'robot' ? 'robot' : v === 'plan' ? 0 : v === 'free' ? (Math.round(free / 5) * 5) % 360 : alliance === 'red' ? 90 : 270);
/** The same in words. */
export const wayOf = (v: View, s: Steer) => (s === 'robot' ? 'the robot’s own front' : v === 'plan' ? 'up on the screen' : v === 'chase' || v === 'onboard' ? 'away from your driver station' : 'away from the camera');
export const defaultControls = (): Controls => ({ profiles: [newProfile('Default')], current: 0, use: '', steer: defaultSteer(), driving: 'easy' });
export const profileOf = (c: Controls) => c.profiles[c.current] ?? c.profiles[0];
export const inputsOf = (p: Profile, d: Device, m: Mode, t: Target): Input[] => p.binds[d][m][t] ?? DEFAULTS[d][m][t] ?? [];
const same = (a: Input[], b: Input[]) => a.length === b.length && a.every((x, i) => x === b[i]);
export const isDefault = (p: Profile, d: Device, m: Mode, t: Target) => same(inputsOf(p, d, m, t), DEFAULTS[d][m][t] ?? []);
export function setInputs(p: Profile, d: Device, m: Mode, t: Target, l: Input[]) { const v = [...new Set(l)].slice(0, MOST); if (same(v, DEFAULTS[d][m][t] ?? [])) delete p.binds[d][m][t]; else p.binds[d][m][t] = v; }

// ---------- reading saved mappings ----------
const NO_KEY = /^(Escape|Tab|Meta|OS|Control|Alt|F\d+$|ContextMenu|CapsLock|Unidentified$|$)/;
export const keyAllowed = (code: string) => /^[A-Z][A-Za-z0-9]{0,23}$/.test(code) && !NO_KEY.test(code);
const PAD_INPUT = /^(?:b\d{1,2}|a\d{1,2}[r+-]?|h\d{1,2}[udlr])$/, isStick = (t: Target) => (STICKS as string[]).includes(t);
/** Whether this kind of input can do this job: sticks need a whole axis, everything else a press. */
export const fits = (d: Device, t: Target, i: unknown): i is Input => typeof i === 'string' && (d === 'keys' ? !isStick(t) && keyAllowed(i) : PAD_INPUT.test(i) && isStick(t) === /^a\d+r?$/.test(i));
const bag = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
const within = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : or);
const cleanName = (v: unknown, or: string) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 30) : or);
export function readProfile(v: unknown, or = 'Profile'): Profile {
  const o = bag(v), p = newProfile(cleanName(o.name, or)), b = bag(o.binds), s = bag(o.sticks);
  for (const d of DEVICES) for (const m of MODES) { const from = bag(bag(b[d])[m]); for (const t of TARGETS) if (Array.isArray(from[t])) { const got = from[t] as unknown[], ok = got.filter(i => fits(d, t, i)) as Input[]; if (ok.length || !got.length) setInputs(p, d, m, t, ok); } }
  for (const d of ['pad', 'vex'] as const) { const x = bag(s[d]), i = bag(x.invert), d0 = plainSticks(); p.sticks[d] = { dead: within(x.dead, 0, 0.4, d0.dead), curve: within(x.curve, 0, 1, d0.curve), drive: within(x.drive, 0.2, 1.5, d0.drive), turn: within(x.turn, 0.2, 1.5, d0.turn), swap: x.swap === true, style: x.style === 'arcade' || x.style === 'curvature' || x.style === 'tank' ? x.style : d0.style, invert: { LX: i.LX === true, LY: i.LY === true, RX: i.RX === true, RY: i.RY === true } }; }
  return p;
}
/** Saved settings of any age or state. Whatever cannot be used falls back to its default. */
export function readControls(v: unknown, /** what views without a saved choice do */ steer = defaultSteer()): Controls {
  const o = bag(v), way = bag(o.steer), l = (Array.isArray(o.profiles) ? o.profiles : []).filter(p => p && typeof p === 'object' && !Array.isArray(p)).slice(0, 20);
  const driving: DriveMode = o.driving === 'direct' ? 'direct' : 'easy';
  const c: Controls = { profiles: [], current: 0, use: typeof o.use === 'string' ? o.use.slice(0, 200) : '', steer: Object.fromEntries(VIEWS.map(([k]) => [k, way[k] === 'field' || way[k] === 'robot' ? way[k] : steer[k]])) as Controls['steer'], driving };
  for (const p of l) { const q = readProfile(p); q.name = freeName(c, q.name); c.profiles.push(q); } if (!c.profiles.length) return { ...defaultControls(), use: c.use, steer: c.steer, driving: c.driving };
  c.current = Math.round(within(o.current, 0, c.profiles.length - 1, 0)); return c;
}
export const freeName = (c: Controls, base: string) => { const has = (n: string) => c.profiles.some(p => p.name === n); if (!has(base)) return base; const b = base.replace(/ \d+$/, ''); let i = 2; while (has(`${b} ${i}`)) i++; return `${b} ${i}`; };
const MARK = 'override-sim-controls';
export const exportProfile = (p: Profile) => JSON.stringify({ type: MARK, version: 1, profile: p }, null, 2);
/** Null when the file is not one of ours. */
export function importProfile(text: string): Profile | null { try { const o = bag(JSON.parse(text)); return o.type === MARK && o.profile && typeof o.profile === 'object' ? readProfile(o.profile, 'Imported') : null; } catch { return null; } }

// ---------- one input for two jobs ----------
/** Two inputs that one movement of the thumb sets off together. */
export const overlap = (a: Input, b: Input) => { if (a === b) return true; const x = /^a(\d+)([r+-]?)$/.exec(a), y = /^a(\d+)([r+-]?)$/.exec(b); return !!x && !!y && x[1] === y[1] && !(/[+-]/.test(x[2]) && /[+-]/.test(y[2]) && x[2] !== y[2]); };
/** Everything in `among` that shares an input with another entry of it. */
export function clashes(p: Profile, d: Device, m: Mode, among: Target[]): Map<Target, { input: Input; other: Target }[]> {
  const out = new Map<Target, { input: Input; other: Target }[]>(); for (const t of among) for (const i of inputsOf(p, d, m, t)) for (const o of among) if (o !== t && inputsOf(p, d, m, o).some(j => overlap(i, j))) out.set(t, [...(out.get(t) ?? []), { input: i, other: o }]); return out;
}
/** Puts `input` in place `at` of a target (or adds it). Returns the input that was there. */
export function bind(p: Profile, d: Device, m: Mode, t: Target, at: number, input: Input): Input | null { const l = [...inputsOf(p, d, m, t)], old = l[at] ?? null; if (l.includes(input) && old !== input) { if (old !== null) l.splice(at, 1); } else if (old === null) l.push(input); else l[at] = input; setInputs(p, d, m, t, l); return old === input ? null : old; }
export const unbind = (p: Profile, d: Device, m: Mode, t: Target, input: Input) => setInputs(p, d, m, t, inputsOf(p, d, m, t).filter(i => i !== input));
/** The other job gives up `input` and gets `instead`, if that suits it. */
export function handOver(p: Profile, d: Device, m: Mode, other: Target, input: Input, instead: Input | null) { const l = inputsOf(p, d, m, other).flatMap(i => (overlap(i, input) ? (instead !== null && fits(d, other, instead) ? [instead] : []) : [i])); setInputs(p, d, m, other, l); }

// ---------- sticks ----------
export const shape = (v: number, dead: number, curve: number) => { const a = Math.min(1, Math.abs(v)); if (a <= dead && dead > 0) return 0; const b = dead > 0 ? (a - dead) / (1 - dead) : a; return Math.sign(v) * ((1 - curve) * b + curve * b ** 3); };
/** Raw sticks in -1..1, right and up positive, to what the robot gets. The drive style only means something to the built-in controls. */
export function shapeSticks(raw: [number, number, number, number], s: Sticks, mode: Mode): [number, number, number, number] {
  let [lx, ly, rx, ry] = STICKS.map((k, i) => shape(raw[i], s.dead, s.curve) * (s.invert[k] ? -1 : 1)); if (s.swap) [lx, ly, rx, ry] = [rx, ry, lx, ly];
  if (mode === 'code') return [lx, ly, rx, ry];
  if (s.style === 'arcade') [lx, rx] = [rx, lx];
  else if (s.style === 'curvature') { const throttle = ly, turn = lx; lx = rx; rx = Math.abs(throttle) < 0.05 ? turn : turn * Math.abs(throttle); } // turn with the throttle: gentle when slow, in place when stopped
  else if (s.style === 'tank') [lx, ly, rx] = [(lx + rx) / 2, (ly + ry) / 2, (ly - ry) / 2];
  const c = (v: number) => Math.max(-1, Math.min(1, v)); return [c(lx * s.drive), c(ly * s.drive), c(rx * s.turn), ry];
}

// ---------- gamepads ----------
export interface RawPad { axes: readonly number[]; buttons: readonly boolean[] }
/** Direction of a hat that the browser reports as one axis: -1 is up, then clockwise in steps of 2/7. At rest it is outside -1..1. */
export function hat(v: number): { u: boolean; d: boolean; l: boolean; r: boolean } { const k = Number.isFinite(v) && v >= -1.02 && v <= 1.02 ? Math.round((v + 1) * 3.5) : -1; return { u: k === 7 || k === 0 || k === 1, r: k >= 1 && k <= 3, d: k >= 3 && k <= 5, l: k >= 5 && k <= 7 }; }
export const axisOf = (g: RawPad, i: Input): number => { const m = /^a(\d+)(r?)$/.exec(i); if (!m) return 0; const v = g.axes[+m[1]] ?? 0; return Number.isFinite(v) ? (m[2] ? -v : v) : 0; };
export function pressed(g: RawPad, i: Input): boolean {
  if (i[0] === 'b') return g.buttons[+i.slice(1)] === true; const n = parseInt(i.slice(1)), e = i.slice(-1), v = g.axes[n] ?? 0;
  return i[0] === 'h' ? n < g.axes.length && hat(v)[e as 'u'] : e === '+' ? v > 0.5 : e === '-' ? v < -0.5 : false;
}
/** What the user just moved or pressed, compared with how the device was when we started to listen. A stick has to be pushed right or up, which also tells its direction. */
export function moved(g: RawPad, rest: RawPad, stick: boolean): Input | null {
  if (!stick) { const b = g.buttons.findIndex((v, i) => v && !rest.buttons[i]); if (b >= 0) return `b${b}`; }
  let best = -1, far = 0.5; g.axes.forEach((v, i) => { const d = Math.abs(v - (rest.axes[i] ?? 0)); if (Number.isFinite(v) && d > far) { best = i; far = d; } }); if (best < 0) return null;
  const r = rest.axes[best] ?? 0, v = g.axes[best]; if (Math.abs(r) > 1.02) { if (stick) return null; const h = hat(v), k = (['u', 'd', 'l', 'r'] as const).filter(x => h[x]); return k.length === 1 ? `h${best}${k[0]}` : null; }
  return stick ? `a${best}${v < r ? 'r' : ''}` : `a${best}${v > r ? '+' : '-'}`;
}
/** True for a V5 controller that the computer sees as a gamepad (plugged in by USB while it is switched off). */
export const isV5 = (id: string) => /2888.{0,16}0503/i.test(id) || /\bV5 Controller\b/i.test(id);
/** The V5 controller in the standard layout. Buttons 0 to 7 are already in that order, the arrows are a hat, and which axis is the right stick's height depends on the computer.
 * The untouched axes follow from 4 on, so that anything guessed wrong can still be mapped by hand. */
export function v5Layout(g: RawPad & { mapping?: string }): RawPad {
  if (g.mapping === 'standard') return g; const a = g.axes, b = [...g.buttons]; while (b.length < 16) b.push(false);
  const h = a.length > 9 ? hat(a[9]) : a.length === 6 || a.length === 7 ? { u: a[a.length - 1] < -0.9, d: a[a.length - 1] > 0.9, l: a[a.length - 2] < -0.9, r: a[a.length - 2] > 0.9 } : null; if (h) { b[12] ||= h.u; b[13] ||= h.d; b[14] ||= h.l; b[15] ||= h.r; }
  const y3 = a[3] ?? 0, y5 = a.length > 9 ? a[5] ?? 0 : 0; return { axes: [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, Math.abs(y5) > Math.abs(y3) ? y5 : y3, ...a], buttons: b };
}

// ---------- names ----------
const KEY_NAMES: Record<string, string> = { ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift', Space: 'Space', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`', Comma: ',', Period: '.', Slash: '/' };
export const keyLabel = (c: string) => KEY_NAMES[c] ?? c.replace(/^Key(?=[A-Z]$)|^Digit(?=\d$)/, '').replace(/^Numpad/, 'Numpad ').replace(/([a-z])([A-Z])/g, '$1 $2');
const SHARED: Record<number, string> = { 10: 'Left stick press', 11: 'Right stick press', 12: 'D-pad up', 13: 'D-pad down', 14: 'D-pad left', 15: 'D-pad right' };
const FACES: Record<string, Record<number, string>> = {
  xbox: { 0: 'A (bottom)', 1: 'B (right)', 2: 'X (left)', 3: 'Y (top)', 4: 'LB', 5: 'RB', 6: 'LT', 7: 'RT', 8: 'Back', 9: 'Start', 16: 'Xbox button' },
  sony: { 0: 'Cross', 1: 'Circle', 2: 'Square', 3: 'Triangle', 4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2', 8: 'Create or Share', 9: 'Options', 16: 'PS button', 17: 'Touchpad press' },
  nintendo: { 0: 'B (bottom)', 1: 'A (right)', 2: 'Y (left)', 3: 'X (top)', 4: 'L', 5: 'R', 6: 'ZL', 7: 'ZR', 8: 'Minus', 9: 'Plus', 16: 'Home', 17: 'Capture' },
  v5: { 0: 'B', 1: 'A', 2: 'Y', 3: 'X', 4: 'L1', 5: 'R1', 6: 'L2', 7: 'R2' },
};
export type Brand = 'xbox' | 'sony' | 'nintendo' | 'v5' | 'plain';
export const brandOf = (id: string, standard: boolean): Brand => (!standard ? 'plain' : /054c|dualshock|dualsense|playstation/i.test(id) ? 'sony' : /057e|joy-?con|switch|pro controller/i.test(id) ? 'nintendo' : 'xbox');
const AXES = ['Left stick sideways', 'Left stick up and down', 'Right stick sideways', 'Right stick up and down'], HALF: [string, string][] = [['Left stick right', 'Left stick left'], ['Left stick down', 'Left stick up'], ['Right stick right', 'Right stick left'], ['Right stick down', 'Right stick up']];
export function padLabel(i: Input, brand: Brand): string {
  const n = parseInt(i.slice(1)), e = i.slice(-1), known = brand !== 'plain'; if (i[0] === 'b') return (known ? FACES[brand][n] ?? SHARED[n] : undefined) ?? `Button ${n + 1}`;
  if (i[0] === 'h') return `D-pad ${{ u: 'up', d: 'down', l: 'left', r: 'right' }[e]}`; if (/[+-]/.test(e)) return known && n < 4 ? HALF[n][e === '+' ? 0 : 1] : `Axis ${n + 1} ${e}`; return known && n < 4 ? AXES[n] : `Axis ${n + 1}`;
}
export const inputLabel = (d: Device, i: Input, brand: Brand) => (d === 'keys' ? keyLabel(i) : padLabel(i, d === 'vex' ? 'v5' : brand));
export const V5_NAME: Record<Button | Stick, string> = { L1: 'L1', L2: 'L2', R1: 'R1', R2: 'R2', UP: 'Up arrow', DOWN: 'Down arrow', LEFT: 'Left arrow', RIGHT: 'Right arrow', X: 'X', B: 'B', Y: 'Y', A: 'A', LX: 'Left stick sideways', LY: 'Left stick up and down', RX: 'Right stick sideways', RY: 'Right stick up and down' };

// ---------- the list of jobs for one robot ----------
export interface Job { t: Target; name: string; /** nothing on this robot uses it now */ spare?: boolean; group: 'Drive' | 'Drive with buttons' | 'Robot' | 'Buttons' | 'Match' }
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
/** What the built-in controls do with each button of this robot. */
export function duties(c: RobotConfig): Partial<Record<Button, string[]>> {
  const o: Partial<Record<Button, string[]>> = {}, add = (b: string, s: string) => (o[b as Button] ??= []).push(s);
  if (c.lift.type !== 'none') { add('R1', 'Lift up'); add('R2', 'Lift down'); } if (hasClaw(c)) add('L1', 'Open or close the claw'); if (c.wrist.on) { add('L2', 'Flip the wrist 180°'); add('X', 'Wrist to 90°'); }
  if (c.roller.on) { add('LEFT', 'Toggle roller, one way'); add('RIGHT', 'Toggle roller, other way'); }
  for (const m of mechsOf(c)) for (const [k, does] of mechKeys(m)) if (m.keys[k]) add(m.keys[k], `${m.name}: ${lower(does)}`); return o;
}
const MATCH_NAMES: Record<MatchAct, string> = { slow: 'Drive slowly, while held', load1: 'Load your lower loader', load2: 'Load your upper loader', sleeve1: 'Raise the lower sleeve, while held', sleeve2: 'Raise the upper sleeve, while held', camera: 'Change the camera', pause: 'Pause', reset: 'Reset the field', help: 'Show or hide the key list' };
const WAY_NAMES: Record<Way, string> = { fwd: 'Drive forward', back: 'Drive back', left: 'Drive left', right: 'Drive right', turnL: 'Turn left', turnR: 'Turn right', ryUp: 'Right stick up', ryDown: 'Right stick down' };
export function jobs(c: RobotConfig, d: Device, m: Mode, tank: boolean): Job[] {
  const l: Job[] = [], ways: Way[] = m === 'code' ? WAYS : WAYS.slice(0, 6), group = d === 'keys' ? 'Drive' : 'Drive with buttons', code: Partial<Record<Way, string>> = { fwd: 'Left stick up', back: 'Left stick down', left: 'Left stick left', right: 'Left stick right', turnL: 'Right stick left', turnR: 'Right stick right' };
  if (d !== 'keys') for (const t of STICKS) l.push({ t, name: V5_NAME[t], group: 'Drive' });
  for (const t of ways) l.push({ t, group, name: m === 'code' ? code[t] ?? WAY_NAMES[t] : tank && (t === 'left' || t === 'right') ? `Turn ${t}, second key` : WAY_NAMES[t] });
  const does = m === 'builtin' ? duties(c) : {};
  if (m === 'code') for (const t of BUTTONS) l.push({ t, name: V5_NAME[t], group: 'Buttons' });
  else { const used = BUTTONS.filter(b => does[b]), first = Object.keys(does) as Button[]; for (const t of first.filter(b => used.includes(b))) l.push({ t, name: does[t]!.join(', and '), group: 'Robot' }); for (const t of BUTTONS.filter(b => !does[b])) l.push({ t, name: `${V5_NAME[t]}, not used by this robot`, spare: true, group: 'Buttons' }); }
  for (const t of MATCH) l.push({ t, name: MATCH_NAMES[t], group: 'Match' }); return l;
}

// ---------- the key list ----------
type Row = [keys: string, pad: string, does: string];
const join = (a: string[]) => (a.length > 2 ? `${a.slice(0, -1).join(', ')} and ${a.at(-1)}` : a.join(' and '));
/** The list next to the field: only what this robot has, in the user's own keys. Column two names the gamepad or V5 controller in use. */
export function keyHelp(p: Profile, c: RobotConfig, m: Mode, d: 'pad' | 'vex' = 'pad', brand: Brand = 'xbox'): Row[] {
  const all = (dev: Device, ts: Target[]) => ts.every(t => isDefault(p, dev, m, t)), first = (dev: Device, ts: Target[]) => { const l = ts.map(t => inputsOf(p, dev, m, t)).filter(x => x.length), n = Math.max(0, ...l.map(x => x.length)); if (ts.includes('slow')) return l[0]?.map(i => inputLabel(dev, i, brand)).join(' or ') ?? ''; return Array.from({ length: Math.min(n, 2) }, (_, k) => join([...new Set(l.map(x => x[k]).filter(Boolean).map(i => inputLabel(dev, i, brand)))])).join(', or '); };
  /** The usual wording while nothing in the row was changed, otherwise the user's keys. */
  const row = (ts: Target[], keys: string, pad: string, does: string, sticks: Target[] = []): Row => {
    const near = [...sticks, ...ts.filter(t => !(WAYS as string[]).includes(t))], usual = all(d, near) && (m === 'code' || (d === 'pad' && brand === 'xbox')) ? pad : ''; let q = usual || first(d, near); const st = p.sticks[d];
    if (sticks.length && (usual || all(d, near))) { const left = sticks[0] === 'LX' !== st.swap; q = m === 'builtin' && st.style === 'tank' ? (sticks[0] === 'LX' ? 'Both sticks' : 'Sticks apart') : m === 'builtin' && (st.style === 'arcade' || st.style === 'curvature') && sticks[0] === 'RX' ? `${st.swap ? 'Right' : 'Left'} stick sideways` : left ? 'Left stick' : 'Right stick'; }
    return [all('keys', ts) && keys ? keys : (ts.includes('sleeve1') || ts.includes('slow')) && first('keys', ts) ? `Hold ${first('keys', ts).replace(' and ', ' or ')}` : first('keys', ts), q, does];
  };
  const else_ = c.game && c.game !== 'override' ? gameOf(c.game) : null, game: Row[] = else_ && !else_.loads ? [] : [row(['load1', 'load2'], '1 and 2', '', else_?.loads ?? 'Load your lower or upper loader')], sleeve = (r: Row): Row[] => (else_ ? [] : [r]);
  if (m === 'code') return [row(['fwd', 'left', 'back', 'right'], 'W A S D', 'Left stick', 'Drive', ['LX', 'LY']), row(['turnL', 'turnR'], 'Left and right arrows, or J L', 'Right stick', 'Turn', ['RX']), row(['R1', 'R2'], 'I and K', 'R1 and R2', 'Lift up and down'), row(['L1'], 'Space', 'L1', 'Open or close the claw'), row(['L2'], 'F', 'L2', 'Flip the wrist 180°'), row(['X'], 'G', 'X', 'Wrist to 90°'), row(['LEFT', 'RIGHT'], 'Q and E', 'D-pad left and right', 'Toggle roller'), ...game,
    ...sleeve(row(['sleeve1', 'sleeve2'], 'Hold 3 or 4', '', 'Raise that loader sleeve')), row(['pause'], 'P', '', 'Pause'), row(['reset'], 'R', '', 'Reset the field')];
  const own = mechsOf(c).flatMap(q => mechKeys(q).filter(([k]) => q.keys[k]).map(([k, does]): Row => { const t = q.keys[k] as Button, one = (dev: Device) => { const i = inputsOf(p, dev, m, t)[0]; return i ? inputLabel(dev, i, brand) : ''; }; return [one('keys'), one(d), c.game === 'pushback' && MECHS[q.type].holds ? does : `${does}, ${lower(q.name)}`]; }));
  return [row(['fwd', 'left', 'back', 'right'], 'W A S D', 'Left stick', 'Drive. On a tank drive, A and D turn'.replace('A and D', join(['left', 'right'].map(t => first('keys', [t as Target]).split(', or ')[0] || 'nothing'))), ['LX', 'LY']), row(['turnL', 'turnR'], 'Q and E, or left and right arrows', 'Right stick', 'Turn', ['RX']),
    ...own, ...(c.lift.type !== 'none' ? [row(['R1', 'R2'], 'Up and down arrows, or I and K', 'RT and LT, or D-pad', 'Lift up and down')] : []),
    ...(hasClaw(c) ? [row(['L1'], 'C', 'B (right)', 'Open the claw. It closes by itself on a pin or cup between its fingers')] : []), ...(c.wrist.on ? [row(['L2'], 'F', 'X (left)', 'Flip the wrist 180°'), row(['X'], 'G', 'Y (top)', 'Wrist to 90°')] : []), ...(c.roller.on ? [row(['LEFT', 'RIGHT'], 'Z and X', 'LB and RB', 'Toggle roller')] : []),
    row(['slow'], 'Hold Shift', '', 'Drive slowly'), ...game, ...sleeve(row(['sleeve1', 'sleeve2'], 'Hold 3 or 4', '', 'Raise that loader sleeve by hand. It opens by itself when you drive up to it')), row(['camera'], 'V', '', 'Change the camera'), row(['pause'], 'P', '', 'Pause'), resetRow(row)];
}
const resetRow = (row: (ts: Target[], keys: string, pad: string, does: string) => Row): Row => { const r = row(['reset'], 'R twice', '', 'Reset the field'); return [r[0] === 'R twice' || !r[0] ? r[0] : `${r[0].split(', or ')[0]} twice`, r[1], r[2]]; };
