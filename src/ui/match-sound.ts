// The sound of a match: turns what sound-ear.ts hears into motors, wheels, air, blows and field signals, placed by the camera.
// Nothing can get stuck: every robot fades out by itself a moment after the last picture, on the sound card's own clock, so a
// pause, a reset, the end, a closed match or a hung page all end the same way.
import { gearPair } from '../core/parts.ts';
import type { FromWorker, Setup, Status } from '../worker/protocol.ts';
import { LEVEL, hush, rollers, type Shot } from './sound-bank.ts';
import { Ear, gangsOf, type Bot, type Gang, type Heard } from './sound-ear.ts';
import { hear, sample, shot, sound, type Desk } from './sound.ts';
import type { RobotConfig } from '../core/robot.ts';

type Ready = Extract<FromWorker, { t: 'ready' }>;
/** Where the listener is, metres, and the direction to the right. */
export interface Ears { x: number; y: number; z: number; rx: number; ry: number }

// ---------- motors ----------
/** Turns of the motor's own rotor at the rated speed: 100, 200 and 600 rpm are 36:1, 18:1 and 6:1 of the same 3600 rpm. The 5.5 W motor is taken to be a little quicker. */
const ROTOR = 3600 / 60, ROTOR_HALF = 4400 / 60;
/** Overtones of the rotor's turning, ESTIMATE: thirteen teeth on its pinion, so a motor at full speed whines at about 780 Hz. Brushes, the first gears and the wobble that puts a tone on either side of each. More gears make more of the low, rough ones. */
const TONES: Record<100 | 200 | 600, [number, number][]> = {
  100: [[1, 0.1], [3, 0.12], [5, 0.3], [6, 0.35], [7, 0.16], [12, 0.3], [13, 0.8], [14, 0.34], [18, 0.14], [26, 0.26], [27, 0.1], [39, 0.07]],
  200: [[1, 0.1], [4, 0.14], [6, 0.32], [8, 0.18], [12, 0.24], [13, 1], [14, 0.26], [20, 0.1], [26, 0.34], [27, 0.1], [39, 0.12]],
  600: [[1, 0.08], [6, 0.3], [12, 0.18], [13, 1], [14, 0.2], [25, 0.08], [26, 0.46], [27, 0.12], [39, 0.22], [52, 0.08]],
};
/** The same turning, muffled: an intake's rollers sit under the frame, often with a piece in front of them, so the bright pinion overtones drop away and it reads as a hum, not a whine. */ const muffle = (t: [number, number][]): [number, number][] => t.map(([f, a]): [number, number] => [f, a * (f >= 12 ? 0.3 : f >= 6 ? 0.6 : 1)]);
const waves = new WeakMap<BaseAudioContext, Map<string, PeriodicWave>>(), loops = new WeakMap<BaseAudioContext, { hush: AudioBuffer; roll: AudioBuffer }>();
function wave(ctx: BaseAudioContext, key: string, tones: [number, number][]) { let m = waves.get(ctx); if (!m) waves.set(ctx, (m = new Map())); let w = m.get(key); if (!w) { const n = Math.max(...tones.map(t => t[0])) + 1, re = new Float32Array(n), im = new Float32Array(n); tones.forEach(([k, a], i) => { im[k] = a * Math.cos(i * 2.4); re[k] = a * Math.sin(i * 2.4); }); m.set(key, (w = ctx.createPeriodicWave(re, im))); } return w; }
function looped(ctx: BaseAudioContext) { let l = loops.get(ctx); if (!l) { const buf = (x: Float32Array<ArrayBuffer>) => { const b = ctx.createBuffer(1, x.length, ctx.sampleRate); b.copyToChannel(x, 0); return b; }; loops.set(ctx, (l = { hush: buf(hush(ctx.sampleRate)), roll: buf(rollers(ctx.sampleRate)) })); } return l; }
/** How loud each job is: a drive carries the robot's weight and drums through the frame, a claw's motor is small and covered, an intake's rollers are small and mostly under the frame. */ export const SHARE: Record<Gang['role'], number> = { drive: 0.75, lift: 0.8, spin: 1, move: 0.75, intake: 0.5 };
/** The gear teeth that meet, on the outgoing shaft. 0: driven directly. */ const teeth = (g: Gang) => (g.role === 'drive' ? gearPair(g.ext)?.[1] ?? 0 : g.role === 'lift' ? (g.ext >= 0.25 ? 36 : g.ext >= 0.17 ? 60 : 84) : 0);

/** Sets a value that glides there, and only when it has really changed: each call costs a little. */
class Dial { private is = NaN; constructor(private p: AudioParam, private slack: number, private floor = 0) {} to(v: number, t: number, glide = 0.03) { if (Math.abs(v - this.is) <= Math.max(this.floor, Math.abs(this.is) * this.slack)) return; this.is = v; this.p.setTargetAtTime(v, t, glide); } }
interface Voice { g: Gang; teeth: number; f: Dial; gear: Dial | null; gain: Dial; gearGain: Dial | null; hiss: Dial; band: Dial }
/** Everything on one robot that goes on: up to seven sets of motors, the omni wheels on the tiles, and rubber that slides. */
export class RobotVoice {
  private bus: GainNode; private pan: StereoPannerNode; private dull: BiquadFilterNode; private voices: Voice[]; private stops: AudioScheduledSourceNode[] = []; private near: Dial; private side: Dial; private roll: Dial; private rollGain: Dial; private scrub: Dial; private squeal: Dial; quiet = true;
  constructor(private ctx: BaseAudioContext, to: AudioNode, c: RobotConfig) {
    const gain = (to: AudioNode) => { const g = ctx.createGain(); g.gain.value = 0; g.connect(to); return g; }, filter = (type: BiquadFilterType, f: number, Q: number, to: AudioNode) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = Q; n.connect(to); return n; }, L = looped(ctx);
    const loop = (b: AudioBuffer, at: number, to: AudioNode) => { const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(to); s.start(0, at); this.stops.push(s); return s; }, tone = (w: PeriodicWave, to: AudioNode) => { const o = ctx.createOscillator(); o.setPeriodicWave(w); o.frequency.value = 1; o.connect(to); o.start(); this.stops.push(o); return o; };
    this.pan = ctx.createStereoPanner(); this.pan.connect(to); this.bus = gain(this.pan); this.dull = filter('lowpass', 1500, 0.6, this.bus); // motor hum: little above about 1.5 kHz
    this.voices = gangsOf(c).slice(0, 7).map((g, i): Voice => {
      const roll = g.role === 'intake', T = TONES[g.half ? 200 : g.cart], g0 = gain(this.dull), n = teeth(g), o = tone(wave(ctx, roll ? `m${g.cart}` : `${g.cart}`, roll ? muffle(T) : T), g0), hg = gain(this.dull), band = filter('bandpass', roll ? 700 : 1800, roll ? 0.8 : 1.1, hg); loop(L.hush, i * 0.27, band); let gear: Dial | null = null, gearGain: Dial | null = null;
      if (n) { const e = gain(this.dull); gear = new Dial(tone(wave(ctx, `t${n}`, [[1, 0.08], [n - 1, 0.24], [n, 1], [n + 1, 0.24], [2 * n, 0.32], [3 * n, 0.1]]), e).frequency, 0.004); gearGain = new Dial(e.gain, 0.04, 2e-4); }
      return { g, teeth: n, f: new Dial(o.frequency, 0.004), gear, gain: new Dial(g0.gain, 0.04, 2e-4), gearGain, hiss: new Dial(hg.gain, 0.05, 2e-4), band: new Dial(band.frequency, 0.05) };
    });
    const r = gain(this.dull), rs = loop(L.roll, 0, r); this.roll = new Dial(rs.playbackRate, 0.02); this.rollGain = new Dial(r.gain, 0.05, 2e-4); const s = gain(this.dull), sf = filter('bandpass', 900, 3.2, s); loop(L.hush, 0.9, sf); this.scrub = new Dial(s.gain, 0.05, 2e-4); this.squeal = new Dial(sf.frequency, 0.03); this.near = new Dial(this.dull.frequency, 0.05); this.side = new Dial(this.pan.pan, 0, 0.01);
  }
  /** `speed`: how fast the match runs. Slow motion lowers every pitch, as in a slowed-down film. */
  set(b: Bot, speed: number, loud: number, pan: number, dull: number, omni: boolean, t = this.ctx.currentTime) {
    let any = 0; this.voices.forEach((v, i) => {
      const { rpm, load } = b.gangs[i], full = v.g.half ? 200 : v.g.cart, x = Math.min(1.25, rpm / full), n = Math.sqrt(v.g.motors), a = x < 0.01 ? 0 : 0.09 * SHARE[v.g.role] * n * x ** 0.75 * (0.32 + 0.68 * load); any = Math.max(any, a);
      v.gain.to(a, t, 0.1); v.hiss.to(a * 0.55 * Math.min(1, x), t, 0.1); if (!a) return; v.f.to(Math.max(0.5, (v.g.half ? ROTOR_HALF : ROTOR) * x * speed), t, 0.1); v.band.to(v.g.role === 'intake' ? Math.min(3200, 250 + 650 * x * speed) : Math.min(9000, 500 + 2600 * x * speed), t, 0.1); v.gear?.to(Math.max(0.05, (rpm / 60) * v.g.ext * speed), t, 0.1); v.gearGain?.to(a * 0.75, t, 0.1); // motor level and pitch glide: about 100 ms, never a jump
    });
    const w = Math.min(1, b.wheel / 7), r = omni && b.wheel > 0.15 ? 0.09 * w ** 0.8 : 0, s = b.slip > 0.3 && b.z < 0.12 ? 0.36 * Math.min(1, (b.slip - 0.3) / 1.2) ** 0.7 : 0; any = Math.max(any, r, s); this.rollGain.to(r, t, 0.1); if (r) this.roll.to(Math.max(0.1, Math.min(3, (b.wheel / 4) * speed)), t, 0.1); this.scrub.to(s, t, 0.1); if (s) this.squeal.to((620 + 330 * Math.min(2, b.slip)) * Math.sqrt(speed), t, 0.1);
    this.near.to(Math.min(dull, 1500), t, 0.1); this.side.to(pan, t, 0.1); const g = this.bus.gain; g.cancelScheduledValues(t); g.setTargetAtTime(any ? loud : 0, t, 0.1); g.setTargetAtTime(0, t + 0.22, 0.1); this.quiet = !any; // near silence when the robot stands still, faded gently
  }
  end() { const t = this.ctx.currentTime, g = this.bus.gain; g.cancelScheduledValues(t); g.setTargetAtTime(0, t, 0.04); for (const s of this.stops) s.stop(t + 0.3); this.stops[0]?.addEventListener('ended', () => this.pan.disconnect()); } // a robot never stops abruptly
}

// ---------- a match ----------
const PHASES: Record<string, Status['phase']> = { Autonomous: 'auton', 'Autonomous over': 'pause', 'Driver control': 'driver', Settling: 'settling', 'Final score': 'done' };
const SIGNALS = new Set<Shot>(['bell', 'change', 'pause', 'warning', 'buzzer', 'count', 'flag']), /** at most about four contact sounds at once; tokens grow back between them */ CROWD = 4, RATE = 26;
export class MatchSound {
  private ear: Ear | null = null; private voices: (RobotVoice | null)[] = []; private desk: Desk | null = null; private drawn = 0; private tokens = CROWD; private tokenAt = 0; private last = new Map<string, number>(); private signal: { gain: GainNode; until: number }[] = []; private busy = 0; private at = -1; private rate = 0;
  /** What was played, newest last, for tests in a browser. */ log: { s: Shot; t: number; v: number }[] | null = null;
  constructor(private ears: () => Ears, private you: () => number) {}
  private setup(ready: Ready, setup: Setup) { if (this.ear?.fits(ready, setup)) return this.ear; this.end(); try { this.ear = new Ear(ready, setup); } catch { this.ear = null; } /* a replay from another version may lack parts */ return this.ear; }
  /** Silence, now. */ end() { for (const v of this.voices) v?.end(); this.voices = []; this.ear = null; this.hush(); }
  private hush() { for (const s of this.signal) if (this.desk && s.until > this.desk.ctx.currentTime) s.gain.gain.setTargetAtTime(0, this.desk.ctx.currentTime, 0.04); this.signal = []; }
  /** One picture of a live match, from this computer or over the network. */
  frame(m: Extract<FromWorker, { t: 'frame' }>, ready: Ready | null, setup: Setup | null) {
    if (!ready || !setup || !sound().on) return; const e = this.setup(ready, setup), s = m.status; if (!e) return; if (m.time < this.at - 1e-6) this.hush(); this.at = m.time;
    this.play(e.feed({ time: m.time, speed: m.speed, phase: s.phase, clock: s.clock, buf: m.buf, robots: s.robots, broken: s.violations.length, taps: m.taps }), m.speed, m.time);
  }
  /** The picture `i` of a recording that plays at `speed`. Call it only while it plays, not while somebody drags the slider. */
  replay(c: { at(i: number): Float32Array; time(i: number): number; clock(i: number): number; phase(i: number): string }, i: number, speed: number, broken: number, ready: Ready | null, setup: Setup | null) {
    if (!ready || !setup || !sound().on) return; const e = this.setup(ready, setup); if (!e) return; const t = c.time(i); if (t < this.at - 1e-6) this.hush(); const from = t < this.at || t > this.at + 0.13 || i < 1 ? i : Math.max(0, i - 8); // every picture on the way there, also at double speed
    for (let k = from; k <= i; k++) { const T = c.time(k); if (T <= this.at && k < i) continue; this.play(e.feed({ time: T, speed, phase: PHASES[c.phase(k)] ?? 'driver', clock: c.clock(k), buf: c.at(k), broken }, k < 3), speed, T); } this.at = t;
  }
  /** A number of the countdown on the field. */ count() { const d = hear(), b = d && sample('count'); if (d && b) { shot(d, b, d.main, LEVEL('count')); this.log?.push({ s: 'count', t: -1, v: 1 }); } }
  private play(list: Heard[], speed: number, time: number) {
    const d = hear(true) ?? hear(); if (!d) { if (this.voices.length) { for (const v of this.voices) v?.end(); this.voices = []; } return; } this.desk = d; const ears = this.ears();
    for (const h of list) this.one(d, h, ears, time); if (!sound().robots || !this.ear) return; const now = d.ctx.currentTime; if (now - this.drawn < 0.028 && this.rate === speed) return; this.drawn = now; this.rate = speed;
    this.ear.bots.forEach((b, i) => { const on = speed > 0 && (b.gangs.some(g => g.rpm > 0) || b.wheel > 0.1 || b.slip > 0.3); let v = this.voices[i]; if (!v) { if (!on) return; v = this.voices[i] = new RobotVoice(d.ctx, d.robots, this.ear!.setup.robots[i].config); } else if (!on && v.quiet) return; const p = place(ears, b.x, b.y, b.z + 0.1); v.set(on ? b : STILL(b), speed || 1, p.loud * (i === this.you() ? 1 : 0.6), p.pan, p.dull, this.ear!.plans[i].omni); });
  }
  private one(d: Desk, h: Heard, ears: Ears, time: number) {
    const now = d.ctx.currentTime, field = SIGNALS.has(h.s); if (!field) {
      if (!sound().robots) return; this.tokens = Math.min(CROWD, this.tokens + (now - this.tokenAt) * RATE); this.tokenAt = now; const key = h.s + (h.by ?? ''); if (this.tokens < 1 || this.busy >= CROWD || now - (this.last.get(key) ?? -1) < 0.07) return; this.last.set(key, now); this.tokens--; // the same kind of hit, at most about once in 70 ms
    }
    const b = sample(h.s); if (!b) return; this.log?.push({ s: h.s, t: time, v: h.v }); if (this.log && this.log.length > 5000) this.log.shift();
    if (field) { const s = shot(d, b, d.main, LEVEL(h.s) * h.v); this.signal = [...this.signal.filter(x => x.until > now), { gain: s.gain, until: now + b.duration }]; return; }
    const p = place(ears, h.at![0], h.at![1], h.at![2]), foreign = h.by !== undefined && h.by !== this.you() ? 0.65 : 1, s = shot(d, b, d.robots, LEVEL(h.s) * h.v * p.loud * foreign, { pan: p.pan, rate: 0.94 + Math.random() * 0.12, dull: Math.min(p.dull, 2200 + 2500 * h.v) }); // a soft blow wakes fewer high tones, and none of them bright
    this.busy++; s.src.onended = () => { this.busy--; };
  }
}
const STILL = (b: Bot): Bot => ({ ...b, wheel: 0, slip: 0, gangs: b.gangs.map(() => ({ rpm: 0, load: 0 })) });
/** Louder and brighter when near; left and right as the camera sees it. */
export function place(e: Ears, x: number, y: number, z: number) { const dx = x - e.x, dy = y - e.y, dz = z - e.z, d = Math.hypot(dx, dy, dz); return { loud: 1.6 / (1 + (d / 2.6) ** 1.4), pan: 0.75 * ((dx * e.rx + dy * e.ry) / Math.max(0.9, d)), dull: 3200 + 8800 / (1 + (d / 2.4) ** 2) }; }
