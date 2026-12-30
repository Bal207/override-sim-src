// Recording a match so it can be watched again, and turning the recording into a file and back. No page code in here.
//
// A recording holds only what the eye sees: where every body is, about 50 times a second, and the score whenever it changes.
// The file is "OSRP", the version, a flag, a checksum, and then (compressed) a JSON header, the frames and any imported CAD.
// A file can come from anybody, so everything in it is checked and copied field by field before the page sees it.
import { gameOf } from '../games/index.ts';
import { upgradeRobot, type RobotConfig } from '../core/robot.ts';
import type { Alliance, Color } from '../core/field.ts';
import type { FromWorker, RobotSetup, Setup, Status } from '../worker/protocol.ts';

export const VERSION = 1, EXT = '.simreplay';
const MAGIC = [0x4f, 0x53, 0x52, 0x50], HEAD = 10, POS = 32767 / 5, ROT = 32767, TURN = 1000, BLOCK = 64;
/** Limits for files. Real ones stay far below. */
const MOST = { file: 300e6, open: 700e6, header: 80e6, bodies: 1500, turns: 400, frames: 400_000, robots: 8, looks: 100_000, triangles: 400_000, cads: 60 };
type Ready = Extract<FromWorker, { t: 'ready' }>;
/** What changes now and then: the score, what is on the goals, broken rules. */
export type Look = Pick<Status, 'phase' | 'red' | 'blue' | 'bonus' | 'awp' | 'goals' | 'toggles' | 'loads' | 'violations' | 'endgame' | 'final'> & Pick<Status, 'awpNow' | 'play'>;

/** One moment. `q`: seven numbers for each body in `ids`; without `ids`, for all of them. */
interface Row { t: number; clock: number; phase: number; ids: Uint16Array | null; q: Int16Array; turn: Int32Array }
/** The frames of a recording. Only bodies that moved are kept, with a full picture every `BLOCK` frames to start from. */
export class Clip {
  phases: string[] = []; looks: { i: number; json: string }[] = []; /** the start is missing, because the recording got too long */ cut = false;
  private blocks: Row[][] = []; private last: Int16Array | null = null; private count = 0; private lookAt = -1; private seen: [number, Look] | null = null;
  private pos = -1; private now = new Int16Array(0); private kept = new Map<number, Float32Array>();
  constructor(readonly nbody: number, readonly turns: number, /** frames kept, at most */ private most = 60_000) {}
  get length() { return this.count; }
  private row(i: number) { return this.blocks[i >> 6][i & 63]; }
  time(i: number) { return this.row(i).t; } clock(i: number) { return this.row(i).clock; } phase(i: number) { return this.phases[this.row(i).phase]; }
  get seconds() { return this.count ? this.time(this.count - 1) - this.time(0) : 0; }
  /** Bytes it takes in memory, roughly. */
  get bytes() { let n = 0; for (const b of this.blocks) for (const r of b) n += 120 + r.q.byteLength + r.turn.byteLength + (r.ids?.byteLength ?? 0); for (const l of this.looks) n += l.json.length * 2; return n; }
  add(t: number, clock: number, phase: string, buf: Float32Array) {
    const n = this.nbody * 7; if (buf.length !== n + this.turns || (this.count && t <= this.time(this.count - 1))) return false;
    const q = new Int16Array(n), turn = new Int32Array(this.turns); for (let i = 0; i < n; i++) q[i] = Math.max(-32767, Math.min(32767, Math.round(buf[i] * (i % 7 < 3 ? POS : ROT)))); for (let i = 0; i < this.turns; i++) turn[i] = Math.max(-2e9, Math.min(2e9, Math.round(buf[n + i] * TURN)));
    const was = this.last, ids: number[] = []; if (was) for (let b = 0; b < this.nbody; b++) for (let i = b * 7; i < b * 7 + 7; i++) if (Math.abs(q[i] - was[i]) > 1) { ids.push(b); break; }
    let p = this.phases.indexOf(phase); if (p < 0) p = this.phases.push(phase) - 1; this.put(t, clock, p, was ? ids : null, q, turn); return true;
  }
  /** `q` is the whole picture; of it only `ids` are taken over. */
  private put(t: number, clock: number, phase: number, ids: number[] | null, q: Int16Array, turn: Int32Array) {
    if (!this.last || !ids) this.last = q.slice(); else for (const b of ids) for (let i = b * 7; i < b * 7 + 7; i++) this.last[i] = q[i];
    if (this.count % BLOCK === 0) { this.blocks.push([]); ids = null; } let out = this.last; if (!ids) out = this.last.slice(); else { out = new Int16Array(ids.length * 7); ids.forEach((b, k) => out.set(q.subarray(b * 7, b * 7 + 7), k * 7)); }
    this.blocks.at(-1)!.push({ t, clock, phase, ids: ids && Uint16Array.from(ids), q: out, turn }); this.count++;
    if (this.count > this.most && this.blocks.length > 1) { this.blocks.shift(); this.count -= BLOCK; this.cut = true; this.pos = -1; this.kept.clear(); this.seen = null; for (const l of this.looks) l.i -= BLOCK; while (this.looks.length > 1 && this.looks[1].i <= 0) this.looks.shift(); }
  }
  /** Remembers the score as of the newest frame, if it changed. Looks at it ten times a second, and always when `now`. */
  note(s: Status, now = false) {
    if (!this.count) return; const t = this.time(this.count - 1), l = this.looks.at(-1); if (!now && l && this.lookAt >= 0 && t - this.lookAt < 0.1) return; this.lookAt = t;
    const json = JSON.stringify(lookOf(s), (_, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1000) / 1000 : v)); if (l?.json === json) return; if (l?.i === this.count - 1) l.json = json; else this.looks.push({ i: this.count - 1, json }); this.seen = null;
  }
  /** Which entry of `looks` holds at frame `i`. */
  lookIndex(i: number) { let a = 0, b = this.looks.length - 1; while (a < b) { const m = (a + b + 1) >> 1; if (this.looks[m].i <= i) a = m; else b = m - 1; } return this.looks.length ? a : -1; }
  look(i: number): Look | null { const k = this.lookIndex(i); if (k < 0) return null; if (this.seen?.[0] !== k) this.seen = [k, JSON.parse(this.looks[k].json) as Look]; return this.seen[1]; }
  /** The whole picture of one frame, as the scene wants it. */
  at(i: number): Float32Array {
    const old = this.kept.get(i); if (old) return old; const start = i - (i & 63); if (this.pos > i || this.pos < start) { this.now = this.row(start).q.slice(); this.pos = start; }
    while (this.pos < i) { const r = this.row(++this.pos); if (!r.ids) this.now.set(r.q); else r.ids.forEach((b, k) => { for (let j = 0; j < 7; j++) this.now[b * 7 + j] = r.q[k * 7 + j]; }); }
    const n = this.nbody * 7, out = new Float32Array(n + this.turns), turn = this.row(i).turn; for (let j = 0; j < n; j++) out[j] = this.now[j] / (j % 7 < 3 ? POS : ROT); for (let j = 0; j < this.turns; j++) out[n + j] = turn[j] / TURN;
    this.kept.set(i, out); if (this.kept.size > 6) this.kept.delete(this.kept.keys().next().value!); return out;
  }
  /** The place, counted in frames, that lies `t` seconds after the start. */
  place(t: number) { const n = this.count - 1, to = this.time(0) + t; if (to <= this.time(0) || n < 1) return 0; if (to >= this.time(n)) return n; let a = 0, b = n; while (b - a > 1) { const m = (a + b) >> 1; if (this.time(m) <= to) a = m; else b = m; } return a + (to - this.time(a)) / (this.time(b) - this.time(a)); }
  /** Seconds from the start to a place counted in frames. */
  when(p: number) { const i = Math.min(this.count - 1, Math.floor(p)), j = Math.min(this.count - 1, i + 1); return this.time(i) + (p - i) * (this.time(j) - this.time(i)) - this.time(0); }
  pack(): Uint8Array {
    const w = new Writer(), n = this.nbody * 7, was = new Int16Array(n), turn = new Int32Array(this.turns); let t = 0, clock = 0;
    for (const b of this.blocks) for (const r of b) {
      const T = Math.round(r.t * 1e4), C = Math.round(r.clock * 100); w.int(T - t); w.int(C - clock); t = T; clock = C; w.uint(r.phase);
      const ids: number[] = [], from: number[] = []; if (r.ids) r.ids.forEach((id, k) => { ids.push(id); from.push(k * 7); }); else for (let id = 0; id < this.nbody; id++) for (let j = id * 7; j < id * 7 + 7; j++) if (r.q[j] !== was[j]) { ids.push(id); from.push(id * 7); break; }
      w.uint(ids.length); let prev = -1; ids.forEach((id, k) => { w.uint(id - prev - 1); prev = id; for (let j = 0; j < 7; j++) { const v = r.q[from[k] + j]; w.int(v - was[id * 7 + j]); was[id * 7 + j] = v; } });
      for (let j = 0; j < this.turns; j++) { w.int(r.turn[j] - turn[j]); turn[j] = r.turn[j]; }
    }
    return w.done();
  }
  static unpack(bytes: Uint8Array, nbody: number, turns: number, count: number, phases: string[]): Clip {
    const c = new Clip(nbody, turns, Infinity), r = new Reader(bytes), q = new Int16Array(nbody * 7); let turn = new Int32Array(turns), t = 0, clock = 0, before = -Infinity; c.phases = phases;
    for (let f = 0; f < count; f++) {
      t += r.int(); clock += r.int(); const phase = r.uint(), n = r.uint(); if (t <= before || !Number.isSafeInteger(t) || !Number.isSafeInteger(clock) || phase >= phases.length || n > nbody) throw broken(); before = t;
      const ids: number[] = []; let id = -1; for (let k = 0; k < n; k++) { id += r.uint() + 1; if (id >= nbody) throw broken(); ids.push(id); for (let j = id * 7; j < id * 7 + 7; j++) { const v = q[j] + r.int(); if (v < -32767 || v > 32767) throw broken(); q[j] = v; } }
      turn = turn.slice(); for (let j = 0; j < turns; j++) { const v = turn[j] + r.int(); if (Math.abs(v) > 2.1e9) throw broken(); turn[j] = v; } c.put(t / 1e4, clock / 100, phase, f ? ids : null, q, turn);
    }
    if (!r.end) throw broken(); return c;
  }
}
const lookOf = (s: Status): Look => ({ phase: s.phase, red: s.red, blue: s.blue, bonus: s.bonus, awp: s.awp, goals: s.goals, toggles: s.toggles, loads: s.loads, violations: s.violations, endgame: s.endgame, final: s.final, ...(s.awpNow ? { awpNow: s.awpNow } : {}), ...(s.play ? { play: s.play } : {}) });
/** A look as the status the page is used to, with nothing told about motors and sensors. */
export const statusOf = (l: Look, phase: Status['phase'] = l.phase): Status => ({ ...l, phase, clock: 0, elapsed: 0, warnings: [], robots: [], rate: 1, codeReady: true });

/** Numbers of any size in as few bytes as they need. Small ones, also negative ones, take one byte. */
class Writer {
  private b = new Uint8Array(1 << 16); private n = 0;
  uint(v: number) { if (this.n + 10 > this.b.length) { const b = new Uint8Array(this.b.length * 2); b.set(this.b); this.b = b; } while (v > 127) { this.b[this.n++] = (v % 128) | 128; v = Math.floor(v / 128); } this.b[this.n++] = v; }
  int(v: number) { this.uint(v < 0 ? -v * 2 - 1 : v * 2); }
  done() { return this.b.slice(0, this.n); }
}
class Reader {
  private o = 0; constructor(private b: Uint8Array) {} get end() { return this.o === this.b.length; }
  uint() { let v = 0, k = 1; for (let i = 0; i < 8; i++) { if (this.o >= this.b.length) throw broken(); const x = this.b[this.o++]; v += (x & 127) * k; if (x < 128) return v; k *= 128; } throw broken(); }
  int() { const v = this.uint(); return v % 2 ? -(v + 1) / 2 : v / 2; }
}

// ---------- a whole replay ----------
export interface CadData { id: string; pos: Float32Array; col: Uint8Array }
export interface Replay { setup: Setup; ready: Ready; clip: Clip; /** ISO date and time it was played */ date: string }
/** What went wrong with a file, in words for the user. */
export class ReplayError extends Error {}
const broken = () => new ReplayError('This replay file is damaged. Copy or download it again.');
/** The match without what a viewer does not need: names of people, routines and code stay out. */
export const bareSetup = (u: Setup): Setup => ({ ...(u.game ? { game: u.game } : {}), kind: u.kind, robots: u.robots.map((r): RobotSetup => ({ alliance: r.alliance, start: { x: r.start.x, y: r.start.y, heading: r.start.heading }, config: r.config, driver: 'none', ...(r.ai ? { ai: r.ai } : {}) })), objects: u.objects, seed: 0, variation: null, fieldCentric: false, practice: u.practice, bare: u.bare, ...(u.skipAuton ? { skipAuton: true } : {}), ...(u.you ? { you: u.you } : {}) });
export const gameName = (u: Setup) => gameOf(u.game).name;
/** Such as `push-back-2025-12-25-red-45-blue-30`. Says nothing about who played. */
export function fileName(r: Replay): string {
  const l = r.clip.look(r.clip.length - 1), d = new Date(r.date), two = (n: number) => String(n).padStart(2, '0'), day = Number.isNaN(+d) ? '' : `-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, game = gameName(r.setup).toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `${game}${r.setup.kind.startsWith('skills') ? '-skills' : r.setup.kind === 'practice' ? '-practice' : ''}${day}${!l ? '' : r.setup.kind.startsWith('skills') ? `-${l.red}-points` : `-red-${l.red}-blue-${l.blue}`}`;
}
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const joined = (l: Uint8Array[]) => { const out = new Uint8Array(l.reduce((a, b) => a + b.length, 0)); let o = 0; for (const b of l) { out.set(b, o); o += b.length; } return out; };
/** Sends bytes through a (de)compressor, and gives up when more than `most` come out. */
async function through(b: Uint8Array, s: CompressionStream | DecompressionStream, most = Infinity) {
  const w = s.writable.getWriter(), r = (s.readable as ReadableStream<Uint8Array>).getReader(), out: Uint8Array[] = []; let n = 0; const sent = w.write(b as Uint8Array<ArrayBuffer>).then(() => w.close()); sent.catch(() => {});
  for (;;) { const { done, value } = await r.read(); if (done) break; n += value.length; if (n > most) { void r.cancel().catch(() => {}); throw broken(); } out.push(value); } await sent; return joined(out);
}
/** The file. Frames that arrive while it is being made are not in it, so a match can be saved while it goes on. */
export async function encodeReplay(r: Replay, cad: CadData[] = []): Promise<Uint8Array<ArrayBuffer>> {
  const c = r.clip, { t: _, ...ready } = r.ready, used = cad.filter(d => r.setup.robots.some(q => q.config.cad.some(p => p.id === d.id)));
  const head = new TextEncoder().encode(JSON.stringify({ date: r.date, setup: bareSetup(r.setup), ready, nbody: c.nbody, turns: c.turns, frames: c.length, phases: c.phases, cut: c.cut, cad: used.map(d => ({ id: d.id, n: d.pos.length })) })).slice();
  const looks = new TextEncoder().encode(`[${c.looks.map(l => `[${Math.max(0, l.i)},${l.json}]`).join(',')}]`), frames = c.pack(), sizes = new Uint8Array(12), v = new DataView(sizes.buffer); [head, looks, frames].forEach((b, i) => v.setUint32(i * 4, b.length));
  let body = joined([sizes, head, looks, frames, ...used.flatMap(d => [new Uint8Array(d.pos.buffer, d.pos.byteOffset, d.pos.byteLength), d.col])]); const zip = typeof CompressionStream === 'function'; if (zip) body = await through(body, new CompressionStream('gzip'));
  const out = new Uint8Array(HEAD + body.length), o = new DataView(out.buffer); out.set(MAGIC); out[4] = VERSION; out[5] = zip ? 1 : 0; o.setUint32(6, crc(body)); out.set(body, HEAD); return out;
}

// ---------- reading ----------
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw broken(); return v as Obj; }, list = (v: unknown, most: number): unknown[] => { if (!Array.isArray(v) || v.length > most) throw broken(); return v; };
const num = (v: unknown, lo = -1e7, hi = 1e7) => { if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw broken(); return v; }, whole = (v: unknown, lo: number, hi: number) => { if (!Number.isInteger(v)) throw broken(); return num(v, lo, hi); }, str = (v: unknown, most = 300) => { if (typeof v !== 'string' || v.length > most) throw broken(); return v; };
const one = <T extends string>(v: unknown, of: readonly T[]): T => { if (!of.includes(v as T)) throw broken(); return v as T; }, SIDES = ['red', 'blue'] as const, COLORS = ['R', 'B', 'Y'] as const;
const both = <T>(v: unknown, f: (x: unknown) => T): Record<Alliance, T> => { const o = obj(v); return { red: f(o.red), blue: f(o.blue) }; };
/** A copy that holds nothing but plain data of a sensible size. */
function plain(v: unknown, big: number, depth = 0): unknown {
  if (depth > 12) throw broken(); if (v === null || typeof v === 'boolean') return v; if (typeof v === 'number') return num(v, -big, big); if (typeof v === 'string') return str(v, 600);
  if (Array.isArray(v)) return list(v, 4000).map(x => plain(x, big, depth + 1)); const out: Obj = {}, keys = Object.entries(obj(v)); if (keys.length > 200) throw broken(); for (const [k, x] of keys) { if (k === '__proto__' || k.length > 80) throw broken(); out[k] = plain(x, big, depth + 1); } return out;
}
function readLook(v: unknown): string {
  const o = obj(plain(v, 1e7)), text = (x: unknown) => str(x, 600);
  const l: Look = {
    phase: str(o.phase, 40) as Look['phase'], red: num(o.red), blue: num(o.blue), bonus: both(o.bonus, x => num(x)), awp: both(o.awp, x => x === true), endgame: o.endgame === true,
    goals: list(o.goals, 40).map(g => { const q = obj(g); return { red: num(q.red), blue: num(q.blue), yellow: num(q.yellow), owner: q.owner === null ? null : one(q.owner, SIDES), stack: list(q.stack, 100).map(p => { const s = obj(p); if (!('pin' in s)) return { cup: one(s.cup, ['gray', 'clear'] as const) }; const [a, b] = list(s.pin, 2); return { pin: [one(a, COLORS), one(b, COLORS)] as [Color, Color] }; }) }; }),
    toggles: (t => ({ W: one(t.W, COLORS), E: one(t.E, COLORS), S: one(t.S, COLORS), N: one(t.N, COLORS) }))(obj(o.toggles)), loads: both(o.loads, x => { const q = obj(x); return { R: num(q.R), B: num(q.B), Y: num(q.Y), cups: num(q.cups) }; }),
    violations: list(o.violations, 2000).map(x => { const q = obj(x); return { ...q, rule: text(q.rule), text: text(q.text), alliance: one(q.alliance, SIDES), severity: text(q.severity), ...(q.consequence === undefined ? {} : { consequence: text(q.consequence) }) } as unknown as Look['violations'][number]; }),
    final: o.final === null || o.final === undefined ? null : ({ ...obj(o.final), red: num(obj(o.final).red), blue: num(obj(o.final).blue) } as unknown as Look['final']),
  };
  if (o.awpNow) l.awpNow = obj(o.awpNow) as Look['awpNow']; if (o.play) { const p = obj(o.play); list(p.lines, 100); both(p.stock, x => Object.values(obj(x)).forEach(n => num(n))); if (p.tasks) both(p.tasks, x => list(x, 40).forEach(k => text(obj(k).text))); obj(p.board); l.play = p as unknown as Look['play']; } return JSON.stringify(l);
}
function readRobot(v: unknown): RobotSetup {
  const o = obj(v), s = obj(o.start), config = upgradeRobot(plain(o.config, 2000)) as RobotConfig | null; if (!config) throw broken();
  config.name = str(config.name, 200); if (config.drive.groups.length > 40 || config.drive.groups.some(g => g.wheels.length > 40) || config.sensors.length > 60 || config.cad.length > MOST.cads || config.lift.stages > 20) throw broken();
  return { alliance: one(o.alliance, SIDES), start: { x: num(s.x, -500, 500), y: num(s.y, -500, 500), heading: num(s.heading) }, config, driver: 'none', ...(typeof o.ai === 'string' ? { ai: str(o.ai, 20) as RobotSetup['ai'] } : {}) };
}
/** Reads a file. Throws a `ReplayError` that says what is wrong with it. */
export async function decodeReplay(file: Uint8Array): Promise<{ replay: Replay; cad: CadData[] }> {
  if (file.length < HEAD || MAGIC.some((b, i) => file[i] !== b)) throw new ReplayError('This is not a replay from this simulator. Replay files end in .simreplay.');
  if (file[4] > VERSION) throw new ReplayError('This replay was saved by a newer version of the simulator. Update this one, or reload the page, and open it again.'); if (file[4] < 1) throw broken(); if (file.length > MOST.file) throw new ReplayError('This replay file is too large to open.');
  let body: Uint8Array = file.subarray(HEAD); if (new DataView(file.buffer, file.byteOffset).getUint32(6) !== crc(body)) throw broken();
  if (file[5] === 1) { if (typeof DecompressionStream !== 'function') throw new ReplayError('This browser is too old to open replays. Use a current version of Chrome, Edge, Firefox or Safari.'); try { body = await through(body, new DecompressionStream('gzip'), MOST.open); } catch { throw broken(); } } else if (file[5] !== 0) throw broken();
  try {
    if (body.length < 12) throw broken(); const v = new DataView(body.buffer, body.byteOffset), size = [0, 4, 8].map(i => v.getUint32(i)); let o = 12; if (size[0] + size[1] > MOST.header) throw broken(); const take = (n: number) => { if (o + n > body.length) throw broken(); o += n; return body.subarray(o - n, o); }, text = (b: Uint8Array) => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b)) as unknown;
    const H = obj(text(take(size[0]))), rawLooks = list(text(take(size[1])), MOST.looks), packed = take(size[2]), nbody = whole(H.nbody, 1, MOST.bodies), turns = whole(H.turns, 0, MOST.turns), frames = whole(H.frames, 1, MOST.frames), body0 = (x: unknown) => whole(x, 0, nbody - 1);
    const S = obj(H.setup), game = S.game === undefined ? undefined : one(S.game, ['override', 'highstakes', 'pushback'] as const), robots = list(S.robots, MOST.robots).map(readRobot); if (!robots.length) throw broken();
    const R = obj(H.ready), kinds = list(R.kinds, nbody).map(k => str(k, 80)), ready: Ready = { t: 'ready', nbody: whole(R.nbody, nbody, nbody), kinds, pins: list(R.pins, nbody).map(p => { const q = obj(p); return { body: body0(q.body), top: one(q.top, COLORS), bottom: one(q.bottom, COLORS) }; }), cups: list(R.cups, nbody).map(body0), ...(R.game === undefined ? {} : { game: one(R.game, ['override', 'highstakes', 'pushback'] as const) }), ...(R.pieces === undefined ? {} : { pieces: list(R.pieces, nbody).map(p => { const q = obj(p); return { body: body0(q.body), kind: str(q.kind, 40), ...(q.color === undefined ? {} : { color: str(q.color, 20) }) }; }) }) };
    if ((ready.game ?? 'override') !== (game ?? 'override') || !robots.every((_, i) => kinds.includes(`r${i}_base`))) throw broken();
    const clip = Clip.unpack(packed, nbody, turns, frames, list(H.phases, 60).map(p => str(p, 60))); clip.cut = H.cut === true; let before = -1; clip.looks = rawLooks.map(l => { const [i, s] = list(l, 2); const k = whole(i, 0, frames - 1); if (k <= before) throw broken(); before = k; return { i: k, json: readLook(s) }; });
    if (!clip.looks.length) throw broken();
    // Imported parts get names of their own, so that a file cannot replace a part that is stored in this browser.
    const ids = new Map<string, string>(), cad = list(H.cad ?? [], MOST.cads).map((c, i): CadData => { const q = obj(c), n = whole(q.n, 9, MOST.triangles * 9); if (n % 9) throw broken(); const id = `replay-${Date.now().toString(36)}-${i}`; ids.set(str(q.id, 80), id); const pos = new Float32Array(take(n * 4).slice().buffer), col = take(n).slice(); if (!pos.every(x => Math.abs(x) < 1000)) throw broken(); return { id, pos, col }; });
    if (o !== body.length) throw broken(); robots.forEach((r, k) => r.config.cad.forEach((p, i) => { if (!Array.isArray(p.pos) || !Array.isArray(p.rot) || !Array.isArray(p.hull)) throw broken(); p.id = ids.get(p.id) ?? `replay-missing-${k}-${i}`; }));
    const you = S.you === undefined ? 0 : whole(S.you, 0, robots.length - 1), setup: Setup = { ...(game ? { game } : {}), kind: one(S.kind, ['h2h', 'skills-driver', 'skills-auton', 'practice'] as const), robots, objects: plain(S.objects, 1e7) as Setup['objects'], seed: 0, variation: null, fieldCentric: false, practice: 'driver', bare: S.bare === true, ...(S.skipAuton === true ? { skipAuton: true } : {}), ...(you ? { you } : {}) };
    return { replay: { setup, ready, clip, date: str(H.date, 40) }, cad };
  } catch (e) { throw e instanceof ReplayError ? e : broken(); }
}
