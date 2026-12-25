// Reads a V5 controller through a V5 Brain that runs examples/v5-controller-usb and prints the state of its controller.
// This only ever listens: the page never sends anything to the Brain.
import { BTN } from '../core/session.ts';
import type { RawPad } from './controls.ts';

/** `$V5C,<count>,<LX>,<LY>,<RX>,<RY>,<buttons in hex>*<checksum in hex>`, sticks from -127 to 127, buttons with the bits of BTN. */
export interface V5State { count: number; axes: [number, number, number, number]; buttons: number }
export const checksum = (s: string) => { let x = 0; for (let i = 0; i < s.length; i++) x ^= s.charCodeAt(i); return x.toString(16).toUpperCase().padStart(2, '0'); };
export const writeLine = (s: V5State) => { const b = `V5C,${s.count},${s.axes.join(',')},${s.buttons.toString(16).toUpperCase()}`; return `$${b}*${checksum(b)}\n`; };
const LINE = /^V5C,(\d{1,5}),(-?\d{1,3}),(-?\d{1,3}),(-?\d{1,3}),(-?\d{1,3}),([0-9A-Fa-f]{1,3})\*([0-9A-Fa-f]{2})$/, LONGEST = 64;
export function readLine(line: string): V5State | null {
  const at = line.lastIndexOf('$'), m = at < 0 ? null : LINE.exec(line.slice(at + 1).trim()); if (!m || checksum(line.slice(at + 1, line.lastIndexOf('*'))) !== m[7].toUpperCase()) return null;
  const axes = [m[2], m[3], m[4], m[5]].map(Number) as V5State['axes']; return axes.some(v => Math.abs(v) > 127) ? null : { count: +m[1], axes, buttons: parseInt(m[6], 16) };
}
/** Puts lines back together from pieces of any size. Other output, noise, half lines and wrong checksums are dropped. */
export class StateReader {
  good = 0; bad = 0; private rest = '';
  push(bytes: Uint8Array): V5State[] {
    const out: V5State[] = []; for (const b of bytes) {
      if (b === 10 || b === 13 || b === 0) { if (this.rest) { const s = readLine(this.rest); if (s) { this.good++; out.push(s); } else if (this.rest.includes('$V5C')) this.bad++; } this.rest = ''; }
      else if (b === 36) this.rest = '$'; else if (this.rest) this.rest = this.rest.length >= LONGEST ? '' : this.rest + String.fromCharCode(b); // nothing counts before a $
    } return out;
  }
}
/** The state as a gamepad in the browser's standard layout. */
export function asPad(s: V5State): RawPad { const b = new Array<boolean>(16).fill(false); for (const [k, i] of [['B', 0], ['A', 1], ['Y', 2], ['X', 3], ['L1', 4], ['R1', 5], ['L2', 6], ['R2', 7], ['UP', 12], ['DOWN', 13], ['LEFT', 14], ['RIGHT', 15]] as const) b[i] = !!(s.buttons & BTN[k]); return { axes: [s.axes[0] / 127, -s.axes[1] / 127, s.axes[2] / 127, -s.axes[3] / 127], buttons: b }; }

interface Port { open(o: { baudRate: number }): Promise<void>; close(): Promise<void>; readable: ReadableStream<Uint8Array> | null }
interface Serial { requestPort(o: { filters: { usbVendorId: number }[] }): Promise<Port> }
const api = () => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { serial?: Serial }).serial);
const REST: RawPad = { axes: [0, 0, 0, 0], buttons: new Array<boolean>(16).fill(false) };
export class VexSerial {
  state: 'off' | 'opening' | 'on' = 'off'; error = ''; private reader: ReadableStreamDefaultReader<Uint8Array> | null = null; private lines = new StateReader(); private last: V5State | null = null; private at = 0; private since = 0; private done: Promise<void> = Promise.resolve();
  constructor(private now = () => performance.now()) {}
  get supported() { return !!api(); }
  /** ms since the last good line, or since the port opened */ get quiet() { return this.now() - Math.max(this.at, this.since); }
  get heard() { return this.lines.good > 0; }
  /** Null while not connected. A Brain that goes silent reads as centred sticks, so a robot never drives off on an old value. */
  pad(): RawPad | null { return this.state !== 'on' ? null : this.last && this.now() - this.at < 300 ? asPad(this.last) : REST; }
  /** Has to be called from a click: the browser asks which port to use. */
  async connect() {
    const s = api(); if (!s) { this.error = 'This browser cannot read the port. Use Chrome or Edge on a computer.'; return; } if (this.state !== 'off') return; this.state = 'opening'; this.error = ''; let port: Port;
    try { port = await s.requestPort({ filters: [{ usbVendorId: 0x2888 }] }); } catch { this.state = 'off'; return; } // closed the list without choosing
    try { await port.open({ baudRate: 115200 }); } catch { this.state = 'off'; this.error = 'Could not open that port. Close VEXcode or any terminal that uses it, then try again.'; return; }
    this.state = 'on'; this.lines = new StateReader(); this.last = null; this.at = 0; this.since = this.now(); this.done = this.listen(port);
  }
  private async listen(port: Port) {
    let lost = false; try { while (port.readable && this.state === 'on') { const r = this.reader = port.readable.getReader(); try { for (;;) { const { value, done } = await r.read(); if (done) { lost = true; break; } for (const s of this.lines.push(value)) { this.last = s; this.at = this.now(); } } } finally { r.releaseLock(); } if (lost) break; } } catch { lost = true; }
    if (lost && this.state === 'on') this.error = 'The Brain was unplugged.'; this.state = 'off'; this.reader = null; this.last = null; await port.close().catch(() => {});
  }
  async disconnect() { this.state = 'off'; await this.reader?.cancel().catch(() => {}); await this.done; }
}
