// What the core has to look up about games without loading them, so that nothing here imports a game.
import type { StepKind } from './game.ts';

/** Games whose field is mirrored from left to right. In the others the blue side is the red side turned by 180 degrees. */
export const MIRRORED: ReadonlySet<string> = new Set(['highstakes']);
/** Steps that only one game has, by `game:name`. Filled in by index.ts. */
export const STEPS: Record<string, StepKind> = {};
