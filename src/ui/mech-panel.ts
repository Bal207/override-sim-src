// The Scoring part of the Robot tab: everything that picks up, carries, places, pushes or turns something.
import { KEYS, MAX_MECHS, MECHS, RUBBER, SIDES, freeKey, mechKeys, mechsOf, newMech, notes, riding, surfaceSpeed, usesMotor, usesPiston, val, type Key, type Mechanism, type MechType, type Side } from '../core/mechs.ts';
import { PRESETS } from '../core/presets.ts';
import { DEFAULT_ROBOT, freeAdi, freePort, hasClaw, ratedRpm, type MotorDef, type RobotConfig } from '../core/robot.ts';
import { check, h, iconButton, row, section, select } from './dom.ts';
import { keyName } from './input.ts';
import type { Pick } from './builder.ts';

type Bit = HTMLElement | null | false | Bit[];
export interface MechHost {
  c: RobotConfig; pick: Pick; choose(p: Pick): void; commit(): void; add(r: RobotConfig): void;
  num(label: string, v: number, set: (v: number) => void, unit?: string, min?: number, max?: number): HTMLElement;
  ratio(v: number, set: (v: number) => void, label?: string): HTMLElement; motorRow(m: MotorDef, o?: { remove?: () => void }): HTMLElement; cell(label: string, input: HTMLElement, unit?: string): HTMLElement;
}
const ADI = [...'ABCDEFGH'].map(x => [x, x] as [string, string]);
const small = (c: RobotConfig): MotorDef => ({ port: freePort(c), cartridge: 200, half: true });
/** Adds a mechanism with ports, pistons and buttons nothing else uses. */
export function addMech(c: RobotConfig, type: MechType): Mechanism {
  const l = (c.mechs ??= []), id = 1 + Math.max(0, ...l.map(m => m.id)), lift = c.lift.type !== 'none' && MECHS[type].holds && type !== 'conveyor', m = newMech(type, id, { on: lift ? 'lift' : 'chassis' });
  let n = 2; const names = new Set(l.map(q => q.name)); while (names.has(m.name)) m.name = `${MECHS[type].name} ${n++}`;
  // Each port is looked up with the earlier ones already in place, so that none is handed out twice.
  m.motors = []; m.adi = m.turnAdi = m.spreadAdi = ''; const hadTurn = m.turn, hadSpread = m.spread; m.turn = 'none'; m.spread = false; l.push(m);
  if (usesMotor(m)) { m.motors.push(small(c)); if (type === 'side' || type === 'conveyor') m.motors.push(small(c)); } if (usesPiston(m)) m.adi = freeAdi(c); else m.adi = 'H';
  m.turnMotor = small(c); m.turn = hadTurn; m.spreadAdi = freeAdi(c); m.spread = hadSpread; m.turnAdi = freeAdi(c);
  for (const [k] of mechKeys(m)) m.keys[k] = freeKey(c); return m;
}
const keyOptions = () => KEYS.map(k => [k, k ? `${k}${keyName(k) ? ` (${keyName(k)} key)` : ''}` : 'No button'] as [Key, string]);

export function mechPanel(p: MechHost): (HTMLElement | null | false)[] {
  const c = p.c, l = mechsOf(c), save = (f: () => void) => { f(); p.commit(); }, warn = notes(c);
  const chosen = (k: number) => p.pick?.k === 'mech' && p.pick.i === k, card = (i: number, title: string, sub: string, remove: () => void, body: () => Bit[], more?: HTMLElement) =>
    h('div', { class: `card${chosen(i) ? ' sel' : ''}` }, h('div', { class: 'card-head' }, h('button', { class: 'pick', 'aria-expanded': String(chosen(i)), onclick: () => p.choose(chosen(i) ? null : { k: 'mech', i }) }, h('b', {}, title), h('span', {}, sub)), more, iconButton('close', `Remove ${title}`, () => save(remove))), chosen(i) && body());
  const button = (m: Mechanism, k: keyof Mechanism['keys'], text: string) => row(text, select<Key>(m.keys[k], keyOptions(), v => save(() => { m.keys[k] = v; }), `Button: ${text}`));
  const one = (m: Mechanism, i: number) => {
    const s = MECHS[m.type], lifted = riding(c, m), base = s.fields.filter(f => f.key !== 'stop' && f.key !== 'hinge' && (f.key !== 'open' || m.spread) && (f.key !== 'force' || usesPiston(m)));
    const copy = iconButton('copy', `Duplicate ${m.name}`, () => { if (l.length >= MAX_MECHS) return; const n = addMech(c, m.type), { motors, turnMotor, adi, turnAdi, spreadAdi, keys, id, name } = n; save(() => { Object.assign(n, structuredClone(m), { motors: m.motors.map((d, j) => ({ ...d, port: motors[j]?.port ?? freePort(c) })), turnMotor: { ...m.turnMotor, port: turnMotor.port }, adi, turnAdi, spreadAdi, keys, id, name }); if (!lifted && (n.at === 'left' || n.at === 'right')) n.at = n.at === 'left' ? 'right' : 'left'; else n.side = -m.side; }); p.choose({ k: 'mech', i: l.length - 1 }); }, l.length >= MAX_MECHS);
    return card(i, m.name, `${lifted ? 'on the lift' : SIDES.find(q => q[0] === m.at)![1].toLowerCase()}, ${s.power.length ? (usesMotor(m) ? `${m.motors.length} motor${m.motors.length === 1 ? '' : 's'}` : `piston ${m.adi}`) : 'nothing to power'}`, () => { l.splice(i, 1); p.choose(null); }, () => [
      h('p', {}, s.about), row('Name', h('input', { type: 'text', value: m.name, maxlength: 40, 'aria-label': 'Name', onchange: (e: Event) => save(() => { m.name = (e.target as HTMLInputElement).value.trim() || s.name; }) })),
      h('h3', {}, 'Where it is'), h('div', { class: 'cells' }, p.cell('Mounted on', select(m.on, [['chassis', 'Chassis'], ['lift', 'Lift']], v => save(() => { m.on = v; }), 'Mounted on')), p.cell('Side', lifted ? h('input', { type: 'text', value: 'Front', disabled: true, 'aria-label': 'Side' }) : select<Side>(m.at, SIDES, v => save(() => { m.at = v; }), 'Side')), h('span')),
      h('div', { class: 'cells' }, p.num(s.holds ? 'Piece ahead' : 'Out', m.out, v => { m.out = v; }, 'in', s.outLo ?? 0, 8), p.num('To the left', m.side, v => { m.side = v; }, 'in', -8, 8), p.num('Height', m.up, v => { m.up = v; }, 'in', 0.5, s.upHi ?? 12)), h('p', {}, `Measured from the ${lifted ? 'front' : SIDES.find(q => q[0] === m.at)![1].toLowerCase()} edge of the frame${lifted ? ', with the lift down' : ''}. You can also drag it in the plan.`),
      base.length > 0 && [h('h3', {}, 'Size'), h('div', { class: 'cells' }, base.map(f => p.num(f.label, val(m, f.key), v => { m.set[f.key] = f.step === 1 ? Math.round(v) : v; }, f.unit, f.lo, f.hi))), ...base.filter(f => f.about).map(f => h('p', {}, f.about!))],
      m.type === 'side' && check(val(m, 'stop') > 0.5, 'Back stop behind the rollers', v => save(() => { m.set.stop = +v; })), m.type === 'wing' && check(val(m, 'hinge') < 0, 'Hinge at the other end', v => save(() => { m.set.hinge = v ? -1 : 1; })),
      s.rubber && row('Rubber', select(m.rubber, Object.entries(RUBBER).map(([k, v]) => [k as Mechanism['rubber'], v.name]), v => save(() => { m.rubber = v; }), 'Rubber')),
      s.power.length > 0 && [h('h3', {}, 'What moves it'), s.power.length > 1 && row('Moved by', select(m.power, [['piston', 'A piston'], ['motor', 'A motor']], v => save(() => { m.power = v; if (v === 'motor' && !m.motors.length) m.motors.push(small(c)); if (v === 'piston') { m.motors = []; m.adi = ''; m.adi = freeAdi(c); } }), 'Moved by')),
        usesPiston(m) && row('3-wire port', select(m.adi, ADI, v => save(() => { m.adi = v; }), '3-wire port')),
        usesMotor(m) && [row('Gear ratio', p.ratio(m.ratio, v => { m.ratio = v; }), m.motors.length > 0 && h('span', { class: 'unit' }, s.rubber ? `= ${surfaceSpeed(m).toFixed(0)} in/s at the rubber` : `= ${(ratedRpm(m.motors[0]) * m.ratio).toFixed(0)} rpm`)), m.motors.map((d, j) => p.motorRow(d, { remove: () => save(() => { m.motors.splice(j, 1); }) })), m.motors.length < 2 && h('button', { class: 'text', onclick: () => save(() => { m.motors.push(small(c)); }) }, 'Add motor')]],
      s.spreads && [m.type === 'conveyor' ? null : check(m.spread, 'A piston moves the two sides apart', v => save(() => { m.spreadAdi = freeAdi(c); m.spread = v; if (v && !m.keys.spread) m.keys.spread = freeKey(c); })), m.spread && row('Opening piston', select(m.spreadAdi, ADI, v => save(() => { m.spreadAdi = v; }), 'Opening piston'))],
      s.turns.length > 1 && [h('h3', {}, 'Turning'), row('Turns', select(m.turn, s.turns.map(t => [t, { none: 'Not at all', pitch: 'Tips up and down', roll: 'Rolls over' }[t]]), v => save(() => { if (m.turn === 'none' && v !== 'none' && m.turnBy === 'motor') m.turnMotor = small(c); m.turn = v; if (v !== 'none' && !m.keys.turn) m.keys.turn = freeKey(c); }), 'Turns')),
        m.turn !== 'none' && [row('Turned by', select(m.turnBy, [['motor', 'A motor'], ['piston', 'A piston']], v => save(() => { if (v === 'piston') m.turnAdi = freeAdi(c); else { m.turnBy = 'piston'; m.turnMotor = small(c); } m.turnBy = v; }), 'Turned by')), h('div', { class: 'cells' }, p.num('At the start', m.rest, v => { m.rest = v; }, '°', -180, 180), p.num('Turned', m.turned, v => { m.turned = v; }, '°', -180, 180)), m.turn === 'pitch' && h('p', {}, '0° points out, 90° points down and −90° points up.'),
          m.turnBy === 'motor' ? [row('Gear ratio', p.ratio(m.turnRatio, v => { m.turnRatio = Math.min(2, Math.max(0.05, v)); }, 'Turning gear ratio')), p.motorRow(m.turnMotor)] : row('Turning piston', select(m.turnAdi, ADI, v => save(() => { m.turnAdi = v; }), 'Turning piston'))]],
      h('h3', {}, 'Buttons'), ...mechKeys(m).map(([k, t]) => button(m, k, t)), !mechKeys(m).length && h('p', {}, 'Nothing to press. The lift moves it.')], copy);
  };
  const claw = () => card(-1, 'Built-in claw', `front, ${c.lift.type === 'none' ? 'on the chassis' : 'on the lift'}`, () => { c.claw.on = false; c.wrist.on = false; p.choose(null); }, () => [
    row('Closed by', select(c.claw.drive, [['piston', 'A piston'], ['motor', 'A motor']], v => save(() => { if (v === 'motor') c.claw.motor.port = freePort(c); c.claw.drive = v; }), 'Claw drive')), c.claw.drive === 'piston' ? row('3-wire port', select(c.claw.adi, ADI, v => save(() => { c.claw.adi = v; }), 'Claw port')) : p.motorRow(c.claw.motor),
    h('div', { class: 'cells' }, p.num('Force per side', c.claw.forceN, v => { c.claw.forceN = v; }, 'N', 3, 90), p.num('Grip friction', c.claw.mu, v => { c.claw.mu = v; }, '', 0.2, 2)), h('p', {}, 'Estimates. Force depends on air pressure and linkage. Friction is about 1 for rubber pads and 0.4 for bare plastic.'),
    check(c.wrist.on, 'The claw can flip over', v => save(() => { if (v) c.wrist.motor.port = c.mechs?.length ? freePort(c) : c.wrist.motor.port; c.wrist.on = v; })), c.wrist.on && [row('Wrist gear ratio', p.ratio(c.wrist.ratio, v => { c.wrist.ratio = v; }), h('span', { class: 'unit' }, `= ${(ratedRpm(c.wrist.motor) * c.wrist.ratio).toFixed(0)} rpm`)), p.motorRow(c.wrist.motor)],
    h('p', {}, `L1${keyName('L1') ? ` (${keyName('L1')} key)` : ''} opens it. It closes by itself on a pin or cup.`)]);
  const roller = () => card(-2, 'Built-in toggle roller', 'back', () => { c.roller.on = false; p.choose(null); }, () => [h('p', {}, 'Back up to a toggle and press left or right on the D-pad. One press turns one face.'), p.num('Roller friction', c.roller.mu, v => { c.roller.mu = v; }, 'estimate', 0.2, 2), p.motorRow(c.roller.motor)]);
  const extra: [string, string][] = [...(hasClaw(c) ? [] : [['claw0', 'Built-in claw'] as [string, string]]), ...(c.roller.on ? [] : [['roller0', 'Built-in toggle roller at the back'] as [string, string]])];
  return [section('On this robot', warn.length > 0 && h('ul', { class: 'notes' }, warn.map(t => h('li', {}, t))), hasClaw(c) && claw(), c.roller.on && roller(), l.map(one), !hasClaw(c) && !c.roller.on && !l.length && h('p', {}, 'Nothing yet.'),
      l.length < MAX_MECHS || extra.length ? select('', [['', 'Add a mechanism…'], ...extra, ...(l.length < MAX_MECHS ? Object.entries(MECHS).map(([k, v]) => [k, v.name] as [string, string]) : [])], v => { if (!v) return; if (v === 'claw0') { c.claw.on = true; if (c.claw.drive === 'piston' && mechsOf(c).some(m => [m.adi, m.turnAdi, m.spreadAdi].includes(c.claw.adi))) c.claw.adi = freeAdi(c); } else if (v === 'roller0') { c.roller.motor.port = freePort(c); c.roller.on = true; } else addMech(c, v as MechType); p.pick = null; p.choose({ k: 'mech', i: v === 'claw0' ? -1 : v === 'roller0' ? -2 : mechsOf(c).length - 1 }); p.commit(); }, 'Add a mechanism') : h('p', {}, `${MAX_MECHS} is the most the simulator takes.`)),
    section('Ready-made robots', h('p', {}, 'Each one is added as a new robot, so yours stays as it is.'), PRESETS.map(q => h('button', { class: 'ready', onclick: () => p.add(q.id === 'claw' ? { ...structuredClone(DEFAULT_ROBOT), name: q.name } : q.make()) }, h('b', {}, q.name), h('span', {}, q.about))))];
}
