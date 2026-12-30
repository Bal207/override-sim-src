// How many points each ready-made robot makes when the computer drives it alone on the field.
//   npx tsx tools/bots.ts <teambots.ts> <part> <parts> [seconds]
import loadMujoco from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';
import { aiProblem } from '../src/core/mechs.ts';
import { DEFAULT_ROBOT, problems } from '../src/core/robot.ts';
import { DEFAULT_OBJECTS } from '../src/core/model.ts';
import { STARTS, usualStart } from '../src/core/start.ts';
import { resolve } from 'node:path';
const mj: any = await (loadMujoco as any)(), [file, part, parts, sec] = [process.argv[2], +process.argv[3], +process.argv[4], +(process.argv[5] ?? 60)], { TEAM_BOTS } = await import(resolve(file)), all = [{ id: 'default', make: () => structuredClone(DEFAULT_ROBOT) }, ...TEAM_BOTS];
for (let i = part; i < all.length; i += parts) {
  const c = all[i].make(), bad = [...problems(c), aiProblem(c)].filter(Boolean), out: number[] = [];
  for (const seed of [3, 8]) { const st = usualStart({ start: STARTS[0], config: c, alliance: 'red' }, [], 'override'), s = new Session(mj, { kind: 'h2h', objects: { ...DEFAULT_OBJECTS }, seed, fieldCentric: true, practice: 'driver', skipAuton: true, entries: [{ config: c, alliance: 'red', x: st.x * IN, y: st.y * IN, heading: st.heading, driver: 'none', ai: 'extreme' }] } as any); s.match.start(); for (let k = 0; k < sec * 100; k++) s.tick(); out.push(s.totals().red); s.dispose(); }
  console.log(file.includes('before') || file.startsWith('src') ? 'now ' : 'new ', all[i].id.padEnd(22), out.join(' / '), bad.join('; '));
}
