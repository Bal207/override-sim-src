import { afterAll, beforeAll, expect, test } from 'vitest';
import { WebSocket } from 'ws';
import { Post, randomId } from '../../src/net/meet.ts';
import { PAGE, start, wait } from './server.mts';
let s: Awaited<ReturnType<typeof start>>; beforeAll(async () => { s = await start([['messages: 12000', 'messages: 400'], ['pieces: 50', 'pieces: 12'], ['each: 20', 'each: 6']]); }); afterAll(() => s?.stop());
const open = (code: string, o: object = {}) => ({ t: 'open', v: 7, code, size: 1, free: 1, people: 1, seek: true, listed: false, ...o });
const word = (t: string) => [t.length >> 8, t.length & 255, ...Buffer.from(t)], sub = (...t: string[]) => { const b = [0, 1, ...t.flatMap(x => [...word(x), 0])]; return Buffer.from([0x82, b.length, ...b]); };
/** The page's own class, with the header a browser would send. */
const post = async (topics: string[], hear: (t: string, b: Uint8Array) => void) => { const was = globalThis.WebSocket; globalThis.WebSocket = class extends WebSocket { constructor(u: string, p: string) { super(u, p, { origin: PAGE }); } } as never; let up!: () => void; const ready = new Promise<void>(r => { up = r; }), p = new Post([`${s.url.href.replace('http', 'ws')}meet`], topics, { hear, up }); globalThis.WebSocket = was; await ready; return p; };

test('/meet carries the handshake of the page', async () => {
  const room = randomId(16), a: [string, Uint8Array][] = [], b: [string, Uint8Array][] = [], A = await post([room, `${room}/h`], (t, x) => a.push([t, x])), B = await post([room, `${room}/${randomId()}`], (t, x) => b.push([t, x])), big = new Uint8Array(30000).map((_, i) => i * 7);
  B.send(`${room}/h`, big); A.send(room, new Uint8Array([1, 2, 3])); for (let i = 0; i < 100 && (!a.some(x => x[0] === `${room}/h`) || !b.length); i++) await wait(20); expect(Buffer.compare(a.find(x => x[0] === `${room}/h`)![1], big)).toBe(0); expect(b).toEqual([[room, new Uint8Array([1, 2, 3])]]); A.close(); B.close();
});
test('/meet refuses wildcards, many topics, large and broken packets', async () => {
  const t = randomId(16), many = Array.from({ length: 5 }, () => randomId(16)); for (const m of [sub('#'), sub('+/h'), sub(`${t}/#`), sub(t.toUpperCase().replace(/^./, 'Z')), sub(...many).fill(0x82, 0, 1), Buffer.concat([Buffer.from([0x30]), Buffer.alloc(40000, 1)]), Buffer.from([0x82, 9, 0]), Buffer.from([0x30, 3, 0, 200, 1]), Buffer.from([0x30])]) { const l = await s.line('/meet', { protocol: 'mqtt' }); expect(l.ws.protocol).toBe('mqtt'); l.ws.send(m); expect(await l.shut()).toBe(1007); } const l = await s.line('/meet'); l.ws.send('text'); expect(await l.shut()).toBe(1007);
});
test('/meet and /find have a pace', async () => { for (const [at, n] of [['/meet', 60], ['/find', 25]] as const) { const l = await s.line(at); for (let i = 0; i < n * 2; i++) l.ws.send(at === '/meet' ? Buffer.from([0xc0, 0]) : '{"t":"stop"}'); expect(await l.shut()).toBe(1008); } });
test('/find pairs two and keeps the pair', async () => {
  const [p, q] = [await s.profile(), await s.profile()], a = await s.line('/find'), b = await s.line('/find'); a.send({ t: 'hi', token: p.token }); b.send({ t: 'hi', token: q.token }); await wait(150); a.send(open('PAIRA')); await wait(50); b.send(open('PAIRB')); expect(await b.go()).toBe('PAIRA'); await wait(200); expect(a.all().some(m => m.t === 'go')).toBe(false);
  expect((await s.db.prepare("SELECT count(*) AS n FROM pairs WHERE code = 'PAIRA'").first<{ n: number }>())!.n).toBe(2); const c = await s.line('/find'); c.send(open('PAIRC')); await wait(300); expect(c.all().some(m => m.t === 'go')).toBe(false); /* the place in A is kept for b */ for (const x of [a, b, c]) x.ws.close();
});
test('/find takes similar ratings first and widens', async () => {
  const l = await Promise.all([1500, 1000, 1010, 1680].map(async (r, i) => { const p = await s.profile(); await s.db.prepare('UPDATE players SET rating = ? WHERE name = ?').bind(r, p.name).run(); const x = await s.line('/find'); x.send({ t: 'hi', token: p.token }); return { x, c: `RATE${'ABCD'[i]}` }; })); await wait(200); const t = Date.now(); for (const { x, c } of l) { x.send(open(c, { v: 8 })); await wait(30); }
  expect(await l[2].x.go()).toBe('RATEB'); expect(l[3].x.all().some(m => m.t === 'go')).toBe(false); expect(await l[3].x.go()).toBe('RATEA'); expect(Date.now() - t).toBeGreaterThan(1500); for (const { x } of l) x.ws.close();
});
test('/find fills 2 v 2 rooms', async () => { const l = await Promise.all(Array.from({ length: 4 }, () => s.line('/find'))), c = ['FOURA', 'FOURB', 'FOURC', 'FOURD']; for (const [i, x] of l.entries()) { x.send(open(c[i], { v: 9, size: 2, free: 3 })); await wait(40); } expect(await Promise.all(l.slice(1).map(x => x.go()))).toEqual(['FOURA', 'FOURA', 'FOURA']); for (const x of l) x.ws.close(); });
test('/find lists rooms', async () => {
  const p = await s.profile(), a = await s.line('/find'), b = await s.line('/find'); a.send({ t: 'hi', token: p.token }); await wait(100); a.send(open('LISTA', { v: 20, seek: false, listed: true })); b.send({ t: 'hi', name: 'admin' }); const find = () => b.rooms()?.rooms.find((r: any) => r.code === 'LISTA'); expect(await b.until(find)).toEqual({ code: 'LISTA', v: 20, name: p.name, rating: 1000, size: 1, people: 1, free: 1, game: 'override' }); expect(a.rooms()?.rooms.some((r: any) => r.code === 'LISTA')).toBe(false);
  a.ws.close(); await b.until(() => !find()); const c = await s.line('/find'); c.send({ t: 'hi', name: 'Liar' }); c.send(open('LISTC', { v: 20, seek: false, listed: true })); expect((await b.until(() => b.rooms()?.rooms.find((r: any) => r.code === 'LISTC'))).name).toBe(''); b.ws.close(); c.ws.close();
});
test('/find refuses nonsense', async () => { for (const m of ['x', 'null', '5', '{}', '{"t":"open"}', JSON.stringify(open('abcde')), JSON.stringify(open('ABCDE', { size: 3 })), JSON.stringify(open('ABCDE', { free: 1e9 })), ' '.repeat(3000)]) { const l = await s.line('/find'); l.ws.send(m); expect(await l.shut(), m.slice(0, 40)).toBe(1007); } });
test('/pipe joins two, refuses a third, closes together', async () => {
  const at = `/pipe/${randomId(16)}`, a = await s.line(at, { ip: '3.0.0.1' }); await wait(100); expect(a.heard).toEqual([]); const b = await s.line(at, { ip: '3.0.0.2' }); await a.until(() => a.heard.includes('up')); await b.until(() => b.heard.includes('up')); const c = await s.line(at, { ip: '3.0.0.3' }); expect(await c.shut()).toBe(4022);
  a.ws.send(Buffer.from([1, 2, 3])); b.ws.send('hello'); await b.until(() => b.heard.some(x => Buffer.isBuffer(x) && x.equals(Buffer.from([1, 2, 3])))); await a.until(() => a.heard.includes('hello')); a.ws.close(1000); expect(await b.shut()).toBe(4024); const d = await s.line(at, { ip: '3.0.0.4' }); await wait(100); expect(d.closed()).toBeNull(); d.ws.close();
});
test('/pipe has a pace, a size and a share of the day', async () => {
  const two = async (ip: string) => { const at = `/pipe/${randomId(16)}`, a = await s.line(at, { ip }), b = await s.line(at, { ip }); return [a, b]; };
  const [a, b] = await two('4.0.0.1'); await b.until(() => b.heard.includes('up')); a.ws.send(Buffer.alloc(1_000_001)); expect(await b.shut()).toBe(1009); expect(await a.shut()).toBe(1009);
  const [c, d] = await two('4.0.0.2'); await d.until(() => d.heard.includes('up')); for (let i = 0; i < 1100; i++) c.ws.send('x'); expect(await d.shut()).toBe(1008);
  const [e, f] = await two('4.0.0.3'); let sent = 0; while (f.closed() === null && sent < 5000) { for (let i = 0; i < 20; i++, sent++) e.ws.send('x'); await wait(50); } expect(await f.shut()).toBe(4021); expect(await e.shut()).toBe(4021); expect(sent).toBeGreaterThanOrEqual(2400); expect(sent).toBeLessThan(2500); /* six pieces of 400, without a gap */ expect(f.heard.length).toBeGreaterThan(sent - 60);
  const [, g] = await two('4.0.0.3'); expect(await g.shut()).toBe(4021);
  const more = []; for (let i = 0; i < 8; i++) more.push((await two(`5.0.0.${i}`))[1]); await wait(300); expect(more.at(-1)!.closed()).toBe(4021); expect((await s.call('GET', '/ratings')).status).toBe(200);
});
