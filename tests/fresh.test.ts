// New visitors start fresh: one empty "New routine" per game, a neutral start, no recorded drives,
// only the default robot plus the published team robots, and no author routine. Saved data keeps
// everything it has, and offered/later add none of the author's routines.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_ROBOT } from '../src/core/robot.ts';
import { TEAM_BOTS } from '../src/core/teambots.ts';
import { GAMES } from '../src/games/index.ts';
import { MATCH_NEAR, MATCH_FAR, SKILLS_AUTON } from '../src/games/pushback/routines.ts';
import { HS_ROUTINES } from '../src/games/highstakes/routines.ts';
import { highScore, tankScore, driftScore, pairWest, pairSouth } from '../src/ui/high-score.ts';
import { skillsScore, driftSkillsScore } from '../src/ui/skills-score.ts';
import { defaults, makeSetup, myRobot, revive, sectionOf, setupProblem, standard, switchGame } from '../src/ui/store.ts';
import { readRoutines } from '../src/core/import.ts';
import author from '../examples/author-routines.json';

const round = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const authorNames = [highScore, tankScore, driftScore, pairWest, pairSouth, skillsScore, driftSkillsScore, MATCH_NEAR, MATCH_FAR, SKILLS_AUTON, ...HS_ROUTINES].map(r => r.name);

describe('new visitors start fresh', () => {
  it('Override: defaults have one empty routine, a neutral start, no drives, team robots only', () => {
    const s = defaults();
    expect(s.routines).toEqual([{ name: 'New routine', start: { x: -60, y: -6, heading: 90 }, steps: [] }]);
    expect(s.start).toEqual({ x: -60, y: -6, heading: 90 });
    expect(s.drives).toEqual([]);
    expect(s.robots.map(r => r.name)).toEqual(TEAM_BOTS.map(b => b.name));
    expect(s.routines.map(r => r.name).filter(n => authorNames.includes(n))).toEqual([]);
    expect(s.offered.filter(n => authorNames.includes(n))).toEqual([]);
    const u = makeSetup(s, null);
    expect(u.game ?? 'override').toBe('override'); expect(setupProblem(u)).toBeNull();
  });
  for (const g of GAMES) if (g.id !== 'override') it(`${g.name}: opens with one empty routine, neutral start, no drives, its own robots only`, () => {
    const s = sectionOf(g.id);
    expect(s.routines).toEqual([{ name: 'New routine', game: g.id, start: g.starts[0], steps: [] }]);
    expect(s.start).toEqual(g.starts[0]);
    expect(s.drives).toEqual([]);
    expect(s.robots.map(r => r.name)).toEqual(g.robots.map(r => r.name));
    expect(s.routines.map(r => r.name).filter(n => authorNames.includes(n))).toEqual([]);
  });
  it('switching games keeps each game fresh and the shelf round-trips unchanged', () => {
    const s = defaults(); myRobot(s).name = 'Mine for Override';
    const before = round({ robots: s.robots, routines: s.routines, start: s.start, kind: s.kind });
    for (const g of GAMES) if (g.id !== 'override') {
      switchGame(s, g.id);
      expect(s.game).toBe(g.id);
      expect(myRobot(s)).toEqual(standard(g.id));
      expect(s.routines).toEqual([{ name: 'New routine', game: g.id, start: g.starts[0], steps: [] }]);
      expect(s.robots.map(r => r.name)).toEqual(g.robots.map(r => r.name));
      expect(s.drives).toEqual([]);
    }
    switchGame(s, 'override');
    expect(round({ robots: s.robots, routines: s.routines, start: s.start, kind: s.kind })).toEqual(before);
    expect((makeSetup(s, null).game ?? 'override')).toBe('override');
    expect(setupProblem(makeSetup(s, null))).toBeNull();
  });
});

describe('saved data survives revive unchanged', () => {
  it('keeps every saved routine and robot, and adds none of its own', () => {
    const mine = { ...structuredClone(DEFAULT_ROBOT), name: 'My own robot' };
    const own = { name: 'Mine routine', start: { x: 1, y: 2, heading: 3 }, steps: [{ t: 'move', x: 4, y: 5, heading: 6 }] };
    const saved = { ...round(defaults()), robots: [mine], routines: [own], current: 1 };
    const got = revive(saved);
    expect(got.routines).toEqual([own]);
    expect(got.robots.map(r => r.name)).toEqual([mine.name]);
    expect(got.robot).toBe(0);
    expect(got.drives).toEqual([]);
    expect(got.routines.some(r => authorNames.includes(r.name))).toBe(false);
  });
  it('an untouched saved store comes back unchanged', () => {
    expect(revive(round(defaults()))).toEqual(defaults());
  });
});

describe('the author routines file', () => {
  it('imports and has every routine', () => {
    const got = readRoutines(JSON.stringify(author), 'Author routines', { x: -60, y: -6, heading: 90 });
    if (typeof got === 'string') throw new Error(`import failed: ${got}`);
    expect(got.from).toBe('a BSIM backup');
    expect(got.left).toEqual([]);
    expect(got.routines.map(r => r.name)).toEqual(['Preload on red goal', 'Three-piece stack', ...authorNames]);
  });
});

it('the page brings none of the author routines along: nothing in src uses the files they are in', () => {
  const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.ts')); expect(files.length).toBeGreaterThan(50);
  expect(files.filter(f => /from '[^']*\/(high-score|skills-score|routines)\.ts'/.test(readFileSync(`src/${f}`, 'utf8')))).toEqual([]);
});
