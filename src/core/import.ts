// Reads routines from outside: files saved here, LemLib path files and LemLib or HoloLib code. Whatever cannot be read is named, never guessed.
import { mend, type Routine, type Step } from './routine.ts';
import type { XY } from './path.ts';

export interface Found { routines: Routine[]; /** lines that were left out */ left: string[]; /** where it came from, in words */ from: string }
type Pose = Routine['start'];
const MARK = 'override-sim';
/** One routine as text, to save, send to a team mate or paste back in. */
export const routineFile = (r: Routine) => JSON.stringify({ [MARK]: 1, routine: r }, null, 1);
/** `name` is used when the text has none, `start` when it does not say where the robot starts. */
export function readRoutines(text: string, name: string, start: Pose): Found | string {
  const t = text.replace(/^\uFEFF/, '').trim(); if (!t) return 'There is nothing in it.';
  if (t[0] === '{' || t[0] === '[') {
    let v: unknown; try { v = JSON.parse(t); } catch { return 'This file is damaged or incomplete.'; } const o = v as { routine?: unknown; routines?: unknown; steps?: unknown }, l = Array.isArray(v) ? v : Array.isArray(o.routines) ? o.routines : o.routine ? [o.routine] : o.steps ? [v] : []; const routines = l.map(mend).filter(r => r !== null);
    return routines.length ? { routines, left: l.length > routines.length ? [`${l.length - routines.length} damaged routines`] : [], from: Array.isArray(o.routines) ? 'an Override Sim backup' : 'an Override Sim routine' } : 'There is no routine in this file.';
  }
  const lines = t.split(/\r?\n/).map(s => s.trim()).filter(s => s), end = lines.findIndex(s => /^endData/i.test(s)), point = /^-?[\d.]+(e-?\d+)?\s*,\s*-?[\d.]+(e-?\d+)?(\s*,.*)?$/i;
  if (end >= 0 || lines.slice(0, 3).every(s => point.test(s))) { const pts = lines.slice(0, end < 0 ? undefined : end).filter(s => point.test(s)).map(s => s.split(',').map(Number)).filter(p => p.every(Number.isFinite)); return pts.length < 2 ? 'This path has no points.' : { routines: [pathOf(pts, name)], left: [], from: 'a LemLib path' }; }
  return readCode(t, name, start);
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
function readCode(text: string, name: string, start: Pose): Found | string {
  const s = text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ').replace(/^\s*#[^\n]*/gm, ' '), names = new Map<string, number>(), left: string[] = [], routines: Routine[] = [];
  /** A number, a constant, or a sum of them. Nothing else is worked out. */
  const val = (t: string | undefined): number | undefined => { if (t === undefined) return; let u = t.replace(/\b[A-Za-z_]\w*\b/g, k => (names.has(k) ? `(${names.get(k)})` : k)).replace(/\s+/g, '').replace(/(\d)f\b/g, '$1'); if (!/^[-+*/().\d]+$/.test(u)) return; const next = (): number => { let v = term(); while (u[0] === '+' || u[0] === '-') { const o = u[0]; u = u.slice(1); const w = term(); v = o === '+' ? v + w : v - w; } return v; }, term = (): number => { let v = one(); while (u[0] === '*' || u[0] === '/') { const o = u[0]; u = u.slice(1); const w = one(); v = o === '*' ? v * w : v / w; } return v; }, one = (): number => { if (u[0] === '-') { u = u.slice(1); return -one(); } if (u[0] === '+') { u = u.slice(1); return one(); } if (u[0] === '(') { u = u.slice(1); const v = next(); if (u[0] !== ')') return NaN; u = u.slice(1); return v; } const m = /^\d*\.?\d+\.?/.exec(u) ?? /^\d+\.?/.exec(u); if (!m) return NaN; u = u.slice(m[0].length); return parseFloat(m[0]); }; const v = next(); return u || !Number.isFinite(v) ? undefined : +v.toFixed(4); };
  for (const m of s.matchAll(/\b(?:const|constexpr|auto|double|float|int)\s+(?:(?:double|float|int|auto)\s+)?(\w+)\s*=\s*([^;,(){}]+);/g)) { const v = val(m[2]); if (v !== undefined) names.set(m[1], v); }
  const fns = [...s.matchAll(/\bvoid\s+([\w:]+)\s*\([^)]*\)\s*\{/g)].map(m => { const a = m.index + m[0].length - 1; return { name: m[1].split('::').at(-1)!, body: s.slice(a + 1, close(s, a)) }; }), parts = fns.length ? fns : [{ name: '', body: s }], drives = /(?:\.|->)\s*(?:moveTo\w+|turnTo\w+|swingTo\w+|strafeTo\w+|setPose)\s*\(/;
  for (const f of parts.filter(q => fns.length < 2 || drives.test(q.body))) {
    const from = { ...start }, steps: Step[] = []; let told = false;
    const walk = (b: string): Step[] => {
      const out: Step[] = []; let i = 0; const odd = (t: string) => { const k = t.replace(/\s+/g, ' ').trim(); if (!k) return; left.push(k); out.push({ t: 'wait', ms: 0, note: `Was: ${k}`.slice(0, 120) }); };
      while (i < b.length) {
        if (/[\s;}]/.test(b[i])) { i++; continue; } const head = /^(for|while|if|else)\b\s*/.exec(b.slice(i));
        if (head) { let k = i + head[0].length, cond = ''; if (b[k] === '(') { const e = close(b, k); cond = b.slice(k + 1, e); k = e + 1; } while (/\s/.test(b[k] ?? '')) k++; const braces = b[k] === '{', e = braces ? close(b, k) : b.indexOf(';', k) < 0 ? b.length : b.indexOf(';', k) + 1, kids = walk(b.slice(braces ? k + 1 : k, e)), n = head[1] === 'for' ? /=\s*0\s*;\s*\w+\s*<\s*([^;]+);/.exec(cond) : null, times = val(n?.[1]);
          if (times !== undefined && times >= 1 && times <= 50 && Number.isInteger(times)) out.push({ t: 'repeat', times, n: kids.length }); else if (head[1] !== 'else' || cond) left.push(`${head[1]} (${cond.replace(/\s+/g, ' ').trim()})`); out.push(...kids); i = e + 1; continue; }
        let e = i, n = 0; while (e < b.length && (n > 0 || b[e] !== ';')) { if ('({'.includes(b[e])) n++; else if (')}'.includes(b[e])) n--; e++; } const line = b.slice(i, e).trim(); i = e + 1; statement(line, out, odd);
      } return out;
    };
    const statement = (line: string, out: Step[], odd: (t: string) => void) => {
      if (!line || /^(?:static\s+)?(?:const|constexpr|auto|double|float|int|bool)\b/.test(line) || /^return\b/.test(line)) return; const m = /^(?:([\w:]+)\s*(\.|->|::)\s*)?(\w+)\s*\(([\s\S]*)\)$/.exec(line); if (!m) return odd(line);
      const what = m[3], a = split(m[4]), nums = a.map(val), opts = a.find(k => k.startsWith('{')) ?? '', opt = (k: string) => new RegExp(`\\.${k}\\s*=\\s*([^,}]+)`).exec(opts)?.[1].trim(), last = out.at(-1), rest = (k: number) => nums.slice(k).find(v => v !== undefined), time = (k: number) => { const v = val(opt('timeout')) ?? rest(k); return v && v >= 100 && v !== 5000 ? { timeout: Math.min(30, v / 1000) } : {}; };
      const speed = () => { const v = val(opt('maxSpeed') ?? opt('maxTranslationSpeed')); return v && v > 0 && v < 127 ? { speed: +Math.max(0.05, v / 127).toFixed(2) } : {}; }, back = opt('forwards') === 'false', sync = a.at(-1) === 'false', way = /COUNTERCLOCKWISE|CCW/.test(opts) ? { way: 'left' as const } : /CLOCKWISE|CW/.test(opts) ? { way: 'right' as const } : {}, pass = (val(opt('minSpeed')) ?? 0) > 0 ? { through: true } : {}, xy = nums[0] !== undefined && nums[1] !== undefined;
      if (what === 'delay' && nums[0] !== undefined) out.push({ t: 'wait', ms: Math.max(0, Math.min(60000, nums[0])) });
      else if (what === 'setPose' && xy && nums[2] !== undefined) { if (!told && !out.length) { told = true; Object.assign(from, { x: nums[0], y: nums[1], heading: wrap(nums[2]) }); } else odd(line); }
      else if (what === 'moveToPoint' && xy) out.push({ t: 'move', x: nums[0]!, y: nums[1]!, ...speed(), ...pass, ...(back ? { dir: 'back' } : {}), ...time(2), ...(sync ? {} : { wait: false }) });
      else if ((what === 'moveToPose' || what === 'strafeToPose') && xy && nums[2] !== undefined) out.push({ t: 'move', x: nums[0]!, y: nums[1]!, heading: wrap(nums[2]), ...speed(), ...pass, ...(back ? { dir: 'back' } : {}), ...time(3), ...(sync ? {} : { wait: false }) });
      else if (what === 'turnToHeading' && nums[0] !== undefined) out.push({ t: 'turn', heading: wrap(nums[0]), ...way, ...speed(), ...time(1) });
      else if (what === 'turnToPoint' && xy) out.push({ t: 'turn', heading: 0, at: { x: nums[0]!, y: nums[1]! }, ...(back ? { tail: true } : {}), ...way, ...speed(), ...time(2) });
      else if (what === 'swingToHeading' && nums[0] !== undefined) out.push({ t: 'turn', heading: wrap(nums[0]), swing: /RIGHT/.test(a[1] ?? '') ? 'right' : 'left', ...way, ...speed(), ...time(2) });
      else if (what === 'swingToPoint' && xy) out.push({ t: 'turn', heading: 0, at: { x: nums[0]!, y: nums[1]! }, swing: /RIGHT/.test(a[2] ?? '') ? 'right' : 'left', ...(back ? { tail: true } : {}), ...way, ...speed(), ...time(3) });
      else if ((what === 'waitUntil' || what === 'waitUntilTraveled') && nums[0] !== undefined) out.push({ t: 'until', on: { c: 'driven', inches: Math.max(0, Math.min(200, nums[0])) }, timeout: 5 });
      else if (what === 'waitUntilDone') { if (last?.t === 'move') delete last.wait; else if (out.some(k => k.t === 'move' && k.wait === false)) out.push({ t: 'until', on: { c: 'arrived' }, timeout: 5 }); }
      else if (what !== 'calibrate' && what !== 'setBrakeMode') odd(line);
    };
    steps.push(...walk(f.body)); steps.forEach((k, j) => { const n = steps[j + 1]; if (k.t === 'move' && k.wait === false && (!n || n.t === 'move' || n.t === 'turn' || n.t === 'path')) delete k.wait; }); // the next drive waits for it anyway
    const home = !from.x && !from.y; if (steps.some(k => k.t === 'move' && Math.max(Math.abs(k.x), Math.abs(k.y)) > (home ? 144 : 72))) return 'Some of these points are outside the field. Coordinates have to be in inches from the centre of the field, as LemLib uses them.';
    if (!told && !steps.some(k => k.t === 'move' || k.t === 'turn')) continue;
    const got = mend({ name: f.name || name, start: from, steps }); if (got) routines.push(got);
  }
  return routines.length ? { routines, left: [...new Set(left)], from: 'C++ code' } : 'No drives were found in this text. It can read Override Sim files, LemLib path files, and calls like chassis.moveToPoint(10, 20, 4000).';
}
/** Code often counts from where the robot starts, with 0 as straight ahead. This puts such a routine where the robot really starts. */
export function placedAt(r: Routine, s: Pose): Routine {
  const a = (s.heading * Math.PI) / 180, on = <T extends XY>(p: T): T => ({ ...p, x: +(s.x + p.x * Math.cos(a) + p.y * Math.sin(a)).toFixed(2), y: +(s.y - p.x * Math.sin(a) + p.y * Math.cos(a)).toFixed(2) }), turn = <T extends { heading?: number }>(p: T): T => (p.heading === undefined ? p : { ...p, heading: wrap(p.heading + s.heading) });
  return { ...r, start: turn(on(r.start)), steps: r.steps.map((k): Step => (k.t === 'move' ? turn(on(k)) : k.t === 'path' ? turn({ ...on(k), points: k.points.map(on) }) : k.t === 'turn' ? turn(k.at ? { ...k, at: on(k.at) } : k) : k)) };
}
