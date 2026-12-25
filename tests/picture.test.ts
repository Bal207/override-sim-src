// What is sent to be drawn: pieces waiting beside the field are never on show, and appear when they come into play.
import { afterEach, expect, test } from 'vitest';
import load from '@mujoco/mujoco';
import { HALF, IN, LOADERS, type Alliance, type MatchKind } from '../src/core/field.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { PRESETS } from '../src/core/presets.ts';
import { Session, type Entry } from '../src/core/session.ts';
import { Packer, Unpacker } from '../src/net/messages.ts';
import { HIDDEN, Picture } from '../src/worker/picture.ts';
const mj = await load(), open: Session[] = []; afterEach(() => { for (const s of open.splice(0)) s.dispose(); });
const at = (alliance: Alliance, x: number, y: number, config = structuredClone(DEFAULT_ROBOT)): Entry => ({ config, alliance, x: x * IN, y: y * IN, heading: alliance === 'red' ? 90 : 270, driver: 'none' });
function match(kind: MatchKind, entries: Entry[], bare = false) { const s = new Session(mj, { kind, seed: 1, entries, bare }); open.push(s); return { s, pic: new Picture(s) }; }
/** Pieces in a picture, as [shown on the field, shown beside it, hidden]. */
function count(s: Session, f: Float32Array) {
  const n = [0, 0, 0]; for (const o of [...s.sim.pins, ...s.sim.cups]) { const [x, y, z] = f.subarray(o.body * 7, o.body * 7 + 3); n[z < HIDDEN + 0.01 ? 2 : Math.max(Math.abs(x), Math.abs(y)) > HALF ? 1 : 0]++; } return n;
}
test('nothing is drawn beside the field in any kind of match', () => {
  for (const [kind, entries, bare] of [['h2h', [at('red', -60, -6), at('blue', 60, 6)], false], ['h2h', [at('red', -60, -6), at('red', -6, -60), at('blue', 60, 6), at('blue', 6, 60)], false], ['skills-driver', [at('red', -60, -6)], false], ['skills-auton', [at('red', -60, -6)], false], ['practice', [at('red', -60, -6)], false], ['practice', [at('red', -60, -6)], true]] as [MatchKind, Entry[], boolean][]) {
    const { s, pic } = match(kind, entries, bare), [on, beside, hidden] = count(s, pic.frame()); expect(beside, kind).toBe(0); expect(hidden).toBeGreaterThan(5); if (bare) expect(on).toBe(0); else expect(on).toBeGreaterThan(30);
    s.match.start(); for (let i = 0; i < 100; i++) s.tick(); expect(count(s, pic.frame())[1]).toBe(0);
  }
});
test('the preload of every ready-made robot is drawn', () => {
  for (const p of PRESETS) { const one = match('h2h', [at('red', -60, -6, p.make())]), pre = one.s.sim.pins.filter(o => !one.s.match.aside.has(o.body) && Math.hypot(one.s.sim.state(o).p[0] + 60 * IN, one.s.sim.state(o).p[1] + 6 * IN) < 0.4 && (o.top === 'R' || o.bottom === 'R')); expect(pre.length, p.name).toBeGreaterThan(0); expect(one.pic.frame()[pre[0].body * 7 + 2]).toBeGreaterThan(0); }
});
test('a match load appears the moment it is loaded, and the others stay out of sight', () => {
  const { s, pic } = match('h2h', [at('red', -60, -6), at('blue', 60, 6)]); s.match.skipAuton = true; s.match.start(); s.tick(); const before = count(s, pic.frame()), left = s.match.loads.red.pins.length; expect(s.match.load(0, 'both')).toBeNull(); s.tick();
  const f = pic.frame(), after = count(s, f); expect(after).toEqual([before[0] + 2, 0, before[2] - 2]); expect(s.match.loads.red.pins).toHaveLength(left - 1);
  expect([...s.sim.pins, ...s.sim.cups].filter(o => Math.hypot(f[o.body * 7] - LOADERS[0].x, f[o.body * 7 + 1] - LOADERS[0].y) < 0.08 && f[o.body * 7 + 2] > 0)).toHaveLength(2);
});
test('a piece knocked out during play stays in the picture until it is put back', () => {
  const { s, pic } = match('h2h', [at('red', -60, -6), at('blue', 60, 6)]); s.match.skipAuton = true; s.match.start(); for (let i = 0; i < 50; i++) s.tick(); const o = s.sim.pins.find(p => !s.match.aside.has(p.body))!; s.sim.place(o, [2.1, 0.5, 0.1]); for (let i = 0; i < 20; i++) s.tick();
  expect(pic.frame()[o.body * 7 + 2]).toBeGreaterThan(0); for (let i = 0; i < 300; i++) s.tick(); expect(s.sim.outOfField(o)).toBe(false);
});
test('the physics keeps the waiting pieces where they were, and players on other computers do not see them either', () => {
  const { s, pic } = match('h2h', [at('red', -60, -6), at('blue', 60, 6)]), f = pic.frame(), n = s.sim.model.nbody; for (const b of s.match.aside) expect(s.sim.data.xpos[b * 3 + 2]).toBeGreaterThan(0);
  const got = new Unpacker().unpack(new Packer().pack(f, n, { time: 0, clock: 0, wall: 0, speed: 1 }, true).whole!.buffer as ArrayBuffer)!; expect(count(s, got.buf)).toEqual(count(s, f));
});
