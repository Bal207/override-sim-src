// The window where the user chooses what each key, button and stick does.
import { BTN } from '../core/session.ts';
import { holonomic, type RobotConfig } from '../core/robot.ts';
import { check, h, icon, iconButton, row, select, svg } from './dom.ts';
import { STICKS, VIEWS, bind, clashes, defaultSteer, exportProfile, fits, freeName, handOver, importProfile, inputLabel, inputsOf, isDefault, jobs, keyAllowed, moved, newProfile, profileOf, setInputs, unbind, usualSteer, wayOf, type Brand, type Button, type Controls, type Device, type Input, type Job, type Mode, type RawPad, type Steer, type Stick, type Style, type Target, type View } from './controls.ts';
import { brain, gamepads, livePad, mute, source } from './input.ts';

export interface ControlsHost {
  controls(): Controls; robot(): RobotConfig; /** the robot runs the user's own code */ code(): boolean; /** the camera view in use */ view(): View; changed(): void;
  /** Called when the window opens. What it returns is called when it closes. */ opened(): () => void; closed(): void;
}
const DEVICES: [Device, string][] = [['keys', 'Keyboard'], ['pad', 'Gamepad'], ['vex', 'V5 controller']];
const STYLES: Record<Style, [string, string]> = { split: ['Two sticks', 'Split arcade: the left stick drives, the right stick turns.'], arcade: ['Arcade', 'One stick: the left stick drives forward and turns. On robots that can drive sideways, the right stick strafes.'], curvature: ['Curvature', 'The left stick drives forward and turns. Turns are gentler when you drive slowly, and turn in place when stopped. On robots that can drive sideways, the right stick strafes.'], tank: ['Tank', 'Each stick drives its own side of the robot.'] };
const SMALL: Partial<Record<Button, string>> = { UP: '▲', DOWN: '▼', LEFT: '◀', RIGHT: '▶' };
/** Place of every part of the drawing: x, y, width, height. */
const PLACES: Record<Button, [number, number, number, number]> = { L1: [44, 6, 74, 19], L2: [44, 28, 74, 15], R1: [242, 6, 74, 19], R2: [242, 28, 74, 15], UP: [124, 139, 22, 22], DOWN: [124, 183, 22, 22], LEFT: [102, 161, 22, 22], RIGHT: [146, 161, 22, 22], X: [214, 139, 22, 22], B: [214, 183, 22, 22], Y: [192, 161, 22, 22], A: [236, 161, 22, 22] };

export class ControlsPanel {
  private box: HTMLDialogElement | null = null; private body = h('div', { class: 'dialog-body binder' }); private dev: Device = 'keys'; private mode: Mode = 'builtin';
  private wait: { t: Target; at: number; rest: RawPad | null } | null = null; private ask: { t: Target; input: Input; old: Input | null } | null = null; private note: { text: string; bad?: boolean; undo?: string } | null = null;
  private art = new Map<string, SVGElement>(); private seen = ''; private loop = 0;
  constructor(private host: ControlsHost) {}
  private get c() { return this.host.controls(); }
  private get p() { return profileOf(this.c); }
  private brand(): Brand { return source()?.brand ?? 'xbox'; }
  private label(i: Input) { return inputLabel(this.dev, i, this.brand()); }

  open() {
    if (this.box) return; const s = source(); this.dev = s?.dev ?? 'keys'; this.mode = this.host.code() ? 'code' : 'builtin'; this.wait = this.ask = this.note = null; const after = this.host.opened(); mute(true);
    const key = (e: KeyboardEvent) => this.key(e), box = this.box = h('dialog', { 'aria-label': 'Controls', class: 'wide' }, h('div', { class: 'dialog-head' }, h('h2', {}, 'Controls'), iconButton('close', 'Close', () => box.close())), this.body, h('div', { class: 'dialog-foot' }, h('button', { class: 'main', onclick: () => box.close() }, 'Done')));
    addEventListener('keydown', key, true); box.addEventListener('cancel', e => { if (this.wait) { e.preventDefault(); this.stop(); } });
    box.addEventListener('close', () => { removeEventListener('keydown', key, true); cancelAnimationFrame(this.loop); mute(false); box.remove(); this.box = null; this.wait = null; after(); this.host.closed(); });
    document.body.append(box); this.draw(); box.showModal(); const f = () => { this.live(); this.loop = requestAnimationFrame(f); }; f();
  }
  private save() { this.host.changed(); this.draw(); }
  private stop() { this.wait = null; this.draw(); }

  // ---------- waiting for a key, button or stick ----------
  private listen(t: Target, at: number) { const s = source(); if (this.dev !== 'keys' && s?.dev !== this.dev) { this.note = { text: `Connect a ${this.dev === 'vex' ? 'V5 controller' : 'gamepad'} first.`, bad: true }; this.draw(); return; } this.ask = null; this.note = null; this.wait = { t, at, rest: this.dev === 'keys' ? null : { axes: [...s!.raw.axes], buttons: [...s!.raw.buttons] } }; this.draw(); }
  private key(e: KeyboardEvent) {
    if (!this.wait) return; e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat) return; if (e.code === 'Escape') { this.stop(); return; } if (this.dev !== 'keys') return;
    if (!keyAllowed(e.code)) { this.note = { text: 'That key is needed by the browser. Choose another one.', bad: true }; this.draw(); return; } this.take(e.code);
  }
  private take(input: Input) {
    const w = this.wait!; this.wait = null; this.note = null; const old = bind(this.p, this.dev, this.mode, w.t, w.at, input); this.ask = { t: w.t, input, old }; this.save();
  }
  private live() {
    const s = source(), p = livePad(); if (this.wait && this.dev !== 'keys') { if (s?.dev !== this.dev) { this.wait = null; this.note = { text: 'The controller was disconnected.', bad: true }; this.draw(); } else { const i = moved(s.raw, this.wait.rest!, (STICKS as string[]).includes(this.wait.t)); if (i) this.take(i); } }
    for (const b of Object.keys(PLACES) as Button[]) this.art.get(b)?.classList.toggle('on', !!(p.buttons & BTN[b])); const put = (k: string, x: number, y: number) => { const e = this.art.get(k); if (!e) return; const [a, b] = [x / 127 * 13, -y / 127 * 13]; e.setAttribute('transform', `translate(${a.toFixed(1)} ${b.toFixed(1)})`); e.classList.toggle('on', Math.hypot(a, b) > 1); }; put('L', p.axes[0], p.axes[1]); put('R', p.axes[2], p.axes[3]);
    const now = JSON.stringify([s?.id, gamepads(), brain.state, brain.error, brain.heard, brain.state === 'on' && brain.quiet > 3000]); if (now !== this.seen) { const first = !this.seen; this.seen = now; if (!first) this.draw(); }
  }

  // ---------- the page ----------
  private draw() {
    const focus = (document.activeElement as HTMLElement | null)?.dataset?.f, list = this.body.querySelector('.binds'), top = list?.scrollTop ?? 0, y = this.body.scrollTop;
    this.body.replaceChildren(h('div', { class: 'binder-left' }, this.top(), this.picture(), this.device(), this.dev !== 'keys' && this.sticks(this.dev), this.steer(), this.profiles()), this.list());
    const l = this.body.querySelector('.binds'); if (l) l.scrollTop = top; this.body.scrollTop = y; if (focus) this.body.querySelector<HTMLElement>(`[data-f="${focus}"]`)?.focus({ preventScroll: true });
  }
  private top() {
    return [h('div', { class: 'seg fill', role: 'group', 'aria-label': 'Device' }, DEVICES.map(([d, t]) => h('button', { 'data-f': `d-${d}`, 'aria-pressed': String(this.dev === d), onclick: () => { this.dev = d; this.wait = this.ask = this.note = null; this.draw(); } }, t))),
      row('Driving', h('div', { class: 'seg', role: 'group', 'aria-label': 'Driving' }, ([['easy', 'Easy'], ['direct', 'Direct']] as const).map(([v, t]) => h('button', { 'data-f': `dr-${v}`, 'aria-pressed': String(this.c.driving === v), onclick: () => { this.c.driving = v; this.save(); } }, t)))),
      !import.meta.env.PROD && row('For', select(this.mode, [['builtin', 'Built-in controls'], ['code', 'My PROS code']], v => { this.mode = v; this.wait = this.ask = null; this.draw(); }, 'Controls for')),
      this.note && h('div', { class: `notice${this.note.bad ? ' bad' : ''}`, role: 'status' }, h('p', {}, this.note.text), this.note.undo && h('button', { class: 'act', onclick: () => { const c = this.c, u = JSON.parse(this.note!.undo!) as Controls; c.profiles = u.profiles; c.current = u.current; this.note = null; this.save(); } }, 'Undo'))];
  }
  /** A V5 controller that shows what the robot receives. */
  private picture() {
    this.art.clear(); const part = (k: string, name: string, t: Target, ...kids: SVGElement[]) => { const e = svg('g', { class: 'part', onclick: () => { this.box!.querySelector(`[data-t="${t}"]`)?.scrollIntoView({ block: 'center' }); if (this.dev === 'keys' && (STICKS as string[]).includes(t)) return; this.listen(t, 0); } }, svg('title', {}, name), kids); return e; };
    const stick = (k: 'L' | 'R', x: number) => { const cap = svg('circle', { cx: x, cy: 92, r: 17, class: 'cap' }); this.art.set(k, cap); return part(k, k === 'L' ? 'Left stick' : 'Right stick', `${k}Y` as Stick, svg('circle', { cx: x, cy: 92, r: 31, class: 'well' }), cap); };
    const does = new Map(jobs(this.host.robot(), 'pad', this.mode, false).map(j => [j.t, j.name]));
    return svg('svg', { viewBox: '0 0 360 226', class: 'v5pad', role: 'img', 'aria-label': 'V5 controller. Lit parts are what the robot receives now.' },
      svg('path', { class: 'shell', d: 'M62 38H298C326 38 340 58 345 92L356 176C360 206 344 220 326 218 306 216 300 196 290 180 284 171 276 212 262 212H98C84 212 76 171 70 180 60 196 54 216 34 218 16 220 0 206 4 176L15 92C20 58 34 38 62 38Z' }), svg('rect', { x: 136, y: 58, width: 88, height: 52, rx: 4, class: 'glass' }),
      (Object.keys(PLACES) as Button[]).map(b => { const [x, y, w, hh] = PLACES[b], r = svg('rect', { x, y, width: w, height: hh, rx: 5 }); const e = part(b, `${b}: ${does.get(b) ?? ''}`, b, r, svg('text', { x: x + w / 2, y: y + hh / 2 + 4 }, SMALL[b] ?? b)); this.art.set(b, e); return e; }), stick('L', 78), stick('R', 282));
  }
  private device() {
    const s = source(), l = gamepads(); if (this.dev === 'keys') return h('p', {}, 'Click a key in the list, then press the new one. Escape cancels.');
    const hidden = typeof navigator.getGamepads !== 'function' && h('div', { class: 'notice warn' }, h('p', {}, 'The browser hides gamepads from pages without https. The keyboard still works.')); if (hidden && !s) return hidden;
    if (this.dev === 'pad') { if (s?.dev !== 'pad') return h('p', {}, s ? 'The V5 controller is in use now. Unplug it to use a gamepad.' : 'Plug in or pair a gamepad, then press any of its buttons.'); return [l.length > 1 && row('Use', select(l.some(g => g.id === s.id) ? s.id : l[0].id, l.map(g => [g.id, g.name] as [string, string]), v => { this.c.use = v; this.save(); }, 'Gamepad')), h('p', { class: 'on-now' }, h('span', { class: 'tag ok' }, 'Connected'), ` ${s.name}`), s.brand === 'plain' && h('p', {}, 'The browser does not know this gamepad’s layout. If a button is wrong, click it in the list and press the right one.')]; }
    const here = s?.dev === 'vex', busy = brain.state !== 'off', silent = brain.state === 'on' && brain.quiet > 3000;
    return [here && !(s.brain && silent) ? h('p', { class: 'on-now' }, h('span', { class: 'tag ok' }, 'Connected'), ` ${s.name}`) : null,
      !busy && !here && h('ol', { class: 'steps-how' }, h('li', {}, 'Switch the controller off.'), h('li', {}, 'Plug it into this computer with a USB cable.'), h('li', {}, 'Press any button on it except Power. Leave it off.')),
      l.length > 1 && !busy && row('Use', select(s?.id ?? l[0].id, l.map(g => [g.id, g.name] as [string, string]), v => { this.c.use = v; this.save(); }, 'Gamepad')),
      h('p', { class: 'fine' }, 'If a button or stick is wrong, click it in the list and press or move the right one.'),
      h('details', { open: busy || !!brain.error }, h('summary', {}, 'Connect through a V5 Brain instead'), h('p', {}, 'If USB does not work: put the program from examples/v5-controller-usb on a Brain, pair the controller with it, and plug the Brain into this computer. The page never sends anything to the Brain.'),
        silent && h('div', { class: 'notice warn' }, h('p', {}, brain.heard ? 'The Brain went silent. Is the program still running? The sticks read as centred.' : 'Nothing readable from the Brain yet. Start the program on it. If it is running, disconnect and choose the other port in the list.')), brain.error && h('div', { class: 'notice bad' }, h('p', {}, brain.error)),
        brain.supported ? h('button', { class: 'act', 'data-f': 'brain', disabled: brain.state === 'opening', onclick: () => void (busy ? brain.disconnect() : brain.connect()) }, busy ? 'Disconnect the Brain' : 'Choose the Brain’s port') : h('p', {}, 'This browser cannot read a Brain. Use Chrome or Edge on a computer.'))];
  }
  private sticks(d: 'pad' | 'vex') {
    const s = this.p.sticks[d], slide = (key: 'dead' | 'curve' | 'drive' | 'turn', name: string, min: number, max: number) => { const out = h('output', {}, `${Math.round(s[key] * 100)} %`); return row(name, h('input', { type: 'range', min, max, step: 1, value: String(Math.round(s[key] * 100)), 'aria-label': name, 'data-f': `s-${key}`, oninput: (e: Event) => { s[key] = +(e.target as HTMLInputElement).value / 100; out.textContent = `${Math.round(s[key] * 100)} %`; this.host.changed(); } }), out); };
    const built = this.mode === 'builtin'; return h('section', { class: 'stick-set' }, h('h3', {}, 'Sticks'), built && [h('div', { class: 'seg fill', role: 'group', 'aria-label': 'Drive style' }, (Object.keys(STYLES) as Style[]).map(k => h('button', { 'data-f': `y-${k}`, 'aria-pressed': String(s.style === k), onclick: () => { s.style = k; this.save(); } }, STYLES[k][0]))), h('p', {}, STYLES[s.style][1])],
      slide('dead', 'Dead zone', 0, 40), slide('curve', 'Curve', 0, 100), h('p', { class: 'fine' }, 'More curve makes small movements gentler.'), built && [slide('drive', 'Drive speed', 20, 150), slide('turn', 'Turn speed', 20, 150)],
      check(s.swap, 'Swap the left and right stick', v => { s.swap = v; this.save(); }), h('div', { class: 'inverts', role: 'group', 'aria-label': 'Turn round' }, h('span', { class: 'lab' }, 'Turn round'), (([['LX', 'Left ↔'], ['LY', 'Left ↕'], ['RX', 'Right ↔'], ['RY', 'Right ↕']] as [Stick, string][]).map(([k, t]) => h('button', { class: 'tag', 'data-f': `i-${k}`, 'aria-pressed': String(s.invert[k]), onclick: () => { s.invert[k] = !s.invert[k]; this.save(); } }, t)))));
  }
  /** What forward means in each camera view. Tanks always drive by their own front. */
  private steer() {
    if (this.mode !== 'builtin' || !holonomic(this.host.robot())) return null; const c = this.c, now = this.host.view(), ways: [Steer, string][] = [['field', 'Field-centric'], ['robot', 'Robot-relative']];
    return h('section', { class: 'steer-set' }, h('h3', {}, 'Driving direction in each view'), h('p', { class: 'fine' }, 'Field-centric: forward stays the same way on the field. Robot-relative: forward is the robot’s front. Applies to every device and profile.'),
      VIEWS.map(([v, name]) => h('div', { class: 'row' }, h('span', { class: 'lab' }, name, v === now && h('span', { class: 'tag' }, 'Now')), h('div', { class: 'ctl' }, h('div', { class: 'seg fill', role: 'group', 'aria-label': `Driving direction in the ${name} view` }, ways.map(([s, t]) => h('button', { 'data-f': `w-${v}-${s}`, title: `Forward is ${wayOf(v, s)}`, 'aria-pressed': String(c.steer[v] === s), onclick: () => { c.steer[v] = s; this.save(); } }, t)))))),
      h('div', { class: 'btns' }, h('button', { class: 'act', 'data-f': 'w-reset', disabled: usualSteer(c), onclick: () => { c.steer = defaultSteer(); this.save(); this.body.querySelector<HTMLElement>('[data-f=w-driver-field]')?.focus(); } }, 'Back to the defaults')));
  }
  private profiles() {
    const c = this.c, p = this.p, keep = () => JSON.stringify({ profiles: c.profiles, current: c.current });
    return h('section', { class: 'profile-set' }, h('h3', {}, 'Profile'), row('Use', select(String(c.current), c.profiles.map((q, i) => [String(i), q.name] as [string, string]), v => { c.current = +v; this.ask = this.wait = null; this.save(); }, 'Profile')),
      row('Name', h('input', { type: 'text', value: p.name, maxlength: 30, 'aria-label': 'Profile name', onchange: (e: Event) => { const v = (e.target as HTMLInputElement).value.trim(); if (v && v !== p.name) p.name = freeName(c, v); this.save(); } })),
      h('div', { class: 'btns' }, h('button', { class: 'act', disabled: c.profiles.length >= 20, onclick: () => { c.profiles.push({ ...structuredClone(p), name: freeName(c, p.name) }); c.current = c.profiles.length - 1; this.note = { text: `Made ${this.p.name}, a copy.` }; this.save(); } }, 'Copy'),
        h('button', { class: 'act', disabled: c.profiles.length < 2, onclick: () => { const undo = keep(); c.profiles.splice(c.current, 1); c.current = 0; this.note = { text: `Deleted ${p.name}.`, undo }; this.save(); } }, 'Delete'),
        h('button', { class: 'act', onclick: () => { const undo = keep(), q = newProfile(p.name); p.binds = q.binds; p.sticks = q.sticks; this.ask = this.wait = null; this.note = { text: 'Everything in this profile is back to the defaults.', undo }; this.save(); } }, 'Reset to defaults'),
        h('button', { class: 'act', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([exportProfile(p)], { type: 'application/json' })), download: `${p.name.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'controls'}-controls.json` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } }, 'Save to a file'),
        h('button', { class: 'act', onclick: () => { const i = h('input', { type: 'file', accept: '.json' }); i.onchange = async () => { const f = i.files?.[0]; if (f && this.box) this.load(await f.text()); }; i.click(); } }, 'Load a file')));
  }
  /** Adds a profile from the text of a file. */
  private load(text: string) { const c = this.c, q = c.profiles.length < 20 ? importProfile(text) : null, undo = JSON.stringify({ profiles: c.profiles, current: c.current }); if (!q) { this.note = { text: c.profiles.length < 20 ? 'That file has no controls in it.' : 'There are already 20 profiles. Delete one first.', bad: true }; this.draw(); return; } q.name = freeName(c, q.name); c.profiles.push(q); c.current = c.profiles.length - 1; this.ask = this.wait = null; this.note = { text: `Loaded ${q.name}.`, undo }; this.save(); }
  private list() {
    const p = this.p, d = this.dev, m = this.mode, all = jobs(this.host.robot(), d, m, !holonomic(this.host.robot())), busy = all.filter(j => !j.spare), bad = clashes(p, d, m, busy.map(j => j.t)), name = (t: Target) => all.find(j => j.t === t)?.name ?? t;
    const line = (j: Job) => {
      const l = inputsOf(p, d, m, j.t), w = this.wait?.t === j.t ? this.wait : null, stick = (STICKS as string[]).includes(j.t), hits = bad.get(j.t) ?? [], ask = this.ask?.t === j.t && hits.some(x => x.input === this.ask!.input) ? this.ask : null, say = stick ? (j.t.endsWith('X') ? 'Push it right' : 'Push it up') : d === 'keys' ? 'Press a key' : 'Press a button';
      const cap = (i: Input | null, at: number) => h('button', { class: `keycap${w?.at === at ? ' listening' : i === null ? ' none' : hits.some(x => x.input === i) ? ' twice' : ''}`, 'data-f': `${j.t}-${at}`, 'aria-label': i === null ? `${j.name}: add` : `${j.name}: ${this.label(i)}. Change`, onclick: () => (w?.at === at ? this.stop() : this.listen(j.t, at)) }, w?.at === at ? say : i === null ? (l.length ? icon('plus') : 'Not set') : this.label(i));
      const others = [...new Set(hits.map(x => x.other))];
      return [h('div', { class: `bind${hits.length ? ' clash' : ''}`, 'data-t': j.t }, h('b', {}, j.name), h('span', { class: 'caps' }, l.map((i, k) => cap(i, k)), l.length < 4 && !(stick && l.length) && cap(null, l.length)), h('span', { class: 'bind-end' }, !isDefault(p, d, m, j.t) && iconButton('undo', `${j.name}: back to the default`, () => { setInputs(p, d, m, j.t, []); delete p.binds[d][m][j.t]; this.ask = null; this.save(); }), l.length > 0 && iconButton('close', `${j.name}: clear`, () => { setInputs(p, d, m, j.t, []); this.ask = null; this.save(); }))),
        others.map(o => { const same = hits.filter(x => x.other === o), i = ask && same.some(x => x.input === ask.input) ? ask.input : same[0].input; return h('div', { class: 'notice warn clash-note', role: 'status' }, h('p', {}, `${this.label(i)} also does: ${name(o)}.`), h('div', { class: 'btns' }, ask?.old && fits(d, o, ask.old) && h('button', { class: 'act', onclick: () => { handOver(p, d, m, o, i, ask.old); this.ask = null; this.save(); } }, `Swap, that gets ${this.label(ask.old)}`), h('button', { class: 'act', onclick: () => { handOver(p, d, m, o, i, null); this.ask = null; this.save(); } }, 'Use it only here'), !ask && h('button', { class: 'act', onclick: () => { unbind(p, d, m, j.t, i); this.save(); } }, 'Remove it here'))); })];
    };
    const groups: [Job['group'], string][] = [['Drive', d === 'keys' ? (m === 'code' ? 'Sticks' : 'Drive') : 'Sticks'], ['Robot', 'Robot'], ['Buttons', m === 'code' ? 'Buttons' : 'Spare buttons'], ['Match', 'Match'], ['Drive with buttons', 'Drive with buttons']], n = bad.size;
    return h('div', { class: 'binds' }, n > 0 && h('p', { class: 'bad' }, 'Some inputs do two things. They are marked below.'), groups.map(([g, title]) => { const l = all.filter(j => j.group === g); if (!l.length) return null; const inside = l.map(line); return g === 'Drive with buttons' || (g === 'Buttons' && m === 'builtin') ? h('details', { open: this.openFold.has(g) || l.some(j => j.t === this.wait?.t || bad.has(j.t)), ontoggle: (e: Event) => { if ((e.target as HTMLDetailsElement).open) this.openFold.add(g); else this.openFold.delete(g); } }, h('summary', {}, title), inside) : h('section', {}, h('h3', {}, title), inside); }));
  }
  private openFold = new Set<string>();
}
