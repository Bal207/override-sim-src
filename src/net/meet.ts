// Where two browsers find each other. They need a place to leave the few messages of a handshake, so this uses public MQTT
// brokers that anybody may use without an account. Several at once, since one may be down. All that passes there is
// encrypted with a key from the room code, and the addresses with a second key that never leaves the two browsers.
// If the page has a server of its own, that comes first and the public ones stay for when it cannot be reached.
import { cloudSocket, cloudUrl } from './cloud.ts';
export interface Places { /** addresses of the brokers */ brokers: string[]; /** servers that tell a browser its own public address, and relays if there are any */ ice: RTCIceServer[] }
/** To add a relay for networks that allow no direct connection, put `{ urls: 'turn:…', username, credential }` into `ice`. */
const PLACES: Places = { brokers: ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'], ice: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
/** Tests put their own here before the page starts. */
export const places = (): Places => { const p = (globalThis as { __places?: Places }).__places ?? PLACES; return cloudUrl() ? { ...p, brokers: [cloudSocket('/meet'), ...p.brokers] } : p; };

// ---------- MQTT 3.1.1, the little that is needed ----------
const enc = new TextEncoder(), dec = new TextDecoder();
export const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
export const randomId = (n = 8) => hex(crypto.getRandomValues(new Uint8Array(n)));
const join = (...l: Uint8Array[]) => { const o = new Uint8Array(l.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of l) { o.set(a, i); i += a.length; } return o; };
const word = (s: string) => { const b = enc.encode(s); return join(new Uint8Array([b.length >> 8, b.length & 255]), b); };
const packet = (head: number, body: Uint8Array) => { const n: number[] = []; let l = body.length; do { const b = l % 128; l = Math.floor(l / 128); n.push(l ? b | 128 : b); } while (l); return join(new Uint8Array([head, ...n]), body); };
/** Largest message taken from a broker. */ const MOST = 32 * 1024;
/** Listens to `topics` on every broker and publishes on all of them. */
export class Post {
  private socks = new Map<string, WebSocket>(); private over = false; private timers = new Set<ReturnType<typeof setTimeout>>(); private ready = new Set<WebSocket>(); /** brokers that could not be reached, in a row */ failed = 0;
  constructor(private urls: string[], private topics: string[], private on: { hear(topic: string, body: Uint8Array): void; /** one more broker is ready */ up?(): void; down?(): void }) { for (const u of urls) this.dial(u, 0); }
  get up() { return this.ready.size > 0; }
  /** Every broker has failed at least once, and none is there. */
  get dead() { return !this.up && this.failed >= this.urls.length; }
  private later(f: () => void, ms: number) { const t = setTimeout(() => { this.timers.delete(t); f(); }, ms); this.timers.add(t); return t; }
  private dial(url: string, tries: number) {
    if (this.over) return; let ws: WebSocket, buf = new Uint8Array(0), beat: ReturnType<typeof setInterval> | undefined, was = false, gone = false;
    const lost = () => { if (gone) return; gone = true; clearInterval(beat); clearTimeout(slow); this.ready.delete(ws); this.socks.delete(url); if (!was) this.failed++; if (this.over) return; this.on.down?.(); this.later(() => this.dial(url, was ? 0 : tries + 1), Math.min(20000, 1000 * 2 ** tries)); }, slow = this.later(() => { if (!was) { ws?.close(); lost(); } }, 8000);
    try { ws = new WebSocket(url, 'mqtt'); } catch { ws = null!; return lost(); }
    ws.binaryType = 'arraybuffer'; this.socks.set(url, ws); ws.onclose = lost; ws.onerror = () => {};
    ws.onopen = () => ws.send(packet(0x10, join(word('MQTT'), new Uint8Array([4, 2, 0, 120]), word(randomId()))));
    ws.onmessage = e => {
      if (typeof e.data === 'string') return; buf = join(buf, new Uint8Array(e.data as ArrayBuffer));
      for (;;) {
        let n = 0, i = 1, more = true; for (let k = 0; k < 4 && more; k++) { if (i >= buf.length) return; more = buf[i] > 127; n += (buf[i++] & 127) * 128 ** k; } if (more || n > MOST) return void ws.close(); if (buf.length < i + n) return; const kind = buf[0] >> 4, qos = (buf[0] >> 1) & 3, b = buf.slice(i, i + n); buf = buf.slice(i + n);
        if (kind === 2) { if (b[1]) return void ws.close(); ws.send(packet(0x82, join(new Uint8Array([0, 1]), ...this.topics.map(t => join(word(t), new Uint8Array([0])))))); }
        else if (kind === 9) { if (gone || this.over) return; was = true; this.failed = 0; this.ready.add(ws); beat = setInterval(() => { if (ws.readyState === 1) ws.send(new Uint8Array([0xc0, 0])); }, 40000); this.on.up?.(); }
        else if (kind === 3 && b.length > 2) { const l = (b[0] << 8) | b[1], at = 2 + l + (qos ? 2 : 0); if (at <= b.length) this.on.hear(dec.decode(b.subarray(2, 2 + l)), b.slice(at)); }
      }
    };
  }
  send(topic: string, body: Uint8Array) { const p = packet(0x30, join(word(topic), body)); for (const ws of this.ready) if (ws.readyState === 1) ws.send(p); }
  close() { this.over = true; for (const t of this.timers) clearTimeout(t); for (const ws of this.socks.values()) ws.close(); }
}

// ---------- keys ----------
const bytes = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>, aes = (raw: ArrayBuffer | Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
export interface RoomKeys { topic: string; key: CryptoKey; salt: Uint8Array<ArrayBuffer> }
/** What everybody who knows the code can work out. */
export async function roomKeys(code: string): Promise<RoomKeys> {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']), b = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('room 1'), iterations: 100000 }, base, 640)); return { topic: hex(b.slice(0, 16)), key: await aes(b.slice(16, 48)), salt: b.slice(48) };
}
export async function seal(key: CryptoKey, m: object) { const iv = crypto.getRandomValues(new Uint8Array(12)); return join(iv, new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(m))))); }
/** Null when it was not made with this key. */
export async function unseal(key: CryptoKey, b: Uint8Array): Promise<Record<string, unknown> | null> { try { const v = JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(b.slice(0, 12)) }, key, bytes(b.slice(12))))); return v && typeof v === 'object' ? v : null; } catch { return null; } }
export const text64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
export const from64 = (s: unknown) => { try { return typeof s === 'string' && s.length < MOST * 2 ? Uint8Array.from(atob(s), c => c.charCodeAt(0)) : null; } catch { return null; } };
/** A pair of keys for one handshake. What a broker sees is not enough to find the shared one, even with the room code. */
export async function handshake() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']) as CryptoKeyPair, pub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return { pub: text64(pub), async with(other: unknown, room: RoomKeys): Promise<CryptoKey | null> { const o = from64(other); if (o?.length !== 65) return null; try { const k = await crypto.subtle.importKey('raw', o, { name: 'ECDH', namedCurve: 'P-256' }, false, []), s = await crypto.subtle.deriveBits({ name: 'ECDH', public: k }, pair.privateKey, 256), h = await crypto.subtle.importKey('raw', s, 'HKDF', false, ['deriveBits']); return aes(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: room.salt, info: enc.encode('direct') }, h, 256)); } catch { return null; } } };
}
