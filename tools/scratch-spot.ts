// scratch: find a spot where a standing piece's claw stance fails but the intake backing works, with blockers around.
import loadMujoco from '@mujoco/mujoco';
import '../src/games/index.ts';
import { Session } from '../src/core/session.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { Pilot } from '../src/core/pilot.ts';
const mj: any = await (loadMujoco as any)();
const c = TEAM_BOTS.find(b => b.id === '474g')!.make();
const s = new Session(mj, { kind: 'practice', bare: true, entries: [{ config: c, alliance: 'red', x: 0, y: 0, heading: 90, driver: 'none' }] });
const S = s.sim, r = S.robots[0]; s.match.start(); for (let i = 0; i < 30; i++) s.tick();
const P = new Pilot(r, s.match as never, s.board);
const put = (o: (typeof S.pins)[number], x: number, y: number) => { S.place(o, [x, y, 0.0835], [0, 0, 1]); };
const found: string[] = [];
const check = (tx: number, ty: number, desc: string) => {
  (s.board as unknown as { at: number }).at = -999; // the board cache is keyed on sim steps, which do not move here
  const u = { x: tx, y: ty, pin: 5, cup: null, z: 0.11, loader: null, id: 'pin5' };
  const st = P.stance(u, 0.235, ['pin5', 'pin5', 'cupnull'], 0.12); const b = P.behind(u);
  if ((!st || st.bad > 7) && b) found.push(`${desc} stance=${st ? st.bad.toFixed(1) : 'null'} behind yaw=${b.yaw.toFixed(2)} at ${b.x.toFixed(2)},${b.y.toFixed(2)}`);
};
// target alone at open spots, with 1-3 blockers at 0.11-0.16 around it
const angs = [0, 1.05, 2.1, 3.14, 4.2, 5.24];
for (const [tx, ty] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9], [0, -1.2], [-1.2, 0], [1.3, 0.4], [-0.5, 1.3]] as const) {
  for (let k = 1; k <= 3; k++) for (let a0 = 0; a0 < 6.28; a0 += 0.5) {
    put(S.pins[5], tx, ty);
    for (let j = 0; j < k; j++) put(S.pins[6 + j], tx + 0.13 * Math.cos(a0 + (j * 2.1)), ty + 0.13 * Math.sin(a0 + (j * 2.1)));
    check(tx, ty, `t=${tx},${ty} k=${k} a0=${a0.toFixed(1)}`);
  }
}
console.log(found.length, 'spots'); console.log(found.slice(0, 30).join('\n'));
s.dispose();