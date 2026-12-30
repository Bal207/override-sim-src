// Every short sound, made from sums of fading tones and filtered noise. No recordings, so nothing to load and nothing to license.
// Plain arithmetic without Web Audio: tests measure the same samples that are played. Pitches and lengths are estimates from the
// size and material of each thing, and for the field signals from what VEX calls them ("bell", "buzzer"), not copies of anything.
const TAU = Math.PI * 2;
type Out = Float32Array;
/** Always the same noise, so a sound does not change from visit to visit. */
const dice = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1; };
/** A struck body: tones [Hz, share, seconds to fade to a third]. `hard`: seconds the blow lasts; soft ones wake fewer high tones. `atk`: seconds to swell in, so a strike never clicks on. */
function strike(o: Out, rate: number, at: number, tones: [number, number, number][], amp = 1, hard = 0.0004, atk = 0.0006) {
  const i0 = Math.round(at * rate), nA = Math.round(atk * rate);
  for (const [f, a, fade] of tones) {
    const w = (TAU * f) / rate, r = Math.exp(-1 / (fade * rate)), k = 2 * r * Math.cos(w), g = (amp * a) / (1 + (f * hard * 4) ** 2), n = Math.min(o.length, i0 + Math.ceil(fade * 7 * rate)); let y1 = 0, y2 = -g * Math.sin(w) / r; // y = r^n sin(wn)
    for (let i = i0; i < n; i++) { o[i] += y1 * Math.min(1, nA ? (i - i0) / nA : 1); const y = k * y1 - r * r * y2; y2 = y1; y1 = y; }
  }
}
/** Noise between two pitches. `shape` gives its loudness from the seconds since `at`. */
function noise(o: Out, rate: number, at: number, len: number, lo: number, hi: number, amp: number, shape: (t: number) => number, seed = 1) {
  const f = Math.sqrt(lo * hi), Q = f / (hi - lo), w = (TAU * Math.min(f, rate * 0.45)) / rate, al = Math.sin(w) / (2 * Q), a0 = 1 + al, b = al / a0, a1 = (-2 * Math.cos(w)) / a0, a2 = (1 - al) / a0, rnd = dice(seed), i0 = Math.round(at * rate), n = Math.min(o.length, i0 + Math.round(len * rate)); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = i0; i < n; i++) { const x = rnd(), y = b * x - b * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; o[i] += y * amp * shape((i - i0) / rate); }
}
/** Swells in `up` seconds and fades to a third in `down`. */ const puff = (up: number, down: number) => (t: number) => Math.min(1, t / up) * Math.exp(-Math.max(0, t - up) / down);
/** A held tone out of whole-number overtones, with soft edges. */
function hold(o: Out, rate: number, at: number, len: number, f: number, over: number[], amp: number, edge = 0.012) {
  const i0 = Math.round(at * rate), n = Math.min(o.length, i0 + Math.round(len * rate)); for (let i = i0; i < n; i++) { const t = (i - i0) / rate, g = Math.min(1, t / edge, (len - t) / edge); let y = 0; for (let k = 0; k < over.length; k++) if (over[k]) y += over[k] * Math.sin(TAU * f * (k + 1) * t); o[i] += y * amp * g; }
}

export type Piece = 'pin' | 'cup' | 'ring' | 'goal' | 'block'; export type Ground = 'floor' | 'hard' | 'wall' | 'robot';
/** What each piece rings with when hit. All are hollow plastic: the longer the wall between two edges, the lower. */
const RING: Record<Piece, [number, number, number][]> = {
  pin: [[610, 1, 0.026], [1130, 0.7, 0.018], [1910, 0.5, 0.012], [2980, 0.3, 0.008]], cup: [[470, 1, 0.034], [905, 0.8, 0.026], [1660, 0.55, 0.017], [2540, 0.35, 0.01]],
  ring: [[390, 1, 0.03], [840, 0.8, 0.024], [1490, 0.6, 0.015], [2360, 0.35, 0.01]], goal: [[176, 1, 0.05], [335, 0.8, 0.04], [610, 0.6, 0.028], [1080, 0.35, 0.016]], block: [[720, 1, 0.022], [1390, 0.75, 0.015], [2240, 0.45, 0.01], [3400, 0.25, 0.007]],
};
const damp = (t: [number, number, number][], fade: number, high = 1): [number, number, number][] => t.map(([f, a, d], i) => [f, a * high ** i, d * fade]);
function drop(p: Piece, g: Ground, o: Out, r: number) {
  const t = RING[p], big = p === 'goal' ? 0.6 : 1;
  if (g === 'floor') { strike(o, r, 0, [[118 * big, 1, 0.022], [205 * big, 0.5, 0.014]], 0.8, 0.002); strike(o, r, 0, damp(t, 0.6, 0.6), 0.6, 0.0007); noise(o, r, 0, 0.05, 150, 900, 0.5, puff(0.001, 0.009), 3); } // foam tiles swallow most of it
  else if (g === 'hard') { strike(o, r, 0, t, 0.8, 0.0002); strike(o, r, 0.0011, damp(t, 0.8).map(([f, a, d]) => [f * 1.13, a, d]), 0.45, 0.0002); noise(o, r, 0, 0.02, 1000, 3000, 0.28, puff(0.0005, 0.003), 4); } // two pieces of plastic, keep the rattle out of the treble
  else if (g === 'wall') { strike(o, r, 0, damp(t, 0.8, 0.8), 0.55, 0.0004); strike(o, r, 0, [[142, 1, 0.045], [233, 0.7, 0.035], [391, 0.5, 0.022]], 0.6, 0.001); noise(o, r, 0.002, 0.09, 700, 2000, 0.2, puff(0.004, 0.022), 5); }
  else { strike(o, r, 0, damp(t, 0.5, 0.7), 0.6, 0.0004); strike(o, r, 0, [[1240, 0.6, 0.012], [2710, 0.5, 0.009], [4380, 0.3, 0.006]], 0.35, 0.0002); noise(o, r, 0, 0.03, 300, 1500, 0.3, puff(0.001, 0.006), 6); } // aluminium with something soft on it
}
/** An aluminium frame: high tones that die quickly in a bolted-up robot. */ const FRAME: [number, number, number][] = [[212, 1, 0.03], [468, 0.7, 0.026], [1090, 0.6, 0.03], [1870, 0.5, 0.024], [2750, 0.4, 0.018], [4210, 0.25, 0.011]];
/** VEX valves are small solenoids that let the used air out on every switch: a tick, air, and the rod reaching its end. */
function valve(o: Out, r: number, out: boolean) {
  strike(o, r, 0, [[2300, 0.8, 0.0018], [3900, 0.6, 0.0012], [980, 0.4, 0.003]], 0.8, 0.0001); noise(o, r, 0.004, 0.24, 2400, 9000, out ? 1.5 : 1.7, puff(0.007, out ? 0.036 : 0.05), 8); noise(o, r, 0.004, 0.18, 900, 2400, 0.5, puff(0.009, 0.028), 9);
  const end = out ? 0.075 : 0.09; strike(o, r, end, [[310, 1, 0.012], [870, 0.6, 0.008], [1720, 0.4, 0.005]], out ? 0.42 : 0.3, 0.0003);
}
const gong = (o: Out, r: number, at: number, amp: number, fade: number) => strike(o, r, at, [[818, 1, fade], [824, 0.5, fade * 0.9], [1636, 0.55, fade * 0.6], [2212, 0.5, fade * 0.42], [2963, 0.22, fade * 0.3], [4410, 0.12, fade * 0.16]], amp, 0.0001); // a bell, not a chime: keep the highest overtones gentle
/** The square, slightly rough tone of a scoreboard horn. */ const horn = (o: Out, r: number, at: number, len: number, f: number, amp: number) => { const over = [1, 0.55, 0.55, 0.35, 0.35, 0.22, 0.22, 0.12, 0.11, 0.06]; hold(o, r, at, len, f, over, amp * 0.5, 0.018); hold(o, r, at, len, f * 1.0085, over, amp * 0.5, 0.018); }; // a horn, not a whistle: tame the high overtones

type Recipe = [seconds: number, (o: Out, rate: number) => void];
const DROPS = Object.fromEntries((Object.keys(RING) as Piece[]).flatMap(p => (['floor', 'hard', 'wall', 'robot'] as Ground[]).map(g => [`${p}.${g}`, [0.36, (o: Out, r: number) => drop(p, g, o, r)] as Recipe]))) as Record<`${Piece}.${Ground}`, Recipe>;
export const RECIPES = {
  ...DROPS,
  // ---- robots ----
  'bump.wall': [0.4, (o, r) => { strike(o, r, 0, [[84, 1, 0.05], [147, 0.8, 0.04], [262, 0.5, 0.03]], 1, 0.003); strike(o, r, 0, damp(FRAME, 0.8, 0.8), 0.3); noise(o, r, 0.003, 0.16, 500, 2200, 0.35, puff(0.004, 0.035), 11); strike(o, r, 0.047, [[190, 1, 0.03], [420, 0.6, 0.02]], 0.25); }], // the wall panels rattle after the thud
  'bump.robot': [0.36, (o, r) => { strike(o, r, 0, FRAME, 0.7, 0.0002); strike(o, r, 0.0016, FRAME.map(([f, a, d]) => [f * 1.21, a, d]), 0.5, 0.0002); strike(o, r, 0, [[104, 1, 0.035]], 0.6, 0.002); noise(o, r, 0, 0.05, 1500, 6000, 0.35, puff(0.0006, 0.007), 12); }],
  'bump.goal': [0.34, (o, r) => { strike(o, r, 0, [[122, 1, 0.04], [236, 0.8, 0.03], [545, 0.5, 0.02]], 0.9, 0.0015); strike(o, r, 0, damp(FRAME, 0.7, 0.8), 0.35); noise(o, r, 0, 0.06, 400, 2000, 0.3, puff(0.001, 0.012), 13); }],
  'air.on': [0.3, (o, r) => valve(o, r, true)], 'air.off': [0.32, (o, r) => valve(o, r, false)],
  toggle: [0.26, (o, r) => { strike(o, r, 0, [[540, 0.8, 0.012], [1260, 0.7, 0.009], [2380, 0.4, 0.006]], 0.5, 0.0003); strike(o, r, 0.052, [[322, 1, 0.024], [742, 0.8, 0.018], [1580, 0.6, 0.011], [2690, 0.35, 0.007]], 1, 0.0003); noise(o, r, 0.052, 0.03, 800, 3500, 0.3, puff(0.0005, 0.005), 14); }], // over the edge, then flat
  // ---- field signals ----
  bell: [1.9, (o, r) => { gong(o, r, 0, 1, 0.42); }], // the start of a match
  change: [1.6, (o, r) => { gong(o, r, 0, 0.8, 0.12); gong(o, r, 0.19, 1, 0.34); }], // over to driver control
  pause: [0.72, (o, r) => { horn(o, r, 0, 0.28, 311, 1); horn(o, r, 0.36, 0.34, 233, 1); }], // autonomous is over
  warning: [0.62, (o, r) => { for (const at of [0, 0.2, 0.4]) hold(o, r, at, 0.13, 988, [1, 0.25, 0.3, 0, 0.1], 0.6); }], // 30 seconds left
  buzzer: [1.45, (o, r) => { horn(o, r, 0, 1.4, 196, 1); hold(o, r, 0, 1.4, 393.6, [1, 0.4, 0.3], 0.18); }], // the end
  count: [0.09, (o, r) => { strike(o, r, 0, [[880, 1, 0.014], [1760, 0.25, 0.008]], 1, 0.0005); }],
  flag: [0.3, (o, r) => { hold(o, r, 0, 0.09, 466, [1, 0.2, 0.12], 0.6, 0.012); hold(o, r, 0.12, 0.13, 392, [1, 0.2, 0.12], 0.6, 0.03); }], // a broken rule
  // ---- the page: low, soft and short ----
  'ui.tap': [0.06, (o, r) => { strike(o, r, 0, [[1050, 1, 0.007], [2100, 0.2, 0.004]], 1, 0.0005); }],
  'ui.hover': [0.04, (o, r) => { strike(o, r, 0, [[1500, 1, 0.005]], 1, 0.0005); }],
  'ui.select': [0.1, (o, r) => { strike(o, r, 0, [[784, 1, 0.012]], 0.7, 0.0005); strike(o, r, 0.032, [[1175, 1, 0.012]], 0.8, 0.0005); }],
  'ui.toggle': [0.08, (o, r) => { strike(o, r, 0, [[640, 1, 0.007], [1500, 0.35, 0.004]], 0.8, 0.0005); strike(o, r, 0.026, [[960, 1, 0.007], [2200, 0.3, 0.004]], 0.7, 0.0005); }],
  'ui.open': [0.11, (o, r) => { for (const [at, f] of [[0, 523], [0.022, 659], [0.044, 784]]) strike(o, r, at, [[f, 1, 0.012]], 0.6, 0.0005); }],
  'ui.close': [0.11, (o, r) => { for (const [at, f] of [[0, 784], [0.022, 659], [0.044, 523]]) strike(o, r, at, [[f, 1, 0.012]], 0.6, 0.0005); }],
  'ui.ok': [0.115, (o, r) => { strike(o, r, 0, [[880, 1, 0.014]], 0.6, 0.0005); strike(o, r, 0.042, [[1319, 1, 0.014], [2638, 0.12, 0.007]], 0.8, 0.0005); }],
  'ui.error': [0.115, (o, r) => { strike(o, r, 0, [[330, 1, 0.013], [660, 0.3, 0.008]], 0.9, 0.0005); strike(o, r, 0.045, [[262, 1, 0.014], [524, 0.3, 0.008]], 0.9, 0.0005); }],
  'ui.start': [0.118, (o, r) => { strike(o, r, 0, [[587, 1, 0.013]], 0.6, 0.0005); strike(o, r, 0.024, [[880, 1, 0.014]], 0.7, 0.0005); strike(o, r, 0.048, [[1175, 1, 0.014]], 0.8, 0.0005); }],
} satisfies Record<string, Recipe>;
export type Shot = keyof typeof RECIPES;
/** Loudness at the peak, as a share of full scale, before the user's volume. */
export const LEVEL = (s: Shot): number => (s.startsWith('ui.') ? { 'ui.hover': 0.012, 'ui.tap': 0.05, 'ui.toggle': 0.05, 'ui.error': 0.06 }[s as string] ?? 0.055 : { bell: 0.22, change: 0.22, pause: 0.18, buzzer: 0.20, warning: 0.14, count: 0.05, flag: 0.06, toggle: 0.16, 'air.on': 0.18, 'air.off': 0.18, 'bump.wall': 0.30, 'bump.robot': 0.25, 'bump.goal': 0.22 }[s as string] ?? 0.24);
// Peak share of full scale before the user's volume: field signals about six decibels down, contacts quiet unless they are hard, everything else softer still.
/** The samples of one sound, loudest at 1, with both ends at rest so that nothing clicks. */
export function cook(s: Shot, rate: number): Float32Array<ArrayBuffer> {
  const [sec, f] = RECIPES[s] as Recipe, o = new Float32Array(Math.ceil(sec * rate)); f(o, rate); const n = o.length, a = Math.round(rate * 0.008), z = Math.round(rate * 0.008); for (let i = 0; i < a; i++) o[i] *= i / a; for (let i = 0; i < z; i++) o[n - 1 - i] *= i / z; // 8 ms in and out: every level change has a ramp, nothing clicks
  let top = 1e-9; for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(o[i])); for (let i = 0; i < n; i++) o[i] /= top; return o;
}
/** Two seconds of even noise that repeats without a seam. */
export function hush(rate: number): Float32Array<ArrayBuffer> { const n = Math.round(rate * 2), m = Math.round(rate * 0.05), rnd = dice(77), o = new Float32Array(n), x = Float32Array.from({ length: n + m }, rnd); for (let i = 0; i < n; i++) { const k = Math.min(1, i / m); o[i] = (x[i] * Math.sqrt(k) + (i < m ? x[n + i] * Math.sqrt(1 - k) : 0)) * 0.6; } return o; }
/** Four turns of an omni wheel in one second: twenty rollers a turn, each a small knock on the tile, no two alike. */
export function rollers(rate: number): Float32Array<ArrayBuffer> {
  const n = rate, long = new Float32Array(n + Math.round(rate * 0.05)), rnd = dice(5), one = Array.from({ length: 20 }, () => 0.55 + 0.45 * Math.abs(rnd())); for (let k = 0; k < 80; k++) { const f = 1 + 0.08 * rnd(); strike(long, rate, (k + 0.12 * rnd() + 0.2) / 80, [[430 * f, 1, 0.003], [940 * f, 0.5, 0.002]], one[k % 20], 0.0008); }
  noise(long, rate, 0, 1.05, 200, 700, 0.1, () => 1, 6); const o = long.slice(0, n); for (let i = n; i < long.length; i++) o[i - n] += long[i]; let top = 0; for (const v of o) top = Math.max(top, Math.abs(v)); for (let i = 0; i < n; i++) o[i] /= top; return o;
}
