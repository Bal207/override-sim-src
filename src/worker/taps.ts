// What the page needs to hear a match: which bodies were hit, by what and how hard, and every valve that switched. Only reads
// the simulation, after a tick. The page works without it too (src/ui/sound-ear.ts), as in replays and over the network.
import { pistonsOf } from '../core/robot.ts';
import { TICK, DT } from '../core/sim.ts';
import { Jolts } from '../core/jolts.ts';
import type { Session } from '../core/session.ts';
import type { Taps } from './protocol.ts';

const MOST = 60;
export class Tapper {
  private loose: Jolts; private bots: Jolts; private air: boolean[][]; private ports: string[][]; private hits: number[] = []; private valves: number[] = []; private last = -1; private at: Float64Array;
  constructor(readonly s: Session) { const { sim } = s; this.loose = new Jolts(sim.loose.length, 0.28, 0.09); this.bots = new Jolts(sim.robots.length, 0.3, 0.25, true); this.ports = sim.robots.map(r => [...new Set(pistonsOf(r.cfg).map(p => p[0]))]); this.air = sim.robots.map((r, i) => this.ports[i].map(a => !!r.adi[a])); this.at = new Float64Array(sim.loose.length * 3); }
  /** Call after every 10 ms of simulation. */
  listen() {
    const { sim } = this.s, v = sim.data.qvel, q = sim.data.qpos, dt = this.last < 0 ? 0.01 : (sim.steps - this.last) * DT, gap = dt > (TICK + 1) * DT, found: [number, string, number][] = []; this.last = sim.steps;
    sim.loose.forEach((o, k) => {
      const x = q[o.q], y = q[o.q + 1], z = q[o.q + 2], i = k * 3, p = this.at, moved = Math.abs(x - p[i]) + Math.abs(y - p[i + 1]) + Math.abs(z - p[i + 2]); p[i] = x; p[i + 1] = y; p[i + 2] = z;
      if (gap || moved > 0.12) return this.loose.forget(k); const hit = this.loose.feed(k, dt, v[o.v], v[o.v + 1], v[o.v + 2]); if (hit) found.push([o.body, '', hit]); // put there by hand, not thrown
    });
    sim.robots.forEach((r, i) => {
      if (gap) this.bots.forget(i); const hit = this.bots.feed(i, dt, v[r.v], v[r.v + 1], 0); if (hit) found.push([r.body, `r${i}_`, hit]);
      this.ports[i].forEach((a, k) => { const on = !!r.adi[a]; if (on !== this.air[i][k]) { this.air[i][k] = on; if (this.valves.length < MOST) this.valves.push(i, k, on ? 1 : 0); } });
    });
    if (!found.length || this.hits.length >= MOST) return; const kind = sim.bodyKind, touch = sim.contacts(); // last, and only after a blow: every contact read is a copy, and may move the memory under `v` and `q`
    for (const [body, own, hit] of found) {
      const mine = (b: number) => b === body || (own !== '' && kind[b].startsWith(own)); let best = 0; for (const [a, b] of touch) { const o = mine(a) ? (mine(b) ? 0 : b) : mine(b) ? a : 0; if (o && (!best || kind[o][0] === 'r' && /^r\d/.test(kind[o]))) best = o; }
      this.hits.push(body, best, hit);
    }
  }
  /** What happened since the last call. */
  take(): Taps { const t = { hits: this.hits, air: this.valves }; this.hits = []; this.valves = []; return t; }
}
