import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mechanism } from '../src/core/mechs.ts';
import type { RobotConfig } from '../src/core/robot.ts';
import type { RobotView } from '../src/worker/protocol.ts';

/* A stand-in for the browser: the panel only creates elements, reads text and reacts to clicks. */
let M: any;
class FE {
  tag: string; classList: CL; attrs = new Map<string, string>(); kids: Array<FE | string> = [];
  private _text = ''; listeners = new Map<string, Array<(e: unknown) => void>>(); style: Record<string, string> = {};
  hidden = false; className = '';
  constructor(tag = 'div') { this.tag = tag; this.classList = new CL(this); }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); if (k === 'class') { this.className = v; this.classList = new CL(this); for (const c of v.split(/\s+/)) if (c) this.classList.add(c); } }
  getAttribute(k: string) { return this.attrs.get(k) ?? null; }
  removeAttribute(k: string) { this.attrs.delete(k); }
  append(...k: Array<FE | string>) { k.forEach(x => this.kids.push(x)); return this; }
  replaceChildren(...c: Array<FE | string>) { this.kids = [...c]; }
  addEventListener(t: string, f: (e: unknown) => void) { const ls = this.listeners.get(t) ?? []; ls.push(f); this.listeners.set(t, ls); }
  removeEventListener() {}
  click() { this.listeners.get('click')?.forEach(f => f({})); }
  get textContent(): string { return this._text + this.kids.map(k => typeof k === 'string' ? k : k.textContent).join(''); }
  set textContent(v: string) { this._text = String(v); }
  get children() { return this.kids.filter(k => k instanceof FE) as FE[]; }
  querySelector(s: string): FE | null {
    const m = /^([a-z]+)(?:\.([\w-]+))?$/.exec(s); if (!m) return null;
    for (const k of this.kids) if (k instanceof FE) { if (k.tag === m[1] && (!m[2] || k.classList.contains(m[2]))) return k; }
    return null;
  }
}
class CL {
  private s = new Set<string>();
  constructor(private owner: FE) {}
  add(...v: string[]) { v.forEach(x => x && this.s.add(x)); this.sync(); }
  remove(...v: string[]) { v.forEach(x => this.s.delete(x)); this.sync(); }
  toggle(v: string, force?: boolean): boolean {
    if (force === undefined) { if (this.s.has(v)) this.s.delete(v); else this.s.add(v); }
    else { if (force) this.s.add(v); else this.s.delete(v); }
    this.sync(); return this.s.has(v);
  }
  contains(v: string) { return this.s.has(v); }
  private sync() { this.owner.attrs.set('class', [...this.s].join(' ')); this.owner.className = this.owner.attrs.get('class')!; }
}

beforeAll(async () => {
  vi.stubGlobal('Node', FE);
  vi.stubGlobal('HTMLSelectElement', FE);
  vi.stubGlobal('document', { createElement: (tag: string) => new FE(tag), createElementNS: () => new FE('svg') });
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn() } });
  M = await import('../src/ui/telemetry.ts');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => (navigator as any).clipboard.writeText.mockClear());

const robot = (o: Partial<RobotView> = {}): RobotView => ({
  x: 10, y: -5, heading: 350, speed: 90, lift: 2, wrist: 0, claw: true, slip: 0,
  motors: [{ port: 1, rpm: 1200, amps: 2.5, temp: 30 }, { port: 2, rpm: -800, amps: 1, temp: 60 }],
  tipped: false, volts: 12.6, charge: 1, odom: null, step: -2, ran: null, beams: [],
  sensors: ['turned 12.3°', 'nothing in range'], mechs: [['Intake', 'spinning']], ...o,
});
const config = (o: Partial<RobotConfig> = {}): RobotConfig => ({
  v: 2, name: 'T', massKg: 5, comHeightIn: 4, frame: { lengthIn: 12, widthIn: 12 },
  drive: { preset: 'x', groups: [{ name: 'Front left', motors: [{ port: 1, cartridge: 600 }], ratio: 0.5, wheels: [] }, { name: 'Front right', motors: [{ port: 2, cartridge: 600 }], ratio: 0.5, wheels: [] }], mu: 1, tractionMu: 1, rollingResistance: 0, efficiency: 1 },
  lift: { type: 'none', motors: [], ratio: 1, stageKg: 0, assist: 0, stages: 1, spoolIn: 1, travelIn: 0, armIn: 0, pivotXIn: 0, pivotZIn: 0, topDeg: 0 },
  wrist: { on: false, motor: { port: 0, cartridge: 600 }, ratio: 1 },
  roller: { on: false, motor: { port: 0, cartridge: 600 }, mu: 1 },
  claw: { on: true, drive: 'piston', adi: 'A', motor: { port: 0, cartridge: 600 }, forceN: 0, mu: 1 },
  sensors: [{ kind: 'imu', port: 10, on: 'base', x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, { kind: 'distance', port: 11, on: 'base', x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }],
  cad: [], hideBuiltin: false, noise: { imuDegPerMin: 0, imuScale: 0, motorSpread: 0, sensors: 0 },
  ...o,
});
const mechCfg = (): RobotConfig => config({ mechs: [{ id: 1, type: 'intake', name: 'Intake', on: 'chassis', at: 'front', out: 0, side: 0, up: 0, power: 'motor', motors: [], ratio: 1, adi: '', turn: 'none', turnBy: 'motor', turnMotor: { port: 0, cartridge: 600 }, turnRatio: 1, turnAdi: '', rest: 0, turned: 0, spread: false, spreadAdi: '', rubber: '30A', keys: { a: '', b: '', turn: '', spread: '' }, set: {} } as Mechanism] });
const find = (el: FE, text: string): FE | null => { let out: FE | null = null; const walk = (e: FE) => { if (out) return; if (e.tag === 'button' && e.textContent === text) out = e; e.children.forEach(walk); }; walk(el); return out; };
const num = (tel: any, key: string) => tel._num.get(key).textContent;

describe('turn rate', () => {
  it('is degrees per second from the two newest samples', () => {
    expect(M.turnRate([{ t: 0, h: 0 }, { t: 2, h: 72 }], 2)).toBe(36);
  });
  it('wraps at 360°', () => {
    expect(M.turnRate([{ t: 0, h: 350 }, { t: 1, h: 10 }], 1)).toBe(20);
    expect(M.turnRate([{ t: 0, h: 10 }, { t: 1, h: 350 }], 1)).toBe(-20);
  });
  it('needs two samples', () => { expect(M.turnRate([{ t: 0, h: 0 }], 0)).toBe(0); expect(M.turnRate([], 0)).toBe(0); });
  it('gives zero on equal timestamps', () => { expect(M.turnRate([{ t: 0, h: 0 }, { t: 0, h: 90 }], 0)).toBe(0); });
});

describe('motor temperature', () => {
  it('is ok below 45°, warm from 45° and hot from 55°', () => {
    expect(M.tempState(null)).toBeNull(); expect(M.tempState(44.9)).toBe('ok'); expect(M.tempState(45)).toBe('warm');
    expect(M.tempState(54.9)).toBe('warm'); expect(M.tempState(55)).toBe('hot'); expect(M.tempState(90)).toBe('hot');
  });
});

describe('current', () => {
  it('sums the motor amps and is null without motors', () => {
    expect(M.ampsTotal([])).toBeNull(); expect(M.ampsTotal([{ amps: 2 }, { amps: 3.5 }])).toBe(5.5);
  });
});

describe('sensor readings', () => {
  it('takes the number behind the text, with switches as 1 and 0', () => {
    expect(M.sensorValue('turned 12.3°')).toBe(12.3); expect(M.sensorValue('1234 mm')).toBe(1234);
    expect(M.sensorValue('pressed')).toBe(1); expect(M.sensorValue('not pressed')).toBe(0);
    expect(M.sensorValue('nothing in range')).toBeNull(); expect(M.sensorValue(null)).toBeNull(); expect(M.sensorValue(undefined)).toBeNull();
  });
  it('has a unit per kind', () => {
    expect(M.sensorUnit('imu')).toBe('°'); expect(M.sensorUnit('distance')).toBe('mm'); expect(M.sensorUnit('switch')).toBe('');
    expect(M.sensorUnit('no such kind')).toBe('');
  });
});

describe('sparkline', () => {
  it('scales the last 10 s across the width and skips nulls', () => {
    expect(M.sparkOf([0, 1, 2], [0.5, 1.5, 2.5], 2)).toBe('104,20.8 117,10.4 130,0');
    expect(M.sparkOf([0, 1], [12.3, null], 1)).toBe('117,0');
    expect(M.sparkOf([], [], 0)).toBe('');
  });
});

describe('CSV', () => {
  const motors = [{ port: 1, name: 'Front left' }, { port: 2, name: 'Front right' }];
  const frames: any[] = [];
  for (const t of [0, 5, 10, 20, 35, 40]) frames.push({ t, x: t, y: t, h: t, speed: t, turn: t, volts: t, amps: t, lift: t, tipped: false, motors: [{ port: 1, rpm: t, amps: t, temp: t }, { port: 2, rpm: t, amps: t, temp: t }], sensors: [t, null] });
  it('keeps the last 30 s, one line per frame', () => {
    const text: string = M.csvOf(frames, motors, [{ kind: 'imu', port: 1, on: 'base', x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }, { kind: 'distance', port: 11, on: 'base', x: 0, y: 0, z: 0, yaw: 0, pitch: 0 }], 40);
    const lines: string[] = text.split('\n');
    expect(lines[0]).toContain('t (s)'); expect(lines[0]).toContain('Inertial sensor (°)');
    expect(lines.length).toBe(5); // 10, 20, 35, 40 remain; 0 and 5 fell out of the window
    expect(lines.some((l: string) => l.startsWith('10.00,'))).toBe(true); expect(lines.some((l: string) => l.startsWith('40.00,'))).toBe(true);
    expect(lines.some((l: string) => l.startsWith('5.00,'))).toBe(false);
  });
});

describe('telemetry panel', () => {
  let tel: any;
  beforeEach(() => { tel = new M.Telemetry({ onClose: vi.fn() }); });

  it('starts closed, and opens and closes', () => {
    expect(tel.on).toBe(false); expect(tel.el.hidden).toBe(true);
    tel.show(true); expect(tel.on).toBe(true); expect(tel.el.hidden).toBe(false);
    tel.show(false); expect(tel.on).toBe(false); expect(tel.el.hidden).toBe(true);
  });

  it('the close button calls onClose and shuts the panel', () => {
    tel.show(true); find(tel.el, 'Close')!.click();
    expect(tel._o.onClose).toHaveBeenCalledTimes(1);
    expect(tel.on).toBe(false); expect(tel.el.hidden).toBe(true);
  });

  it('shows robot position, heading, speed and turn rate', () => {
    tel.show(true);
    tel.update(robot(), config(), 0);
    expect(num(tel, 'x')).toBe('10.0 in'); expect(num(tel, 'y')).toBe('-5.0 in');
    expect(num(tel, 'heading')).toBe('350°'); expect(num(tel, 'speed')).toBe('90 in/s');
    expect(num(tel, 'turn')).toBe('0.0 °/s');
    tel.update(robot({ heading: 10 }), config(), 1);
    expect(num(tel, 'turn')).toBe('20.0 °/s');
  });

  it('shows the tipped state only while tipped', () => {
    tel.show(true);
    tel.update(robot({ tipped: true }), config(), 0);
    expect(tel._tip.hidden).toBe(false);
    tel.update(robot(), config(), 1);
    expect(tel._tip.hidden).toBe(true);
  });

  it('shows battery volts and total current', () => {
    tel.show(true);
    tel.update(robot(), config(), 0);
    expect(num(tel, 'volts')).toBe('12.6 V'); expect(tel._amps.val.textContent).toBe('3.5 A');
    tel.update(robot({ motors: [] }), config(), 1);
    expect(tel._amps.row.hidden).toBe(true); expect(num(tel, 'volts')).toBe('12.6 V');
  });

  it('lists the motors with rpm, current and a temperature bar', () => {
    tel.show(true);
    tel.update(robot(), config(), 0);
    expect(tel._trows.map((r: any) => r.port)).toEqual([1, 2]);
    expect(tel._trows[0].rpm.textContent).toBe('1200'); expect(tel._trows[1].rpm.textContent).toBe('-800');
    expect(tel._trows[0].temp.textContent).toBe('30.0 °C'); expect(tel._trows[1].temp.textContent).toBe('60.0 °C');
    expect(tel._trows[1].fill.style.width).toBe('75%'); expect(tel._trows[1].fill.getAttribute('class')).toBe('tel-temp-fill hot');
    tel.update(robot({ motors: [] }), config(), 1);
    expect(tel._trows[0].rpm.textContent).toBe('—'); expect(tel._trows[0].fill.getAttribute('class')).toBe('tel-temp-fill ok');
  });

  it('shows lift, mechanisms and sensors only when the robot has them', () => {
    tel.show(true);
    const cfg = config({ lift: { ...config().lift, type: 'elevator' } });
    tel.update(robot({ lift: 7.5 }), cfg, 0);
    expect(tel._secs.get('lift')!.hidden).toBe(false); expect(num(tel, 'lift')).toBe('7.5 in');
    tel.update(robot({ mechs: [['Intake', 'spinning']] }), mechCfg(), 1);
    expect(tel._secs.get('mechs')!.hidden).toBe(false);
    expect(tel._mrows[0].lab.textContent).toBe('Intake'); expect(tel._mrows[0].val.textContent).toBe('spinning');
    tel.update(robot({ mechs: [] }), mechCfg(), 2);
    expect(tel._mrows[0].val.textContent).toBe('—');
    tel.update(robot(), config(), 3);
    expect(tel._secs.get('sensors')!.hidden).toBe(false);
    expect(tel._srows[0].read.textContent).toBe('turned 12.3°'); expect(tel._srows[1].read.textContent).toBe('nothing in range');
    expect(tel.el.textContent).toContain('Port 10'); expect(tel.el.textContent).toContain('Inertial sensor'); expect(tel.el.textContent).toContain('mm');
  });

  it('hides sections the robot does not have', () => {
    tel.show(true);
    tel.update(robot(), config({ drive: { ...config().drive, groups: [] } }), 0);
    expect(tel._secs.get('motors')!.hidden).toBe(true);
    tel.update(robot(), config({ lift: { ...config().lift, type: 'none' }, sensors: [] }), 0);
    expect(tel._secs.get('lift')!.hidden).toBe(true); expect(tel._secs.get('sensors')!.hidden).toBe(true);
  });

  it('repaints at most 10 times a second', () => {
    tel.show(true);
    tel.update(robot({ speed: 100 }), config(), 0); expect(num(tel, 'speed')).toBe('100 in/s');
    tel.update(robot({ speed: 200 }), config(), 0.05); expect(num(tel, 'speed')).toBe('100 in/s'); // throttled
    tel.update(robot({ speed: 300 }), config(), 0.1); expect(num(tel, 'speed')).toBe('300 in/s');
  });

  it('does nothing while closed, then shows the latest values', () => {
    tel.show(false);
    tel.update(robot({ speed: 777 }), config(), 0);
    expect(tel._num.get('speed')).toBeUndefined(); // nothing drawn while closed
    tel.show(true);
    tel.update(robot({ speed: 777 }), config(), 0);
    expect(num(tel, 'speed')).toBe('777 in/s');
  });

  it('resets the history and the shown values', () => {
    tel.show(true); tel.update(robot(), config(), 0);
    tel.reset();
    expect(num(tel, 'speed')).toBe('—'); expect(num(tel, 'volts')).toBe('—');
    expect(tel._srows[0].trace.getAttribute('points')).toBe('');
    expect(tel._f.length).toBe(0);
  });

  it('updates the elements in place instead of rebuilding them', () => {
    tel.show(true); tel.update(robot(), config(), 0);
    const read = tel._srows[0].read; const trace = tel._srows[0].trace;
    tel.update(robot({ sensors: ['turned 99.9°', 'nothing in range'] }), config(), 1);
    expect(read).toBe(tel._srows[0].read); expect(trace).toBe(tel._srows[0].trace);
    expect(read.textContent).toBe('turned 99.9°');
  });

  it('copies the last 30 s as CSV', () => {
    tel.show(true);
    let r = robot(); for (const t of [0, 5, 10, 20, 35, 40]) tel.update(r, config(), t);
    find(tel.el, 'Copy as CSV')!.click();
    const arg = (navigator as any).clipboard.writeText.mock.calls[0][0];
    const lines = arg.split('\n');
    expect(lines[0]).toContain('t (s)'); expect(lines[0]).toContain('Front left (rpm)'); expect(lines[0]).toContain('Distance sensor (mm)');
    expect(lines.length).toBe(5);
    expect(arg).toContain('40.00'); expect(lines.some((l: string) => l.startsWith('5.00,'))).toBe(false);
  });
});
