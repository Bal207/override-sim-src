// Real browsers, each with a profile of its own, play over the built page on a plain file server: no simulator server is
// involved. Left out where Chrome is not installed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CHROME, badLine, broker, chrome, files, nap, setPlaces, toFriends, leaveMatch } from './net-lab.ts';

const ROOT = path.resolve(import.meta.dirname, '..'); let dir = '', site: Awaited<ReturnType<typeof files>>, clean: (() => unknown)[] = []; type Page = Awaited<ReturnType<typeof chrome>>;
beforeAll(async () => { if (!CHROME) return; dir = mkdtempSync(path.join(os.tmpdir(), 'site-')); execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', ROOT, '--bypass-lock', '--mode', 'web', '--outDir', dir, '--emptyOutDir', '--logLevel', 'error'], { env: { ...process.env, NODE_ENV: 'production' } }); site = await files(dir); }, 60000);
afterEach(async () => { for (const f of clean.splice(0).reverse()) await f(); }); afterAll(() => { site?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
const ME = '__net.lobby.room.seats.findIndex(s => s.you)', PLAYS = `__net.status && ['auton', 'driver'].includes(__net.status.phase)`;
async function hall(line?: Parameters<typeof badLine>[0]) {
  const b = await broker(), bad = line && await badLine(line), init = setPlaces([b.url]) + (bad?.script ?? ''); clean.push(b.close, () => bad?.close()); const open = async (hash = '') => { const p = await chrome(site.url + hash, init); clean.push(p.close); return p; };
  const room = async (auton = false) => { const a = await open(); await toFriends(a); await a.until('__net.lobby?.room && __net.house.found'); if (!auton) { await a.ev(`__net.send({ t: 'auton', on: false })`); await a.until('!__net.lobby.room.auton'); } return { a, link: `#room=${await a.get('__net.lobby.room.code')}` }; };
  const ready = async (...l: Page[]) => { for (const p of l) await p.click('Ready'); for (const p of l) await p.until(PLAYS, 40000); }; return { b, bad, open, room, ready };
}
const quiet = (...l: Page[]) => { for (const p of l) expect(p.errors).toEqual([]); };
describe.skipIf(!CHROME)('without any server', () => {
  it('a link leads into the room, both drive over a bad line, a reload brings a friend back, and closing the room is told', async () => {
    const { b, bad, open, room, ready } = await hall({ delay: 40, jitter: 20, loss: 0.03 }), { a, link } = await room(), g = await open(link); await g.until('__net.lobby?.room'); expect(await g.get('location.hash')).toBe(''); expect(await g.get('crossOriginIsolated')).toBe(false); expect(site.asked.every(u => u.startsWith('/some/folder/'))).toBe(true); await ready(a, g); await g.until(`__net.status.phase === 'driver'`);
    const at = (p: Page, i: number) => p.get(`(r => [r.x, r.y])(__net.status.robots[${i}])`) as Promise<[number, number]>, ia = await a.get(ME), ig = await g.get(ME); expect([ia, ig].sort()).toEqual([0, 1]); const was = await at(a, ig); await g.key('KeyW', true); await nap(700); await g.key('KeyW', false); await nap(500); const now = await at(a, ig), apart = async () => { const [p, q] = [await at(a, ig), await at(g, ig)]; return Math.hypot(p[0] - q[0], p[1] - q[1]); }; expect(Math.hypot(now[0] - was[0], now[1] - was[1])).toBeGreaterThan(8); await expect.poll(apart, { timeout: 3000 }).toBeLessThan(1); /* a lost status comes again a second later */
    expect(await g.get('__net.rtt')).toBeGreaterThan(80); expect(bad!.count.lost).toBeGreaterThan(5); expect(await g.get('__net.bad')).toBe(0);
    const claw = () => a.get(`__net.status.robots[${ig}].claw`); for (let i = 0; i < 5; i++) { const c = await claw(); await g.key('KeyC', true); await nap(50); await g.key('KeyC', false); await nap(450); expect(await claw(), `tap ${i}`).toBe(!c); }
    const clock = await g.get('__net.status.clock'); await g.reload(); await a.until(`__net.lobby.room.seats[${ig}].ai`, 15000); await g.until(PLAYS, 20000); expect(await g.get(ME)).toBe(ig); await g.until(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Menu' && b.offsetParent)`, 5000); expect(await g.get('__net.status.clock')).toBeLessThan(clock); await a.until(`!__net.lobby.room.seats[${ig}].ai`);
    const text = JSON.stringify(b.seen.map(s => s.body.toString('latin1'))); expect(text).not.toMatch(/candidate|127\.0\.0\.1|offer/); quiet(a, g); await leaveMatch(a); await g.until(`__net.state === 'closed'`, 5000); expect(await g.text()).toMatch(/closed by whoever made it/);
  }, 90000);
  it('goes on while the host looks at another tab', async () => {
    const { open, room, ready } = await hall(), { a, link } = await room(), g = await open(link); await g.until('__net.lobby?.room'); await ready(a, g); await a.send('Target.createTarget', { url: 'about:blank' }); await a.until('document.hidden', 5000); await nap(1500);
    const now = () => g.get('[__net.status.clock, __net.count, performance.now()]') as Promise<number[]>, x = await now(); await nap(8000); const y = await now(), s = (y[2] - x[2]) / 1000; expect((x[0] - y[0]) / s).toBeGreaterThan(0.95); expect((y[1] - x[1]) / s).toBeGreaterThan(40); quiet(a, g);
  }, 60000);
  it('opens the same room again when its page is reloaded, and friends find it', async () => {
    const { open, room, ready } = await hall(), { a, link } = await room(), g = await open(link); await g.until('__net.lobby?.room'); await ready(a, g); await a.reload(); await g.until(`__net.state === 'retry'`, 8000); await a.until('__net.lobby?.room', 15000); await g.until(`__net.state === 'on' && __net.lobby?.room?.phase === 'wait'`, 20000); expect(`#room=${await g.get('__net.lobby.room.code')}`).toBe(link); expect(await a.get('__net.lobby.room.seats.filter(s => s.name).length')).toBe(2); quiet(a, g); await ready(a, g);
    a.kill(); await g.until(`__net.state === 'retry'`, 25000); // a crash says nothing
  }, 90000);
  it('plays 2 v 2 with three people and the computer, and refuses a fifth', async () => {
    const { open, room, ready } = await hall(), { a, link } = await room(); await a.click('2 v 2'); await a.until('__net.lobby.room.size === 2'); const g = await open(link), k = await open(link); await g.until('__net.lobby?.room'); await k.until('__net.lobby?.room'); await a.ev(`__net.send({ t: 'fill', fill: 'easy' })`); await a.until('__net.lobby.room.fill'); await ready(a, g, k);
    expect(await a.get(`__net.lobby.room.seats.map(s => s.side + ' ' + (s.ai ?? 'person')).sort()`)).toEqual(expect.arrayContaining(['blue person', 'red person'])); expect(await k.get('__net.status.robots.length')).toBe(4); const late = await open(link); await late.until('__net.said', 20000); expect(await late.text()).toMatch(/still running[^]*keeps trying/); quiet(a, g, k); await leaveMatch(k); await late.until('__net.lobby?.room', 15000); expect(await late.get('__net.lobby.room.phase')).toBe('play');
  }, 90000);
  it('plays another game, the page of a guest follows, and the host shows somebody out', async () => {
    const { open, room, ready } = await hall(), { a, link } = await room(), g = await open(link), SHOTS = process.env.SHOTS; await g.until('__net.lobby?.room'); await a.ev(`(s => { s.value = 'pushback'; s.dispatchEvent(new Event('change')); })([...document.querySelectorAll('select')].find(s => s.getAttribute('aria-label') === 'Game'))`); await g.until(`__net.lobby.room.game === 'pushback'`, 5000); await nap(1500);
    if (SHOTS) { await a.shot(path.join(SHOTS, 'room-host.png')); await g.shot(path.join(SHOTS, 'room-guest.png')); } expect(await g.text()).toMatch(/Game: Push Back/); await ready(a, g); await g.until(`__net.status.phase === 'driver'`); const i = await g.get(ME), at = () => a.get(`(r => [r.x, r.y])(__net.status.robots[${i}])`) as Promise<number[]>, was = await at(); await g.key('KeyS', true); await nap(900); await g.key('KeyS', false); await g.key('KeyW', true); await nap(900); await g.key('KeyW', false); expect(await at()).not.toEqual(was);
    for (const p of [a, g]) expect(await p.get(`document.querySelector('.goals').getAttribute('aria-label')`)).toBe('Blocks in each goal and loader'); if (SHOTS) await g.shot(path.join(SHOTS, 'online-pushback.png')); await a.ev(`__net.send({ t: 'kick', seat: ${i} })`); await g.until(`__net.state === 'closed'`, 5000); await nap(800); expect(await g.text()).toMatch(/The host removed you from the room/); await a.until(`__net.lobby.room.seats[${i}].ai === 'medium'`); expect(await a.get('__net.lobby.room.phase')).toBe('play'); if (SHOTS) await g.shot(path.join(SHOTS, 'kicked.png')); quiet(a, g);
  }, 90000);
  it('brings two strangers together', async () => {
    const { open } = await hall(), a = await open(), g = await open(); for (const p of [a, g]) { await toFriends(p); await p.click('Find somebody'); } await a.until(`__net.lobby?.room?.seats.filter(s => s.name).length === 2`); await g.until(`__net.lobby?.room?.seats.filter(s => s.name).length === 2`); expect(await a.get('__net.lobby.room.code')).toBe(await g.get('__net.lobby.room.code')); quiet(a, g);
  }, 60000);
  it('says what is wrong', async () => {
    const { bad, open, room } = await hall({ delay: 0, jitter: 0, loss: 0, cut: true }), lost = await open('#room=QQQQQ'), { link } = await room(), g = await open(link); await lost.until(`__net.state === 'closed'`, 20000); expect(await lost.text()).toMatch(/Nobody answers in this room/); await g.until(`__net.state === 'closed'`, 45000); expect(await g.text()).toMatch(/do not let your browsers connect/); bad!.o.cut = false; await g.click('Try again'); await g.until('__net.lobby?.room', 20000);
    const off = await chrome(site.url, setPlaces(['ws://127.0.0.1:9'])); clean.push(off.close); await toFriends(off); await off.until('__net.lobby?.room'); expect(await off.text()).toMatch(/meeting point does not answer/);
  }, 100000);
});
