// A one-way drive: a motor pushes a part along in one direction and slips over the teeth in the other, so rubber bands or springs can bring the part back.
/** How hard two teeth push on each other, N/m and N·s/m. Stiff enough that a claw gives way by about a millimetre. */ export const HARD = 20000; const SOFT = 40;
export class Ratchet {
  private off = 0;
  /** `k`: travel of the part per radian of the shaft, metres. `play`: how far the teeth move before they carry the part, metres. */
  constructor(readonly k: number, private play = 0, teeth = 12) { this.tooth = (2 * Math.PI * k) / teeth; }
  readonly tooth: number;
  /** Force on the part in the direction the ratchet drives. `a`, `w`: angle and speed of the shaft that way; `q`, `v`: travel and speed of the part that way. */
  push(a: number, w: number, q: number, v: number) {
    let x = a * this.k + this.off; if (x < q - this.tooth) { const n = Math.floor((q - x) / this.tooth); this.off += n * this.tooth; x += n * this.tooth; } // the teeth jump over
    x -= this.play; return x > q ? Math.max(0, HARD * (x - q) + SOFT * (w * this.k - v)) : 0;
  }
  /** Shaft angle at which the part has been pushed to `q`. */
  angle(q: number) { return (q + this.play - this.off) / this.k; }
}
