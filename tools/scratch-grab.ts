// scratch: P.grab on a standing unit vs P.scoop, same setup, timing each.
import loadMujoco from '@mujoco/mujoco';
import '../src/games/index.ts';
import { Session } from '../src/core/session.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { Pilot } from '../src/core/pilot.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
const mj: any = await (loadMujoco as any)();
const make = (id: string) => (id === 'default' ? structuredClone(DEFAULT_ROBOT) : TEAM_BOTS.find(b => b.id === id)!.make());
for (const id of ['474g', 'default']) for (const kind of ['pin', 'cup'] as const) {
  const c = make(id); const s = new Session(mj, { kind: 'practice', bare: true, entries: [{ config: c, alliance: 'red', x: 0, y: 0, heading: 90, driver: 'none' }] });
  const S = s.sim, r = S.robots[0]; s.match.start(); r.setClaw(false); for (let i = 0; i < 30; i++) s.tick();
  const o = kind === 'pin' ? S.pins[5] : S.cups[3];
  if (kind === 'cup') { S.place(S.cups[3], [-0.55, 0.02, 0.0835], [0, 0, 1]); S.place(S.pins[5], [-0.55, 0.02, 0.166], [0, 0, 1]); } else S.place(o, [-0.55, 0.02, 0.0835], [0, 0, 1]);
  S.refresh(); const P = new Pilot(r, s.match as never, s.board); P.style = { speed: 1, sloppy: 0, dwell: 0 };
  const b = s.board.read(); const u = b.units.find(q => q.pin === 5); if (!u) { console.log(id, kind, 'no unit'); s.dispose(); continue; }
  const t0 = P.time; const t = P.grab(u); let n = t.next(); let i = 0;
  for (; i < 1200 && !n.done; i++) { P.tick(); n = t.next(); s.tick(); }
  console.log(id, kind, 'grab', JSON.stringify(n), 'ticks', i, 'why', P.why, 'held', JSON.stringify(s.board.held(r)));
  s.dispose();
}