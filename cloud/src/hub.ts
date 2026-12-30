// The meeting point. One object does two things over web sockets:
//  /meet  a small part of MQTT, for the encrypted handshake between two browsers
//  /find  the matchmaker and the list of open rooms
// It sleeps while nothing happens, so everything that has to last is attached to the sockets.
import { DurableObject } from 'cloudflare:workers';
import { next, pair, type Waiting } from './match.ts';
import type { Env } from './index.ts';
import { playerOf } from './api.ts';
import { CLOSE, RELAY } from './rules.ts';

const dec = new TextDecoder(), MOST = 32 * 1024, SOCKETS = 2000, /** from one address: a school shares one */ EACH = 150, /** ms that a place is kept for somebody on the way */ COMING = 20000;
interface Meet { k: 'meet'; topics: string[] }
interface Find { k: 'find'; place: string; id: string; player: string | null; name: string; rating: number; /** people sent here, until when */ sent: number[]; offer: (Omit<Waiting, 'id' | 'player' | 'rating' | 'place'> & { seek: boolean; listed: boolean }) | null }
const str = (b: Uint8Array, i: number): [string, number] => { const n = (b[i] << 8) | b[i + 1]; if (!(i + 2 + n <= b.length)) throw new Error('length'); return [dec.decode(b.subarray(i + 2, i + 2 + n)), i + 2 + n]; };
const TOPIC = /^[0-9a-f]{32}(\/[0-9a-f]{16}|\/h)?$/, int = (x: unknown, a: number, b: number) => (typeof x === 'number' && Number.isInteger(x) && x >= a && x <= b ? x : null);
/** Lets a browser in only to tell it why not. */
export const refused = (code: number, why: string) => { const { 0: page, 1: ws } = new WebSocketPair(); ws.accept(); ws.close(code, why); return new Response(null, { status: 101, webSocket: page }); };
/** Once only: closing a second time, before the browser has answered the first, leaves the line half open. */
const shut = (ws: WebSocket, code: number, why: string) => { try { if (ws.readyState === 1) ws.close(code, why); } catch { /* closed already */ } };

export class Hub extends DurableObject<Env> {
  /** messages of each socket in the running second */ private pace = new WeakMap<WebSocket, [number, number]>(); private told = 0; private last = new WeakMap<WebSocket, string>(); private later: ReturnType<typeof setTimeout> | null = null;
  async fetch(q: Request): Promise<Response> {
    const u = new URL(q.url), by = `a ${(q.headers.get('x-from') ?? '').slice(0, 60)}`; if (this.ctx.getWebSockets().length >= SOCKETS || this.ctx.getWebSockets(by).length >= EACH) return refused(CLOSE.full, 'Full'); const { 0: page, 1: ws } = new WebSocketPair();
    if (u.pathname === '/meet') { this.ctx.acceptWebSocket(ws, ['meet', by]); ws.serializeAttachment({ k: 'meet', topics: [] } satisfies Meet); return new Response(null, { status: 101, webSocket: page, headers: /\bmqtt\b/.test(q.headers.get('sec-websocket-protocol') ?? '') ? { 'sec-websocket-protocol': 'mqtt' } : {} }); }
    this.ctx.acceptWebSocket(ws, ['find', by]); ws.serializeAttachment({ k: 'find', place: q.headers.get('x-place') ?? '', id: crypto.randomUUID(), player: null, name: '', rating: 1000, sent: [], offer: null } satisfies Find); return new Response(null, { status: 101, webSocket: page });
  }
  private fast(ws: WebSocket, most: number) { const s = Math.floor(Date.now() / 1000), p = this.pace.get(ws); if (p?.[0] === s) return ++p[1] > most; this.pace.set(ws, [s, 1]); return false; }
  async webSocketMessage(ws: WebSocket, d: string | ArrayBuffer) {
    const a = ws.deserializeAttachment() as Meet | Find; if (this.fast(ws, a.k === 'meet' ? 40 : 10)) return shut(ws, CLOSE.pace, 'Too many messages'); // each `open` compares everybody who waits
    try { if (a.k === 'meet') this.meet(ws, a, d); else await this.find(ws, a, d); } catch (e) { console.warn('Closed a line:', (e as Error).message); shut(ws, CLOSE.nonsense, 'Not understood'); }
  }
  webSocketClose(ws: WebSocket) { shut(ws, 1000, ''); if ((ws.deserializeAttachment() as Meet | Find | null)?.k === 'find') this.tell(ws); }
  webSocketError() { /* closing follows */ }

  // ---------- the handshake ----------
  private meet(ws: WebSocket, a: Meet, d: string | ArrayBuffer) {
    if (typeof d === 'string' || d.byteLength > MOST || d.byteLength < 2) throw new Error('size'); const b = new Uint8Array(d); let i = 1, n = 0, k = 0; do { n += (b[i] & 127) * 128 ** k++; } while (b[i++] > 127 && k < 4); const kind = b[0] >> 4, body = b.subarray(i, i + n); if (body.length !== n) throw new Error('length');
    if (kind === 1) ws.send(new Uint8Array([0x20, 2, 0, 0]));
    else if (kind === 8) { for (let at = 2; at < body.length; at++) { const [t, end] = str(body, at); if (!TOPIC.test(t) || a.topics.length >= 4) throw new Error('topic'); a.topics.push(t); at = end; } ws.serializeAttachment(a); ws.send(new Uint8Array([0x90, 3, body[0], body[1], 0])); }
    else if (kind === 3) { const [t] = str(body, 0); if (!TOPIC.test(t)) throw new Error('topic'); for (const o of this.ctx.getWebSockets('meet')) if ((o.deserializeAttachment() as Meet).topics.includes(t)) try { o.send(d); } catch { /* it is closing */ } }
    else if (kind === 12) ws.send(new Uint8Array([0xd0, 0]));
  }

  // ---------- the matchmaker ----------
  private all() { return this.ctx.getWebSockets('find').filter(w => w.readyState === 1).map(w => ({ w, a: w.deserializeAttachment() as Find })); }
  private async find(ws: WebSocket, a: Find, d: string | ArrayBuffer) {
    if (typeof d !== 'string' || d.length > 2000) throw new Error('size'); const m = JSON.parse(d) as Record<string, unknown>; if (!m || typeof m !== 'object') throw new Error('kind');
    if (m.t === 'hi') {
      const p = typeof m.token === 'string' ? await playerOf(this.env, m.token) : null; a = ws.deserializeAttachment() as Find; /* something may have come meanwhile */ a.player = p?.id ?? null; a.rating = p?.rating ?? 1000; a.name = p ? p.name : ''; ws.serializeAttachment(a); return this.tell();
    }
    if (m.t === 'stop') { a.offer = null; ws.serializeAttachment(a); return this.tell(); }
    if (m.t !== 'open') throw new Error('kind');
    const v = int(m.v, 0, 1e9), size = int(m.size, 1, 2), now = Date.now(); let free = int(m.free, 0, 4), people = int(m.people, 1, 4); if (v === null || size === null || free === null || people === null || typeof m.code !== 'string' || !/^[A-Z]{5}$/.test(m.code)) throw new Error('offer');
    const same = a.offer?.code === m.code && a.offer.seek === !!m.seek; if (!same) a.sent = []; else if (people > a.offer!.people) a.sent.splice(0, people - a.offer!.people); a.sent = a.sent.filter(t => t > now);
    a.offer = { v, code: m.code, game: typeof m.game === 'string' && /^[a-z]{1,20}$/.test(m.game) ? m.game : 'override', size, free, people, since: same ? a.offer!.since : now, not: Array.isArray(m.not) ? m.not.filter((x): x is string => typeof x === 'string' && /^[A-Z]{5}$/.test(x)).slice(-12) : [], seek: !!m.seek, listed: !!m.listed };
    ws.serializeAttachment(a); await this.round(); this.tell();
  }
  /** Rooms as the matchmaker sees them: somebody on the way in counts as there. */
  private seeking(now: number) { return this.all().filter(x => x.a.offer?.seek).map(x => { const n = x.a.sent.filter(t => t > now).length, o = x.a.offer!; return { ...x, q: { ...o, free: Math.max(0, o.free - n), people: o.people + n, id: x.a.id, player: x.a.player, rating: x.a.rating, place: x.a.place } satisfies Waiting }; }); }
  private async round() {
    const now = Date.now(), l = this.seeking(now), by = new Map(l.map(x => [x.a.id, x])), rows: [string, string][] = [];
    for (const { go, to } of pair(l.map(x => x.q), now)) {
      const g = by.get(go.id)!, h = by.get(to.id)!; try { g.w.send(JSON.stringify({ t: 'go', code: to.code })); } catch { continue; /* it is closing */ } g.a.offer = null; g.w.serializeAttachment(g.a); h.a.sent = [...h.a.sent.filter(t => t > now), now + COMING]; h.w.serializeAttachment(h.a);
      if (g.a.player && h.a.player) rows.push([to.code, g.a.player], [to.code, h.a.player]);
    }
    const at = next(this.seeking(now).map(x => x.q)), was = await this.ctx.storage.getAlarm(); if (at !== null && (was === null || was > at + 1000)) await this.ctx.storage.setAlarm(Math.max(now + 1000, at)); /* one write each, so only when there is something to wait for */
    if (rows.length) await this.env.DB.batch(rows.map(r => this.env.DB.prepare('INSERT OR REPLACE INTO pairs (code, player, at) VALUES (?, ?, ?)').bind(...r, now))).catch(e => console.error('Pair not kept:', e)); // they play all the same
  }
  async alarm() { await this.round(); this.tell(); }
  /** Tells everybody how many look for a match and which rooms are open, when that changed. At most once a second. */
  private tell(gone?: WebSocket) {
    const now = Date.now(); if (now - this.told < 1000) { this.later ??= setTimeout(() => { this.later = null; this.tell(); }, 1000); return; } this.told = now;
    const l = this.all().filter(x => x.w !== gone), looking = l.filter(x => x.a.offer?.seek).length, open = l.flatMap(({ a }) => { const o = a.offer; return o?.listed && o.free > 0 ? [{ id: a.id, r: { code: o.code, game: o.game, v: o.v, name: a.name, rating: a.player ? Math.round(a.rating) : null, size: o.size, people: o.people, free: o.free } }] : []; });
    for (const { w, a } of l) { const t = JSON.stringify({ t: 'rooms', looking, here: l.length, rooms: open.filter(x => x.id !== a.id && (!a.offer || x.r.v === a.offer.v)).slice(0, 30).map(x => x.r) }); if (this.last.get(w) === t) continue; this.last.set(w, t); try { w.send(t); } catch { /* closing */ } }
  }

  // ---------- how much is relayed ----------
  /** One more piece of relaying for a pipe opened from this address. False when today's are used up. */
  async relay(from: string): Promise<boolean> {
    const day = Math.floor(Date.now() / 86400_000); let r = await this.ctx.storage.get<{ day: number; n: number; by: Record<string, number> }>('relay'); if (r?.day !== day) r = { day, n: 0, by: {} }; if (r.n >= RELAY.pieces || (r.by[from] ?? 0) >= RELAY.each) return false; r.n++; r.by[from] = (r.by[from] ?? 0) + 1; await this.ctx.storage.put('relay', r); return true;
  }
}
/** Joins two sockets, for browsers whose networks allow no direct line. What passes through is not kept. */
export class Pipe extends DurableObject<Env> {
  /** messages and time left of the piece in use */ private left = 0; private until = 0; private asking = false; /** no further piece today */ private over = false; private pace: [number, number] = [0, 0];
  async fetch(q: Request): Promise<Response> {
    if (this.ctx.getWebSockets().filter(w => w.readyState === 1).length >= 2) return refused(CLOSE.taken, 'Taken'); const from = q.headers.get('x-from') ?? '', first = !this.ctx.getWebSockets().some(w => w.readyState === 1);
    if (!first && !(await this.piece())) { this.end(CLOSE.used, 'Used up'); return refused(CLOSE.used, 'Used up'); } // the first one waits for free
    const l = this.ctx.getWebSockets().filter(w => w.readyState === 1); if (l.length >= 2) return refused(CLOSE.taken, 'Taken'); const { 0: page, 1: ws } = new WebSocketPair(); this.ctx.acceptWebSocket(ws); ws.serializeAttachment(from); if (l.length) for (const w of [...l, ws]) w.send('up'); await this.ctx.storage.setAlarm(Date.now() + (l.length ? 7200_000 : 60_000)); return new Response(null, { status: 101, webSocket: page });
  }
  private async piece() { const w = this.ctx.getWebSockets().find(x => x.readyState === 1), ok = await this.env.HUB.get(this.env.HUB.idFromName('one')).relay(String(w?.deserializeAttachment() ?? '')).catch(() => false); if (ok) { this.left = Math.max(0, this.left) + RELAY.messages; this.until = Math.max(Date.now(), this.until) + RELAY.seconds * 1000; } this.over = !ok; return ok; }
  webSocketMessage(ws: WebSocket, d: string | ArrayBuffer) {
    const now = Date.now(), s = Math.floor(now / 1000); if ((typeof d === 'string' ? d.length : d.byteLength) > 1_000_000) return this.end(CLOSE.size, 'Too long'); if (this.pace[0] !== s) this.pace = [s, 0]; if (++this.pace[1] > 500) return this.end(CLOSE.pace, 'Too many messages');
    const l = this.ctx.getWebSockets(); if (l.length < 2) return; // nobody to hear it yet
    this.left--; if (this.over && (this.left <= 0 || now > this.until)) return this.end(CLOSE.used, 'Used up'); if (!this.over && !this.asking && (this.left < 200 || now > this.until - 5000)) { this.asking = true; void this.piece().then(() => { this.asking = false; }); }
    for (const o of l) if (o !== ws) try { o.send(d); } catch { /* closing */ }
  }
  webSocketClose(ws: WebSocket) { shut(ws, 1000, ''); this.end(CLOSE.left, 'The other side left'); }
  webSocketError(ws: WebSocket) { this.webSocketClose(ws); }
  alarm() { this.end(CLOSE.late, 'Too long'); }
  private end(code: number, why: string) { for (const o of this.ctx.getWebSockets()) shut(o, code, why); void this.ctx.storage.deleteAlarm(); }
}
