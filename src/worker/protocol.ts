import type { Alliance, Color, MatchKind, Quadrant } from '../core/field.ts';
import type { WinCheck } from '../core/scoring.ts';
import type { LoadItem, Phase, Verdict, Violation, Warning } from '../core/match.ts';
import type { ObjectProps } from '../core/model.ts';
import type { RobotConfig } from '../core/robot.ts';
import type { Identified, Measurements } from '../core/identify.ts';
import type { Routine, StepLog } from '../core/routine.ts';
import type { Pad } from '../core/session.ts';
import type { Level } from '../core/ai.ts';
import type { GameId, Line, LoadRequest, Stock, Task } from '../games/game.ts';

export interface Pose { x: number; y: number; heading: number } // inches, compass degrees
export interface RobotSetup { alliance: Alliance; start: Pose; config: RobotConfig; routine?: Routine | null; driver: 'human' | 'none'; code?: string | null; replay?: number[][]; /** played by the computer at this level */ ai?: Level | null; /** the computer drives it in autonomous only, unless a routine does */ autonAi?: Level | null; /** name of the person driving it, in a match over the network */ player?: string }
export interface Setup { /** Override when left out */ game?: GameId; kind: MatchKind; robots: RobotSetup[]; objects: ObjectProps; seed: number; variation: { inches: number; deg: number; objectsMm: number } | null; fieldCentric: boolean; /** eases the driver's driving so the robot does not tip over, at any lift height; on when left out */ antiTip?: boolean; practice: 'driver' | 'auton'; bare: boolean; /** goes straight to driver control */ skipAuton?: boolean; /** which robot is yours. 0 unless the match runs over the network */ you?: number }
export type Piece = { pin: [Color, Color] } | { cup: 'gray' | 'clear' }; // pin = [lower half, upper half]; cup = upper half
export interface GoalView { red: number; blue: number; yellow: number; owner: Alliance | null; stack: Piece[] }
export interface RobotView {
  x: number; y: number; heading: number; speed: number; lift: number; wrist: number; claw: boolean; /** name and state of each added mechanism */ mechs?: [string, string][]; tipped: boolean; volts: number; charge: number;
  slip: number; motors: { port: number; rpm: number; amps: number; temp: number }[]; /** bodies of the pieces it holds, told only to its own driver */ held?: number[]; odom: [number, number] | null; step: number; ran: number | null; // step: the one running, or -2. ran: seconds since the routine began
 
  sensors: string[]; beams: [number[], number[]][]; // what each sensor reads, in config order, and lines from the aimed ones
  /** What a computer player is busy with. Empty when nothing. */ doing?: string; /** where it is heading, inches */ aim?: [number, number] | null;
}
export interface Status {
  phase: Phase; clock: number; elapsed: number; red: number; blue: number; bonus: { red: number; blue: number }; awp: { red: boolean; blue: boolean }; /** what the win point still takes, in matches with an autonomous period */ awpNow?: Record<Alliance, WinCheck>; final: (Verdict & { /** points on the field, before penalties and without the bonus */ raw: { red: number; blue: number } }) | null; /** offences about to happen */ warnings: Warning[];
  goals: GoalView[]; toggles: Record<Quadrant, Color>; loads: Record<Alliance, { R: number; B: number; Y: number; cups: number }>; violations: Violation[]; robots: RobotView[]; rate: number; codeReady: boolean; endgame: boolean; /** only in other games than Override; then `goals` is empty */ play?: PlayView;
}
/** What the other games than Override tell. `tasks`: what the win point takes. `board`: whatever the game's own page parts draw. */
export interface PlayView { lines: Line[]; tasks: Record<Alliance, Task[]> | null; board: unknown; stock: Record<Alliance, Stock> }
export interface Trial { seed: number; red: number; blue: number; x: number; y: number; heading: number; violations: string[]; note?: string; late: number[]; time: number | null }
/** A routine run ahead of time on the real physics. `frames` holds one picture of the field every `every` seconds, `look` the score every few frames. */
export interface Rehearsal { id: number; time: number; finished: boolean; steps: (StepLog | null)[]; every: number; path: [number, number, number][]; odom: [number, number]; frames: Float32Array; size: number; look: { at: number; status: Status }[]; red: number; blue: number; violations: Violation[] }
export type ToWorker =
  | { t: 'new'; setup: Setup; /** given back with every answer about this match */ run?: number } | { t: 'start'; from?: number } | { t: 'resume' } | { t: 'stop' } | { t: 'pause'; on: boolean } | { t: 'speed'; v: number } | { t: 'pad'; pad: Pad }
  | { t: 'load'; loader: number; item: LoadItem; color: Color | 'any'; flip: boolean; grayUp: boolean } | { t: 'sleeve'; loader: number; up: boolean }
  | { t: 'bring'; q: LoadRequest }
  | { t: 'trials'; setup: Setup; count: number; first?: number } | { t: 'rehearse'; setup: Setup; id: number }
  | { t: 'identify'; id: number; config: RobotConfig; measurements: Measurements };
/** Blows as [body, what it hit (0: something fixed), change of speed in m/s], and valves as [robot, which of `pistonsOf`'s, 1 on or 0 off], one after the other. */
export interface Taps { hits: number[]; air: number[] }
export type FromWorker =
  | { t: 'ready'; nbody: number; kinds: string[]; pins: { body: number; top: Color; bottom: Color }[]; cups: number[]; /** other games than Override: which, and its loose pieces */ game?: GameId; pieces?: { body: number; kind: string; color?: string }[] }
  | { t: 'frame'; time: number; /** simulated seconds really passed at `wall` (ms since 1970), between steps */ clock: number; wall: number; /** 0 while nothing moves */ speed: number; buf: Float32Array; status: Status; /** what there was to hear since the last frame. Missing over the network, where the page listens to the pictures */ taps?: Taps } // 7 floats per body, then every wheel angle, robot by robot
  | { t: 'note'; text: string } | { t: 'code'; robot: number; logs: string[]; screen?: string[]; controller?: string[] } | { t: 'recording'; frames: number[][] }
  | { t: 'trial'; i: number; trial: Trial } | { t: 'trialsDone' } | { t: 'rehearsal'; result: Rehearsal } | { t: 'identified'; id: number; result: Identified } | { t: 'error'; text: string };
