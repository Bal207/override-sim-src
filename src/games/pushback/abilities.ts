// What a Push Back robot can do and how it is told to, the same for every design: for routines, computer players and tests.
import { mechsOf } from '../../core/mechs.ts';
import type { RobotConfig } from '../../core/robot.ts';
import type { RobotSim } from '../../core/sim.ts';
import { designOf, upperToo } from './bots/designs.ts';
import { ConveyorLive } from './bots/conveyor.ts';
import { TONGUE, WING, WING_AT } from './bots/extras.ts';
import { TOWER } from './tower.ts';

export type GoalKind = 'long' | 'upper' | 'lower';
export interface Way { goal: GoalKind; /** drives up nose first, else backs up */ front: boolean; /** metres from that end of the outline to the end of the goal when it stands against it */ off: number; /** which held block leaves first: the one taken in first or last */ order: 'first' | 'last'; /** blocks a second */ rate: number; /** put the match loader tongue down before driving up: folded up it stands in the way out */ tongue?: boolean }
export interface Abilities {
  /** blocks it holds well */ cap: number; load: { front: boolean; /** metres from the end of the outline to the tube of a loader when it stands against it */ gap: number; /** needs the match loader tongue down */ tongue: boolean };
  score: Way[]; /** the end that goes over the barrier first */ park: 'front' | 'back' | 'none';
  /** The descore arm: 1 is on the left. How far its finger is beside the robot's middle, and ahead of it, metres. */ wing: { side: 1 | -1; across: number; along: number } | null;
}
export interface Control {
  /** Bodies it holds, the one that would leave first at a long goal first. */ loaded(): number[]; intake(on: boolean): void; score(goal: GoalKind): void; eject(): void; stop(): void; tongue(down: boolean): void; wing(down: boolean): void; /** ready for driving over the barrier: the tongue up, and the wing down, because the robot tilts there and is over 22 in. tall with it up <SG3> */ park(up: boolean): void;
}
export function abilities(c: RobotConfig): Abilities | null {
  const l = mechsOf(c), has = (t: string) => l.some(m => m.type === t), d = l.map(m => designOf(m.type)).find(q => q);
  if (has(TOWER)) return { cap: 5, load: { front: true, gap: 0, tongue: false }, score: [{ goal: 'long', front: false, off: 0.003, order: 'first', rate: 4 }, { goal: 'upper', front: false, off: 0.003, order: 'first', rate: 3 }, { goal: 'lower', front: true, off: 0.056, order: 'last', rate: 2 }], park: 'back', wing: null };
  if (!d) return null; const front = d.out === 'front';
  return { cap: d.cap, load: { front: true, gap: 0.066, tongue: true }, score: [{ goal: 'long', front, off: front ? 0.066 : 0, order: 'first', rate: d.rate[0] }, ...(upperToo(d) ? [{ goal: 'upper' as const, front, off: front ? 0.066 : 0, order: d.bin ? 'first' as const : 'last' as const, rate: d.rate[1], ...(d.bin ? { tongue: true } : {}) }] : []), { goal: 'lower', front: true, off: 0.012, order: d.bin ? 'first' : 'last', rate: d.rate[2] }], park: 'back', wing: has(WING) ? { side: 1, across: (c.frame.widthIn * 0.0254) / 2 + WING_AT.side, along: WING_AT.x - WING_AT.long } : null };
}
export function control(r: RobotSim): Control | null {
  const air = (t: string, on: boolean) => { const m = r.mechs.find(k => k.m.type === t); if (m) r.adi[m.m.adi] = on; }, extra = { tongue: (on: boolean) => air(TONGUE, on), wing: (on: boolean) => air(WING, on) };
  const old = r.mechs.find(k => k.m.type === TOWER)?.live; if (old) return { loaded: () => old.loaded(), intake: on => old.act('run', on ? 100 : 0), score: g => { if (g === 'lower') { old.act('run', -100); return; } old.act('spread', g === 'upper' ? 1 : 0); old.act('grip', 1); }, eject: () => old.act('run', -100), stop: () => { old.act('run', 0); old.act('spread', 0); }, park: up => old.act('turn', up ? 1 : 0), ...extra };
  const c = r.mechs.map(k => k.live).find(k => k instanceof ConveyorLive) as ConveyorLive | undefined; if (!c) return null;
  return { loaded: () => c.loaded(), intake: on => c.set(on ? 'in' : 'stop'), score: g => c.set(g), eject: () => c.set('out'), stop: () => c.set('stop'), park: up => { extra.wing(up); if (up) { extra.tongue(false); c.set('stop'); } }, ...extra };
}
