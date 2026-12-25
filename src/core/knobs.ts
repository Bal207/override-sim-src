// The numbers of a step by name, so that several steps can share one value, and one number can be tried out over a range.
import type { Routine, Step } from './routine.ts';
import { CLAW_LEAST, CLAW_WIDE } from './robot.ts';
import { unlink } from './blocks.ts';

/** `scale` turns the number people see into the one that is saved: speeds are shown in %. */
export interface Knob { key: string; label: string; unit: string; lo: number; hi: number; scale: number; /** its value here, as people see it */ value: number; /** what counts when the step does not say */ usual?: number }
type Bag = Record<string, unknown>;
const read = (s: Step, key: string): unknown => key.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Bag)[k] : undefined), s);
const POSE = [['x', 'x', 'in', -63.5, 63.5], ['y', 'y', 'in', -63.5, 63.5], ['heading', 'heading', '°', 0, 360]] as const;
/** Every number of a step that makes sense to share or to try out. */
export function knobs(s: Step): Knob[] {
  const out: Knob[] = [], add = (key: string, label: string, unit: string, lo: number, hi: number, usual?: number, scale = 1) => { const v = read(s, key) ?? usual; if (typeof v === 'number') out.push({ key, label, unit, lo, hi, scale, value: +(v / scale).toFixed(4), ...(usual === undefined ? {} : { usual }) }); };
  const pose = () => POSE.forEach(([k, l, u, a, b]) => add(k, l, u, a, b)), speed = (usual = 1, lo = 5) => add('speed', 'speed', '%', lo, 100, usual, 0.01), slow = () => { add('slow.inches', 'slow part', 'in', 0.5, 60); add('slow.speed', 'slow speed', '%', 5, 100, undefined, 0.01); };
  switch (s.t) {
    case 'move': pose(); speed(); slow(); break;
    case 'path': pose(); speed(1, s.mode === 'swing' ? 30 : 5); slow(); add('accel', 'acceleration', 'in/s²', 5, 200); if (s.mode === 'pursuit') add('look', 'look ahead', 'in', 3, 36, 10); if (s.mode === 'drift') add('slip', 'drift angle', '°', 0, 80); if (s.mode === 'swing') { add('leave', 'straight part at the start', 'in', -12, 12); add('arrive', 'straight part at the end', 'in', -12, 12); } break;
    case 'turn': if (s.at) { add('at.x', 'x to face', 'in', -72, 72); add('at.y', 'y to face', 'in', -72, 72); } else add('heading', 'heading', '°', 0, 360); speed(); break;
    case 'seek': speed(0.3); add('most', 'distance at most', 'in', 1, 140, 48); break;
    case 'lift': add('height', 'height', 'in', 0, 40); break; case 'wrist': add('deg', 'angle', '°', -185, 185); break; case 'roller': add('power', 'power', '%', -100, 100); break; case 'wait': add('ms', 'time', 'ms', 0, 60000); break;
    case 'claw': if (!s.closed) add('open', 'claw opening', 'in', CLAW_LEAST, CLAW_WIDE); break; case 'mech': if (s.act === 'run') add('v', 'power', '%', -100, 100); break;
    case 'call': add('dx', 'moved in x', 'in', -140, 140); add('dy', 'moved in y', 'in', -140, 140); break; case 'repeat': add('times', 'times', '', 1, 50); break;
  }
  if ((s.t === 'until' || s.t === 'seek' || s.t === 'if' || s.t === 'repeat') && s.on) switch (s.on.c) {
    case 'driven': case 'left': add('on.inches', 'distance', 'in', 0, 200); break; case 'time': add('on.s', 'time', 's', 0, 60); break; case 'lift': add('on.inches', 'lift height', 'in', 0, 40); break; case 'sensor': add('on.v', 'sensor value', '', -36000, 36000); break; case 'heading': add('on.deg', 'heading', '°', 0, 360); break;
    case 'near': add('on.x', 'x of the point', 'in', -72, 72); add('on.y', 'y of the point', 'in', -72, 72); add('on.inches', 'distance', 'in', 0.5, 72); break;
  } return out;
}
/** Sets a number of a step, given as people see it. Numbers at their usual value are not saved, as in the editor. */
export function turnKnob(s: Step, key: string, value: number) {
  const k = knobs(s).find(q => q.key === key); if (!k) return; const v = +(Math.max(k.lo, Math.min(k.hi, key === 'times' ? Math.round(value) : value)) * k.scale).toFixed(6), at = key.split('.'), last = at.pop()!, o = (at.length ? read(s, at.join('.')) : s) as Bag; if (!o || typeof o !== 'object') return; if (k.usual === v && read(s, key) === undefined) return; if (k.usual === v && !at.length) delete o[last]; else o[last] = v;
}
/** A number that several steps share. `value` is as people see it. */
export interface Shared { name: string; value: number }
export const usersOf = (r: Routine, name: string) => r.steps.flatMap((s, i) => Object.entries(s.use ?? {}).filter(([, v]) => v === name).map(([key]) => ({ i, key })));
/** Writes the shared values into the steps that use them, and forgets links that lead nowhere. */
export function share(r: Routine) {
  r.steps.forEach((s, i) => { for (const [key, name] of Object.entries(s.use ?? {})) { const v = r.vars?.find(q => q.name === name); if (!v || !knobs(s).some(k => k.key === key)) { const q = unlink(s, [key]); if (!q.use) delete r.steps[i].use; else r.steps[i].use = q.use; } else turnKnob(s, key, v.value); } });
}
/** After a step was changed by hand: the shared value takes the new number, and with it everybody else who uses it. */
export function learn(r: Routine, s: Step) { for (const [key, name] of Object.entries(s.use ?? {})) { const k = knobs(s).find(q => q.key === key), v = r.vars?.find(q => q.name === name); if (k && v) v.value = k.value; } share(r); }
export const freshShared = (r: Routine, base: string) => { const l = r.vars ?? []; let n = base, i = 2; while (l.some(v => v.name === n)) n = `${base} ${i++}`; return n; };
