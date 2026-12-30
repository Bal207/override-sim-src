// Robots, routines, recorded drives and key settings in the profile of somebody who is signed in. CAD files stay in the browser.
// Nothing is thrown away unasked: when both sides have changed, a window asks which one to keep, or both.
import { account, cloud, CloudError, cloudUrl } from '../net/cloud.ts';
import { LIMITS } from '../../cloud/src/rules.ts';
import { GAMES } from '../games/index.ts';
import type { GameId } from '../games/game.ts';
import { h } from './dom.ts';
import { dialog } from './exchange.ts';
import { defaults, revive, sectionOf, type Drive, type Section, type Store } from './store.ts';

// ---------- what is kept ----------
const LISTS = ['robots', 'routines', 'drives', 'offered'] as const;
type Lists = Pick<Section, typeof LISTS[number]>;
export interface Saved { v: 1; games: Partial<Record<GameId, Lists>>; controls: Store['controls'] }
const part = (s: Store, id: GameId): Section => (id === s.game ? s : s.shelf[id] ?? sectionOf(id));
/** Only what somebody made. The folder of a code project and the match on the field stay out. */
export const pack = (s: Store): Saved => ({ v: 1, games: Object.fromEntries(GAMES.map(g => [g.id, Object.fromEntries(LISTS.map(k => [k, part(s, g.id)[k]]))])) as Saved['games'], controls: s.controls });
/** The server does not look into what it keeps, so it is checked here; `revive` then checks robots, routines and keys in detail. */
const named = (x: unknown) => !!x && typeof x === 'object' && typeof (x as { name?: unknown }).name === 'string';
const isDrive = (x: unknown) => { const d = x as Drive; return named(x) && (d.alliance === 'red' || d.alliance === 'blue') && !!d.start && [d.start.x, d.start.y, d.start.heading].every(Number.isFinite) && Array.isArray(d.frames) && d.frames.every(f => Array.isArray(f) && f.every(Number.isFinite)); };
/** The settings of this browser with the lists from the profile. The chosen robot and routine stay chosen when they are still there. */
export function apply(s: Store, v: Saved): Store {
  if (!v || typeof v !== 'object' || !v.games || typeof v.games !== 'object') throw new Error('not saved by this page'); const c = structuredClone(s);
  for (const g of GAMES) {
    const got = v.games[g.id]; if (!got) continue; const to = g.id === c.game ? c : (c.shelf[g.id] ??= sectionOf(g.id)), robot = to.robots[to.robot]?.name, routine = to.routines[to.current]?.name;
    for (const k of LISTS) if (Array.isArray(got[k])) (to as unknown as Record<string, unknown>)[k] = structuredClone((got[k] as unknown[]).filter(x => (k === 'offered' ? typeof x === 'string' : k === 'drives' ? isDrive(x) : named(x))));
    to.robot = Math.max(0, to.robots.findIndex(r => r?.name === robot)); to.current = Math.max(0, to.routines.findIndex(r => r?.name === routine));
  }
  if (v.controls && typeof v.controls === 'object') c.controls = structuredClone(v.controls); return revive(c);
}
/** The same text for the same content, whatever the order of the keys. */
export const canon = (v: unknown): string => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const sum = (t: string) => { let a = 0xdeadbeef, b = 0x41c6ce57; for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); } return `${(a >>> 0).toString(36)}.${(b >>> 0).toString(36)}.${t.length}`; };
/** Lists as they are after they were saved and read again, which can round a number. Only such ones are compared. */
export const settled = (s: Store): Saved => { const c = structuredClone(s); for (const g of GAMES) if (g.id !== c.game) c.shelf[g.id] ??= sectionOf(g.id); return pack(revive(c)); };
/** Both together: everything that is here, and what only the other one has. The same name twice gets a number. */
export function both(here: Saved, there: Saved): Saved {
  const out = structuredClone(here);
  for (const g of GAMES) {
    const a = out.games[g.id], b = there.games[g.id]; if (!b) continue; if (!a) { out.games[g.id] = structuredClone(b); continue; }
    for (const k of ['robots', 'routines', 'drives'] as const) {
      const l = a[k] as { name: string }[], had = new Set(l.map(canon)); for (const x of (b[k] ?? []) as { name: string }[]) { if (had.has(canon(x))) continue; let name = x.name, i = 2; while (l.some(q => q.name === name)) name = `${x.name} ${i++}`; l.push({ ...structuredClone(x), name }); }
    }
    a.offered = [...new Set([...a.offered, ...(b.offered ?? [])])];
  }
  return out;
}
/** What to do, from sums: of this browser, of the profile (null: empty), and of the last time both were the same. */
export const decide = (here: string, there: string | null, base: string, fresh: string): 'same' | 'push' | 'pull' | 'ask' => (there === null ? 'push' : there === here ? 'same' : base === here ? 'pull' : base === there ? 'push' : here === fresh ? 'pull' : there === fresh ? 'push' : 'ask');

// ---------- keeping it ----------
const KEY = 'override-sim-sync', PAUSE = 60000, LOOK = 10000;
interface Note { who: string; rev: number; base: string; /** when both were the same */ at: number; /** the last change here, or 0 */ edited: number; last: string }
const blank = (): Note => ({ who: '', rev: 0, base: '', at: 0, edited: 0, last: '' });
export interface SyncHost { store(): Store; /** puts other settings in place */ load(s: Store): void; info(t: string): void }
export const when = (t: number) => { const d = new Date(t), now = new Date(), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); return d.toDateString() === now.toDateString() ? `today, ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short', ...(d.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })}, ${time}`; };
export class Sync {
  private n: Note; private busy = false; private next = 0; private open: HTMLDialogElement | null = null; private waiting: { there: Saved; rev: number; at: number } | null = null; private bad = ''; private fresh = '';
  /** Called when `state()` may say something else. */ changed = () => {};
  constructor(private host: SyncHost) {
    this.n = blank(); try { this.n = { ...this.n, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') as Note }; } catch { /* begins anew */ }
    if (!cloudUrl()) return; this.look(); setInterval(() => this.tick(), LOOK); addEventListener('account', () => this.who()); this.who();
    document.addEventListener('visibilitychange', () => { if (document.hidden) { this.next = 0; this.tick(); } });
  }
  private keep() { try { localStorage.setItem(KEY, JSON.stringify(this.n)); } catch { /* full or blocked */ } this.changed(); }
  private token = '';
  private who() {
    const a = account.get(); if (!a) { this.token = ''; this.waiting = null; this.open?.close(); this.changed(); return; }
    if (this.token === a.token) { if (this.n.who !== a.name) { this.n.who = a.name; this.keep(); } return; } // another nickname
    this.token = a.token; if (this.n.who !== a.name) this.n = { ...blank(), who: a.name, edited: this.n.edited, last: this.n.last }; this.bad = ''; this.waiting = null; void this.pull();
  }
  /** The profile is gone. */ forget() { this.n = { ...blank(), edited: this.n.edited, last: this.n.last }; this.keep(); }
  private seen = '';
  /** Notices changes, and when they were made. */
  private look() { const now = JSON.stringify(pack(this.host.store())); if (now === this.seen) return this.n.last; this.seen = now; const s = sum(canon(settled(this.host.store()))); if (s !== this.n.last) { if (this.n.last) this.n.edited = Date.now(); this.n.last = s; this.keep(); } return s; }
  private tick() { const s = this.look(); if (account.get() && !this.waiting && !this.busy && Date.now() >= this.next) { if (!this.n.at) void this.pull(); else if (s !== this.n.base) void this.push(); } }
  /** In words for the profile. */
  state(): { text: string; bad?: boolean; act?: () => void } {
    if (this.waiting) return { text: 'This browser and your profile have different robots and routines.', bad: true, act: () => this.ask() }; if (this.bad) return { text: this.bad, bad: true }; if (!this.n.at) return { text: 'Comparing robots and routines.' };
    return { text: this.n.last === this.n.base ? `Robots and routines saved ${when(this.n.at)}.` : 'New changes are saved within a minute.' };
  }
  private failed(e: unknown) { this.bad = e instanceof CloudError ? `Robots and routines were not saved. ${e.status === 507 ? 'The server has no room left.' : e.message}` : 'Robots and routines could not be read.'; this.next = Date.now() + (e instanceof CloudError && (e.status === 429 || e.status === 507) ? 600_000 : PAUSE); this.changed(); }
  private agree(rev: number, at: number, base: string) { this.bad = ''; Object.assign(this.n, { rev, at, base }); this.keep(); }
  async pull(): Promise<void> {
    if (this.busy) return; this.busy = true; const token = this.token; let then = false;
    try {
      const r = await cloud<{ rev: number; at: number; data: Saved | null }>('GET', '/me/save'); if (token !== this.token) return;
      const s = this.host.store(), here = this.look(), next = r.data ? apply(s, r.data) : null, there = next && sum(canon(pack(next))), what = decide(here, there, this.n.base, (this.fresh ||= sum(canon(settled(defaults())))));
      if (what === 'same') this.agree(r.rev, r.at, here); else if (what === 'pull') { this.put(next!); this.agree(r.rev, r.at, this.look()); this.n.edited = r.at; this.keep(); this.host.info(`Loaded the robots and routines from your profile, saved ${when(r.at)}.`); }
      else if (what === 'push') { this.n.rev = r.rev; then = true; } else { this.waiting = { there: pack(next!), rev: r.rev, at: r.at }; this.changed(); this.ask(); }
    } catch (e) { if (token === this.token) this.failed(e); } finally { this.busy = false; }
    if (token !== this.token) { if (this.token) return this.pull(); } else if (then) await this.push();
  }
  private put(s: Store) { this.host.load(s); }
  private async push(): Promise<void> {
    if (this.busy || !account.get()) return; const data = settled(this.host.store()), text = canon(data), token = this.token; this.next = Date.now() + PAUSE;
    if (new Blob([text]).size > LIMITS.save) { this.bad = 'Robots and routines are too large for your profile. Remove recorded drives you do not need.'; this.changed(); return; } this.busy = true; let again = false;
    try { const r = await cloud<{ rev: number; at: number }>('PUT', `/me/save?rev=${this.n.rev}`, data); if (token === this.token) this.agree(r.rev, r.at, sum(text)); }
    catch (e) { if (token !== this.token) return; if (e instanceof CloudError && e.status === 409) again = true; else this.failed(e); } finally { this.busy = false; } if (again) await this.pull();
  }
  /** Which one to keep. Without an answer both stay where they are, and the profile offers the question again. */
  ask() {
    const w = this.waiting; if (!w || this.open) return; const here = settled(this.host.store()), many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`, count = (v: Saved) => { const l = Object.values(v.games); return `${many(l.reduce((n, g) => n + g.robots.length, 0), 'robot')}, ${many(l.reduce((n, g) => n + g.routines.length, 0), 'routine')}, ${many(l.reduce((n, g) => n + g.drives.length, 0), 'recorded drive')}`; };
    const take = (v: Saved | null) => { this.waiting = null; this.n.rev = w.rev; this.n.at = w.at; this.n.base = sum(canon(w.there)); if (v) this.put(apply(this.host.store(), v)); this.look(); this.keep(); if (this.n.last !== this.n.base) void this.push(); };
    const choice = (v: Saved | null, title: string, text: string, shut: () => void, main = false) => h('div', { class: 'keep-one' }, h('p', {}, h('b', {}, title), h('span', {}, text)), h('button', { class: main ? 'main' : 'act', 'aria-label': `Keep ${title.toLowerCase()}`, onclick: () => { shut(); take(v); } }, 'Keep'));
    let shut = () => {}; const box = h('div'); const d = dialog('Two versions of your robots and routines', box, s => { shut = s; return h('button', { class: 'act', onclick: s }, 'Decide later'); }); this.open = d; d.addEventListener('close', () => { this.open = null; this.changed(); });
    box.append(h('p', {}, 'Both have changed since they were last the same.'),
      choice(both(here, w.there), 'Both', 'Everything from both. Where a name is used twice, the one from your profile gets a number.', () => shut(), true),
      choice(null, 'This browser', `${this.n.edited ? `Changed ${when(this.n.edited)}` : 'Time of the last change not known'}. ${count(here)}. Replaces what your profile has.`, () => shut()),
      choice(w.there, 'Your profile', `Saved ${when(w.at)}. ${count(w.there)}. Replaces what this browser has.`, () => shut())); box.querySelector('button')?.focus();
  }
}
