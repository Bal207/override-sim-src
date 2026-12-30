// The screens of the page: loading, the start screen, setting up, the match over the whole window, and the workspaces.
// Nothing here knows about matches. main.ts says what each screen shows; this file only moves between them.
import './shell.css';
import { h } from './dom.ts';

export type Screen = 'home' | 'setup' | 'play' | 'routines' | 'robots' | 'code' | 'online' | 'settings';
export const SCREENS: readonly Screen[] = ['home', 'setup', 'play', 'routines', 'robots', 'code', 'online', 'settings'];
export const TITLES: Record<Screen, string> = { home: 'Home', setup: 'Set up', play: 'Match', routines: 'Routines', robots: 'Robots', code: 'Code', online: 'Multiplayer', settings: 'Settings' };
/** The screen an address asks for. A link to a room goes straight to multiplayer; a match cannot be opened by address. */
export function screenOf(hash: string): Screen { if (/room=|join=|^#friends$/.test(hash)) return 'online'; const s = hash.slice(1) as Screen; return SCREENS.includes(s) && s !== 'play' ? s : 'home'; }

// ---------- loading ----------
// The markup is in index.html, so that it is there before any script is.
const part = (c: string) => document.querySelector<HTMLElement>(`#boot ${c}`);
let far = 0, ended = false;
/** `at` from 0 to 1. It never goes back. */
export function boot(text: string, at: number) { if (ended) return; far = Math.max(far, Math.min(1, at)); const bar = part('.boot-bar'); part('.boot-text')?.replaceChildren(text); if (bar) { bar.style.setProperty('--at', String(far)); bar.setAttribute('aria-valuenow', String(Math.round(far * 100))); } }
export function booted() { if (ended) return; boot('Ready', 1); ended = true; const b = document.getElementById('boot'); if (!b) return; b.classList.add('gone'); setTimeout(() => b.remove(), 450); }
export function bootFailed(text: string) { if (ended) return; ended = true; const b = document.getElementById('boot'); b?.classList.add('bad'); part('.boot-text')?.replaceChildren(text); b?.querySelector('.boot-in')?.append(h('button', { class: 'main', onclick: () => location.reload() }, 'Try again')); }

// ---------- moving between screens ----------
export interface ShellHost { /** Shows the screen. False keeps the one before. */ change(to: Screen, from: Screen): boolean | void }
export class Shell {
  at: Screen = 'home';
  constructor(private host: ShellHost) {
    addEventListener('popstate', e => { const to = (e.state as { screen?: Screen } | null)?.screen; if (to && to !== this.at && !this.show(to)) this.push(); }); // refused: the address bar's place stays with the shown screen
  }
  private push(replace = false) { const url = location.pathname + location.search + (/room=|join=/.test(location.hash) ? location.hash : ''); history[replace ? 'replaceState' : 'pushState']({ screen: this.at }, '', url); }
  private show(to: Screen) { const from = this.at; if (this.host.change(to, from) === false) return false; this.at = to; document.body.dataset.screen = to; return true; }
  /** The first screen. */
  begin(to: Screen) { this.at = to; document.body.dataset.screen = to; this.host.change(to, to); this.push(true); }
  go(to: Screen) { if (to === this.at) { this.host.change(to, to); return; } if (this.show(to)) this.push(); }
}

// ---------- the start screen ----------
export interface Entry { id: string; name: string; about?: string; run(): void }
/** A column of large choices. Arrow keys walk through it. */
export function homeScreen(o: { games: () => HTMLElement; entries: () => Entry[]; fan: () => HTMLElement }) {
  const games = h('div', { class: 'home-games' }), list = h('nav', { class: 'home-list', 'aria-label': 'Main menu' }), foot = h('div', { class: 'home-foot' });
  const el = h('div', { class: 'home' }, h('div', { class: 'home-in' }, h('h1', {}, 'B', h('span', {}, 'SIM')), games, list, foot));
  list.addEventListener('keydown', e => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); e.stopPropagation(); const l = [...list.querySelectorAll('button')], i = l.indexOf(document.activeElement as HTMLButtonElement); l[(i + d + l.length) % l.length].focus(); });
  return { el, draw() { const was = [...list.children].indexOf(document.activeElement as Element); games.replaceChildren(o.games()); foot.replaceChildren(o.fan()); list.replaceChildren(...o.entries().map((e, i) => h('button', { class: i ? 'home-item' : 'home-item first', 'data-id': e.id, onclick: () => e.run() }, h('b', {}, e.name), e.about && h('span', {}, e.about)))); if (was >= 0) (list.children[was] as HTMLElement | undefined)?.focus(); }, focus() { (list.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true }); } };
}

// ---------- the menu of a match ----------
export interface MenuItem { name: string; main?: boolean; run(): void; /** the menu stays open */ stay?: boolean }
/** Opens over the match. `closed` is told whether the match goes on, which it does unless a button said otherwise. */
export function matchMenu(title: string, items: MenuItem[], closed: (goOn: boolean) => void) {
  let goOn = true; const d = h('dialog', { class: 'small match-menu', 'aria-label': title }) as HTMLDialogElement;
  d.append(h('h2', {}, title), ...items.map(i => h('button', { class: i.main ? 'main' : 'act', onclick: () => { if (i.stay) return i.run(); goOn = !!i.main; d.close(); i.run(); } }, i.name)));
  d.addEventListener('close', () => { d.remove(); closed(goOn); }); d.addEventListener('click', e => { if (e.target === d) d.close(); }); document.body.append(d); d.showModal(); return d;
}

// ---------- full screen ----------
const FULL = 'override-sim-full';
export const wantsFull = () => { try { return localStorage.getItem(FULL) !== 'off'; } catch { return true; } };
export const setWantsFull = (on: boolean) => { try { localStorage.setItem(FULL, on ? 'on' : 'off'); } catch { /* private window */ } };
export const isFull = () => !!document.fullscreenElement;
/** Only a press can open it. Where the browser refuses, the match goes on in the window. */
export const enterFull = () => { if (!isFull()) void document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {}); };
export const leaveFull = () => { if (isFull()) void document.exitFullscreen().catch(() => {}); };

/** The bar button that leads back to the start screen. */
export const homeButton = (go: () => void) => h('button', { class: 'act to-home', onclick: go }, 'Home');
