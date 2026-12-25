import { spawn, type ChildProcess } from 'node:child_process';
import type { Readable } from 'node:stream';
/** A running robot program. Each exchange sends sensor readings and returns the commands 10 ms later. */
export class Program {
  private p: ChildProcess; private buf = ''; private wait: ((s: string) => void) | null = null; exited: string | null = null;
  constructor(bin: string, private onOutput: (s: string) => void = () => {}) {
    this.p = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe', 'pipe'] });
    for (const s of [this.p.stdout!, this.p.stderr!]) s.on('data', d => this.onOutput(String(d)));
    this.p.stdin!.on('error', () => {});
    (this.p.stdio[3] as Readable).on('data', d => {
      this.buf += d; let k: number;
      while ((k = this.buf.indexOf('E\n')) >= 0 && (k === 0 || this.buf[k - 1] === '\n' || (k = this.buf.indexOf('\nE\n') + 1) > 0)) { const m = this.buf.slice(0, k); this.buf = this.buf.slice(k + 2); const w = this.wait; this.wait = null; w?.(m); }
    });
    this.p.on('exit', (code, sig) => { this.exited = `The robot program stopped (${sig ?? 'code ' + code}).`; const w = this.wait; this.wait = null; w?.('l ' + this.exited + '\n'); });
  }
  exchange(sensors: string): Promise<string> { if (this.exited) return Promise.resolve(''); return new Promise(r => { this.wait = r; this.p.stdin!.write(sensors); }); }
  kill() { if (!this.exited) this.p.kill('SIGKILL'); }
}
