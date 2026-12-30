// Finding somebody to play with when no friend is around. There is no server that keeps a queue, so rooms that are open to
// everybody call out at the meeting point. Whoever waits alone goes to a room that waits longer or has more people in it.
import type { GameId } from '../games/game.ts';
import { VERSION, type Size } from './messages.ts';
import { Post, places, randomId, roomKeys, seal, unseal } from './meet.ts';

export interface Offer { code: string; /** missing: Override */ game?: GameId; size: Size; free: number; people: number }
/** Whether somebody alone in `mine` should go over to `other`. Both sides come to the same answer, so they never swap places. */
export const better = (other: Offer, mine: Offer) => mine.people === 1 && other.code !== mine.code && other.size === mine.size && (other.game ?? 'override') === (mine.game ?? 'override') && other.free > 0 && (other.people > 1 || other.code < mine.code);
export class Caller {
  private post: Post | null = null; private over = false; private timer: ReturnType<typeof setInterval> | undefined; private keys: Awaited<ReturnType<typeof roomKeys>> | null = null; private toldAt = 0;
  constructor(private on: { /** the room of this page while it has a free place */ mine(): Offer | null; found(code: string): void }) {
    void roomKeys(`everybody ${VERSION}`).then(k => { if (this.over) return; this.keys = k; this.post = new Post(places().brokers, [k.topic], { hear: (_, b) => void this.hear(b).catch(() => {}), up: () => { void this.say({ k: 'who' }); this.call(); } }); this.timer = setInterval(() => this.call(), 3000); }).catch(() => {});
  }
  private async say(m: object) { if (this.keys) this.post?.send(this.keys.topic, await seal(this.keys.key, { n: randomId(), ...m })); }
  private call() { const m = this.on.mine(); if (m) { this.toldAt = performance.now(); void this.say({ k: 'open', ...m }); } }
  private async hear(b: Uint8Array) {
    const m = await unseal(this.keys!.key, b); if (!m || this.over) return; if (m.k === 'who') { if (performance.now() - this.toldAt > 400) this.call(); return; }
    const mine = this.on.mine(); if (m.k !== 'open' || !mine || typeof m.code !== 'string' || !/^[A-Z]{5}$/.test(m.code) || typeof m.free !== 'number' || typeof m.people !== 'number') return; if (better(m as unknown as Offer, mine)) this.on.found(m.code);
  }
  stop() { this.over = true; clearInterval(this.timer); this.post?.close(); }
}
