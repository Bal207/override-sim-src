// Local server: serves the app, builds PROS projects and connects each running robot program to the browser.
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer as vite } from 'vite';
import { WebSocketServer } from 'ws';
import { build, isProsProject, CACHE } from './build.ts';
import { Program } from './program.ts';
import { randomInt } from 'node:crypto';
import { bundle } from './play/bundle.ts';
import { PlayServer } from './play/play.ts';
import { myAddresses, site, type SiteOptions } from './play/site.ts';
import { openTunnel } from './play/tunnel.ts';

const ROOT = path.resolve(import.meta.dirname, '..'), PORT = +(process.env.PORT ?? 5180), RECENT = path.join(CACHE, 'recent.json');
// Other players are let in only on request. They get a second listener that serves nothing but the finished page and the match socket.
const argv = process.argv.slice(2), at = argv.indexOf('--public'), FRIENDS = argv.includes('--friends'), PLAY_PORT = +(process.env.PLAY_PORT ?? 5190), PUBLIC = at < 0 ? null : (argv[at + 1] ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''), odd = argv.find((a, i) => !['--lan', '--public', '--friends'].includes(a) && !(at >= 0 && i === at + 1));
if (odd || (PUBLIC !== null && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(PUBLIC))) { console.error(odd ? `Unknown option ${odd}.` : 'Start your tunnel first and give the address it printed, for example: npm run host:internet some-words.trycloudflare.com'); process.exit(1); }
if (PORT === PLAY_PORT) { console.error('PORT and PLAY_PORT must differ: the code tools never share a port with other players.'); process.exit(1); }
const door: Omit<SiteOptions, 'play' | 'dir'> = { port: PLAY_PORT, lan: argv.includes('--lan'), publicHost: PUBLIC, tunnel: FRIENDS }, secret = PUBLIC || FRIENDS ? Array.from({ length: 10 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[randomInt(31)]).join('') : null;
const links = () => [...(door.publicHost ? [`https://${door.publicHost}/#join=${secret}`] : []), ...(door.lan ? myAddresses().map(a => `http://${a}:${PLAY_PORT}`) : [])], play = new PlayServer({ secret, links });
const bins = new Map<string, string>();
const recent = (): string[] => { try { return JSON.parse(readFileSync(RECENT, 'utf8')); } catch { return []; } };
/** PROS projects next to this one, plus any built before. */
function projects() {
  const out = new Set(recent().filter(isProsProject));
  const scan = (d: string, depth: number) => {
    if (isProsProject(d)) { out.add(d); return; } if (!depth) return;
    try { for (const e of readdirSync(d, { withFileTypes: true })) if (e.isDirectory() && !/^(\.|node_modules)/.test(e.name)) scan(path.join(d, e.name), depth - 1); } catch { /* unreadable folder */ }
  };
  scan(path.dirname(ROOT), 3); return [...out];
}
const http = createServer();
const app = await vite({ root: ROOT, server: { middlewareMode: true, hmr: { server: http } }, appType: 'spa' });
// This server compiles and runs code, so only pages it served itself may talk to it.
const HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const local = (h: { host?: string; origin?: string }) => HOSTS.has(h.host ?? '') && (!h.origin || HOSTS.has(h.origin.replace(/^http:\/\//, '')));
http.on('request', async (req, res) => {
  if (!local(req.headers)) { res.writeHead(403).end(); return; }
  if (!req.url?.startsWith('/api/')) return app.middlewares(req, res);
  const send = (v: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v)); };
  try {
    if (req.url === '/api/projects') return send(projects());
    if (req.method !== 'POST' || !req.headers.origin) { res.writeHead(405).end(); return; }
    let body = ''; for await (const c of req) if ((body += c).length > 1e5) throw new Error('Request too large');
    if (req.url === '/api/pick') return execFile('osascript', ['-e', 'POSIX path of (choose folder with prompt "Choose a PROS project folder")'], (e, out) => send({ dir: e ? null : out.trim().replace(/\/$/, '') }));
    if (req.url === '/api/build') {
      const dir = String(JSON.parse(body).dir), r = await build(dir);
      if (r.ok) { bins.set(path.basename(path.dirname(r.bin!)) + path.basename(r.bin!), r.bin!); mkdirSync(CACHE, { recursive: true }); writeFileSync(RECENT, JSON.stringify([dir, ...recent().filter(d => d !== dir)].slice(0, 8))); }
      return send({ ok: r.ok, id: r.ok ? path.basename(path.dirname(r.bin!)) + path.basename(r.bin!) : undefined, errors: r.errors.slice(0, 60), log: r.log.slice(0, 40000), ms: r.ms });
    }
    res.writeHead(404).end();
  } catch (e) { res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: (e as Error).message })); }
});
const wss = new WebSocketServer({ noServer: true });
http.on('upgrade', (req, sock, head) => {
  if (!local(req.headers)) return void sock.destroy();
  const u = new URL(req.url!, 'http://x'); if (u.pathname === '/play' && req.headers.origin) return play.accept(req, sock, head, { address: 'here', own: true, guarded: false }); if (u.pathname !== '/robot') return; // Vite handles its own socket
  const bin = bins.get(u.searchParams.get('id') ?? ''); if (!bin || !existsSync(bin)) return void sock.destroy();
  wss.handleUpgrade(req, sock, head, ws => {
    const out: string[] = [], p = new Program(bin, s => { if (out.length < 200) out.push(...s.split('\n').filter(Boolean)); });
    ws.on('message', async m => { const r = await p.exchange(String(m)); ws.send(r + out.splice(0).map(l => 'l ' + l + '\n').join('')); if (p.exited) ws.close(); });
    ws.on('close', () => p.kill());
  });
});
http.on('error', e => { console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Is the simulator already open? ${FRIENDS ? 'Stop it with Ctrl+C in its Terminal window, then run npm run friends again.' : 'Otherwise run: PORT=5181 npm start'}` : e.message); process.exit(1); });
const url = `http://localhost:${PORT}`, show = (at = url) => { if (!process.env.NO_OPEN && process.platform === 'darwin') spawn('open', [at]); };
let closeTunnel = () => {}, stopping = false; const stop = () => { if (stopping) return; stopping = true; closeTunnel(); play.close('The host stopped the simulator.'); setTimeout(() => process.exit(0), 200); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, stop);
http.listen(PORT, '127.0.0.1', () => { console.log(`Override Sim is running at ${url}  (Ctrl+C to stop)`); if (!FRIENDS) show(); });
/** Opens the players' port. The page is built first, and in the friends' version the tunnel is up by then. */
const enter = (dir: string) => new Promise<void>(done => { const s = site(Object.assign(door, { dir, play })); s.on('error', e => { console.error((e as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${PLAY_PORT} is already in use. Choose another: PLAY_PORT=5191` : e.message); process.exit(1); }); s.on('listening', () => { play.lobby.refresh(); done(); }); });
/** Tries again when a tunnel that worked has closed. Its new address needs a new link. */
function tunnel(first: () => void, tries = 0) {
  let was = false; const at = Date.now(); closeTunnel = openTunnel(PLAY_PORT, {
    up: host => { was = true; door.publicHost = host; play.lobby.refresh(); if (tries) console.log(`\nThe tunnel is open again, at a new address. Send this link instead:\n\n  ${links()[0]}\n`); first(); },
    down: (why, missing) => {
      door.publicHost = null; play.lobby.refresh(); if (stopping) return; if (!was && !tries) { console.log(missing ? '\nTo play over the internet, install the free tunnel once, then run npm run friends again:\n\n  brew install cloudflared' : `\nNo tunnel to the internet: ${why}`); door.lan = true; return first(); }
      const n = was && Date.now() - at > 60000 ? 1 : tries + 1; if (n > 5) return console.log('The tunnel does not come back. Stop with Ctrl+C and run npm run friends again.'); console.log(`${why} Trying again…`); setTimeout(() => { if (!stopping) tunnel(() => {}, n); }, n * 2000);
    } });
}
if (door.lan || PUBLIC || FRIENDS) {
  if (FRIENDS) { console.log('Getting ready for your friends…'); if (process.platform === 'darwin') spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }).on('error', () => {}); } // a sleeping host ends the match
  const dir = path.join(CACHE, `site-${PLAY_PORT}`); try { await bundle(ROOT, dir); } catch (e) { console.error((e as Error).message); process.exit(1); }
  if (FRIENDS) await new Promise<void>(done => tunnel(done)); await enter(dir); const all = links();
  if (!FRIENDS) console.log(['Other players can join at:', ...all.map(l => `  ${l}`), ...(PUBLIC ? ['Anyone with the https link can join. Send it only to people you want to play with.'] : [])].join('\n'));
  else if (door.publicHost) console.log(`\nSend your friends this link:\n\n  ${all[0]}\n\nIt works anywhere until you stop with Ctrl+C. Whoever has it can join, so send it only to them. If it does not open at once, try again after some seconds.`);
  else console.log(all.length ? `\nFriends in the same network can open:\n\n  ${all[0]}\n${all.length > 1 ? `\nIf that does not work: ${all.slice(1).join(', ')}\n` : ''}` : '\nThis computer is in no network, so nobody can join.'); if (FRIENDS) show(`${url}/#friends`);
}
