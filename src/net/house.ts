// The page's side of a room that runs in this browser: carries messages between the worker with the room, this page and
// the direct lines of the friends.
import { CLOSED } from './messages.ts';
import { Door } from './peer.ts';
import type { FromHouse, ToHouse } from './house.worker.ts';
import type { Dial, FriendLine, WireEvents } from './wire.ts';

export class House {
  private w = new Worker(new URL('./house.worker.ts', import.meta.url), { type: 'module' }); private door: Door; private lines = new Map<number, { on: WireEvents; line: FriendLine | null }>(); private ids = 0; private over = false; /** friends connected right now */ get friends() { return [...this.lines.values()].filter(l => l.line).length; }
  /** Share of a core that the match takes, and ms it lost so far. */ load = { share: 0, late: 0 };
  constructor(readonly code: string, on: { /** the way in for friends opened or closed */ changed(): void; broken(): void; /** a friend has a page of another version */ other(): void }) {
    this.say({ t: 'open', code }); this.w.onmessage = e => this.hear(e.data); this.w.onerror = e => { console.error('Room stopped:', e.message); on.broken(); };
    this.door = new Door(code, { found: () => on.changed(), other: () => on.other(), guest: line => { const id = this.enter(line, { open: () => {}, data: () => {}, close: () => {} }, false); return { open: () => {}, data: d => this.say({ t: 'say', id, text: typeof d === 'string' ? d : null }), close: () => { this.lines.delete(id); this.say({ t: 'gone', id }); } }; } });
    addEventListener('pagehide', this.away); addEventListener('beforeunload', this.ask);
  }
  get found() { return this.door.found; }
  private say(m: ToHouse) { this.w.postMessage(m); }
  private enter(line: FriendLine | null, on: WireEvents, own: boolean) { const id = ++this.ids; this.lines.set(id, { on, line }); this.say({ t: 'line', id, own }); return id; }
  private hear(m: FromHouse) {
    if (m.t === 'load') { this.load = m; return; } const l = this.lines.get(m.id); if (!l) return;
    if (m.t === 'text') { if (!l.line) l.on.data(m.text); else l.line.send(m.text, m.text.startsWith('{"t":"pong"')); } else if (m.t === 'frame') { if (l.line) l.line.frame(m.f); else l.on.data(m.f.buffer as ArrayBuffer); }
    else { this.lines.delete(m.id); if (l.line) this.door.out(l.line, m.code); else l.on.close(m.code); }
  }
  /** This page's own way in. */
  dial: Dial = on => { const id = this.enter(null, on, true); queueMicrotask(() => { if (this.lines.has(id)) on.open(); }); return { send: text => { if (this.lines.has(id)) this.say({ t: 'say', id, text }); }, close: () => { if (this.lines.delete(id)) this.say({ t: 'gone', id }); }, get open() { return true; }, lossy: false }; };
  /** Closes the room for everybody. */
  end(code: number = CLOSED.stopped) { if (this.over) return; this.over = true; removeEventListener('pagehide', this.away); removeEventListener('beforeunload', this.ask); for (const l of this.lines.values()) l.line?.bye(code); this.lines.clear(); this.door.close(); this.w.terminate(); }
  /** The page goes. If it only reloads, the room opens again and friends find it by themselves. */
  private away = () => { for (const l of this.lines.values()) l.line?.bye(CLOSED.away); };
  private ask = (e: BeforeUnloadEvent) => { if (this.friends) e.preventDefault(); };
}
