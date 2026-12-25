// The only part of the server that other computers can reach: the built page and the multiplayer socket. It has no code
// for building or running robot programs, and it only knows the files that were in the build folder when it started.
import { createReadStream, readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import type { PlayServer, Visitor } from './play.ts';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.glb': 'model/gltf-binary', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png' };
/** This computer, the local network, and private networks such as Tailscale (100.64.0.0/10). */
export function nearby(a: string) { const v = a.replace(/^::ffff:/, ''), n = v.split('.').map(Number); return v === '::1' || /^f[cd]|^fe[89ab]/i.test(v) || (n.length === 4 && (n[0] === 127 || n[0] === 10 || (n[0] === 172 && n[1] >= 16 && n[1] < 32) || (n[0] === 192 && n[1] === 168) || (n[0] === 169 && n[1] === 254) || (n[0] === 100 && n[1] >= 64 && n[1] < 128))); }
/** Made small once at the start: a friend loads the page through the upload of a home line. */
interface Page { file: string; size: number; type: string; tag: string; br?: Buffer; gzip?: Buffer }
const br = promisify(brotliCompress), gz = promisify(gzip);
async function shrink(pages: Iterable<Page>) { for (const f of new Set(pages)) { if (f.size < 1000 || /font|png/.test(f.type)) continue; const b = readFileSync(f.file); [f.br, f.gzip] = await Promise.all([br(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 9, [constants.BROTLI_PARAM_SIZE_HINT]: b.length } }), gz(b)]); } }
const loopback = (a: string) => /^(::ffff:)?127\.|^::1$/.test(a);
export const myAddresses = () => Object.values(os.networkInterfaces()).flatMap(l => l ?? []).filter(a => a.family === 'IPv4' && !a.internal).map(a => a.address);
export interface SiteOptions { dir: string; port: number; /** let the local network in */ lan: boolean; /** host name of a tunnel that forwards to this computer */ publicHost: string | null; /** a tunnel runs or is about to, so nobody comes in from this computer without the secret */ tunnel?: boolean; play: PlayServer }
export function site(o: SiteOptions): Server {
  const files = new Map<string, Page>(), scan = (d: string, at: string) => { for (const e of readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) scan(f, `${at}${e.name}/`); else if (e.isFile() && TYPES[path.extname(e.name)]) { const { size, mtimeMs } = statSync(f); files.set(at + e.name, { file: f, size, type: TYPES[path.extname(e.name)], tag: `"${size.toString(36)}-${Math.round(mtimeMs).toString(36)}"` }); } } }; scan(o.dir, '/'); const index = files.get('/index.html'); if (index) files.set('/', index); void shrink(files.values()).catch(() => {}); // until then, and without it, files go out as they are
  /** Who this is, or null when they have no business here. Only pages from this very site may connect, whatever name DNS gives it. */
  const visitor = (req: IncomingMessage): Visitor | null => {
    const from = req.socket.remoteAddress ?? '', host = (req.headers.host ?? '').toLowerCase(), own = loopback(from);
    if (o.publicHost && own && host === o.publicHost) { const h = req.headers, one = (v: string | string[] | undefined) => String(v ?? '').split(',').at(-1)!.trim().slice(0, 64); return { address: one(h['cf-connecting-ip']) || one(h['x-forwarded-for']) || 'tunnel', own: false, guarded: true }; } // the tunnel runs here, so its own word about the sender counts
    const name = host.replace(/:\d+$/, ''), port = host.slice(name.length + 1), known = own && ['localhost', '127.0.0.1'].includes(name) || (o.lan && ([...myAddresses(), os.hostname().toLowerCase(), `${os.hostname().toLowerCase().replace(/\.local$/, '')}.local`].includes(name)));
    return known && port === String((req.socket as { localPort?: number }).localPort) && (own || (o.lan && nearby(from))) ? { address: from, own: false, guarded: own && (!!o.publicHost || !!o.tunnel) } : null; // a tunnel that hides the name still needs the secret
  };
  const server = createServer((req, res) => {
    const head = { 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'no-referrer' }; if (!visitor(req)) return void res.writeHead(403, head).end(); if (req.method !== 'GET' && req.method !== 'HEAD') return void res.writeHead(405, head).end();
    const f = files.get((req.url ?? '').split('?')[0]); if (!f) return void res.writeHead(404, head).end();
    const asks = String(req.headers['accept-encoding'] ?? ''), how = f.br && /\bbr\b/.test(asks) ? 'br' : f.gzip && /\bgzip\b/.test(asks) ? 'gzip' : null, body = how && f[how]!, tag = how ? f.tag.replace(/"$/, `-${how}"`) : f.tag, about = { ...head, vary: 'accept-encoding', etag: tag, 'cache-control': req.url!.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
    if (String(req.headers['if-none-match'] ?? '').replace(/^W\//, '') === tag) return void res.writeHead(304, about).end();
    res.writeHead(200, { ...about, 'content-type': f.type, 'content-length': body ? body.length : f.size, ...(how ? { 'content-encoding': how } : {}) }); if (req.method === 'HEAD') return void res.end(); if (body) return void res.end(body); createReadStream(f.file).on('error', () => res.destroy()).pipe(res);
  });
  server.headersTimeout = 10000; server.requestTimeout = 20000; server.maxConnections = 200;
  server.on('upgrade', (req, sock, head) => { sock.on('error', () => sock.destroy()); const who = visitor(req), origin = req.headers.origin ?? ''; if (!who || req.url !== '/play' || origin.replace(/^https?:\/\//, '').toLowerCase() !== (req.headers.host ?? '').toLowerCase()) return void sock.destroy(); o.play.accept(req, sock, head, who); });
  server.listen(o.port, o.lan ? '0.0.0.0' : '127.0.0.1'); return server;
}
