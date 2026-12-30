// The guided tour: it walks the user through the real page with a spotlight, from Home to a practice field.
import { h } from './dom.ts';
import './tutorial.css';

export interface TutorialHost {
  /** Sets the Set up page to clear practice, ready to start. */
  prepare(): void;
  /** Stops the tour and goes to the Set up page. */
  setup(): void;
  /** Opens or closes the live data panel. */
  data(on: boolean): void;
  /** Opens or closes the side panel. */
  drawer(on: boolean): void;
}

export interface TourState {
  /** Which page is open now. */
  screen: string;
  /** The kind of match that is set up, such as practice. */
  kind: string;
  /** A robot is moving in a live practice match. */
  live: boolean;
  x: number; y: number; heading: number;
  view: string; keys: boolean; data: boolean; drawer: boolean;
}

interface Base { x: number; y: number; heading: number; view: string }
type Look = 'spot' | 'ring' | 'none';
interface Step {
  title: string;
  hint: string;
  /** The page this step belongs to. A click that goes elsewhere ends the tour. */
  screen: 'home' | 'setup' | 'play';
  /** The real control the spotlight points at. */
  target?: string;
  /** spot dims the page around the target. ring outlines it. none leaves the field clear. */
  look: Look;
  keys?: string[];
  done(s: TourState, b: Base): boolean;
  after?(): void;
}

const CODES: Record<string, string[]> = {
  W: ['KeyW'], A: ['KeyA'], S: ['KeyS'], D: ['KeyD'], Q: ['KeyQ'], E: ['KeyE'], V: ['KeyV'], H: ['KeyH'],
};
const cap = (label: string) => h('kbd', { class: 'tour-cap', 'data-codes': (CODES[label] ?? []).join(',') }, label);
const angle = (a: number) => ((a + 540) % 360) - 180;

export class Tutorial {
  /** The fixed overlay, placed over the page by the main script. */
  readonly el: HTMLElement;
  private shade: HTMLElement;
  private spot: HTMLElement;
  private ring: HTMLElement;
  private tip: HTMLElement;
  private on = false;
  /** -1 is the welcome card, steps.length is the done card. */
  private at = -1;
  private done = false;
  private base: Base | null = null;
  /** When the done mark goes away and the next step shows. */
  private pending = 0;
  private steps: Step[];
  private onDown = (e: KeyboardEvent) => this.light(e.code, true);
  private onUp = (e: KeyboardEvent) => this.light(e.code, false);
  private onBlur = () => this.light('', false);
  private onResize = () => this.place();
  constructor(private host: TutorialHost) {
    this.steps = [
      {
        screen: 'home', target: '[data-id=practice]', look: 'spot',
        title: 'Open a clear field', hint: 'Click Practice in the menu.',
        done: s => s.screen === 'setup' && s.kind === 'practice',
        after: () => host.prepare(),
      },
      {
        screen: 'setup', target: '.start-dock .big-start', look: 'spot',
        title: 'Start practice', hint: 'Click Start practice.',
        done: s => s.screen === 'play' && s.kind === 'practice',
      },
      {
        screen: 'play', look: 'none',
        title: 'Drive the robot', hint: 'Hold W to drive forward. A and D move sideways.', keys: ['W', 'A', 'S', 'D'],
        done: (s, b) => Math.hypot(s.x - b.x, s.y - b.y) >= 10,
      },
      {
        screen: 'play', look: 'none',
        title: 'Turn the robot', hint: 'Press Q or E. On a tank drive, A and D also turn.', keys: ['Q', 'E'],
        done: (s, b) => Math.abs(angle(s.heading - b.heading)) >= 45,
      },
      {
        screen: 'play', target: 'header .views', look: 'ring',
        title: 'Change the camera', hint: 'Press V. Or click a view at the top right.', keys: ['V'],
        done: (s, b) => s.view !== b.view,
      },
      {
        screen: 'play', target: '.keys', look: 'ring',
        title: 'Hide the key list', hint: 'Press H. Or click Hide on the key list.', keys: ['H'],
        done: s => !s.keys,
      },
      {
        screen: 'play', look: 'none',
        title: 'Show the key list', hint: 'Press H again. The key list comes back.', keys: ['H'],
        done: s => s.keys,
      },
      {
        screen: 'play', target: '.data-button', look: 'ring',
        title: 'Open live data', hint: 'Click Data at the top right.',
        done: s => s.data, after: () => host.data(false),
      },
      {
        screen: 'play', target: '[data-tour=loads]', look: 'ring',
        title: 'Open the side panel', hint: 'Click Loads at the top right.',
        done: s => s.drawer, after: () => host.drawer(false),
      },
    ];
    this.shade = h('div', { class: 'tour-shade', hidden: true });
    this.spot = h('div', { class: 'tour-spot', hidden: true });
    this.ring = h('div', { class: 'tour-ring', hidden: true });
    this.tip = h('div', { class: 'tour-tip', role: 'status' });
    this.el = h('div', { class: 'tour', role: 'region', 'aria-label': 'Tutorial', hidden: true }, this.shade, this.spot, this.ring, this.tip);
  }

  /** Starts the tour on the Home page. */
  start() {
    this.stop();
    this.on = true; this.at = -1; this.done = false; this.base = null; this.pending = 0;
    addEventListener('keydown', this.onDown);
    addEventListener('keyup', this.onUp);
    addEventListener('blur', this.onBlur);
    addEventListener('resize', this.onResize);
    addEventListener('scroll', this.onResize, true);
    this.el.hidden = false;
    this.render();
  }

  /** Closes the tour. The page and a practice match stay as they are. */
  stop() {
    if (!this.on) return;
    this.on = false; this.pending = 0; this.done = false; this.el.hidden = true;
    document.body.classList.remove('tour-views');
    removeEventListener('keydown', this.onDown);
    removeEventListener('keyup', this.onUp);
    removeEventListener('blur', this.onBlur);
    removeEventListener('resize', this.onResize);
    removeEventListener('scroll', this.onResize, true);
  }

  /** Called many times a second with what the match and the page show now. */
  check(s: TourState) {
    if (!this.on) return;
    const now = performance.now();
    if (this.pending) {
      if (now >= this.pending) { this.pending = 0; this.go(this.at + 1); } else this.place();
      return;
    }
    if (this.at < 0 || this.at >= this.steps.length) { this.place(); return; }
    const st = this.steps[this.at];
    if (st.screen === 'play') {
      if (s.screen !== 'play') { this.stop(); return; }
      if (!s.live) { this.place(); return; }
      this.base ??= { x: s.x, y: s.y, heading: s.heading, view: s.view };
      if (st.done(s, this.base)) this.finish(st, now);
      else this.place();
      return;
    }
    if (st.done(s, this.base ?? { x: 0, y: 0, heading: 0, view: '' })) {
      // A click that changes the page goes straight on to the next control.
      st.after?.();
      this.go(this.at + 1);
    } else if (s.screen !== st.screen) this.stop();
    else this.place();
  }

  private finish(st: Step, now: number) {
    st.after?.();
    this.done = true;
    this.render();
    this.pending = now + 750;
  }

  private go(i: number) {
    this.at = i; this.base = null; this.done = false; this.pending = 0;
    this.render();
  }

  private light(code: string, on: boolean) {
    this.tip.querySelectorAll<HTMLElement>('.tour-cap').forEach(el => {
      if (code === '' || (el.dataset.codes ?? '').split(',').includes(code)) el.classList.toggle('on', on);
    });
  }

  private render() {
    const n = this.steps.length;
    this.el.hidden = !this.on;
    if (!this.on) return;
    // The camera views fade out on their own. Keep them on screen while the tour points at them.
    document.body.classList.toggle('tour-views', this.at >= 0 && this.at < n && this.steps[this.at].target === 'header .views');
    if (this.at < 0) {
      this.tip.className = 'tour-tip card welcome';
      this.tip.replaceChildren(
        h('div', { class: 'tour-head' }, h('span', { class: 'tour-badge' }, 'Tutorial')),
        h('div', { class: 'tour-task' }, h('b', {}, 'Welcome to BSIM'), h('span', {}, 'Take a short tour. Set up a clear practice field, drive the robot and find the main controls.')),
        h('ol', { class: 'tour-list' },
          h('li', {}, h('i', {}, '1'), 'Open Practice and start it'),
          h('li', {}, h('i', {}, '2'), 'Drive and turn the robot'),
          h('li', {}, h('i', {}, '3'), 'Change the camera and open the panels')),
        h('div', { class: 'tour-acts' }, h('button', { class: 'main', onclick: () => this.go(0) }, 'Start tour'), h('button', { class: 'act', onclick: () => this.stop() }, 'Skip')),
      );
    } else if (this.at >= n) {
      this.tip.className = 'tour-tip card final';
      this.tip.replaceChildren(
        h('div', { class: 'tour-head' }, h('span', { class: 'tour-badge' }, 'Tutorial'), h('span', { class: 'tour-step' }, 'Complete')),
        h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, h('i', { style: 'width:100%' })),
        h('div', { class: 'tour-task' }, h('b', {}, 'You did it!'), h('span', {}, 'You set up practice, drove, turned and found the main controls.')),
        h('div', { class: 'tour-next' }, 'Next: play a 1 v 1 match and score in a goal.'),
        h('div', { class: 'tour-acts' }, h('button', { class: 'main', onclick: () => this.stop() }, 'Keep driving'), h('button', { class: 'act', onclick: () => { this.stop(); this.host.setup(); } }, 'Set up a match')),
      );
    } else {
      const st = this.steps[this.at], fill = (this.at + (this.done ? 1 : 0)) / n;
      const caps = st.keys?.length ? h('div', { class: 'tour-caps' }, ...st.keys.map(cap)) : null;
      this.tip.className = `tour-tip ${st.look === 'spot' ? 'spot' : 'banner'}${this.done ? ' done' : ''}`;
      this.tip.replaceChildren(
        h('div', { class: 'tour-head' }, h('span', { class: 'tour-badge' }, 'Tutorial'), h('span', { class: 'tour-step' }, `Step ${this.at + 1} of ${n}`), h('button', { class: 'text tour-skip', onclick: () => this.stop() }, 'Skip')),
        h('div', { class: 'tour-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${fill * 100}%` })),
        h('div', { class: 'tour-task', 'aria-live': 'polite' }, h('b', {}, st.title), h('span', {}, st.hint)),
        ...(this.done ? [h('div', { class: 'tour-done' }, '✓ Done!')] : caps ? [caps] : []),
      );
    }
    this.place();
  }

  /** Moves the spotlight, ring and tip to the current target. Runs as the page moves too. */
  private place() {
    if (!this.on) return;
    const at = this.at, last = at >= this.steps.length, st = at >= 0 && !last ? this.steps[at] : null;
    const card = !st, banner = !!st && st.look !== 'spot';
    this.shade.hidden = !card;
    this.spot.hidden = this.ring.hidden = true;
    if (card) {
      this.tip.style.left = ''; this.tip.style.top = '';
      return;
    }
    const el = st!.target ? document.querySelector<HTMLElement>(st!.target) : null;
    const r = el?.getBoundingClientRect();
    const has = !!el && !!r && r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
    if (!has) {
      if (!banner) {
        // The control is not on the page now. Show the card in the middle so the tour still reads.
        this.tip.className = `tour-tip card${this.done ? ' done' : ''}`;
        this.tip.style.left = ''; this.tip.style.top = '';
        return;
      }
      this.tip.style.left = ''; this.tip.style.top = '';
      return;
    }
    const rect = r!, pad = 7;
    const box = { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 };
    const fx = (node: HTMLElement) => { node.style.left = `${box.left}px`; node.style.top = `${box.top}px`; node.style.width = `${box.width}px`; node.style.height = `${box.height}px`; };
    if (st!.look === 'spot') fx(this.spot), this.spot.hidden = false;
    else if (st!.look === 'ring') fx(this.ring), this.ring.hidden = false;
    if (banner) {
      this.tip.className = `tour-tip banner${this.done ? ' done' : ''}`;
      this.tip.style.left = ''; this.tip.style.top = '';
      return;
    }
    if (!this.tip.classList.contains('spot')) this.tip.className = `tour-tip spot${this.done ? ' done' : ''}`;
    const w = this.tip.offsetWidth || 310, ht = this.tip.offsetHeight || 150, gap = 12;
    const left = Math.max(12, Math.min(innerWidth - w - 12, rect.left + rect.width / 2 - w / 2));
    let top = rect.bottom + pad + gap;
    if (top + ht > innerHeight - 12) top = rect.top - pad - gap - ht;
    if (top < 12) top = Math.max(12, Math.min(innerHeight - ht - 12, 12));
    this.tip.style.left = `${left}px`; this.tip.style.top = `${top}px`;
  }
}
