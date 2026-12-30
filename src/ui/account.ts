// Who plays here: the profile with its window, and the buttons in the header. Everything in this file and in leaderboard.ts and
// sync.ts only shows when the page has a server (net/cloud.ts).
import { account, cloud, CloudError, cloudUrl, type Account } from '../net/cloud.ts';
import { NAME, PASSWORD, nameKey, nameProblem, TEAM, passKey, type Class, type Game, type Kind } from '../../cloud/src/rules.ts';
import { gameOf } from '../games/index.ts';
import { h, svg, type Kid } from './dom.ts';
import { dialog } from './exchange.ts';
import { Boards, type BoardHost } from './leaderboard.ts';
import { Sync, type SyncHost, when } from './sync.ts';

export interface Best { id: number; game: Game; kind: Kind; class: Class; score: number; robot: string; at: number; /** null: beyond place 200 */ place: number | null }
export interface Played { id: string; red: number; blue: number; rated: number; at: number; side: 'red' | 'blue'; change: number; against: string | null }
export interface Profile { name: string; team: string; rating: number; won: number; lost: number; tied: number; made: number; bests: Best[]; matches: Played[]; /** the profile has a password: "Set a password" or "Change password" */ pass: boolean }
export const KINDS: Record<Kind, string> = { driver: 'Driving', auton: 'Autonomous' }, CLASSES: Record<Class, string> = { open: 'All robots', drift: 'Drift tanks' };
export const day = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
export const nth = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
export const says = (e: unknown) => (e instanceof CloudError ? e.message : 'Something went wrong. Try again.');
const mark = (d: string) => svg('svg', { viewBox: '0 0 16 16', class: 'ico', 'aria-hidden': 'true' }, svg('path', { d }));
const PERSON = 'M8 8a2.8 2.8 0 1 0 0-5.6A2.8 2.8 0 0 0 8 8M2.8 13.8c.5-2.6 2.6-3.8 5.2-3.8s4.7 1.2 5.2 3.8', TROPHY = 'M5 2.5h6v4.2a3 3 0 0 1-6 0zM5 3.8H2.6c0 2.3.9 3.4 2.6 3.6M11 3.8h2.4c0 2.3-.9 3.4-2.6 3.6M8 9.8v3.4M5.4 13.5h5.2';
export const signedIn = () => !!cloudUrl() && !!account.get();

// ---------- pieces of the windows ----------
/** Waits, then shows what came, or what went wrong with a button that tries again. */
export async function fill<T>(box: HTMLElement, get: () => Promise<T>, draw: (v: T) => Kid) {
  const mine = {}, state = box as HTMLElement & { turn?: object }; state.turn = mine; box.setAttribute('aria-busy', 'true'); const wait = setTimeout(() => { if (state.turn === mine) box.replaceChildren(h('p', { class: 'fine', role: 'status' }, 'Loading')); }, 250);
  let out: Kid; try { out = draw(await get()); } catch (e) { out = h('div', { class: 'empty', role: 'alert' }, h('p', {}, says(e)), h('button', { class: 'act', onclick: () => void fill(box, get, draw) }, 'Try again')); }
  clearTimeout(wait); if (state.turn !== mine) return; box.removeAttribute('aria-busy'); box.replaceChildren(h('div', {}, out));
}
/** A text field with its name above and a line for what is wrong with it. */
function field(label: string, note: string, props: Record<string, unknown>) {
  const id = `f${Math.random().toString(36).slice(2)}`, hint = h('small', { id }, note), i = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', 'aria-describedby': id, ...props });
  return { i, el: h('label', { class: 'field' }, h('span', {}, label), i, hint), say(t: string | null) { hint.textContent = t ?? note; hint.className = t ? 'bad' : ''; if (t) { i.setAttribute('aria-invalid', 'true'); i.focus(); } else i.removeAttribute('aria-invalid'); return !t; } };
}
/** A form that sends once at a time. `send` throws what went wrong. */
function form(kids: Kid, button: string, send: () => Promise<void> | false, more?: Kid, wrong?: (e: unknown) => boolean) {
  const err = h('p', { class: 'bad', role: 'alert', hidden: true }), go = h('button', { class: 'main', type: 'submit' }, button);
  return h('form', { novalidate: true, onsubmit: async (e: Event) => { e.preventDefault(); if (go.disabled) return; err.hidden = true; const p = send(); if (!p) return; go.disabled = true; try { await p; } catch (x) { if (!wrong?.(x)) { err.textContent = says(x); err.hidden = false; } } go.disabled = false; } }, kids, err, h('div', { class: 'btns' }, go, more));
}
/** A password with a button that shows it. */
function passField(note: string, fresh: boolean) {
  const f = field('Password', note, { type: 'password', autocomplete: fresh ? 'new-password' : 'current-password' }), eye = h('button', { class: 'text', type: 'button', 'aria-pressed': 'false', onclick: () => { const on = f.i.type === 'password'; f.i.type = on ? 'text' : 'password'; eye.setAttribute('aria-pressed', String(on)); eye.textContent = on ? 'Hide password' : 'Show password'; } }, 'Show password');
  return { ...f, el: h('div', { class: 'pass-field' }, f.el, eye), long: () => f.say(f.i.value.length >= PASSWORD.least ? null : `At least ${PASSWORD.least} characters.`), wrong: (e: unknown) => e instanceof CloudError && e.status === 401 && (f.say(e.message), true) };
}
const nameFields = (name = '', team = '', known = false) => {
  const n = field('Username', known ? '' : `${NAME.least} to ${NAME.most} characters. Everybody can see it, so do not use your real name.`, { autocomplete: 'username', value: name, maxlength: NAME.most }), t = field('Team number (optional)', 'Such as 1234A. Everybody can see it.', { value: team, maxlength: 6 });
  return { n, t, el: [n.el, t.el], get: () => ({ name: n.i.value.trim(), team: t.i.value.trim().toUpperCase() }), fine() { const v = this.get(); return n.say(nameProblem(v.name)) && t.say(!v.team || TEAM.test(v.team) ? null : 'A team number looks like 1234A.'); }, taken: (e: unknown) => e instanceof CloudError && e.status === 409 && (n.say(e.message), true) };
};
const saveText = (name: string, text: string) => { const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
/** The code, shown once. The window does not close by accident before it is copied or saved. */
function showCode(code: string, name: string) {
  let safe = false; const out = h('output', { class: 'code' }, code), warn = h('p', { class: 'bad', role: 'alert', hidden: true }, 'Copy the code or save it to a file first. Close again to go on without it.');
  const d = dialog('Your recovery code', [h('p', {}, 'This code signs you in if you ever forget your password. It is shown only once.'), out, h('div', { class: 'btns' },
    h('button', { class: 'main', onclick: (e: Event) => { const b = e.currentTarget as HTMLElement; void navigator.clipboard.writeText(code).then(() => { safe = true; b.textContent = 'Copied'; }, () => { getSelection()?.selectAllChildren(out); b.textContent = 'Press copy now'; safe = true; }); } }, 'Copy'),
    h('button', { class: 'act', onclick: () => { saveText('override-sim-recovery-code.txt', `BSIM\nUsername: ${name}\nRecovery code: ${code}\n`); safe = true; } }, 'Save to a file')),
    h('div', { class: 'notice warn' }, h('p', {}, h('b', {}, 'Keep it somewhere safe.'), ' Without the password and the code the profile is lost: there is no e-mail address to send a new one to.')), warn], () => h('button', { class: 'act', onclick: () => leave() }, 'Done'));
  const leave = () => { if (safe || !warn.hidden) d.close(); else warn.hidden = false; }; d.classList.add('small'); d.addEventListener('cancel', e => { if (!safe && warn.hidden) { e.preventDefault(); warn.hidden = false; } });
  const x = d.querySelector<HTMLElement>('.dialog-head button')!; x.addEventListener('click', e => { if (!safe && warn.hidden) { e.stopImmediatePropagation(); warn.hidden = false; } }, true); d.querySelector<HTMLElement>('.dialog-body button')?.focus(); return d;
}
/** Asks before something that cannot be undone. The button says what it does. */
export function sure(title: string, text: Kid, button: string, act: () => Promise<void>) {
  const err = h('p', { class: 'bad', role: 'alert', hidden: true }), d = dialog(title, [text, err], shut => [h('button', { class: 'act', onclick: shut }, 'Cancel'), h('button', { class: 'act', onclick: async (e: Event) => { const b = e.currentTarget as HTMLButtonElement; b.disabled = true; try { await act(); shut(); } catch (x) { err.textContent = says(x); err.hidden = false; b.disabled = false; } } }, button)]); d.classList.add('small'); d.querySelector<HTMLElement>('.dialog-foot button')?.focus(); return d;
}
const STORED = 'The server keeps your username, team number, scores with their replays, match results, and your saved robots and routines. Your password itself is never sent. It does not ask for an e-mail address or your real name.';

// ---------- the person ----------
export interface PeopleHost extends SyncHost, BoardHost {}
export class People {
  readonly boards: Boards; readonly sync: Sync; private own: { p: Profile; token: string; at: number } | null = null; private win: { d: HTMLDialogElement; box: HTMLElement; title: (t: string) => void } | null = null;
  private button = h('button', { class: 'act who-am-i', onclick: () => this.show() }); private lists = h('button', { class: 'icon', 'aria-label': 'Leaderboards', title: 'Leaderboards', onclick: () => this.boards.show() }, mark(TROPHY));
  constructor(host: PeopleHost, /** the buttons go in front of this one */ before: HTMLElement) {
    this.sync = new Sync(host); this.boards = new Boards(host, this); if (!cloudUrl()) return; before.before(this.lists, this.button); this.draw();
    addEventListener('account', () => { this.draw(); if (!account.get()) this.own = null; }); addEventListener('storage', e => { if (e.key === 'override-sim-account') this.draw(); });
  }
  private draw() { const a = account.get(); this.button.replaceChildren(mark(PERSON), h('span', {}, a ? a.name : 'Sign in')); this.button.setAttribute('aria-label', a ? `Your profile, ${a.name}` : 'Sign in'); this.button.title = a ? 'Your profile' : 'Sign in'; }
  /** The own profile. It is asked for again after a while, or when something changed. */
  async me(fresh = false): Promise<Profile> { const a = account.get(); if (!a) throw new CloudError(401, 'Sign in first.'); if (fresh || !this.own || this.own.token !== a.token || Date.now() - this.own.at > 300_000) this.own = { p: await cloud<Profile>('GET', '/me'), token: a.token, at: Date.now() }; return this.own.p; }
  private window(title: string, small = false) {
    if (this.win?.d.open) { /* a closed one tells so a moment later: do not draw into it */ this.win.d.classList.toggle('small', small); this.win.title(title); return this.win.box; } const box = h('div', { class: 'person' }), d = dialog(title, box, () => []), h2 = d.querySelector('h2')!; d.classList.toggle('small', small); this.win = { d, box, title: t => { h2.textContent = t; d.setAttribute('aria-label', t); } }; this.sync.changed = () => this.saved();
    d.addEventListener('close', () => { if (this.win?.d !== d) return; this.win = null; this.sync.changed = () => {}; }); return box;
  }
  close() { this.win?.d.close(); }
  show() { if (account.get()) this.profile(); else this.enter(); }
  /** New here, or back with the password, or with the recovery code when that is forgotten. */
  private enter(how: 'in' | 'new' | 'code' = 'in', typed = '') {
    const fresh = how === 'new', box = this.window(fresh ? 'Create account' : 'Sign in', true), f = nameFields(typed, '', !fresh), p = passField(fresh ? `At least ${PASSWORD.least} characters.` : '', fresh), c = field('Recovery code', 'Four groups of five letters and numbers.', { maxlength: 40, autocapitalize: 'characters' });
    const to = (go: 'in' | 'new' | 'code') => () => this.enter(go, f.n.i.value), tab = (t: string, on: boolean, go: 'in' | 'new') => h('button', { type: 'button', 'aria-pressed': String(on), onclick: to(go) }, t);
    const back = async (body: () => Promise<Record<string, string>>) => { account.set(await cloud<Account>('POST', '/signin', await body())); this.profile(); }, key = () => passKey(p.i.value, f.get().name);
    const more = (t: string, go: 'in' | 'code') => h('button', { class: 'text', type: 'button', onclick: to(go) }, t);
    box.replaceChildren(h('div', { class: 'seg fill' }, tab('Sign in', !fresh, 'in'), tab('Create account', fresh, 'new')),
      fresh ? form([f.el, p.el], 'Create account', () => (f.fine() && p.long() ? (async () => { const r = await cloud<Account & { code: string }>('POST', '/profile', { ...f.get(), key: await key() }); this.close(); showCode(r.code, r.name); account.set({ token: r.token, name: r.name, team: r.team }); })() : false), null, f.taken)
        : how === 'code' ? form(c.el, 'Sign in', () => (c.say(c.i.value.replace(/[^a-z0-9]/gi, '').length === 20 ? null : 'The code has 20 letters and numbers.') ? back(async () => ({ code: c.i.value })) : false), more('Sign in with a password', 'in'), e => e instanceof CloudError && e.status === 404 && (c.say(e.message), true))
        : form([f.n.el, p.el], 'Sign in', () => (f.fine() && p.say(p.i.value ? null : 'Type your password.') ? back(async () => ({ name: f.get().name, key: await key() })) : false), more('Forgot your password? Use the recovery code', 'code'), p.wrong),
      fresh ? h('p', { class: 'fine' }, STORED) : ''); box.querySelector('input')?.focus();
  }
  private syncLine = h('div', { class: 'sync' });
  private saved() { const s = this.sync.state(); this.syncLine.replaceChildren(h('p', { class: s.bad ? 'bad' : 'fine', role: 'status' }, s.text), s.act ? h('button', { class: 'act', onclick: s.act }, 'Choose') : ''); }
  /** The own profile in the window. */
  profile() {
    const box = this.window(account.get()!.name); void fill(box, () => this.me(true), p => { this.saved(); return [this.facts(p, true), h('h3', {}, 'Saved robots and routines'), this.syncLine, h('h3', {}, 'Profile'),
      h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => this.edit(p) }, 'Edit name and team'), h('button', { class: 'act', onclick: () => this.password(p) }, p.pass ? 'Change password' : 'Set a password'), h('button', { class: 'act', onclick: () => this.code() }, 'New recovery code'), h('button', { class: 'act', onclick: () => this.leave() }, 'Sign out'), h('button', { class: 'act', onclick: () => this.remove(p) }, 'Delete profile')), h('p', { class: 'fine' }, STORED)]; });
  }
  /** Somebody else's, from a leaderboard. */
  other(name: string) {
    if (nameKey(name) === nameKey(account.get()?.name ?? '')) return this.profile(); const box = this.window(name); void fill(box, () => cloud<Profile>('GET', `/players/${encodeURIComponent(name)}`), p => this.facts(p, false));
  }
  private facts(p: Profile, own: boolean): Kid {
    const played = p.won + p.lost + p.tied, end = (m: Played) => { const a = m.side === 'red' ? m.red : m.blue, b = m.side === 'red' ? m.blue : m.red; return [a > b ? 'Won' : a < b ? 'Lost' : 'Tied', a, b] as const; }, err = h('p', { class: 'bad', role: 'alert', hidden: true });
    return [h('p', { class: 'record' }, p.team && h('span', {}, `Team ${p.team}`), played ? [h('b', {}, `Rating ${p.rating}`), h('span', {}, `${p.won} won, ${p.lost} lost, ${p.tied} tied`)] : h('span', {}, 'No rated matches yet')),
      h('h3', {}, 'Best scores'), !p.bests.length ? h('p', { class: 'fine' }, own ? 'None yet. After a Skills run, press Send to the leaderboard.' : 'None yet.')
        : h('div', { class: 'wide-table' }, h('table', {}, h('thead', {}, h('tr', {}, ['Game', 'Skills', 'Among', 'Score', 'Place', 'Date', ''].map(t => (t ? h('th', { scope: 'col', class: t === 'Score' || t === 'Place' ? 'n' : '' }, t) : h('td', {}))))), h('tbody', {}, p.bests.map(b => h('tr', {}, h('td', {}, gameOf(b.game).name), h('td', {}, KINDS[b.kind]), h('td', {}, CLASSES[b.class]), h('td', { class: 'n' }, h('b', {}, b.score)), h('td', { class: 'n' }, b.place && nth(b.place)), h('td', {}, day(b.at)), h('td', { class: 'do' }, h('button', { class: 'act small', 'aria-label': `Watch ${b.score} points in ${gameOf(b.game).name}`, onclick: (e: Event) => void this.boards.watch({ ...b, name: p.name }, e.currentTarget as HTMLButtonElement, err) }, 'Watch'))))))), err,
      h('h3', {}, 'Recent matches'), !p.matches.length ? h('p', { class: 'fine' }, 'None yet.')
        : h('div', { class: 'wide-table' }, h('table', {}, h('thead', {}, h('tr', {}, ['Result', 'Score', 'Against', 'Rating', 'Date'].map(t => h('th', { scope: 'col', class: t === 'Rating' ? 'n' : '' }, t)))), h('tbody', {}, p.matches.map(m => { const [t, a, b] = end(m); return h('tr', {}, h('td', {}, h('b', {}, t)), h('td', {}, `${a} to ${b}`), h('td', {}, m.against ?? 'A deleted profile'), h('td', { class: 'n' }, m.rated ? (m.change > 0 ? `+${m.change}` : String(m.change).replace('-', '−')) : 'Not rated'), h('td', {}, when(m.at))); }))))];
  }
  private edit(p: Profile) {
    const box = this.window('Edit name and team', true), f = nameFields(p.name, p.team), w = passField('Only needed for a new username.', false);
    const save = async () => { const v = f.get(), a = account.get()!, other = p.pass && nameKey(v.name) !== nameKey(p.name); /* the key depends on the name: prove the old one and send the new one */
      const r = await cloud<{ name: string; team: string }>('PUT', '/me', other ? { ...v, check: await passKey(w.i.value, p.name), key: await passKey(w.i.value, v.name) } : v); account.set({ ...a, ...r }); this.profile(); };
    box.replaceChildren(form([f.el, p.pass && w.el], 'Save', () => (f.fine() && (!p.pass || nameKey(f.get().name) === nameKey(p.name) || w.say(w.i.value ? null : 'Type your password.')) ? save() : false), h('button', { class: 'act', type: 'button', onclick: () => this.profile() }, 'Cancel'), e => f.taken(e) || w.wrong(e))); f.n.i.focus();
  }
  private code() { sure('New recovery code', h('p', {}, 'The old code stops working, and other computers are signed out.'), 'Make a new code', async () => { const a = account.get()!, r = await cloud<{ code: string; token: string }>('POST', '/me/code'); account.set({ ...a, token: r.token }); showCode(r.code, a.name); }); }
  private password(p: Profile) {
    const box = this.window(p.pass ? 'Change password' : 'Set a password', true), w = passField(`At least ${PASSWORD.least} characters. Other computers are signed out.`, true);
    box.replaceChildren(form(w.el, 'Save', () => (w.long() ? (async () => { await cloud('POST', '/me/password', { key: await passKey(w.i.value, account.get()!.name) }); this.profile(); })() : false), h('button', { class: 'act', type: 'button', onclick: () => this.profile() }, 'Cancel'), e => e instanceof CloudError && e.status === 401 && (w.say(e.message), true))); w.i.focus();
  }
  private leave() { sure('Sign out', h('p', {}, 'You need your password or recovery code to sign in again. Your robots and routines also stay in this browser.'), 'Sign out', async () => { await cloud('POST', '/signout').catch(() => {}); account.set(null); this.close(); }); }
  private remove(p: Profile) { sure('Delete profile', h('p', {}, `This removes ${p.name} from the server for good, with its scores, replays, match results and saved robots and routines. What is in this browser stays.`), 'Delete profile', async () => { await cloud('DELETE', '/me'); this.sync.forget(); account.set(null); this.close(); }); }
}
