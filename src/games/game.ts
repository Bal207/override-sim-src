// What a game has to bring along. The simulator core (robots, motors, sensors, sessions, routines, the page) is the same for
// every game; everything a manual decides is behind this interface. Override was here first: its rules live in src/core and
// it fills in the same interface in override.ts. A new game is a folder in src/games with a `Game` (no three.js, it also runs
// in workers and tests) and a `GameUi` (ui.ts of the same folder), both listed in index.ts and src/ui/games.ts.
import type { Alliance, MatchKind } from '../core/field.ts';
import type { ObjectProps } from '../core/model.ts';
import type { RobotConfig, RobotPlacement } from '../core/robot.ts';
import type { Spot, Step } from '../core/routine.ts';
import type { RobotSim, Sim } from '../core/sim.ts';
import type { Level } from '../core/ai.ts';
import type { Verdict, Violation, Warning } from '../core/referee.ts';
import type { Phase } from '../core/match.ts';
import type { COLORS } from '../core/sensors.ts';

export type GameId = 'override' | 'highstakes' | 'pushback';
export interface Manual { version: string; /** ISO date of release */ date: string; url: string }

/** A loose object with a free joint: `q` and `v` are its first position and speed numbers. */
export interface Loose { body: number; q: number; v: number }
export interface GamePiece extends Loose { /** name of its kind, such as 'ring' */ kind: string; /** 'R', 'B' or whatever the game uses */ color?: string; /** metres from its middle to its rim, for finding it */ size: number }

/** The game's own things in one physics model. */
export interface World {
  /** Every loose object. The array and its order never change during a match. */ pieces: GamePiece[];
  /** Runs before every physics step (1 ms): sprung or driven field parts. */ step?(dt: number): void;
  /** Small placement errors, `k` metres (1 sigma), before the match. */ scatter?(k: number): void;
}

/** Something about the field or its objects that people can measure and change. `per`: what the shown number is divided by to get the stored one. */
export interface FieldNumber { key: keyof ObjectProps; label: string; unit: string; per: number; lo: number; hi: number; /** what Skills runs for the leaderboard use */ def: number; how: string }

/** One condition of the autonomous win point, or of anything else shown as a list to tick off. */
export interface Task { text: string; ok: boolean; /** "2 of 3" */ have?: number; need?: number }
/** One row of the scoreboard and of the result card. */
export interface Line { label: string; red: number | string; blue: number | string; /** hide it while both are 0 */ quiet?: boolean }
/** What a person or the computer asks for when bringing in a match load. The game decides what the words mean. */
export interface LoadRequest { at: number; item?: string; by?: Alliance }
/** How many of each thing an alliance still has beside the field. */
export type Stock = Record<string, number>;

/** One match of any game, as sessions, workers and the page see it. src/games/match.ts has a base class with the clock. */
export interface GameMatch {
  readonly sim: Sim; readonly kind: MatchKind; phase: Phase; clock: number; elapsed: number; skipAuton: boolean; onPhase: (p: Phase) => void;
  bonus: Record<Alliance, number>; awp: Record<Alliance, boolean>; final: (Verdict & { raw: { red: number; blue: number } }) | null;
  readonly violations: Violation[]; readonly warnings: Warning[]; readonly referee: { disabled: Set<number> };
  /** Bodies of pieces that wait beside the field and are not drawn. */ readonly aside: ReadonlySet<number>;
  readonly autonLength: number; readonly driverLength: number; readonly endgame: boolean;
  start(): void; resume(): void; stop(): void; /** after every 10 ms of simulation */ tick(): void;
  /** Points on the field now, without the bonus. `auton`: counted the way the autonomous bonus is. */ totals(auton: boolean): { red: number; blue: number };
  /** Rows for the scoreboard and result card. */ lines(): Line[];
  /** The win point as a list, or null where it does not exist. */ tasks(): Record<Alliance, Task[]> | null;
  /** Anything the game's own page parts want to draw. Plain data only: it travels between threads, so no class instances. */ board(): unknown;
  /** Brings in a match load. Says why not when it is not allowed. */ load(q: LoadRequest): string | null;
  stock(): Record<Alliance, Stock>;
}

/** The computer playing one robot. */
export interface GameBrain { /** what it is busy with, in a few words */ say: string; /** where it is heading, metres */ pilot: { aim: { x: number; y: number } | null }; /** every 10 ms */ tick(): void; /** a period ended or began */ reset(): void }

/** One step of a routine that only this game has. In a routine it is { t: 'game', act, ...values }. */
export interface GameStep { t: 'game'; act: string; /** its numbers and choices */ set: Record<string, number | string | boolean> }
export interface StepField { key: string; label: string; unit?: string; def: number | string | boolean; lo?: number; hi?: number; step?: number; /** a choice between these instead of a number */ options?: [string, string][] }
export interface StepKind {
  name: string; about: string; fields: StepField[]; /** seconds until it gives up */ timeout: number;
  /** One line for the list of steps. */ say(s: GameStep, c?: RobotConfig): string;
  /** Why this robot cannot do it, or null. */ problem?(s: GameStep, c: RobotConfig): string | null;
  /** Runs it: one `yield` per 10 ms, returns whether it worked. */ run(r: RobotSim, s: GameStep, at: { /** where the robot believes it is, inches and compass degrees */ pose(): Spot; drive(fwd: number, right: number, turn: number): void }): Generator<void, boolean, void>;
  /** The same step for blue. Left out: nothing changes. */ other?(s: GameStep): GameStep; /** seconds it usually takes, for the plan */ usual?: number;
  /** Where the robot ends up, for the plan. */ goes?(from: Spot, s: GameStep, c: RobotConfig): Spot;
}

/** What the driver asks of the wheels, seen from the robot: inches and degrees a second. */ export interface Want { fwd: number; right: number; turn: number }

export interface Game {
  id: GameId; name: string; season: string; /** one or two plain sentences for the picker */ about: string; manual: Manual; /** Rules that nobody checks, in plain words for the page. */ unjudged?: string;
  /** What is ready. The page only offers these. */ kinds: MatchKind[]; levels: Level[];
  /** What a level of the computer is like in this game. Left out: the texts of Override. */ levelAbout?: Partial<Record<Level, string>>;
  /** What people can change about the field and its objects: only what makes a difference in this game. */ numbers: FieldNumber[];
  /** Seconds. */ timing: Record<MatchKind, { auton: number; driver: number }>;
  /** The whole MuJoCo model. Use `modelXml` of src/games/xml.ts, which adds the robots, floor and walls. */ xml(kind: MatchKind, robots: RobotPlacement[], o: ObjectProps, bare: boolean): string;
  world(sim: Sim, kind: MatchKind): World;
  match(sim: Sim, kind: MatchKind): GameMatch;
  brain?(r: RobotSim, m: GameMatch, level: Level, rand: () => number): GameBrain;
  /** Usual places to start from, for red, inches. Blue gets the other side's: turned by 180 degrees, or mirrored from left to right when the game is in MIRRORED (registry.ts). */ starts: Spot[];
  /** What a robot would stand in, or null. `gap(x, y)` is the distance from a point (metres) to the robot's outline. The walls are checked already. */ blocked(gap: (x: number, y: number) => number, kind: MatchKind, bare: boolean): string | null;
  /** Why a robot may not begin a match there by the rules, or null. */ startProblem(p: Spot, c: RobotConfig): string | null;
  /** Whether a red robot at this place is on the wrong side during autonomous. */ across?(p: Spot, c: RobotConfig): boolean;
  /** Ready-made robots. A new player gets the first. */ robots: RobotConfig[]; /** The one the computer plays best with, and plays unless told otherwise. Left out: the first. */ bot?: RobotConfig;
  /** Driver aid of the built-in controls: may bend what the sticks ask for (robot frame, inches and degrees a second), such as squaring up to a goal while the driver drives at it. It must depend on nothing but the robot, the match and the pad, so that recorded drives repeat exactly. */ assist?(r: RobotSim, m: GameMatch, pad: { buttons: number }, want: Want): Want;
  /** What the two load keys do, when a person can bring in match loads. The request's `at` is 0 for the first key and 1 for the second. */ loads?: string;
  /** Its own kinds of steps. Name them `game:name`, all games share one list. */ steps: Record<string, StepKind>;
  /** What can be done where someone clicked on the field in the routine editor, in inches as red sees it. `pieces` lie there now, named as the page names them. The first line is the usual choice. Null: a plain drive. */ offers?(x: number, y: number, pieces: { name: string; x: number; y: number; z: number }[], c: RobotConfig): { x: number; y: number; items: [string, Step][] } | null;
  /** The colour a sensor sees on a body, by the body's name in the model. Null: plain field or robot. */ colorOf?(body: string, sim: Sim): keyof typeof COLORS | null; /** white tape on the floor at this place, metres */ tape?(x: number, y: number): boolean;
}
