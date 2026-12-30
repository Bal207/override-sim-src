// The server from the folder cloud/, run on this computer: the real code in the runtime that Cloudflare uses, with an empty
// database. Nothing goes to the internet. `CLOUD` is false where its packages are not installed.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createServer, connect, type AddressInfo, type Socket } from 'node:net';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DIR = path.resolve(import.meta.dirname, '../cloud'), pkg = (p: string) => path.join(DIR, 'node_modules', p);
export const CLOUD = existsSync(pkg('miniflare')) && existsSync(pkg('esbuild'));
/** `origins`: pages that may use it. Node itself sends none, which counts as allowed here. */
export async function cloudServer(origins: string[] = [], /** replaces text in rules.ts, to reach a limit sooner */ change: [string, string][] = []) {
  const load = (p: string) => import(/* @vite-ignore */ pathToFileURL(pkg(p)).href), esbuild = await load('esbuild/lib/main.js'), { Miniflare, convertV4MiniflareOptions } = await load('miniflare/dist/src/index.js');
  const built = await (esbuild.build ?? esbuild.default.build)({ entryPoints: [path.join(DIR, 'src/index.ts')], bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'], target: 'es2024', logLevel: 'error', plugins: [{ name: 'change', setup(b: any) { b.onLoad({ filter: /rules\.ts$/ }, (a: { path: string }) => { let t = readFileSync(a.path, 'utf8'); for (const [x, y] of change) { if (!t.includes(x)) throw new Error(`Not in rules.ts: ${x}`); t = t.replace(x, y); } return { contents: t, loader: 'ts' }; }); } }] });
  const mf = new Miniflare(convertV4MiniflareOptions({ modules: true, script: built.outputFiles[0].text, compatibilityDate: '2026-12-01', host: '127.0.0.1', port: 0, cf: false, d1Databases: ['DB'], durableObjects: { HUB: { className: 'Hub', useSQLite: true }, PIPE: { className: 'Pipe', useSQLite: true }, VAULT: { className: 'Vault', useSQLite: true } }, bindings: { ORIGINS: [...origins, ''].join(' '), ADMIN: 'test', SALT: 'salt' } }));
  const url = String(await mf.ready).replace(/\/$/, ''), db = await mf.getD1Database('DB'); for (const f of readdirSync(path.join(DIR, 'migrations')).sort()) for (const s of readFileSync(path.join(DIR, 'migrations', f), 'utf8').replace(/^\s*--.*$/gm, '').split(';')) if (s.trim()) await db.prepare(s).run();
  const call = async (method: string, at: string, body?: object | Uint8Array<ArrayBuffer>, token?: string) => { const r = await fetch(url + at, { method, headers: token ? { authorization: `Bearer ${token}` } : {}, body: body instanceof Uint8Array ? body : body && JSON.stringify(body) }); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() as any : new Uint8Array(await r.arrayBuffer()) as any }; };
  return { url, db, call, /** a new player: what the page keeps */ async player(name: string, team = '') { const r = await call('POST', '/profile', { name, team }); if (r.status !== 201) throw new Error(`No profile: ${JSON.stringify(r)}`); return { token: r.body.token as string, name, team, code: r.body.code as string }; }, close: () => mf.dispose() as Promise<void> };
}
/** Passes TCP on to `url`, not faster than `rate` bytes a second towards whoever connects. */
export async function narrow(url: string, rate: number) {
  const to = new URL(url), all = new Set<Socket>(), s = createServer({ highWaterMark: 4096 }, a => { const b = connect(+to.port, to.hostname); all.add(a); all.add(b); a.pipe(b); b.on('data', d => { b.pause(); a.write(d); setTimeout(() => b.resume(), (d.length / rate) * 1000); }); for (const [x, y] of [[a, b], [b, a]]) { x.on('error', () => {}); x.on('close', () => y.destroy()); } }); s.listen(0, '127.0.0.1'); await new Promise(r => s.once('listening', r));
  return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, close: () => { for (const x of all) x.destroy(); s.close(); } };
}
/** Put into a page before it starts. Without brokers only this server is there to meet at. */
export const setCloud = (url: string, who?: { token: string; name: string; team: string }, brokers: string[] = []) => `globalThis.__places = ${JSON.stringify({ brokers, ice: [], cloud: url })};${who ? `localStorage.setItem('override-sim-account', ${JSON.stringify(JSON.stringify(who))});` : ''}`;
