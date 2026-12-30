import loadMujoco from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { IN } from '../src/core/field.ts';
const mj: any = await (loadMujoco as any)();
const s = new Session(mj, { kind: 'h2h', seed: 1, skipAuton: true, entries: [{ config: TEAM_BOTS.find(b => b.id === '474g')!.make(), alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'none', ai: 'extreme' }] });
s.match.start(); s.match.loads.red.pins.length = 0; s.match.loads.red.cups.length = 0;
const b = s.brains[0] as any, P = b.pilot;
const i = s.sim.pins.findIndex(p => p.top === 'R'); s.sim.place(s.sim.pins[i], [-0.9, -0.9, 0.0835], [0, 0, 1]); s.sim.refresh();
b.avoid.set('grabpin' + i, { until: 1e9, n: 1 });
for (const u of s.board.read().units) if (u.pin !== i) b.avoid.set('grab' + u.id, { until: 1e9, n: 1 });
for (const u of s.board.read().empties) b.avoid.set('grab' + u.id, { until: 1e9, n: 1 });
let last = '';
for (let t = 0; t < 2000; t++) {
  s.tick(); const key = `${b.job?.id ?? ''}`;
  if (key !== last) { console.log(P.time.toFixed(2), key, '|', b.say, '| why:', P.why); last = key; }
  if (s.board.held(s.sim.robots[0]).pin === i) { console.log('HELD at', P.time.toFixed(2)); break; }
}
console.log('end done', JSON.stringify(b.done), 'held', JSON.stringify(s.board.held(s.sim.robots[0])));
s.dispose();
