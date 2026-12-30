// Who plays with whom. No server code in here, so it can be tested by itself.
export interface Waiting { id: string; /** profile, so nobody is sent to their own other tab */ player: string | null; v: number; code: string; /** missing, from older pages: Override */ game?: string; size: number; free: number; people: number; rating: number; place: string; since: number; /** not to be sent to these rooms again */ not: string[] }
/** Points between two that are fine at once, and how many more each second of waiting allows. */
const NEAR = 120, WIDER = 30;
const cost = (a: Waiting, b: Waiting) => Math.abs(a.rating - b.rating) + (a.place === b.place ? 0 : 200);
/** When `go` may move to the room of `to`, or null if it never may. */
function from(go: Waiting, to: Waiting): number | null {
  if (go === to || go.people !== 1 || (go.player && go.player === to.player) || go.v !== to.v || go.size !== to.size || (go.game ?? 'override') !== (to.game ?? 'override') || to.free < 1 || go.not.includes(to.code) || (to.people === 1 && (to.since > go.since || (to.since === go.since && to.id > go.id)))) return null;
  return Math.min(go.since, to.since) + Math.max(0, cost(go, to) - NEAR) / WIDER * 1000;
}
/** Sends people who wait alone into the room that suits them best. Each room and person is used once a round. */
export function pair(l: Waiting[], now: number): { go: Waiting; to: Waiting }[] {
  const out: { go: Waiting; to: Waiting }[] = [], used = new Set<string>(), all: { go: Waiting; to: Waiting; c: number }[] = [];
  for (const go of l) for (const to of l) { const t = from(go, to); if (t !== null && t <= now) all.push({ go, to, c: cost(go, to) - (to.people - 1) * 100 }); }
  for (const p of all.sort((a, b) => a.c - b.c)) if (!used.has(p.go.id) && !used.has(p.to.id)) { used.add(p.go.id); used.add(p.to.id); out.push({ go: p.go, to: p.to }); }
  return out;
}
/** When it is worth looking again although nobody new came, or null. */
export function next(l: Waiting[]): number | null { let n: number | null = null; for (const go of l) for (const to of l) { const t = from(go, to); if (t !== null && (n === null || t < n)) n = t; } return n; }
