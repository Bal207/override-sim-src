// Tries a range of values for one number of a routine, over several slightly different starts each, and says which works best.
import { knobs, share, turnKnob } from '../core/knobs.ts';
import { say, type Routine } from '../core/routine.ts';
import type { RobotConfig } from '../core/robot.ts';
import type { FromWorker, Setup, ToWorker, Trial } from '../worker/protocol.ts';
import { h, number, row } from './dom.ts';

export interface TuneHost { routine(): Routine; robot(): RobotConfig; chosen(): number; /** the match a routine is tried in, with small random errors */ setup(r: Routine): Setup | string; warn(t: string): void; redraw(): void; /** changes the open routine */ edit(f: (r: Routine) => void): void }
interface Line { value: number; runs: Trial[] }
/** The number that is tried: a shared value, or one number of one step. */
interface Target { label: string; unit: string; value: number; lo: number; hi: number; set(r: Routine, v: number): void }
export const spread = (from: number, to: number, n: number) => (n < 2 || from === to ? [from] : Array.from({ length: n }, (_, k) => +(from + ((to - from) * k) / (n - 1)).toFixed(2)).filter((v, k, l) => l.indexOf(v) === k));
/** More points first, then the better bad day, then the shorter time. */
export function bestOf(lines: { value: number; mean: number; worst: number; time: number | null }[]) { return lines.length ? [...lines].sort((a, b) => b.mean - a.mean || b.worst - a.worst || (a.time ?? 1e9) - (b.time ?? 1e9))[0].value : null; }
export class Tuner {
  /** `v:name` for a shared value, `s:step:key` for one step */ private what = ''; private from = 0; private to = 0; private tries = 5; private each = 5; private lines: Line[] = []; private about = ''; private was = ''; private workers: Worker[] = []; private busy = false; private red = true; private unit = '';
  constructor(private host: TuneHost) {}
  private target(what = this.what): Target | null {
    const r = this.host.routine(); if (what.startsWith('v:')) { const n = what.slice(2), v = r.vars?.find(q => q.name === n); if (!v) return null; const s = r.steps.find(q => Object.values(q.use ?? {}).includes(n)), k = s && knobs(s).find(q => s.use![q.key] === n); return { label: `“${n}”`, unit: k?.unit ?? '', value: v.value, lo: k?.lo ?? -1e4, hi: k?.hi ?? 1e4, set: (q, x) => { q.vars!.find(z => z.name === n)!.value = x; share(q); } }; }
    const m = /^s:(\d+):(.+)$/.exec(what), i = m ? +m[1] : -1, s = r.steps[i], k = s && knobs(s).find(q => q.key === m![2]); return k ? { label: `${k.label} of “${say(s, this.host.robot())}”`, unit: k.unit, value: k.value, lo: k.lo, hi: k.hi, set: (q, x) => { const name = q.steps[i].use?.[k.key]; if (name) { q.vars!.find(z => z.name === name)!.value = x; share(q); } else turnKnob(q.steps[i], k.key, x); } } : null;
  }
  private aim(what: string) { this.what = what; const t = this.target(); if (!t) return; const w = t.unit === '%' ? 30 : t.unit === 'ms' ? 200 : t.unit === '°' ? 6 : t.unit === 's' ? 1 : t.unit === '' ? 2 : t.unit === 'in/s²' ? 30 : 2; this.from = +Math.max(t.lo, t.value - w).toFixed(3); this.to = +Math.min(t.hi, t.value + w).toFixed(3); }
  /** Starts from a number of this step. */
  open(i: number) { const s = this.host.routine().steps[i], k = s && knobs(s); if (k?.length) this.aim(`s:${i}:${(k.find(q => q.key === 'speed') ?? k[0]).key}`); }
  forget() { this.stop(); this.lines = []; this.what = ''; }
  private stop() { this.workers.forEach(w => w.terminate()); this.workers = []; this.busy = false; }
  private key(r: Routine) { return JSON.stringify([r.start, r.steps, this.host.robot()]); }
  private go() {
    const t = this.target(), r = this.host.routine(); if (!t) return; const values = spread(this.from, this.to, this.tries), jobs: { line: Line; setup: Setup }[] = []; for (const value of values) { const q = structuredClone(r); t.set(q, value); const u = this.host.setup(q); if (typeof u === 'string') return this.host.warn(u); jobs.push({ line: { value, runs: [] }, setup: u }); }
    this.stop(); this.busy = true; this.lines = jobs.map(j => j.line); this.about = t.label; this.unit = t.unit; this.was = this.key(r); this.red = jobs[0].setup.robots[0].alliance === 'red'; let left = jobs.length, drawn = 0;
    const next = (w: Worker) => { const j = jobs.shift(); if (!j) return w.terminate(); w.onmessage = (e: MessageEvent<FromWorker>) => { const m = e.data; if (!this.workers.includes(w)) return; if (m.t === 'trial') { j.line.runs.push(m.trial); if (performance.now() - drawn > 200) { drawn = performance.now(); this.host.redraw(); } } else if (m.t === 'trialsDone') { if (!--left) this.stop(); else next(w); this.host.redraw(); } else if (m.t === 'error') { this.stop(); this.host.warn(m.text); this.host.redraw(); } }; w.postMessage({ t: 'trials', setup: j.setup, count: this.each } satisfies ToWorker); };
    const n = Math.min(4, jobs.length, Math.max(1, Math.floor((navigator.hardwareConcurrency || 2) / 2))); for (let k = 0; k < n; k++) { const w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' }); this.workers.push(w); } for (const w of [...this.workers]) next(w); this.host.redraw();
  }
  private sum(l: Line) { const p = l.runs.map(t => (this.red ? t.red : t.blue)), times = l.runs.map(t => t.time); return { value: l.value, mean: p.reduce((a, b) => a + b, 0) / Math.max(1, p.length), worst: Math.min(...p), time: times.some(t => t === null) ? null : (times as number[]).reduce((a, b) => a + b, 0) / Math.max(1, times.length), broke: l.runs.filter(t => t.violations.length).length }; }
  draw() {
    const r = this.host.routine(), i = this.host.chosen(), s = r.steps[i], list = s ? knobs(s) : [], shown = /^s:(\d+):/.exec(this.what), old = shown && +shown[1] !== i ? r.steps[+shown[1]] : null, t = this.target(), any = list.length + (r.vars?.length ?? 0) + (old ? 1 : 0) > 0;
    if (!any) return [h('p', {}, 'Choose a step with a number in it, such as a drive or a lift height. Then a range of values can be run here to find the one that scores best.')];
    if (!t && list.length) this.aim(`s:${i}:${(list.find(q => q.key === 'speed') ?? list[0]).key}`); else if (!t && r.vars?.length) this.aim(`v:${r.vars[0].name}`);
    const now = this.target(), done = this.lines.filter(l => l.runs.length), sums = this.lines.map(l => (l.runs.length ? this.sum(l) : null)), best = this.busy ? null : bestOf(sums.filter(q => q !== null)), stale = this.lines.length > 0 && !this.busy && this.was !== this.key(r), group = (label: string, l: [string, string][]) => l.length > 0 && h('optgroup', { label }, l.map(([v, n]) => h('option', { value: v }, n)));
    const field = (label: string, v: number, set: (v: number) => void, o: object) => number(v, x => { set(x); this.host.redraw(); }, { label, ...o });
    return [h('p', {}, 'Runs the routine with different values of one number and shows what each one scores.'),
      row('Number', h('select', { value: this.what, 'aria-label': 'Number to try', onchange: (e: Event) => { this.aim((e.target as HTMLSelectElement).value); this.host.redraw(); } }, group('Chosen step', list.map(k => [`s:${i}:${k.key}`, `${k.label}, now ${+k.value.toFixed(1)} ${k.unit}`])), old && group('Earlier step', knobs(old).map(k => [`s:${shown![1]}:${k.key}`, `${k.label} of “${say(old, this.host.robot())}”`])), group('Shared values', (r.vars ?? []).map(v => [`v:${v.name}`, `“${v.name}”, now ${v.value}`])))),
      now && h('div', { class: 'tight' }, row('Values', field('From', this.from, v => { this.from = v; }, { min: now.lo, max: now.hi }), h('span', { class: 'unit' }, 'to'), field('To', this.to, v => { this.to = v; }, { min: now.lo, max: now.hi }), h('span', { class: 'unit' }, now.unit)), row('How many', field('How many values', this.tries, v => { this.tries = Math.round(v); }, { min: 2, max: 15 }), h('span', { class: 'unit' }, 'values,'), field('Runs of each', this.each, v => { this.each = Math.round(v); }, { min: 1, max: 40 }), h('span', { class: 'unit' }, 'runs each'))),
      h('div', { class: 'btns' }, this.busy ? h('button', { class: 'act', onclick: () => { this.stop(); this.host.redraw(); } }, `Stop (${this.lines.reduce((n, l) => n + l.runs.length, 0)} of ${this.lines.length * this.each} done)`) : h('button', { class: 'act', disabled: !now || !r.steps.length, onclick: () => this.go() }, 'Try them')),
      done.length > 0 && [h('p', { class: 'fact' }, `Results for ${this.about}${stale ? '. The routine has changed since then.' : ':'}`), h('table', { class: 'tries' }, h('thead', {}, h('tr', {}, ['Value', 'Average', 'Worst', 'Time', ''].map(k => h('th', { scope: 'col' }, k)))), h('tbody', {}, sums.map((q, k) => { const l = this.lines[k]; return h('tr', { class: q && q.value === best ? 'best' : undefined }, h('td', {}, `${l.value} ${this.unit}`), q ? [h('td', {}, q.mean.toFixed(1)), h('td', {}, q.worst, q.broke ? h('small', { title: `${q.broke} of ${l.runs.length} runs broke a rule` }, ' rule!') : ''), h('td', {}, q.time === null ? 'not done' : `${q.time.toFixed(1)} s`)] : [h('td', {}, '…'), h('td'), h('td')],
        h('td', {}, !this.busy && !!now && h('button', { class: 'text', 'aria-label': `Use ${l.value}`, onclick: () => { this.host.edit(z => this.target()?.set(z, l.value)); this.was = this.key(this.host.routine()); this.host.redraw(); } }, q && q.value === best ? 'Use the best' : 'Use'))); })))]];
  }
}
