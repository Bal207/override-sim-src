// AI-vs-AI benchmark: runs fixed matchups at each level and reports average score and match duration.
//   npx tsx tools/aibench.ts [robots] [level] [seeds] [--auton]
// robots: comma-separated team-bot ids (default 474g), or "default" for DEFAULT_ROBOT. --auton stops after autonomous.
import loadMujoco from '@mujoco/mujoco';
import { Session } from '../src/core/session.ts';
import { IN } from '../src/core/field.ts';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import type { Level } from '../src/core/ai.ts';
const mj: any = await (loadMujoco as any)();
const [robots, level, seeds, ...flags] = [process.argv[2] ?? '474g', (process.argv[3] ?? 'extreme') as Level, +(process.argv[4] ?? 3), ...process.argv.slice(5)];
const autonOnly = flags.includes('--auton'), make = (id: string) => (id === 'default' ? structuredClone(DEFAULT_ROBOT) : TEAM_BOTS.find(b => b.id === id)!.make());
const rows: string[] = [];
for (const id of robots.split(',')) for (const seed of Array.from({ length: seeds }, (_, i) => 3 + i * 5)) {
  const t0 = performance.now(); const s = new Session(mj, { kind: 'h2h', seed, jitter: 0.002, poseJitter: { inches: 0.3, deg: 1 }, entries: [
    { config: make(id), alliance: 'red', x: -60 * IN, y: -6 * IN, heading: 90, driver: 'none', ai: level },
    { config: structuredClone(DEFAULT_ROBOT), alliance: 'blue', x: 60 * IN, y: 6 * IN, heading: 270, driver: 'none', ai: level }] });
  s.match.start(); let ticks = 0;
  for (; ticks < 12600 && s.match.phase !== 'done'; ticks++) { if (s.match.phase === 'pause') s.match.resume(); s.tick(); if (autonOnly && s.match.phase !== 'auton') break; }
  const sc = s.match.final?.score ?? s.match.score(), wall = ((performance.now() - t0) / 1000).toFixed(1);
  rows.push(`${id.padEnd(10)} ${level.padEnd(7)} seed ${String(seed).padEnd(3)} red ${String(sc.red).padStart(3)} blue ${String(sc.blue).padStart(3)} awp ${s.match.awp.red ? 'R' : s.match.awp.blue ? 'B' : '-'} ${String(ticks / 100).padStart(5)}s sim ${wall}s wall`);
  s.dispose();
}
console.log(rows.join('\n'));
const nums = rows.map(r => +r.match(/red +(\d+)/)![1]); console.log(`avg red ${(nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1)} over ${nums.length} matches`);