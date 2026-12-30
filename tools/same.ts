// Fingerprint of seeded matches between computer robots. The same before and after a change means that nothing in the simulation changed.
//   npx tsx tools/same.ts <game> <seconds>
import { createHash } from 'node:crypto';
import loadMujoco from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { defaults, makeSetup, sectionOf } from '../src/ui/store.ts';
import { IN } from '../src/core/field.ts';
import type { GameId } from '../src/games/game.ts';
const mj: any = await (loadMujoco as any)(), id = (process.argv[2] ?? 'override') as GameId, T = +(process.argv[3] ?? 20);
for (const [level, seed] of [['medium', 7], ['extreme', 11]] as const) {
  const u = makeSetup({ ...defaults(), ...sectionOf(id), game: id, kind: 'h2h', quick: 'team', skipAuton: true, seed } as any, null), sum = createHash('sha256');
  const s = new Session(mj, { game: u.game, kind: u.kind, objects: u.objects, seed, fieldCentric: true, practice: 'driver', skipAuton: true, jitter: 0, entries: u.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, driver: 'none' as const, ai: level })) } as any);
  s.match.start(); const t0 = performance.now(); for (let i = 0; i < T * 100; i++) { s.tick(); if (i % 100 === 99) sum.update(new Float64Array(s.sim.data.qpos)).update(new Float64Array(s.sim.data.qvel)); }
  console.log(id, level, seed, sum.digest('hex').slice(0, 20), JSON.stringify(s.totals()), `${((performance.now() - t0) / T).toFixed(0)} ms/s`); s.dispose();
}
