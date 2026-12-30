// Finds blows in how things move: a body that hits something changes its speed at once, while motors, gravity and friction
// take their time. Reads speeds only, so it cannot change a match. The worker feeds it the physics' own speeds and the page,
// for replays and matches over the network, what it works out from the pictures.
const G = 9.81;
export class Jolts {
  private a: Float64Array; private due: Float32Array; private rest: Float32Array;
  /** `n` bodies. `least`: change of speed in m/s that counts. `calm`: seconds a body stays silent after a blow. */
  constructor(n: number, private least: number, private calm: number, /** counts only blows from the side, for robots, whose springy wheels bounce a little all the time */ private flat = false) { this.a = new Float64Array(n * 3).fill(NaN); this.due = new Float32Array(n); this.rest = new Float32Array(n); }
  /** Something was put somewhere else, or nobody looked for a while. */
  forget(k: number) { this.a[k * 3] = NaN; this.due[k] = 0; }
  /** The speed of body `k` now, `dt` seconds after the last call. Returns how hard it was hit, m/s, once the blow is over, or 0. */
  feed(k: number, dt: number, x: number, y: number, z: number): number {
    const a = this.a, i = k * 3, X = a[i], Y = a[i + 1], Z = a[i + 2]; a[i] = x; a[i + 1] = y; a[i + 2] = z; if (this.rest[k] > 0) this.rest[k] -= dt; if (X !== X) return 0;
    const dx = x - X, dy = y - Y; let dz = this.flat ? 0 : z - Z; if (dz < 0) dz = Math.min(0, dz + G * dt); // falling is no blow
    const d = dx * dx + dy * dy + dz * dz, was = this.due[k]; if (d < this.least * this.least) { if (!was) return 0; this.due[k] = 0; this.rest[k] = this.calm; return was; }
    if (this.rest[k] > 0) return 0; const now = Math.sqrt(d); if (!was) { this.due[k] = now; return 0; } this.due[k] = 0; this.rest[k] = this.calm; return Math.max(was, now);
  }
}
