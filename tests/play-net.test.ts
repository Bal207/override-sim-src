import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http, { type Server } from 'node:http';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { NET, PlayServer } from '../server/play/play.ts';
import { WAIT } from '../server/play/lobby.ts';
import { nearby, site } from '../server/play/site.ts';
import { DEFAULT_ROBOT, newSensor } from '../src/core/robot.ts';
import { BTN } from '../src/core/session.ts';
import { CLOSED, Unpacker, heed, VERSION, type FromServer, type ToServer } from '../src/net/messages.ts';
import type { Status } from '../src/worker/protocol.ts';

const clean: (() => void)[] = []; afterEach(() => { for (const f of clean.splice(0)) f(); });
const NAME = 'some-words.trycloudflare.com', nap = (ms: number) => new Promise(r => setTimeout(r, ms));
async function serve(o: { publicHost?: string; secret?: string; lan?: boolean } = {}) {
  const top = mkdtempSync(path.join(os.tmpdir(), 'play-')), dir = path.join(top, 'site'); mkdirSync(path.join(dir, 'assets'), { recursive: true }); writeFileSync(path.join(dir, 'index.html'), '<p>page</p>'); writeFileSync(path.join(dir, 'assets/a.js'), '1'); writeFileSync(path.join(dir, 'assets/big.js'), 'x = 1; '.repeat(1000)); writeFileSync(path.join(dir, 'notes.txt'), 'private'); writeFileSync(path.join(top, 'secret.json'), '{}');
  const play = new PlayServer({ secret: o.secret, fields: 2, links: () => ['http://link'] }), s: Server = site({ dir, port: 0, lan: !!o.lan, publicHost: o.publicHost ?? null, play }); await new Promise(r => s.once('listening', r)); clean.push(() => { play.close(); s.closeAllConnections(); s.close(); rmSync(top, { recursive: true }); }); return { play, port: (s.address() as AddressInfo).port };
}
const get = (port: number, url: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<{ code: number; text: string }>((ok, no) => { const r = http.request({ port, host: '127.0.0.1', path: url, method, headers: { host: `localhost:${port}`, ...headers } }, m => { let t = ''; m.on('data', d => { t += d; }); m.on('end', () => ok({ code: m.statusCode!, text: t })); }); r.on('error', no); r.end(); });
class Page {
  got: FromServer[] = []; closed: number | null = null; /** tells the server which frames arrived, as the page does */ tells = true; private n = 0; frames = 0; size = 0; status: Partial<Status> = {}; private u = new Unpacker(); ws: WebSocket;
  constructor(port: number, o: { origin?: string; host?: string; path?: string; headers?: Record<string, string>; hello?: Partial<Extract<ToServer, { t: 'hello' }>> | null } = {}) {
    const host = o.host ?? `localhost:${port}`; this.ws = new WebSocket(`ws://127.0.0.1:${port}${o.path ?? '/play'}`, { headers: { host, origin: o.origin ?? `http://${host}`, ...o.headers } }); clean.push(() => this.ws.terminate());
    this.ws.on('open', () => { if (o.hello !== null) this.say({ t: 'hello', v: VERSION, name: 'P', ...o.hello }); }); this.ws.on('error', () => {}); this.ws.on('close', c => { this.closed = c; });
    this.ws.on('message', (d, bin) => { if (bin) { if (++this.n % 5 === 0 && this.tells && this.ws.readyState === 1) this.say({ t: 'got', n: this.n }); const f = this.u.unpack(new Uint8Array(d as Buffer).buffer as ArrayBuffer); if (f) { this.frames++; this.size = f.buf.length; } return; } const m = JSON.parse(String(d)) as FromServer; this.got.push(m); if (m.t === 'status') this.status = heed(this.status.robots ? (this.status as Status) : null /* as the page does */, m) ?? {}; });
  }
  say(m: ToServer | string | Buffer) { this.ws.send(typeof m === 'string' || Buffer.isBuffer(m) ? m : JSON.stringify(m)); }
  async until(f: () => unknown, ms = 25000) { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`waited too long: ${f}`); await nap(10); } }
  last<T extends FromServer['t']>(t: T) { return this.got.filter(m => m.t === t).at(-1) as Extract<FromServer, { t: T }> | undefined; }
  welcome() { return this.until(() => this.last('welcome')); } end() { return this.until(() => this.closed !== null); }
}
describe('what other computers can reach', () => {
  it('the page and nothing else', async () => {
    const { port } = await serve({ lan: true }); expect(await get(port, '/')).toEqual({ code: 200, text: '<p>page</p>' }); expect((await get(port, '/assets/a.js')).code).toBe(200);
    for (const u of ['/api/projects', '/api/build', '/api/pick', '/src/ui/main.ts', '/server/main.ts', '/package.json', '/notes.txt', '/@fs/etc/passwd', '/@vite/client', '/../secret.json', '/%2e%2e/secret.json', '/assets/../../secret.json', '//etc/passwd', '/robot']) expect((await get(port, u)).code, u).toBe(404);
    for (const m of ['POST', 'PUT', 'DELETE']) expect((await get(port, '/api/build', {}, m)).code).toBe(405);
  });
  it('smaller where the browser can, and only once', async () => {
    const { port } = await serve(), big = 'x = 1; '.repeat(1000), ask = (h: Record<string, string>) => new Promise<{ code: number; h: http.IncomingHttpHeaders; body: Buffer }>(ok => http.get({ port, host: '127.0.0.1', path: '/assets/big.js', headers: { host: `localhost:${port}`, ...h } }, m => { const l: Buffer[] = []; m.on('data', d => l.push(d)); m.on('end', () => ok({ code: m.statusCode!, h: m.headers, body: Buffer.concat(l) })); }));
    let r = await ask({ 'accept-encoding': 'gzip, br' }); for (let i = 0; i < 100 && !r.h['content-encoding']; i++) { await nap(20); r = await ask({ 'accept-encoding': 'gzip, br' }); } expect(r.h['content-encoding']).toBe('br'); expect(r.body.length).toBeLessThan(200); expect(brotliDecompressSync(r.body).toString()).toBe(big); expect((await ask({ 'accept-encoding': 'gzip' })).h['content-encoding']).toBe('gzip'); expect((await ask({})).body.toString()).toBe(big);
    const again = await ask({ 'accept-encoding': 'br', 'if-none-match': r.h.etag! }); expect(again.code).toBe(304); expect(again.body.length).toBe(0);
  });
  it('not under a foreign name, not from the internet', async () => {
    const { port } = await serve({ lan: true }); for (const h of ['evil.example', `evil.example:${port}`, NAME, 'localhost:1']) expect((await get(port, '/', { host: h })).code, h).toBe(403);
    for (const a of ['192.168.1.4', '::ffff:10.0.0.2', '172.31.1.1', '100.101.2.3', '127.0.0.1', '::1', 'fe80::1', 'fd00::2']) expect(nearby(a), a).toBe(true); for (const a of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '192.169.0.1', '2001:db8::1', '', '10.0.0']) expect(nearby(a), a).toBe(false);
  });
  it('the program socket stays closed, and other sites cannot use the match socket', async () => {
    const { port } = await serve({ lan: true }); for (const o of [{ path: '/robot?id=x' }, { path: '/' }, { origin: 'http://evil.example' }, { origin: '' }, { host: 'evil.example' }]) { const p = new Page(port, o); await p.end(); expect(p.got).toHaveLength(0); }
    const ok = new Page(port); await ok.welcome(); await ok.until(() => ok.last('lobby')); expect(ok.last('lobby')!.links).toEqual([]); // only the host sees the links
  });
});
describe('limits', () => {
  it('closes on floods, large and binary messages', async () => {
    const { port } = await serve(), a = new Page(port), b = new Page(port), c = new Page(port), d = new Page(port); await Promise.all([a, b, c, d].map(p => p.welcome())); for (let i = 0; i < NET.burst * 3; i++) a.say({ t: 'ping', at: 1 }); b.say(`"${'x'.repeat(NET.bytes)}"`); c.say(Buffer.from([1, 2, 3])); for (let i = 0; i < NET.bad + 2; i++) d.say('nonsense'); await Promise.all([a, b, c, d].map(p => p.end())); expect([a.closed, b.closed, c.closed, d.closed]).toEqual([CLOSED.abuse, 1009, CLOSED.abuse, CLOSED.abuse]);
    const e = new Page(port); await e.welcome();
  });
  it('allows only some connections from one address, and none that say nothing', async () => {
    const { port } = await serve(), l = Array.from({ length: NET.perAddress }, () => new Page(port)); await Promise.all(l.map(p => p.welcome())); const more = new Page(port); await more.end(); expect(more.got).toHaveLength(0); l[0].ws.close(); await l[0].end(); await nap(200);
    const quiet = new Page(port, { hello: null }); await quiet.end(); expect(quiet.closed).toBe(CLOSED.abuse);
  });
  it('keeps a connection that stands still for a while, and gives up on a dead one', async () => {
    const { port, play } = await serve(), a = new Page(port), sock = () => (a.ws as unknown as { _socket: net.Socket })._socket, on = () => [...play.lobby.players][0].online; await a.welcome(); sock().pause(); await nap(5000); expect(on()).toBe(true); sock().resume(); a.say({ t: 'ping', at: 5 }); await a.until(() => a.last('pong')); const was = NET.dead; NET.dead = 1500; clean.push(() => { NET.dead = was; }); sock().pause(); await a.until(() => !on(), 8000); expect(play.lobby.players.size).toBe(1);
  }, 30000);
  it('survives a broken request', async () => { const { port } = await serve(); await new Promise<void>(r => { const s = net.connect(port, '127.0.0.1', () => s.write('GET /play HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n')); s.on('close', () => r()); s.on('error', () => r()); }); expect((await get(port, '/')).code).toBe(200); });
});
describe('behind a tunnel', () => {
  const tunnel = (port: number, from: string, secret?: string) => new Page(port, { host: NAME, origin: `https://${NAME}`, headers: { 'cf-connecting-ip': from }, hello: { secret } });
  it('asks for the join secret', async () => {
    const { port } = await serve({ publicHost: NAME, secret: 'abcdefghij' }); const a = tunnel(port, '1.1.1.1'), b = tunnel(port, '1.1.1.1', 'abcdefghix'), c = tunnel(port, '1.1.1.1', 'abcdefghij'); await Promise.all([a.end(), b.end(), c.welcome()]); expect([a.closed, b.closed]).toEqual([CLOSED.secret, CLOSED.secret]); expect(a.got).toHaveLength(0);
    const hidden = new Page(port); await hidden.end(); expect(hidden.closed).toBe(CLOSED.secret); // a tunnel that rewrites the host name
    const w = new Page(port, { host: NAME, origin: 'https://evil.example' }); await w.end(); expect(w.got).toHaveLength(0); for (let i = 0; i < NET.wrongSecrets; i++) await tunnel(port, '2.2.2.2', 'wrong').end(); const d = tunnel(port, '2.2.2.2', 'abcdefghij'); await d.end(); expect(d.closed).toBe(CLOSED.secret); const e = tunnel(port, '3.3.3.3', 'abcdefghij'); await e.welcome();
  });
  it('counts people by their own address, although all come through one', async () => { const { port } = await serve({ publicHost: NAME, secret: 's' }), l = Array.from({ length: NET.perAddress }, () => tunnel(port, '1.1.1.1', 's')); await Promise.all(l.map(p => p.welcome())); const no = tunnel(port, '1.1.1.1', 's'), yes = tunnel(port, '4.4.4.4', 's'); await yes.welcome(); await no.end(); });
});
describe('a real match', () => {
  it('lets a routine use the sensors of the robot, rests when a line falls behind', async () => {
    WAIT.count = 0.3; const { port } = await serve(), a = new Page(port, { hello: { name: 'Ann' } }), cfg = { ...DEFAULT_ROBOT, sensors: [...DEFAULT_ROBOT.sensors, { ...newSensor('distance', 11, '', ''), x: 6 }, newSensor('gps', 12, '', '')] }; await a.welcome(); a.say({ t: 'create', size: 1, fill: 'easy', robot: cfg }); a.say({ t: 'ready', on: true, robot: cfg });
    await a.until(() => a.status.phase === 'driver'); expect(a.last('match')!.setup.robots[a.last('match')!.setup.you!].config.sensors).toEqual(cfg.sensors); const s = () => a.status.robots![a.last('match')!.setup.you!].sensors; await a.until(() => s().length === 3 && / mm|nothing/.test(s()[1]) && / in/.test(s()[2])); expect(a.status.robots!.filter(r => r.sensors.length)).toHaveLength(1);
    a.tells = false; await nap(1500); const n = a.frames, told = a.status.clock; await nap(600); expect(a.frames).toBe(n); expect(a.status.clock).toBe(told); a.tells = true; a.say({ t: 'got', n: 1e9 }); await a.until(() => a.frames > n + 60 && a.status.clock! < told! - 1 && s().length === 3, 8000);
  }, 60000);
  it('begins with autonomous when both want it: a routine for one, the computer for the other, then the drivers', async () => {
    WAIT.count = 0.5; const { port } = await serve(), a = new Page(port, { hello: { name: 'Ann' } }), b = new Page(port, { hello: { name: 'Ben' } }), both = [a, b]; await Promise.all(both.map(p => p.welcome())); for (const p of both) p.say({ t: 'queue', size: 1, fill: null, auton: true, robot: DEFAULT_ROBOT }); await a.until(() => a.last('lobby')?.room?.auton && b.last('lobby')?.room);
    a.say({ t: 'ready', on: true, robot: DEFAULT_ROBOT, plan: { by: 'routine', routine: { name: 'r', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'move', x: -50, y: -6, heading: 90 }] } } }); b.say({ t: 'ready', on: true, robot: DEFAULT_ROBOT, plan: { by: 'computer' } });
    await Promise.all(both.map(p => p.until(() => p.status.phase === 'auton' && p.frames > 5))); const ia = a.last('match')!.setup.you!, ib = b.last('match')!.setup.you!, sign = a.last('match')!.setup.robots[ia].alliance === 'red' ? 1 : -1; expect(b.last('match')!.setup.robots[ia].routine).toBeNull(); a.say({ t: 'pad', pad: { axes: [0, 127, 0, 0], buttons: 0, face: null } }); // sticks do nothing yet
    await b.until(() => !!b.status.robots![ib].doing); await a.until(() => { const r = a.status.robots![ia]; return Math.hypot(sign * r.x + 50, sign * r.y + 6) < 2 && r.speed < 2; }); await a.until(() => a.status.phase === 'pause'); const r = a.status.robots![ia]; expect(Math.hypot(sign * r.x + 50, sign * r.y + 6)).toBeLessThan(2.5); const t = Date.now(); await a.until(() => a.status.phase === 'driver'); expect(Date.now() - t).toBeGreaterThan(2000); expect(Date.now() - t).toBeLessThan(6000); expect(a.status.clock).toBeGreaterThan(103);
    for (let i = 0; i < 25; i++) { b.say({ t: 'pad', pad: { axes: [0, 0, 80, 0], buttons: 0, face: null } }); await nap(40); } expect(b.status.robots![ib].doing || '').toBe('');
  }, 60000);
  it('stops a routine by what a sensor of the robot sees', async () => {
    WAIT.count = 0.3; const { port } = await serve(), a = new Page(port), cfg = { ...DEFAULT_ROBOT, sensors: [...DEFAULT_ROBOT.sensors, { ...newSensor('distance', 11, '', ''), x: -6.3, y: 0, z: 9, yaw: 180 }] }; await a.welcome(); a.say({ t: 'create', size: 1, fill: null, auton: true, robot: cfg }); const b = new Page(port); await b.welcome(); await a.until(() => a.last('lobby')?.room); b.say({ t: 'join', code: a.last('lobby')!.room!.code, robot: DEFAULT_ROBOT });
    await a.until(() => a.last('lobby')!.room!.seats.every(s => s.name)); b.say({ t: 'ready', on: true, robot: DEFAULT_ROBOT, plan: { by: 'still' } }); a.say({ t: 'ready', on: true, robot: cfg, plan: { by: 'routine', routine: { name: 'r', start: { x: -58, y: -6, heading: 90 }, steps: [{ t: 'seek', dir: 'forward', speed: 0.3, most: 30, stop: true, on: { c: 'sensor', at: { kind: 'distance', port: 11 }, read: 'dist', cmp: 'gt', v: 15 } }] } } });
    await a.until(() => a.status.phase === 'auton'); const i = a.last('match')!.setup.you!, sign = a.last('match')!.setup.robots[i].alliance === 'red' ? 1 : -1, x = () => sign * a.status.robots![i].x; await a.until(() => a.status.robots![i].speed > 3); await a.until(() => a.status.robots![i].speed < 0.5); expect(b.status.robots![i].sensors).toEqual([]); expect(x()).toBeGreaterThan(-52); expect(x()).toBeLessThan(-44); // 15 in from the wall behind it, not the 30 it may go at most
  }, 60000);
  it('runs for two people, who both turn a toggle; hands over and gives back', async () => {
    WAIT.count = 0.5; const { port, play } = await serve(), a = new Page(port, { hello: { name: 'Ann' } }), b = new Page(port, { hello: { name: 'Ben' } }), both = [a, b]; await Promise.all(both.map(p => p.welcome())); for (const p of both) p.say({ t: 'queue', size: 1, fill: null, robot: DEFAULT_ROBOT }); await a.until(() => a.last('lobby')?.room && b.last('lobby')?.room); for (const p of both) p.say({ t: 'ready', on: true, robot: DEFAULT_ROBOT });
    await Promise.all(both.map(p => p.until(() => p.status.phase === 'driver' && p.frames > 20))); const ia = a.last('match')!.setup.you!, ib = b.last('match')!.setup.you!; expect([ia, ib].sort()).toEqual([0, 1]); expect(a.last('match')!.setup.robots[ib].player).toBe('Ben'); expect(a.size).toBe(b.size); expect(a.status.robots![ib].motors).toHaveLength(0); expect(a.status.robots![ia].motors.length).toBeGreaterThan(0);
    const lone = { x: b.status.robots![ib].x, y: b.status.robots![ib].y };
    // Each backs up to the toggle in the middle of the own wall, then taps the key. Press and release go out together, as after a hiccup of the line.
    const turn = async (p: Page, i: number) => {
      const red = p.last('match')!.setup.robots[i].alliance === 'red', q = red ? 'W' : 'E', pad = (lx: number, ly: number, buttons = 0) => p.say({ t: 'pad', pad: { axes: [lx, ly, 0, 0], buttons, face: null } });
      await p.until(() => { const r = p.status.robots![i], side = (red ? 1 : -1) * r.y; if (Math.abs(r.y) < 1.2 && Math.abs(r.x) > 59) return true; pad(Math.max(-60, Math.min(60, side * 12)), Math.abs(r.y) < 2 ? -50 : 0); return false; }); for (let k = 0; k < 12; k++) { pad(0, -30); await nap(40); } expect(p.status.toggles![q]).toBe('Y'); pad(0, -20, BTN.LEFT); pad(0, -20); await Promise.all(both.map(o => o.until(() => o.status.toggles![q] === (red ? 'R' : 'B')))); pad(0, 0);
    };
    await turn(a, ia); expect(Math.hypot(a.status.robots![ib].x - lone.x, a.status.robots![ib].y - lone.y)).toBeLessThan(1.5); await turn(b, ib);
    const token = a.last('welcome')!.token; a.ws.terminate(); await b.until(() => b.last('lobby')!.room!.seats[ia].ai === 'medium'); const f = b.frames; await b.until(() => b.frames > f + 20 && !!b.status.robots![ia].doing);
    const a2 = new Page(port, { hello: { name: 'x', token } }); await a2.until(() => a2.last('match') && a2.frames > 10); expect(a2.last('match')!.setup.you).toBe(ia); expect(a2.last('match')!.startsIn).toBe(0); await b.until(() => b.last('lobby')!.room!.seats[ia].ai === null); expect(play.lobby.players.size).toBe(2);
  });
});
