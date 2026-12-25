// Starting for friends, invite links, coming back, and your own robot ahead of the delay.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import load from '@mujoco/mujoco';
import { afterEach, describe, expect, it } from 'vitest';
import { bundle } from '../server/play/bundle.ts';
import { Lobby, WAIT, type Host, type Player } from '../server/play/lobby.ts';
import { addressIn, openTunnel } from '../server/play/tunnel.ts';
import { IN } from '../src/core/field.ts';
import { PRESETS } from '../src/core/presets.ts';
import { DEFAULT_ROBOT, holonomic } from '../src/core/robot.ts';
import type { Routine } from '../src/core/routine.ts';
import { Session, type Pad } from '../src/core/session.ts';
import { invited, waysIn } from '../src/net/client.ts';
import { Lead, carry } from '../src/net/lead.ts';
import type { FromServer } from '../src/net/messages.ts';
import type { Setup } from '../src/worker/protocol.ts';

const clean: (() => void)[] = []; afterEach(() => { for (const f of clean.splice(0)) f(); }); const nap = (ms: number) => new Promise(r => setTimeout(r, ms)), until = async (f: () => unknown, ms = 10000) => { const e = Date.now() + ms; while (!f()) { if (Date.now() > e) throw new Error(`waited too long: ${f}`); await nap(20); } };
const folder = () => { const d = mkdtempSync(path.join(os.tmpdir(), 'friends-')); clean.push(() => rmSync(d, { recursive: true, force: true })); return d; };

describe('the page for others', () => {
  it('knows that it is not on the host, although the development server runs in this process', async () => {
    const d = folder(), old = process.env.NODE_ENV; mkdirSync(path.join(d, 'out')); writeFileSync(path.join(d, 'index.html'), '<script type="module" src="./a.js"></script>'); writeFileSync(path.join(d, 'a.js'), 'document.title = import.meta.env.PROD ? "for a guest" : "for the host";');
    process.env.NODE_ENV = 'development'; try { await bundle(d, path.join(d, 'out')); } finally { process.env.NODE_ENV = old; } const js = readdirSync(path.join(d, 'out/assets')).map(f => readFileSync(path.join(d, 'out/assets', f), 'utf8')).join(); expect(js).toContain('for a guest'); expect(js).not.toContain('for the host');
  });
});
describe('tunnel', () => {
  const fake = (body: string) => { const d = folder(), f = path.join(d, 'cloudflared'); writeFileSync(f, `#!/bin/sh\necho "$@" > "${d}/args"\n${body}\n`); chmodSync(f, 0o755); const old = process.env.CLOUDFLARED; process.env.CLOUDFLARED = f; clean.push(() => { if (old === undefined) delete process.env.CLOUDFLARED; else process.env.CLOUDFLARED = old; }); return d; };
  const watch = (wait?: { address: number; line: number }) => { const seen: string[] = []; return { seen, stop: openTunnel(5190, { up: h => seen.push(`up ${h}`), down: (w, m) => seen.push(`down ${m} ${w}`) }, wait) }; };
  it('finds the address and not the one in an error', () => { expect(addressIn('INF |  https://some-words-here.trycloudflare.com   |')).toBe('some-words-here.trycloudflare.com'); expect(addressIn('ERR Post "https://api.trycloudflare.com/tunnel": no such host')).toBeNull(); expect(addressIn('https://a.trycloudflare.com.evil.example')).toBeNull(); });
  it('opens to the port for players, says where, and closes with us', async () => {
    const d = fake(`trap 'echo bye > "$0.gone"; exit 0' TERM\necho "https://some-words.trycloudflare.com" >&2; sleep 0.2; echo "Registered tunnel connection" >&2\nwhile :; do sleep 0.1; done`), { seen, stop } = watch(); await until(() => seen.length); expect(seen).toEqual(['up some-words.trycloudflare.com']); expect(readFileSync(path.join(d, 'args'), 'utf8')).toMatch(/--url http:\/\/127\.0\.0\.1:5190\n$/); stop(); await until(() => existsSync(path.join(d, 'cloudflared.gone'))); expect(seen).toHaveLength(1);
  });
  it('says when it is not installed, fails, takes too long or closes', async () => {
    process.env.CLOUDFLARED = '/nowhere/cloudflared'; clean.push(() => { delete process.env.CLOUDFLARED; }); const a = watch(); await until(() => a.seen.length); expect(a.seen[0]).toMatch(/^down true/);
    fake('echo "2026-12-24T00:00:00Z ERR failed to request quick Tunnel: no such host" >&2; exit 1'); const b = watch(); await until(() => b.seen.length); expect(b.seen[0]).toBe('down false cloudflared stopped: failed to request quick Tunnel: no such host');
    fake('exec sleep 20'); const c = watch({ address: 300, line: 100 }); await until(() => c.seen.length); expect(c.seen[0]).toMatch(/no address in time/);
    fake('echo "https://a-b.trycloudflare.com"; sleep 0.6'); const e = watch({ address: 5000, line: 100 }); await until(() => e.seen.length > 1); expect(e.seen).toEqual(['up a-b.trycloudflare.com', 'down false The tunnel closed.']);
  });
});
describe('invite links', () => {
  it('lead into the room, for the host and for a guest who invites others', () => {
    expect(waysIn({ home: true, origin: 'http://localhost:5180' }, ['https://w.trycloudflare.com/#join=abc', 'http://10.0.0.2:5190'], 'ABCDE')).toEqual(['https://w.trycloudflare.com/#join=abc&room=ABCDE', 'http://10.0.0.2:5190/#room=ABCDE']); expect(waysIn({ home: true, origin: 'http://localhost:5180' }, [])).toEqual([]);
    expect(waysIn({ home: false, origin: 'https://w.trycloudflare.com', secret: 'abc' }, [], 'ABCDE')).toEqual(['https://w.trycloudflare.com/#join=abc&room=ABCDE']); expect(waysIn({ home: false, origin: 'http://10.0.0.2:5190' }, [])).toEqual(['http://10.0.0.2:5190']);
    expect(invited('#join=abc&room=abcde')).toBe('ABCDE'); expect(invited('#room=ABCDE')).toBe('ABCDE'); for (const h of ['', '#join=abc', '#room=ABCD', '#room=ABCDEF', '#room=AB1DE']) expect(invited(h), h).toBeNull();
  });
});
describe('coming back with the link', () => {
  const secretRoutine: Routine = { name: 'secret', start: { x: -60, y: -6, heading: 90 }, steps: [{ t: 'wait', ms: 5 }] };
  function game() {
    let now = 0; const got = new Map<Player, FromServer[]>(), calls: string[] = [], host: Host = { now: () => now, fields: 1, random: Math.random, links: () => [], send: (p, m) => { got.set(p, [...(got.get(p) ?? []), m]); }, open: (_s, _p, on) => { setTimeout(() => on.ready({ t: 'ready', nbody: 1, kinds: [], pins: [], cups: [] })); return { sit: (r, p) => calls.push(`sit ${r} ${p?.name ?? null}`), hand: (r, l) => calls.push(`hand ${r} ${l}`), input: () => {}, greet: () => {}, end: () => {} }; } };
    const l = new Lobby(host), go = (s: number) => { for (let t = 0; t < s; t += 0.2) { now += 0.2; l.tick(); } }, robot = DEFAULT_ROBOT, a = l.add('Ann'), b = l.add('Bob'); l.handle(a, { t: 'create', size: 1, fill: null, auton: true, robot }); const code = l.view(a).room!.code; l.handle(b, { t: 'join', code, robot }); l.handle(a, { t: 'ready', on: true, robot }); l.handle(b, { t: 'ready', on: true, robot, plan: { by: 'routine', routine: secretRoutine } });
    return { l, go, got, calls, a, b, join: (name: string) => { const p = l.add(name); l.handle(p, { t: 'join', code, robot }); return p; }, notes: (p: Player) => (got.get(p) ?? []).flatMap(m => (m.t === 'note' ? [m.text] : [])) };
  }
  it('gives a running match back to a friend who closed the page, with the old name', async () => {
    const { l, go, calls, a, b, join, notes, got } = game(); await nap(5); const early = join('Eve'); expect(early.room).toBeNull(); expect(notes(early).join()).toMatch(/still running/);
    l.drop(b); go(1); const soon = join('Bob'); expect(soon.room, 'the line may come back by itself').toBeNull(); l.handle(soon, { t: 'leave' }); l.players.delete(soon); go(WAIT.free); const c = join('Bob'), i = c.room!.seats.findIndex(s => s.player === c); expect(c.room).toBe(a.room); expect(c.name).toBe('Bob'); expect(calls.slice(-2)).toEqual([`sit ${i} Bob`, `hand ${i} null`]); expect(notes(a).at(-1)).toBe('Bob is back.');
    const l1 = got.get(c)!, k = l1.findIndex(m => m.t === 'match'), m = l1[k] as { setup: Setup }; expect(l1.slice(0, k).some(m => m.t === 'lobby' && m.room?.phase === 'play'), 'the page has to know its room first').toBe(true); expect(m.setup.you).toBe(i); expect(JSON.stringify(got.get(c)), 'the routine may be from somebody else').not.toContain('secret'); expect(l.view(c).room!.seats[i]).toMatchObject({ ai: null, online: true, you: true });
  });
  it('lets somebody else take the robot of a player who left', async () => { const { l, a, b, join, notes } = game(); await nap(5); l.handle(b, { t: 'leave' }); const c = join('Cat'); expect(c.room).toBe(a.room); expect(notes(a).at(-1)).toBe('Cat drives now.'); });
  it('tells the pages when the way in changes', () => { const { l, go, got, a } = game(); go(1); const n = got.get(a)!.filter(m => m.t === 'lobby').length; (l.host as { links: Host['links'] }).links = () => ['http://new']; l.refresh(); go(0.4); expect(got.get(a)!.filter(m => m.t === 'lobby')).toHaveLength(n + 1); });
});
describe('your own robot ahead of the delay', () => {
  /** Drives with 0.25 s between the sticks and the picture. Returns the mean distance, in cm, from where the robot really was once the sticks counted. */
  async function off(c = DEFAULT_ROBOT, x = -20, sticks: Pad['axes'][] = [[0, 127, 0, 0], [0, 0, 0, 0], [127, 0, 0, 0], [0, -127, 60, 0], [0, 0, 0, 0]], face: Pad['face'] = 90) {
    const s = new Session(await load(), { kind: 'practice', bare: true, practice: 'driver', fieldCentric: true, entries: [{ config: c, alliance: 'red', x: x * IN, y: 0, heading: 90, driver: 'human' }] }), r = s.sim.robots[0], lead = new Lead(c, 'red', true), D = 25, line: Pad[] = [], real: { x: number; y: number; a: number }[] = [], shown: { x: number; y: number }[] = [], plain: { x: number; y: number }[] = []; s.match.start();
    for (let t = 0; t < sticks.length * 60; t++) {
      const pad: Pad = { axes: sticks[Math.floor(t / 60)], buttons: 0, face: holonomic(c) ? face : null }; if (JSON.stringify(pad) !== JSON.stringify(line.at(-1))) lead.press(pad, t * 10); line.push(pad); s.pads[0] = line[Math.max(0, t - D)] ?? pad; if (t < D) s.pads[0] = { axes: [0, 0, 0, 0], buttons: 0 }; s.tick(); const p = { x: r.pos[0], y: r.pos[1], a: r.yaw }; real.push(p); lead.told(t * 0.01, p);
      if (t > 10) { const d = lead.ahead(t * 0.01, t * 10, D * 0.01, [], 0.01); plain[t + D] = p; shown[t + D] = { x: p.x + d.x, y: p.y + d.y }; }
    }
    const mean = (l: { x: number; y: number }[]) => { let n = 0, e = 0; real.forEach((p, i) => { if (l[i]) { n++; e += Math.hypot(p.x - l[i].x, p.y - l[i].y); } }); return (e / n) * 100; }; s.dispose(); return { plain: mean(plain), lead: mean(shown) };
  }
  it('is close to where the robot really gets, for different drives', async () => { for (const c of [DEFAULT_ROBOT, ...PRESETS.filter(p => !holonomic(p.make())).slice(0, 1).map(p => p.make())]) { const e = await off(c); expect(e.plain, c.name).toBeGreaterThan(6); expect(e.lead, c.name).toBeLessThan(e.plain * 0.4); } });
  it('is as close while driving by the robot’s own front', async () => { const e = await off(DEFAULT_ROBOT, -20, undefined, 'robot'); expect(e.plain).toBeGreaterThan(6); expect(e.lead).toBeLessThan(e.plain * 0.4); });
  it('does not go through the wall it pushes against', async () => { const e = await off(DEFAULT_ROBOT, 55, [[0, 127, 0, 0], [0, 127, 0, 0], [0, 127, 0, 0]]); expect(e.lead).toBeLessThan(6); });
  it('stands still while nothing moves', async () => { expect((await off(DEFAULT_ROBOT, 0, [[0, 0, 0, 0], [0, 0, 0, 0]])).lead).toBeLessThan(0.3); });
  it('takes what the robot carries along', () => { const b = new Float32Array(14); b.set([1, 0, 0.1, 1, 0, 0, 0], 0); b.set([1.2, 0, 0.3, 1, 0, 0, 0], 7); carry(b, [0, 1], { x: 1, y: 0, a: 0 }, { x: 0.5, y: 0, a: Math.PI / 2 }); expect([...b.slice(0, 3)].map(v => +v.toFixed(3))).toEqual([1.5, 0, 0.1]); expect([...b.slice(7, 10)].map(v => +v.toFixed(3))).toEqual([1.5, 0.2, 0.3]); expect(b[10]).toBeCloseTo(Math.SQRT1_2); expect(b[13]).toBeCloseTo(Math.SQRT1_2); });
});
