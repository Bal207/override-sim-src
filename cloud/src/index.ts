import { api, refuse, sweep } from './api.ts';
import { household } from './rules.ts';
import type { Hub, Pipe } from './hub.ts';
import type { Vault } from './vault.ts';
export { Hub, Pipe } from './hub.ts';
export { Vault } from './vault.ts';
export interface Env { DB: D1Database; HUB: DurableObjectNamespace<Hub>; PIPE: DurableObjectNamespace<Pipe>; VAULT: DurableObjectNamespace<Vault>; /** pages that may use this server, with spaces between */ ORIGINS: string; /** secrets */ ADMIN?: string; SALT?: string }
/** Requests of an address in the running ten seconds. Each copy of the server counts for itself, so this only stops the worst. */
const busy = new Map<string, number>(); let since = 0;
function flood(from: string) { const t = Math.floor(Date.now() / 10000); if (t !== since || busy.size > 5000) { since = t; busy.clear(); } const n = (busy.get(from) ?? 0) + 1; busy.set(from, n); return !!from && n > 300; }
export default {
  async fetch(q: Request, env: Env): Promise<Response> {
    const u = new URL(q.url), origin = q.headers.get('origin') ?? '', fine = env.ORIGINS.split(' ').includes(origin), cors: Record<string, string> = fine ? { 'access-control-allow-origin': origin, vary: 'origin' } : { vary: 'origin' };
    const from = household(q.headers.get('cf-connecting-ip') ?? ''); if (flood(from)) return new Response('{"error":"Too many requests. Wait a moment."}', { status: 429, headers: { ...cors, 'content-type': 'application/json' } });
    if (q.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-allow-headers': 'authorization, content-type', 'access-control-max-age': '86400' } });
    if (q.headers.get('upgrade') === 'websocket') {
      if (!fine) return new Response('Not from this page', { status: 403 }); const m = /^\/pipe\/([0-9a-f]{32})$/.exec(u.pathname), r = new Request(q); r.headers.set('x-from', from); if (m) return env.PIPE.get(env.PIPE.idFromName(m[1])).fetch(r);
      if (u.pathname !== '/meet' && u.pathname !== '/find') return new Response('Not found', { status: 404 }); r.headers.set('x-place', String(q.cf?.continent ?? '')); return env.HUB.get(env.HUB.idFromName('one')).fetch(r);
    }
    const r = await api(q, env, u.pathname, from).catch(refuse), h = new Headers(r.headers); for (const [k, v] of Object.entries(cors)) h.set(k, v); h.set('x-content-type-options', 'nosniff'); return new Response(r.body, { status: r.status, headers: h });
  },
  async scheduled(_: ScheduledController, env: Env) { await sweep(env); },
} satisfies ExportedHandler<Env>;
