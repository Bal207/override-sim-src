// The direct line between two browsers, and how they come to have one. A friend knocks at the meeting point of a room, its
// host answers, both swap addresses there, and from then on nothing goes through anybody else. Where the networks allow no
// direct line and the page has a server, both meet in a pipe on it instead.
import { cloudUrl } from './cloud.ts';
import { CLOSED, VERSION } from './messages.ts';
import { Post, handshake, places, randomId, roomKeys, seal, text64, from64, unseal, type RoomKeys } from './meet.ts';
import { Pipe } from './pipe.ts';
import type { Dial, FriendLine, WireEvents } from './wire.ts';

/** Seconds: until nobody seems to have this code, for the same when the host was there before, to connect once the host has answered, and for a line that went quiet. */
export const TIME = { find: 12, again: 30, link: 14, /** the same when there is a pipe to fall back on */ relay: 8, quiet: 7, /** ms to collect addresses before the first message */ gather: 1200 };
/** Characters in one piece of a long message, and in a whole one. */
const PIECE = 12000, LONG = { fromHost: 2e6, fromGuest: 40000 }, FULL = 512 * 1024;
type Box = { offer?: string; answer?: string; more?: RTCIceCandidateInit | null; /** the pipe to meet in */ relay?: string };

/** Two channels: `sure` brings everything in order, `quick` leaves out what got lost. */
export class Line implements FriendLine {
  readonly pc: RTCPeerConnection; readonly lossy = true; private sure: RTCDataChannel; private quick: RTCDataChannel; private ended = false; private began = false; private part = ''; /** came while the second channel was still opening */ private early: string[] = []; private timer: ReturnType<typeof setTimeout> | undefined; private fresh: RTCIceCandidateInit[] = []; private gathered = false;
  constructor(private on: WireEvents, private most: number, private more: (c: RTCIceCandidateInit) => void) {
    const pc = (this.pc = new RTCPeerConnection({ iceServers: places().ice })); this.sure = pc.createDataChannel('sure', { negotiated: true, id: 0 }); this.quick = pc.createDataChannel('quick', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 }); this.quick.binaryType = 'arraybuffer';
    const up = () => { if (!this.began && this.open) { this.began = true; on.open(); for (const t of this.early.splice(0)) if (!this.ended) this.on.data(t); } }, gone = () => this.end(1006); this.sure.onopen = this.quick.onopen = up; this.sure.onclose = gone; this.quick.onmessage = e => { if (this.began && !this.ended) this.on.data(e.data); };
    this.sure.onmessage = e => {
      const d = e.data; if (this.ended) return; if (typeof d !== 'string' || !d) return this.end(1006); if (d[0] === '!') return this.end(+d.slice(1) || 1006); this.part += d.slice(1); if (this.part.length > this.most) return this.end(CLOSED.abuse); if (d[0] === '+') return; const t = this.part; this.part = ''; up(); if (this.began) this.on.data(t); else if (this.early.length < 20) this.early.push(t); else this.end(CLOSED.abuse);
    };
    pc.onconnectionstatechange = () => { const s = pc.connectionState; clearTimeout(this.timer); if (s === 'failed' || s === 'closed') gone(); else if (s === 'disconnected') this.timer = setTimeout(gone, TIME.quiet * 1000); };
    pc.onicecandidate = e => { if (e.candidate && this.gathered) this.more(e.candidate.toJSON()); };
  }
  get open() { return !this.ended && this.sure.readyState === 'open' && this.quick.readyState === 'open'; }
  /** This side's description, with the addresses found in a short while. Later ones follow by themselves. */
  async describe(d: RTCSessionDescriptionInit) { const { pc } = this; await pc.setLocalDescription(d); if (pc.iceGatheringState !== 'complete') await new Promise<void>(r => { const t = setTimeout(r, TIME.gather); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); r(); } }); }); this.gathered = true; return pc.localDescription!.sdp; }
  /** An address of the other side. It may come before its description. */
  add(c: RTCIceCandidateInit) { if (this.pc.remoteDescription) void this.pc.addIceCandidate(c).catch(() => {}); else if (this.fresh.length < 40) this.fresh.push(c); }
  async take(d: RTCSessionDescriptionInit) { await this.pc.setRemoteDescription(d); for (const c of this.fresh.splice(0)) this.add(c); }
  send(text: string, quick = false) {
    if (!this.open) return; try {
      if (quick) { if (this.quick.bufferedAmount < 64 * 1024) this.quick.send(text); return; } if (this.sure.bufferedAmount > FULL + LONG.fromHost) return this.end(1006); for (let i = 0; ; i += PIECE) { const last = i + PIECE >= text.length; this.sure.send((last ? '=' : '+') + text.slice(i, i + PIECE)); if (last) return; }
    } catch { this.end(1006); }
  }
  /** A picture. It is left out when earlier ones still wait: this line cannot take more. */
  frame(f: Uint8Array) { if (this.open && this.quick.bufferedAmount < 8 * 1024) try { this.quick.send(f as Uint8Array<ArrayBuffer>); } catch { /* closing */ } }
  /** Tells the other side why, then goes. */
  bye(code: number) { if (this.ended) return; try { if (this.sure.readyState === 'open') this.sure.send(`!${code}`); } catch { /* gone already */ } this.ended = true; clearTimeout(this.timer); const shut = () => this.pc.close(); this.sure.onclose = shut; setTimeout(shut, 4000); /* long enough to say it again when it gets lost */ }
  close() { this.ended = true; clearTimeout(this.timer); this.pc.close(); }
  private end(code: number) { if (this.ended) return; this.close(); this.on.close(code); }
}
/** Messages that came through more than one broker count once. */
class Once { private seen = new Set<string>(); fresh(id: unknown) { if (typeof id !== 'string' || id.length > 40 || this.seen.has(id)) return false; this.seen.add(id); if (this.seen.size > 2000) this.seen = new Set([...this.seen].slice(-1000)); return true; } }
const boxed = (v: Record<string, unknown> | null): Box | null => { if (!v) return null; const s = (x: unknown) => (typeof x === 'string' && x.length < 20000 ? x : undefined), m = v.more as RTCIceCandidateInit | undefined; return { offer: s(v.offer), answer: s(v.answer), ...(typeof v.relay === 'string' && /^[0-9a-f]{32}$/.test(v.relay) ? { relay: v.relay } : {}), ...(m && typeof m === 'object' && s(m.candidate) !== undefined ? { more: { candidate: m.candidate, sdpMid: s(m.sdpMid) ?? null, sdpMLineIndex: typeof m.sdpMLineIndex === 'number' ? m.sdpMLineIndex : null } } : {}) }; };

/** Rooms that this page could only reach through a pipe. Coming back it does not try the direct way again. */
const piped = new Set<string>();
/** A friend's way into the room with this code. `before`: it was there a moment ago, so it is worth waiting longer. */
export const visit = (code: string, before = false): Dial => on => {
  const id = randomId(), once = new Once(); let post: Post | null = null, line: Line | null = null, pipe: Pipe | null = null, relay = '', over = false, shared: CryptoKey | null = null, offer = '', answered = false, room: RoomKeys; const timers: ReturnType<typeof setTimeout>[] = [];
  const clean = () => { over = true; for (const t of timers) clearTimeout(t); clearInterval(knock); post?.close(); }, wire = () => pipe ?? line, bye = () => wire()?.bye(1000), fail = (c: number) => { if (over) return; clean(); removeEventListener('pagehide', bye); wire()?.close(); on.close(c); };
  const tell = async (b: Box) => { const k = shared; if (!k || !post) return; post.send(`${room.topic}/h`, await seal(room.key, { k: 'box', n: randomId(), id, box: text64(await seal(k, b)) })); }, hi = await_(async () => { const mine = await hands; if (over || shared || !post?.up) return; post.send(`${room.topic}/h`, await seal(room.key, { k: 'hi', n: randomId(), id, v: VERSION, pub: mine.pub })); });
  const hands = handshake(), knock = setInterval(() => { if (!shared) hi(); else if (relay) void tell({ relay }); else if (offer && !answered) void tell({ offer }); }, 1500);
  const events: WireEvents = { open: () => { clean(); on.open(); }, data: d => on.data(d), close: c => { removeEventListener('pagehide', bye); if (over) on.close(c); else fail(c === CLOSED.used ? c : CLOSED.blocked); } };
  /** No direct way. */
  const around = () => { if (over || pipe) return; if (!cloudUrl() || !shared) return fail(CLOSED.blocked); line?.close(); piped.add(code); on.step?.('No direct way to your friend. Connecting through the server…'); const id = randomId(16); pipe = new Pipe(id, shared, false, LONG.fromHost, events, () => { relay = id; void tell({ relay }); }); };
  const hear = async (_: string, b: Uint8Array) => {
    const m = await unseal(room.key, b); if (over || !m || !once.fresh(m.n)) return;
    if (m.k === 'yes' && !shared) {
      if (m.v !== VERSION) return fail(CLOSED.version); const s = await (await hands).with(m.pub, room); if (!s || shared || over) return; shared = s; clearTimeout(timers[0]); on.step?.('Found the room. Connecting…'); if (cloudUrl() && piped.has(code)) return around(); timers.push(setTimeout(around, (cloudUrl() ? TIME.relay : TIME.link) * 1000));
      const l = (line = new Line({ ...events, close: c => (over ? events.close(c) : around()) }, LONG.fromHost, c => void tell({ more: c }))); offer = await l.describe(await l.pc.createOffer()); if (!over && !pipe) void tell({ offer });
    } else if (m.k === 'box' && shared && line && !pipe) { const x = from64(m.box), v = x && boxed(await unseal(shared, x)); if (!v) return; if (v.answer && !answered) { answered = true; await line.take({ type: 'answer', sdp: v.answer }); } if (v.more) line.add(v.more); }
    else if (m.k === 'full') fail(CLOSED.full);
  };
  addEventListener('pagehide', bye); on.step?.('Looking for the room…'); timers.push(setTimeout(() => fail(post?.up ? CLOSED.nobody : CLOSED.offline), (before ? TIME.again : TIME.find) * 1000));
  void roomKeys(code).then(k => { room = k; if (!over) post = new Post(places().brokers, [`${k.topic}/${id}`], { hear: (t, b) => void hear(t, b).catch(() => {}), up: hi, down: () => { if (post?.dead && !shared && !before) fail(CLOSED.offline); } }); }).catch(() => fail(CLOSED.offline));
  return { send: (t, q) => wire()?.send(t, q), close: () => { const was = over; clean(); removeEventListener('pagehide', bye); if (was) wire()?.bye(1000); else wire()?.close(); }, get open() { return !!wire()?.open; }, lossy: true, get slow() { return !!pipe; } };
};
const await_ = (f: () => Promise<void>) => () => { void f().catch(() => {}); };

/** Most friends on the way in at once, and in all: more than a match has places, for those who come back while the old line still hangs. */
const GUESTS = { coming: 6, all: 8 };
/** The host's side of the meeting point. Lives as long as the room. */
export class Door {
  private post: Post | null = null; private over = false; private once = new Once(); private knocks = new Map<string, { shared: Promise<CryptoKey | null>; pub: string; line: Line | null; pipe: Pipe | null; ev: WireEvents | null; answer: string; at: number; in: boolean }>();
  constructor(code: string, private on: { /** a friend stands in the door */ guest(l: FriendLine): WireEvents; /** whether friends can find the room */ found(ok: boolean): void; /** somebody knocked with a page of another version */ other?(): void }) {
    void roomKeys(code).then(k => { if (!this.over) this.post = new Post(places().brokers, [`${k.topic}/h`], { hear: (_, b) => void this.hear(k, b).catch(() => {}), up: () => on.found(true), down: () => on.found(!!this.post?.up) }); }).catch(() => on.found(false));
  }
  get found() { return !!this.post?.up; }
  private async hear(room: RoomKeys, b: Uint8Array) {
    const m = await unseal(room.key, b); if (this.over || !m || typeof m.id !== 'string' || !/^[0-9a-f]{16}$/.test(m.id) || !this.once.fresh(m.n)) return; const { id } = m, now = performance.now(), to = async (o: object) => this.post?.send(`${room.topic}/${id}`, await seal(room.key, { n: randomId(), ...o })); let k = this.knocks.get(id);
    for (const [i, q] of this.knocks) if (!q.in && now - q.at > 40000) { (q.pipe ?? q.line)?.close(); this.knocks.delete(i); }
    if (m.k === 'hi') {
      if (m.v !== VERSION) { this.on.other?.(); return void to({ k: 'yes', v: VERSION }); }
      if (!k) { const l = [...this.knocks.values()]; if (l.length >= GUESTS.all || l.filter(q => !q.in).length >= GUESTS.coming) return void to({ k: 'full' }); const mine = handshake(); k = { shared: mine.then(h => h.with(m.pub, room)), pub: '', line: null, pipe: null, ev: null, answer: '', at: now, in: false }; this.knocks.set(id, k); k.pub = (await mine).pub; }
      if (k.pub) await to({ k: 'yes', v: VERSION, pub: k.pub }); return;
    }
    if (m.k !== 'box' || !k) return; const key = await k.shared, x = from64(m.box), v = key && x && boxed(await unseal(key, x)); if (!v || !key) return; const tell = async (o: Box) => to({ k: 'box', box: text64(await seal(key, o)) }), me = k, drop = () => { this.knocks.delete(id); }, on = (line: () => FriendLine): WireEvents => ({ open: () => { me.in = true; me.ev = this.on.guest(line()); me.ev.open(); }, data: d => me.ev?.data(d), close: c => { drop(); me.ev?.close(c); } });
    if (v.relay && cloudUrl()) { if (k.pipe) return; k.line?.close(); /* the friend has given it up */ k.ev?.close(1006); k.ev = null; k.at = now; const p: Pipe = (k.pipe = new Pipe(v.relay, key, true, LONG.fromGuest, on(() => p))); this.ends.set(p, drop); return; } if (k.pipe) return;
    if (v.offer && !k.line) {
      const line: Line = (k.line = new Line(on(() => line), LONG.fromGuest, c => void tell({ more: c })));
      this.ends.set(line, drop); await line.take({ type: 'offer', sdp: v.offer }); k.answer = await line.describe(await line.pc.createAnswer()); await tell({ answer: k.answer });
    } else if (v.offer && k.answer) await tell({ answer: k.answer }); if (v.more) k.line?.add(v.more);
  }
  private ends = new Map<FriendLine, () => void>();
  /** Shows a friend out. */
  out(l: FriendLine, code: number) { l.bye(code); this.ends.get(l)?.(); this.ends.delete(l); }
  close() { this.over = true; this.post?.close(); for (const q of this.knocks.values()) if (!q.in) (q.pipe ?? q.line)?.close(); this.knocks.clear(); }
}
