// Points of High Stakes, manual 4.0: SC1 to SC9 for matches, RSC4 to RSC7 for Robot Skills. Nothing here knows the physics.
import type { Alliance } from '../../core/field.ts';
import { MAX, colorOf, type Ring, type StakeKind } from './field.ts';

/** `id` is only needed for a ring that is on two stakes at once: both name the same one. */
export interface RingOn { c: Ring; id?: number }
export interface StakeIn { kind: StakeKind; /** whose Alliance Wall Stake */ own?: Alliance | null; /** from the base outwards */ rings: RingOn[]; /** the corner its mobile goal is Placed in (SC5) */ corner?: 'positive' | 'negative' | null; /** the side of the Autonomous Line it is completely on, for the win point */ side?: Alliance | null }
export interface ScoreIn { stakes: StakeIn[]; /** levels climbed by each robot of an alliance, 0 to 3 */ climbs: Record<Alliance, number[]> }
export interface StakeScore { /** rings that count, from the base outwards */ scored: Ring[]; /** the Top Ring, or null */ top: Ring | null; red: number; blue: number }
export interface Points { red: number; blue: number; /** rings only, after the corners */ rings: Record<Alliance, number>; climb: Record<Alliance, number>; /** SC9: what the High Stake adds to the climbs */ high: Record<Alliance, number>; /** taken away by a Negative Corner */ lost: Record<Alliance, number>; /** RSC7 */ corners: number; stakes: StakeScore[] }
export const CLIMB = [0, 3, 6, 12], RING = 1, TOP = 3, HIGH = 3, HIGH_CLIMB = 2, BONUS = 6, TIE = 3, SKILLS_CORNER = 5, SKILLS_RED = 24;
const side = (c: Ring): Alliance => (c === 'R' ? 'red' : 'blue'), both = () => ({ red: 0, blue: 0 });

/** The rings of a stake that are Scored: at most as many as it holds, and only the owner's on an Alliance Wall Stake (SC3, SG10). */
function counted(s: StakeIn): RingOn[] { return s.rings.slice(0, MAX[s.kind]).filter(r => s.kind !== 'alliance' || !s.own || r.c === colorOf(s.own)); }
/** `auton`: as for the Autonomous Bonus, without climbs and corners (SC2). */
export function score(q: ScoreIn, auton = false): Points {
  const seen = new Map<number, StakeIn[]>(); for (const s of q.stakes) for (const r of s.rings) if (r.id !== undefined) seen.set(r.id, [...(seen.get(r.id) ?? []), s]);
  const twice = (r: RingOn) => (r.id !== undefined ? seen.get(r.id)!.length > 1 : false), plus = both(), minus = both(), climb = both(), high = both(), onHigh = { red: false, blue: false };
  const stakes = q.stakes.map((s): StakeScore => {
    const all = counted(s), mine = all.filter(r => { if (!twice(r)) return true; const l = seen.get(r.id!)!; return (l.find(k => !k.corner) ?? l[0]) === s; }); // SC3a: a ring on two stakes counts once, where no corner changes it
    const top = all.some(twice) || !mine.length ? null : mine[mine.length - 1], out: StakeScore = { scored: mine.map(r => r.c), top: top && top.c, red: 0, blue: 0 };
    for (const r of mine) { const a = side(r.c); let v = r === top ? TOP : RING; if (r === top && s.kind === 'high') { v += HIGH; onHigh[a] = true; } if (!auton && s.corner === 'positive') v *= 2; if (!auton && s.corner === 'negative') { minus[a] += v; v = -v; } else plus[a] += v; out[a] += v; }
    return out;
  });
  if (!auton) for (const a of ['red', 'blue'] as const) for (const l of q.climbs[a]) { climb[a] += CLIMB[l] ?? 0; if (l && onHigh[a]) high[a] += HIGH_CLIMB; }
  const rings = { red: Math.max(0, plus.red - minus.red), blue: Math.max(0, plus.blue - minus.blue) }; // SC6b: never below zero
  return { red: rings.red + climb.red + high.red, blue: rings.blue + climb.blue + high.blue, rings, climb, high, lost: minus, corners: 0, stakes };
}
/** Robot Skills: everything counts for red. `reds`: how many red rings there are. The High Stake is worth no more than another stake: the table of skills points has no bonus for it, and Q&A 2282 and 2590 say so. */
export function skillsScore(q: ScoreIn, reds = SKILLS_RED): Points {
  const plain = q.stakes.map(s => { const r = s.rings.slice(0, MAX[s.kind]), b = r.findIndex(x => x.c === 'B'); return { r, /* RSC5: red above blue is worth nothing */ red: r.filter((x, i) => x.c === 'R' && (b < 0 || i < b)).length }; }), all = plain.reduce((n, s) => n + s.red, 0) >= reds;
  let rings = 0, corners = 0; const stakes = q.stakes.map((s, i): StakeScore => {
    const { r, red } = plain[i], blues = r.length - r.filter(x => x.c === 'R').length, last = r[r.length - 1], blue = all && blues === 1 && last?.c === 'B' && red > 0, zero = red + (blue ? 1 : 0) < r.length; // RSC4, RSC6
    const top = r.length && !zero ? last.c : null, v = zero ? red : r.length ? (r.length - 1) * RING + TOP : 0; rings += v; if (s.corner) corners += SKILLS_CORNER; return { scored: r.map(x => x.c), top, red: v, blue: 0 };
  });
  const l = Math.max(0, ...q.climbs.red), climb = CLIMB[l];
  return { red: rings + corners + climb, blue: 0, rings: { red: rings, blue: 0 }, climb: { red: climb, blue: 0 }, high: both(), lost: both(), corners, stakes };
}
/** SC2: 6 points for the higher score, 3 each for a tie. `bad`: broke a rule in autonomous; then the other side gets it. */
export function autonBonus(red: number, blue: number, bad: Record<Alliance, boolean>): Record<Alliance, number> {
  if (bad.red && bad.blue) return both(); if (bad.red) return { red: 0, blue: BONUS }; if (bad.blue) return { red: BONUS, blue: 0 };
  return red === blue ? { red: TIE, blue: TIE } : red > blue ? { red: BONUS, blue: 0 } : { red: 0, blue: BONUS };
}

export interface WinIn { /** robots of the alliance behind or on their Starting Line's plane */ onLine: boolean; touchesLadder: boolean; clean: boolean }
export interface WinPoint { rings: number; stakes: number; /** own rings on the own Alliance Wall Stake */ wall: number; left: boolean; ladder: boolean; clean: boolean; ok: boolean; /** also meets the harder list for events that qualify for the World Championship */ worlds: boolean }
/** SC8, the Autonomous Win Point. Neutral wall stakes and goals over the line are on nobody's side. */
export function winPoint(q: ScoreIn, a: Alliance, w: WinIn): WinPoint {
  const c = colorOf(a), own = q.stakes.map(s => ({ s, n: counted(s).filter(r => r.c === c).length })), rings = own.reduce((n, o) => n + o.n, 0), stakes = own.filter(o => o.s.side === a && o.n > 0).length, wall = own.filter(o => o.s.kind === 'alliance' && o.s.own === a).reduce((n, o) => n + o.n, 0);
  const rest = !w.onLine && w.touchesLadder && w.clean; return { rings, stakes, wall, left: !w.onLine, ladder: w.touchesLadder, clean: w.clean, ok: rings >= 3 && stakes >= 2 && rest, worlds: rings >= 4 && stakes >= 3 && wall >= 1 && rest };
}
