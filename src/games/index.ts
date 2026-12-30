// The list of games. Importing this file also registers the mechanisms the games bring along, so anything that reads saved
// robots or builds a match has to import it.
import type { Game, GameId } from './game.ts';
import type { RobotConfig } from '../core/robot.ts';
import { STEPS } from './registry.ts';
import { OVERRIDE } from './override.ts';
import { HIGH_STAKES } from './highstakes/index.ts';
import { PUSH_BACK } from './pushback/index.ts';

/** In the order of the picker, newest first. */
export const GAMES: Game[] = [OVERRIDE, PUSH_BACK, HIGH_STAKES];
export const gameOf = (id: GameId | string | undefined): Game => GAMES.find(g => g.id === id) ?? OVERRIDE;
/** The robot the computer drives when nobody picks one for it. */
export const computerBot = (id: GameId | undefined): RobotConfig => { const g = gameOf(id); return g.bot ?? g.robots[0]; };
/** The id to save: nothing for Override, so that what earlier versions saved and what they can read stays the same. */
export const tagOf = (id: GameId): GameId | undefined => (id === 'override' ? undefined : id);
/** Whether something saved for one game can be used in another. */
export const fits = (x: { game?: GameId }, id: GameId) => (x.game ?? 'override') === id;
for (const g of GAMES) Object.assign(STEPS, g.steps);
