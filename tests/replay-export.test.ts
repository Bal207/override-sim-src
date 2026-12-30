// Replays as files: what is recorded comes back the same in every game, and a bad file is refused with a clear message.
import { afterEach, expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { IN, type Alliance, type MatchKind } from '../src/core/field.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { robotTree } from '../src/core/parts.ts';
import { Session, type Entry } from '../src/core/session.ts';
import { gameOf } from '../src/games/index.ts';
import type { GameId } from '../src/games/game.ts';
import type { Setup, Status } from '../src/worker/protocol.ts';
import { Picture } from '../src/worker/picture.ts';
import { bareSetup, Clip, decodeReplay, encodeReplay, fileName, ReplayError, statusOf, VERSION, type Replay } from '../src/ui/replay-file.ts';
import { mp4Head, webmFrame } from '../src/ui/video.ts';
const mj = await load(), open: Session[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
/** Drives for a few seconds and records it the way the page does. */
function play(game: GameId, kind: MatchKind, seconds: number) {
  const g = gameOf(game), config = game === 'override' ? DEFAULT_ROBOT : g.robots[0], /** in Push Back the usual place lies in a park zone, on top of its blocks, which would fly far out of the field */ at = game === 'pushback' ? g.starts[0] : { x: -60, y: -6, heading: 90 }, side = (alliance: Alliance): Entry => ({ config: structuredClone(config), alliance, x: (alliance === 'red' ? at.x : -at.x) * IN, y: (alliance === 'red' ? at.y : -at.y) * IN, heading: at.heading + (alliance === 'red' ? 0 : 180), driver: 'human' }), entries = kind === 'h2h' ? [side('red'), side('blue')] : [side('red')];
  const s = new Session(mj, { kind, seed: 1, entries, bare: false, ...(game === 'override' ? {} : { game }) }); open.push(s); const pic = new Picture(s), ready = pic.ready(), raw: Float32Array[] = [], seen: Status[] = []; s.match.skipAuton = true; s.play.skipAuton = true; s.play.start(); let clip: Clip | null = null;
  for (let i = 0; i < seconds * 100; i++) { s.pads[0] = { axes: [i % 300 < 60 ? 60 : 0, i % 200 < 120 ? 110 : -90, 0, 0], buttons: 0, face: 'robot' }; s.tick(); if (i % 2) continue; const f = pic.frame(), st = structuredClone(pic.status(1)); clip ??= new Clip(ready.nbody, f.length - ready.nbody * 7); clip.add(s.sim.time, st.clock, st.phase, f); clip.note(st); raw.push(f); seen.push(st); }
  const setup: Setup = { ...(game === 'override' ? {} : { game }), kind, robots: entries.map(e => ({ alliance: e.alliance, start: { x: e.x / IN, y: e.y / IN, heading: e.heading }, config: e.config, driver: 'human', player: 'Somebody Real', code: 'secret', routine: { name: 'My plan' } as never })), objects: {} as never, seed: 1, variation: null, fieldCentric: false, practice: 'driver', bare: false };
  return { replay: { setup: bareSetup(setup), ready, clip: clip!, date: '2026-01-02T12:00:00.000Z' } satisfies Replay, raw, seen };
}
/** Largest differences: metres for places, parts of 1 for turns, radians for wheels. */
function apart(a: Float32Array, b: Float32Array, nbody: number) { const d = [0, 0, 0]; expect(b.length).toBe(a.length); for (let i = 0; i < a.length; i++) { const k = i >= nbody * 7 ? 2 : i % 7 < 3 ? 0 : 1; d[k] = Math.max(d[k], Math.abs(a[i] - b[i])); } return d; }
const why = async (b: Uint8Array) => { try { await decodeReplay(b); } catch (e) { expect(e).toBeInstanceOf(ReplayError); return (e as Error).message; } throw new Error('it was accepted'); };

for (const [game, kind] of [['override', 'h2h'], ['highstakes', 'h2h'], ['pushback', 'h2h'], ['override', 'skills-driver'], ['pushback', 'skills-driver']] as [GameId, MatchKind][]) test(`${game}, ${kind}: a file shows the same match`, async () => {
  const { replay, raw, seen } = play(game, kind, 8), file = await encodeReplay(replay), { replay: back } = await decodeReplay(file), n = replay.ready.nbody; expect(back.clip.length).toBe(raw.length); expect(back.ready).toEqual(JSON.parse(JSON.stringify(replay.ready))); expect({ ...back.setup, robots: 0 }).toEqual({ ...JSON.parse(JSON.stringify(replay.setup)), robots: 0 }); back.setup.robots.forEach((r, i) => { const was = replay.setup.robots[i]; expect([r.alliance, r.start]).toEqual([was.alliance, was.start]); expect(robotTree(r.config), 'drawn alike').toEqual(robotTree(was.config)); }); expect(back.date).toBe(replay.date);
  const jump = [...raw.keys()].sort((a, b) => ((a * 7919) % 401) - ((b * 7919) % 401)); // forwards, backwards and across blocks
  for (const i of jump) { const [p, q, w] = apart(raw[i], back.clip.at(i), n); expect(p).toBeLessThan(0.0004); expect(q).toBeLessThan(0.0001); expect(w).toBeLessThan(0.0011); expect(back.clip.time(i)).toBeCloseTo(replay.clip.time(i), 4); expect(back.clip.clock(i)).toBeCloseTo(seen[i].clock, 1); expect(back.clip.phase(i)).toBe(seen[i].phase); }
  for (let i = 0; i < raw.length; i++) { expect(back.clip.look(i)).toEqual(replay.clip.look(i)); } const end = statusOf(back.clip.look(raw.length - 1)!); expect([end.red, end.blue]).toEqual([seen.at(-1)!.red, seen.at(-1)!.blue]);
  expect(raw.some((f, i) => i && Math.hypot(f[n * 7] - raw[0][n * 7]) > 0.5), 'the robot drove').toBe(true); console.log(game, kind, `${n} bodies, ${(file.length / 1024).toFixed(0)} KB for 8 s, in memory ${(replay.clip.bytes / 1e6).toFixed(2)} MB, was ${((raw.length * raw[0].byteLength) / 1e6).toFixed(1)} MB`);
});
test('the score of a moment is the one that was shown then', () => {
  const c = new Clip(1, 0), s = (red: number, violations: unknown[] = []) => ({ ...play0, red, violations }) as unknown as Status, b = (x: number) => Float32Array.of(x, 0, 0, 1, 0, 0, 0); for (let i = 0; i < 300; i++) { c.add(i * 0.02, 10, i < 150 ? 'one' : 'a phase nobody knew', b(i / 100)); c.note(s(i < 100 ? 0 : i < 200 ? 5 : 12), i === 299); }
  expect([0, 99, 106, 190, 206, 299].map(i => c.look(i)!.red)).toEqual([0, 0, 5, 5, 12, 12]); expect(c.phase(299)).toBe('a phase nobody knew'); expect(c.looks).toHaveLength(3); expect(c.place(c.when(123.4))).toBeCloseTo(123.4, 5); expect(c.add(1, 1, 'one', b(0)), 'time only goes forward').toBe(false);
});
const play0 = { phase: 'driver', red: 0, blue: 0, bonus: { red: 0, blue: 0 }, awp: { red: false, blue: false }, goals: [], toggles: { W: 'Y', E: 'Y', S: 'Y', N: 'Y' }, loads: { red: { R: 0, B: 0, Y: 0, cups: 0 }, blue: { R: 0, B: 0, Y: 0, cups: 0 } }, violations: [], endgame: false, final: null };
test('a very long recording loses its beginning, not its end, and what is left stays right', async () => {
  const c = new Clip(2, 1, 500), b = (i: number) => Float32Array.of(i / 1000, 0, 0, 1, 0, 0, 0, 1, 1, 0.1, 1, 0, 0, 0, i); for (let i = 0; i < 2000; i++) { c.add(i * 0.02, 0, 'x', b(i)); c.note({ ...play0, red: Math.floor(i / 50) } as unknown as Status); }
  expect(c.cut).toBe(true); expect(c.length).toBeGreaterThan(400); expect(c.length).toBeLessThanOrEqual(500); expect(c.at(c.length - 1)[0]).toBeCloseTo(1.999, 3); const first = c.time(0) / 0.02; expect(c.at(0)[0]).toBeCloseTo(first / 1000, 3); expect(Math.abs(c.look(0)!.red - Math.floor(first / 50))).toBeLessThanOrEqual(1); expect(c.look(c.length - 1)!.red).toBe(39);
  const { replay } = play('override', 'practice', 1), back = (await decodeReplay(await encodeReplay({ ...replay, ready: { ...replay.ready, nbody: 2, kinds: ['world', 'r0_base'], pins: [], cups: [] }, clip: c }))).replay.clip; expect(back.cut).toBe(true); expect(back.at(back.length - 1)).toEqual(c.at(c.length - 1)); expect(back.at(3)).toEqual(c.at(3));
});
test('saving in the middle of a match gives the part up to there', async () => {
  const { replay } = play('override', 'practice', 3), c = replay.clip, n = c.length, making = encodeReplay(replay); const f = c.at(n - 1).slice(); for (let i = 1; i < 90; i++) { f[0] += 0.01; c.add(c.time(c.length - 1) + 0.02, 1, 'later', f); } expect(c.length).toBe(n + 89); expect((await decodeReplay(await making)).replay.clip.length).toBe(n);
});
test('names of people, routines and code stay out of the file and its name', async () => {
  const { replay } = play('pushback', 'h2h', 1), { replay: back } = await decodeReplay(await encodeReplay(replay)); expect(JSON.stringify(back.setup)).not.toMatch(/Somebody|secret|My plan/); expect(fileName(replay)).toMatch(/^push-back-2026-01-0\d-red-\d+-blue-\d+$/); expect(fileName({ ...replay, setup: { ...replay.setup, kind: 'skills-auton' } })).toMatch(/^push-back-skills-2026-01-0\d-\d+-points$/);
});
test('imported CAD travels along under a name of its own', async () => {
  const { replay } = play('override', 'practice', 1), part = { id: 'mine', name: 'Plate', on: 'base' as const, pos: [0, 0, 0] as [number, number, number], rot: [0, 0, 0] as [number, number, number], scale: 1, collide: 'none' as const, hull: [] }; replay.setup.robots[0].config = { ...replay.setup.robots[0].config, cad: [part] };
  const pos = Float32Array.from({ length: 9 }, (_, i) => i / 10), { replay: back, cad } = await decodeReplay(await encodeReplay(replay, [{ id: 'mine', pos, col: new Uint8Array(9).fill(7) }, { id: 'not used', pos, col: new Uint8Array(9) }])); expect(cad).toHaveLength(1); expect(cad[0].pos).toEqual(pos); expect(cad[0].id).not.toBe('mine'); expect(back.setup.robots[0].config.cad[0].id).toBe(cad[0].id);
});
test('damaged, foreign and newer files are refused', async () => {
  const { replay } = play('override', 'practice', 2), good = await encodeReplay(replay); expect(await why(new Uint8Array(0))).toMatch(/not a replay/); expect(await why(new TextEncoder().encode('{"routines":[]} and more text'))).toMatch(/not a replay/);
  const newer = good.slice(); newer[4] = VERSION + 1; expect(await why(newer)).toMatch(/newer version/); expect(await why(good.slice(0, good.length - 40))).toMatch(/damaged/); expect(await why(good.slice(0, 11))).toMatch(/damaged/); for (const at of [5, 6, 20, good.length >> 1, good.length - 1]) { const b = good.slice(); b[at] ^= 0x41; expect(await why(b), `byte ${at}`).toMatch(/damaged/); }
});
test('a file made to do harm is refused, though its checksum is right', async () => {
  const { replay } = play('override', 'practice', 1), bad = async (f: (r: Replay) => void) => { const r: Replay = { ...structuredClone({ ...replay, clip: null }), clip: replay.clip } as unknown as Replay; const c = Object.assign(Object.create(Clip.prototype) as Clip, replay.clip, { looks: replay.clip.looks.map(l => ({ ...l })) }); r.clip = c; f(r); return why(await encodeReplay(r)); }, look = (f: (l: Record<string, any>) => void) => bad(r => { const l = JSON.parse(r.clip.looks[0].json); f(l); r.clip.looks[0].json = JSON.stringify(l); }); // eslint-disable-line @typescript-eslint/no-explicit-any
  const all = [bad(r => { r.ready.pins[0].body = 1e6; }), bad(r => { r.ready.kinds.length = 1; }), bad(r => { r.setup.robots = []; }), bad(r => { r.setup.robots[0].config.lift.stages = 1500; }), bad(r => { r.setup.robots[0].config.frame.lengthIn = 1e6; }), bad(r => { r.setup.game = 'chess' as never; }), bad(r => { r.setup.you = 5; }), bad(r => { r.clip.phases = []; }), look(l => { l.red = '<img src=x onerror=alert(1)>'; }), look(l => { l.goals[0].stack = [{ pin: ['X', 'R'] }]; }), look(l => { l.toggles.W = 'url(x)'; }), look(l => { l.violations = [{ rule: 'a', text: 'b'.repeat(5000), alliance: 'red', severity: 'major' }]; }), bad(r => { r.clip.looks[0].json = '{"__proto__":{"x":1}}'; })];
  for (const [i, m] of (await Promise.all(all)).entries()) expect(m, `case ${i}`).toMatch(/damaged/); expect(({} as Record<string, unknown>).x).toBeUndefined();
});
test('ten thousand random changes never do anything but give a message', async () => {
  const { replay } = play('override', 'practice', 1), body = replay.clip.pack(); let s = 5, ok = 0; const rnd = (n: number) => (s = (s * 16807) % 2147483647) % n; for (let i = 0; i < 10000; i++) { const b = body.slice(0, rnd(9) ? body.length : rnd(body.length)); for (let k = 0; k < 3; k++) b[rnd(b.length) || 0] = rnd(256); try { Clip.unpack(b.subarray(0, 4000), replay.clip.nbody, replay.clip.turns, replay.clip.length, ['a']); ok++; } catch (e) { expect(e).toBeInstanceOf(ReplayError); } } expect(ok).toBeLessThan(10000);
});
test('the frames around a video add up', () => {
  const shots = Array.from({ length: 95 }, (_, i) => ({ size: 100 + i, at: Math.round((i * 1e6) / 30), key: i % 60 === 0 })), total = shots.reduce((a, s) => a + s.size, 0), head = mp4Head({ width: 1280, height: 720, fps: 30, avcC: Uint8Array.of(1, 2, 3), shots }), v = new DataView(head.buffer); let o = 0; const names: string[] = []; while (o < head.length) { names.push(String.fromCharCode(...head.subarray(o + 4, o + 8))); if (names.at(-1) === 'mdat') { expect(v.getUint32(o)).toBe(total + 8); o += 8; break; } o += v.getUint32(o); } expect(names).toEqual(['ftyp', 'moov', 'mdat']); expect(o).toBe(head.length);
  const w = webmFrame({ width: 1280, height: 720, fps: 30, codec: 'V_VP9', shots }), all = w.head.length + w.tail.length + total + w.before.reduce((a, b) => a + b.length, 0), at = w.head.findIndex((_, i) => w.head[i] === 0x18 && w.head[i + 1] === 0x53 && w.head[i + 2] === 0x80), size = new DataView(w.head.buffer).getUint32(at + 8); expect(size).toBe(all - at - 12);
});
