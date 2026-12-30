// Steps that hold other steps: "if", "otherwise", repeats and named groups. A routine stays one flat list in which such a step
// says how many of the following ones are inside it. Here is what turns that into something to run, and what edits it.
import type { Routine, Step } from './routine.ts';
import type { XY } from './path.ts';

export type Head = Extract<Step, { n: number }>;
export const isHead = (s: Step): s is Head => s.t === 'if' || s.t === 'else' || s.t === 'repeat' || s.t === 'group';
/** How many steps are really inside step `j`. */
export const under = (steps: Step[], j: number) => { const s = steps[j]; return isHead(s) ? Math.max(0, Math.min(Math.round(s.n) || 0, steps.length - 1 - j)) : 0; };
/** The innermost step that step `i` is inside of, or -1. */
export const parentOf = (steps: Step[], i: number) => { for (let j = i - 1; j >= 0; j--) if (isHead(steps[j]) && i <= j + under(steps, j)) return j; return -1; };
/** Whether step `j`, an "otherwise", really follows an "if". */
export const follows = (steps: Step[], j: number) => steps.some((s, k) => s.t === 'if' && k < j && k + under(steps, k) === j - 1 && parentOf(steps, k) === parentOf(steps, j));
export const groupAt = (steps: Step[], name: string) => steps.findIndex(s => s.t === 'group' && s.name === name);
/** Steps that never run where they stand: inside a group or an "otherwise" that is switched off. */
export function idle(steps: Step[]): boolean[] { const out = steps.map(() => false); steps.forEach((s, j) => { if (s.off && (s.t === 'group' || s.t === 'else')) for (let k = j + 1; k <= j + under(steps, j); k++) out[k] = true; }); return out; }

// ---------- copies of steps in another place ----------
export type Change = (s: Step) => Step;
const same: Change = s => s;
/** A swing that was moved: its plan and its slip correction were tuned for the old place, so it is planned anew. */
export const unplanned = (s: Extract<Step, { t: 'path' }>): Step => { const { from: _from, nudge: _nudge, ...q } = s; return q; };
/** The same steps somewhere else on the field. Toggles and walls stay where they are. */
export function shifted(s: Step, dx: number, dy: number): Step {
  if (!dx && !dy) return s;
  const on = <T extends XY>(p: T): T => ({ ...p, x: +(p.x + dx).toFixed(3), y: +(p.y + dy).toFixed(3) }), q: Step = s.t === 'move' ? on(s) : s.t === 'path' ? unplanned({ ...on(s), points: s.points.map(on) }) : s.t === 'turn' && s.at ? { ...s, at: on(s.at) } : s.t === 'call' ? { ...s, dx: (s.dx ?? 0) + dx, dy: (s.dy ?? 0) + dy } : s;
  const near = (c: NonNullable<Extract<Step, { t: 'until' }>['on']>): typeof c => (c.c === 'near' ? on(c) : c.c === 'all' || c.c === 'any' || c.c === 'not' ? { ...c, of: c.of.map(near) } : c); return unlink('on' in q && q.on ? ({ ...q, on: near(q.on) } as Step) : q, ['x', 'y', 'at.x', 'at.y', 'on.x', 'on.y']);
}
/** Takes shared values off numbers that a copy has changed. */
export function unlink(s: Step, keys: string[]): Step { if (!s.use || !keys.some(k => k in s.use!)) return s; const use = Object.fromEntries(Object.entries(s.use).filter(([k]) => !keys.includes(k))), { use: _, ...q } = s; return (Object.keys(use).length ? { ...q, use } : q) as Step; }
/** `mirror` is handed in, because it is part of mirroring a whole routine. */
export const changeOf = (s: Extract<Step, { t: 'call' }>, mirror: Change): Change => q => { const m = s.as === 'mirror' ? mirror(q) : q; return s.dx || s.dy ? shifted(m, s.dx ?? 0, s.dy ?? 0) : m; };

// ---------- running ----------
/** Most steps a routine may come to once its repeats are written out. */
export const LONGEST = 1000;
export interface Unrolled { steps: Step[]; /** the step of the routine each one stands for, or -1. Null when nothing had to be written out */ src: number[] | null; /** it became too long, and the rest is missing */ cut: boolean }
/** Writes repeats, groups and calls out one after the other, so that only plain steps and "if" are left to run. */
export function unroll(r: Routine, mirror: Change): Unrolled {
  const S = r.steps; if (!S.some(s => (isHead(s) && s.t !== 'if') || s.t === 'call')) return { steps: S, src: null, cut: false };
  type Out = { s: Step; i: number }[]; let total = 0, cut = false; const put = (o: Out, s: Step, i: number) => { if (++total > LONGEST) cut = true; else o.push({ s, i }); };
  const part = (a: number, b: number, how: Change, as: number, open: string[]): Out => {
    const o: Out = [], id = (j: number) => (as < 0 ? j : as);
    for (let j = a; j < b && !cut; j++) {
      const s = S[j], n = Math.min(under(S, j), b - 1 - j), inside = (h = how, k = as, l = open) => part(j + 1, j + 1 + n, h, k, l);
      if (s.t === 'if') {
        const own = inside(), e = S[j + 1 + n], other = e?.t === 'else' && j + 1 + n < b ? e : null, at = o.length; put(o, s, id(j)); o.push(...own); if (other) put(o, { t: 'if', on: { c: 'any', of: [] }, n: 0 }, -1); if (o[at]) o[at].s = { ...(how(s) as Head), n: o.length - at - 1 } as Step;
        if (other) { const k = j + 1 + n, m = Math.min(under(S, k), b - 1 - k), l = other.off ? [] : part(k + 1, k + 1 + m, how, as, open), jump = o.at(-1)!; o.push(...l); if (jump?.i === -1) jump.s = { t: 'if', on: { c: 'any', of: [] }, n: l.length }; j = k + m; } else j += n;
      } else if (s.t === 'repeat') {
        if (s.off) o.push(...inside()); else { const laps: Out[] = []; for (let k = 0; k < s.times && !cut; k++) { const l: Out = []; if (s.on) put(l, { t: 'if', on: { c: 'not', of: [(how({ t: 'if', on: s.on, n: 0 }) as Extract<Step, { t: 'if' }>).on] }, n: 0 }, -1); l.push(...inside()); laps.push(l); } let rest = 0; for (const l of [...laps].reverse()) { rest += l.length; if (s.on && l[0]?.i === -1) (l[0].s as Head).n = rest - 1; } o.push(...laps.flat()); } j += n;
      } else if (s.t === 'group' || s.t === 'else') { if (!s.off && s.t === 'group') o.push(...inside(how, as, [...open, s.name])); j += n; }
      else if (s.t === 'call') { const g = groupAt(S, s.name); if (g < 0 || s.off || open.includes(s.name)) continue; const own = changeOf(s, mirror); o.push(...part(g + 1, g + 1 + under(S, g), q => how(own(q)), id(j), [...open, s.name])); }
      else put(o, how(s), id(j));
    } return o;
  }, l = part(0, S.length, same, -1, []);
  return { steps: l.map(q => q.s), src: l.map(q => q.i), cut };
}
/** Goes through a routine as it is driven and works out where each step begins and ends. `go` moves the robot by one plain step. Both ways of an "if" are followed, and its first one leads on. */
export function course<P>(steps: Step[], start: P, go: (p: P, s: Step, i: number) => P, mirror: Change): { from: P[]; to: P[] } {
  const from: P[] = [], to: P[] = []; let fuel = 4 * LONGEST;
  const part = (a: number, b: number, p: P, how: Change, call: boolean, open: string[]): P => {
    let was = p; for (let j = a; j < b && fuel-- > 0; j++) {
      const s = steps[j], n = Math.min(under(steps, j), b - 1 - j), first = !call && !(j in from), inside = (q: P, h = how, c = call, l = open) => part(j + 1, j + 1 + n, q, h, c, l); if (s.t !== 'else') was = p; if (first) from[j] = s.t === 'else' ? was : p;
      if (s.t === 'if') { const q = inside(p); p = q; } else if (s.t === 'else') inside(was); else if (s.t === 'repeat') { p = inside(p); if (!s.off && s.times > 1) p = inside(p); } else if (s.t === 'group') { const q = inside(p, how, call, [...open, s.name]); if (!s.off) p = q; }
      else if (s.t === 'call') { const g = groupAt(steps, s.name); if (g >= 0 && !s.off && !open.includes(s.name)) { const own = changeOf(s, mirror); p = part(g + 1, g + 1 + under(steps, g), p, q => how(own(q)), true, [...open, s.name]); } }
      else if (!s.off) p = go(p, how(s), call ? -1 : j);
      if (first) to[j] = p; j += n;
    } return p;
  }; part(0, steps.length, start, same, false, []); steps.forEach((_, j) => { from[j] ??= start; to[j] ??= from[j]; }); return { from, to };
}

// ---------- editing ----------
/** One step with the ones inside it. An "if" keeps the "otherwise" that belongs to it. */
export interface Node { s: Step; kids: Node[]; other?: Node }
export function toTree(steps: Step[], a = 0, b = steps.length): Node[] {
  const out: Node[] = []; for (let j = a; j < b; j++) { const n = Math.min(under(steps, j), b - 1 - j), k: Node = { s: steps[j], kids: toTree(steps, j + 1, j + 1 + n) }, l = out.at(-1); if (k.s.t === 'else' && l?.s.t === 'if' && !l.other) l.other = k; else out.push(k); j += n; } return out;
}
const size = (l: Node[]): number => l.reduce((n, k) => n + 1 + size(k.kids) + (k.other ? 1 + size(k.other.kids) : 0), 0);
/** Writes a tree back into the list it came from. */
export function fromTree(tree: Node[], into: Step[]) { const out: Step[] = [], walk = (l: Node[]) => l.forEach(k => { out.push(k.s); if (isHead(k.s)) k.s.n = size(k.kids); walk(k.kids); if (k.other) walk([k.other]); }); walk(tree); into.splice(0, into.length, ...out); }
/** The list a step stands in, its place there, and the step around it. */
function find(l: Node[], s: Step, up: Node | null = null): { l: Node[]; i: number; up: Node | null } | null {
  for (let i = 0; i < l.length; i++) { const k = l[i]; if (k.s === s) return { l, i, up }; const q = find(k.kids, s, k) ?? (k.other ? (k.other.s === s ? { l, i, up } : find(k.other.kids, s, k.other)) : null); if (q) return q; } return null;
}
const edit = <T>(steps: Step[], f: (t: Node[]) => T): T => { const t = toTree(steps), v = f(t); fromTree(t, steps); return v; };
/** Puts steps in after step `at`, or as the first ones inside it. `at` -1 means at the end of everything. */
export function put(steps: Step[], at: number, inside: boolean, add: Step[]) { const s = steps[at], fresh = toTree(add); edit(steps, t => { if (!s) return t.push(...fresh); if (inside && isHead(s)) { const q = find(t, s)!, k = q.l[q.i].s === s ? q.l[q.i] : q.l[q.i].other!; return k.kids.unshift(...fresh); } const q = find(t, s)!; q.l.splice(q.i + 1, 0, ...fresh); }); }
/** The whole steps between two of them: those that hold others count with all of them. Null when they do not stand side by side. */
export function span(steps: Step[], a: number, b: number): [number, number] | null {
  if (a < 0) return null; let end = Math.max(a, b); a = Math.min(a, b); if (steps[a]?.t === 'else' && follows(steps, a)) return a === end ? [a, 1 + under(steps, a)] : null; const p = parentOf(steps, a), most = p < 0 ? steps.length - 1 : p + under(steps, p); let j = a, last = a; if (end > most) return null;
  while (j <= end) { last = j + under(steps, j); if (steps[j].t === 'if' && steps[last + 1]?.t === 'else' && last + 1 <= most) last += 1 + under(steps, last + 1); j = last + 1; } return [a, last - a + 1];
}
/** What a choice from step `a` to step `b` comes to: the first and the last of steps that stand side by side. */
export function reach(steps: Step[], a: number, b: number): [number, number] {
  const up = (i: number) => { const l = [i]; while ((i = parentOf(steps, i)) >= 0) l.unshift(i); return l; }, A = up(Math.min(a, b)), B = up(Math.max(a, b)); let k = 0; while (A[k] === B[k] && k < A.length - 1 && k < B.length - 1) k++;
  let x = A[k]; if (x !== B[k] && steps[x]?.t === 'else') x = steps.findIndex((s, j) => s.t === 'if' && j < x && j + under(steps, j) === x - 1 && parentOf(steps, j) === parentOf(steps, x)); return [x < 0 ? A[k] : x, B[k]];
}
/** Puts a frame around steps that stand side by side. Returns whether it could. */
export function wrapIn(steps: Step[], a: number, b: number, head: Head): boolean { const r = span(steps, a, b), s = steps[a]; if (!r || s?.t === 'else') return false; edit(steps, t => { const q = find(t, s)!, l: Node[] = []; let n = r[1]; for (let i = q.i; i < q.l.length && n > 0; i++) { l.push(q.l[i]); n -= size([q.l[i]]); } q.l.splice(q.i, l.length, { s: head, kids: l }); }); return true; }
/** Takes the frame away and leaves its steps. */
export function unwrap(steps: Step[], i: number) { const s = steps[i]; edit(steps, t => { const q = find(t, s)!, k = q.l[q.i]; if (k.other?.s === s) { q.l.splice(q.i + 1, 0, ...k.other.kids); delete k.other; } else q.l.splice(q.i, 1, ...k.kids, ...(k.other?.kids ?? [])); }); }
/** Removes steps with everything inside them. */
export function drop(steps: Step[], a: number, b = a) { const r = span(steps, a, b); if (!r) return; const s = steps[a]; edit(steps, t => { const q = find(t, s)!, k = q.l[q.i]; if (k.other?.s === s) { delete k.other; return; } let n = r[1]; while (n > 0 && q.l[q.i]) n -= size(q.l.splice(q.i, 1)); }); }
/** Moves a step one place up or down, into and out of the steps that hold others. False when it is at the end already. */
export function nudge(steps: Step[], i: number, d: -1 | 1): boolean {
  const s = steps[i]; if (!s || (s.t === 'else' && follows(steps, i))) return false;
  return edit(steps, t => {
    const q = find(t, s)!, k = q.l[q.i], n = q.l[q.i + d], shut = (m: Node) => !isHead(m.s) || (m.s.t === 'group' && !!m.s.fold); const take = () => q.l.splice(q.i, 1);
    if (n) { if (shut(n)) { take(); q.l.splice(q.i + d, 0, k); } else { take(); if (d > 0) n.kids.unshift(k); else (n.other ?? n).kids.push(k); } return true; }
    if (!q.up) return false; const u = q.up, h = find(t, u.s)!, own = h.l[h.i]; take(); // out of the frame it is in, or over to the other half of an "if"
    if (own.other === u) { if (d < 0) own.kids.push(k); else h.l.splice(h.i + 1, 0, k); } else if (d > 0 && own.other) own.other.kids.unshift(k); else h.l.splice(h.i + (d > 0 ? 1 : 0), 0, k); return true;
  });
}
/** Moves a step to where another one stands: before it when it comes from below, after it from above, or into it when that one holds steps. `where` says it outright. */
export function carryTo(steps: Step[], from: number, to: number, where?: 'in' | 'after'): boolean {
  const s = steps[from], g = steps[to]; if (!s || !g || s === g || (s.t === 'else' && follows(steps, from))) return false; const r = span(steps, from, from)!; if (to > from && to < from + r[1]) return false;
  edit(steps, t => { const q = find(t, s)!, [k] = q.l.splice(q.i, 1), h = find(t, g)!, m = h.l[h.i], own = m.s === g ? m : m.other!; if (where ? where === 'in' : isHead(g) && !(g.t === 'group' && g.fold) && (to > from || own === m.other)) own.kids.unshift(k); else h.l.splice(h.i + (where || to > from ? 1 : 0), 0, k); }); return true;
}
/** Leaves out what is switched off, for a match over the network. A group that only runs where it is called takes the place of its calls. */
export function active(steps: Step[], mirror: Change = same): Step[] {
  let fuel = LONGEST; const slim = ({ use: _, ...s }: Step): Step => { if (s.t === 'group') delete s.fold; return s as Step; }, walk = (l: Node[], how: Change, open: string[]): Node[] => l.flatMap((k): Node[] => {
    if (fuel-- < 0) return []; const s = k.s, kids = () => walk(k.kids, how, open), other = () => (k.other && !k.other.s.off ? { s: { ...k.other.s }, kids: walk(k.other.kids, how, open) } : undefined);
    if (s.t === 'call' && !s.off) { const g = groupAt(steps, s.name), d = steps[g]; if (g < 0 || open.includes(s.name)) return []; if (!d.off) return [{ s: slim(how(s)), kids: [] }]; const own = changeOf(s, mirror); return [{ s: { t: 'group', name: s.name, n: 0 }, kids: walk(toTree(steps, g + 1, g + 1 + under(steps, g)), q => how(own(q)), [...open, s.name]) }]; }
    if (s.off) return s.t === 'if' || s.t === 'repeat' ? kids() : []; const o = other(); return [{ s: slim(how(s)), kids: kids(), ...(o ? { other: o } : {}) }];
  }), out: Step[] = []; fromTree(walk(toTree(steps), same, []), out); return out;
}
