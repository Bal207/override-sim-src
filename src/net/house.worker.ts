// The room itself, in the browser of whoever made it: the lobby and its checks. It is a worker because its clock goes on
// when the page is in the background. The page only carries messages, since a worker cannot hold the connections.
import { Gate, type Wire } from '../../server/play/gate.ts';
import { relay } from '../../server/play/relay.ts';
import { CLOSED } from './messages.ts';

export type ToHouse = { t: 'open'; code: string } | { t: 'line'; id: number; own: boolean } | { t: 'say'; id: number; text: string | null } | { t: 'gone'; id: number } | { t: 'end'; code: number };
export type FromHouse = { t: 'text'; id: number; text: string } | { t: 'frame'; id: number; f: Uint8Array } | { t: 'close'; id: number; code: number } | { /** speed of the match, for measuring */ t: 'load'; share: number; late: number };
const me = self as unknown as Worker, post = (m: FromHouse, tr: Transferable[] = []) => me.postMessage(m, tr);
interface Guest { line: ReturnType<Gate['enter']>; wire: Wire; heard: number; own: boolean }
const guests = new Map<number, Guest>(); let gate: Gate | null = null;
/** A friend's page says something every second. */ const SILENT = 12000;
function shut(id: number, code: number) { const g = guests.get(id); if (!g) return; guests.delete(id); g.line.gone(); post({ t: 'close', id, code }); }
me.onmessage = (e: MessageEvent<ToHouse>) => {
  const m = e.data;
  if (m.t === 'open') gate = new Gate({ fields: 1, links: () => [], code: () => m.code, open: out => (setup, seats, on) => relay((hear, fail) => {
    const w = new Worker(new URL('./field.worker.ts', import.meta.url), { type: 'module' }); w.onmessage = q => hear(q.data); w.onerror = q => { console.error('Match stopped:', q.message); fail('the simulation had a problem. Reload the page if this happens again.'); }; w.postMessage({ setup }); return { send: q => w.postMessage(q), stop: () => w.terminate() };
  }, seats, on, out, (share, late) => post({ t: 'load', share, late }), true) });
  else if (m.t === 'line') {
    const { id, own } = m, wire: Wire = { text: text => post({ t: 'text', id, text }), frame: f => { const c = f.slice(); post({ t: 'frame', id, f: c }, [c.buffer]); }, close: code => shut(id, code), open: () => guests.has(id), behind: () => 0, lossy: !own };
    guests.set(id, { wire, own, heard: performance.now(), line: gate!.enter(wire, { own, refuse: q => (!own && (q.t === 'create' || q.t === 'queue') ? 'You are a guest in this room.' : null) }) });
  }
  else if (m.t === 'say') { const g = guests.get(m.id); if (g) { g.heard = performance.now(); g.line.hear(m.text); } }
  else if (m.t === 'gone') { const g = guests.get(m.id); guests.delete(m.id); g?.line.gone(); }
  else { for (const id of [...guests.keys()]) shut(id, m.code); gate?.stop(); }
};
setInterval(() => { const now = performance.now(); for (const [id, g] of guests) if (!g.own && now - g.heard > SILENT) shut(id, CLOSED.away); }, 2000);
