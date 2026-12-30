// The page's side of a match over the network: keeps the connection, evens out the arrival of frames and passes them on
// in the same form as the local simulation.
import type { Pad } from '../core/session.ts';
import type { FromWorker, Status } from '../worker/protocol.ts';
import { account, cloudUrl } from './cloud.ts';
import { Finder, type OpenRoom } from './find.ts';
import { heard } from './hear.ts';
import { House } from './house.ts';
import { CLOSED, Unpacker, heed, VERSION, type FromServer, type LobbyView, type ToServer } from './messages.ts';
import { visit } from './peer.ts';
import { Caller } from './public.ts';
import { report, resultOf } from './report.ts';
import { socket, type Wire } from './wire.ts';

/** The page stands on a plain web address, with no server behind it. Then a room runs in the browser of whoever makes it. */
export const WEB = import.meta.env.MODE === 'web';

type MatchStart = Extract<FromServer, { t: 'match' }>;
export interface NetEvents { /** the lobby or the connection changed */ changed(): void; match(m: MatchStart): void; frame(m: Extract<FromWorker, { t: 'frame' }>): void; note(text: string): void; /** new delay figure */ delay(): void; /** a short line about the rating after a match */ rated(text: string): void }
const WHY: Record<number, string> = { [CLOSED.elsewhere]: 'You opened multiplayer in another tab, so this one was disconnected.', [CLOSED.version]: 'The server runs another version. Reload the page.', [CLOSED.secret]: 'The invite link is not valid any more. Ask the host for a new one.', [CLOSED.abuse]: 'The server closed the connection because it got too many messages.', [CLOSED.full]: 'The server is full. Try again later.', [CLOSED.stopped]: 'The host has stopped the simulator.' };
const WEB_WHY: Record<number, string> = { ...WHY, [CLOSED.version]: 'You and your friend have different versions of the page. Both of you: reload it.', [CLOSED.abuse]: 'The connection was closed because of an unreadable message.', [CLOSED.full]: 'Too many people are trying to get into this room.', [CLOSED.stopped]: 'The room was closed by whoever made it.', [CLOSED.nobody]: 'Nobody answers in this room. Your friend has to keep the page with the room open. Check the code, or ask for a new link.', [CLOSED.blocked]: 'Your friend’s room is there, but these two networks do not let your browsers connect to each other. One of you can try another network, such as a phone’s hotspot, or switch off a VPN.', [CLOSED.offline]: 'The meeting point for rooms cannot be reached. Check your internet connection. Some school networks block it.', [CLOSED.used]: 'These two networks do not let your browsers connect directly, and the server cannot pass on more matches today. Try again after midnight UTC, or on another network, such as a phone’s hotspot.' };
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ', newCode = () => Array.from(crypto.getRandomValues(new Uint32Array(5)), n => LETTERS[n % LETTERS.length]).join('');
/** The room this page belongs to, kept over a reload. */
export interface Place { role: 'host' | 'guest'; code: string }
const wallNow = () => performance.timeOrigin + performance.now(), keep = { get: (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string | null) => { try { if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* blocked */ } } };

/** Translates the server's clock to this computer's. The quickest recent frame shows the distance between the clocks; how much
 * later the slow ones come decides how far the picture trails, so an uneven line costs a little delay instead of stutter. */
export class Clock {
  private seen: { at: number; d: number }[] = []; private slack = 0;
  clear() { this.seen = []; this.slack = 0; }
  /** The local time that belongs to the server time `wall` of something that arrived at `now`. */
  local(wall: number, now: number) {
    this.seen.push({ at: now, d: now - wall }); while (this.seen[0].at < now - 4000) this.seen.shift();
    const d = this.seen.map(s => s.d), low = Math.min(...d), late = d.sort((a, b) => a - b)[Math.floor((d.length - 1) * 0.98)] - low, want = Math.max(0, Math.min(150, late - 8)); this.slack += (want - this.slack) * (want > this.slack ? 0.2 : 0.01); return wall + low + this.slack;
  }
  get trail() { return this.slack; }
}
/** Addresses that others can open, best first, straight into a room if there is one. The host's page learns them from the server, and a guest's page has one itself. */
export const waysIn = (o: { home: boolean; origin: string; secret?: string }, links: string[], room = '') => (o.home ? links : [o.origin + (o.secret ? `/#join=${o.secret}` : '')]).map(l => (room ? `${l}${l.includes('#') ? '&' : '/#'}room=${room}` : l));
/** The room that an invite link leads to. It is asked for once, so leaving the room and reloading does not lead back into it. */
export const invited = (hash: string) => /[#&]room=([A-Za-z]{5})(?![A-Za-z])/.exec(hash)?.[1].toUpperCase() ?? null;
export class NetClient {
  state: 'off' | 'opening' | 'on' | 'retry' | 'closed' = 'off'; why = ''; lobby: LobbyView | null = null; /** there and back, ms */ rtt = 0; bytes = 0; readonly clock = new Clock();
  private wire: Wire | null = null; private name = ''; private frames = new Unpacker(); private status: Status | null = null; private tries = 0; private timer = 0; private beat = 0; private pad: Pad | null = null; private padAt = 0; private padTimer = 0;
  /** when the server last said anything, a question it has not answered yet, frames that arrived on this connection, and whether a match was on */ private heard = 0; private asked = 0; private count = 0; private inMatch = false;
  constructor(private on: NetEvents) { if ('__places' in globalThis) Object.assign(globalThis, { __net: this }); } // for browser tests
  readonly web = WEB; /** without a server: the room to be in */ place: Place | null = null; /** the room runs in this page */ house: House | null = null; /** how far the connection is */ step = ''; /** the page has asked to be let into the room */ entered = false; /** what the room last said */ said = ''; /** why the last try to get into a room failed */ refused = ''; /** was in this room before */ private met = false; private free: (() => void) | null = null; private robots = 0; private nbody = 0; private bad = 0;
  /** The secret from an invite link. It stays in this tab only. */
  get secret() { const m = /[#&]join=([\w-]{1,64})/.exec(location.hash); if (m) keep.set('override-join', m[1]); return m?.[1] ?? keep.get('override-join') ?? undefined; }
  /** This tab was in the lobby before the page was reloaded. */
  get known() { return !!keep.get('override-play') || (WEB && !!this.kept()); }
  private kept(): Place | null { const m = /^(host|guest) ([A-Z]{5})$/.exec(keep.get('override-room') ?? ''); return m && { role: m[1] as Place['role'], code: m[2] }; }
  connect(name: string) { this.name = name; if (WEB) return void this.settle(); if (this.state === 'on' || this.state === 'opening') return; this.tries = 0; this.open(); }
  /** Finds out which room this page belongs to: the one in the link, the one from before a reload, or a new one of its own. */
  private async settle() {
    const to = invited(location.hash); if (to && to !== this.place?.code) { if (this.place) this.drop(); this.caller?.stop(); this.caller = null; this.trying = null; this.seeking = this.listed = false; this.place = { role: 'guest', code: to }; this.met = false; } else if (this.state === 'on' || this.state === 'opening' || this.state === 'retry') return; else this.place ??= this.kept();
    this.tries = 0; this.state = 'opening'; this.step = ''; this.on.changed(); if (!this.place || (this.place.role === 'host' && !this.house && !(await this.claim(this.place.code)))) { this.place = { role: 'host', code: newCode() }; await this.claim(this.place.code); } if (this.state !== 'opening') return; keep.set('override-room', `${this.place.role} ${this.place.code}`); this.open();
  }
  /** A copied tab must not open the same room twice. */
  private claim(code: string) { this.free?.(); return new Promise<boolean>(ok => { if (!navigator.locks) return ok(true); void navigator.locks.request(`room ${code}`, { ifAvailable: true }, l => { ok(!!l); return l ? new Promise<void>(r => { this.free = r; }) : undefined; }); }); }
  private dial() {
    if (!WEB) return socket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/play`); const p = this.place!; if (p.role === 'guest') return visit(p.code, this.met);
    this.house ??= new House(p.code, { changed: () => this.on.changed(), broken: () => { this.house?.end(CLOSED.stopped); this.house = null; this.gone(CLOSED.stopped); this.why = 'The room stopped working. Reload the page and open it again.'; this.on.changed(); },
      other: () => { const now = performance.now(); if (now - this.toldOther < 30000) return; this.toldOther = now; this.on.note('A friend cannot come in, because your two pages have different versions. Both of you: reload the page.'); } }); return this.house.dial;
  }
  private open() {
    clearTimeout(this.timer); this.state = this.tries ? 'retry' : 'opening'; this.count = 0; this.heard = performance.now(); this.asked = 0; this.entered = false; this.frames = new Unpacker(); this.said = ''; let me: Wire | null = null; const mine = () => !!me && this.wire === me;
    me = this.wire = this.dial()({ open: () => { if (mine()) this.send({ t: 'hello', v: VERSION, name: (cloudUrl() && account.get()?.name) || this.name, token: keep.get('override-play') ?? undefined, secret: this.secret }); }, data: d => { if (mine()) this.hear(d); }, close: c => { if (mine()) this.gone(c); }, step: s => { this.step = s; this.on.changed(); } }); this.on.changed();
  }
  private gone(code: number) {
    this.wire = null; clearInterval(this.beat); if (this.trying && !this.met) return this.missed(); const why = (WEB ? WEB_WHY : WHY)[code]; if (why && !(code === CLOSED.blocked && !this.tries && !this.met)) { this.state = 'closed'; this.why = this.met && code === CLOSED.nobody ? 'The room is gone. Whoever made it closed the page or lost the connection.' : why; this.lobby = null; if (code === CLOSED.secret) keep.set('override-join', null); if (code === CLOSED.stopped) { keep.set('override-room', null); this.met = false; } return this.on.changed(); }
    if (++this.tries > 25) { this.state = 'closed'; this.why = 'Cannot reach the multiplayer server. Is it still running?'; this.lobby = null; return this.on.changed(); } this.state = 'retry'; this.timer = window.setTimeout(() => this.open(), Math.min(3000, 250 * 2 ** Math.min(4, this.tries))); this.on.changed();
  }
  /** Looks for anybody to play with: `calling` while this room is open to everybody, `trying` on the way into somebody else's. */
  private caller: Caller | null = null; private trying: 'find' | 'list' | null = null; private knocks = 0; private gotAt = 0; private skip = new Set<string>(); private toldOther = -1e9; get calling() { return !!this.caller || this.seeking; }
  findAnybody(on = true) {
    this.caller?.stop(); this.caller = null; this.trying = null; this.seeking = on && !!cloudUrl(); if (on && (!cloudUrl() || this.finder?.down)) this.call(); this.offer(); this.on.changed();
  }
  /** Without the matchmaker: rooms call out to each other at the meeting point. */
  private call() {
    this.caller = new Caller({ found: code => { if (this.skip.has(code) || !this.caller) return; this.visit(code, 'find'); },
      mine: () => { const r = this.place?.role === 'host' && this.state === 'on' ? this.lobby?.room : null, people = r ? r.seats.filter(s => s.name).length : 0; return r && r.phase !== 'play' && r.seats.length > people ? { code: r.code, game: r.game, size: r.size, free: r.seats.length - people, people } : null; } });
  }
  /** The matchmaker of our server, while this page waits in a room of its own. */
  private finder: Finder | null = null; private seeking = false; /** this room is in the list that everybody sees */ listed = false; /** people who look for a match right now, this page too. Null: not known */ looking: number | null = null; private others: OpenRoom[] = [];
  /** Open rooms of other people, without those that did not work out. */
  get rooms() { return WEB ? this.others.filter(r => !this.skip.has(r.code)) : this.lobby?.rooms ?? []; }
  /** Puts this room in the list, or takes it out. */
  list(on: boolean) { this.listed = on; this.offer(); this.on.changed(); }
  /** Goes to a room from the list. */
  pick(code: string) { this.visit(code, 'list'); }
  private visit(code: string, how: 'find' | 'list') { this.findAnybody(false); this.listed = false; this.trying = how; this.move({ role: 'guest', code }); }
  /** Could not get into a stranger's room. Goes back to a room of its own, and looks on if it was looking. */
  private missed() { const how = this.trying; this.skip.add(this.place!.code); this.trying = null; this.move(null); if (how === 'find') this.findAnybody(); else this.on.note('You could not get into that room. Try another one.'); }
  /** Tells the matchmaker how things stand here. Call when the room changes. */
  private offer() {
    const r = WEB && cloudUrl() && this.place?.role === 'host' && this.state === 'on' ? this.lobby?.room : null; if (!r) return this.unfind();
    this.finder ??= new Finder({ go: code => { if (!this.seeking || this.skip.has(code)) return; this.visit(code, 'find'); }, rooms: (n, l) => { if (n === this.looking && JSON.stringify(l) === JSON.stringify(this.others)) return; this.looking = n; this.others = l; this.on.changed(); },
      up: ok => { if (!ok) { this.looking = null; this.others = []; if (this.seeking && !this.caller) this.call(); } else if (this.seeking) { this.caller?.stop(); this.caller = null; } this.on.changed(); } });
    const people = r.seats.filter(s => s.name).length, free = r.seats.length - people; this.finder.offer(r.phase !== 'play' && free > 0 && (this.seeking || this.listed) ? { code: r.code, game: r.game, size: r.size, free, people, seek: this.seeking, listed: this.listed, not: [...this.skip] } : null);
  }
  private unfind() { this.finder?.stop(); this.finder = null; this.looking = null; this.others = []; }
  private move(p: Place | null) { this.drop(); this.place = p; this.state = 'off'; void this.settle(); }
  /** Leaves this room without a word to the page. */
  private drop() { this.unfind(); this.send({ t: 'leave' }); const w = this.wire; this.wire = null; clearTimeout(this.timer); clearInterval(this.beat); w?.close(); this.house?.end(); this.house = null; this.free?.(); this.free = null; keep.set('override-play', null); keep.set('override-room', null); this.place = null; this.met = false; this.lobby = null; this.status = null; this.pad = null; }
  /** Milliseconds since the server last said anything. In a match it always has something to say. */
  get silent() { return performance.now() - this.heard; }
  private hear(data: string | ArrayBuffer) {
    if (!this.wire!.lossy) return this.take(data, t => JSON.parse(t) as FromServer);
    try { this.take(data, t => heard(t, this.robots)); } catch (e) { console.warn('Left out:', (e as Error).message); if (++this.bad > 20) { const w = this.wire; this.gone(CLOSED.abuse); w?.close(); } }
  }
  private take(data: string | ArrayBuffer, read: (t: string) => FromServer) {
    this.heard = performance.now(); const lossy = this.wire!.lossy;
    if (typeof data !== 'string') {
      this.bytes += data.byteLength; this.count++; if (lossy && this.nbody && new DataView(data).getUint16(2) !== this.nbody) return; const f = this.frames.unpack(data), now = wallNow(); if (this.count % (lossy ? 3 : 5) === 0 || (lossy && this.heard - this.gotAt > 80)) { this.gotAt = this.heard; this.send({ t: 'got', n: lossy ? this.frames.got : this.count }); } if (!f) return; const wall = this.clock.local(f.wall, now); if (this.status) this.on.frame({ t: 'frame', time: f.time, clock: f.clock, wall, speed: f.speed, buf: f.buf, status: this.status }); return;
    }
    this.bytes += data.length; const m = read(data);
    if (m.t === 'welcome') { keep.set('override-play', m.token); this.state = 'on'; this.tries = 0; this.met = true; if (!cloudUrl()) this.trying = null; const ping = () => { if (WEB && this.place?.role === 'guest' && this.entered && this.said && !this.lobby?.room && ++this.knocks % 5 === 0) { this.entered = false; this.on.changed(); /* asks again: the match may be over by now */ } if (this.asked && this.heard < this.asked && performance.now() - this.asked > 6000) return this.lost(); if (!this.asked || this.heard >= this.asked) this.asked = performance.now(); this.send({ t: 'ping', at: performance.now() }); }; clearInterval(this.beat); this.beat = window.setInterval(ping, 1000); this.pings = []; ping(); this.on.changed(); }
    else if (m.t === 'lobby') { const { t: _, ...v } = m; this.lobby = v; if (!v.room) { if (this.inMatch && !this.leaving) this.on.note(WEB ? 'The match is gone, because the page with the room was reloaded or your place was given away.' : 'Your match is gone. It ended without you, or the server was started again.'); this.leaving = false; } this.inMatch = v.room?.phase === 'play'; if (v.room) { this.trying = null; this.refused = ''; } this.offer(); this.on.changed(); }
    else if (m.t === 'match') { this.status = null; this.robots = m.setup.robots.length; this.nbody = m.ready.nbody; this.start = m; this.clock.clear(); this.on.match(m); }
    else if (m.t === 'status') { this.status = heed(this.status, m); this.ended(); }
    else if (m.t === 'out') { this.leaving = true; this.on.note(m.text); if (!WEB) return; this.skip.add(this.place?.code ?? ''); this.drop(); this.state = 'closed'; this.why = m.text; this.on.changed(); }
    else if (m.t === 'note') { if (m.join && !WEB) { this.refused = m.text; this.on.changed(); } if (this.trying && this.entered && !this.lobby?.room) return this.missed(); /* full, or it plays already */ const outside = WEB && !this.lobby?.room, news = m.text !== this.said; this.said = m.text; if (news || !outside) this.on.note(m.text); if (outside) this.on.changed(); } else if (m.t === 'pong') { this.pings.push(performance.now() - m.at); if (this.pings.length > 5) this.pings.shift(); this.rtt = [...this.pings].sort((a, b) => a - b)[Math.floor(this.pings.length / 2)]; this.on.delay(); }
  }
  /** The match that is on, until its result was told. */
  private start: MatchStart | null = null;
  private ended() {
    const s = this.status, m = this.start; if (s?.phase !== 'done' || !m) return; this.start = null; const r = resultOf(m, this.lobby?.room, s.final ?? s); if (r) void report(r).then(text => { if (text && !this.start) this.on.rated(text); });
  }
  private leaving = false; /** the latest delays. The middle one counts, so a single slow answer says nothing */ private pings: number[] = [];
  /** The line is dead although nobody closed it, for example after a change of network. Starts over. */
  private lost() { const w = this.wire; if (!w) return; this.gone(1006); w.close(); }
  send(m: ToServer) { if (m.t === 'leave' || m.t === 'queue') this.leaving = true; if (this.wire?.open) this.wire.send(JSON.stringify(m), m.t === 'pad' || m.t === 'ping' || m.t === 'got'); }
  /** Stick positions: at most 60 a second, and a sign of life while nothing moves. Few while the line stands still, because all of them would arrive at once later. */
  drive(p: Pad) { p = { ...p, axes: p.axes.map(v => Math.max(-127, Math.min(127, v || 0))) as Pad['axes'] }; const was = this.pad?.buttons ?? 0, press = p.buttons !== this.pad?.buttons; for (let i = 0; i < 12; i++) if (p.buttons & ~was & (1 << i)) this.hits[i]++; this.pad = p; if (press) return this.sendPad(); if (this.padTimer) return; const wait = (this.silent > 400 ? 200 : this.wire?.slow ? 33 : 17) - (performance.now() - this.padAt); if (wait <= 0) this.sendPad(); else this.padTimer = window.setTimeout(() => this.sendPad(), wait); }
  /** How often each button was pressed. A tap that got lost shows in the next message. */ private hits = Array<number>(12).fill(0); private padN = 0; private echo: ReturnType<typeof setTimeout>[] = [];
  private sendPad() {
    clearTimeout(this.padTimer); this.padTimer = 0; this.padAt = performance.now(); if (!this.pad) return; if (!this.wire?.lossy) return this.send({ t: 'pad', pad: this.pad });
    const m: ToServer = { t: 'pad', pad: this.pad, n: ++this.padN, hits: [...this.hits] }; for (const t of this.echo) clearTimeout(t); this.send(m); if (this.wire.slow) return; this.echo = [25, 60, 130].map(ms => setTimeout(() => this.send(m), ms)); // the last one before a rest may get lost, so it goes out again
  }
  again() { if (this.pad && performance.now() - this.padAt > 400) this.sendPad(); }
  /** Leaves for good. */
  quit() { this.caller?.stop(); this.caller = null; this.trying = null; this.seeking = this.listed = false; this.drop(); this.state = 'off'; this.on.changed(); }
}
