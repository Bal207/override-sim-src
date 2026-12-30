// The hands-on tutorial: it starts free practice and coaches the user through real actions and buttons.
import { h } from './dom.ts';
import './tutorial.css';

export interface TutorialHost {
  /** Starts free practice with a clear floor and the built-in controls. */
  practice(): void;
  /** Stops the tour and goes to the Set up page. */
  setup(): void;
  /** Opens or closes the live data panel. */
  data(on: boolean): void;
  /** Opens or closes the side panel. */
  drawer(on: boolean): void;
}

export interface TourState {
  /** A robot is moving in a live practice match. */
  live: boolean;
  x: number; y: number; heading: number;
  view: string; keys: boolean; data: boolean; drawer: boolean;
}

interface Base { x: number; y: number; heading: number; view: string }
interface Step { name: string; text: string; hint: string; keys: string[]; done(s: TourState, b: Base): boolean; after?(): void }

const CODES: Record<string, string[]> = {
  W: ['KeyW'], A: ['KeyA'], S: ['KeyS'], D: ['KeyD'], Q: ['KeyQ'], E: ['KeyE'], V: ['KeyV'], H: ['KeyH'],
};
const cap = (label: string) => h('kbd', { class: 'tour-cap', 'data-codes': (CODES[label] ?? []).join(',') }, label);
const angle = (a: number) => ((a + 540) % 360) - 180;

export class Tutorial {
  /** The coach card, placed over the field by the page. */
  readonly el: HTMLElement;
  private on = false;
  private at = 0;
  private done = false;
  private base: Base | null = null;
  /** When the done mark goes away and the next step shows. */
  private pending = 0;
  private steps: Step[];
  private onDown = (e: KeyboardEvent) => this.light(e.code, true);
  private onUp = (e: KeyboardEvent) => this.light(e.code, false);
  private onBlur = () => this.light('', false);
  constructor(private host: TutorialHost) {
    this.steps = [
      { name: 'Drive', text: 'Drive forward', hint: 'Hold W. Or push the left stick up.', keys: ['W', 'A', 'S', 'D'], done: (s, b) => Math.hypot(s.x - b.x, s.y - b.y) >= 10 },
      { name: 'Turn', text: 'Turn the robot', hint: 'Press Q or E. On a tank drive, A and D also turn.', keys: ['Q', 'E'], done: (s, b) => Math.abs(angle(s.heading - b.heading)) >= 45 },
      { name: 'Camera', text: 'Change the camera', hint: 'Press V. Or click a view at the top right.', keys: ['V'], done: (s, b) => s.view !== b.view },
      { name: 'Keys', text: 'Hide the key list', hint: 'Press H. The list is at the bottom right.', keys: ['H'], done: s => !s.keys },
      { name: 'Keys', text: 'Show the key list', hint: 'Press H again.', keys: ['H'], done: s => s.keys },
      { name: 'Data', text: 'Open live data', hint: 'Click Data at the top right.', keys: [], done: s => s.data, after: () => host.data(false) },
      { name: 'Panel', text: 'Open the side panel', hint: 'Click Loads at the top right.', keys: [], done: s => s.drawer, after: () => host.drawer(false) },
    ];
    this.el = h('div', { class: 'tutorial-coach', role: 'region', 'aria-label': 'Tutorial', hidden: true });
  }

  /** Starts the tour in a fresh practice field. */
  start() {
    this.stop();
    this.on = true; this.at = 0; this.done = false; this.base = null; this.pending = 0;
    addEventListener('keydown', this.onDown);
    addEventListener('keyup', this.onUp);
    addEventListener('blur', this.onBlur);
    this.render();
    this.host.practice();
  }

  /** Closes the coach card. The practice match stays as it is. */
  stop() {
    if (!this.on) return;
    this.on = false; this.pending = 0; this.done = false; this.el.hidden = true;
    this.el.classList.remove('done', 'final');
    removeEventListener('keydown', this.onDown);
    removeEventListener('keyup', this.onUp);
    removeEventListener('blur', this.onBlur);
  }

  /** Called many times a second with what the match and the page show now. */
  check(s: TourState) {
    if (!this.on) return; const now = performance.now();
    if (this.pending) { if (now >= this.pending) { this.pending = 0; this.go(this.at + 1); } return; }
    if (!s.live || this.at >= this.steps.length || this.done) return;
    this.base ??= { x: s.x, y: s.y, heading: s.heading, view: s.view };
    const st = this.steps[this.at];
    if (st.done(s, this.base)) { st.after?.(); this.done = true; this.render(); this.pending = now + 900; }
  }

  private go(i: number) {
    this.at = i; this.base = null; this.done = false; this.pending = 0;
    this.render();
  }

  private light(code: string, on: boolean) {
    this.el.querySelectorAll<HTMLElement>('.tour-cap').forEach(el => {
      if (code === '' || (el.dataset.codes ?? '').split(',').includes(code)) el.classList.toggle('on', on);
    });
  }

  private render() {
    const n = this.steps.length, last = this.at >= n;
    this.el.hidden = !this.on;
    if (!this.on) return;
    if (last) {
      this.el.className = 'tutorial-coach final';
      this.el.replaceChildren(
        h('div', { class: 'tour-head' }, h('b', {}, 'Tutorial'), h('span', { class: 'tour-step' }, 'Complete')),
        h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, h('i', { style: 'width:100%' })),
        h('div', { class: 'tour-task', 'aria-live': 'polite' }, h('b', {}, 'You did it!'), h('span', {}, 'You drove, turned, changed cameras and found the controls.')),
        h('div', { class: 'tour-next' }, 'Next: play 1 v 1 and score in a goal.'),
        h('div', { class: 'tour-acts' }, h('button', { class: 'main', onclick: () => this.stop() }, 'Keep driving'), h('button', { class: 'act', onclick: () => { this.stop(); this.host.setup(); } }, 'Set up a match')),
      );
      return;
    }
    const st = this.steps[this.at], fill = (this.at + (this.done ? 1 : 0)) / n;
    const extra = this.done ? h('div', { class: 'tour-done' }, '✓ Done!') : st.keys.length ? h('div', { class: 'tour-caps' }, ...st.keys.map(cap)) : null;
    this.el.className = `tutorial-coach${this.done ? ' done' : ''}`;
    this.el.replaceChildren(
      h('div', { class: 'tour-head' }, h('b', {}, 'Tutorial'), h('span', { class: 'tour-step' }, `Step ${this.at + 1} of ${n}`), h('button', { class: 'text tour-skip', onclick: () => this.stop() }, 'Skip')),
      h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${fill * 100}%` })),
      h('div', { class: 'tour-task', 'aria-live': 'polite' }, h('b', {}, st.text), h('span', {}, st.hint)),
      ...(extra ? [extra] : []),
    );
  }
}
