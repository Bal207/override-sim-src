// The page's line to the server with profiles, leaderboards and matchmaking (folder cloud/). Without an address, or when it
// does not answer, everything else goes on as before.
/** Address of the server, without a slash at the end. Empty: this page has none. */
const CLOUD = 'https://override-sim.bal207.workers.dev';
/** Tests put their own here before the page starts. One that names other places but no server has none, so it never reaches the real one. */
export const cloudUrl = (): string => { const p = (globalThis as { __places?: { cloud?: string } }).__places; return p ? p.cloud ?? '' : CLOUD; };
export const cloudSocket = (path: string): string => cloudUrl().replace(/^http/, 'ws') + path;
const KEY = 'override-sim-account';
export interface Account { token: string; name: string; team: string }
/** Who is signed in, kept in this browser only. */
export const account = {
  get(): Account | null { try { const a = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Account | null; return a && typeof a.token === 'string' && typeof a.name === 'string' ? a : null; } catch { return null; } },
  set(a: Account | null) { try { if (a) localStorage.setItem(KEY, JSON.stringify(a)); else localStorage.removeItem(KEY); } catch { /* blocked */ } dispatchEvent(new Event('account')); },
};
/** `message` can be shown as it is. `status` 0: the server could not be reached. */
export class CloudError extends Error { constructor(readonly status: number, message: string) { super(message); } }
export async function cloud<T>(method: string, path: string, body?: object | Uint8Array<ArrayBuffer>): Promise<T> {
  const a = account.get(), raw = body instanceof Uint8Array; let r: Response;
  try { r = await fetch(cloudUrl() + path, { method, headers: { ...(a ? { authorization: `Bearer ${a.token}` } : {}), ...(body ? { 'content-type': raw ? 'application/octet-stream' : 'application/json' } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined, signal: AbortSignal.timeout(20000) }); } catch { throw new CloudError(0, 'The server cannot be reached. Check your connection.'); }
  if (!r.ok) { const e = await r.json().catch(() => ({})) as { error?: string }; if (r.status === 401 && a) account.set(null); throw new CloudError(r.status, e.error ?? 'The server had a problem. Try again in a moment.'); }
  return (r.headers.get('content-type')?.includes('json') ? await r.json() : new Uint8Array(await r.arrayBuffer())) as T;
}
