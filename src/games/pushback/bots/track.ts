// The line that the middle of a block follows through a robot, seen from the side: x forward, z up, metres, zero in the middle
// of the chassis on the floor. A line is written as corners with a radius, and looked up by s, the way along it.
export interface Point { x: number; z: number; /** way along */ s: number; /** direction */ tx: number; tz: number }
/** A corner: x, z and the radius it is rounded with. */ export type Corner = [x: number, z: number, r?: number];
export const STEP = 0.004;
export class Track {
  readonly at: Point[] = []; readonly length: number;
  constructor(corners: Corner[]) {
    const raw: [number, number][] = [[corners[0][0], corners[0][1]]];
    for (let i = 1; i < corners.length; i++) {
      const [x, z, r = 0] = corners[i], next = corners[i + 1]; if (!next || !r) { raw.push([x, z]); continue; } const [px, pz] = corners[i - 1];
      const a = Math.hypot(x - px, z - pz), b = Math.hypot(next[0] - x, next[1] - z), u = [(x - px) / a, (z - pz) / a], w = [(next[0] - x) / b, (next[1] - z) / b], turn = Math.atan2(u[0] * w[1] - u[1] * w[0], u[0] * w[0] + u[1] * w[1]), t = r * Math.tan(Math.abs(turn) / 2), side = Math.sign(turn);
      const p = [x - u[0] * t, z - u[1] * t], c = [p[0] - u[1] * r * side, p[1] + u[0] * r * side], n = Math.max(2, Math.ceil((Math.abs(turn) * r) / STEP)); // from the first touch, round the middle of the arc
      for (let k = 0; k <= n; k++) { const q = (turn * k) / n, dx = p[0] - c[0], dz = p[1] - c[1]; raw.push([c[0] + dx * Math.cos(q) - dz * Math.sin(q), c[1] + dx * Math.sin(q) + dz * Math.cos(q)]); }
    }
    let s = 0; raw.forEach(([x, z], i) => { if (!i) { this.at.push({ x, z, s: 0, tx: 1, tz: 0 }); return; } const [ox, oz] = raw[i - 1], L = Math.hypot(x - ox, z - oz); if (L < 1e-6) return; const n = Math.ceil(L / STEP); for (let k = 1; k <= n; k++) this.at.push({ x: ox + ((x - ox) * k) / n, z: oz + ((z - oz) * k) / n, s: s + (L * k) / n, tx: (x - ox) / L, tz: (z - oz) / L }); s += L; });
    this.at[0].tx = this.at[1].tx; this.at[0].tz = this.at[1].tz; this.length = s;
  }
  /** The point `s` along it. */
  point(s: number): Point { const l = this.at; let a = 0, b = l.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (l[m].s <= s) a = m; else b = m; } const p = l[a], q = l[b], k = Math.max(0, Math.min(1, (s - p.s) / (q.s - p.s))); return { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k, s, tx: q.tx, tz: q.tz }; }
  /** The nearest place on it: way along, and how far beside it. `near`: only within 60 mm of there, because the line passes close to itself. */
  find(x: number, z: number, near?: number): { s: number; off: number } {
    let best = 0, d = Infinity; const l = this.at; for (let i = 0; i < l.length; i++) { if (near !== undefined && Math.abs(l[i].s - near) > 0.06) continue; const e = (l[i].x - x) ** 2 + (l[i].z - z) ** 2; if (e < d) { d = e; best = i; } }
    const p = l[best], along = (x - p.x) * p.tx + (z - p.z) * p.tz; return { s: p.s + along, off: Math.sqrt(Math.max(0, d - along * along)) };
  }
}
