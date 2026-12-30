// The numbers about a field and its objects, the same way in every game, and which of them a run has changed.
import { DEFAULT_OBJECTS, type ObjectProps } from '../core/model.ts';
import { DEFAULT_ROBOT, type RobotConfig } from '../core/robot.ts';
import type { FieldNumber, Game } from './game.ts';

const TAN = 'Use the tangent of the angle.';
/** What it takes for one kind of plastic thing to slide on another, and on the tiles. */
export const friction = (plastic: string, thing: string): FieldNumber[] => [
  { key: 'plasticMu', label: 'Plastic friction', unit: '', per: 1, lo: 0.05, hi: 1, def: DEFAULT_OBJECTS.plasticMu, how: `${plastic} ${TAN}` },
  { key: 'tileMu', label: 'Tile friction', unit: '', per: 1, lo: 0.1, hi: 1.5, def: DEFAULT_OBJECTS.tileMu, how: `Tilt a tile with a ${thing} on it until it slides. ${TAN}` }];
export const weight = (key: FieldNumber['key'], label: string, def: number, lo: number, hi: number, how: string): FieldNumber => ({ key, label, unit: 'g', per: 1000, lo, hi, def, how });
export const numberOf = (o: ObjectProps, n: FieldNumber) => o[n.key] ?? n.def;
/** Whether something about the field differs from what everybody else has. Only what this game uses counts. */
export const ownField = (g: Game, o: ObjectProps) => g.numbers.some(n => Math.abs(numberOf(o, n) - n.def) > 1e-9);
/** Whether the errors of its sensors and motors differ from what everybody else has. */
export const ownErrors = (c: RobotConfig) => (Object.keys(DEFAULT_ROBOT.noise) as (keyof RobotConfig['noise'])[]).some(k => Math.abs(c.noise[k] - DEFAULT_ROBOT.noise[k]) > 1e-9);
/** The same robot with the usual errors. */
export const usualErrors = (c: RobotConfig): RobotConfig => (ownErrors(c) ? { ...c, noise: { ...DEFAULT_ROBOT.noise } } : c);
