// Cost of a 2 v 2 with four computer robots, ms of work per simulated second.
import loadMujoco from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { defaults, makeSetup, sectionOf } from '../src/ui/store.ts';
import { GAMES } from '../src/games/index.ts';
import { IN } from '../src/core/field.ts';
import { Picture } from '../src/worker/picture.ts';
const mj: any = await (loadMujoco as any)();
const only = process.argv[2], T = +(process.argv[3] ?? 6);
for (const g of GAMES) { if (only && g.id !== only) continue; const u = makeSetup({ ...defaults(), ...sectionOf(g.id), game: g.id, kind: 'h2h', quick: 'team', skipAuton: true, seed: 7 } as any, null);
  const s = new Session(mj, { game: u.game, kind: u.kind, objects: u.objects, seed: 7, fieldCentric: true, practice: 'driver', skipAuton: true, jitter: 0, entries: u.robots.map(r => ({ config: r.config, alliance: r.alliance, x: r.start.x * IN, y: r.start.y * IN, heading: r.start.heading, driver: 'none' as const, ai: 'medium' as const })) } as any);
  const pic = new Picture(s); s.match.start(); let phys = 0; const step = mj.mj_step; let hooked = false; try { mj.mj_step = (...a: any[]) => { const t = performance.now(); step.apply(mj, a); phys += performance.now() - t; }; hooked = true; } catch { /* cannot be watched */ }
  const t0 = performance.now(); let st = 0; for (let i = 0; i < T * 100; i++) { s.tick(); if (i % 2 === 0) { const t = performance.now(); pic.status(1); pic.frame(); st += performance.now() - t; } } const all = performance.now() - t0; if (hooked) mj.mj_step = step;
  console.log(g.id, 'all', (all / T).toFixed(0), 'ms/s; mj_step', (phys / T).toFixed(0), '; status+picture', (st / T).toFixed(0), '; rest', ((all - phys - st) / T).toFixed(0), '; ncon', s.sim.data.ncon, 'nv', s.sim.model.nv); s.dispose(); }
