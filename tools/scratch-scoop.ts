// scratch: can P.scoop take a STANDING piece, and how long does it take vs P.grab?
import loadMujoco from '@mujoco/mujoco';
import '../src/games/index.ts';
import { Session } from '../src/core/session.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { Pilot } from '../src/core/pilot.ts';
import { THROUGH } from '../src/games/override/through.ts';
const mj: any = await (loadMujoco as any)();
const make = (id: string) => TEAM_BOTS.find(b => b.id === id)!.make();
for (const id of ['474g', '2498b']) for (const standing of [true, false]) {
  const c = make(id); const s = new Session(mj, { kind: 'practice', bare: true, entries: [{ config: c, alliance: 'red', x: 0, y: 0, heading: 90, driver: 'none' }] });
  const S = s.sim, r = S.robots[0], f = r.mechs.find(k => k.m.type === THROUGH)!.live as any; s.match.start(); r.setClaw(false); for (let i = 0; i < 30; i++) s.tick();
  const o = S.pins[5];
  // standing pin at x=-0.5 in front of... put it behind the robot's future path: robot at x=0 heading 90 (facing +y). Mouth is at the back (-y... heading 90 = facing +y, tail at -y). Put the piece at (0, -0.5) so backing over it means driving -y.
  S.place(o, standing ? [-0.55, 0.02, 0.0835] : [-0.55, 0.02, 0.042], standing ? [0, 0, 1] : [0, 1, 0]); S.refresh();
  const P = new Pilot(r, s.match as never, s.board); const t0 = P.time; const t = P.scoop('pin5', 1); let n = t.next(); let i = 0;
  for (; i < 1200 && !n.done; i++) { P.tick(); n = t.next(); s.tick(); }
  const p = S.state(o).p; console.log(id, standing ? 'standing' : 'lying', 'result', JSON.stringify(n), 'ticks', i, 'pos', p.map((v: number) => v.toFixed(3)).join(','), 'axis', S.state(o).axis.map((v: number) => v.toFixed(2)).join(','), 'passed', f.passed);
  s.dispose();
}