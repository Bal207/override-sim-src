// The page's line to the matchmaker of our server: who looks for a match, and which rooms are open to anybody.
import { account, cloudSocket } from './cloud.ts';
import type { GameId } from '../games/game.ts';
import { GAMES } from '../games/index.ts';
import { VERSION, type OpenRoom, type Size } from './messages.ts';

export type { OpenRoom };
export interface Offered { code: string; /** missing: Override */ game?: GameId; size: Size; free: number; people: number; /** looks for somebody right now */ seek: boolean; /** shown in the list */ listed: boolean; /** rooms that did not work out */ not: string[] }
/** ms: for the server to answer, between signs of life while this page waits, and between tries. */
const TIME = { open: 8000, again: 45000, retry: [2000, 5000, 15000, 30000] };
const number = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
export function readRooms(l: unknown): OpenRoom[] {
  return (Array.isArray(l) ? l.slice(0, 30) : []).flatMap((r: Record<string, unknown> | null) => (r && r.v === VERSION && typeof r.code === 'string' && /^[A-Z]{5}$/.test(r.code) && (r.size === 1 || r.size === 2) && number(r.people) && number(r.free) && r.free > 0 ? [{ code: r.code, game: GAMES.find(g => g.id === r.game)?.id ?? 'override', name: (typeof r.name === 'string' && r.name.slice(0, 20)) || 'Player', rating: number(r.rating) ? r.rating : null, size: r.size, people: r.people, free: r.free }] : []));
}
export class Finder {
  /** the last try to reach the server failed */ down = false; private ws: WebSocket | null = null; private over = false; private tries = 0; private timer: ReturnType<typeof setTimeout> | undefined; private beat: ReturnType<typeof setInterval>; private want = ''; private hi = () => { this.say({ t: 'hi', token: account.get()?.token }); };
  constructor(private on: { /** the server sends this page to a room */ go(code: string): void; rooms(looking: number, rooms: OpenRoom[]): void; /** the server can be reached or not */ up(ok: boolean): void }) { this.beat = setInterval(() => { if (this.want) this.tell(); }, TIME.again); addEventListener('account', this.hi); this.dial(); }
  private say(m: object) { if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(m)); }
  private tell() { this.say(this.want ? JSON.parse(this.want) as object : { t: 'stop' }); }
  private dial() {
    if (this.over) return; const ws = (this.ws = new WebSocket(cloudSocket('/find'))), slow = setTimeout(() => { ws.close(); lost(); }, TIME.open); let gone = false;
    const lost = () => { if (gone || this.over) return; gone = true; clearTimeout(slow); this.down = true; this.on.up(false); this.timer = setTimeout(() => this.dial(), TIME.retry[Math.min(this.tries++, TIME.retry.length - 1)]); };
    ws.onclose = lost; ws.onopen = () => { if (gone || this.over) return ws.close(); clearTimeout(slow); this.tries = 0; this.down = false; this.hi(); if (this.want) this.tell(); this.on.up(true); };
    ws.onmessage = e => { if (gone || this.over || typeof e.data !== 'string') return; let m: Record<string, unknown>; try { m = JSON.parse(e.data) as Record<string, unknown>; } catch { return; } if (m.t === 'go' && typeof m.code === 'string' && /^[A-Z]{5}$/.test(m.code)) this.on.go(m.code); else if (m.t === 'rooms') this.on.rooms(number(m.looking) ? m.looking : 0, readRooms(m.rooms)); };
  }
  /** What this page offers, or null for nothing. */
  offer(o: Offered | null) { const w = o ? JSON.stringify({ t: 'open', v: VERSION, ...o, not: o.not.slice(-12) }) : ''; if (w === this.want) return; this.want = w; this.tell(); }
  stop() { this.over = true; clearTimeout(this.timer); clearInterval(this.beat); removeEventListener('account', this.hi); this.ws?.close(); }
}
