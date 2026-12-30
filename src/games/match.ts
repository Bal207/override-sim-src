// The clock and phases of a match, the same in every game. Timing comes from the game, everything else from the subclass.
import { isSkills, type Alliance, type MatchKind } from '../core/field.ts';
import type { Phase } from '../core/match.ts';
import type { Verdict, Violation, Warning } from '../core/referee.ts';
import { TICK, type Sim } from '../core/sim.ts';
import type { Game, GameMatch, Line, LoadRequest, Stock, Task } from './game.ts';

export const zero = (): Record<Alliance, number> => ({ red: 0, blue: 0 });
export abstract class BaseMatch implements GameMatch {
  phase: Phase = 'ready'; clock = 0; elapsed = 0; skipAuton = false; onPhase: (p: Phase) => void = () => {};
  bonus = zero(); awp = { red: false, blue: false }; final: (Verdict & { raw: { red: number; blue: number } }) | null = null;
  /** Pieces beside the field. Take a body out when it comes in. */ protected wait = new Set<number>();
  abstract readonly referee: { disabled: Set<number>; violations: Violation[]; warnings: Warning[]; watch(dt: number): void };
  constructor(readonly game: Game, readonly sim: Sim, readonly kind: MatchKind) {}
  get skills() { return isSkills(this.kind); }
  get aside(): ReadonlySet<number> { return this.wait; }
  get violations() { return this.referee.violations; }
  get warnings() { return this.referee.warnings; }
  get autonLength() { return this.game.timing[this.kind].auton; }
  get driverLength() { return this.game.timing[this.kind].driver; }
  get endgame() { return false; }
  protected set(p: Phase, clock: number) { this.phase = p; this.clock = clock; this.onPhase(p); }
  start() { if (this.phase === 'ready') this.autonLength && !(this.skipAuton && this.kind === 'h2h') ? this.set('auton', this.autonLength) : this.set('driver', this.driverLength || Infinity); }
  resume() { if (this.phase === 'pause') this.set('driver', this.driverLength); }
  stop() { if (this.phase === 'auton' || this.phase === 'driver' || this.between) { this.between = false; this.set('settling', this.settle); } }
  /** Seconds between the end of a match and scoring. */ protected settle = 5;
  /** Everything lies still. When a game says so, settling ends early. */ protected rested(): boolean { return false; }
  /** The autonomous bonus also waits until everything lies still, or `settle` seconds. */ protected settleAuton = false; private between = false; private quiet = 0;
  tick() {
    if (this.phase === 'settling') { this.quiet = this.rested() ? this.quiet + 0.01 : 0; if (this.quiet > 0.4) this.clock = Math.min(this.clock, 0.01); } else this.quiet = 0;
    if (this.phase === 'ready' || this.phase === 'done') return; this.elapsed += 0.01; if (this.phase !== 'pause') this.clock -= 0.01;
    if (this.sim.steps % (TICK * 10) === 0) { this.referee.watch(0.1); this.watch(0.1); }
    if (this.clock > 1e-6) return;
    if (this.phase === 'auton' && this.kind !== 'skills-auton' && this.settleAuton) { this.between = true; this.set('settling', this.settle); }
    else if (this.between || (this.phase === 'auton' && this.kind !== 'skills-auton')) { this.between = false; this.autonOver(); this.set('pause', Infinity); }
    else if (this.phase === 'auton' || this.phase === 'driver') this.set('settling', this.settle);
    else if (this.phase === 'settling') { this.final = this.verdict(); this.set('done', 0); }
  }
  /** Ten times a second while the match runs: pieces that left the field, protected zones and the like. */ protected watch(_dt: number): void {}
  /** Autonomous has just ended: set `bonus` and `awp`. */ protected abstract autonOver(): void;
  /** The end: points after penalties, the winner, disqualifications. */ protected abstract verdict(): Verdict & { raw: { red: number; blue: number } };
  abstract totals(auton: boolean): { red: number; blue: number };
  abstract lines(): Line[];
  abstract tasks(): Record<Alliance, Task[]> | null;
  abstract board(): unknown;
  load(_q: LoadRequest): string | null { return 'This game has no match loads.'; }
  stock(): Record<Alliance, Stock> { return { red: {}, blue: {} }; }
}
