// The way round for two browsers whose networks allow no direct line: both open a web socket to our server, and it passes on
// what one says to the other. Looks like `Line` from outside.
import { cloud, cloudSocket } from './cloud.ts';
import { CLOSED } from './messages.ts';
import type { FriendLine, WireEvents } from './wire.ts';

/** The server closes with this when no relaying is left today (CLOSE.used in cloud/src/rules.ts). It can happen in the middle of a match. */
const USED = 4021;
/** Seconds until the other side has to be there, least ms between two pictures (a match makes 50 a second, so every other one goes), and pictures on the way before more are left out. */
export const PIPE = { wait: 12, frame: 25, ahead: 12, /** the other side counts aloud after so many */ count: 5, /** bytes in one message */ piece: 400_000, full: 2 << 20 };
/** First byte of a message: a text that goes on in the next one, the end of a text, a picture, pictures that arrived, and a goodbye. */
const MORE = 0, TEXT = 1, FRAME = 2, SEEN = 3, BYE = 4, enc = new TextEncoder(), dec = new TextDecoder();
/** Everything is encrypted with the key of the handshake, so the server sees only sizes and times. That costs well under a
 * tenth of a millisecond for a picture. The number that belongs to each message is part of the encryption: one that is left
 * out, repeated or sent back ends the line. */
export class Pipe implements FriendLine {
  readonly lossy = true; readonly slow = true; private ws: WebSocket; private ended = false; private began = false; private out: Promise<void> = Promise.resolve(); private into: Promise<void> = Promise.resolve(); private n = 0; private m = 0; private part: Uint8Array[] = []; private size = 0; private at = -1e9; private sent = 0; private seen = 0; private got = 0; private timer: ReturnType<typeof setTimeout>;
  constructor(id: string, private key: CryptoKey, private host: boolean, private most: number, private on: WireEvents, /** the server has taken this side in */ ready: () => void = () => {}) {
    const ws = (this.ws = new WebSocket(cloudSocket(`/pipe/${id}`))); ws.binaryType = 'arraybuffer'; let was = false; this.timer = setTimeout(() => this.end(CLOSED.blocked), PIPE.wait * 1000);
    ws.onopen = () => { was = true; ready(); };
    // A socket that never opened gives no reason. If the server answers otherwise, it ran into the daily limit of the host itself
    ws.onclose = e => { if (was || this.ended) void this.into.then(() => this.end(e.code === USED ? CLOSED.used : 1006)); else void cloud('GET', '/').then(() => this.end(CLOSED.used), () => this.end(CLOSED.blocked)); };
    ws.onmessage = e => { if (typeof e.data === 'string') { if (e.data === 'up' && !this.began && !this.ended) { this.began = true; clearTimeout(this.timer); on.open(); } } else this.into = this.into.then(() => this.take(e.data as ArrayBuffer)).catch(() => this.end(CLOSED.abuse)); };
  }
  get open() { return this.began && !this.ended && this.ws.readyState === 1; }
  private iv(host: boolean, n: number) { const b = new Uint8Array(12), v = new DataView(b.buffer); v.setUint32(0, host ? 1 : 2); v.setUint32(4, Math.floor(n / 2 ** 32)); v.setUint32(8, n); return b; }
  private push(kind: number, body: Uint8Array) {
    const b = new Uint8Array(body.length + 1), iv = this.iv(this.host, ++this.n); b[0] = kind; b.set(body, 1); const made = crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, b);
    this.out = this.out.then(async () => { const d = await made; if (this.ws.readyState === 1) this.ws.send(d); }).catch(() => this.end(1006));
  }
  private async take(d: ArrayBuffer) {
    const b = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: this.iv(!this.host, ++this.m) }, this.key, d)), body = b.subarray(1); if (this.ended) return;
    if (b[0] === FRAME) { if (++this.got % PIPE.count === 0) this.push(SEEN, enc.encode(String(this.got))); this.on.data(b.slice(1).buffer); }
    else if (b[0] === SEEN) this.seen = Math.min(this.sent, Math.max(this.seen, +dec.decode(body) || 0));
    else if (b[0] === BYE) this.end(+dec.decode(body) || 1006);
    else { this.size += body.length; if (this.size > this.most) return this.end(CLOSED.abuse); this.part.push(body); if (b[0] === MORE) return; const all = new Uint8Array(this.size); let i = 0; for (const p of this.part) { all.set(p, i); i += p.length; } this.part = []; this.size = 0; this.on.data(dec.decode(all)); }
  }
  send(text: string, quick = false) {
    if (!this.open) return; const wait = this.ws.bufferedAmount; if (quick && wait > 64 * 1024) return; if (wait > PIPE.full) return this.end(1006);
    const b = enc.encode(text); for (let i = 0; ; i += PIPE.piece) { const last = i + PIPE.piece >= b.length; this.push(last ? TEXT : MORE, b.subarray(i, i + PIPE.piece)); if (last) return; }
  }
  /** A picture. Nothing gets lost here, so on a slow line pictures would queue up and come later and later. Leaves them out while earlier ones are still on the way. */
  frame(f: Uint8Array) { const now = performance.now(); if (!this.open || now - this.at < PIPE.frame || this.sent - this.seen >= PIPE.ahead || this.ws.bufferedAmount > 32 * 1024) return; this.at = now; this.sent++; this.push(FRAME, f); }
  bye(code: number) { if (this.ended) return; if (this.open) this.push(BYE, enc.encode(String(code))); this.ended = true; clearTimeout(this.timer); void this.out.then(() => this.ws.close()); }
  close() { this.ended = true; clearTimeout(this.timer); this.ws.close(); }
  private end(code: number) { if (this.ended) return; this.close(); this.on.close(code); }
}
