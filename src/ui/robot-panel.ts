// The Robots page: which robot, its drivetrain, motors, lift, sensors and measured numbers.
import { DEFAULT_OBJECTS } from '../core/model.ts';
import { gameOf } from '../games/index.ts';
import { numberOf } from '../games/numbers.ts';
import { clawMotor, hasClaw, DRIFT_ROBOT, DRIVE_NAMES, LIFT_NAMES, MAX_TOTAL_W, SENSORS, driveGroups, driveLimit, freeAdi, freePort, holonomic, isArm, liftCartridge, liftKin, liftPreset, motorsOf, newSensor, power, problems, ratedRpm, ratioOf, speedAlong, type DriveGroup, type DrivePreset, type LiftType, type Mount, type MotorDef, type Reads, type RobotConfig, type Sensor, type SensorKind, type WheelType } from '../core/robot.ts';
import type { Cartridge } from '../core/motor.ts';
import type { FromWorker, RobotView, ToWorker } from '../worker/protocol.ts';
import type { Identified, Measurements } from '../core/identify.ts';
import { setWheel, same, type Pick } from './builder.ts';
import { chooseRobot, robotLine } from './robot-picker.ts';
import { check, h, icon, iconButton, number, row, section, select } from './dom.ts';
import { freshName, myRobot, ready, standard, type Store } from './store.ts';
import { mechPanel } from './mech-panel.ts';
import { mechsOf, usesMotor } from '../core/mechs.ts';

type Part = 'drive' | 'motors' | 'lift' | 'scoring' | 'sensors' | 'tuning';
const PARTS: [Part, string][] = [['drive', 'Drive'], ['motors', 'Motors'], ['lift', 'Lift'], ['scoring', 'Scoring'], ['sensors', 'Sensors'], ['tuning', 'Tuning']], LB = 0.45359237;
const READS: Record<Reads, string> = { wheel: 'Tracking wheel', lift: 'Lift shaft', wrist: 'Wrist', bottom: 'Lift down', top: 'Lift up', touch: 'Touch', x: 'x, forward', y: 'y, left', z: 'z, up' };
const MOUNTS: [Mount, string][] = [['base', 'Chassis'], ['carriage', 'Carriage'], ['wrist', 'Claw']];
const cell = (label: string, input: HTMLElement, unit = '') => h('label', { class: 'cell' }, h('span', {}, label, unit && h('i', {}, unit)), input);
export interface PanelHost { store(): Store; /** The robot changed: save, and set the field up again. */ changed(): void; redraw(): void; robot(): RobotView | undefined; warn(t: string): void }

export class RobotPanel {
  part: Part = 'drive'; pick: Pick = null; matched = true; private past: string[] = []; private future: string[] = []; private now = '';
  private meas: Partial<Measurements> = {}; private ident: Identified | null = null; private idBusy = false; private idWorker: Worker | null = null; private idSeq = 0;
  constructor(private host: PanelHost) { this.forget(); }
  private get c() { return myRobot(this.host.store()); }
  private snap() { const s = this.host.store(); return JSON.stringify({ robots: s.robots, robot: s.robot, objects: s.objects }); }
  forget() { this.now = this.snap(); this.past = []; this.future = []; this.pick = null; this.ident = null; }
  /** Call after any finished edit. */
  commit() { const s = this.snap(); if (s !== this.now) { this.past.push(this.now); if (this.past.length > 100) this.past.shift(); this.now = s; this.future = []; } this.host.changed(); this.host.redraw(); }
  private swap(a: string[], b: string[]) { const s = a.pop(); if (!s) return; b.push(this.now); this.now = s; Object.assign(this.host.store(), JSON.parse(s)); this.pick = null; this.host.changed(); this.host.redraw(); }
  undo() { this.swap(this.past, this.future); } redo() { this.swap(this.future, this.past); }
  choose(p: Pick) { this.pick = p; if (p) this.part = p.k === 'wheel' ? 'drive' : p.k === 'mech' ? 'scoring' : 'sensors'; this.host.redraw(); if (p) document.querySelector('.panel .card.sel')?.scrollIntoView({ block: 'nearest' }); }
  private edit(f: (c: RobotConfig) => void) { return () => { f(this.c); this.commit(); }; }
  private num(label: string, v: number, set: (v: number) => void, unit = '', min?: number, max?: number) { return cell(label, number(+v.toPrecision(4), x => { set(x); this.commit(); }, { min, max, label }), unit); }
  /** A gear ratio, typed as a number or as driving:driven teeth. */
  private ratio(v: number, set: (v: number) => void, label = 'Gear ratio') {
    return h('input', { type: 'text', class: 'ratio', value: String(+v.toFixed(4)), 'aria-label': label, title: 'A number, or driving:driven teeth such as 36:48', onchange: (e: Event) => { const i = e.target as HTMLInputElement, m = /^\s*([\d.]+)\s*(?:[:/]\s*([\d.]+))?\s*$/.exec(i.value), x = m ? +m[1] / +(m[2] ?? 1) : NaN; if (x >= 0.01 && x <= 20) { set(x); this.commit(); } else { i.value = String(+v.toFixed(4)); this.host.warn('Type a ratio between 0.01 and 20, such as 0.6 or 36:60.'); } } });
  }
  /** Updates the readings without rebuilding the panel. */
  live() { const r = this.host.robot(); if (!r) return; document.querySelectorAll<HTMLElement>('.panel [data-live]').forEach(e => { const k = e.dataset.live!, m = k[0] === 'm' ? r.motors.find(q => q.port === +k.slice(1)) : null, t = k[0] === 's' ? r.sensors[+k.slice(1)] ?? '' : m ? `${m.rpm.toFixed(0)} rpm, ${m.amps.toFixed(1)} A, ${m.temp.toFixed(0)} °C` : ''; if (e.textContent !== t) e.textContent = t; }); }

  private add(r: RobotConfig) { const s = this.host.store(); r.name = freshName(s, r.name); s.robots.push(r); s.robot = s.robots.length - 1; this.pick = null; this.commit(); }
  /** A new robot, to change from the usual one. */
  make() { this.add({ ...standard(this.host.store().game), name: 'New robot' }); }
  draw(): (HTMLElement | null | false)[] {
    const s = this.host.store(), c = this.c, p = power(c), bad = problems(c), meter = (label: string, v: number, max: number) => h('div', { class: `meter${v > max ? ' over' : ''}` }, h('span', {}, label), h('b', {}, `${+v.toFixed(1)} of ${max} W`), h('div', { class: 'track' }, h('div', { style: `width:${Math.min(100, (v / max) * 100)}%` })));
    const add = (r: RobotConfig) => this.add(r);
    return [
      h('section', { class: 'which' }, h('div', { class: 'bot-pick' }, robotLine('Robot', c, s.alliance, () => void chooseRobot({ title: 'Choose a robot', side: s.alliance, list: s.robots.map((q, i) => ({ id: String(i), c: q })), now: String(s.robot), pick: v => { s.robot = +v; this.pick = null; this.commit(); }, make: ['New robot', () => this.make()] })), iconButton('undo', 'Undo robot change', () => this.undo(), !this.past.length), iconButton('redo', 'Redo robot change', () => this.redo(), !this.future.length)),
        h('div', { class: 'links' }, h('button', { class: 'text', onclick: () => this.make() }, 'New'), s.game === 'override' && h('button', { class: 'text', title: 'Tank on four omni wheels with a sideways tracking wheel, as examples/drift-mpc expects', onclick: () => add(structuredClone(DRIFT_ROBOT)) }, 'New drift tank'), h('button', { class: 'text', onclick: () => add(structuredClone(c)) }, 'Duplicate'), h('button', { class: 'text', onclick: () => { const n = prompt('Robot name', c.name)?.trim(); if (!n || n === c.name) return; if (s.robots.some(r => r.name === n)) return this.host.warn('Another robot already has that name.'); for (const o of s.others) if (o.robot === c.name) o.robot = n; c.name = n; this.commit(); } }, 'Rename'), h('button', { class: 'text', disabled: s.robots.length < 2, onclick: () => { s.robots.splice(s.robot, 1); s.robot = Math.max(0, s.robot - 1); this.pick = null; this.commit(); } }, 'Delete')),
        h('div', { class: 'meters' }, meter('Drivetrain motors', p.drive, driveLimit(c)), meter('All motors', p.total, MAX_TOTAL_W)), bad.length > 0 && h('ul', { class: 'problems' }, bad.map(b => h('li', {}, b)))),
      h('div', { class: 'seg parts', role: 'group', 'aria-label': 'Part of the robot' }, PARTS.map(([k, t]) => h('button', { 'aria-pressed': String(this.part === k), onclick: () => { this.part = k; this.pick = null; this.host.redraw(); } }, t))),
      ...({ drive: () => this.drive(), motors: () => this.motors(), lift: () => this.lift(), scoring: () => this.scoring(add), sensors: () => this.sensors(), tuning: () => this.tuning() }[this.part])(),
    ];
  }
  // ---------- drive ----------
  private drive() {
    const c = this.c, d = c.drive, custom = () => { d.preset = 'custom'; }, fwd = speedAlong(c, 1, 0), side = speedAlong(c, 0, 1);
    const preset = (p: DrivePreset) => { d.preset = p;
      if (p !== 'custom') { const g = driveGroups(p), ms = g.flatMap(x => x.motors); d.groups = []; const taken = new Set([...motorsOf(c).map(r => Math.abs(r.def.port)), ...c.sensors.map(s => s.port)]); // move motors off ports that something else uses
        for (const m of ms) if (taken.has(Math.abs(m.port))) for (let n = 1; n <= 21; n++) if (!taken.has(n) && !ms.some(q => Math.abs(q.port) === n)) { m.port = Math.sign(m.port) * n; break; } d.groups = g; }
      this.pick = null; this.commit(); };
    const card = (g: DriveGroup, gi: number) => h('div', { class: 'group' },
      h('div', { class: 'group-head' }, h('input', { type: 'text', value: g.name, 'aria-label': 'Group name', onchange: (e: Event) => { g.name = (e.target as HTMLInputElement).value.trim() || g.name; this.commit(); } }), iconButton('close', `Remove ${g.name}`, this.edit(() => { d.groups.splice(gi, 1); custom(); this.pick = null; }))),
      h('div', { class: 'gear' }, h('span', {}, g.motors.length ? `${g.motors.length} motor${g.motors.length > 1 ? 's' : ''}, geared` : 'No motor, rolls freely.'), g.motors.length > 0 && [this.ratio(g.ratio, v => { g.ratio = v; custom(); }), h('span', {}, `= ${(ratedRpm(g.motors[0]) * ratioOf(g, g.motors[0])).toFixed(0)} rpm`)]),
      g.wheels.map((w, i) => { const p: Pick = { k: 'wheel', g: gi, i }, sel = same(this.pick, p), set = (v: Partial<typeof w>) => { setWheel(c, w, v, this.matched); this.commit(); }, sizes = [...new Set([2, 2.75, 3.25, 4, w.dia])].sort((a, b) => a - b);
        return h('div', { class: `card${sel ? ' sel' : ''}` }, h('div', { class: 'card-head' }, h('button', { class: 'pick', 'aria-expanded': String(sel), onclick: () => this.choose(sel ? null : p) }, h('b', {}, `${{ omni: 'Omni', traction: 'Traction', mecanum: 'Mecanum' }[w.type]} ${w.dia} in`), h('span', {}, `${side2(w.x, 'front', 'back')}, ${side2(w.y, 'left', 'right')}${w.angle ? `, ${String(w.angle).replace('-', '−')}°` : ''}`)), iconButton('close', 'Remove wheel', this.edit(() => { g.wheels.splice(i, 1); custom(); this.pick = null; }))),
          sel && h('div', { class: 'cells' }, cell('Type', select<WheelType>(w.type, [['omni', 'Omni'], ['traction', 'Traction'], ['mecanum', 'Mecanum']], v => set({ type: v }), 'Wheel type')), cell('Size', select(String(w.dia), sizes.map(x => [String(x), `${x} in`]), v => set({ dia: +v }), 'Wheel size')), w.type === 'mecanum' ? cell('Rollers', select(String(w.roller ?? 45), [['45', '45° left'], ['-45', '45° right']], v => set({ roller: +v as 45 }), 'Roller direction')) : h('span'),
            this.num('Forward', w.x, v => setWheel(c, w, { x: v }, this.matched), 'in', -9, 9), this.num('Left', w.y, v => setWheel(c, w, { y: v }, this.matched), 'in', -9, 9), this.num('Rolls toward', w.angle, v => setWheel(c, w, { angle: v }, this.matched), '°', -180, 180))); }),
      h('div', { class: 'links' }, h('button', { class: 'text', onclick: this.edit(() => { const l = g.wheels.at(-1); g.wheels.push({ x: l ? Math.max(-6, l.x - 3.5) : 0, y: l?.y ?? 0, angle: l?.angle ?? 0, type: l?.type ?? 'omni', dia: l?.dia ?? 3.25, ...(l?.roller ? { roller: l.roller } : {}) }); custom(); this.pick = { k: 'wheel', g: gi, i: g.wheels.length - 1 }; }) }, 'Add wheel'), h('button', { class: 'text', onclick: this.edit(() => { const l = g.motors.at(-1); g.motors.push({ port: (l && l.port < 0 ? -1 : 1) * freePort(c), cartridge: l?.cartridge ?? 600 }); custom(); }) }, 'Add motor')));
    return [section('Drivetrain', row('Layout', select(d.preset, Object.entries(DRIVE_NAMES) as [DrivePreset, string][], preset, 'Drivetrain layout')), h('p', { class: 'fact' }, d.groups.some(g => g.motors.length && g.wheels.length) ? `Top speed ${fwd.toFixed(0)} in/s forward${holonomic(c) ? ` and ${side.toFixed(0)} in/s sideways` : '. It cannot drive sideways, so it steers like a tank'}.` : 'Add a wheel and a motor to a group to make it drive.'),
        h('div', { class: 'cells' }, this.num('Frame length', c.frame.lengthIn, v => { c.frame.lengthIn = v; }, 'in', 8, 18), this.num('Frame width', c.frame.widthIn, v => { c.frame.widthIn = v; }, 'in', 8, 18)), check(this.matched, 'Keep left and right wheels matched', v => { this.matched = v; })),
      section('Wheels and gearing', h('p', {}, 'Everything in one group is geared together. Choose a wheel here or in the plan to change it.'), d.groups.map(card), h('button', { class: 'act', onclick: this.edit(() => { d.groups.push({ name: `Group ${d.groups.length + 1}`, motors: [], ratio: d.groups[0]?.ratio ?? 0.6, wheels: [{ x: 0, y: 0, angle: 0, type: 'omni', dia: 3.25 }] }); custom(); this.pick = { k: 'wheel', g: d.groups.length - 1, i: 0 }; }) }, icon('plus'), 'Add group'))];
  }
  // ---------- motors ----------
  private motorRow(m: MotorDef, o: { ratio?: { base: number; free: boolean }; remove?: () => void } = {}) {
    const kind = m.half ? 'half' : String(m.cartridge);
    return h('div', { class: 'motor' }, cell('Port', number(Math.abs(m.port), v => { m.port = (m.port < 0 ? -1 : 1) * Math.round(v); this.commit(); }, { min: 1, max: 21, label: 'Port' })), cell('Motor', select(kind, [['100', '11 W red, 100 rpm'], ['200', '11 W green, 200 rpm'], ['600', '11 W blue, 600 rpm'], ['half', '5.5 W, 200 rpm']], v => { if (v === 'half') { m.half = true; m.cartridge = 200; } else { delete m.half; m.cartridge = +v as Cartridge; } this.commit(); }, 'Motor type')), o.remove ? iconButton('close', 'Remove motor', o.remove) : h('span'),
      check(m.port < 0, 'Reversed', v => { m.port = Math.abs(m.port) * (v ? -1 : 1); this.commit(); }), h('span', { class: 'read', 'data-live': `m${Math.abs(m.port)}` }), o.ratio && (o.ratio.free || m.ratio !== undefined) ? h('div', { class: 'own' }, check(m.ratio !== undefined, 'Own gear ratio', v => { if (v) m.ratio = o.ratio!.base; else delete m.ratio; this.commit(); }), m.ratio !== undefined && [this.ratio(m.ratio, v => { m.ratio = v; }), h('span', {}, `= ${(ratedRpm(m) * m.ratio).toFixed(0)} rpm`)]) : null);
  }
  private motors() {
    const c = this.c, l = c.lift, many = (title: string, list: MotorDef[], base: number, custom: () => void, extra: HTMLElement | null = null) => section(title, extra, list.length ? list.map((m, i) => this.motorRow(m, { ratio: { base, free: list.length > 1 }, remove: this.edit(() => { list.splice(i, 1); custom(); }) })) : h('p', {}, 'No motors.'), h('button', { class: 'act', onclick: this.edit(() => { const q = list.at(-1); list.push({ port: (q && q.port < 0 ? -1 : 1) * freePort(c), cartridge: q?.cartridge ?? 600, ...(q?.half ? { half: true } : {}), ...(q?.ratio ? { ratio: q.ratio } : {}) }); custom(); }) }, icon('plus'), 'Add motor'));
    const mixed = (list: MotorDef[], r: number) => { const v = list.map(m => ratedRpm(m) * ratioOf({ ratio: r }, m)); return v.length > 1 && Math.max(...v) > Math.min(...v) * 1.03 ? h('p', { class: 'bad' }, `These motors turn the same shaft at different speeds (${Math.min(...v).toFixed(0)} and ${Math.max(...v).toFixed(0)} rpm), so they fight each other. Give one its own gear ratio.`) : null; };
    return [h('p', { class: 'lead' }, 'Readings are live from the simulation.'), ...c.drive.groups.map(g => many(g.name, g.motors, g.ratio, () => { c.drive.preset = 'custom'; }, mixed(g.motors, g.ratio))),
      ...(l.type === 'none' ? [] : [many('Lift', l.motors, l.ratio, () => {}, mixed(l.motors, l.ratio))]), ...([['Wrist', c.wrist.on, c.wrist.motor], ['Toggle roller', c.roller.on, c.roller.motor], ['Claw', hasClaw(c) && clawMotor(c), c.claw.motor], ...mechsOf(c).flatMap(m => [...(usesMotor(m) ? m.motors.map((d, i) => [m.motors.length > 1 ? `${m.name}, motor ${i + 1}` : m.name, true, d]) : []), ...(m.turn !== 'none' && m.turnBy === 'motor' ? [[`${m.name}, turning`, true, m.turnMotor]] : [])])] as [string, boolean, MotorDef][]).filter(x => x[1]).map(([t, , m]) => section(t, this.motorRow(m)))];
  }
  // ---------- lift ----------
  private lift() {
    const c = this.c, l = c.lift, k = liftKin(c), arm = isArm(l.type), time = l.motors.length && k.max ? k.max / (Math.min(...l.motors.map(m => ratedRpm(m) * (ratioOf(l, m) / l.ratio))) * (Math.PI / 30) * k.perRad) : 0;
    const type = (t: LiftType) => { const was = isArm(l.type); Object.assign(l, liftPreset(t)); if (t !== 'none' && isArm(t) !== was) for (const m of l.motors) { if (!m.half) m.cartridge = liftCartridge(t); delete m.ratio; } this.commit(); };
    return [section('Lift', row('Type', select(l.type, Object.entries(LIFT_NAMES) as [LiftType, string][], type, 'Lift type')), l.type !== 'none' && [h('p', { class: 'fact' }, l.motors.length ? `Raises ${hasClaw(c) ? 'the claw' : 'what it carries'} ${k.topIn.toFixed(1)} in, in about ${time.toFixed(1)} s with nothing slowing it.` : 'Add a lift motor in Motors.'),
        row('Gear ratio', this.ratio(l.ratio, v => { l.ratio = v; }), l.motors.length > 0 && h('span', { class: 'unit' }, `= ${(ratedRpm(l.motors[0]) * ratioOf(l, l.motors[0])).toFixed(0)} rpm at the ${arm ? 'arm' : 'spool'}`)),
        h('div', { class: 'cells' }, arm ? [this.num('Arm length', l.armIn, v => { l.armIn = v; }, 'in', 5, 18), this.num('Pivot height', l.pivotZIn, v => { l.pivotZIn = v; }, 'in', 4, 18), this.num('Pivot forward', l.pivotXIn, v => { l.pivotXIn = v; }, 'in', -8, 8), this.num('Top angle', l.topDeg, v => { l.topDeg = v; }, '°', 10, 85)] : [this.num('Travel', l.travelIn, v => { l.travelIn = v; }, 'in', 3, 36), this.num('Spool radius', l.spoolIn, v => { l.spoolIn = v; }, 'in', 0.3, 3), l.type === 'cascade' && cell('Moving stages', select(String(k.stages), [['2', '2'], ['3', '3']], v => { l.stages = +v; this.commit(); }, 'Moving stages'))],
          this.num('Stage weight', l.stageKg / LB, v => { l.stageKg = v * LB; }, 'lb', 0.2, 5), this.num('Rubber bands', l.assist * 100, v => { l.assist = v / 100; }, '%', 0, 120)), h('p', {}, 'Rubber bands is the share of the lift\'s weight they carry.'), l.type === 'sixbar' && h('p', {}, 'The six-bar is simulated as a longer four-bar with the same path.')]),
      h('p', {}, 'Claws and intakes are under Scoring.')];
  }
  // ---------- claw, roller, intakes ----------
  private scoring(add: (r: RobotConfig) => void) { return mechPanel({ c: this.c, pick: this.pick, choose: p => this.choose(p), commit: () => this.commit(), add, num: (...a) => this.num(...a), ratio: (...a) => this.ratio(...a), motorRow: (m, o) => this.motorRow(m, o), cell }); }
  // ---------- sensors ----------
  private sensors() {
    const c = this.c, s = this.host.store(), adi = (v: string | undefined, set: (v: string) => void, label: string) => cell(label, select(v ?? 'A', [...'ABCDEFGH'].map(x => [x, x]), x => { set(x); this.commit(); }, label));
    const card = (q: Sensor, i: number) => { const p: Pick = { k: 'sensor', i }, sel = same(this.pick, p), inf = SENSORS[q.kind], placed = q.reads !== 'lift' && q.reads !== 'wrist' && q.reads !== 'bottom' && q.reads !== 'top', smart = inf.wire === 'smart';
      return h('div', { class: `card${sel ? ' sel' : ''}` }, h('div', { class: 'card-head' }, h('button', { class: 'pick', 'aria-expanded': String(sel), onclick: () => this.choose(sel ? null : p) }, h('b', {}, inf.name), h('span', {}, smart ? `port ${q.port}` : `${q.port ? `port ${q.port}, ` : ''}${q.adi}${q.adi2 ?? ''}`), h('span', { class: 'read', 'data-live': `s${i}` })), iconButton('close', `Remove ${inf.name.toLowerCase()}`, this.edit(() => { c.sensors.splice(i, 1); this.pick = null; }))),
        sel && [h('p', {}, inf.about), h('div', { class: 'cells' }, smart ? this.num('Port', q.port, v => { q.port = Math.round(v); }, '', 1, 21) : [cell('Plugged into', select(String(q.port), [['0', 'Brain'], ...Array.from({ length: 21 }, (_, n) => [String(n + 1), `Expander, port ${n + 1}`] as [string, string])], v => { q.port = +v; this.commit(); }, 'Plugged into')), adi(q.adi, v => { q.adi = v; if (inf.wire === 'pair') q.adi2 = String.fromCharCode(v.charCodeAt(0) + 1); }, '3-wire port'), inf.wire === 'pair' && adi(q.adi2, v => { q.adi2 = v; }, 'Second wire')],
          inf.reads && cell(q.kind === 'accel' ? 'Axis' : 'Measures', select(q.reads ?? inf.reads[0], inf.reads.map(r => [r, READS[r]]), v => { q.reads = v; if (v === 'wheel') { q.dia ??= 2; q.on = 'base'; } this.commit(); }, 'Measures')), q.reads === 'wheel' && this.num('Wheel size', q.dia ?? 2, v => { q.dia = v; }, 'in', 1, 4.2), placed && q.reads !== 'wheel' && cell('Mounted on', select(q.on, MOUNTS, v => { q.on = v; if (v !== 'base') Object.assign(q, { x: 0, y: 0, z: 0 }); this.commit(); }, 'Mounted on'))),
          placed && h('div', { class: 'cells' }, this.num('Forward', q.x, v => { q.x = v; }, 'in', -12, 12), this.num('Left', q.y, v => { q.y = v; }, 'in', -12, 12), q.reads !== 'wheel' && this.num('Up', q.z, v => { q.z = v; }, 'in', -10, 24), (inf.aimed || q.reads === 'wheel') && this.num(q.reads === 'wheel' ? 'Rolls toward' : 'Faces', q.yaw, v => { q.yaw = v; }, '°', -180, 180), inf.aimed && this.num('Tilt up', q.pitch, v => { q.pitch = v; }, '°', -90, 90)), placed && h('p', {}, q.on === 'base' ? 'Measured from the centre of the robot on the floor. 0° faces forward, 90° faces left.' : 'Measured from the middle of the closed claw.')]); };
    return [section('Sensors', h('p', {}, 'Routines and your PROS code can use these. Readings are live from the simulation.'), c.sensors.length ? c.sensors.map(card) : h('p', {}, 'No sensors. Code that uses one will report it as unplugged.'),
        select<SensorKind | ''>('', [['', 'Add a sensor…'], ...(Object.entries(SENSORS) as [SensorKind, { name: string }][]).map(([k, v]) => [k, v.name] as [SensorKind, string])], v => { if (!v) return; const smart = SENSORS[v].wire === 'smart', a = smart ? '' : freeAdi(c, SENSORS[v].wire === 'pair'); if (a === null) return this.host.warn('Every 3-wire port is taken. Free one, or put this sensor on a 3-Wire Expander.'); const n = newSensor(v, smart ? freePort(c) : 0, a, a ? String.fromCharCode(a.charCodeAt(0) + 1) : ''); while (n.y > -6 && c.sensors.some(q => q.on === n.on && Math.hypot(q.x - n.x, q.y - n.y) < 1.2)) n.y -= 1.5; c.sensors.push(n); this.pick = { k: 'sensor', i: c.sensors.length - 1 }; this.commit(); }, 'Add a sensor')),
      section('On the field', check(s.beams, 'Draw lines to what each sensor sees', v => { s.beams = v; this.host.changed(); })),
      section('What to expect', h('p', {}, `Noise, camera angles and light levels are estimates. ${s.game === 'override' ? 'The names the AI Vision sensor gives pins and cups are a guess. ' : ''}Optical gestures are not simulated. The GPS sensor needs code strips on the walls, which events only have to provide for autonomous skills.`), !holonomic(c) && h('p', {}, 'A tank drive on all omni wheels can slide sideways without its motors noticing. Add a sideways tracking wheel, or swap in traction wheels.'))];
  }
  // ---------- system identification ----------
  /** Runs the robot model against the measurements entered and fits its physics numbers. */
  private identify() {
    const m = Object.fromEntries(Object.entries(this.meas).filter(([, v]) => typeof v === 'number' && Number.isFinite(v) && v > 0)) as Measurements;
    if (!Object.keys(m).length) return this.host.warn('Enter at least one measurement for the robot to identify.');
    this.idWorker?.terminate(); const id = ++this.idSeq, w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' }); this.idWorker = w; this.idBusy = true; this.ident = null; this.host.redraw();
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      if (w !== this.idWorker) return; const r = e.data;
      if (r.t === 'identified' && r.id === id) { w.terminate(); this.idWorker = null; this.idBusy = false; const c = this.c, f = r.result.config; c.massKg = f.massKg; c.comHeightIn = f.comHeightIn; Object.assign(c.drive, { mu: f.drive.mu, tractionMu: f.drive.tractionMu, rollingResistance: f.drive.rollingResistance, efficiency: f.drive.efficiency }); this.ident = r.result; this.commit(); }
      else if (r.t === 'error') { w.terminate(); this.idWorker = null; this.idBusy = false; this.host.warn(r.text); this.host.redraw(); }
    };
    w.onerror = (e: ErrorEvent) => { if (w !== this.idWorker) return; w.terminate(); this.idWorker = null; this.idBusy = false; this.host.warn(e.message || 'The identification worker stopped.'); this.host.redraw(); };
    w.postMessage({ t: 'identify', id, config: structuredClone(this.c), measurements: m } satisfies ToWorker);
  }
  private measureRow(k: keyof Measurements, label: string, unit: string, min: number, max: number, how: string) {
    return h('div', { class: 'tune' }, row(label, h('input', { type: 'number', value: this.meas[k] === undefined ? '' : String(this.meas[k]), placeholder: 'not measured', min, max, step: 'any', 'aria-label': label, onchange: (e: Event) => { const i = e.target as HTMLInputElement, v = parseFloat(i.value); if (Number.isFinite(v)) { const x = Math.max(min, Math.min(max, v)); i.value = String(x); this.meas[k] = x; } else { i.value = ''; delete this.meas[k]; } this.ident = null; } }), h('span', { class: 'unit' }, unit)), h('p', {}, how));
  }
  private identification() {
    const rows = this.ident?.rows ?? [], notes = this.ident?.notes ?? [];
    return section('Identify from measurements', h('p', { class: 'lead' }, 'Fill in the tests you can measure on the real robot. Identify runs the same rigid-body model as the match and fits mass, balance height, grip, rolling drag and drive efficiency. Empty rows are left alone.'),
      this.measureRow('weightLb', 'Weight', 'lb', 5, 40, 'Weigh the robot with its battery in.'),
      this.measureRow('tipAngleDeg', 'Tip angle', '°', 2, 85, 'Tilt it sideways on a board until it tips.'),
      this.measureRow('slideRollerDeg', 'Roller grip angle', '°', 0.1, 79, 'Block the omni or mecanum wheels, tilt until the robot slides.'),
      this.measureRow('slideTractionDeg', 'Traction grip angle', '°', 0.1, 79, 'The same test with traction wheels blocked.'),
      this.measureRow('topSpeedFps', 'Top speed', 'ft/s', 0.5, 30, 'Full throttle straight on the tiles.'),
      this.measureRow('sprintTimeS', '6 ft sprint', 's', 0.1, 10, 'Time from a stop to a line 6 ft ahead, at full throttle.'),
      this.measureRow('coastSpeedFps', 'Coast from', 'ft/s', 0.3, 15, 'The speed where you put the sticks in neutral.'),
      this.measureRow('coastDistanceFt', 'Coast distance', 'ft', 0.1, 11, 'How far it rolls in neutral before it stops.'),
      this.measureRow('spinDps', 'Spin speed', '°/s', 10, 2000, 'Steady turn on the spot at full throttle.'),
      h('div', { class: 'btns' }, h('button', { class: 'act', disabled: this.idBusy, onclick: () => this.identify() }, this.idBusy ? 'Identifying…' : 'Identify')),
      this.ident && [h('p', { class: 'fact' }, 'Fitted in the simulator:'), h('table', { class: 'tries' }, h('thead', {}, h('tr', {}, ['Test', 'Measured', 'Simulated', 'Unit'].map(x => h('th', { scope: 'col' }, x)))), h('tbody', {}, rows.map(r => h('tr', {}, h('td', {}, r.label), h('td', {}, Number.isFinite(r.measured) ? +r.measured.toPrecision(4) : '—'), h('td', {}, Number.isFinite(r.simulated) ? r.simulated : '—'), h('td', {}, r.unit))))), ...notes.map(n => h('p', { class: 'bad' }, n))]);
  }
  // ---------- measured numbers ----------
  private tuning() {
    const s = this.host.store(), c = this.c, d = c.drive, o = s.objects, G = gameOf(s.game), F = (label: string, v: number, set: (v: number) => void, unit: string, min: number, max: number, how: string) => h('div', { class: 'tune' }, row(label, number(+v.toPrecision(4), x => { set(x); this.commit(); }, { min, max, label }), h('span', { class: 'unit' }, unit)), h('p', {}, how));
    return [h('p', { class: 'lead' }, 'These are estimates until you measure them.'), this.identification(),
      section('Robot', F('Weight', c.massKg / LB, v => { c.massKg = v * LB; }, 'lb', 5, 40, 'Weigh the robot with its battery.'), F('Balance height', c.comHeightIn, v => { c.comHeightIn = v; }, 'in', 1, 14, 'Height of the balance point with the lift down. Higher tips sooner.'), F('Omni and mecanum grip', d.mu, v => { d.mu = v; }, '× weight', 0.2, 1.6, 'Pull the robot with its wheels braked, using a scale. Divide force by weight.'), F('Traction wheel grip', d.tractionMu, v => { d.tractionMu = v; }, '× weight', 0.2, 1.8, 'The same test on traction wheels.'), F('Rolling drag', d.rollingResistance, v => { d.rollingResistance = v; }, '× weight', 0, 0.2, 'Raise it until a coasting robot stops as quickly as yours.'), F('Drive efficiency', d.efficiency * 100, v => { d.efficiency = v / 100; }, '%', 40, 100, 'Loss in gears and bearings. Lower it until top speed matches.')),
      section('Sensor error', F('IMU drift', c.noise.imuDegPerMin, v => { c.noise.imuDegPerMin = v; }, '° per minute', 0, 10, 'Leave the robot still for a minute and read the change.'), F('IMU scale error', c.noise.imuScale * 100, v => { c.noise.imuScale = v / 100; }, '%', -5, 5, 'Turn ten full circles by hand and compare with 3600°.'), F('Motor spread', c.noise.motorSpread * 100, v => { c.noise.motorSpread = v / 100; }, '%', 0, 15, 'How much one motor differs from another.'), F('Noise', c.noise.sensors * 100, v => { c.noise.sensors = v / 100; }, '%', 0, 500, 'Random error on every sensor. 0 makes them perfect.')),
      section('Field and objects', G.numbers.map(n => F(n.label, numberOf(o, n) * n.per, v => { const x = +(v / n.per).toPrecision(6); o[n.key] = Math.abs(x - n.def) < 1e-6 ? n.def : x; }, n.unit, n.lo, n.hi, n.how))),
      G.kinds.includes('skills-driver') && section('Skills runs', h('p', {}, 'They use the standard sensor error, field and objects, whatever is set here, so that everybody on the leaderboard has the same. You can choose your own numbers for a run under Skills. It then stays off the leaderboard.')),
      (c.cad.length > 0 || c.hideBuiltin) && section('Imported shapes', h('p', {}, 'From an earlier version. New ones can no longer be added. You can undo it.'), h('button', { class: 'act', onclick: this.edit(() => { c.cad = []; c.hideBuiltin = false; }) }, 'Remove them')),
      section('Start over', h('p', {}, 'Puts this robot and the field numbers back to the defaults. You can undo it.'), h('button', { class: 'act', onclick: () => { s.robots[s.robot] = { ...(ready(s.game).find(r => r.name === c.name) ?? standard(s.game)), name: c.name }; s.objects = { ...DEFAULT_OBJECTS }; this.pick = null; this.commit(); } }, 'Restore defaults'))];
  }
}
const side2 = (v: number, a: string, b: string) => (Math.abs(v) < 0.05 ? 'centre' : `${+Math.abs(v).toFixed(2)} ${v > 0 ? a : b}`);
