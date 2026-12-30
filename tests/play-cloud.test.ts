// Multiplayer with our own server: the pipe for networks without a direct way, matchmaking, and what is told about results.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Finder, readRooms, type OpenRoom } from '../src/net/find.ts';
import { CLOSED, VERSION, type FromServer, type RoomView } from '../src/net/messages.ts';
import { handshake, places, randomId, roomKeys } from '../src/net/meet.ts';
import { PIPE, Pipe } from '../src/net/pipe.ts';
import { report, resultOf } from '../src/net/report.ts';
import { CLOUD, cloudServer, narrow } from './cloud-lab.ts';
import { nap } from './net-lab.ts';

const G = globalThis as unknown as Record<string, unknown>, clean: (() => unknown)[] = [], at = (cloud: string, brokers: string[] = []) => { G.__places = { cloud, brokers, ice: [] }; };
if (!('addEventListener' in globalThis)) { const t = new EventTarget(); for (const k of ['addEventListener', 'removeEventListener', 'dispatchEvent'] as const) G[k] = t[k].bind(t); }
const store = new Map<string, string>(); Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) } });
const signIn = (a: object | null) => (a ? store.set('override-sim-account', JSON.stringify(a)) : store.delete('override-sim-account'));
afterEach(async () => { for (const f of clean.splice(0).reverse()) await f(); delete G.__places; signIn(null); vi.useRealTimers(); });
async function keys() { const r = await roomKeys('ABCDE'), a = await handshake(), b = await handshake(); return [(await a.with(b.pub, r))!, (await b.with(a.pub, r))!] as const; }
/** One end of a pipe, and what happened to it. */
function end(id: string, key: CryptoKey, host: boolean, most = 2e6) { const got: (string | ArrayBuffer)[] = [], times: number[] = []; let open = 0, closed: number | null = null; const p = new Pipe(id, key, host, most, { open: () => { open++; }, data: d => { got.push(d); times.push(performance.now()); }, close: c => { closed = c; } }); clean.push(() => p.close()); return { p, got, times, open: () => open, closed: () => closed }; }
const until = (f: () => unknown, ms = 5000) => vi.waitFor(() => { if (!f()) throw new Error('not yet'); }, { timeout: ms, interval: 10 });

describe('without our server', () => {
  it('nothing changes: the public meeting points only, and no report', () => { G.__places = { brokers: ['ws://one', 'ws://two'], ice: [] }; expect(places().brokers).toEqual(['ws://one', 'ws://two']); signIn({ token: 'x', name: 'A', team: '' }); expect(resultOf(match, room(), { red: 1, blue: 2 })).toBeNull(); });
});
const match = { t: 'match', id: 'ab'.repeat(16), setup: { you: 1, robots: [{ alliance: 'red' }, { alliance: 'blue' }] } } as unknown as Extract<FromServer, { t: 'match' }>;
const room = (o: Partial<RoomView['seats'][0]> = {}) => ({ code: 'ABCDE', seats: [{ side: 'red', name: 'A', ai: null, online: true, ...o }, { side: 'blue', name: 'B', ai: null, online: true }] }) as unknown as RoomView;
describe('what is told about a match', () => {
  it('only a whole one between people', () => {
    at('http://x'); expect(resultOf(match, room(), { red: 1, blue: 2 })).toBeNull(); signIn({ token: 'x', name: 'A', team: '' }); expect(resultOf(match, room(), { red: 1, blue: 2 })).toEqual({ match: match.id, code: 'ABCDE', side: 'blue', red: 1, blue: 2 });
    for (const bad of [{ ai: 'easy' as const }, { name: null }, { online: false }]) expect(resultOf(match, room(bad), { red: 1, blue: 2 })).toBeNull(); expect(resultOf({ ...match, id: undefined }, room(), { red: 1, blue: 2 })).toBeNull(); expect(places().brokers).toEqual(['ws://x/meet']);
  });
  it('takes only rooms that make sense from the list', () => { const r = { code: 'ABCDE', v: VERSION, name: 'A', rating: 1000, size: 1, people: 1, free: 1 }; expect(readRooms([r, { ...r, v: VERSION + 1 }, { ...r, code: '<b>' }, { ...r, free: 0 }, { ...r, size: 3 }, null, 5])).toEqual([{ code: 'ABCDE', game: 'override', name: 'A', rating: 1000, size: 1, people: 1, free: 1 }]); expect(readRooms('x')).toEqual([]); });
  it('is sent again after a failed connection, and stops when the server says no', async () => {
    const say = [500, 0, 429, 200], asked: string[] = [], s = createServer((q, r) => { asked.push(q.url!); const c = say.shift() ?? 400; if (!c) return void q.socket.destroy(); r.writeHead(c, { 'content-type': 'application/json' }).end(JSON.stringify(c === 200 ? { counted: true, rated: true, change: -12 } : { error: 'no' })); }).listen(0, '127.0.0.1'); clean.push(() => { s.closeAllConnections(); s.close(); }); await new Promise(r => s.once('listening', r)); at(`http://127.0.0.1:${(s.address() as AddressInfo).port}`);
    const r = { match: 'a', code: 'ABCDE', side: 'red' as const, red: 1, blue: 2 }; expect(await report(r)).toBe('Rating −12'); expect(asked).toHaveLength(4); expect(await report(r)).toBe(''); expect(asked).toHaveLength(5);
  }, 35000);
});
describe.skipIf(!CLOUD)('a pipe', () => {
  it('carries texts, long texts and pictures in order, and says goodbye', async () => {
    const c = await cloudServer(); clean.push(c.close); at(c.url); const [ka, kb] = await keys(), id = randomId(16), a = end(id, ka, true), b = end(id, kb, false); await until(() => a.open() && b.open()); expect([a.open(), b.open()]).toEqual([1, 1]);
    const long = 'ä€😀x'.repeat(120000); a.p.send('one'); a.p.send(long); a.p.send('three'); a.p.frame(new Uint8Array([1, 2, 3])); b.p.send('back'); await until(() => b.got.length === 4 && a.got.length === 1); expect(b.got[0]).toBe('one'); expect(b.got[1] === long).toBe(true); expect(b.got[2]).toBe('three'); expect([...new Uint8Array(b.got[3] as ArrayBuffer)]).toEqual([1, 2, 3]); expect(a.got).toEqual(['back']);
    a.p.bye(CLOSED.stopped); await until(() => b.closed() !== null); expect(b.closed()).toBe(CLOSED.stopped);
  }, 20000);
  it('ends when a friend says too much, somebody else gets in between, or the other side goes', async () => {
    const c = await cloudServer(); clean.push(c.close); at(c.url); const [ka, kb] = await keys(), [other] = await keys();
    { const id = randomId(16), a = end(id, ka, true, 40000), b = end(id, kb, false); await until(() => a.open() && b.open()); b.p.send('x'.repeat(40001)); await until(() => a.closed() !== null); expect(a.closed()).toBe(CLOSED.abuse); await until(() => b.closed() !== null); expect(b.closed()).toBe(1006); }
    { const id = randomId(16), a = end(id, ka, true), b = end(id, other, false); await until(() => a.open() && b.open()); b.p.send('hello'); await until(() => a.closed() !== null); expect(a.closed()).toBe(CLOSED.abuse); expect(a.got).toEqual([]); }
  }, 20000);
  it('sends about 30 pictures a second, and leaves pictures out on a slow line so that they stay fresh', async () => {
    const c = await cloudServer(); clean.push(c.close); at(c.url); const [ka, kb] = await keys();
    const run = async (url: string, s: number) => { const id = randomId(16); at(c.url); const a = end(id, ka, true); at(url); const b = end(id, kb, false); await until(() => a.open() && b.open()); const t0 = performance.now(), sent: number[] = []; let n = 0; while (performance.now() - t0 < s * 1000) { const f = new Uint8Array(3000); new DataView(f.buffer).setFloat64(0, performance.now()); a.p.frame(f); n++; await nap(8); } await nap(200); b.got.forEach((d, i) => sent.push(b.times[i] - new DataView(d as ArrayBuffer).getFloat64(0))); return { n, rate: b.got.length / s, late: sent.sort((x, y) => x - y)[Math.floor(sent.length * 0.95)] }; };
    const good = await run(c.url, 3), slow = await narrow(c.url, 30000); clean.push(slow.close); const bad = await run(slow.url, 6); console.log('pipe:', JSON.stringify({ good, bad }));
    expect(good.rate).toBeGreaterThan(20); expect(good.rate).toBeLessThan(1000 / PIPE.frame + 1); expect(good.late).toBeLessThan(100); expect(bad.rate).toBeGreaterThan(4); expect(bad.rate).toBeLessThan(14); expect(bad.late).toBeLessThan(2500);
  }, 30000);
  it('says so when nothing is left for today, before a match and in the middle of one', async () => {
    const [ka, kb] = await keys(), none = await cloudServer([], [['pieces: 50', 'pieces: 0']]); clean.push(none.close); at(none.url); { const id = randomId(16), a = end(id, ka, false); await nap(200); const b = end(id, kb, true); await until(() => a.closed() !== null && b.closed() !== null, 15000); expect([a.closed(), b.closed()]).toEqual([CLOSED.used, CLOSED.used]); expect(a.open()).toBe(0); }
    const few = await cloudServer([], [['pieces: 50', 'pieces: 1'], ['messages: 12000', 'messages: 50']]); clean.push(few.close); at(few.url); const id = randomId(16), a = end(id, ka, true), b = end(id, kb, false); await until(() => a.open() && b.open()); for (let i = 0; i < 80; i++) { a.p.send(`${i}`); await nap(5); } await until(() => a.closed() !== null && b.closed() !== null, 15000); expect([a.closed(), b.closed()]).toEqual([CLOSED.used, CLOSED.used]); expect(b.got.length).toBeGreaterThan(40);
  }, 45000);
  it('says so when the server cannot even open it', async () => {
    let up = true; const s = createServer((_, r) => { r.writeHead(up ? 200 : 503, { 'content-type': 'application/json' }).end('{"rows":[]}'); }); s.on('upgrade', (_, k) => k.end('HTTP/1.1 500 Internal Server Error\r\n\r\n')); s.listen(0, '127.0.0.1'); clean.push(() => { s.closeAllConnections(); s.close(); }); await new Promise(r => s.once('listening', r)); at(`http://127.0.0.1:${(s.address() as AddressInfo).port}`); const [k] = await keys();
    const a = end(randomId(16), k, false); await until(() => a.closed() !== null); expect(a.closed()).toBe(CLOSED.used); up = false; const b = end(randomId(16), k, false); await until(() => b.closed() !== null); expect(b.closed()).toBe(CLOSED.blocked);
  });
});
describe.skipIf(!CLOUD)('the matchmaker', () => {
  function finder() { const go: string[] = [], up: boolean[] = []; let looking = 0, rooms: OpenRoom[] = []; const f = new Finder({ go: c => go.push(c), rooms: (n, l) => { looking = n; rooms = l; }, up: ok => up.push(ok) }); clean.push(() => f.stop()); return { f, go, up, looking: () => looking, rooms: () => rooms }; }
  it('counts who looks, lists open rooms, and sends exactly one of two', async () => {
    const c = await cloudServer(); clean.push(c.close); at(c.url); const a = finder(), b = finder(), o = { size: 1 as const, free: 1, people: 1, seek: false, listed: false, not: [] }; await until(() => a.up[0] && b.up[0]);
    a.f.offer({ ...o, code: 'AAAAA', listed: true }); await until(() => b.rooms().length === 1); expect(b.rooms()[0]).toEqual({ code: 'AAAAA', game: 'override', name: 'Player', rating: null, size: 1, people: 1, free: 1 }); expect(a.rooms()).toEqual([]); a.f.offer(null); await until(() => !b.rooms().length);
    a.f.offer({ ...o, code: 'AAAAA', seek: true }); await until(() => b.looking() === 1); b.f.offer({ ...o, code: 'BBBBB', seek: true }); await until(() => a.go.length + b.go.length); await nap(300); expect(b.go).toEqual(['AAAAA']); expect(a.go).toEqual([]);
  }, 20000);
  it('does not send anybody to a room that did not work out, and says when it cannot be reached', async () => {
    const c = await cloudServer(); clean.push(c.close); at(c.url); const a = finder(), b = finder(), o = { size: 1 as const, free: 1, people: 1, seek: true, listed: false }; a.f.offer({ ...o, code: 'AAAAA', not: [] }); await until(() => b.looking() === 1); b.f.offer({ ...o, code: 'BBBBB', not: ['AAAAA'] }); await until(() => b.looking() === 2); await nap(1500); expect([...a.go, ...b.go]).toEqual([]);
    at('http://127.0.0.1:9'); const off = finder(); await until(() => off.up.length); expect(off.up).toEqual([false]); expect(off.f.down).toBe(true);
  }, 20000);
});
