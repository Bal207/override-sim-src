// Replays leaving the page and coming back: as a file that can be opened again, and as a video. Also keeps the last few matches
// in this browser, so that a reset does not throw one away.
import { cadOf } from './cad.ts';
import { h, iconButton, row, select } from './dom.ts';
import { dialog } from './exchange.ts';
import { decodeReplay, encodeReplay, EXT, fileName, gameName, ReplayError, type CadData, type Look, type Replay } from './replay-file.ts';
import type { FieldScene, View } from './scene.ts';
import { VIEWS } from './controls.ts';
import { makeVideo, Stopped, videoKind, bitrate } from './video.ts';

export interface ReplayHost {
  scene: FieldScene; /** the replay under the slider */ replay(): Replay | null; view(): View; clock(t: number): string; /** stops the playback; tells where it is, in frames */ hold(): number; /** shows this place */ seek(i: number): void;
  /** Shows a replay from a file. False when it was not possible, and the user has been told. */ show(r: Replay, cad: CadData[]): Promise<boolean>; warn(t: string): void; info(t: string): void; changed(): void;
}
const download = (name: string, b: Blob) => { const a = h('a', { href: URL.createObjectURL(b), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); };
const megabytes = (n: number) => (n < 950e3 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(n < 9.5e6 ? 1 : 0)} MB`), mmss = (t: number) => `${Math.floor(Math.round(t) / 60)}:${String(Math.round(t) % 60).padStart(2, '0')}`;
const inFile = async (r: Replay) => encodeReplay(r, await cadOf(r.setup.robots.flatMap(q => q.config.cad)));

// ---------- the last few matches ----------
interface Kept { id: number; date: string; name: string; title: string; seconds: number; practice: boolean; file: Uint8Array<ArrayBuffer> }
const KEEP = 6, KEEP_PRACTICE = 2;
const db = () => new Promise<IDBDatabase>((ok, no) => { const r = indexedDB.open('override-sim-replays', 1); r.onupgradeneeded = () => r.result.createObjectStore('replays', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const ask = <T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => db().then(d => new Promise<T>((ok, no) => { const t = d.transaction('replays', mode), r = f(t.objectStore('replays')); t.oncomplete = () => { d.close(); ok(r.result); }; t.onerror = t.onabort = () => { d.close(); no(t.error ?? r.error); }; }));

export class Replays {
  /** Newest first. */ recent: Kept[] = []; private last: Replay | null = null;
  constructor(private host: ReplayHost) { void ask<Kept[]>('readonly', s => s.getAll()).then(l => { this.recent = [...this.recent, ...l.filter(k => !this.recent.some(q => q.id === k.id))].sort((a, b) => b.id - a.id); host.changed(); }, () => {}); }
  /** Puts a match on the list. Short ones are not worth it. */
  async keep(r: Replay | null) {
    if (!r || r === this.last || r.clip.seconds < 5) return; this.last = r;
    try {
      const l = r.clip.look(r.clip.length - 1), skills = r.setup.kind.startsWith('skills'), practice = r.setup.kind === 'practice', title = `${gameName(r.setup)}${practice ? ' practice' : ''}${l ? (skills ? `, skills, ${l.red} points` : `, red ${l.red}, blue ${l.blue}`) : ''}`, name = fileName(r) + EXT, seconds = r.clip.seconds;
      const k: Kept = { id: Math.max(Date.now(), (this.recent[0]?.id ?? 0) + 1), date: r.date, name, title, seconds, practice, file: await inFile(r) }; this.recent.unshift(k); let p = 0; const out = this.recent.filter((q, i) => i >= KEEP || (q.practice && ++p > KEEP_PRACTICE)); this.recent = this.recent.filter(q => !out.includes(q)); this.host.changed();
      await ask('readwrite', s => s.put(k)); for (const q of out) await ask('readwrite', s => s.delete(q.id));
    } catch { /* no room or private window: the list then lasts as long as the page */ }
  }
  private forget(k: Kept) { this.recent = this.recent.filter(q => q !== k); void ask('readwrite', s => s.delete(k.id)).catch(() => {}); this.host.changed(); }
  /** The part of the Set up page. */
  panel(): Node[] {
    return [h('p', {}, `The last ${KEEP} matches stay in this browser. Save one to keep it for good or to send it to somebody.`), h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => this.pick() }, 'Open replay')),
      ...this.recent.map(k => { const d = new Date(k.date); return h('div', { class: 'kept' }, h('div', {}, h('b', {}, k.title), h('span', {}, `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. ${mmss(k.seconds)} long, ${megabytes(k.file.length)}`)), h('button', { class: 'act', 'aria-label': `Watch ${k.title}`, onclick: () => void this.read(k.file) }, 'Watch'), h('button', { class: 'act', 'aria-label': `Save ${k.title}`, onclick: () => download(k.name, new Blob([k.file])) }, 'Save'), iconButton('close', `Remove ${k.title}`, () => this.forget(k))); })];
  }
  async save() { const r = this.host.replay(); if (!r) return; try { const b = await inFile(r), name = fileName(r) + EXT; download(name, new Blob([b], { type: 'application/octet-stream' })); this.host.info(`Saved ${name}, ${megabytes(b.length)}. Open it again with Open replay.`); } catch { this.host.warn('The replay could not be saved. There may not be enough memory.'); } }
  pick() { const i = h('input', { type: 'file', accept: `${EXT},application/octet-stream` }); i.onchange = () => void this.open(i.files?.[0]); i.click(); }
  async open(f: File | undefined | null) { if (!f) return; if (f.size > 300e6) return this.host.warn('This file is too large to be a replay.'); let b: Uint8Array; try { b = new Uint8Array(await f.arrayBuffer()); } catch { return this.host.warn('This file could not be read.'); } await this.read(b); }
  private async read(b: Uint8Array) { try { const { replay, cad } = await decodeReplay(b); await this.host.show(replay, cad); } catch (e) { this.host.warn(e instanceof ReplayError ? e.message : 'This replay could not be opened.'); } }

  /** Shows one that came from a leaderboard. */ show(r: Replay, cad: CadData[]) { return this.host.show(r, cad); }

  /** The window for making a video. */
  video() {
    const r = this.host.replay(); if (!r) return; const c = r.clip, all = c.seconds, here = c.when(this.host.hold()), stop = new AbortController(); let view = this.host.view(), size = '1080', fps = '30', speed = '1', from = 0, to = all, busy = false, able: Awaited<ReturnType<typeof videoKind>> | undefined;
    const pic = h('canvas', { class: 'film', role: 'img', 'aria-label': 'Preview of the video' }), about = h('p', { role: 'status' }), bar = h('progress', { max: 1, value: 0, 'aria-label': 'Progress', hidden: true }), go = h('button', { class: 'main' }, 'Make video'), quit = h('button', { class: 'act' }, 'Close');
    const o = () => ({ height: +size, width: (+size / 9) * 16, fps: +fps }), length = () => (to - from) / +speed, scene = this.host.scene;
    const range = (label: string, get: () => number, set: (v: number) => void) => { const out = h('span', { class: 'read' }), i = h('input', { type: 'range', min: 0, max: all, step: 0.1, 'aria-label': label, oninput: () => { set(+i.value); draw(); look(get()); } }); return { el: row(label, i, out), sync: () => { i.value = String(get()); out.textContent = `${mmss(get())} `; } }; };
    const a = range('From', () => from, v => { from = Math.min(v, all - 0.5); to = Math.max(to, from + 0.5); }), b = range('To', () => to, v => { to = Math.max(v, 0.5); from = Math.min(from, to - 0.5); });
    const draw = () => { a.sync(); b.sync(); if (busy) return; go.disabled = able === null || able === undefined; about.className = able === null ? 'bad' : ''; const p = o(); about.textContent = able === undefined ? 'Checking what this browser can do.' : able === null ? 'This browser cannot make videos. Use a current version of Chrome, Edge, Firefox or Safari.' : `${mmss(length())} of video as ${able.ext === 'mp4' ? 'MP4' : 'WebM'}, at most about ${megabytes((bitrate(p.width, p.height, p.fps) * length()) / 8)}.${able.live ? ' This browser records in real time, so it takes at least that long.' : ''}`; };
    /** One picture with the score on it, `t` seconds into the replay. */
    const paint = (film: ReturnType<FieldScene['film']>, t: number, dt: number) => { const p = c.place(t), i = Math.floor(p), g = pic.getContext('2d')!; g.drawImage(film.shot(c.at(i), c.at(Math.min(c.length - 1, i + 1)), p - i, dt), 0, 0, pic.width, pic.height); board(g, pic.width, pic.height, c.look(i), this.host.clock(c.clock(i)), c.phase(i), r, view === 'plan'); return pic; };
    const look = (t: number) => { if (busy) return; const { width, height } = o(); pic.width = width; pic.height = height; const f = scene.film(width, height, view); try { paint(f, t, 0); } finally { f.end(); } };
    const check = async () => { able = undefined; draw(); const p = o(); const k = await videoKind(p).catch(() => null); if (p.height === o().height && p.fps === o().fps) { able = k; draw(); } };
    const set = h('div', {}, row('Camera', select<View>(view, VIEWS.map(([k, t]): [View, string] => [k, t]), v => { view = v; look(from); }, 'Camera')), a.el, b.el, h('div', { class: 'btns' }, h('button', { class: 'act', onclick: () => { from = 0; to = all; draw(); look(0); } }, 'Whole match'), h('button', { class: 'act', onclick: () => { from = Math.min(here, all - 0.5); to = Math.max(to, from + 0.5); draw(); look(from); } }, 'Start where the replay stands')),
      row('Speed', select(speed, [['0.25', '0.25×, slow motion'], ['0.5', '0.5×'], ['1', '1×'], ['2', '2×'], ['4', '4×'], ['8', '8×']], v => { speed = v; draw(); }, 'Speed')), row('Size', select(size, [['720', '1280 × 720'], ['1080', '1920 × 1080']], v => { size = v; look(from); void check(); }, 'Size')), row('Smoothness', select(fps, [['30', '30 pictures a second'], ['60', '60 pictures a second']], v => { fps = v; void check(); }, 'Smoothness')));
    const d = dialog('Save a video', [pic, bar, about, set], shut => { quit.onclick = () => { if (busy) stop.abort(); else shut(); }; return [quit, go]; }); d.classList.add('video'); d.addEventListener('close', () => { stop.abort(); if (!busy) this.host.seek(c.place(here)); });
    go.onclick = async () => {
      busy = true; go.hidden = true; set.hidden = true; bar.hidden = false; quit.textContent = 'Cancel'; const p = o(), k = +speed, frames = Math.max(1, Math.round(length() * p.fps)), t0 = performance.now(); let told = 0; pic.width = p.width; pic.height = p.height; const film = scene.film(p.width, p.height, view);
      const done = (t: string, bad = false) => { busy = false; bar.hidden = true; quit.textContent = 'Close'; about.textContent = t; about.className = bad ? 'bad' : 'good'; };
      try {
        const v = await makeVideo({ ...p, frames, stop: stop.signal, draw: i => paint(film, from + (i * k) / p.fps, k / p.fps), progress: n => { bar.value = n / frames; const now = performance.now(); if (now - told < 500) return; told = now; const left = ((now - t0) / n) * (frames - n) / 1000; about.textContent = `${Math.floor((n / frames) * 100)} %${now - t0 > 2000 ? `, about ${left < 60 ? `${Math.ceil(left)} s` : `${Math.ceil(left / 60)} min`} left` : ''}`; } });
        const name = `${fileName(r)}.${v.ext}`; download(name, v.blob); done(`Saved ${name}, ${megabytes(v.blob.size)}.`); go.hidden = false; go.textContent = 'Save it again'; go.onclick = () => download(name, v.blob);
      } catch (e) { if (e instanceof Stopped) d.close(); else { done(`The video could not be made. ${e instanceof Error ? e.message : ''}`, true); set.hidden = false; go.hidden = false; } }
      finally { film.end(); this.host.seek(c.place(here)); }
    };
    draw(); look(0); void check();
  }
}
const FONT = '"Archivo Variable", Arial, sans-serif';
/** Score and timer at the top of a video, and for a few seconds the rule that was just broken. */
function board(g: CanvasRenderingContext2D, W: number, H: number, l: Look | null, clock: string, phase: string, r: Replay, /** the field fills the middle */ aside: boolean) {
  if (!l) return; const u = H / 720, solo = r.setup.kind.startsWith('skills'), side = 118 * u, mid = 190 * u, hi = 66 * u, y = 16 * u, wide = mid + (solo ? 1 : 2) * side, x = aside ? 16 * u : (W - wide) / 2; g.save(); g.textAlign = 'center'; g.textBaseline = 'middle';
  const put = (t: string, cx: number, cy: number, px: number, weight: number, most: number) => { g.font = `${weight} ${px * u}px ${FONT}`; g.fillText(t, cx, cy, most); }; g.beginPath(); g.roundRect(x, y, wide, hi, 8 * u); g.clip();
  g.fillStyle = '#c8102e'; g.fillRect(x, y, side, hi); g.fillStyle = '#15191c'; g.fillRect(x + side, y, mid, hi); if (!solo) { g.fillStyle = '#0077c8'; g.fillRect(x + side + mid, y, side, hi); }
  g.fillStyle = '#fff'; put(String(l.red), x + side / 2, y + hi / 2 + u, 42, 750, side - 12 * u); if (!solo) put(String(l.blue), x + side * 1.5 + mid, y + hi / 2 + u, 42, 750, side - 12 * u); g.fillStyle = l.endgame ? '#f6d200' : '#fff'; put(clock, x + side + mid / 2, y + 25 * u, 32, 700, mid - 12 * u); g.fillStyle = '#c4cacc'; put(phase, x + side + mid / 2, y + 51 * u, 14, 500, mid - 12 * u); g.restore();
}
/** Takes a replay that is dropped anywhere on the page. Other files stay with whoever wants them. */
export function takeDrops(r: Replays) {
  const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragover', e => { if (files(e) && !e.defaultPrevented) e.preventDefault(); });
  addEventListener('drop', e => { const f = e.dataTransfer?.files[0]; if (!f?.name.toLowerCase().endsWith(EXT)) return; e.preventDefault(); e.stopPropagation(); document.querySelectorAll('.drop').forEach(x => x.classList.remove('drop')); void r.open(f); }, true);
  addEventListener('drop', e => { if (!files(e) || e.defaultPrevented) return; e.preventDefault(); void r.open(e.dataTransfer?.files[0]); });
}
