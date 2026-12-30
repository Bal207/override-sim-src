// Tells our server how an online match ended. It counts once somebody from each side has said the same.
import { CloudError, account, cloud, cloudUrl } from './cloud.ts';
import type { FromServer, RoomView } from './messages.ts';

export interface Result { match: string; code: string; side: 'red' | 'blue'; red: number; blue: number }
type Answer = { counted: false } | { counted: true; rated: boolean; change: number };
/** The report about a match that ended, or null when none is due: nobody is signed in, or on one side nobody drives any more. */
export function resultOf(m: Extract<FromServer, { t: 'match' }>, room: RoomView | null | undefined, points: { red: number; blue: number }): Result | null {
  const people = (a: string) => !!room?.seats.some(s => s.side === a && s.name && s.online && !s.ai); if (!cloudUrl() || !account.get() || !m.id || !room || !/^[A-Z]{5}$/.test(room.code) || !people('red') || !people('blue')) return null;
  return { match: m.id, code: room.code, side: m.setup.robots[m.setup.you ?? 0].alliance, red: points.red, blue: points.blue };
}
/** Seconds before it asks again: after a failed connection, and while the other side has not said anything yet. */
export const AGAIN = { failed: [2, 5, 15, 40], open: [2, 5, 15] };
const nap = (s: number) => new Promise(r => setTimeout(r, s * 1000));
/** Sends it until it counts. The same report twice does no harm. Resolves to a short line about the rating, or to nothing. */
export async function report(r: Result): Promise<string> {
  let failed = 0, open = 0;
  for (;;) try {
    const a = await cloud<Answer>('POST', '/results', r); if (a.counted) return !a.rated ? '' : a.change ? `Rating ${a.change > 0 ? '+' : '−'}${Math.abs(a.change)}` : 'Your rating stays the same.';
    if (open >= AGAIN.open.length) return ''; await nap(AGAIN.open[open++]);
  } catch (e) { const s = e instanceof CloudError ? e.status : 0; /* 429 may pass in a moment, 507 will not */ if ((s && s < 500 && s !== 429) || s === 507 || failed >= AGAIN.failed.length) return ''; await nap(AGAIN.failed[failed++]); }
}
