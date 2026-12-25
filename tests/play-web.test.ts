// Rooms without a server: finding each other, lines that lose messages, and what an untrusted host may say.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanRoutine } from '../server/play/check.ts';
import { Gate, NET, Sticks, type Wire } from '../server/play/gate.ts';
import { Lobby, type Host } from '../server/play/lobby.ts';
import type { Out } from '../server/play/relay.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import type { Pad } from '../src/core/session.ts';
import { heard } from '../src/net/hear.ts';
import { CLOSED, Packer, Thinner, Unpacker, VERSION, type FromServer, type ToServer } from '../src/net/messages.ts';
import { Post, handshake, roomKeys, seal, text64, unseal } from '../src/net/meet.ts';
import { better } from '../src/net/public.ts';
import { broker, nap } from './net-lab.ts';

const clean: (() => void)[] = []; afterEach(() => { for (const f of clean.splice(0)) f(); });
const rand = (seed: number) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
describe('pictures over a line that loses some', () => {
  /** Sends `n` pictures of moving bodies and returns how far each shown one was from the sent one. */
  function run(loss: number, swap: number, n = 600, late = 6) {
    const r = rand(7), bodies = 40, pack = new Packer(), thin = new Thinner(), un = new Unpacker(), way: { at: number; b?: Uint8Array; got?: number }[] = [], sent = new Map<number, Float32Array>(); let got = 0, shown = 0, worst = 0, bytes = 0, all = 0; const f = new Float32Array(bodies * 7 + 4), newest = { t: -1 };
    for (let t = 0; t < n; t++) {
      for (let b = 0; b < bodies; b++) if (r() < 0.06) for (let i = 0; i < 7; i++) f[b * 7 + i] = r() * 2 - 1; f[bodies * 7] = t; const { whole } = pack.pack(f, bodies, { time: t, clock: t, wall: t, speed: 1 }, true); sent.set(t, f.slice()); const b = thin.next(whole!, got); bytes += b.length; all += whole!.length; if (r() > loss) way.push({ at: t + late + (r() < swap ? 3 : 0), b });
      for (const m of way.filter(m => m.at === t)) { if (m.got !== undefined) { got = Math.max(got, m.got); continue; } const p = un.unpack(m.b!.slice().buffer); if (!p) continue; expect(p.time).toBeGreaterThan(newest.t); newest.t = p.time; shown++; const s = sent.get(p.time)!; for (let i = 0; i < f.length; i++) worst = Math.max(worst, Math.abs(p.buf[i] - s[i])); if (r() > loss) way.push({ at: t + late, got: un.got }); }
    }
    return { shown, worst, share: bytes / all };
  }
  it('every one that is shown is right, whatever got lost before it', () => { for (const [l, s] of [[0, 0], [0.05, 0], [0.3, 0.3], [0.6, 0.5]]) { const e = run(l, s); expect(e.shown).toBeGreaterThan(600 * (1 - l) * 0.6); expect(e.worst, `loss ${l}`).toBeLessThan(5e-4); } });
  it('sends little when little moves', () => { const r = run(0.03, 0.05, 600, 1); expect(r.share).toBeLessThan(0.35); }); // 6 of 100 bodies move each time, and it takes three or four pictures to hear what arrived
  it('starts over for a field of another size', () => { const p = new Packer(), t = new Thinner(), u = new Unpacker(), m = { time: 1, clock: 1, wall: 1, speed: 1 }, go = (n: number, got: number) => u.unpack(t.next(p.pack(new Float32Array(n * 7).fill(0.5), n, m, true).whole!, got).slice().buffer); expect(go(5, 0)).not.toBeNull(); expect(go(5, 1)).not.toBeNull(); expect(go(9, 2)!.buf.length).toBe(63); });
});
describe('sticks over a line that loses some', () => {
  const pad = (buttons: number): Pad => ({ axes: [0, 0, 0, 0], buttons, face: null });
  /** What the match does with it: counts new presses of button 0. */
  const presses = (l: ToServer[]) => { let held = 0, n = 0; for (const m of l) if (m.t === 'pad') { if (m.pad.buttons & ~held & 1) n++; held = m.pad.buttons; } return { n, held }; };
  it('counts every tap once, even if all of it got lost, and never lets an old one win', () => {
    for (let seed = 1; seed < 40; seed++) {
      const r = rand(seed), s = new Sticks(), out: ToServer[] = [], way: { at: number; m: Extract<ToServer, { t: 'pad' }> }[] = []; let hits = 0, n = 0, down = false; const send = (t: number, m: Extract<ToServer, { t: 'pad' }>) => { if (r() > 0.3) way.push({ at: t + Math.floor(r() * 4), m }); };
      for (let t = 0; t < 200; t++) { if (t > 5 && t < 180 && r() < 0.25) { down = !down; if (down) hits++; send(t, { t: 'pad', pad: pad(+down), n: ++n, hits: [hits] }); } else if (t % 5 === 0) send(t, { t: 'pad', pad: pad(+down), n: ++n, hits: [hits] }); for (const w of way.filter(w => w.at === t)) out.push(...s.take(w.m)); }
      const p = presses(out); expect(p.held).toBe(+down); expect(p.n, `seed ${seed}`).toBeLessThanOrEqual(hits); expect(p.n).toBeGreaterThan(hits * 0.6);
    }
    const s = new Sticks(); s.take({ t: 'pad', pad: pad(0), n: 1, hits: [0] }); expect(presses(s.take({ t: 'pad', pad: pad(0), n: 4, hits: [1] }))).toEqual({ n: 1, held: 0 }); expect(s.take({ t: 'pad', pad: pad(1), n: 2, hits: [1] })).toEqual([]);
  });
});
describe('the meeting point', () => {
  it('passes messages on through every broker, and comes back after one is gone', async () => {
    const a = await broker(), b = await broker(); clean.push(a.close, b.close); const got: string[] = [], hear = (t: string, m: Uint8Array) => got.push(`${t} ${m.length}`), x = new Post([a.url, b.url, 'ws://127.0.0.1:9'], ['t/x'], { hear }), y = new Post([a.url, b.url], ['t/y'], { hear }); clean.push(() => x.close(), () => y.close()); for (let i = 0; i < 100 && a.topics().length + b.topics().length < 4; i++) await nap(20); await nap(50); y.send('t/x', new Uint8Array(5000)); await nap(100); expect(got).toEqual(['t/x 5000', 't/x 5000']); expect(x.dead).toBe(false); a.close(); await nap(100); y.send('t/x', new Uint8Array(3)); await nap(100); expect(got).toHaveLength(3);
    const z = new Post(['ws://127.0.0.1:9'], ['q'], { hear }); clean.push(() => z.close()); for (let i = 0; i < 100 && !z.dead; i++) await nap(20); expect(z.dead).toBe(true);
  });
  it('shows nothing to a broker, and nothing to somebody who only knows the code', async () => {
    const r = await roomKeys('ABCDE'), o = await roomKeys('ABCDF'), a = await handshake(), b = await handshake(), c = await handshake(); expect(r.topic).toMatch(/^[0-9a-f]{32}$/); expect(o.topic).not.toBe(r.topic); const m = await seal(r.key, { secret: 'xyz' }); expect(await unseal(r.key, m)).toEqual({ secret: 'xyz' }); expect(await unseal(o.key, m)).toBeNull(); m[20] ^= 1; expect(await unseal(r.key, m)).toBeNull();
    const ab = (await a.with(b.pub, r))!, ba = (await b.with(a.pub, r))!, cb = (await c.with(b.pub, r))!, s = await seal(ab, { sdp: 1 }); expect(await unseal(ba, s)).toEqual({ sdp: 1 }); expect(await unseal(cb, s)).toBeNull(); expect(await unseal(r.key, s)).toBeNull(); for (const bad of [undefined, 5, 'x', text64(new Uint8Array(65)), '***']) expect(await a.with(bad, r)).toBeNull();
  });
  it('sends one of two who wait to the other, never both', () => { const o = (code: string, people = 1, size: 1 | 2 = 1, free = size * 2 - people) => ({ code, people, size, free }); expect(better(o('AAAAA'), o('BBBBB'))).toBe(true); expect(better(o('BBBBB'), o('AAAAA'))).toBe(false); expect(better(o('BBBBB', 2, 2), o('AAAAA', 1, 2))).toBe(true); expect(better(o('AAAAA', 1, 2), o('BBBBB', 2, 2))).toBe(false); expect(better(o('AAAAA', 1, 2), o('BBBBB'))).toBe(false); expect(better(o('AAAAA', 2), o('BBBBB'))).toBe(false); expect(better(o('AAAAA'), o('AAAAA'))).toBe(false); });
});
describe('a room in a browser', () => {
  function house() {
    const gate = new Gate({ fields: 1, links: () => [], code: () => 'QWERT', open: () => () => ({ sit() {}, input() {}, hand() {}, greet() {}, end() {} }) }); clean.push(() => gate.stop());
    const enter = (own = false) => { const got: FromServer[] = []; let closed: number | null = null; const wire: Wire = { text: t => got.push(JSON.parse(t)), frame() {}, close: c => { closed = c; line.gone(); }, open: () => closed === null, behind: () => 0, lossy: !own }, line = gate.enter(wire, { own, refuse: m => (!own && m.t === 'create' ? 'You are a guest in this room.' : null) }); return { got, say: (m: ToServer | string) => line.hear(typeof m === 'string' ? m : JSON.stringify(m)), closed: () => closed, notes: () => got.flatMap(m => (m.t === 'note' ? [m.text] : [])), hello: (v = VERSION) => line.hear(JSON.stringify({ t: 'hello', v, name: 'P' })) }; }; return { gate, enter };
  }
  it('uses the code of the link, and guests cannot open more rooms', () => { const { gate, enter } = house(), a = enter(true), g = enter(); a.hello(); g.hello(); a.say({ t: 'create', size: 1, fill: null, robot: DEFAULT_ROBOT }); expect([...gate.lobby.rooms.keys()]).toEqual(['QWERT']); g.say({ t: 'create', size: 1, fill: null, robot: DEFAULT_ROBOT }); expect(g.notes()).toEqual(['You are a guest in this room.']); g.say({ t: 'join', code: 'QWERT', robot: DEFAULT_ROBOT }); expect([...gate.lobby.rooms.get('QWERT')!.seats].filter(s => s.player)).toHaveLength(2); });
  it('keeps the limits of the server', () => { const { enter } = house(), a = enter(), b = enter(), c = enter(); a.hello(); for (let i = 0; i < NET.burst * 2; i++) a.say({ t: 'ping', at: 1 }); expect(a.closed()).toBe(CLOSED.abuse); b.hello(1); expect(b.closed()).toBe(CLOSED.version); c.hello(); for (let i = 0; i < NET.bad + 2; i++) c.say('{"t":"ready","on":true,"robot":{"v":2}}'); expect(c.closed()).toBe(CLOSED.abuse); });
  it('gives a line that answers nothing a rest, but not for good', async () => {
    let out: Out | null = null, on = true; const sent: Uint8Array[] = [], gate = new Gate({ fields: 1, links: () => [], open: o => { out = o; return () => ({ sit() {}, input() {}, hand() {}, greet() {}, end() {} }); } }); clean.push(() => gate.stop()); const line = gate.enter({ text() {}, frame: f => sent.push(f), close() { on = false; }, open: () => on, behind: () => 0, lossy: true }, { own: false }); line.hear(JSON.stringify({ t: 'hello', v: VERSION, name: 'P' })); const p = [...gate.lobby.players][0], pack = new Packer(), un = new Unpacker(), go = () => out!.frame(p, pack.pack(new Float32Array(70), 10, { time: 1, clock: 1, wall: 1, speed: 1 }, true).whole!), wait = async (ms: number) => { const e = performance.now() + ms; while (performance.now() < e) { go(); await nap(2); } };
    await wait(300); expect(sent.length).toBeGreaterThan(1); expect(sent.length).toBeLessThan(6); un.unpack(sent.at(-1)!.slice().buffer); line.hear(`{"t":"got","n":${un.got}}`); await wait(1500); const full = sent.length; expect(out!.open(p)).toBe(false); await wait(700); expect(sent.length - full).toBeGreaterThan(1); expect(sent.length - full).toBeLessThan(6); // everything after the first got lost
    un.unpack(sent.at(-1)!.slice().buffer); line.hear(`{"t":"got","n":${un.got}}`); expect(out!.open(p)).toBe(true);
  });
  it('refuses repeats that would never end', () => { const nest = (n: number) => ({ name: 'r', start: { x: -60, y: -6, heading: 90 }, steps: Array.from({ length: n }, (_, i) => ({ t: 'repeat', times: 50, n: n - 1 - i })) }), t = performance.now(); expect(() => cleanRoutine(nest(12))).toThrow(/too long/); expect(performance.now() - t).toBeLessThan(200); expect(cleanRoutine(nest(2)).steps).toHaveLength(2); });
  it('changes between 1 v 1 and 2 v 2', () => {
    const notes: string[] = [], host: Host = { now: () => 0, fields: 1, random: Math.random, links: () => [], send: (_, m) => { if (m.t === 'note') notes.push(m.text); }, open: () => ({ sit() {}, input() {}, hand() {}, greet() {}, end() {} }) }, l = new Lobby(host), robot = DEFAULT_ROBOT, [a, b, c] = ['Ann', 'Ben', 'Cat'].map(n => l.add(n)); l.handle(a, { t: 'create', size: 1, fill: null, robot }); const code = a.room!.code; l.handle(b, { t: 'join', code, robot }); l.handle(b, { t: 'ready', on: true, robot }); const side = l.view(b).room!.seats.find(s => s.you)!.side;
    l.handle(a, { t: 'size', size: 2 }); expect(l.view(b).room).toMatchObject({ size: 2 }); expect(l.view(b).room!.seats).toHaveLength(4); expect(l.view(b).room!.seats.find(s => s.you)).toMatchObject({ side, ready: false }); expect(notes).toContain('Ann changed the match to 2 v 2.'); l.handle(c, { t: 'join', code, robot }); l.handle(a, { t: 'size', size: 1 }); expect(notes.at(-1)).toMatch(/3 people are here/); expect(a.room!.size).toBe(2);
  });
});
describe('what a host says', () => {
  const setup = { kind: 'h2h', seed: 1, fieldCentric: true, you: 1, robots: ['red', 'blue'].map(alliance => ({ alliance, start: { x: 1, y: 2, heading: 3 }, config: DEFAULT_ROBOT, driver: 'human', ai: null, player: 'A\u202eB<b>' })) }, ready = { nbody: 2, kinds: ['a', 'b'], pins: [{ body: 0, top: 'R', bottom: 'Y' }], cups: [1] }, match = (o: object = {}) => JSON.stringify({ t: 'match', setup, ready, startsIn: 3, ...o });
  it('is rebuilt from known parts', () => { const m = heard(match({ extra: 1 }), 0) as Extract<FromServer, { t: 'match' }>; expect(m.setup.robots[1].config.name).toBe(DEFAULT_ROBOT.name); expect(m.setup.robots[0].player).toBe('AB<b>'); expect(m).not.toHaveProperty('extra'); });
  it('rebuilds the lobby with the host and the computers on its seats', () => {
    const seats = [{ side: 'red', name: 'A', ai: null, bot: 'hard', host: true, ready: true, online: true, you: true, robot: 'R' }, { side: 'blue', name: null, ai: 'easy', bot: null, host: false, ready: false, online: false, you: false, robot: 'R' }];
    const m = heard(JSON.stringify({ t: 'lobby', name: 'A', online: 1, waiting: { 1: 0, 2: 0 }, links: [], room: { code: 'ABCDE', private: true, size: 1, fill: null, auton: false, phase: 'wait', busy: false, left: null, seats } }), 0) as Extract<FromServer, { t: 'lobby' }>;
    expect(m.room!.seats[0]).toMatchObject({ bot: 'hard', host: true }); expect(m.room!.seats[1]).toMatchObject({ bot: null, host: false });
  });
  it('is refused when something is wrong with it', () => {
    const bad = [match({ setup: { ...setup, you: 5 } }), match({ setup: { ...setup, robots: [] } }), match({ setup: { ...setup, robots: setup.robots.map(r => ({ ...r, config: { ...DEFAULT_ROBOT, massKg: 900 } })) } }), match({ ready: { ...ready, nbody: 1e9 } }), match({ ready: { ...ready, cups: [7] } }), match({ startsIn: 1e9 }), 'x', '[]', '{"t":"hello"}', JSON.stringify({ t: 'status', full: true, status: {} }), JSON.stringify({ t: 'status', full: false, status: {}, robots: [{}] }), JSON.stringify({ t: 'status', full: false, status: { goals: Array(9000).fill(0) } }), JSON.stringify({ t: 'lobby', name: 'x', online: 1, waiting: { 1: 0, 2: 0 }, room: { code: 'ABCDE', size: 1, phase: 'wait', seats: [] } }), '{"t":"welcome","v":5,"token":"<img>"}'];
    for (const b of bad) expect(() => heard(b, 2), b.slice(0, 80)).toThrow();
  });
});
