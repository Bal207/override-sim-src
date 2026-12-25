import { expect, it } from 'vitest';
import load from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { IN } from '../src/core/field.ts';
import { sample } from '../src/ui/store.ts';
it('picks a cup and pin off the floor and stacks them on the preload within 15 seconds', async () => {
  const mj = await load(), rt = sample.find(r => r.name === 'Three-piece stack')!, out: string[] = [];
  for (let seed = 1; seed <= 5; seed++) {
    const s = new Session(mj, { kind: 'h2h', seed, jitter: 0.002, poseJitter: { inches: 0.25, deg: 1 }, entries: [{ config: DEFAULT_ROBOT, alliance: 'red', x: rt.start.x * IN, y: rt.start.y * IN, heading: rt.start.heading, routine: rt, driver: 'none' }] });
    s.match.start(); let end = 0; while (s.match.phase === 'auton') { s.tick(); if (!end && s.runners[0]?.done) end = s.runners[0].time; }
    const sc = s.match.score(true), g = sc.goals[1]; out.push(`${g.pins.length} pins ${g.cups.length} cups red ${sc.red} blue ${sc.blue} at ${end.toFixed(1)}s ${s.match.violations.map(v => v.rule)}`); s.dispose();
  }
  console.log(out.join('\n')); expect(out.filter(o => o.startsWith('2 pins 1 cups')).length).toBeGreaterThanOrEqual(4);
});
