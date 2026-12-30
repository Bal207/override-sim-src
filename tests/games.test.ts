// The games side by side: what is saved keeps loading, and every game keeps its own robots and routines.
import { describe, expect, it } from 'vitest';
import { GAMES, gameOf } from '../src/games/index.ts';
import { LEVELS } from '../src/core/ai.ts';
import { defaults, makeSetup, myRobot, revive, setupProblem, standard, switchGame } from '../src/ui/store.ts';
const round = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('games in the saved settings', () => {
  it('reads settings from before there were games as Override, unchanged', () => {
    const now = defaults(), old = round(now) as Partial<typeof now>; delete old.game; delete old.shelf; const s = revive(old); expect(s.game).toBe('override'); expect(s.shelf).toEqual({}); expect(s.robots).toEqual(revive(round(now)).robots); expect(s.routines).toEqual(revive(round(now)).routines);
    const u = makeSetup(s, null); expect(u.game ?? 'override').toBe('override'); expect(setupProblem(u)).toBeNull();
  });
  for (const g of GAMES) if (g.id !== 'override') it(`${g.name}: opens with its own robot, and both games keep what was set up`, () => {
    const s = defaults(); myRobot(s).name = 'Mine for Override'; const before = round({ robots: s.robots, routines: s.routines, start: s.start, kind: s.kind });
    switchGame(s, g.id); expect(s.game).toBe(g.id); expect(myRobot(s)).toEqual(standard(g.id)); expect(s.robots.every(r => r.name !== 'Mine for Override')).toBe(true); myRobot(s).name = `Mine for ${g.name}`; s.alliance = 'blue';
    const back = revive(round(s)); expect(back.game).toBe(g.id); expect(myRobot(back).name).toBe(`Mine for ${g.name}`); const u = makeSetup(back, null); expect(u.game).toBe(g.id); expect(setupProblem(u)).toBeNull();
    switchGame(back, 'override'); expect(round({ robots: back.robots, routines: back.routines, start: back.start, kind: back.kind })).toEqual(before); expect(makeSetup(back, null).game ?? 'override').toBe('override'); switchGame(back, g.id); expect(myRobot(back).name).toBe(`Mine for ${g.name}`);
  });
  it('Override offers every computer level there is', () => { expect(gameOf('override').levels).toEqual(LEVELS.map(l => l.id)); });
  it('a game this version does not know falls back to Override', () => { const s = revive({ ...round(defaults()), game: 'spin-up' }); expect(s.game).toBe('override'); expect(gameOf('override').name).toBe('Override'); });
});
