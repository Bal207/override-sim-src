// The guided tour of the simulator. Short lessons with clear pictures and buttons into each place.
import { h, icon, iconButton, type Kid } from './dom.ts';
import './tutorial.css';

export interface TutorialHost {
  /** Starts free practice with the built-in controls. */
  practice(): void;
  /** Goes to the Set up page, ready for a 1 v 1 match. */
  setup(): void;
  /** Opens the Controls window. */
  controls(): void;
  routines(): void;
  robots(): void;
}

interface Lesson { id: string; name: string; title: string; about: string; body: Kid }

const p = (...c: Kid[]) => h('p', {}, ...c);
const lead = (...c: Kid[]) => h('p', { class: 'tut-lead' }, ...c);
/** A key cap that lights up when the user presses that key. */
const cap = (label: string, ...codes: string[]) => h('kbd', { class: 'tut-cap', 'data-codes': codes.join(',') }, label);
const caps = (...k: string[]) => h('div', { class: 'tut-keycaps' }, ...k.map(s => cap(s, ...KEYS[s])));
const KEYS: Record<string, string[]> = {
  W: ['KeyW'], A: ['KeyA'], S: ['KeyS'], D: ['KeyD'], Q: ['KeyQ'], E: ['KeyE'], '←': ['ArrowLeft'], '→': ['ArrowRight'],
  Shift: ['ShiftLeft', 'ShiftRight'], V: ['KeyV'], P: ['KeyP'], 'R twice': ['KeyR'], H: ['KeyH'], C: ['KeyC'],
  '↑': ['ArrowUp'], '↓': ['ArrowDown'], I: ['KeyI'], K: ['KeyK'], F: ['KeyF'], G: ['KeyG'], Z: ['KeyZ'], X: ['KeyX'],
  '1': ['Digit1'], '2': ['Digit2'], '3': ['Digit3'], '4': ['Digit4'],
};
const keyRow = (keys: string[], text: string) => h('div', { class: 'tut-keyrow' }, caps(...keys), h('div', {}, text));
const cards = (...l: [string, string][]) => h('div', { class: 'tut-cards' }, ...l.map(([t, b]) => h('div', { class: 'tut-card' }, h('b', {}, t), h('span', {}, b))));
const note = (title: string, ...c: Kid[]) => h('aside', { class: 'tut-note' }, h('b', {}, title), h('div', {}, ...c));
const action = (label: string, run: () => void, main = false) => h('div', { class: 'btns' }, h('button', { class: main ? 'main' : 'act', onclick: run }, label));
const points = (...l: [string, string, string?][]) => h('div', { class: 'tut-points' }, ...l.map(([n, t, c]) => h('div', { class: `tut-point${c ? ` ${c}` : ''}` }, h('b', {}, n), h('span', {}, t))));
const flow = (...l: [string, string][]) => h('div', { class: `tut-flow n${l.length}` }, ...l.map(([t, b], i) => h('div', { class: 'tut-flow-item' }, h('i', {}, i + 1), h('b', {}, t), h('span', {}, b))));
const parts = (...l: [string[], string, string][]) => h('div', { class: 'tut-parts' }, ...l.map(([k, t, b]) => h('div', { class: 'tut-part' }, caps(...k), h('b', {}, t), h('span', {}, b))));

export class Tutorial {
  private dialog: HTMLDialogElement | null = null;
  private at = 0;
  private lessons: Lesson[] = [];
  private seen = new Set<string>();
  private onDown = (e: KeyboardEvent) => this.light(e.code, true);
  private onUp = (e: KeyboardEvent) => this.light(e.code, false);
  private onBlur = () => this.clear();
  constructor(private host: TutorialHost) {}

  open(at?: number) {
    if (this.dialog) return;
    this.lessons = this.make();
    this.at = Math.max(0, Math.min(this.lessons.length - 1, at ?? this.at));
    this.seen.add(this.lessons[this.at].id);
    const d = this.dialog = h('dialog', { class: 'tutorial', 'aria-label': 'Tutorial' }) as HTMLDialogElement;
    d.addEventListener('close', () => this.detach());
    d.addEventListener('click', e => { if (e.target === d) this.close(); });
    document.body.append(d);
    addEventListener('keydown', this.onDown);
    addEventListener('keyup', this.onUp);
    addEventListener('blur', this.onBlur);
    this.render();
    d.showModal();
    this.focus('.tut-foot .main');
  }

  close() { this.dialog?.close(); }

  private detach() {
    if (!this.dialog) return;
    removeEventListener('keydown', this.onDown);
    removeEventListener('keyup', this.onUp);
    removeEventListener('blur', this.onBlur);
    this.dialog.remove();
    this.dialog = null;
  }

  private focus(sel: string) { this.dialog?.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true }); }

  private light(code: string, on: boolean) {
    this.dialog?.querySelectorAll<HTMLElement>('.tut-cap').forEach(el => {
      if ((el.dataset.codes ?? '').split(',').includes(code)) el.classList.toggle('on', on);
    });
  }

  private clear() { this.dialog?.querySelectorAll('.tut-cap.on').forEach(el => el.classList.remove('on')); }

  /** Goes to a lesson. `to` keeps the keyboard on the lesson list or on the Next button. */
  private go(at: number, to: 'nav' | 'next' = 'next') {
    this.at = Math.max(0, Math.min(this.lessons.length - 1, at));
    this.seen.add(this.lessons[this.at].id);
    this.render();
    this.dialog?.querySelector('.tut-body')?.scrollTo(0, 0);
    this.focus(to === 'nav' ? `.tut-lesson[data-id="${this.lessons[this.at].id}"]` : '.tut-foot .main');
  }

  private render() {
    const d = this.dialog; if (!d) return;
    const l = this.lessons[this.at], n = this.lessons.length, last = this.at === n - 1;
    const nav = h('nav', { class: 'tut-nav', 'aria-label': 'Lessons' },
      h('div', { class: 'tut-brand' }, h('b', {}, 'How to play'), h('span', {}, '7 short lessons')),
      h('div', { class: 'tut-lessons' }, ...this.lessons.map((x, i) => {
        const done = i !== this.at && this.seen.has(x.id);
        return h('button', { class: `tut-lesson${done ? ' done' : ''}`, 'data-id': x.id, 'aria-current': i === this.at ? 'step' : undefined, onclick: () => this.go(i, 'nav') }, h('i', {}, done ? '✓' : i + 1), h('span', {}, x.name));
      })),
      h('div', { class: 'tut-progress' }, h('span', {}, `${this.at + 1} of ${n}`), h('div', { class: 'tut-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${((this.at + 1) / n) * 100}%` }))));
    const foot = h('div', { class: 'tut-foot' },
      !last && h('button', { class: 'text tut-skip', onclick: () => this.close() }, 'Skip'),
      h('span', { class: 'tut-count' }, last ? 'Ready to drive.' : ''),
      h('button', { class: 'act', disabled: this.at === 0, onclick: () => this.go(this.at - 1, 'next') }, 'Back'),
      last
        ? h('button', { class: 'main', onclick: () => this.close() }, 'Finish')
        : h('button', { class: 'main', onclick: () => this.go(this.at + 1, 'next') }, 'Next', icon('arrow')));
    d.replaceChildren(h('div', { class: 'tut' }, nav, h('div', { class: 'tut-main' },
      h('div', { class: 'tut-head' }, h('div', {}, h('h2', {}, l.title), h('p', {}, l.about)), iconButton('close', 'Close tutorial', () => this.close())),
      h('div', { class: 'tut-body', 'data-lesson': l.id }, l.body), foot)));
  }

  private make(): Lesson[] {
    const H = this.host, close = (f: () => void) => () => { this.close(); f(); };
    return [
      {
        id: 'welcome', name: 'Welcome', title: 'This is BSIM', about: 'Drive robots. Score points. Test code.',
        body: [
          cards(
            ['Play', '1 v 1, 2 v 2, Practice or Skills.'],
            ['Routines', 'Click the field. The robot drives itself.'],
            ['Robots', 'Wheels, lift, claw and sensors.'],
            ['Code', 'Run your PROS project on the simulator.'],
          ),
          h('div', { class: 'tut-games' }, h('span', {}, 'Games'), ...['Override', 'Push Back', 'High Stakes'].map(g => h('b', {}, g)), h('small', {}, 'Pick one on Home.')),
          note('How this tour works', 'Use Next, or pick a lesson on the left. Start free practice from any driving lesson.'),
        ],
      },
      {
        id: 'drive', name: 'Drive', title: 'Driving', about: 'Keys, sticks and cameras.',
        body: [
          lead('W A S D to drive. Q and E to turn.'),
          h('div', { class: 'tut-keytable' },
            keyRow(['W', 'A', 'S', 'D'], 'Drive. Tank robots turn with A and D.'),
            keyRow(['Q', 'E', '←', '→'], 'Turn left and right.'),
            keyRow(['Shift'], 'Go slow.'),
            keyRow(['V'], 'Change the camera.'),
            keyRow(['P', 'R twice'], 'Pause. Reset the field.'),
            keyRow(['H'], 'Show or hide the key list.'),
            keyRow(['C', '↑', '↓', 'I', 'K'], 'Claw and lift, on robots that have them.'),
          ),
          cards(
            ['Easy driving', 'Smooth start and turns. Holds straight.'],
            ['Direct driving', 'Raw sticks. No easing or heading hold.'],
          ),
          p('The key list stays in the bottom right corner all match. It shows only your robot’s actions. On strafing robots, W follows the camera, or the robot’s front in Chase and Robot. The key list says which.'),
          action('Open Controls', close(H.controls)),
        ],
      },
      {
        id: 'score', name: 'Score', title: 'Scoring in Override', about: 'Pins, cups, toggles and the Midfield.',

        body: [
          lead('Put pins and cups in goals. Own goals. Park in the Midfield.'),
          points(['5', 'each red or blue half', 'red'], ['10', 'each yellow half, for the goal owner', 'yellow'], ['8', 'each robot in the Midfield at the end'], ['12', 'autonomous bonus']),
          cards(
            ['Toggles', 'Turn a wall toggle to your colour to own its goal.'],
            ['Cups', 'A cup hides the half under it.'],
            ['Midfield', 'The side with most robots there owns the middle goal.'],
            ['Autonomous Win Point', '6 halves, 2 goals, off the walls, no broken rule.'],
          ),
          note('Match clock', '15 seconds of autonomous, then 1:45 of driver control. The strip under the field shows the score live.'),
          p('Push Back and High Stakes have their own fields and scoring. Each has a short guide on the Set up page.'),
          action('Go to Set up', close(H.setup)),
        ],
      },
      {
        id: 'play', name: 'Play', title: 'Start a match', about: 'Three steps on the Set up page.',
        body: [
          flow(['Pick a mode', '1 v 1, 2 v 2, Free practice or Skills.'], ['Pick robot and level', 'Choose the computer level too.'], ['Press Start', 'Autonomous runs first, then driver control.']),
          cards(
            ['Start position', 'Drag your robot on the map.'],
            ['Autonomous', 'Skip, computer, your routine, or stand still.'],
            ['Under the field', 'Pause, Reset and Speed.'],
            ['After the match', 'Result card, Watch replay, save a file or video.'],
          ),
          note('Free practice', 'No clock. Turn on Clear floor to drive without goals or pieces.'),
          action('Start free practice', close(H.practice), true),
        ],
      },
      {
        id: 'robot', name: 'Robot', title: 'Your robot’s parts', about: 'Only the parts on your robot show keys.',
        body: [
          parts(
            [['↑', '↓', 'I', 'K'], 'Lift', 'Raise and lower.'],
            [['C'], 'Claw', 'Opens and closes.'],
            [['F', 'G'], 'Wrist', 'Flip 180° or turn to 90°.'],
            [['Z', 'X'], 'Roller', 'Turn a toggle one face.'],
            [['1', '2'], 'Loaders', 'Load lower or upper. Hold 3 or 4 to raise.'],
            [['H'], 'Key list', 'Every action your robot has.'],
          ),
          p('The key list shows every action your robot has. Gripping parts close by themselves on a piece.'),
          p('On the Robots page you can change wheels, motors, lift, scoring parts and sensors. Check the problems list before you play.'),
          action('Open Robots', close(H.robots)),
        ],
      },
      {
        id: 'routines', name: 'Routines', title: 'Autonomous routines', about: 'Teach the robot to score by itself.',
        body: [
          flow(['Click the field', 'Add a drive path.'], ['Click a piece', 'Add pick up, score, lift or turn.'], ['Press Run routine', 'Watch it on the real physics.']),
          cards(
            ['Timeline', 'See each step, its time and the score.'],
            ['Try values', 'Tune a number over several runs.'],
            ['Compare', 'Points, time and rules side by side.'],
            ['Test reliability', 'Many runs with small placement errors.'],
            ['Export', 'Write code for common PROS templates.'],
            ['Import', 'Read routine files, backups and paths.'],
          ),
          p('To use a routine in a match, pick Run your routine under Autonomous on the Set up page.'),
          action('Open Routines', close(H.routines)),
        ],
      },
      {
        id: 'code', name: 'Code', title: 'Code and data', about: 'Run real code. See every number.',
        body: [
          cards(
            ['Code', 'Pick a PROS project, build and run it. See the Brain screen and Output.'],
            ['Data', 'Live motors, sensors and battery. Copy as CSV.'],
            ['Multiplayer', 'Play with friends in a room, or join the queue.'],
            ['Replays', 'Keep, save, open or record a video of a match.'],
          ),
          p('Settings holds picture quality, sound, controls and backups. Sign in to keep robots and routines and join the Skills leaderboards.'),
          note('Ready to drive?', 'Start free practice. W A S D drive, Q and E turn, Shift goes slow, H hides the key list.'),
          action('Start free practice', close(H.practice), true),
        ],
      },
    ];
  }
}
