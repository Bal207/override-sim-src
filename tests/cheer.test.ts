// The signs for points: shown once for each gain, at the right place, and not for pieces that wobble.
import load from '@mujoco/mujoco';
import { expect, it, test } from 'vitest';
import { GOALS, IN, TOGGLES } from '../src/core/field.ts';
import { Session } from '../src/core/session.ts';
import { GAMES } from '../src/games/index.ts';
import { Cheers, type Cheer } from '../src/ui/cheer.ts';
import { demoSetup } from '../src/ui/demo.ts';
import { setupProblem } from '../src/ui/store.ts';
import { Picture } from '../src/worker/picture.ts';
import type { Status } from '../src/worker/protocol.ts';

const status = (red: number, o: Partial<Status> = {}) => ({ phase: 'driver', goals: GOALS.map((_, i) => ({ red: i ? 0 : red, blue: 0, yellow: 0, owner: null, stack: [] })), toggles: { W: 'Y', S: 'Y', E: 'Y', N: 'Y' }, ...o }) as unknown as Status;
test('a gain shows once, and a piece that wobbles does not show again', () => {
  const c = new Cheers(); expect(c.look(status(0), 'override', 1)).toEqual([]); expect(c.look(status(3), 'override', 1.1)).toMatchObject([{ kind: 'score', side: 'red', points: 3, x: 0, y: 0 }]); for (let i = 0; i < 20; i++) expect(c.look(status(i % 2 ? 3 : 0), 'override', 1.2 + i / 10)).toEqual([]);
  for (let t = 4; t < 10; t += 0.1) c.look(status(0), 'override', t); expect(c.look(status(3), 'override', 10)).toHaveLength(1); // taken off for good, then scored again
});
test('a toggle shows in the colour it has now', () => { const c = new Cheers(); c.look(status(0), 'override', 1); expect(c.look(status(0, { toggles: { W: 'Y', S: 'Y', E: 'B', N: 'Y' } }), 'override', 1.1)).toMatchObject([{ kind: 'toggle', side: 'blue', x: TOGGLES.E.x }]); expect(c.look(status(0), 'override', 1.2)).toEqual([]); });
test('nothing shows before the start, or when another match begins', () => { const c = new Cheers(); c.look(status(0), 'override', 50); expect(c.look(status(9), 'override', 0)).toEqual([]); });
it.each(GAMES.map(g => g.id))('the menu match of %s can start, and points show on the field', async game => {
  for (let i = 0; i < 12; i++) expect(setupProblem(demoSetup(game)), `try ${i}`).toBeNull();
  const u = demoSetup(game); u.seed = 7; const s = new Session(await load(), { ...u, jitter: 0, entries: u.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, driver: 'none' as const, ai: 'extreme' as const })) }), pic = new Picture(s), c = new Cheers(), seen: Cheer[] = []; s.match.start();
  for (let k = 0; k < 4000 && seen.length < 3; k++) { s.tick(); if (k % 10 === 0) seen.push(...c.look(pic.status(1), game, s.sim.time, n => { const b = s.sim.bodyKind.indexOf(n); return b < 0 ? null : { x: s.sim.data.xpos[b * 3], y: s.sim.data.xpos[b * 3 + 1], z: s.sim.data.xpos[b * 3 + 2] }; })); }
  s.dispose(); expect(seen.length).toBeGreaterThan(0); for (const q of seen) { expect(q.points >= 0 && q.points < 60).toBe(true); expect(Math.max(Math.abs(q.x), Math.abs(q.y))).toBeLessThan(2); expect(q.z).toBeGreaterThan(0); expect(q.z).toBeLessThan(1.5); }
}, 60000);
