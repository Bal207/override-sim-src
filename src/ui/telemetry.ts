// Live robot and sensor numbers from each match frame, in a panel the match page can open over the field.
// Somebody else connects it: it takes the place of drawHud's line of numbers, this file only builds it.
// Pure helpers turn frames into what is shown; tests/telemetry.test.ts covers them.
import { h, svg } from './dom.ts';
import type { RobotView } from '../worker/protocol.ts';
import { motorsOf, SENSORS, type RobotConfig, type Sensor } from '../core/robot.ts';
import './telemetry.css';

export type RobotStatus = RobotView; // the real type of status.robots[i]

const PAINT_S = 0.1;   // at most 10 repaints a second
const KEEP_S = 30;     // seconds of history kept, for "Copy as CSV"
const SPARK_S = 10;    // seconds a sparkline shows
const TEMP_MAX = 80;   // °C where the motor temperature bar is full
const SPARK_W = 130;   // sparkline user units wide
const SPARK_H = 26;    // ... and tall

export const tempState = (c: number | null): 'ok' | 'warm' | 'hot' | null =>
  c == null ? null : c >= 55 ? 'hot' : c >= 45 ? 'warm' : 'ok';

/** Degrees turned per second between the two newest samples, wrapping at 360°. */
export const turnRate = (hist: { t: number; h: number }[], t: number): number => {
  const n = hist.length; if (n < 2) return 0;
  const a = hist[n - 2], b = hist[n - 1]; const dt = b.t - a.t; if (dt <= 0) return 0;
  let dh = b.h - a.h; while (dh > 180) dh -= 360; while (dh < -180) dh += 360;
  return dh / dt;
};

/** Total motor current from the frame, null when it has no motors. */
export const ampsTotal = (m: { amps: number }[]): number | null =>
  m.length ? m.reduce((a, m) => a + m.amps, 0) : null;

/** Number behind a sensor reading: "pressed" is 1, "not pressed" is 0, else the first number in the text. */
export const sensorValue = (text: string | null | undefined): number | null => {
  if (text === 'pressed') return 1; if (text === 'not pressed') return 0;
  if (!text) return null; const m = /-?\d+(\.\d+)?/.exec(text); return m ? +m[0] : null;
};

export const sensorUnit = (kind: string): string => ({
  imu: '°', rotation: '°', encoder: 'counts', pot: 'counts', switch: '', line: 'counts', gyro: '°', accel: 'counts',
  distance: 'mm', ultrasonic: 'mm', optical: 'hue °', gps: 'in', vision: 'patches', aivision: 'objects',
}[kind] ?? '');

/** Without a minus in front of a rounded zero. */ const fix = (n: number) => (x: number) => x.toFixed(n).replace(/^-(?=[0.]+$)/, '');
const f0 = fix(0), f1 = fix(1), f2 = fix(2);
const show = (v: number | null | undefined, f: (x: number) => string) => v == null ? '—' : f(v);

/** One sampled frame: everything the panel can show, numbers only. */
export interface Frame { t: number; x: number; y: number; h: number; speed: number; turn: number; volts: number; amps: number | null; lift: number; tipped: boolean; motors: Mot[]; sensors: (number | null)[]; mechs: [string, string][]; }
export type Mot = { port: number; name: string; rpm: number | null; amps: number | null; temp: number | null };

/** The last 30 s of frames as CSV: one line per frame, one column per shown number. */
export const csvOf = (frames: Frame[], motors: { port: number; name: string }[], sensors: Sensor[], now: number): string => {
  const cut = now - KEEP_S, rows = frames.filter(f => f.t >= cut);
  const head = ['t (s)', 'x (in)', 'y (in)', 'heading (°)', 'speed (in/s)', 'turn (°/s)', 'volts (V)', 'amps (A)', 'lift (in)'];
  for (const m of motors) { head.push(`M${m.port} ${m.name} (rpm)`, `M${m.port} ${m.name} (A)`, `M${m.port} ${m.name} (°C)`); }
  for (const [i, s] of sensors.entries()) head.push(`S${i} ${SENSORS[s.kind].name} (${sensorUnit(s.kind)})`);
  const line = (f: Frame): string => [
    f2(f.t), f2(f.x), f2(f.y), f2(f.h), f2(f.speed), f2(f.turn), f2(f.volts), show(f.amps, f2), show(f.lift, f2),
    ...motors.flatMap(m => [show(f.motors.find(q => q.port === m.port)?.rpm ?? null, f0), show(f.motors.find(q => q.port === m.port)?.amps ?? null, f1), show(f.motors.find(q => q.port === m.port)?.temp ?? null, f1)]),
    ...sensors.map((_, i) => show(f.sensors[i], f2)),
  ].join(',');
  return [head.join(','), ...rows.map(line)].join('\n');
};

/** Sparkline of the last 10 s: x runs across the window, y from the bottom up between 0 (or the lowest value) and the highest. */
export const sparkOf = (ts: number[], vs: (number | null)[], now: number): string => {
  const cut = now - SPARK_S, pts: string[] = []; let hi = 0, lo = 0;
  for (const [i, v] of vs.entries()) if (v != null && ts[i] >= cut) { hi = Math.max(hi, v); lo = Math.min(lo, v); }
  if (hi === lo) return '';
  for (const [i, v] of vs.entries()) if (v != null && ts[i] >= cut) pts.push(`${+(((ts[i] - cut) / SPARK_S) * SPARK_W).toFixed(2)},${+(SPARK_H * (hi - v) / (hi - lo)).toFixed(2)}`);
  return pts.join(' ');
};

type MotRow = { port: number; name: string; rpm: HTMLElement; amps: HTMLElement; temp: HTMLElement; fill: HTMLElement };
type MechRow = { lab: HTMLElement; val: HTMLElement };
type SenRow = { read: HTMLElement; trace: SVGElement; index: number };

export class Telemetry {
  readonly el: HTMLElement;
  private _o: { onClose: () => void };
  private _on = false; private _paint = -Infinity; private _key = '';
  private _f: Frame[] = []; private _h: { t: number; h: number }[] = [];
  private _last: { r: RobotStatus; config: RobotConfig; time: number } | null = null;
  private _num = new Map<string, HTMLElement>(); private _cont = new Map<string, HTMLElement>(); private _secs = new Map<string, HTMLElement>();
  private _trows: MotRow[] = []; private _srows: SenRow[] = []; private _mrows: MechRow[] = [];
  private _tip: HTMLElement | null = null; private _amps: { row: HTMLElement; val: HTMLElement } | null = null;

  constructor(o: { onClose: () => void }) { this._o = o;
    const bar = h('div', { class: 'tel-bar' },
      h('h2', {}, 'Robot data'),
      h('button', { class: 'act tel-act', title: 'The last 30 seconds, for a spreadsheet', 'aria-label': 'Copy the last 30 seconds as CSV', onclick: () => void this._copy() }, 'Copy as CSV'),
      h('button', { class: 'act tel-act', 'aria-label': 'Close the panel', onclick: () => { this._o.onClose(); this.show(false); } }, 'Close'));
    this.el = h('div', { class: 'tel' },
      bar,
      this._sec('Robot', 'robot'),
      this._sec('Battery', 'battery'),
      this._sec('Motors', 'motors'),
      this._sec('Lift', 'lift'),
      this._sec('Mechanisms', 'mechs'),
      this._sec('Sensors', 'sensors'));
    this.el.hidden = true; // starts closed; the match page opens it with show()
  }

  private _sec(title: string, key: string): HTMLElement {
    const rows = h('div', { class: 'tel-rows' });
    this._cont.set(key, rows);
    const sec = h('section', { class: 'tel-sec' }, h('h2', {}, title), rows);
    this._secs.set(key, sec);
    return sec;
  }

  /** Builds the static structure once per robot config; values are rewritten in place afterwards. */
  private _structure(config: RobotConfig): void {
    const key = JSON.stringify({
      m: motorsOf(config).map(d => [d.role, Math.abs(d.def.port)]),
      lift: config.lift.type,
      mechs: config.mechs?.map(m => m.id),
      s: config.sensors.map(s => [s.kind, s.port]),
    });
    if (this._key === key) return; this._key = key;
    this._num.clear(); this._trows = []; this._srows = []; this._mrows = [];
    this._tip = null; this._amps = null;
    for (const rows of this._cont.values()) rows.replaceChildren();
    const line = (label: string, key: string): HTMLElement => {
      const v = h('span', { class: 'tel-num' }); this._num.set(key, v);
      return h('div', { class: 'row' }, h('span', { class: 'lab' }, label), h('div', { class: 'ctl' }, v));
    };
    const robot = this._cont.get('robot')!;
    robot.append(line('X', 'x'), line('Y', 'y'), line('Heading', 'heading'), line('Speed', 'speed'), line('Turn rate', 'turn'));
    this._tip = h('div', { class: 'row tel-tip' }, h('span', { class: 'lab' }, 'Tipped'), h('span', { class: 'tel-num tel-bad' }, 'Tipped over'));
    robot.append(this._tip);
    const batt = this._cont.get('battery')!;
    batt.append(line('Volts', 'volts'));
    const amps = line('Amps', 'amps'); this._amps = { row: amps, val: this._num.get('amps')! }; batt.append(amps);
    const motors = this._cont.get('motors')!;
    const body = h('tbody', {});
    for (const d of motorsOf(config)) {
      const port = Math.abs(d.def.port);
      const rpm = h('span', { class: 'tel-num' }), amps = h('span', { class: 'tel-num' });
      const temp = h('span', { class: 'tel-num' }), fill = h('div', { class: 'tel-temp-fill ok' });
      fill.style.width = '0%';
      const cell = h('div', { class: 'tel-temp' }, temp, h('div', { class: 'tel-temp-track' }, fill));
      this._trows.push({ port, name: d.role, rpm, amps, temp, fill });
      body.append(h('tr', {}, h('td', {}, String(port)), h('td', {}, d.role), h('td', { class: 'tel-r' }, rpm), h('td', { class: 'tel-r' }, amps), h('td', {}, cell)));
    }
    motors.append(h('table', { class: 'tel-table' },
      h('thead', {}, h('tr', {}, ['Port', 'Name', 'RPM', 'Current', 'Temperature'].map(t => h('th', {}, t)))), body));
    if (config.lift.type !== 'none') { this._cont.get('lift')!.append(line('Lift', 'lift')); }
    for (let k = config.mechs?.length ?? 0; k > 0; k--) {
      const lab = h('span', {}), val = h('span', { class: 'tel-num' });
      this._mrows.push({ lab, val });
      this._cont.get('mechs')!.append(h('div', { class: 'row' }, lab, h('div', { class: 'ctl' }, val)));
    }
    for (const [i, s] of config.sensors.entries()) {
      const kind = SENSORS[s.kind];
      const port = kind.wire === 'smart' ? `Port ${s.port}` : `${s.port ? `Expander ${s.port}, ` : ''}${s.adi}${kind.wire === 'pair' ? s.adi2 ?? '' : ''}`;
      const read = h('span', { class: 'tel-num' }), unit = h('span', { class: 'tel-dim' }, sensorUnit(s.kind));
      const trace = svg('polyline', { class: 'tel-trace', points: '', fill: 'none', stroke: 'var(--ink)', 'stroke-width': '1.2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      const spark = svg('svg', { class: 'tel-spark' }, trace);
      this._srows.push({ read, trace, index: i });
      this._cont.get('sensors')!.append(h('div', { class: 'tel-line' }, h('span', {}, kind.name), h('span', { class: 'tel-dim' }, port), read, unit, spark));
    }
    this._secs.get('motors')!.hidden = motorsOf(config).length === 0;
    this._secs.get('lift')!.hidden = config.lift.type === 'none';
    this._secs.get('mechs')!.hidden = !(config.mechs?.length ?? 0);
    this._secs.get('sensors')!.hidden = config.sensors.length === 0;
  }

  /** Called once per frame with the match's picture of one robot. Silent while closed, ten repaints a second open. */
  update(r: RobotStatus, config: RobotConfig, time: number): void {
    if (!this._on) return; // do nothing while closed; the history stays
    this._structure(config);
    const sm = new Map<number, { rpm: number; amps: number; temp: number }>(r.motors.map(m => [Math.abs(m.port), m]));
    const motors = motorsOf(config).map(d => { const s = sm.get(Math.abs(d.def.port)); return { port: Math.abs(d.def.port), name: d.role, rpm: s?.rpm ?? null, amps: s?.amps ?? null, temp: s?.temp ?? null }; });
    this._h.push({ t: time, h: r.heading });
    while (this._h.length > 1 && this._h[0].t < time - 60) this._h.shift();
    const turn = turnRate(this._h, time);
    const frame: Frame = { t: time, x: r.x, y: r.y, h: r.heading, speed: r.speed, turn, volts: r.volts, amps: ampsTotal(r.motors), lift: r.lift, tipped: !!r.tipped, motors, sensors: r.sensors.map(sensorValue), mechs: r.mechs ?? [] };
    this._f.push(frame); const cut = time - KEEP_S;
    while (this._f.length > 1 && this._f[0].t < cut) this._f.shift();
    if (this._f.length > 2000) this._f = this._f.slice(-2000);
    this._last = { r, config, time };
    if (time - this._paint < PAINT_S) return;
    this._paint = time;
    this._draw();
  }

  private _draw(): void {
    const { r, time } = this._last!; const s = this._f[this._f.length - 1]!;
    const set = (key: string, text: string) => { const e = this._num.get(key); if (e) e.textContent = text; };
    set('x', f1(s.x) + ' in'); set('y', f1(s.y) + ' in'); set('heading', f0(s.h) + '°');
    set('speed', f0(s.speed) + ' in/s'); set('turn', f1(s.turn) + ' °/s');
    if (this._tip) this._tip.hidden = !s.tipped;
    set('volts', f1(s.volts) + ' V');
    if (this._amps) { this._amps.row.hidden = s.amps == null; this._amps.val.textContent = show(s.amps, f1) + ' A'; }
    set('lift', f1(s.lift) + ' in');
    for (const [i, row] of this._trows.entries()) {
      const m = s.motors[i]; row.rpm.textContent = show(m.rpm, f0); row.amps.textContent = show(m.amps, f1);
      const st = tempState(m.temp); row.temp.textContent = show(m.temp, f1) + ' °C';
      row.fill.style.width = m.temp == null ? '0%' : `${Math.min(100, Math.max(0, (m.temp / TEMP_MAX) * 100))}%`;
      row.fill.setAttribute('class', `tel-temp-fill ${st ?? 'ok'}`);
    }
    this._mrows.forEach((row, i) => { const me = r.mechs?.[i]; row.lab.textContent = me ? me[0] : 'Mechanism'; row.val.textContent = me ? me[1] : '—'; });
    const cut = time - SPARK_S;
    for (const row of this._srows) {
      row.read.textContent = r.sensors?.[row.index]?.replace(/-(?=0(\.0+)?(?![\d.]))/g, '') ?? '—';
      const ts: number[] = [], vs: (number | null)[] = [];
      for (const f of this._f) if (f.t >= cut) { ts.push(f.t); vs.push(f.sensors[row.index]); }
      row.trace.setAttribute('points', sparkOf(ts, vs, time));
    }
  }

  /** Opens and closes the panel. */
  show(on: boolean): void { this._on = on; this.el.hidden = !on; if (on) this._paint = -Infinity; } // repaint next frame
  get on(): boolean { return this._on; }
  /** Forgets the history and clears every shown value. */
  reset(): void {
    this._f = []; this._h = []; this._last = null; this._paint = -Infinity;
    for (const v of this._num.values()) v.textContent = '—';
    if (this._tip) this._tip.hidden = true;
    if (this._amps) this._amps.val.textContent = '—';
    for (const row of this._trows) { row.rpm.textContent = '—'; row.amps.textContent = '—'; row.temp.textContent = '—'; row.fill.style.width = '0%'; row.fill.setAttribute('class', 'tel-temp-fill ok'); }
    for (const row of this._mrows) row.val.textContent = '—';
    for (const row of this._srows) { row.read.textContent = '—'; row.trace.setAttribute('points', ''); }
  }

  private async _copy(): Promise<void> {
    if (!this._last) return;
    const { config, time } = this._last;
    const text = csvOf(this._f, this._trows.map(m => ({ port: m.port, name: m.name })), config.sensors, time);
    await navigator.clipboard?.writeText(text);
  }
}
