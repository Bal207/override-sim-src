// The door to the lobby, for any kind of line: greets, counts, limits and checks what arrives, then hands clean messages on.
// The server puts it behind web sockets, and the browser of whoever made a room behind direct connections between browsers.
import { CLOSED, Thinner, VERSION, type FromServer, type ToServer } from '../../src/net/messages.ts';
import type { Pad } from '../../src/core/session.ts';
import { Refused, parse } from './check.ts';
import { Lobby, type Host, type Player } from './lobby.ts';
import type { Out } from './relay.ts';

export const NET = { sockets: 48, perAddress: 8, bytes: 32 * 1024, perSecond: 150, burst: 300, hello: 6000, /** ms of silence after which a connection counts as lost */ dead: 8000, bad: 12, behind: 256 * 1024, /** frames on the way before a slow line gets a rest, and when it goes on */ late: 40, caught: 15, wrongSecrets: 6 };
/** One connection, whatever carries it. */
export interface Wire { text(t: string): void; frame(f: Uint8Array): void; close(code: number, why: string): void; open(): boolean; /** bytes that wait to be sent */ behind(): number; /** pictures may get lost or swapped on the way */ lossy?: boolean }
export interface Who { own: boolean; /** checks the join secret. Left out where none is needed */ knows?(secret: string | undefined): boolean; /** why this person may not do that, or null */ refuse?(m: ToServer): string | null }
interface Line { wire: Wire; own: boolean; /** frames sent and arrived */ sent: number; got: number; rest: boolean; thin: Thinner | null; /** when the last frame went out */ at: number }
export interface GateOptions { fields: number; links(p: Player): string[]; code?: () => string; open(out: Out): Host['open'] }
/** ms between frames to a line that rests, and to one that has not answered yet, where frames may get lost. */
const PROBE = 200, FIRST = 90, /** with more frames than this on the way, only every other one goes out: a long line that is also narrow would fill up */ MANY = 10, THIN = 30;
type PadMessage = Extract<ToServer, { t: 'pad' }>;
/** Sticks over a line that loses and swaps messages. Old ones are left out, and a tap that got lost counts as soon as a later message tells of it. */
export class Sticks {
  private n = -1; private pad: Pad | null = null; private hits: number[] = [];
  take(m: PadMessage): PadMessage[] {
    if (m.n === undefined) return [m]; if (m.n <= this.n) return []; const was = this.pad, bits = was ? (m.hits ?? []).reduce((b, c, i) => (c > (this.hits[i] ?? c) ? b | (1 << i) : b), 0) : 0, now = m.pad, out: PadMessage[] = []; this.n = m.n; this.pad = now; this.hits = m.hits ?? [];
    if (was && was.buttons & bits) out.push({ t: 'pad', pad: { ...now, buttons: was.buttons & ~bits } }); if (bits & ~now.buttons) out.push({ t: 'pad', pad: { ...now, buttons: now.buttons | bits } }); out.push({ t: 'pad', pad: now }); return out;
  }
}
const hex = (n: number) => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');
export class Gate {
  readonly lobby: Lobby; private live = new Map<Player, Line>(); private tokens = new Map<string, Player>(); private timer: ReturnType<typeof setInterval>;
  /** Bytes sent, share of one core used by each match, and seconds lost by slow matches. For measuring. */ stats = { bytes: 0, share: 0, late: 0 };
  constructor(o: GateOptions) {
    this.lobby = new Lobby({ now: () => performance.now() / 1000, random: () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32, fields: o.fields, code: o.code, links: p => (this.live.get(p)?.own ? o.links(p) : []), send: (p, m) => this.text(p, JSON.stringify(m)), open: o.open({ text: (p, t) => this.text(p, t), frame: (p, f) => this.frame(p, f), open: p => this.open(p) }) });
    this.timer = setInterval(() => { try { this.lobby.tick(); } catch (e) { console.error('Multiplayer:', e); } }, 200); (this.timer as { unref?(): void }).unref?.();
  }
  private text(p: Player, t: string) { const c = this.live.get(p); if (c?.wire.open()) { c.wire.text(t); this.stats.bytes += t.length; } }
  /** Leaves frames out when too many are still on the way. Late pictures are worse than missing ones. */
  private open(p: Player) { const c = this.live.get(p); if (!c || !c.wire.open() || c.wire.behind() > NET.behind) return false; c.rest = c.sent - c.got > (c.rest ? NET.caught : NET.late); return !c.rest; }
  private frame(p: Player, f: Uint8Array) {
    const c = this.live.get(p), now = performance.now(); if (!c) return false; const free = this.open(p); // where frames get lost, a resting line still gets one now and then: only an answer to it ends the rest. The first ones are large, so they go slowly
    if (c.thin ? !c.wire.open() || now - c.at < (!free ? PROBE : !c.got ? FIRST : c.sent - c.got > MANY ? THIN : 0) : !free) return false; c.at = now; c.sent++; const b = c.thin ? c.thin.next(f, c.got) : f; c.wire.frame(b); this.stats.bytes += b.length; return true;
  }
  /** Somebody is at the door. Returns where to put what they say: null for something that is not text. */
  enter(wire: Wire, who: Who): { hear(text: string | null): void; gone(): void } {
    let me: Player | null = null, tokens = NET.burst, at = performance.now(), bad = 0; const sticks = new Sticks(), late = setTimeout(() => wire.close(CLOSED.abuse, 'No greeting'), NET.hello), say = (m: FromServer) => wire.text(JSON.stringify(m)), line = (): Line => ({ wire, own: who.own, sent: 0, got: 0, rest: false, at: 0, thin: wire.lossy ? new Thinner() : null });
    return {
      gone: () => { clearTimeout(late); if (me && this.live.get(me)?.wire === wire) { this.live.delete(me); this.lobby.drop(me); } },
      hear: text => {
        if (!wire.open()) return; const now = performance.now(); tokens = Math.min(NET.burst, tokens + ((now - at) * NET.perSecond) / 1000); at = now; if (--tokens < 0 || text === null) return wire.close(CLOSED.abuse, 'Too many messages');
        try {
          const m = parse(text); if (m.t === 'ping') return say({ t: 'pong', at: m.at }); if (m.t !== 'hello') { const c = me && this.live.get(me); if (!me || c?.wire !== wire) return; if (m.t === 'got') { c.got = Math.max(c.got, Math.min(c.sent, m.n)); return; } const no = who.refuse?.(m); if (no) return say({ t: 'note', text: no }); if (m.t === 'pad') { for (const q of sticks.take(m)) this.lobby.handle(me, q); return; } return this.lobby.handle(me, m); }
          if (me) return; if (m.v !== VERSION) return wire.close(CLOSED.version, 'Reload the page'); if (who.knows && !who.knows(m.secret)) return wire.close(CLOSED.secret, 'Wrong join secret');
          clearTimeout(late); for (const [t, p] of this.tokens) if (!this.lobby.players.has(p)) this.tokens.delete(t);
          let token = m.token ?? ''; const old = this.tokens.get(token); if (old) { const c = this.live.get(old); me = old; this.live.set(old, line()); if (c) c.wire.close(CLOSED.elsewhere, 'Opened somewhere else'); } else { token = hex(16); me = this.lobby.add(m.name); this.tokens.set(token, me); this.live.set(me, line()); }
          say({ t: 'welcome', v: VERSION, token }); if (old) this.lobby.back(old);
        } catch (e) { if (!(e instanceof Refused)) { console.error('Multiplayer:', e); return wire.close(1011, 'Something went wrong'); } say({ t: 'note', text: `${e.message}.` }); if (++bad > NET.bad) wire.close(CLOSED.abuse, 'Too many bad messages'); }
      },
    };
  }
  stop() { clearInterval(this.timer); this.lobby.stop(); }
}
