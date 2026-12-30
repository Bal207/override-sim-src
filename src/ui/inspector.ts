// What a step of the routine really does: taken from the rehearsal, which runs the real physics, never from a guess.
import './inspector.css';
import { fieldLayers } from './start-map.ts';
import { h, icon, svg } from './dom.ts';
import { say, type Routine, type Step } from '../core/routine.ts';
import type { RobotConfig } from '../core/robot.ts';
import type { Rehearsal, RobotView, Status } from '../worker/protocol.ts';

type Point = [number, number, number];
/** One step in numbers. Heights and places in inches, angles in degrees, times in seconds. */
export interface Effect { start: number; end: number; points: number; total: number; from: Point; to: Point; far: number; turned: number; before?: RobotView; after?: RobotView; rules: string[]; way: Point[]; soFar: Point[] }
const around = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
/** The first look at the field from a time on. The end of one step and the start of the next are the same look, so nothing is counted twice. */
const lookAt = (r: Rehearsal, t: number): Status | undefined => (r.look.find(l => l.at >= t - 1e-6) ?? r.look.at(-1))?.status;
/** A piece counts only once it rests, so the score is read this much later. */ const REST = 0.2;
/** Null when the rehearsal has not reached the step, or skipped it. A step that ran several times counts from its first run. */
export function effectOf(r: Rehearsal, i: number, mine: (s: Status) => number): Effect | null {
  const l = r.steps[i]; if (!l || l.skip || r.path.length < 2) return null; const { start, end } = l.laps?.[0] ?? l, k = (t: number) => Math.max(0, Math.min(r.path.length - 1, Math.round(t / r.every))), a = k(start), b = Math.max(a, k(end)), way = r.path.slice(a, b + 1), from = r.path[a], to = r.path[b];
  const s0 = lookAt(r, start), s1 = lookAt(r, end), p0 = lookAt(r, start < 0.05 ? 0 : start + REST), p1 = lookAt(r, end + REST), far = way.slice(1).reduce((n, p, j) => n + Math.hypot(p[0] - way[j][0], p[1] - way[j][1]), 0);
  return { start, end, points: p0 && p1 ? mine(p1) - mine(p0) : 0, total: p1 ? mine(p1) : 0, from, to, far, turned: way.slice(1).reduce((n, p, j) => n + around(p[2] - way[j][2]), 0), before: s0?.robots[0], after: s1?.robots[0], rules: s0 && s1 ? s1.violations.slice(s0.violations.length).map(v => `${v.rule}: ${v.text}`) : [], way, soFar: r.path.slice(0, a + 1) };
}
/** In a sentence, with what matters most first. */
export function tell(e: Effect): string {
  const l: string[] = [], a = e.before, b = e.after, n = (v: number) => v.toFixed(1).replace(/\.0$/, '');
  if (e.far > 0.8) l.push(`drives ${n(e.far)} in`); if (Math.abs(e.turned) > 3) l.push(`turns ${Math.abs(e.turned).toFixed(0)}° ${e.turned > 0 ? 'right' : 'left'}`);
  if (a && b) { if (Math.abs(b.lift - a.lift) > 0.4) l.push(`${b.lift > a.lift ? 'raises' : 'lowers'} the lift to ${n(b.lift)} in`); if (a.claw !== b.claw) l.push(b.claw ? 'closes the claw' : 'opens the claw'); if (Math.abs(b.wrist - a.wrist) > 4) l.push('turns the wrist'); const was = a.held?.length ?? 0, now = b.held?.length ?? 0; if (now > was) l.push(`picks up ${now - was === 1 ? 'a piece' : `${now - was} pieces`}`); else if (now < was) l.push(`lets go of ${was - now === 1 ? 'a piece' : `${was - now} pieces`}`); }
  if (!l.length) l.push(e.end - e.start > 0.05 ? `waits ${n(e.end - e.start)} s` : 'changes nothing that moves'); const text = l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]; return `${text[0].toUpperCase()}${text.slice(1)}.`;
}
/** The part of the field the step needs, square, never closer than five and a half feet. */
export function frameOf(way: Point[], room = 22): [number, number, number] { const xs = way.map(p => p[0]), ys = way.map(p => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys), size = Math.min(152, Math.max(66, Math.max(x1 - x0, y1 - y0) + room * 2)), fit = (c: number) => Math.max(-76 + size / 2, Math.min(76 - size / 2, c)); return [fit((x0 + x1) / 2), fit((y0 + y1) / 2), size]; }

export interface InspectorHost { routine(): Routine; robot(): RobotConfig; selected(): number; pick(i: number): void; result(): Rehearsal | null; busy(): boolean; mine(s: Status): number; blue(): boolean; override(): boolean; /** play the rehearsal between two times */ play(from: number, to: number): void; palette(): HTMLElement; close(): void }
export class Inspector {
  private count = -1; private name = ''; private wanted: number | null = null;
  constructor(readonly el: HTMLElement, private host: InspectorHost) {}
  /** A step that was just added is played once it has been rehearsed, so that everyone sees what it does. */
  private news(steps: Step[]) { const r = this.host.routine(), n = steps.length; if (this.name === r.name && n === this.count + 1) this.wanted = this.host.selected(); else if (this.name !== r.name) this.wanted = null; this.name = r.name; this.count = n; }
  draw() {
    const H = this.host, { steps } = H.routine(), i = H.selected(), R = H.result(); this.news(steps);
    if (R && !H.busy() && this.wanted !== null) { const e = steps[this.wanted] && effectOf(R, this.wanted, H.mine); this.wanted = null; if (e) queueMicrotask(() => H.play(Math.max(0, e.start - 0.15), e.end + 0.35)); }
    this.el.replaceChildren(h('div', { class: 'insp-head' }, h('h2', {}, i >= 0 && steps[i] ? `Step ${i + 1} of ${steps.length}` : 'What it does'), h('button', { class: 'icon', 'aria-label': 'Hide this column', title: 'Hide this column', onclick: () => H.close() }, icon('close'))), i >= 0 && steps[i] ? this.step(steps, i, R) : this.whole(steps, R), h('section', { class: 'insp-add' }, h('h2', {}, 'Add a step'), h('p', {}, i >= 0 && steps[i] ? `Goes in after step ${i + 1}.` : 'Goes in at the end.'), H.palette()));
  }
  private step(steps: Step[], i: number, R: Rehearsal | null) {
    const H = this.host, c = H.robot(), e = R && effectOf(R, i, H.mine), go = (d: number) => h('button', { class: 'act small', disabled: !steps[i + d], onclick: () => H.pick(i + d) }, d < 0 ? 'Previous' : 'Next');
    const what = h('p', { class: 'insp-say' }, say(steps[i], c)); if (!e) return h('section', { class: 'insp-step' }, what, h('p', {}, H.busy() ? 'Trying it out…' : steps[i].off ? 'This step is switched off.' : 'The rehearsal did not run this step.'), h('div', { class: 'btns' }, go(-1), go(1)));
    const n = (v: number) => v.toFixed(1), row = (t: string, a: string, b: string) => h('tr', { class: a === b ? 'same' : '' }, h('th', {}, t), h('td', {}, a), h('td', {}, b)), a = e.before, b = e.after, g = (d: number) => `${(((d % 360) + 360) % 360).toFixed(0)}°`;
    return h('section', { class: 'insp-step' }, this.map(e), what, h('p', { class: 'insp-tell' }, tell(e)), h('div', { class: 'insp-facts' }, h('div', {}, h('b', {}, `${n(e.end - e.start)} s`), h('span', {}, `${n(e.start)} to ${n(e.end)} s`)), h('div', { class: e.points > 0 ? 'good' : e.points < 0 ? 'bad' : '' }, h('b', {}, `${e.points > 0 ? '+' : ''}${e.points}`), h('span', {}, `points, ${e.total} so far`))),
      e.rules.map(t => h('p', { class: 'bad' }, t)), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => H.play(e.start, e.end + 0.3) }, icon('play'), 'Play this step'), go(-1), go(1)),
      h('table', {}, h('thead', {}, h('tr', {}, h('td'), h('th', {}, 'Before'), h('th', {}, 'After'))), h('tbody', {}, row('Position', `${n(e.from[0])}, ${n(e.from[1])}`, `${n(e.to[0])}, ${n(e.to[1])}`), row('Facing', g(e.from[2]), g(e.to[2])), a && b && c.lift.type !== 'none' && row('Lift', `${n(a.lift)} in`, `${n(b.lift)} in`), a && b && c.claw.on && row('Claw', a.claw ? 'closed' : 'open', b.claw ? 'closed' : 'open'), a?.held && b?.held && row('Holds', String(a.held.length), String(b.held.length)), a?.mechs?.map(([t, v], k) => row(t, v, b?.mechs?.[k]?.[1] ?? v)))));
  }
  private whole(steps: Step[], R: Rehearsal | null) {
    const H = this.host; if (!steps.length) return h('p', {}, 'Every step you add is tried out at once in the real physics and played on the field. Choose one below, or click the field to drive there.'); if (!R) return h('p', {}, H.busy() ? 'Trying it out…' : 'Nothing to show yet.');
    const l = steps.map((_, i) => effectOf(R, i, H.mine)).map((e, i) => ({ e, i })).filter(x => x.e && x.e.points); return h('section', {}, h('p', {}, 'Choose a step in the list or on the field to see what it does.'), l.length > 0 && h('h2', {}, 'Where the points come from'), h('div', { class: 'insp-gain' }, l.map(({ e, i }) => h('button', { onclick: () => H.pick(i) }, h('span', {}, `${i + 1}. ${say(steps[i], H.robot())}`), h('b', { class: e!.points < 0 ? 'bad' : '' }, `${e!.points > 0 ? '+' : ''}${e!.points}`)))));
  }
  private map(e: Effect) {
    const c = this.host.robot().frame, [x, y, size] = frameOf(e.way), w = size / 100, line = (l: Point[]) => l.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(2)} ${(-p[1]).toFixed(2)}`).join(''), bot = (p: Point, k: string) => svg('g', { class: `insp-bot ${k}`, transform: `translate(${p[0].toFixed(2)} ${(-p[1]).toFixed(2)}) rotate(${p[2].toFixed(1)})` }, svg('rect', { x: -c.widthIn / 2, y: -c.lengthIn / 2, width: c.widthIn, height: c.lengthIn, rx: 1.4, 'stroke-width': 0.9 * w }), svg('path', { d: `M${-c.widthIn * 0.2} ${-c.lengthIn * 0.26}L0 ${-c.lengthIn * 0.42}L${c.widthIn * 0.2} ${-c.lengthIn * 0.26}`, 'stroke-width': 1.5 * w }));
    return svg('svg', { class: 'map insp-map', viewBox: `${x - size / 2} ${-y - size / 2} ${size} ${size}`, role: 'img', 'aria-label': tell(e) }, ...fieldLayers(this.host.override()), svg('path', { class: 'insp-old', d: line(e.soFar), 'stroke-width': 1 * w }), bot(e.from, 'was'), bot(e.to, this.host.blue() ? 'now blue' : 'now red'), svg('path', { class: 'insp-way', d: line(e.way), 'stroke-width': 2.2 * w }));
  }
}
