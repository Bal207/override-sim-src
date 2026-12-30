// Mechanisms that belong to one game, such as a ring intake with hooks. A plug-in describes itself like the built-in ones
// (MechSpec), adds its bodies to the robot, and brings its own behaviour. Register it with `addMechType` when the game loads.
import type { RobotConfig } from '../core/robot.ts';
import type { Body, Geom, Joint, RobotTree } from '../core/parts.ts';
import type { MechAct } from '../core/routine.ts';
import type { MechSim, Torque } from '../core/mechsim.ts';
import type { Key, Mechanism, MechSpec } from '../core/mechs.ts';
import type { V3 } from '../core/sim.ts';

type V = [number, number, number]; type Q = [number, number, number, number];
/** Tools for laying out one mechanism. All places are in its own frame: +x out of the robot, +y to the left of that, z up from the floor, zero at the middle of its edge of the robot. */
export interface BuildKit {
  c: RobotConfig; m: Mechanism; /** its number on the robot; body names start with `m{k}` */ k: number; name: string; /** a setting of this mechanism */ v(key: string): number;
  /** half the robot's width and its length, metres, and where this edge is in the robot's frame */ half: number; length: number; edge: V;
  /** Shapes fixed to the robot. */ fix(...g: Geom[]): void;
  /** A moving part. `at` is where its own origin is; geoms are relative to that. Returns its full name. `parent`: another moving part, then `at` is relative to that. */
  body(suffix: string, at: V, kg: number, geoms: Geom[], joint?: Omit<Joint, 'name'>, o?: { parent?: string; quat?: Q; com?: V; inertia?: V }): string;
  /** Ties the joint of part `a` to that of part `b`: a = k * b. */ link(a: string, b: string, k: number): void;
}
/** One mechanism in a running match. */
export interface MechLive {
  /** One physics step (1 ms). Write generalised forces of your joints into `qf`. `torque` runs motors against the battery. */ step(torque: Torque, qf: Float64Array): void;
  /** What it is doing, in a word or two. */ readonly word: string; /** bodies it holds */ loaded(): number[];
  /** A command from a routine or a computer player. */ act(act: MechAct, v: number): void;
  /** 10 ms of a person's buttons. `down` and `hit` take the button names of `m.keys`. */ drive(down: (k: Key) => boolean, hit: (k: Key) => boolean): void;
  /** Everything stays where it is, at the end of a period. */ stop(): void;
  /** Where a preload starts, when it can hold one. */ hold?(): { p: V3; axis: V3 }; /** the preload was put there */ took?(body: number): void;
}
export interface MechPlugin extends MechSpec {
  /** what routines can tell it, and how each value reads */ acts: MechAct[]; say(m: Mechanism, act: MechAct, v: number): string;
  /** How the editor names each action, and its two choices. */ names?: Partial<Record<MechAct, [string, string, string]>>;
  /** Lines of C++ for a routine step, two spaces in front. Left out: like a built-in motor mechanism. */ code?(c: RobotConfig, s: { id: number; act: MechAct; v: number; wait?: boolean }): string[];
  build(kit: BuildKit): void; live(s: MechSim): MechLive; /** kilograms */ kg(m: Mechanism): number; /** Where the weight of the part that is fixed to the robot sits, in the mechanism's own frame. Left out: on the edge of the robot, where the mechanism is mounted. */ com?(c: RobotConfig, m: Mechanism): V;
  /** Half the width of a channel that runs through the whole chassis on the floor, metres: the frame, its beams and the electronics make room for it. */ through?: number;
  /** Its buttons, when they are not the ones of the built-in mechanisms. */ buttons?: [keyof Mechanism['keys'], string][];
  /** Extra XML that needs the names of field bodies, such as welds that are switched on later. `p` is the robot's prefix (`r0_`). */ equality?(m: Mechanism, k: number, p: string): string;
}
export type { Geom, Body, RobotTree };
