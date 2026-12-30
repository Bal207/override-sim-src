// Sound: what the user chose, the way out to the speakers, and the small sounds of the page. What a match sounds like is in
// match-sound.ts. Nothing is set up before the first click or key, which browsers ask for, nor while sound is off.
import { LEVEL, cook, type Shot } from './sound-bank.ts';

export type UiSound = 'tap' | 'select' | 'toggle' | 'open' | 'close' | 'hover' | 'ok' | 'error' | 'start';
export interface SoundPrefs { on: boolean; volume: number /*0..1*/; ui: boolean; robots: boolean }
const KEY = 'override-sim-sound', FRESH: SoundPrefs = { on: true, volume: 0.6, ui: true, robots: true }, heard: (() => void)[] = [], store = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };
let prefs: SoundPrefs = (() => { try { const v = JSON.parse(store()?.getItem(KEY) ?? '{}') as Partial<SoundPrefs>, yes = (k: 'on' | 'ui' | 'robots') => (typeof v[k] === 'boolean' ? v[k] : FRESH[k]); return { on: yes('on'), ui: yes('ui'), robots: yes('robots'), volume: typeof v.volume === 'number' && v.volume >= 0 && v.volume <= 1 ? v.volume : FRESH.volume }; } catch { return { ...FRESH }; } })();
export const sound = (): SoundPrefs => ({ ...prefs });
export function setSound(p: Partial<SoundPrefs>): void { prefs = { ...prefs, ...p }; prefs.volume = Math.max(0, Math.min(1, prefs.volume || 0)); try { store()?.setItem(KEY, JSON.stringify(prefs)); } catch { /* storage blocked: lasts until the page closes */ } if (prefs.on && pressed) open(); level(); heard.forEach(f => f()); }
export const onSound = (f: () => void): void => { heard.push(f); };

// ---------- the way out ----------
export interface Desk { ctx: BaseAudioContext; /** field signals and the page */ main: GainNode; /** motors, air and blows, with their own switch */ robots: GainNode; out: GainNode }
/** Two buses into one volume, then a gentle compressor, so that a pile-up of loud things never clips. Also used by tests on a context without speakers. */
export function desk(ctx: BaseAudioContext): Desk {
  const gain = (to: AudioNode, v = 1) => { const g = ctx.createGain(); g.gain.value = v; g.connect(to); return g; }, limit = ctx.createDynamicsCompressor(), end = gain(ctx.destination, 0.72); // browsers turn a compressor's output up; this takes it back
  limit.threshold.value = -12; limit.knee.value = 8; limit.ratio.value = 6; limit.attack.value = 0.01; limit.release.value = 0.2; // one gentle compressor on the master: a pile-up of loud things never clips, and nothing squashes the mix
  limit.connect(end); const out = gain(limit), robots = gain(out), main = gain(out); return { ctx, main, robots, out };
}
let live: (Desk & { ctx: AudioContext }) | null = null, pressed = false, used = 0, dozing = false, timer: ReturnType<typeof setInterval> | undefined; const bank = new Map<Shot, AudioBuffer>();
/** Loudness grows with the square of the slider, the way ears expect. Default 0.6 gives 0.36: moderate, not loud. */ const loud = () => (prefs.on ? prefs.volume ** 2 : 0);
function level() { if (!live) return; const t = live.ctx.currentTime; live.out.gain.setTargetAtTime(loud(), t, 0.1); live.robots.gain.setTargetAtTime(prefs.robots ? 1 : 0, t, 0.1); wake(); } // no level changes without a ramp: about 100 ms to settle
const hidden = () => typeof document !== 'undefined' && document.hidden;
/** Lets the sound card run only while there is something to hear. */
function wake() { if (!live) return; if (hidden() || !prefs.on) { if (live.ctx.state === 'running') void live.ctx.suspend(); return; } used = performance.now(); dozing = false; if (live.ctx.state === 'suspended') void live.ctx.resume().catch(() => {}); }
function open() {
  if (live || typeof AudioContext === 'undefined') return wake(); if (hidden()) return;
  try { const ctx = new AudioContext({ latencyHint: 'interactive' }); live = { ...desk(ctx), ctx }; } catch { return; } live.out.gain.value = loud(); live.robots.gain.value = prefs.robots ? 1 : 0; used = performance.now();
  document.addEventListener('visibilitychange', wake); timer ??= setInterval(() => { if (live && live.ctx.state === 'running' && performance.now() - used > 20000) { dozing = true; void live.ctx.suspend(); } }, 5000);
  const todo = (['ui.tap', 'ui.select', 'ui.toggle', 'ui.open', 'ui.close', 'ui.ok', 'ui.start', 'ui.error', 'ui.hover', 'bell', 'warning', 'pause', 'change', 'buzzer', 'air.on', 'air.off', 'bump.wall', 'bump.robot'] as Shot[]), next = () => { const s = todo.shift(); if (s) { sample(s); setTimeout(next, 30); } }; setTimeout(next, 30); // one at a time, so that no picture comes late
}
/** The desk when it can be heard now, else null: nothing is kept for later, or a page that comes back would play it all at once. */
export function hear(robots = false): (Desk & { ctx: AudioContext }) | null { if (!live || !prefs.on || !prefs.volume || (robots && !prefs.robots) || hidden()) return null; if (dozing) wake(); else if (live.ctx.state !== 'running') return null; used = performance.now(); return live; }
export function sample(s: Shot): AudioBuffer | null { if (!live) return null; let b = bank.get(s); if (!b) { const x = cook(s, live.ctx.sampleRate); b = live.ctx.createBuffer(1, x.length, live.ctx.sampleRate); b.copyToChannel(x, 0); bank.set(s, b); } return b; }
/** Plays one sound to the end. `v` scales its usual loudness; `pan` -1 left to 1 right; `dull`: highest pitch let through, Hz. */
export function shot(d: Desk, b: AudioBuffer, to: AudioNode, v: number, o: { pan?: number; rate?: number; dull?: number } = {}): { src: AudioBufferSourceNode; gain: GainNode } {
  const { ctx } = d, src = ctx.createBufferSource(), gain = ctx.createGain(); src.buffer = b; src.playbackRate.value = o.rate ?? 1; gain.gain.value = v; let at: AudioNode = src; const via = (n: AudioNode) => { at.connect(n); at = n; };
  if (o.dull && o.dull < 14000) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.5; f.frequency.value = o.dull; via(f); } via(gain); if (o.pan) { const p = ctx.createStereoPanner(); p.pan.value = Math.max(-1, Math.min(1, o.pan)); via(p); } at.connect(to); src.start(); return { src, gain };
}
let lastUi = 0, lastHover = 0;
/** A small sound of the page. Safe at any time: does nothing before the first click, when off, and where there is no sound at all. */
export function ui(s: UiSound): void {
  if (!prefs.ui || !live) return; const now = performance.now(); if (s === 'hover' ? now - lastHover < 90 || now - lastUi < 120 : now - lastUi < 25) return; const d = hear(), b = d && sample(`ui.${s}`); if (!d || !b) return;
  if (s === 'hover') lastHover = now; else lastUi = now; shot(d, b, d.main, LEVEL(`ui.${s}`));
}
if (typeof addEventListener === 'function' && typeof AudioContext !== 'undefined') {
  const on = ['pointerdown', 'pointerup', 'keydown', 'click'], press = () => { if (navigator.userActivation && !navigator.userActivation.isActive) return; pressed = true; if (!prefs.on) return; open(); if (live?.ctx.state === 'running') on.forEach(t => removeEventListener(t, press, true)); };
  on.forEach(t => addEventListener(t, press, true)); // stays until sound really runs: a finger on the glass only counts once it lets go
}
