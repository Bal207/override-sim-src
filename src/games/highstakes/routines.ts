// Ready-made routines for High Stakes, written for red. Inches and compass degrees.
import type { Routine, Step } from '../../core/routine.ts';

const g = (act: string, set: Record<string, number | string>, note?: string): Step => ({ t: 'game', act: `highstakes:${act}`, set, ...(note ? { note } : {}) });
const goal = (x: number, y: number, note?: string, speed = 80) => g('goal', { x, y, speed }, note), ring = (x: number, y: number, note?: string, n = 1, speed = 90) => g('ring', { x, y, n, speed }, note), drop = (inches: number, note?: string) => g('drop', { inches }, note), corner = (side: string, note?: string, speed = 100) => g('corner', { side, speed }, note), ladder = (side: string, level: number, note?: string, speed = 90) => g('ladder', { side, level, speed }, note), stake = (which: string, note?: string, speed = 90) => g('stake', { stake: which, speed }, note);
const hooks = (v: number): Step => ({ t: 'mech', id: 1, act: 'run', v });

/** Fifteen seconds of autonomous: straight to the ladder and up to the top with time to spare. For a robot that climbs to level 3. */
export const AUTO_CLIMB: Routine = { name: 'Auto climb', game: 'highstakes', start: { x: -61, y: 24, heading: 270 }, steps: [
  ladder('own-near', 3, 'Straight to the ladder: level 3 before autonomous ends', 100),
] };
/** Alone: three own rings on two goals of its own side, off the line, ends at the ladder. */
export const WIN_POINT: Routine = { name: 'Solo win point', game: 'highstakes', start: { x: -61, y: 24, heading: 270 }, steps: [
  goal(-23, 23.5, 'First goal, for the preload'), hooks(100), drop(4), ring(-47.1, 0, 'Blue lies below red here. The hooks throw blue out', 2), goal(-23, -23.5, 'Second goal'), ring(-23.6, -47.1, 'Third ring'), ladder('own-near', 0, 'Touches the ladder until the end'),
] };
/** For a robot with a doinker: takes the goal on the Autonomous Line before the opponents do. */
export const GOAL_RUSH: Routine = { name: 'Goal rush', game: 'highstakes', start: { x: -61, y: -35.8, heading: 90 }, steps: [
  { t: 'move', x: -17, y: -35.8, note: 'Between its own goal and the rings' },
  g('rush', { x: 0, y: -47.1, inches: 8, speed: 100 }, 'The goal on the line, before the opponents get there'), goal(-8, -45, 'Clamps it, for the preload'), hooks(100), ring(-23.6, -47.1, 'Second ring'), drop(3), { t: 'move', x: -36, y: -33, note: 'Around its own goal' }, ring(-47.1, 0, 'Third ring. Blue lies below red here, and the hooks throw blue out', 2), goal(-21, -18.5, 'Its own goal'), ladder('own-near', 0, 'Touches the ladder until the end'),
] };
/** Sixty seconds: a goal into every corner, then up the ladder. For a robot that climbs to level 3. */
export const SKILLS: Routine = { name: 'Skills run', game: 'highstakes', start: { x: -61, y: 24, heading: 270 }, steps: [
  stake('own', 'The preload on the red wall stake'), goal(-47.1, 23.6, 'First goal'), hooks(100), ring(-23.6, 23.6), ring(-23.6, 47.1), ring(-47.1, 47.1), ring(-47.1, 58.9), ring(-58.9, 47.1), corner('own-far'),
  goal(-47.1, -23.6, 'Second goal'), ring(-23.6, -23.6), ring(-23.6, -47.1), ring(-47.1, -47.1), ring(-47.1, -58.9), ring(-58.9, -47.1), corner('own-near'),
  ring(0, -58.9), stake('near', 'This ring goes on the neutral stake'), ring(23.6, -47.1), ring(23.6, -23.6), goal(47.1, 0, 'Third goal, two rings are on the hooks'), ring(23.6, 23.6), ring(23.6, 47.1), ring(47.1, 47.1), corner('other-far'),
  ladder('other-far', 3),
] };
/** The same field for a robot that only hangs on the lowest rung: wall stakes instead of the long climb. */
export const SKILLS_STAKES: Routine = { name: 'Skills run with wall stakes', game: 'highstakes', start: { x: -61, y: 24, heading: 270 }, steps: [
  ...SKILLS.steps.slice(0, -1), ring(0, 58.9), stake('far', 'The other neutral stake'), ladder('other-far', 1),
] };
export const HS_ROUTINES: Routine[] = [WIN_POINT, GOAL_RUSH, SKILLS_STAKES, SKILLS, AUTO_CLIMB];
