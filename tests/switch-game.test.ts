// Opening another game: what is saved for each, and which answers of the simulation still count. switch-browser.test.ts does it in a real browser.
import { expect, it } from 'vitest';
import { GAMES, fits, gameOf } from '../src/games/index.ts';
import { defaults, makeSetup, revive, setupProblem, switchGame } from '../src/ui/store.ts';
import { current } from '../src/worker/turn.ts';

it('only answers of the match that was asked for last count', () => { expect(current({ run: 4 }, 4)).toBe(true); expect(current({ run: 3 }, 4)).toBe(false); expect(current({}, 4)).toBe(true); });
it('every way from one game to another keeps robots, routines and matches apart', () => {
  const s = defaults(), ids = GAMES.map(g => g.id);
  for (const a of ids) for (const b of ids) if (a !== b) for (const id of [a, b, a]) {
    switchGame(s, id); const g = gameOf(id); expect(s.game).toBe(id); expect(s.robots.every(r => fits(r, id))).toBe(true); expect(s.routines.every(r => fits(r, id))).toBe(true); expect(s.shelf[id]).toBeUndefined();
    for (const kind of g.kinds) { const setup = makeSetup({ ...s, kind, quick: kind === 'h2h' && g.levels.length ? 'team' : '' }, null); expect(setup.game ?? 'override').toBe(id); expect(setupProblem(setup), `${id} ${kind}`).toBeFalsy(); }
    expect(revive(JSON.parse(JSON.stringify(s))).game).toBe(id);
  }
});
