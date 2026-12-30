// What a player's page and the multiplayer server say to each other, and how frames are packed.
import type { Alliance } from '../core/field.ts';
import type { Level } from '../core/ai.ts';
import type { RobotConfig } from '../core/robot.ts';
import { active, type Routine, type Step } from '../core/routine.ts';
import type { Pad } from '../core/session.ts';
import type { LoadItem } from '../core/match.ts';
import type { FromWorker, RobotView, Setup, Status } from '../worker/protocol.ts';
import type { GameId, LoadRequest } from '../games/game.ts';

/** Set in the page for the web, where an update leaves pages of different age open. */ declare const __BUILD__: number | undefined;
export const VERSION: number = typeof __BUILD__ === 'number' ? __BUILD__ : 6;
/** Seconds between autonomous and driver control. */
export const PAUSE = 3;
/** The computer level that drives for somebody when the match has none of its own. */
export const STAND_IN: Level = 'medium';
/** Largest routine a player may bring: steps, points on one path and in all, and characters. */
export const ROUTINE = { steps: 120, points: 24, allPoints: 240, chars: 16000 };
/** Sensors a robot may bring to an online match, and how many of them may be cameras, which cost the most to simulate. */
export const SENSOR = { all: 20, cameras: 2 };
/** Why this robot has too many sensors for a match over the network, or null. */
export const tooManySensors = (r: RobotConfig) => { const n = r.sensors.length, c = r.sensors.filter(s => s.kind === 'vision' || s.kind === 'aivision').length; return n > SENSOR.all ? `An online match allows ${SENSOR.all} sensors, and this robot has ${n}.` : c > SENSOR.cameras ? `An online match allows ${SENSOR.cameras} cameras, and this robot has ${c}.` : null; };
/** What a player's robot does in autonomous. The routine is the red one, whichever side they play. */
export type Plan = { by: 'computer' } | { by: 'still' } | { by: 'routine'; routine: Routine };
/** Without what only the editor needs. */
export const slim = (r: Routine): Routine => ({ ...(r.game && { game: r.game }), name: r.name.slice(0, 40), start: r.start, steps: active(r.steps).map(({ off: _off, note: _note, ...s }) => s as Step) });
export const tooLong = (r: Routine) => r.steps.length > ROUTINE.steps || r.steps.reduce((n, s) => n + (s.t === 'path' ? s.points.length : 0), 0) > ROUTINE.allPoints || r.steps.some(s => s.t === 'path' && s.points.length > ROUTINE.points) || JSON.stringify(r).length > ROUTINE.chars;
export type Size = 1 | 2; // robots per alliance
export type ToServer =
  | { t: 'hello'; v: number; name: string; /** from an earlier `welcome`, to come back as the same player */ token?: string; /** the join secret, when the server is open to the internet */ secret?: string }
  | { t: 'name'; name: string }
  | { t: 'queue'; size: Size; /** plays with computer robots when too few people come */ fill: Level | null; /** wants an autonomous period. A queue match has one when everybody in it does */ auton?: boolean; /** the game to play; missing: Override */ game?: GameId; robot: RobotConfig }
  | { t: 'create'; size: Size; fill: Level | null; auton?: boolean; /** the game to play; missing: Override */ game?: GameId; robot: RobotConfig }
  | { t: 'join'; code: string; robot: RobotConfig }
  | { t: 'side'; side: Alliance } | { t: 'fill'; fill: Level | null } | { t: 'size'; size: Size } | { t: 'auton'; on: boolean }
  | { t: 'bot'; seat: number; /** the computer for that seat, or null to take it away. Only the host of a room may do this */ level: Level | null }
  | { t: 'ready'; on: boolean; robot: RobotConfig; plan?: Plan }
  | { /** the host shows somebody out */ t: 'kick'; seat: number } | { /** the host chooses another game */ t: 'game'; game: GameId } | { /** the host shows the room to everybody on this server, or hides it */ t: 'list'; on: boolean }
  | { t: 'leave' }
  | { t: 'pad'; pad: Pad; /** over a line that loses and swaps messages: which one this is, and how often each button was pressed so far */ n?: number; hits?: number[] } | { t: 'load'; loader: number; item: LoadItem; color: 'any' | 'R' | 'B' | 'Y'; flip: boolean; grayUp: boolean } | { t: 'sleeve'; loader: number; up: boolean } | { /** a match load in the other games */ t: 'bring'; q: LoadRequest }
  | { t: 'ping'; at: number } | { t: 'got'; /** frames that arrived on this connection so far. Tells the server how far behind the line is */ n: number };
export interface SeatView { side: Alliance; name: string | null; /** the computer plays it now */ ai: Level | null; /** a computer the host put on this seat */ bot: Level | null; /** the player here made the room and sets the match */ host: boolean; ready: boolean; online: boolean; you: boolean; robot: string }
export interface RoomView { code: string; private: boolean; game: GameId; size: Size; fill: Level | null; /** begins with autonomous */ auton: boolean; phase: 'wait' | 'play' | 'over'; seats: SeatView[]; /** seconds left to press Ready */ left: number | null; /** every field is taken, so it starts later */ busy: boolean; /** others on this server see it in their list */ listed: boolean }
/** A room that anybody can join. */
export interface OpenRoom { code: string; game: GameId; /** who made it */ name: string; /** null: not signed in */ rating: number | null; size: Size; people: number; free: number }
export interface LobbyView {
  name: string; online: number; waiting: Record<Size, number>;
  queue: { size: Size; place: number; waiting: number; game: GameId; fill: Level | null; auton: boolean; /** seconds until computer robots fill the gaps */ fillIn: number | null } | null;
  room: RoomView | null; /** other rooms on this server that show themselves */ rooms: OpenRoom[]; /** links others can join with. Only told to players on the host's own computer */ links: string[];
}
export type FromServer =
  | { t: 'welcome'; v: number; token: string } | ({ t: 'lobby' } & LobbyView)
  | { t: 'match'; /** 32 hex digits, the same for everybody in it */ id?: string; setup: Setup; ready: Extract<FromWorker, { t: 'ready' }>; /** seconds until it starts. 0 when it already runs */ startsIn: number }
  | { t: 'status'; full: boolean; /** what changed */ status: Partial<Status>; /** what changed about each robot */ robots?: Partial<RobotView>[] }
  | { t: 'note'; text: string; /** why you could not get into a room */ join?: boolean } | { /** you had to leave the room */ t: 'out'; text: string } | { t: 'pong'; at: number };
/** Reasons the server closes a connection for good. */
export const CLOSED = { elsewhere: 4001, version: 4002, secret: 4003, abuse: 4004, full: 4005, stopped: 4006, /** the page with the room went away and may come back */ away: 4007, /** nobody answers to this code, no way between the two networks, the meeting point cannot be reached */ nobody: 4010, blocked: 4011, offline: 4012, /** no direct way, and the server has no allowance left today to pass things on */ used: 4013 } as const;

// ---------- status ----------
const DIGITS: Record<string, number> = { heading: 1, speed: 1, lift: 1, wrist: 0, volts: 1, slip: 0, rpm: 0, amps: 1, temp: 0 };
/** Finds what changed since it was last told, for one person, with no more digits than the page shows. */
export class Teller {
  private said = new Map<string, string>();
  clear() { this.said.clear(); }
  private news(o: object, at: string) { const out: Record<string, unknown> = {}; for (const [k, v] of Object.entries(o)) { const text = JSON.stringify(v, (q, x) => (typeof x === 'number' && !Number.isInteger(x) ? +x.toFixed(DIGITS[q || k] ?? 2) : x)); if (text !== undefined && this.said.get(at + k) !== text) { this.said.set(at + k, text); out[k] = JSON.parse(text); } } return out; }
  /** Null when nothing changed. `robot` is the person's own. Of the others only what everybody can see is told. */
  tell(s: Status, robot: number): Extract<FromServer, { t: 'status' }> | null {
    const full = !this.said.size, { robots, ...rest } = s, status = this.news(rest, '') as Partial<Status>, bots = robots.map((r, i) => this.news(i === robot ? r : { ...r, motors: [], sensors: [], beams: [], odom: null, step: -2, ran: null, slip: 0 }, `${i}.`) as Partial<RobotView>), some = bots.some(b => Object.keys(b).length);
    return full || some || Object.keys(status).length ? { t: 'status', full, status, ...(some ? { robots: bots } : {}) } : null;
  }
}
/** The other end of `Teller`: a new status with the news in it, or null while the first whole one is missing. */
export const heed = (old: Status | null, m: Extract<FromServer, { t: 'status' }>): Status | null => (m.full ? { ...m.status, robots: m.robots ?? [] } as Status : old && { ...old, ...m.status, robots: m.robots ? old.robots.map((r, i) => ({ ...r, ...m.robots![i] })) : old.robots });

// ---------- frames ----------
// A frame is the pose of every body and the angle of every wheel. Most pins and cups stand still, so only what moved
// since the last frame is sent: positions in steps of 0.15 mm, turns in steps of 1/32767.
const POS = 32767 / 5, ROT = 32767, HEAD = 30;
export interface Moment { time: number; clock: number; wall: number; speed: number }
export class Packer {
  private last: Int16Array | null = null; private now = new Int16Array(0);
  /** `step` holds what changed since the last call; `whole` everything, for somebody who needs a fresh start. Both lead to the same picture. */
  pack(f: Float32Array, nbody: number, m: Moment, whole: boolean): { step: Uint8Array | null; whole: Uint8Array | null } {
    const n = nbody * 7; if (this.now.length !== n) { this.now = new Int16Array(n); this.last = null; } const q = this.now, first = !this.last;
    for (let i = 0; i < n; i++) q[i] = Math.max(-32767, Math.min(32767, Math.round(f[i] * (i % 7 < 3 ? POS : ROT))));
    const last = (this.last ??= q.slice()), all = Array.from({ length: nbody }, (_, b) => b), moved = all.filter(b => { for (let i = b * 7; i < b * 7 + 7; i++) if (Math.abs(q[i] - last[i]) > 1) return true; return false; });
    for (const b of moved) for (let i = b * 7; i < b * 7 + 7; i++) last[i] = q[i];
    const build = (list: number[], kind: number) => {
      const out = new Uint8Array(HEAD + Math.ceil(nbody / 8) + list.length * 14 + (f.length - n) * 4), v = new DataView(out.buffer); let o = HEAD + Math.ceil(nbody / 8);
      v.setUint8(0, kind); v.setUint8(1, m.speed ? 1 : 0); v.setUint16(2, nbody); v.setUint16(4, f.length - n); v.setFloat64(6, m.time); v.setFloat64(14, m.clock); v.setFloat64(22, m.wall);
      for (const b of list) { out[HEAD + (b >> 3)] |= 1 << (b & 7); for (let i = b * 7; i < b * 7 + 7; i++, o += 2) v.setInt16(o, last[i]); }
      for (let i = n; i < f.length; i++, o += 4) v.setFloat32(o, f[i]); return out;
    };
    return { step: first ? null : build(moved, 1), whole: whole || first ? build(all, 0) : null };
  }
}
/** Makes whole frames small again for one line that may lose some. Each frame holds everything that changed since the
 * last one that surely arrived, so it can be used after any later one, and a lost frame leaves nothing wrong behind. */
export class Thinner {
  private last = new Int16Array(0); private at = new Uint32Array(0); private k = 0;
  /** `whole` comes from `Packer`. `got` is the number of the newest frame that arrived. */
  next(whole: Uint8Array, got: number): Uint8Array {
    const v = new DataView(whole.buffer, whole.byteOffset, whole.length), nbody = v.getUint16(2), mask = Math.ceil(nbody / 8), from = HEAD + mask, tail = from + nbody * 14, k = ++this.k; if (this.at.length !== nbody) { this.last = new Int16Array(nbody * 7); this.at = new Uint32Array(nbody).fill(k); }
    const list: number[] = []; for (let b = 0; b < nbody; b++) { for (let i = 0; i < 7; i++) { const x = v.getInt16(from + b * 14 + i * 2); if (x !== this.last[b * 7 + i]) { this.last[b * 7 + i] = x; this.at[b] = k; } } if (this.at[b] > got) list.push(b); }
    const at = HEAD + 8 + mask, out = new Uint8Array(at + list.length * 14 + whole.length - tail), w = new DataView(out.buffer); out.set(whole.subarray(0, HEAD)); out[0] = 2; w.setUint32(HEAD, k); w.setUint32(HEAD + 4, got);
    list.forEach((b, i) => { out[HEAD + 8 + (b >> 3)] |= 1 << (b & 7); out.set(whole.subarray(from + b * 14, from + b * 14 + 14), at + i * 14); }); out.set(whole.subarray(tail), at + list.length * 14); return out;
  }
}
export class Unpacker {
  private q: Int16Array | null = null; /** number of the newest frame, where they are numbered */ got = 0;
  /** Null while it still waits for a whole frame, and for one that is older than the last. */
  unpack(b: ArrayBuffer): (Moment & { buf: Float32Array }) | null {
    const v = new DataView(b), kind = v.getUint8(0), nbody = v.getUint16(2), turns = v.getUint16(4), n = nbody * 7, at = kind === 2 ? HEAD + 8 : HEAD, has = (k: number) => v.getUint8(at + (k >> 3)) & (1 << (k & 7)), fresh = this.q?.length !== n;
    if (kind === 2) { const k = v.getUint32(HEAD), all = () => { for (let i = 0; i < nbody; i++) if (!has(i)) return false; return true; }; if (k <= this.got || ((fresh || v.getUint32(HEAD + 4) > this.got) && !all())) return null; this.got = k; } else if (kind && fresh) return null;
    if (!kind || fresh) this.q = new Int16Array(n); const q = this.q!;
    let o = at + Math.ceil(nbody / 8); for (let k = 0; k < nbody; k++) if (has(k)) for (let i = k * 7; i < k * 7 + 7; i++, o += 2) q[i] = v.getInt16(o);
    const buf = new Float32Array(n + turns); for (let i = 0; i < n; i++) buf[i] = q[i] / (i % 7 < 3 ? POS : ROT); for (let i = n; i < buf.length; i++, o += 4) buf[i] = v.getFloat32(o);
    return { speed: v.getUint8(1), time: v.getFloat64(6), clock: v.getFloat64(14), wall: v.getFloat64(22), buf };
  }
}
