// Starts the real server on this computer: the code bundled as for Cloudflare, with a real D1 and the real Durable Objects.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { WebSocket } from 'ws';

const ROOT = path.resolve(import.meta.dirname, '..');
export const PAGE = 'http://localhost:5180', KEY = 'test-admin-key';
/** Counts how often the objects start, to see that they slept, and lets a test ask. */
const ENTRY = `import w, { Hub as H, Pipe, Vault } from './src/index.ts'; export { Pipe, Vault };
export class Hub extends H { constructor(c, e) { super(c, e); c.storage.kv.put('births', (c.storage.kv.get('births') ?? 0) + 1); this.c = c; } async births() { return this.c.storage.kv.get('births'); } }
export default { ...w, async fetch(q, env) { if (new URL(q.url).pathname === '/test/births') return Response.json(await env.HUB.get(env.HUB.idFromName('one')).births()); return w.fetch(q, env); } };`;
export async function start(change: [string, string][] = []) {
  const out = await build({ stdin: { contents: ENTRY, resolveDir: ROOT, loader: 'js' }, bundle: true, write: false, format: 'esm', target: 'es2024', external: ['cloudflare:workers'], plugins: [{ name: 'change', setup(b) { b.onLoad({ filter: /rules\.ts$/ }, a => { let t = readFileSync(a.path, 'utf8'); for (const [x, y] of change) { if (!t.includes(x)) throw new Error(`Not in rules.ts: ${x}`); t = t.replace(x, y); } return { contents: t, loader: 'ts' }; }); } }] });
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: out.outputFiles[0].text, compatibilityDate: '2026-12-01', d1Databases: ['DB'], durableObjects: { HUB: { className: 'Hub', useSQLite: true }, PIPE: { className: 'Pipe', useSQLite: true }, VAULT: { className: 'Vault', useSQLite: true } }, bindings: { ORIGINS: `https://bal207.github.io ${PAGE}`, ADMIN: KEY, SALT: 'salt' } }));
  const url = await mf.ready, db = await mf.getD1Database('DB');
  for (const f of readdirSync(path.join(ROOT, 'migrations')).sort()) { const sql = readFileSync(path.join(ROOT, 'migrations', f), 'utf8').replace(/--.*$/gm, ''); await db.batch(sql.split(';').map(s => s.trim()).filter(Boolean).map(s => db.prepare(s))); }
  const call = async (method: string, at: string, o: { token?: string; body?: unknown; raw?: Uint8Array | string; ip?: string; headers?: Record<string, string> } = {}) => {
    const r = await fetch(new URL(at, url), { method, headers: { origin: PAGE, 'cf-connecting-ip': o.ip ?? '10.0.0.1', ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers }, body: (o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body))) as BodyInit | undefined });
    const b = new Uint8Array(await r.arrayBuffer()); let json: any = null; try { json = JSON.parse(new TextDecoder().decode(b)); } catch { /* bytes */ } return { status: r.status, json, bytes: b, headers: r.headers };
  };
  let n = 0; const profile = async (name = `Player ${++n}`, more: object = {}) => { const r = await call('POST', '/profile', { body: { name, ...more }, ip: `10.1.${n >> 8}.${n & 255}` }); if (r.status !== 201) throw new Error(`${r.status} ${JSON.stringify(r.json)}`); return r.json as { code: string; token: string; name: string; team: string }; };
  const lines = new Set<WebSocket>();
  /** A web socket that keeps what it hears. */
  const line = async (at: string, o: { ip?: string; origin?: string; protocol?: string } = {}) => {
    const ws = new WebSocket(new URL(at, url).href.replace('http', 'ws'), o.protocol ? [o.protocol] : [], { origin: o.origin ?? PAGE, headers: { 'cf-connecting-ip': o.ip ?? '10.0.0.1' } }), heard: any[] = [], wake = new Set<() => void>(); let closed: number | null = null; lines.add(ws); ws.binaryType = 'nodebuffer';
    ws.on('message', (d, binary) => { heard.push(binary ? d : d.toString()); for (const f of wake) f(); }); ws.on('close', c => { closed = c; for (const f of wake) f(); });
    /** The code of the close frame, as soon as it is here. The local server ends the connection below it much later. */
    const code = () => { const w = ws as unknown as { _closeFrameReceived: boolean; _closeCode: number }; return closed ?? (w._closeFrameReceived ? w._closeCode : null); };
    await new Promise<void>((ok, no) => { ws.on('open', () => ok()); ws.on('error', no); });
    /** Waits until `f` gives something. */
    const until = <T,>(f: () => T | null | undefined | false, ms = 8000) => new Promise<T>((ok, no) => { const again = setInterval(() => look(), 50), t = setTimeout(() => { wake.delete(look); clearInterval(again); no(new Error(`Nothing came. Heard: ${JSON.stringify(heard).slice(0, 600)}, closed: ${code()}`)); }, ms), look = () => { const v = f(); if (v || v === 0) { clearTimeout(t); clearInterval(again); wake.delete(look); ok(v as T); } }; wake.add(look); look(); });
    const all = () => heard.filter(x => typeof x === 'string' && x[0] === '{').map(x => JSON.parse(x));
    return { ws, heard, all, until, send: (m: object) => ws.send(JSON.stringify(m)), shut: () => until(code), closed: code, go: (ms?: number) => until(() => all().find(m => m.t === 'go')?.code as string, ms), rooms: () => all().filter(m => m.t === 'rooms').at(-1) };
  };
  return { mf, url, db, call, profile, line, sweep: async () => (await mf.getWorker()).scheduled({ cron: '17 4 * * *' }), births: async () => (await call('GET', '/test/births')).json as number, async stop() { for (const w of lines) w.terminate(); await mf.dispose(); } };
}
/** Bytes that look like a replay, and different ones each time. */
export function replay(n = 5000) { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); b.set(new TextEncoder().encode('OSRP')); return b; }
export const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
