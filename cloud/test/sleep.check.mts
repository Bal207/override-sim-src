import { afterAll, beforeAll, expect, test } from 'vitest';
import { start, wait } from './server.mts';
let s: Awaited<ReturnType<typeof start>>; beforeAll(async () => { s = await start(); }); afterAll(() => s?.stop());
test('the matchmaker sleeps while people wait, and forgets nothing', async () => {
  const p = await s.profile(), a = await s.line('/find'), m = await s.line('/meet'), t = 'b'.repeat(32), word = [0, 32, ...Buffer.from(t)]; m.ws.send(Buffer.from([0x82, 37, 0, 1, ...word, 0])); a.send({ t: 'hi', token: p.token }); await wait(100); a.send({ t: 'open', v: 1, code: 'SLEEP', size: 1, free: 1, people: 1, seek: true, listed: true }); await a.until(() => a.rooms()?.looking === 1);
  const before = await s.births(); await wait(14000); const b = await s.line('/find'); b.send({ t: 'hi' }); expect(await b.until(() => b.rooms()?.rooms[0])).toMatchObject({ code: 'SLEEP', name: p.name }); expect(await s.births()).toBeGreaterThan(before);
  b.send({ t: 'open', v: 1, code: 'AWAKE', size: 1, free: 1, people: 1, seek: true, listed: false }); expect(await b.go()).toBe('SLEEP'); const n = await s.line('/meet'); n.ws.send(Buffer.from([0x30, 35, ...word, 9])); await m.until(() => m.heard.some(x => Buffer.isBuffer(x) && x[0] === 0x30));
});
