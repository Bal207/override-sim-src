// The Push Back robots that teams really ran in 2025-26, as data: the way a block takes, what turns where, and how each scores.
// Where it is known from: 1010G's published parts list (six 11 W motors at 450 rpm on 3.25 in. wheels, two 11 W motors on the
// conveyor, pistons for the loader, the wing and the center goal), the comparison videos "What Is The Best Type Of Robot For VEX
// Push Back?" (C bot, S bot, basket bot, Ruiguan; at the end of the season lever bot, S bot, Ruiguan), VEX Forum threads, and
// a team's notebook. Dimensions are ESTIMATES made to fit 18 in. and the heights of the goals; no team published drawings.
import { Track, type Corner } from './track.ts';

/** Every one of these robots has the same frame. Half its length; the back is at -HALF_LONG. */ export const LONG_IN = 14, WIDE_IN = 14.25, FRONT = (LONG_IN * 0.0254) / 2, BACK = -FRONT;
/** How far the intake stands ahead of the frame. */ export const AHEAD = 0.066;
/** Heights of a block's middle in the goals, a little over where it lies. */ export const HIGH = 0.382, /** the same for the S bot and the Ruiguan, where fewest blocks wedged in tests */ HIGH_S = 0.385, HIGH_R = 0.38, MIDDLE = 0.266, LOW = 0.0595, /** a robot that scores in front stands level against a goal, one that backs in leans a little */ TOP = 0.386;
export interface Roller { /** place along the line, and the side of it it is on: 1 is to the left of the way a block goes */ s: number; side: 1 | -1; r: number; motor: 0 | 1; look?: 'flex' | 'bands' }
export interface Design {
  id: string; name: string; about: string; /** blocks it holds well, measured */ cap: number; /** blocks a second into a long, the upper and the lower center goal, measured with five to seven inside */ rate: [number, number, number];
  /** From the floor in front to the way out into a long goal. */ line: Track; /** The way out to the upper center goal: where it leaves the line, and the rest of the way. */ upper?: { from: number; line: Track };
  /** the end of the robot that meets a long goal and the upper one */ out: 'front' | 'back';
  /** where the second motor takes over, and where the first block stops when they are stored */ split: number; stop: number;
  /** how fast rubber runs, metres per radian of each motor, and how hard it grips one block: at the intake, stored, at the way out, N */ gear: [number, number]; grip: [number, number, number]; cartridge: [100 | 200 | 600, 100 | 200 | 600];
  rollers: Roller[]; hood: boolean; /** the arm that pushes all blocks out at once: where it turns, its length, and how far below level it rests, radians */ lever?: { x: number; z: number; long: number; rest: number };
  /** A bin instead of a line of blocks: they are dropped in at the end of `line` and taken out along the other three. */ bin?: { x0: number; x1: number; y: number; z0: number; z1: number; long: Track; upper: Track; lower: Track };
}
const MOUTH: Corner = [FRONT + 0.077, 0.045];
const sLine = new Track([MOUTH, [0.15, 0.0465, 0.05], [-0.132, 0.118, 0.052], [-0.132, 0.265, 0.069], [0.1345, 0.265, 0.0592], [0.1345, HIGH_S, 0.0592], [BACK, HIGH_S]]);
const near = (t: Track, x: number, z: number) => t.find(x, z).s;
/** Rollers on both sides along a stretch of a line. */
const along = (from: number, to: number, every: number, r: number, motor: 0 | 1, sides: (1 | -1)[], look?: Roller['look']): Roller[] => { const out: Roller[] = []; for (let s = from; s <= to + 1e-6; s += every) for (const side of sides) out.push({ s, side, r, motor, look }); return out; };
export const S_BOT: Design = {
  id: 'sbot', name: 'S bot', cap: 9, rate: [7, 2.5, 1.9], out: 'back', hood: true,
  about: 'Stores blocks along an S and pushes them out at the back into a long goal. A door at the back lets them into the upper center goal. Backwards, they go into the lower one.',
  line: sLine, upper: { from: near(sLine, -0.113, 0.253), line: new Track([[-0.113, 0.258], [-0.135, MIDDLE], [BACK, MIDDLE]]) }, split: near(sLine, -0.113, 0.253), stop: sLine.length - 0.054,
  gear: [0.022, 0.024], grip: [9, 1.6, 5], cartridge: [600, 600],
  rollers: [{ s: 0.03, side: -1, r: 0.0254, motor: 0 }, { s: 0.14, side: -1, r: 0.0206, motor: 0 }, { s: 0.23, side: -1, r: 0.0206, motor: 0 }, { s: near(sLine, -0.06, 0.12), side: -1, r: 0.0206, motor: 0 }, { s: near(sLine, -0.132, 0.19), side: -1, r: 0.03, motor: 0 }, { s: near(sLine, 0.01, 0.265), side: 1, r: 0.0206, motor: 1 }, { s: near(sLine, 0.1345, 0.325), side: 1, r: 0.0206, motor: 1 }, { s: near(sLine, 0.01, HIGH_S), side: -1, r: 0.0155, motor: 1, look: 'bands' }, { s: near(sLine, -0.1, HIGH_S), side: 1, r: 0.0206, motor: 1 }],
};
const ramp = new Track([MOUTH, [0.142, 0.0465, 0.05], [-0.098, HIGH_R, 0.06], [BACK, HIGH_R]]);
export const RUIGUAN: Design = {
  id: 'ruiguan', name: 'Ruiguan', cap: 6, rate: [12, 2.3, 2.8], out: 'back', hood: false,
  about: 'After 9123X, Shanghai RuiGuan: one straight ramp from the intake at the front to a long goal at the back, so it never turns between a loader and a goal. Scores fastest, holds least. A flap half way up lets blocks into the upper center goal. Backwards, they go into the lower one.',
  line: ramp, upper: { from: near(ramp, -0.0137, 0.266), line: new Track([[-0.0137, MIDDLE], [BACK, MIDDLE]]) }, split: near(ramp, -0.0137, 0.266), stop: ramp.length - 0.05,
  gear: [0.028, 0.03], grip: [9, 1.8, 5.5], cartridge: [600, 600],
  rollers: [{ s: 0.03, side: -1, r: 0.0254, motor: 0 }, ...along(0.17, 0.42, 0.055, 0.0206, 0, [-1]), { s: near(ramp, -0.06, 0.335), side: 1, r: 0.0206, motor: 1 }, { s: near(ramp, -0.105, HIGH_R), side: -1, r: 0.0155, motor: 1, look: 'bands' }, { s: ramp.length - 0.022, side: -1, r: 0.0155, motor: 1, look: 'bands' }],
};
const arc = new Track([MOUTH, [-0.13, 0.0465, 0.13], [-0.13, TOP, 0.15], [FRONT + AHEAD, TOP]]);
export const C_BOT: Design = {
  id: 'cbot', name: 'C bot', cap: 9, rate: [6.5, 0, 1.8], out: 'front', hood: false,
  about: 'After 295Y: one big arc, so blocks leave at the top on the side where they came in. Quick, but it has to turn round between a loader and a long goal. It cannot reach the upper center goal. Backwards, blocks go into the lower one.',
  line: arc, split: near(arc, -0.13, 0.215), stop: arc.length - 0.054, gear: [0.024, 0.026], grip: [9, 1.6, 5], cartridge: [600, 600],
  rollers: [{ s: 0.03, side: -1, r: 0.0254, motor: 0 }, ...along(0.14, 0.32, 0.09, 0.0206, 0, [-1]), { s: near(arc, -0.13, 0.215), side: -1, r: 0.0254, motor: 0 }, ...along(near(arc, -0.04, HIGH), arc.length - 0.12, 0.09, 0.0206, 1, [-1]), { s: arc.length - 0.03, side: -1, r: 0.0155, motor: 1, look: 'bands' }],
};
/** Radius and pivot of the lever: stored blocks lie on the round part of the line, which has its middle there. */ const ARM_R = 0.2545;
const scoop = new Track([MOUTH, [0.09, 0.0465, 0.05], [0.09, HIGH, ARM_R], [BACK, HIGH]]);
export const LEVER_BOT: Design = {
  id: 'lever', name: 'Lever bot', cap: 6, rate: [5, 0, 1.8], out: 'back', hood: true,
  about: 'Rollers push blocks up a round scoop. A lever then pushes all of them out at the back into a long goal in one stroke. For the lower center goal they slide back out of the intake.',
  line: scoop, split: near(scoop, 0.09, 0.13), stop: scoop.length - 0.05, gear: [0.024, ARM_R], grip: [9, 3, 5], cartridge: [600, 100],
  rollers: [{ s: 0.03, side: -1, r: 0.0254, motor: 0 }, { s: 0.14, side: -1, r: 0.0206, motor: 0 }, { s: 0.2, side: -1, r: 0.0206, motor: 0 }], lever: { x: 0.09 - ARM_R, z: HIGH - ARM_R, long: 0.228, rest: -0.35 },
};
const COL = 0.078, column = new Track([MOUTH, [COL, 0.0465, 0.05], [COL, 0.436, 0.045], [-0.03, 0.436]]), throat: Corner = [-0.05, 0.085];
export const SNAIL: Design = {
  id: 'snail', name: 'Snail', cap: 10, rate: [4, 2.5, 2.7], out: 'front', hood: false,
  about: 'Rollers lift blocks into a basket at the back, which holds the most, and push them out in front at the height of any goal, so it never turns round. Blocks lie loose: their order is lost, and they can jam.',
  line: column, split: near(column, COL, 0.33), stop: column.length, gear: [0.022, 0.022], grip: [9, 3, 5], cartridge: [600, 600],
  rollers: [{ s: 0.03, side: -1, r: 0.0254, motor: 0 }, ...along(near(column, COL, 0.13), near(column, COL, 0.3), 0.06, 0.0206, 0, [-1]), { s: near(column, COL, 0.4), side: -1, r: 0.0206, motor: 1 }, { s: near(column, 0.0, 0.436), side: -1, r: 0.0155, motor: 1, look: 'bands' }],
  bin: { x0: BACK + 0.004, x1: COL - 0.0455, y: 0.0925, z0: 0.034, z1: 0.42, long: new Track([throat, [COL, 0.08, 0.045], [COL, TOP, 0.045], [FRONT + AHEAD, TOP]]), upper: new Track([throat, [COL, 0.08, 0.045], [COL, MIDDLE + 0.005, 0.045], [FRONT + AHEAD, MIDDLE + 0.005]]), lower: new Track([throat, [0.05, 0.064, 0.05], [FRONT + 0.077, 0.0625]]) },
};
export const DESIGNS: Design[] = [S_BOT, RUIGUAN, LEVER_BOT, C_BOT, SNAIL];
/** Whether it can score in the upper center goal. */ export const upperToo = (d: Design) => !!d.upper || !!d.bin;
export const designOf = (type: string) => DESIGNS.find(d => `pushback:${d.id}` === type) ?? null;
