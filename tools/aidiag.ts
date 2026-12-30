// What does the computer do with a robot? Logs say/job ids over a match.
//   npx tsx tools/aidiag.ts <robot> <level> [seed] [--auton]
import loadMujoco from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import type { Level } from '../src/core/ai.ts';
const mj: any = await (loadMujoco as any)();
const [id, level, seed, ...flags] = [process.argv[2] ?? '474g', (process.argv[3] ?? 'extreme') as Level, +(process.argv[4] ?? 3), ...process.argv.slice(5)];
const autonOnly = flags.includes('--auton'), make = (x: string) => (x === 'default' ? structuredClone(DEFAULT_ROBOT) : TEAM_BOTS.find(b => b.id === x)!.make());
const s = new Session(mj, { kind: 'h2h', seed, jitter: 0.002, poseJitter: { inches: 0.3, deg: 1 }, entries: [
  { config: make(id), alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'none', ai: level },
  { config: structuredClone(DEFAULT_ROBOT), alliance: 'blue', x: 60 * IN, y: 6 * IN, heading: 270, driver: 'none', ai: level }] });
s.match.start(); const b = s.brains[0] as any; let last = '', since = 0; const tally = new Map<string, number>();
for (let t = 0; t < 12600 && s.match.phase !== 'done'; t++) {
  if (s.match.phase === 'pause') s.match.resume(); s.tick();
  const say = b?.say ?? '', job = b?.job?.id ?? ''; const key = `${job}|${say}`;
  if (key !== last) { if (last) tally.set(last, (tally.get(last) ?? 0) + since); last = key; since = 0; } since += 0.01;
  if (autonOnly && s.match.phase !== 'auton') break;
}
tally.set(last, (tally.get(last) ?? 0) + since);
for (const [k, v] of [...tally].sort((a, b) => b[1] - a[1])) console.log(v.toFixed(1).padStart(6), 's', k);
console.log('done', JSON.stringify(b?.done), 'score', JSON.stringify(s.match.final?.score ?? s.match.score())); s.dispose();