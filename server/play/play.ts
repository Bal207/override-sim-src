// The multiplayer socket of the server. Counts connections and checks the join secret, then the gate takes over.
import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import os from 'node:os';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { CLOSED } from '../../src/net/messages.ts';
import { openField } from './field.ts';
import { Gate, NET } from './gate.ts';
import type { Host, Lobby } from './lobby.ts';

export { NET };
/** Where a connection came from, as decided by the listener it arrived at. */
export interface Visitor { address: string; /** on the host's own computer */ own: boolean; /** must know the join secret */ guarded: boolean }
export interface Options { secret?: string | null; links?: () => string[]; fields?: number; open?: Host['open'] }
export class PlayServer {
  readonly gate: Gate; readonly lobby: Lobby; readonly secret: string | null; private wss = new WebSocketServer({ noServer: true, maxPayload: NET.bytes, perMessageDeflate: false }); private count = new Map<string, number>(); private wrong = new Map<string, { n: number; at: number }>(); private timer: NodeJS.Timeout;
  constructor(o: Options = {}) {
    this.secret = o.secret ?? null;
    this.gate = new Gate({ fields: o.fields ?? Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2) - 1)), links: () => o.links?.() ?? [], open: out => o.open ?? ((setup, seats, on) => openField(setup, seats, on, out, (share, late) => { this.stats.share = share; this.stats.late = late; })) }); this.lobby = this.gate.lobby;
    this.timer = setInterval(() => this.beat(), 2000); this.timer.unref();
  }
  get stats() { return this.gate.stats; }
  private heard = new WeakMap<WebSocket, number>();
  /** Notices connections that died without saying so. A line that only stands still for some seconds survives. */
  private beat() { const now = performance.now(); for (const ws of this.wss.clients) if (now - (this.heard.get(ws) ?? 0) > NET.dead) ws.terminate(); else ws.ping(); }
  /** Takes over an upgrade request that the listener has already approved. */
  accept(req: IncomingMessage, sock: Duplex, head: Buffer, who: Visitor) {
    const n = this.count.get(who.address) ?? 0; if (this.wss.clients.size >= NET.sockets || n >= NET.perAddress) return void sock.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    this.wss.handleUpgrade(req, sock, head, ws => {
      this.count.set(who.address, (this.count.get(who.address) ?? 0) + 1); const alive = () => { this.heard.set(ws, performance.now()); }; alive(); ws.on('pong', alive); ws.on('error', () => ws.terminate());
      const line = this.gate.enter({ text: t => ws.send(t), frame: f => ws.send(f), close: (code, why) => ws.close(code, why), open: () => ws.readyState === 1, behind: () => ws.bufferedAmount }, { own: who.own, ...(who.guarded ? { knows: s => this.knows(s, who.address) } : {}) });
      ws.on('close', () => { const c = (this.count.get(who.address) ?? 1) - 1; if (c > 0) this.count.set(who.address, c); else this.count.delete(who.address); line.gone(); });
      ws.on('message', (data, binary) => { alive(); line.hear(binary ? null : String(data)); });
    });
  }
  /** Checks the join secret. A few wrong tries close the door to that address for a minute. */
  private knows(s: string | undefined, address: string) {
    const now = performance.now(), w = this.wrong.get(address); if (w && now - w.at > 60000) this.wrong.delete(address); if ((this.wrong.get(address)?.n ?? 0) >= NET.wrongSecrets) return false;
    const a = Buffer.from(s ?? ''), b = Buffer.from(this.secret ?? ''); if (b.length > 0 && a.length === b.length && timingSafeEqual(a, b)) return true;
    if (s) { if (this.wrong.size > 5000) this.wrong.clear(); this.wrong.set(address, { n: (this.wrong.get(address)?.n ?? 0) + 1, at: now }); } return false;
  }
  /** With a reason, the pages say it instead of trying to come back. */
  close(why?: string) { clearInterval(this.timer); this.gate.stop(); for (const ws of this.wss.clients) if (why) ws.close(CLOSED.stopped, why); else ws.terminate(); }
}
