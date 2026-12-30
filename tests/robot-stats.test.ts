import { describe, expect, it } from 'vitest';
import { DEFAULT_ROBOT, type RobotConfig } from '../src/core/robot.ts';
import { PRESETS } from './mech-robots.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { GAMES } from '../src/games/index.ts';
import { standard } from '../src/ui/store.ts';
import { robotStats, robotTags, statScale, type RobotStats } from '../src/ui/robot-stats.ts';

const builds: { name: string; config: RobotConfig }[] = [
  ...PRESETS.map(p => ({ name: p.name, config: p.make() })),
  ...TEAM_BOTS.map(b => ({ name: b.name, config: b.make() })),
  ...GAMES.flatMap(g => g.robots.map(r => ({ name: `${g.name}: ${r.name}`, config: r }))),
  ...GAMES.map(g => ({ name: `${g.name}: standard`, config: standard(g.id) })),
];

describe('robot stats', () => {
  it('matches the X-drive speed and turn rate worked out by hand', () => {
    const s = robotStats(DEFAULT_ROBOT);
    const shaft = 600 * 1.1 * 0.5 * Math.PI / 30; // 600 rpm motor, 1.1 free speed, 1:2 gearing, rad/s
    const rim = shaft * ((3.25 * 0.0254) / 2); // metres per second at the wheel rim
    const speed = rim / Math.SQRT1_2 / 0.0254 / 12; // X-drive wheels roll 45 degrees to forward; in/s then ft/s
    const lever = Math.SQRT1_2 * ((5.125 + 4.55) * 0.0254); // distance from the centre to a wheel's rolling line
    const turn = (rim / lever) * 180 / Math.PI;
    expect(s.speed).toBeCloseTo(speed, 9);
    expect(s.turn).toBeCloseTo(turn, 9);
    expect(s.lift).not.toBeNull();
  });
  it.each(builds)('gives finite, non-negative numbers for $name', ({ config }) => {
    for (const v of Object.values(robotStats(config))) if (v !== null) { expect(Number.isFinite(v), 'finite').toBe(true); expect(v, 'non-negative').toBeGreaterThanOrEqual(0); }
    if (config.lift.type === 'none') expect(robotStats(config).lift).toBeNull();
    else if (config.lift.motors.length) expect(robotStats(config).lift).toBeGreaterThan(0);
  });
});

describe('robot tags', () => {
  it('names the default X-drive claw robot', () => {
    expect(robotTags(DEFAULT_ROBOT)).toEqual(['X-drive', 'Cascade', 'Claw', 'Toggle roller']);
  });
  it.each(builds)('gives 2 to 4 short, distinct labels for $name', ({ config }) => {
    const tags = robotTags(config);
    expect(tags.length).toBeGreaterThanOrEqual(2); expect(tags.length).toBeLessThanOrEqual(4);
    expect(new Set(tags).size).toBe(tags.length);
    for (const t of tags) { expect(typeof t).toBe('string'); expect(t.length).toBeGreaterThan(0); expect(t.length).toBeLessThanOrEqual(24); }
    expect(tags[0].length).toBeGreaterThan(0);
  });
  it('handles robots with no lift and game mechanisms', () => {
    for (const g of GAMES) for (const r of g.robots) if (r.lift.type === 'none') expect(robotTags(r)).toContain('No lift');
    const pb = GAMES.find(g => g.id === 'pushback')!.robots[0], hs = GAMES.find(g => g.id === 'highstakes')!.robots[0];
    expect(robotTags(pb)).toContain('Tank'); expect(robotTags(pb)).toContain('Conveyor');
    expect(robotTags(hs)).toContain('Tank'); expect(robotTags(hs)).toContain('Ring intake');
  });
});

describe('robot stat bars', () => {
  const list: RobotStats[] = [{ speed: 4, turn: 200, lift: 2 }, { speed: 2, turn: 100, lift: 4 }, { speed: 1, turn: 50, lift: null }];
  it('scales each bar from 0.08 to 1, with the best at 1', () => {
    const scale = statScale(list), bars = list.map(scale);
    expect(bars[0]).toEqual({ speed: 1, turn: 1, lift: 1 });
    expect(bars[1]).toEqual({ speed: 0.5, turn: 0.5, lift: 0.5 });
    expect(bars[2]).toEqual({ speed: 0.25, turn: 0.25, lift: 0 });
  });
  it('keeps every bar finite and inside its range for all robots', () => {
    const stats = builds.map(b => robotStats(b.config)), scale = statScale(stats), bars = stats.map(scale);
    for (const b of bars) {
      expect(Number.isFinite(b.speed)).toBe(true); expect(Number.isFinite(b.turn)).toBe(true); expect(Number.isFinite(b.lift)).toBe(true);
      expect(b.speed).toBeGreaterThanOrEqual(0.08); expect(b.speed).toBeLessThanOrEqual(1);
      expect(b.turn).toBeGreaterThanOrEqual(0.08); expect(b.turn).toBeLessThanOrEqual(1);
      expect(b.lift === 0 || (b.lift >= 0.08 && b.lift <= 1)).toBe(true);
    }
    const bestSpeed = Math.max(...stats.map(s => s.speed)), bestTurn = Math.max(...stats.map(s => s.turn)), lifts = stats.flatMap(s => (s.lift === null ? [] : [s.lift])), bestLift = Math.min(...lifts);
    for (const [i, s] of stats.entries()) { if (s.speed === bestSpeed && bestSpeed > 0) expect(bars[i].speed).toBe(1); if (s.turn === bestTurn && bestTurn > 0) expect(bars[i].turn).toBe(1); if (s.lift === null) expect(bars[i].lift).toBe(0); else if (s.lift === bestLift) expect(bars[i].lift).toBe(1); }
  });
  it('never divides by zero on an empty or all-zero list', () => {
    for (const scale of [statScale([]), statScale([{ speed: 0, turn: 0, lift: null }])]) {
      const b = scale({ speed: 0, turn: 0, lift: null }); expect(b).toEqual({ speed: 0.08, turn: 0.08, lift: 0 });
    }
  });
});
