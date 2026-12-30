import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { BTN, idlePad, type Pad } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { DEFAULTS, DEFAULT_CURVE, bind, clashes, defaultControls, exportProfile, fits, handOver, hat, importProfile, inputsOf, isDefault, isV5, jobs, keyAllowed, keyHelp, keyLabel, moved, newProfile, padLabel, plainSticks, readControls, setInputs, shape, shapeSticks, v5Layout, type Device, type Mode } from '../src/ui/controls.ts';
import { StateReader, VexSerial, asPad, readLine, writeLine, type V5State } from '../src/ui/vex-serial.ts';
import { defaults, revive } from '../src/ui/store.ts';

const bytes = (s: string) => new TextEncoder().encode(s), clean = (p: Pad) => ({ ...p, axes: p.axes.map(v => v + 0) });
const full = () => ({ ...structuredClone(DEFAULT_ROBOT) });

describe('reading the devices', () => {
  // The page's own input module, with a stand-in for the browser.
  const on: Record<string, ((e: unknown) => void)[]> = {}; let pads: unknown[] = [], input: typeof import('../src/ui/input.ts');
  const fire = (t: string, code: string) => { const e = { code, preventDefault() {}, metaKey: false, ctrlKey: false }; on[t].forEach(f => f(e)); };
  beforeAll(async () => { const listen = (t: string, f: (e: unknown) => void) => (on[t] ??= []).push(f); vi.stubGlobal('addEventListener', listen); vi.stubGlobal('document', { addEventListener: listen, activeElement: null, body: {} }); vi.stubGlobal('navigator', { getGamepads: () => pads }); input = await import('../src/ui/input.ts'); });
  afterAll(() => vi.unstubAllGlobals());
  let controls = defaultControls(); beforeEach(() => { controls = defaultControls(); input.useControls(() => controls); pads = []; on.blur.forEach(f => f({})); input.mute(false); for (let i = 0; i < 20; i++) input.readPad(0.1); input.padActs(); });
  const pad = (axes: number[], down: number[] = [], id = 'Test pad (STANDARD GAMEPAD Vendor: 045e Product: 028e)', mapping = 'standard', n = 17) => ({ id, mapping, connected: true, axes, buttons: Array.from({ length: n }, (_, i) => ({ pressed: down.includes(i), value: +down.includes(i) })) });

  // The reading expected for the default mapping.
  const CODE_KEYS: Record<string, number> = { KeyI: BTN.R1, KeyK: BTN.R2, Space: BTN.L1, KeyF: BTN.L2, KeyG: BTN.X, KeyQ: BTN.LEFT, KeyE: BTN.RIGHT, KeyZ: BTN.Y, KeyX: BTN.B, KeyC: BTN.A, KeyT: BTN.UP, KeyB: BTN.DOWN };
  const KEYS: Record<string, number> = { KeyC: BTN.L1, KeyF: BTN.L2, KeyG: BTN.X, KeyI: BTN.R1, ArrowUp: BTN.R1, KeyK: BTN.R2, ArrowDown: BTN.R2, KeyZ: BTN.LEFT, KeyX: BTN.RIGHT, KeyB: BTN.B, KeyY: BTN.Y, KeyT: BTN.A, KeyU: BTN.UP, KeyN: BTN.DOWN };
  const CODE_PAD = [[4, BTN.L1], [6, BTN.L2], [5, BTN.R1], [7, BTN.R2], [12, BTN.UP], [13, BTN.DOWN], [14, BTN.LEFT], [15, BTN.RIGHT], [0, BTN.B], [1, BTN.A], [2, BTN.Y], [3, BTN.X]], PAD = [[1, BTN.L1], [2, BTN.L2], [3, BTN.X], [7, BTN.R1], [12, BTN.R1], [6, BTN.R2], [13, BTN.R2], [4, BTN.LEFT], [14, BTN.LEFT], [5, BTN.RIGHT], [15, BTN.RIGHT], [10, BTN.Y], [11, BTN.B], [8, BTN.A]];
  let ramp = [0, 0, 0];
  function before(dt: number, held: Set<string>, g: ReturnType<typeof pad> | null, o: { face?: number; tank?: boolean; code?: boolean }) {
    const out = idlePad(), k = (...c: string[]) => +c.some(x => held.has(x)); if (!o.code && !o.tank && typeof o.face === 'number') out.face = o.face;
    if (g) { out.axes = [shape(g.axes[0], 0, DEFAULT_CURVE) * 127, shape(-g.axes[1], 0, DEFAULT_CURVE) * 127, shape(g.axes[2], 0, DEFAULT_CURVE) * 127, shape(-g.axes[3], 0, DEFAULT_CURVE) * 127]; if (o.tank && !o.code && Math.abs(out.axes[2]) < 12 && Math.abs(out.axes[0]) > 12) out.axes[2] = out.axes[0]; for (const [i, b] of o.code ? CODE_PAD : PAD) if (g.buttons[i]?.pressed) out.buttons |= b; }
    let want = [k('KeyD') - k('KeyA'), k('KeyW') - k('KeyS'), k('ArrowRight', 'KeyL') - k('ArrowLeft', 'KeyJ')]; if (o.code) { if (held.has('ArrowUp')) want[1] = 1; if (held.has('ArrowDown')) want[1] = -1; }
    else { want[2] = Math.max(-1, Math.min(1, want[2] + k('KeyE') - k('KeyQ'))); if (o.tank) want = [0, want[1], Math.max(-1, Math.min(1, want[2] + want[0]))]; else { const n = Math.hypot(want[0], want[1]); if (n > 1) { want[0] /= n; want[1] /= n; } } }
    const [up, down] = o.code ? [7, 14] : [8, 12]; ramp = ramp.map((v, i) => { const d = want[i] - v, m = dt * (want[i] ? up : down); return v + Math.max(-m, Math.min(m, d)); });
    if (ramp.some(v => Math.abs(v) > 0.01)) { const s = k('ShiftLeft', 'ShiftRight') ? 0.4 : 1, d = Math.hypot(ramp[0], ramp[1]), f = !o.code && d > 1e-6 ? shape(d, 0, DEFAULT_CURVE) / d : 1, q = o.code ? ramp : [ramp[0] * f, ramp[1] * f, shape(ramp[2], 0, DEFAULT_CURVE), ramp[3]]; out.axes = [q[0] * 127 * s, q[1] * 127 * s, q[2] * 127 * s, 0]; }
    for (const [c, b] of Object.entries(o.code ? CODE_KEYS : KEYS)) if (held.has(c)) out.buttons |= b; return out;
  }
  test('a turn key reaches full turn smoothly, and a diagonal drive is as fast as a straight one', () => {
    fire('keydown', 'KeyE'); const early = input.readPad(0.06, { easy: true }).pad.axes[2]; expect(early).toBeGreaterThan(0); expect(early).toBeLessThan(60);
    on.blur.forEach(f => f({})); for (let i = 0; i < 20; i++) input.readPad(0.1);
    fire('keydown', 'KeyE'); expect(input.readPad(0.18, { easy: true }).pad.axes[2]).toBeCloseTo(127, 0);
    on.blur.forEach(f => f({})); for (let i = 0; i < 20; i++) input.readPad(0.1);
    fire('keydown', 'KeyW'); const fwd = input.readPad(0.18, { easy: true }).pad.axes;
    on.blur.forEach(f => f({})); for (let i = 0; i < 20; i++) input.readPad(0.1);
    fire('keydown', 'KeyW'); fire('keydown', 'KeyD'); const diag = input.readPad(0.18, { easy: true }).pad.axes; expect(Math.hypot(diag[0], diag[1])).toBeCloseTo(fwd[1], 0);
  });
  test('every key and stick reads as mapped', () => {
    // Opposite keys for one direction at once are left out: they now always cancel.
    const groups = [['KeyA'], ['KeyD'], ['KeyW'], ['KeyS'], ['KeyJ'], ['KeyL'], ['KeyQ'], ['KeyE'], ['ArrowLeft'], ['ArrowRight'], ['ShiftLeft'], ['KeyC'], ['KeyF', 'KeyG'], ['KeyI'], ['KeyK'], ['ArrowUp'], ['ArrowDown'], ['Space'], ['KeyZ', 'KeyX'], ['KeyB', 'KeyY', 'KeyT', 'KeyU', 'KeyN'], []]; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const o of [{}, { face: 90 }, { tank: true }, { code: true }, { code: true, tank: true }]) { ramp = [0, 0, 0]; on.blur.forEach(f => f({})); pads = []; for (let i = 0; i < 20; i++) input.readPad(0.1, o);
      for (let i = 0; i < 400; i++) { const held = new Set([groups[Math.floor(rnd() * groups.length)], ['ShiftRight', 'KeyI', 'KeyC', 'KeyF', 'KeyZ', 'KeyN'].filter(() => rnd() < 0.2)].flat()), g = rnd() < 0.5 ? pad(Array.from({ length: 4 }, () => (rnd() < 0.3 ? 0 : rnd() * 2 - 1)), Array.from({ length: 17 }, (_, k) => k).filter(() => rnd() < 0.15)) : null;
        on.blur.forEach(f => f({})); held.forEach(c => fire('keydown', c)); pads = g ? [null, g] : []; const got = input.readPad(0.017, o); expect(clean(got.pad)).toEqual(clean(before(0.017, held, g, o))); expect(got.name).toBe(g ? 'Test pad' : null); } }
  });
  test('a changed key does its new job, and its old one no more', () => {
    setInputs(controls.profiles[0], 'keys', 'builtin', 'L1', ['KeyM']); setInputs(controls.profiles[0], 'keys', 'builtin', 'reset', ['KeyO']);
    fire('keydown', 'KeyC'); expect(input.readPad(0.01).pad.buttons).toBe(0); fire('keydown', 'KeyM'); expect(input.readPad(0.01).pad.buttons).toBe(BTN.L1); expect(input.readPad(0.01, { code: true }).pad.buttons).toBe(BTN.A);
    input.readPad(0.01); expect(input.keyName('L1')).toBe('M'); expect(input.keyAct('KeyO')).toBe('reset'); expect(input.keyAct('KeyR')).toBeNull(); expect(input.actKey('reset')).toBe('O');
  });
  test('match actions work from a gamepad, once per press', () => {
    setInputs(controls.profiles[0], 'pad', 'builtin', 'load1', ['b9']); setInputs(controls.profiles[0], 'pad', 'builtin', 'sleeve1', ['b0']); setInputs(controls.profiles[0], 'pad', 'builtin', 'slow', ['b16']);
    pads = [pad([0, -1, 0, 0], [9, 0])]; input.readPad(0.01); input.readPad(0.01); expect(input.padActs()).toEqual(['load1', 'sleeve1']); expect(input.padActs()).toEqual([]); expect(input.holding('sleeve1')).toBe(true); expect(input.holding('sleeve2')).toBe(false);
    pads = [pad([0, -1, 0, 0], [16])]; expect(input.readPad(0.01).pad.axes[1]).toBeCloseTo(50.8);
  });
  test('nothing reaches the robot while the window is open, and nothing is left over after it', () => {
    setInputs(controls.profiles[0], 'pad', 'builtin', 'load1', ['b9']); input.mute(true); pads = [pad([0, -1, 0, 0], [1, 9])]; expect(input.readPad(0.01).pad).toEqual(idlePad()); expect(input.livePad().buttons).toBe(BTN.L1); expect(input.livePad().axes[1]).toBe(127);
    input.mute(false); input.readPad(0.01); expect(input.padActs()).toEqual([]);
  });
  test('a V5 controller seen as a gamepad presses its own buttons', () => {
    const at = (axes: number[], down: number[], o = {}) => { pads = [pad(axes, down, 'VEX V5 Controller (Vendor: 2888 Product: 0503)', '', 8)]; return input.readPad(0.01, o); }, rest = 23 / 7;
    const r = at([0.5, -1, -0.25, 0, 0, 0.75, 0, 0, 0, rest], [4, 3], { code: true }); expect(r.name).toBe('V5 controller'); expect(r.pad.buttons).toBe(BTN.L1 | BTN.X); expect(r.pad.axes).toEqual([shape(0.5, 0, DEFAULT_CURVE) * 127, 127, shape(-0.25, 0, DEFAULT_CURVE) * 127, shape(-0.75, 0, DEFAULT_CURVE) * 127]);
    expect(at([0, 0, 0, 0, 0, 0, 0, 0, 0, -1], []).pad.buttons).toBe(BTN.UP); expect(at([0, 0, 0, 0, 0, 0, 0, 0, 0, rest], []).used).toBe(false); expect(at([0, 0, 0, -1], []).pad.axes[3] + 0).toBe(127);
  });
  test('a gamepad with a layout of its own can be mapped', () => {
    const p = controls.profiles[0]; setInputs(p, 'pad', 'builtin', 'LY', ['a5r']); setInputs(p, 'pad', 'builtin', 'L1', ['a2+']); setInputs(p, 'pad', 'builtin', 'R1', ['h9u']); setInputs(p, 'pad', 'builtin', 'turnR', ['b3']);
    pads = [pad([0, 0, 1, 0, 0, -1, 0, 0, 0, -1], [], 'Odd stick', '', 12)]; let r = input.readPad(0.01).pad; expect(r.axes[1]).toBe(127); expect(r.buttons).toBe(BTN.L1 | BTN.R1);
    pads = [pad([0, 0, -1, 0, 0, 0, 0, 0, 0, 3.2], [3], 'Odd stick', '', 12)]; for (let i = 0; i < 30; i++) r = input.readPad(0.02).pad; expect(r.axes[2]).toBe(127); expect(r.buttons & (BTN.L1 | BTN.R1)).toBe(0);
  });
  test('tank driving is seen from the robot, everything else from the camera', () => {
    controls.profiles[0].sticks.pad.style = 'tank'; pads = [pad([0, -1, 0, 1])]; const o = { face: 90, heading: 359.7 }; let r = input.readPad(0.01, o).pad; expect(r.face).toBe('robot'); expect(r.axes.map(v => v + 0).slice(0, 3)).toEqual([0, 0, 127]);
    pads = [pad([0, 0, 0, 0])]; fire('keydown', 'KeyW'); r = input.readPad(0.05, o).pad; expect(r.face).toBe(90);
  });
});

describe('mapping', () => {
  test('the defaults never use one input twice, and suit their jobs', () => {
    for (const d of ['keys', 'pad', 'vex'] as Device[]) for (const m of ['builtin', 'code'] as Mode[]) { const p = newProfile('x'), l = jobs(full(), d, m, false); expect(clashes(p, d, m, l.map(j => j.t)).size).toBe(0); expect(new Set(l.map(j => j.t)).size).toBe(l.length); for (const [t, i] of Object.entries(DEFAULTS[d][m])) for (const x of i) expect(fits(d, t as 'L1', x), `${d} ${t} ${x}`).toBe(true); }
  });
  test('a double use is found, swapped, or taken over', () => {
    const p = newProfile('x'), all = jobs(full(), 'keys', 'builtin', false).filter(j => !j.spare).map(j => j.t), old = bind(p, 'keys', 'builtin', 'L1', 0, 'KeyR'); expect(old).toBe('KeyC');
    const c = clashes(p, 'keys', 'builtin', all); expect(c.get('L1')).toEqual([{ input: 'KeyR', other: 'reset' }]); expect(c.get('reset')).toEqual([{ input: 'KeyR', other: 'L1' }]); expect(c.size).toBe(2);
    const q = structuredClone(p); handOver(q, 'keys', 'builtin', 'reset', 'KeyR', old); expect(inputsOf(q, 'keys', 'builtin', 'reset')).toEqual(['KeyC']); expect(clashes(q, 'keys', 'builtin', all).size).toBe(0);
    handOver(p, 'keys', 'builtin', 'reset', 'KeyR', null); expect(inputsOf(p, 'keys', 'builtin', 'reset')).toEqual([]); expect(clashes(p, 'keys', 'builtin', all).size).toBe(0);
  });
  test('half of a stick clashes with the whole stick, but not with its other half', () => {
    const p = newProfile('x'); setInputs(p, 'pad', 'builtin', 'load1', ['a3+']); setInputs(p, 'pad', 'builtin', 'load2', ['a3-']); expect(clashes(p, 'pad', 'builtin', ['load1', 'load2']).size).toBe(0); expect([...clashes(p, 'pad', 'builtin', ['load1', 'load2', 'RY', 'RX']).keys()].sort()).toEqual(['RY', 'load1', 'load2']);
    const q = structuredClone(p); handOver(q, 'pad', 'builtin', 'RY', 'a3+', 'b9'); expect(inputsOf(q, 'pad', 'builtin', 'RY')).toEqual([]); // a button cannot be a stick
  });
  test('binding adds, replaces and never doubles', () => {
    const p = newProfile('x'); bind(p, 'keys', 'builtin', 'R1', 2, 'KeyO'); expect(inputsOf(p, 'keys', 'builtin', 'R1')).toEqual(['KeyI', 'ArrowUp', 'KeyO']); bind(p, 'keys', 'builtin', 'R1', 0, 'KeyO'); expect(inputsOf(p, 'keys', 'builtin', 'R1')).toEqual(['ArrowUp', 'KeyO']);
    bind(p, 'keys', 'builtin', 'L1', 0, 'KeyM'); bind(p, 'keys', 'builtin', 'L1', 0, 'KeyC'); expect(isDefault(p, 'keys', 'builtin', 'L1')).toBe(true); expect('L1' in p.binds.keys.builtin).toBe(false); expect(inputsOf(p, 'keys', 'code', 'R1')).toEqual(['KeyI']);
  });
  test('it hears buttons, stick directions, triggers at rest on -1, and hats', () => {
    const rest = { axes: [0.02, 0, -1, 0, 3.28], buttons: [false, false] }, now = (axes: number[], buttons = [false, false]) => ({ axes, buttons });
    expect(moved(rest, rest, false)).toBeNull(); expect(moved(now(rest.axes, [false, true]), rest, false)).toBe('b1'); expect(moved(now([0, 0, 0.2, 0, 3.28]), rest, false)).toBe('a2+'); expect(moved(now([0, -0.9, -1, 0, 3.28]), rest, true)).toBe('a1r'); expect(moved(now([0.8, 0, -1, 0, 3.28]), rest, true)).toBe('a0');
    expect(moved(now([0, 0, -1, 0, -1]), rest, false)).toBe('h4u'); expect(moved(now([0, 0, -1, 0, 1 / 7]), rest, false)).toBe('h4d'); expect(moved(now([0, 0, -1, 0, -1]), rest, true)).toBeNull(); expect(moved(now([0.4, 0, -1, 0, 3.28]), rest, true)).toBeNull();
  });
  test('hats', () => { const f = (v: number) => Object.entries(hat(v)).filter(e => e[1]).map(e => e[0]).sort().join(''); expect([0, 1, 2, 3, 4, 5, 6, 7].map(k => f(-1 + k * 2 / 7))).toEqual(['u', 'ru', 'r', 'dr', 'd', 'dl', 'l', 'lu']); expect([23 / 7, 9 / 7, NaN].map(f)).toEqual(['', '', '']); });
  test('V5 controller layouts', () => {
    expect(isV5('VEX V5 Controller (Vendor: 2888 Product: 0503)')).toBe(true); expect(isV5('2888-0503-VEX')).toBe(true); expect(isV5('Xbox 360 Controller (Vendor: 045e Product: 028e)')).toBe(false); const g = { axes: [0, 0, 0, 0, -1, 1], buttons: [] }; expect(v5Layout(g).buttons.slice(12)).toEqual([false, true, true, false]); expect(v5Layout({ ...g, mapping: 'standard' })).toMatchObject(g);
  });
  test('keys the browser needs are refused', () => { for (const k of ['Escape', 'Tab', 'MetaLeft', 'ControlRight', 'F5', 'F12', '', 'Bad key']) expect(keyAllowed(k), k).toBe(false); for (const k of ['KeyF', 'Digit1', 'NumpadAdd', 'Slash', 'ShiftLeft']) expect(keyAllowed(k), k).toBe(true); });
  test('names', () => { expect(['KeyA', 'Digit4', 'ArrowUp', 'Numpad7', 'Semicolon', 'IntlBackslash'].map(keyLabel)).toEqual(['A', '4', 'Up arrow', 'Numpad 7', ';', 'Intl Backslash']); expect([padLabel('b1', 'sony'), padLabel('b1', 'v5'), padLabel('b1', 'plain'), padLabel('a3-', 'xbox'), padLabel('h9l', 'plain')]).toEqual(['Circle', 'A', 'Button 2', 'Right stick up', 'D-pad left']); });
});

describe('sticks', () => {
  test('dead zone and curve', () => { for (const v of [-1, -0.37, 0.02, 0.9]) expect(shape(v, 0, 0)).toBe(v); expect(shape(0.1, 0.1, 0)).toBe(0); expect(shape(0.55, 0.1, 0)).toBeCloseTo(0.5); for (const d of [0, 0.2]) for (const c of [0, 0.5, 1]) { expect(shape(1, d, c)).toBeCloseTo(1); expect(shape(-1, d, c)).toBeCloseTo(-1); } expect(shape(0.5, 0, 1)).toBeCloseTo(0.125); let last = -1; for (let v = -1; v <= 1; v += 0.01) { const y = shape(v, 0.15, 0.7); expect(y).toBeGreaterThanOrEqual(last - 1e-9); last = y; } });
  test('styles, swap, turn round and speed', () => {
    const s = { ...plainSticks(), curve: 0 }, f = (r: [number, number, number, number], o: Partial<typeof s>, m: Mode = 'builtin') => shapeSticks(r, { ...s, ...o }, m).map(v => v + 0);
    expect(f([0.1, 0.2, 0.3, 0.4], {})).toEqual([0.1, 0.2, 0.3, 0.4]); expect(f([0.5, 1, 0, 0], { style: 'arcade' })).toEqual([0, 1, 0.5, 0]); expect(f([0.5, 0.75, 0.25, 0], { style: 'curvature' })).toEqual([0.25, 0.75, 0.375, 0]); expect(f([0.5, 0, 0.25, 0], { style: 'curvature' })).toEqual([0.25, 0, 0.5, 0]); expect(f([0.5, 0.75, 0.25, 0], { style: 'curvature', turn: 0.5 })).toEqual([0.25, 0.75, 0.1875, 0]); expect(f([0, 1, 0, 1], { style: 'tank' }).slice(0, 3)).toEqual([0, 1, 0]); expect(f([0, 1, 0, -1], { style: 'tank' }).slice(0, 3)).toEqual([0, 0, 1]);
    expect(f([0.1, 0.2, 0.3, 0.4], { swap: true })).toEqual([0.3, 0.4, 0.1, 0.2]); expect(f([0, 1, 0, 0], { invert: { ...s.invert, LY: true } })[1]).toBe(-1); expect(f([0, 1, 1, 0], { drive: 0.5, turn: 1.5 }).slice(1, 3)).toEqual([0.5, 1]);
    expect(f([0, 1, 0, -1], { style: 'tank', drive: 0.5 }, 'code')).toEqual([0, 1, 0, -1]); // your own code reads the sticks as they are
  });
});

describe('saved mappings', () => {
  test('settings from before get the defaults', () => { const { controls, ...old } = defaults(); void controls; expect(revive(JSON.parse(JSON.stringify(old))).controls).toEqual(defaultControls()); });
  test('a mapping survives saving', () => { const s = defaults(), p = s.controls.profiles[0]; p.name = 'Mine'; setInputs(p, 'keys', 'builtin', 'L1', ['KeyM', 'Space']); setInputs(p, 'vex', 'code', 'pause', ['b15']); setInputs(p, 'keys', 'builtin', 'help', []); p.sticks.vex.style = 'tank'; p.sticks.vex.dead = 0.12; s.controls.profiles.push(newProfile('Two')); s.controls.current = 1; expect(revive(JSON.parse(JSON.stringify(s))).controls).toEqual(s.controls); });
  test('damaged ones fall back piece by piece', () => {
    for (const v of [null, 5, 'x', [], { profiles: 'no' }, { profiles: [] }, { profiles: [null, 3, []], current: 9 }]) { const c = readControls(v); expect(c.profiles).toHaveLength(1); expect(c.current).toBe(0); }
    const c = readControls({ current: 1e9, use: 4, profiles: [{ name: '  ', binds: { keys: { builtin: { L1: ['KeyM', 7, '<b>', 'Escape', 'KeyM'], L2: ['b3'], evil: ['KeyA'], fwd: 'KeyW', LX: ['KeyA'] } }, pad: { builtin: { LX: ['b1'], LY: ['a4r'], X: ['a99999', 'a2+'] } } }, sticks: { pad: { dead: NaN, curve: 9, drive: -4, style: 'odd', swap: 'yes', invert: 3 } } }, { name: 'Profile' }] });
    expect(c.current).toBe(1); expect(c.use).toBe(''); expect(c.profiles.map(p => p.name)).toEqual(['Profile', 'Profile 2']); expect(c.profiles[0].binds.keys.builtin).toEqual({ L1: ['KeyM'] }); expect(c.profiles[0].binds.pad.builtin).toEqual({ LY: ['a4r'], X: ['a2+'] }); expect(c.profiles[0].sticks.pad).toEqual({ ...plainSticks(), curve: 1, drive: 0.2 }); expect(readControls({ profiles: [{ name: 'x', sticks: { pad: { style: 'curvature' } } }] }).profiles[0].sticks.pad.style).toBe('curvature');
    expect(readControls({ profiles: [JSON.parse('{"name":"x","binds":{"keys":{"builtin":{"__proto__":["KeyA"]}}}}')] }).profiles[0].binds.keys.builtin).toEqual({});
  });
  test('files', () => { const p = newProfile('Mine'); setInputs(p, 'pad', 'builtin', 'L1', ['b0']); expect(importProfile(exportProfile(p))).toEqual(p); for (const t of ['', '{}', 'null', '{"type":"other","profile":{}}', JSON.stringify(defaults())]) expect(importProfile(t)).toBeNull(); });
});

describe('the key list', () => {
  test('reads as before while nothing is changed', () => {
    const c = full(), l = keyHelp(newProfile('x'), c, 'builtin'); expect(l.slice(0, 2)).toEqual([['W A S D', 'Left stick', 'Drive. On a tank drive, A and D turn'], ['Q and E, or left and right arrows', 'Right stick', 'Turn']]); expect(l.slice(-6).map(r => r[0])).toEqual(['Hold Shift', '1 and 2', 'Hold 3 or 4', 'V', 'P', 'R twice']);
    expect(l).toContainEqual(['Up and down arrows, or I and K', 'RT and LT, or D-pad', 'Lift up and down']); expect(l).toContainEqual(['C', 'B (right)', 'Open the claw. It closes by itself on a pin or cup between its fingers']);
    expect(keyHelp(newProfile('x'), c, 'code')).toEqual([['W A S D', 'Left stick', 'Drive'], ['Left and right arrows, or J L', 'Right stick', 'Turn'], ['I and K', 'R1 and R2', 'Lift up and down'], ['Space', 'L1', 'Open or close the claw'], ['F', 'L2', 'Flip the wrist 180°'], ['G', 'X', 'Wrist to 90°'], ['Q and E', 'D-pad left and right', 'Toggle roller'], ['1 and 2', '', 'Load your lower or upper loader'], ['Hold 3 or 4', '', 'Raise that loader sleeve'], ['P', '', 'Pause'], ['R', '', 'Reset the field']]);
  });
  test('follows the mapping and the device', () => {
    const p = newProfile('x'), c = full(), find = (l: string[][], s: string) => l.find(r => r[2].startsWith(s))!; setInputs(p, 'keys', 'builtin', 'L1', ['KeyM']); setInputs(p, 'keys', 'builtin', 'left', ['KeyO']); setInputs(p, 'keys', 'builtin', 'reset', ['Backspace']); setInputs(p, 'pad', 'builtin', 'L1', ['b0']); setInputs(p, 'pad', 'builtin', 'pause', ['b9']); setInputs(p, 'keys', 'builtin', 'slow', ['KeyB']);
    const l = keyHelp(p, c, 'builtin'); expect(find(l, 'Open the claw').slice(0, 2)).toEqual(['M', 'A (bottom)']); expect(find(l, 'Drive. On')).toEqual(['W, O, S and D', 'Left stick', 'Drive. On a tank drive, O and D turn']); expect(find(l, 'Reset')[0]).toBe('Backspace twice'); expect(find(l, 'Pause')).toEqual(['P', 'Start', 'Pause']); expect(find(l, 'Drive slowly')[0]).toBe('Hold B');
    const v = keyHelp(p, c, 'builtin', 'vex', 'v5'); expect(find(v, 'Open the claw')[1]).toBe('L1'); expect(find(v, 'Lift')[1]).toBe('R1 and R2'); expect(find(v, 'Turn')[1]).toBe('Right stick'); p.sticks.vex.style = 'arcade'; expect(find(keyHelp(p, c, 'builtin', 'vex', 'v5'), 'Turn')[1]).toBe('Left stick sideways'); p.sticks.vex.style = 'curvature'; expect(find(keyHelp(p, c, 'builtin', 'vex', 'v5'), 'Turn')[1]).toBe('Left stick sideways');
  });
});

describe('a Brain that prints its controller', () => {
  const at = (count: number): V5State => ({ count, axes: [count % 255 - 127, -count % 128 + 0, 127, -127], buttons: (count * 37) % 4096 });
  test('lines there and back', () => { for (let i = 0; i < 300; i++) expect(readLine(writeLine(at(i)))).toEqual(at(i)); expect(readLine('$V5C,1,0,0,0,0,0*00')).toBeNull(); });
  test('pieces of any size', () => { const all = bytes(Array.from({ length: 50 }, (_, i) => writeLine(at(i))).join('')); for (const n of [1, 2, 7, 31, 64, 5000]) { const r = new StateReader(), got: V5State[] = []; for (let i = 0; i < all.length; i += n) got.push(...r.push(all.slice(i, i + n))); expect(got).toEqual(Array.from({ length: 50 }, (_, i) => at(i))); expect([r.good, r.bad]).toEqual([50, 0]); } });
  test('starting in the middle, other output, Windows line ends and PROS framing', () => {
    const r = new StateReader(), a = writeLine(at(1)), b = writeLine(at(2)); expect(r.push(bytes(a.slice(9)))).toEqual([]); expect(r.push(bytes(`Battery 98 %, costs $5\r\n${a.trim()}\r\nhello ${b}`))).toEqual([at(1), at(2)]);
    expect(r.push(new Uint8Array([a.length + 5, ...bytes(`sout${a}`), 0, 36, ...bytes(`sout${b}`), 0]))).toEqual([at(1), at(2)]); // PROS puts a length and a stream name before each piece, and a zero after it
  });
  test('damage is dropped, never read as a movement', () => {
    const line = writeLine(at(200)); let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < line.length - 1; i++) for (let bit = 0; bit < 8; bit++) { const b = bytes(line); b[i] ^= 1 << bit; const got = new StateReader().push(b); for (const s of got) expect(s).toEqual(at(200)); }
    expect(new StateReader().push(bytes(line.slice(0, 12) + line))).toEqual([at(200)]); const r = new StateReader(); for (let i = 0; i < 200; i++) for (const s of r.push(Uint8Array.from({ length: 200 }, () => Math.floor(rnd() * 256)))) expect(s.axes.every(v => Math.abs(v) <= 127)).toBe(true); r.push(bytes('\n')); expect(r.push(bytes(line))).toEqual([at(200)]);
    const wild = 'V5C,1,300,0,0,0,0'; let x = 0; for (const c of wild) x ^= c.charCodeAt(0); expect(readLine(`$${wild}*${x.toString(16).padStart(2, '0')}`)).toBeNull();
  });
  test('the state in the standard layout', () => { const p = asPad({ count: 1, axes: [127, 127, -127, 0], buttons: BTN.A | BTN.LEFT }); expect(p.axes.map(v => v + 0)).toEqual([1, -1, -1, 0]); expect(p.buttons.map((b, i) => (b ? i : -1)).filter(i => i >= 0)).toEqual([1, 14]); });
  test('connecting reads only, and silence centres the sticks', async () => {
    let clock = 0, feed!: ReadableStreamDefaultController<Uint8Array>, closed = false; const port = { open: async () => {}, close: async () => { closed = true; }, readable: new ReadableStream<Uint8Array>({ start(c) { feed = c; } }), get writable() { throw new Error('the page must not write'); } };
    vi.stubGlobal('navigator', { serial: { requestPort: async () => port } }); const v = new VexSerial(() => clock), wait = () => new Promise(r => setTimeout(r, 5));
    expect(v.pad()).toBeNull(); await v.connect(); expect(v.state).toBe('on'); expect(v.pad()!.axes).toEqual([0, 0, 0, 0]); feed.enqueue(bytes(writeLine({ count: 1, axes: [0, 127, 0, 0], buttons: 1 }))); await wait(); expect(v.pad()!.axes[1]).toBe(-1); expect(v.heard).toBe(true);
    clock = 400; expect(v.pad()!.axes[1]).toBe(0); expect(v.pad()!.buttons.some(Boolean)).toBe(false); feed.close(); await wait(); expect(v.state).toBe('off'); expect(v.error).toMatch(/unplugged/); expect(closed).toBe(true); expect(v.pad()).toBeNull();
    vi.stubGlobal('navigator', {}); await v.connect(); expect(v.error).toMatch(/Chrome or Edge/); vi.unstubAllGlobals();
  });
});
