// The rehearsal: every edit is run on the real physics in the background, and its result can be scrubbed under the field.
import { isHead } from '../core/blocks.ts';
import { say, type Routine } from '../core/routine.ts';
import type { RobotConfig } from '../core/robot.ts';
import type { FromWorker, Rehearsal, Setup, ToWorker } from '../worker/protocol.ts';
import { h, icon } from './dom.ts';
import { trouble } from './editor.ts';

/** Runs routines ahead of time in its own thread. Only the newest request counts. */
export class Rehearser {
  result: Rehearsal | null = null; busy = false; error = ''; private id = 0; private timer = 0; private w: Worker | null = null;
  constructor(private done: () => void) {}
  ask(setup: () => Setup | string) {
    clearTimeout(this.timer); const id = ++this.id; this.busy = true;
    this.timer = window.setTimeout(() => {
      const u = setup(); if (typeof u === 'string') { this.busy = false; this.result = null; this.error = u; return this.done(); } this.error = '';
      if (!this.w) { this.w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' });
        this.w.onmessage = (e: MessageEvent<FromWorker>) => { const m = e.data; if (m.t === 'rehearsal' && m.result.id === this.id) { this.busy = false; this.result = m.result; this.done(); } else if (m.t === 'error') { this.busy = false; this.result = null; this.error = m.text; this.done(); } }; }
      this.w.postMessage({ t: 'rehearse', setup: u, id } satisfies ToWorker);
    }, 300);
  }
  /** Throws the result away, for example when another routine is opened. */
  forget() { clearTimeout(this.timer); this.id++; this.result = null; this.busy = false; this.error = ''; }
}
export interface TimelineHost { routine(): Routine; robot(): RobotConfig; rehearser: Rehearser; selected(): number; pick(i: number): void; /** seconds allowed, or null in practice */ limit(): number | null; /** rules a step breaks */ broken(i: number): string[]; seek(t: number): void; score(r: Rehearsal): string }
/** The strip with one block per step and a playhead. Drives and turns are on the upper lane, everything else on the lower. */
export class Timeline {
  readonly el = h('div', { class: 'timeline', role: 'group', 'aria-label': 'Rehearsal' }); time = 0; playing = false; private head = h('div', { class: 'playhead' }); private clock = h('output', {}, '0.0 s'); private play = h('button', { class: 'icon play', 'aria-label': 'Play the rehearsal', title: 'Play the rehearsal', onclick: () => this.toggle() }, icon('play')); private slider: HTMLInputElement | null = null; private span = 1; private lit = -1;
  constructor(private host: TimelineHost) {}
  private get end() { const r = this.host.rehearser.result; return r ? (r.look.at(-1)?.at ?? r.time) : 0; }
  toggle() { if (!this.host.rehearser.result) return; if (!this.playing && this.time >= this.end - 0.01) this.time = 0; this.playing = !this.playing; this.button(); if (this.playing) this.go(this.time); }
  stop() { this.playing = false; this.until = null; this.button(); }
  private button() { this.play.replaceChildren(icon(this.playing ? 'pause' : 'play')); const t = this.playing ? 'Pause the rehearsal' : 'Play the rehearsal'; this.play.setAttribute('aria-label', t); this.play.title = t; }
  /** Plays only the part between two times. */ part(from: number, to: number) { if (!this.host.rehearser.result) return; this.go(from); this.until = to; this.playing = true; this.button(); } private until: number | null = null;
  tick(dt: number) { if (!this.playing) return; const t = this.time + dt; if (this.until !== null && t >= this.until) { this.go(this.until); this.stop(); return; } if (t >= this.end) { this.go(this.end); this.stop(); } else this.go(t); }
  go(t: number) { this.time = Math.max(0, Math.min(this.end, t)); this.mark(this.time); this.host.seek(this.time); }
  /** Moves only the playhead, for a live run. */
  mark(t: number) { this.head.style.left = `${Math.min(100, (t / this.span) * 100)}%`; this.clock.textContent = `${t.toFixed(1)} s`; if (this.slider) this.slider.value = String(t); this.now(t); }
  /** Marks the step that runs at a time, here and in the list. */
  private now(t: number) { const l = this.host.rehearser.result?.steps; if (!l || t <= 0) return; const S = this.host.routine().steps; let k = -1, from = -1, to = 0; l.forEach((q, i) => { if (!q || q.skip || !S[i] || isHead(S[i])) return; for (const p of q.laps ?? [q]) if (p.start <= t + 0.005 && (t < p.end || k < 0 || p.start >= from)) { k = i; from = p.start; to = p.end; } }); if (k >= 0 && t > to + 0.1) k = -1; if (k === this.lit) return; this.lit = k; document.querySelectorAll<HTMLElement>('.step[data-step]').forEach(e => { const on = +e.dataset.step! === k; e.classList.toggle('now', on); if (on && this.playing) e.scrollIntoView({ block: 'nearest' }); }); }
  draw() {
    this.lit = -1;
    const { rehearser: R } = this.host, r = R.result, steps = this.host.routine().steps, limit = this.host.limit(); this.el.classList.toggle('busy', R.busy);
    if (!r) { this.stop(); this.el.replaceChildren(h('p', {}, R.busy ? 'Rehearsing…' : R.error || (steps.length ? 'Nothing rehearsed yet.' : 'Add a step to see it rehearsed here.'))); this.slider = null; return; }
    this.time = Math.min(this.time, this.end); this.span = Math.max(this.end, 0.5) * 1.02; if (limit && r.time > limit * 0.6) this.span = Math.max(this.span, limit * 1.02);
    const at = (t: number) => `${(t / this.span) * 100}%`, gap = [0.5, 1, 2, 5, 10, 20].find(g => this.span / g <= 12) ?? 30, hold = document.activeElement === this.slider && !!this.slider;
    const blocks = steps.flatMap((s, i) => { const l = r.steps[i]; if (!l || l.skip || isHead(s)) return []; const text = say(s, this.host.robot()), bad = [trouble(r, i, s), ...this.host.broken(i)].filter(q => q).join(' '); return (l.laps ?? [l]).map((l, k) => 
      h('button', { class: `block ${s.t === 'call' || s.t === 'move' || s.t === 'turn' || s.t === 'path' || s.t === 'seek' || s.t === 'toggle' ? 'drive' : 'act2'}${i === this.host.selected() ? ' sel' : ''}${bad ? ' bad' : ''}`, tabindex: -1, 'data-step': i, style: `left:${at(l.start)};width:max(3px, calc(${at(Math.max(0, l.end - l.start))} - 1px))`, title: `${text}, ${l.start.toFixed(1)} to ${l.end.toFixed(1)} s${bad ? `. ${bad}` : ''}`, onclick: () => { this.stop(); this.host.pick(i); this.go(l.start); } }, h('span', {}, text), k > 0 && h('small', {}, ` ${k + 1}`))); });
    this.slider = h('input', { type: 'range', min: 0, max: this.span, step: 0.01, value: String(this.time), 'aria-label': 'Rehearsal time', oninput: (e: Event) => { this.stop(); this.go(+(e.target as HTMLInputElement).value); } });
    this.el.replaceChildren(h('div', { class: 'tl-side' }, this.play, this.clock, h('span', { class: 'tl-sum' }, this.host.score(r))), h('div', { class: 'track2' }, h('div', { class: 'ruler' }, Array.from({ length: Math.floor(this.span / gap) + 1 }, (_, i) => h('i', { style: `left:${at(i * gap)}` }, `${+(i * gap).toFixed(1)}`)), this.slider), h('div', { class: 'lanes' }, blocks), limit !== null && limit <= this.span ? h('div', { class: 'limit', style: `left:${at(limit)}`, title: `Autonomous ends at ${limit} s` }) : null, this.head));
    if (hold) this.slider.focus({ preventScroll: true }); this.button(); this.mark(this.time);
  }
}
