// Override, the game this simulator was made for. Its field, match, scoring and referee are in src/core; here they get the
// face every game has. `Sim` and `Session` do not go through it: a simulation without a game is Override.
import { COMPUTER_BOT } from '../core/teambots.ts';
import { Match } from '../core/match.ts';
import { DEFAULT_OBJECTS, buildModel } from '../core/model.ts';
import './override/through.ts';
import type { Game, GameMatch } from './game.ts';
import { friction, weight } from './numbers.ts';

export const OVERRIDE: Game = {
  id: 'override', name: 'Override', season: '2026-2027', about: 'Stack pins and cups on nine goals, turn the toggles at the walls and end the match in the Midfield.',
  manual: { version: '2.2', date: '', url: 'https://www.vexrobotics.com/v5rc-manual' },
  kinds: ['h2h', 'skills-driver', 'skills-auton', 'practice'], levels: ['easy', 'medium', 'hard', 'extreme'],
  timing: { h2h: { auton: 15, driver: 105 }, 'skills-auton': { auton: 60, driver: 0 }, 'skills-driver': { auton: 0, driver: 60 }, practice: { auton: 0, driver: 0 } },
  numbers: [weight('pinKg', 'Pin weight', DEFAULT_OBJECTS.pinKg, 20, 200, 'Worked out from CAD volume. Weigh one on a kitchen scale.'), weight('cupKg', 'Cup weight', DEFAULT_OBJECTS.cupKg, 20, 200, 'Worked out from CAD volume. Weigh one on a kitchen scale.'), ...friction('Tilt a cup with a pin on it until it slides.', 'cup'),
    { key: 'toggleDetent', label: 'Toggle stiffness', unit: 'N·m', per: 1, lo: 0.005, hi: 0.5, def: DEFAULT_OBJECTS.toggleDetent, how: 'Turning force needed to flip a toggle to its next side.' }],
  xml: buildModel, world: () => ({ pieces: [] }), match: (sim, kind) => new Match(sim, kind) as unknown as GameMatch,
  starts: [], blocked: () => null, startProblem: () => null, robots: [], bot: COMPUTER_BOT, steps: {},
};
