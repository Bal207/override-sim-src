// The match that plays behind the main menu. It runs in a worker of its own, so the field that was set up for the player
// stays as it is, and it stops as soon as the menu closes.
import { gameOf, tagOf } from '../games/index.ts';
import type { GameId } from '../games/game.ts';
import { DEFAULT_OBJECTS } from '../core/model.ts';
import { aiProblem } from '../core/mechs.ts';
import type { RobotConfig } from '../core/robot.ts';
import { STARTS, usualStart } from '../core/start.ts';
import { TEAM_BOTS } from '../core/teambots.ts';
import type { FromWorker, Setup, ToWorker } from '../worker/protocol.ts';

type Ready = Extract<FromWorker, { t: 'ready' }>; type Frame = Extract<FromWorker, { t: 'frame' }>;
const pick = <T>(l: T[]) => l[Math.floor(Math.random() * l.length)];
/** Two against two, all played by the computer, each time with other robots. */
export function demoSetup(game: GameId, a = 2): Setup {
  const G = gameOf(game), own = game === 'override', all: RobotConfig[] = own ? TEAM_BOTS.map(b => b.make()).filter(c => !aiProblem(c)) : G.robots, starts = own ? STARTS : G.starts, robots: Setup['robots'] = [];
  for (const alliance of ['red', 'blue'] as const) for (let i = 0; i < a; i++) { const config = pick(all), mates = robots.filter(r => r.alliance === alliance).map(r => ({ start: r.start, config: r.config, alliance })); robots.push({ alliance, config, start: usualStart({ start: starts[i], config, alliance }, mates, game), driver: 'none', ai: pick(['hard', 'extreme']) }); }
  return { ...(tagOf(game) && { game }), kind: 'h2h', robots, objects: { ...DEFAULT_OBJECTS }, seed: Math.floor(Math.random() * 1e6), variation: null, fieldCentric: true, practice: 'driver', bare: false, skipAuton: true };
}
export class Demo {
  private w: Worker | null = null; game: GameId | null = null; private again = 0; private slow = 0; /** this computer is too slow for it */ private tired = false; private seen = () => this.say({ t: 'pause', on: document.hidden });
  constructor(private on: { ready(m: Ready, s: Setup): void; frame(m: Frame): void }) {}
  get running() { return !!this.w; }
  private say(m: ToWorker) { this.w?.postMessage(m); }
  /** Plays this game, if this computer can. */
  start(game: GameId) {
    if (this.tired || (this.w && this.game === game)) return; this.stop(); this.game = game; this.slow = 0; const w = (this.w = new Worker(new URL('../worker/sim.worker.ts', import.meta.url), { type: 'module' })); document.addEventListener('visibilitychange', this.seen); let setup: Setup, shown = false;
    const fresh = () => { shown = false; setup = demoSetup(game, (navigator.hardwareConcurrency ?? 4) >= 8 ? 2 : 1); this.say({ t: 'new', setup }); }; w.onerror = () => this.stop();
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data; if (this.w !== w) return; if (m.t === 'ready') { shown = true; this.on.ready(m, setup); this.say({ t: 'start' }); if (document.hidden) this.seen(); } else if (m.t === 'error') this.stop(); if (m.t !== 'frame' || !shown) return; this.on.frame(m);
      if (m.status.phase === 'driver') { this.slow = m.status.rate < 0.6 && m.status.elapsed > 3 ? this.slow + 1 : 0; if (this.slow > 200) { this.tired = true; this.stop(); } }
      if (m.status.phase === 'done' && !this.again) this.again = window.setTimeout(() => { this.again = 0; fresh(); }, 3500);
    }; fresh();
  }
  stop() { clearTimeout(this.again); this.again = 0; document.removeEventListener('visibilitychange', this.seen); this.w?.terminate(); this.w = null; this.game = null; }
}
