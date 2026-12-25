// Decides which moment of the simulation to draw. The physics moves in 10 ms steps that arrive at uneven moments, so
// following the newest step makes the picture speed up and slow down many times a second. Instead each frame says how much
// simulated time had really passed at a known wall time. Those two run together exactly, which gives a perfectly even clock.

/** The picture trails the physics by one step of simulated time, plus the real time between two frames with some slack for the message to arrive. */
const STEP = 0.0105, GAP = 0.03;
/** `t`: time of the physics step. `clock`: simulated time owed at wall time `wall` (ms), between steps. `speed`: 0 while paused. */
export interface Stamp { t: number; clock: number; wall: number; speed: number }
export class Playback<T extends Stamp> {
  readonly queue: T[] = []; time = 0; private late = false;
  clear() { this.queue.length = 0; }
  push(f: T) {
    const q = this.queue, l = q.at(-1); if (l && f.t < l.t - 1e-6) q.length = 0;
    if (!q.length) this.time = f.t; if (l && Math.abs(f.t - l.t) <= 1e-6 && q.length) q[q.length - 1] = f; else q.push(f); // nothing moved: only the clock is news
    if (q.length > 60) q.shift();
  }
  /** Simulated seconds per real second. Below the chosen speed when this computer cannot keep up. */
  private rate() {
    const q = this.queue, l = q[q.length - 1]; if (!l.speed) return 0; let f = l; for (let i = q.length - 1; i >= 0 && q[i].speed === l.speed && l.wall - q[i].wall < 500; i--) f = q[i];
    return l.wall - f.wall > 80 ? Math.max(0, Math.min(l.speed * 1.1, ((l.clock - f.clock) * 1000) / (l.wall - f.wall))) : l.speed;
  }
  /** Moves on by `dt` seconds. `wall` is the time of this picture in ms. Returns the two frames to blend and how far between them. */
  advance(dt: number, wall: number): { a: T; b: T; k: number } | null {
    const q = this.queue, l = q.at(-1); if (!l) return null; const rate = this.rate(), goal = l.clock + (Math.min(200, wall - l.wall) / 1000) * rate - STEP - GAP * rate, next = this.time + dt * rate, off = goal - next;
    this.time = !rate ? this.time + (l.t - this.time) * (1 - Math.exp(-dt * 20)) : Math.abs(off) > 0.3 * Math.max(1, rate) ? goal : Math.max(this.time, next + off * (1 - Math.exp(-dt * 3)));
    this.time = Math.min(l.t, Math.max(q[0].t, this.time)); this.late = this.time === l.t;
    let i = q.length - 1; while (i > 0 && q[i - 1].t > this.time) i--; const b = q[i], a = q[Math.max(0, i - 1)]; return { a, b, k: b.t > a.t ? Math.min(1, (this.time - a.t) / (b.t - a.t)) : 1 };
  }
  /** True when the picture has caught up with the newest frame and has to wait. */
  get starved() { return this.late; }
}
