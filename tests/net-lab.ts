// What the browser tests of multiplayer need: a small MQTT broker, a server for static files, a bad line for UDP and Chrome.
import { spawn, type ChildProcess } from 'node:child_process';
import dgram from 'node:dgram';
import { createReadStream, existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import WebSocket, { WebSocketServer } from 'ws';

export const nap = (ms: number) => new Promise(r => setTimeout(r, ms));
export const CHROME = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync) ?? null;
/** Enough of MQTT for one room: connect, subscribe, publish. Remembers all it saw, as a curious broker would. */
export async function broker(port = 0) {
  const wss = new WebSocketServer({ port, host: '127.0.0.1', handleProtocols: () => 'mqtt' }), subs = new Map<WebSocket, Set<string>>(), seen: { topic: string; body: Buffer }[] = []; await new Promise(r => wss.once('listening', r));
  wss.on('connection', ws => {
    subs.set(ws, new Set()); ws.on('close', () => subs.delete(ws)); ws.on('error', () => {});
    ws.on('message', (d: Buffer) => { let i = 1, n = 0, k = 0; do n += (d[i] & 127) * 128 ** k++; while (d[i++] > 127); const b = d.subarray(i, i + n), kind = d[0] >> 4; if (kind === 1) ws.send(Buffer.from([0x20, 2, 0, 0])); else if (kind === 8) { const l = b.readUInt16BE(2); subs.get(ws)!.add(b.toString('utf8', 4, 4 + l)); ws.send(Buffer.from([0x90, 3, b[0], b[1], 0])); } else if (kind === 3) { const topic = b.toString('utf8', 2, 2 + b.readUInt16BE(0)); seen.push({ topic, body: Buffer.from(b.subarray(2 + b.readUInt16BE(0))) }); for (const [o, s] of subs) if (s.has(topic)) o.send(d); } else if (kind === 12) ws.send(Buffer.from([0xd0, 0])); });
  });
  return { url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}`, seen, topics: () => [...subs.values()].flatMap(s => [...s]), close: () => { for (const c of wss.clients) c.terminate(); wss.close(); } };
}
/** Serves a folder below `/some/folder/`, with no special headers, like a free static host. */
export async function files(dir: string, port = 0): Promise<{ url: string; asked: string[]; bytes: () => number; close(): void }> {
  const T: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' }, asked: string[] = []; let bytes = 0;
  const s: Server = createServer((q, r) => { const u = (q.url ?? '').split('?')[0]; asked.push(u); const f = path.join(dir, u.replace(/^\/some\/folder\//, '') || 'index.html'); if (!u.startsWith('/some/folder/') || u.includes('..') || !existsSync(f) || !statSync(f).isFile()) return void r.writeHead(404).end(); bytes += statSync(f).size; r.writeHead(200, { 'content-type': T[path.extname(f)] ?? 'application/octet-stream' }); createReadStream(f).pipe(r); });
  s.listen(port, '127.0.0.1'); await new Promise(r => s.once('listening', r)); return { url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/some/folder/`, asked, bytes: () => bytes, close: () => { s.closeAllConnections(); s.close(); } };
}
/** A bad line. Pages send everything for each other through here, and it comes late or not at all. */
export async function badLine(o: { /** ms, one way */ delay: number; jitter: number; loss: number; cut?: boolean }) {
  const ways = new Map<string, dgram.Socket>(), count = { sent: 0, lost: 0, bytes: 0 };
  const to = async (ip: string, port: number) => { const k = `${ip}:${port}`; let s = ways.get(k); if (!s) { s = dgram.createSocket('udp4'); ways.set(k, s); let other: { address: string; port: number } | null = null; const me = s; s.on('error', () => {}); s.on('message', (m, from) => { const back = from.port === port; if (!back) other = from; const t = back ? other : { address: ip, port }; count.sent++; count.bytes += m.length; if (!t) return; if (o.cut || Math.random() < o.loss) { count.lost++; return; } setTimeout(() => { try { me.send(m, t.port, t.address); } catch { /* closed */ } }, o.delay + Math.random() * o.jitter); }); await new Promise<void>(r => s!.bind(0, '127.0.0.1', r)); } return s.address().port; };
  const http = createServer(async (q, r) => { const u = new URL(q.url!, 'http://x'); r.writeHead(200, { 'access-control-allow-origin': '*' }).end(String(await to(u.searchParams.get('ip')!, +u.searchParams.get('port')!))); }); http.listen(0, '127.0.0.1'); await new Promise(r => http.once('listening', r)); const at = `http://127.0.0.1:${(http.address() as AddressInfo).port}/`;
  /** For the page: what it learns about the other side points here instead. */
  const script = `{ const P = RTCPeerConnection.prototype, fix = async l => { const p = l.split(' '); if (p[2]?.toLowerCase() !== 'udp' || !/^[0-9.]+$/.test(p[4])) return null; const q = await (await fetch('${at}?ip=127.0.0.1&port=' + p[5])).text(); p[4] = '127.0.0.1'; p[5] = q; return p.join(' '); }, add = P.addIceCandidate, set = P.setRemoteDescription;
    P.addIceCandidate = async function (c) { const l = c?.candidate && await fix(c.candidate); if (l) return add.call(this, { ...c, candidate: l }); }; P.setRemoteDescription = async function (d) { const out = []; for (const l of d.sdp.split('\\r\\n')) { if (!l.startsWith('a=candidate:')) out.push(l); else { const f = await fix(l.slice(2)); if (f) out.push('a=' + f); } } return set.call(this, { type: d.type, sdp: out.join('\\r\\n') }); }; }`;
  return { o, count, script, close: () => { for (const s of ways.values()) s.close(); http.closeAllConnections(); http.close(); } };
}
/** A browser of its own, with its own profile, like another computer. */
export async function chrome(url: string, init: string, o: { size?: [number, number]; flags?: string[] } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'net-lab-')), [w, hh] = o.size ?? [1280, 860], p: ChildProcess = spawn(CHROME!, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${w},${hh}`, '--no-first-run', '--mute-audio', '--disable-features=WebRtcHideLocalIpsWithMdns', ...(process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : []), ...(o.flags ?? []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const base = await new Promise<string>((r, no) => { let b = ''; p.stderr!.on('data', d => { b += d; const m = /ws:\/\/([^/]+)\//.exec(b); if (m) r(m[1]); }); p.once('exit', () => no(new Error('Chrome did not start'))); });
  const errors: string[] = [], warned: string[] = [];
  async function attach(target: { webSocketDebuggerUrl: string }) {
    const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(r => ws.once('open', r)); let id = 0; const wait = new Map<number, (v: any) => void>();
    const send = (method: string, params: object = {}): Promise<any> => new Promise((r, no) => { const i = ++id, tm = setTimeout(() => no(new Error(`no answer to ${method}`)), 20000); wait.set(i, v => { clearTimeout(tm); r(v); }); ws.send(JSON.stringify({ id: i, method, params }), e => { if (e) no(e); }); });
    ws.on('message', m => { const j = JSON.parse(String(m)); if (j.id) { wait.get(j.id)?.(j); wait.delete(j.id); } else if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.exception?.description ?? j.params.exceptionDetails.text); else if (j.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(j.params.type)) (j.params.type === 'error' ? errors : warned).push(j.params.args.map((a: any) => a.value ?? a.description).join(' ')); else if (j.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true }); });
    await send('Runtime.enable'); await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: init });
    const ev = async (x: string): Promise<any> => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${x}})()`, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? 'eval failed'); return r.result?.result?.value; };
    const get = (x: string) => ev(`return (${x})`), until = async (x: string, ms = 30000) => { const t0 = Date.now(); for (;;) { try { if (await get(`!!(${x})`)) return Date.now() - t0; } catch { /* reloading */ } if (Date.now() - t0 > ms) throw new Error(`waited too long: ${x}\n${await get('document.querySelector(".panel")?.innerText').catch(() => '')}\n${errors.join('\n')}`); await nap(50); } };
    return { send, ev, get, until, go: (u: string) => send('Page.navigate', { url: u }), reload: () => send('Page.reload'), text: () => get('document.querySelector(".panel").innerText'),
      click: (t: string) => until(`(() => { const b = [...document.querySelectorAll('button')].find(b => (b.textContent.trim() === ${JSON.stringify(t)} || b.querySelector('b')?.textContent === ${JSON.stringify(t)}) && b.offsetParent && !b.disabled); b?.click(); return b; })()`, 8000),
      key: (code: string, down: boolean) => send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: /^Key/.test(code) ? code.slice(3).toLowerCase() : code, windowsVirtualKeyCode: /^Key/.test(code) ? code.charCodeAt(3) : 0 }), shot: async (f: string) => { const r = await send('Page.captureScreenshot', { format: 'png' }); writeFileSync(f, Buffer.from(r.result.data, 'base64')); } };
  }
  const list = async () => (await (await fetch(`http://${base}/json`)).json()) as { type: string; id: string; webSocketDebuggerUrl: string }[], first = (await list()).find(x => x.type === 'page')!, page = await attach(first); if (url) await page.go(url.includes('#') ? url : `${url}#setup`); // past the start screen, see tests/shell.test.ts for that
  return { ...page, errors, warned, base, first, attach, list, pid: p.pid!, kill: () => p.kill('SIGKILL'), close: async () => { p.kill(); await new Promise<void>(r => { if (p.exitCode !== null || p.signalCode) r(); else { p.once('exit', () => r()); setTimeout(r, 3000); } }); await nap(100); try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* Chrome still writes */ } } };
}
export const setPlaces = (brokers: string[]) => `globalThis.__places = ${JSON.stringify({ brokers, ice: [] })};`;
/** The way to multiplayer: the choice on the start screen. */
export const toFriends = (p: { until: (x: string, ms?: number) => Promise<number> }) => p.until(`(() => { const b = document.querySelector('.home-list [data-id=online]'); b?.click(); return b; })()`, 8000);
/** Out of a match over the network, through its menu. */
export const leaveMatch = async (p: { click: (t: string) => Promise<number> }) => { await p.click('Menu'); await p.click('Leave the match'); };
