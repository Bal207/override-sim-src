// Finds out where on the field points were just made, by comparing one status with the next. No drawing in here.
import { GOALS, QUADS, TOGGLES, type Alliance } from '../core/field.ts';
import { GOALS as LONG } from '../games/pushback/facts.ts';
import type { PushBoard } from '../games/pushback/match.ts';
import { FIXED } from '../games/highstakes/field.ts';
import type { HighBoard } from '../games/highstakes/match.ts';
import type { GameId } from '../games/game.ts';
import type { Status } from '../worker/protocol.ts';

export interface Cheer { kind: 'score' | 'toggle'; side: Alliance; points: number; /** metres */ x: number; y: number; z: number }
interface Spot { key: string; red: number; blue: number; x: number; y: number; z: number }
const SIDES: Alliance[] = ['red', 'blue'], /** seconds that a lost point is remembered, so a piece that wobbles on a goal is cheered once */ KEEP = 4;
/** `at`: where the body with this name is drawn now. */
function spots(s: Status, game: GameId, at: (body: string) => { x: number; y: number; z: number } | null): Spot[] {
  if (game === 'pushback') return ((s.play?.board as PushBoard | undefined)?.goals ?? []).map((g, i) => ({ key: `g${i}`, red: g.red, blue: g.blue, x: LONG[i].x, y: LONG[i].y, z: LONG[i].long ? 0.42 : i === 2 ? 0.3 : 0.12 }));
  if (game === 'highstakes') return ((s.play?.board as HighBoard | undefined)?.stakes ?? []).flatMap((k, i, l) => { const f = FIXED[i - (l.length - FIXED.length)], p = f ? { x: f.x, y: f.y, z: f.top } : at(`mogo${i}`); return p ? [{ key: `s${i}`, red: k.red, blue: k.blue, x: p.x, y: p.y, z: f ? p.z : 0.3 }] : []; });
  return s.goals.map((g, i) => ({ key: `g${i}`, red: g.red, blue: g.blue, x: GOALS[i].x, y: GOALS[i].y, z: GOALS[i].h + 0.05 + 0.09 * g.stack.length }));
}
export class Cheers {
  private best = new Map<string, { v: number; at: number }>(); private toggles: Status['toggles'] | null = null; private clock = 0;
  clear() { this.best.clear(); this.toggles = null; }
  /** What is worth showing since the last call. `time`: simulated seconds. */
  look(s: Status, game: GameId, time: number, at: Parameters<typeof spots>[2] = () => null): Cheer[] {
    if (time < this.clock || s.phase === 'ready') this.clear(); this.clock = time; const out: Cheer[] = [], live = s.phase === 'auton' || s.phase === 'driver' || s.phase === 'settling';
    for (const p of spots(s, game, at)) for (const side of SIDES) {
      const key = `${p.key} ${side}`, v = p[side], b = this.best.get(key); if (!b) { this.best.set(key, { v, at: time }); continue; }
      if (v > b.v) { if (live) out.push({ kind: 'score', side, points: Math.round(v - b.v), x: p.x, y: p.y, z: p.z }); this.best.set(key, { v, at: time }); } else if (v === b.v) b.at = time; else if (time - b.at > KEEP) this.best.set(key, { v, at: time });
    }
    if (game === 'override') { const was = this.toggles; this.toggles = s.toggles; if (was && live) for (const q of QUADS) { const c = s.toggles[q]; if (c !== was[q] && c !== 'Y') out.push({ kind: 'toggle', side: c === 'R' ? 'red' : 'blue', points: 0, x: TOGGLES[q].x, y: TOGGLES[q].y, z: 0.33 }); } }
    return out;
  }
}
