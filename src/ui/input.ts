// Keyboard, gamepads and the V5 controller, read through the user's mapping (controls.ts) into one Pad.
import { BTN, idlePad, type Pad } from '../core/session.ts';
import type { RobotConfig } from '../core/robot.ts';
import { BUTTONS, DEFAULT_CURVE, MATCH, TARGETS, axisOf, brandOf, defaultControls, inputLabel, inputsOf, isV5, keyHelp as helpFor, pressed, profileOf, shape, shapeSticks, v5Layout, type Brand, type Controls, type MatchAct, type Mode, type RawPad, type Target } from './controls.ts';
import { VexSerial } from './vex-serial.ts';
const held = new Set<string>(); export const typing = () => /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '');
let from: () => Controls = (() => { const c = defaultControls(); return () => c; })();
/** Tells this module where the user's mapping lives. */
export const useControls = (f: () => Controls) => { from = f; };
const mine = () => profileOf(from());
const bound = (code: string, m: Mode) => { const p = mine(); return [...BUTTONS, ...MATCH].some(t => inputsOf(p, 'keys', m, t).includes(code)); };
addEventListener('keydown', e => { if (typing() || e.metaKey || e.ctrlKey) return; held.add(e.code); if (/^(Arrow|Space)/.test(e.code) || (/^(Slash|Quote|Enter|Backspace)$/.test(e.code) && document.activeElement === document.body && bound(e.code, mode))) e.preventDefault(); });
addEventListener('keyup', e => held.delete(e.code)); addEventListener('blur', () => held.clear()); document.addEventListener('visibilitychange', () => held.clear());

/** A Brain that passes on its controller's state over USB. */
export const brain = new VexSerial();
export interface Source { dev: 'pad' | 'vex'; id: string; name: string; brand: Brand; raw: RawPad; /** through a Brain, not plugged in directly */ brain: boolean }
const plugged = () => [...(navigator.getGamepads?.() ?? [])].filter((x): x is Gamepad => !!x?.connected);
const plain = (id: string) => id.replace(/\s*\(.*$/, '') || 'Gamepad';
export const gamepads = () => plugged().filter(g => g.axes.length >= 2 || g.buttons.length > 1).map(g => ({ id: g.id, name: isV5(g.id) ? 'V5 controller' : plain(g.id) }));
/** The controller in use: a Brain, the gamepad the user picked, or the first one that has sticks. */
export function source(): Source | null {
  const b = brain.pad(); if (b) return { dev: 'vex', id: 'brain', name: 'V5 controller through a Brain', brand: 'v5', raw: b, brain: true };
  const l = plugged(), g = l.find(x => x.id === from().use) ?? l.find(x => x.axes.length >= 4) ?? l.find(x => x.axes.length >= 2 || x.buttons.length > 1); if (!g) return null;
  const v5 = isV5(g.id), raw = { axes: [...g.axes], buttons: g.buttons.map(x => x.pressed), mapping: g.mapping as string }; return { dev: v5 ? 'vex' : 'pad', id: g.id, name: v5 ? 'V5 controller' : plain(g.id), brand: v5 ? 'v5' : brandOf(g.id, g.mapping === 'standard'), raw: v5 ? v5Layout(raw) : raw, brain: false };
}
let mode: Mode = 'builtin', ramp = [0, 0, 0, 0], live: Pad = idlePad(), muted = false, was = new Set<MatchAct>(), queue: MatchAct[] = [], src: Source | null = null;
/** Straight ahead without a turn: remembers the heading once the robot has stopped turning, and steers back to it. Only the turn stick changes, so the motors still do what they can. */
let course: number | null = null, seenH = 0, calm = 0;
function keep(out: Pad, turn: number, heading: number, dt: number) {
  const off = (a: number, b: number) => ((a - b + 540) % 360) - 180, rate = dt > 0 ? Math.abs(off(heading, seenH)) / dt : 0; seenH = heading; if (turn || Math.abs(out.axes[2]) >= 6 || Math.hypot(out.axes[0], out.axes[1]) <= 6) { course = null; calm = 0; return; }
  if (course === null) { calm = rate < 40 ? calm + dt : 0; if (calm >= 0.1) course = heading; return; } const e = off(course, heading); if (Math.abs(e) > 25) { course = null; calm = 0; return; /* pushed round: the driver decides */ }
  if (Math.abs(e) > 0.4) out.axes[2] = Math.sign(e) * Math.min(12, 6 + Math.abs(e) * 0.6); // below 6 a stick counts as centred
}
/** Seconds in which held keys and sticks swing over to a new meaning of "forward", so the robot curves into it when the camera changes. */
const SWING = 0.2; let before: { face: Pad['face']; x: number; y: number } = { face: null, x: 0, y: 0 }, swing = { x: 0, y: 0, t: 0 };
function swung(out: Pad, dt: number, heading?: number) {
  const a = out.axes, up = (f: Pad['face']) => (f === 'robot' ? heading : typeof f === 'number' ? f : undefined), from = up(before.face), to = up(out.face), moves = Math.hypot(a[0], a[1]) > 6;
  if (from === undefined || to === undefined || !moves) swing.t = 0;
  else if ((typeof before.face !== typeof out.face || Math.abs(((to - from + 540) % 360) - 180) > 15) && Math.hypot(before.x, before.y) > 6) { const d = ((from - to) * Math.PI) / 180, c = Math.cos(d), s = Math.sin(d); swing = { x: before.x * c + before.y * s - a[0], y: before.y * c - before.x * s - a[1], t: SWING }; }
  if (swing.t > 0) { swing.t -= dt; const k = Math.max(0, swing.t / SWING); a[0] = Math.max(-127, Math.min(127, a[0] + swing.x * k)); a[1] = Math.max(-127, Math.min(127, a[1] + swing.y * k)); } before = { face: out.face, x: a[0], y: a[1] };
}
const keyOn = (t: Target) => inputsOf(mine(), 'keys', mode, t).some(c => held.has(c)), padOn = (t: Target) => !!src && inputsOf(mine(), src.dev, mode, t).some(i => pressed(src!.raw, i));
/** While the mapping window is open nothing reaches the robot. */
export const mute = (on: boolean) => { muted = on; queue = []; };
/** What the devices say now, also while muted. */
export const livePad = () => live;
/** What a key does in the match, apart from driving. */
export const keyFree = (code: string) => TARGETS.every(t => !inputsOf(mine(), 'keys', mode, t).includes(code));
export const keyAct = (code: string): MatchAct | null => MATCH.find(t => inputsOf(mine(), 'keys', mode, t).includes(code)) ?? null;
/** Match actions pressed on a controller since the last call. */
export const padActs = () => queue.splice(0);
export const holding = (t: MatchAct) => !muted && (keyOn(t) || padOn(t));
/** The controller in use, otherwise the keyboard. An unplugged gamepad reads as centred sticks. `face` is what "up" means: a compass heading (the camera's) or the robot's own front,
 * `heading` the robot's own, `tank` makes A and D turn, `code` stands in for a V5 controller. `easy` makes keys gentle, and with `hold` the robot keeps its heading. `used` is true while a controller is being touched. */
export function readPad(dt: number, o: { face?: Pad['face']; heading?: number; tank?: boolean; code?: boolean; easy?: boolean; hold?: boolean } = {}): { pad: Pad; name: string | null; used: boolean } {
  mode = o.code ? 'code' : 'builtin'; src = source(); const out = idlePad(), p = mine(), on = (t: Target) => +(keyOn(t) || padOn(t)); const easy = !!o.easy && !o.code, byView = !o.code && !o.tank && o.face != null; if (byView) out.face = o.face; let used = false;
  if (src) {
    const s = p.sticks[src.dev], raw = (['LX', 'LY', 'RX', 'RY'] as const).map(k => inputsOf(p, src!.dev, mode, k).reduce((a, i) => { const v = axisOf(src!.raw, i); return Math.abs(v) > Math.abs(a) ? v : a; }, 0)) as [number, number, number, number], k = padOn('slow') ? 0.4 : 1;
    used = raw.some(v => Math.abs(v) > 0.3) || src.raw.buttons.some(Boolean); out.axes = shapeSticks(raw, s, mode).map(v => v * 127 * k) as Pad['axes'];
    if (o.tank && !o.code && s.style === 'split' && Math.abs(out.axes[2]) < 12 && Math.abs(out.axes[0]) > 12) out.axes[2] = out.axes[0];
    if (!o.code && !o.tank && s.style === 'tank' && raw.some(v => Math.abs(v) > 0.05)) out.face = 'robot'; // left and right side only mean something seen from the robot
  }
  let want = [on('right') - on('left'), on('fwd') - on('back'), on('turnR') - on('turnL'), on('ryUp') - on('ryDown')];
  if (!o.code) { if (o.tank) want = [0, want[1], Math.max(-1, Math.min(1, want[2] + want[0])), 0]; else { want[3] = 0; const n = Math.hypot(want[0], want[1]); if (n > 1) { want[0] /= n; want[1] /= n; } } }
  const [up, down] = o.code ? [7, 14] : easy ? [1 / 0.18, 1 / 0.12] : [8, 12]; ramp = ramp.map((v, i) => { const d = want[i] - v, m = dt * (want[i] ? up : down); return v + Math.max(-m, Math.min(m, d)); }); // keys act like a quick thumb, not a switch
  if (ramp.some(v => Math.abs(v) > 0.01)) {
    const s = on('slow') ? 0.4 : 1;
    // Shape the length of the drive, so a diagonal is as fast as a straight line. The turn gets the same soft curve for fine taps.
    const d = Math.hypot(ramp[0], ramp[1]), f = !o.code && d > 1e-6 ? shape(d, 0, DEFAULT_CURVE) / d : 1;
    const k = o.code ? ramp : [ramp[0] * f, ramp[1] * f, shape(ramp[2], 0, DEFAULT_CURVE), ramp[3]];
    out.axes = [k[0] * 127 * s, k[1] * 127 * s, k[2] * 127 * s, k[3] * 127 * s]; if (byView) out.face = o.face;
  }
  if (easy && o.hold && o.heading !== undefined) keep(out, want[2], o.heading, dt); else course = null;
  swung(out, dt, o.heading);
  for (const t of BUTTONS) if (keyOn(t) || padOn(t)) out.buttons |= BTN[t];
  const now = new Set(MATCH.filter(padOn)); if (!muted) for (const t of now) if (!was.has(t)) queue.push(t); was = now; live = out;
  return { pad: muted ? idlePad() : out, name: src?.name ?? null, used };
}
const brand = (): Brand => src?.brand ?? 'xbox';
/** The first key that presses a controller button with the built-in controls. */
export const keyName = (button: string) => { const i = inputsOf(mine(), 'keys', 'builtin', button as Target)[0]; return i ? inputLabel('keys', i, 'xbox') : ''; };
/** The first key of a match action, for texts on the page. */
export const actKey = (t: MatchAct) => { const i = inputsOf(mine(), 'keys', mode, t)[0]; return i ? inputLabel('keys', i, 'xbox') : ''; };
export const keyHelp = (c: RobotConfig, code = false) => helpFor(mine(), c, code ? 'code' : 'builtin', src?.dev ?? 'pad', brand());
export const currentMode = () => mode;
