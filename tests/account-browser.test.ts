// The windows of profile and leaderboards in a real browser, with the server from cloud/ on this computer. Needs a built page:
// builds one into a temporary folder.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { defaults } from '../src/ui/store.ts';
import { setUpSkills } from './author.ts';
import { CLOUD, cloudServer } from './cloud-lab.ts';
import { CHROME, chrome, files } from './net-lab.ts';

const can = CLOUD && !!CHROME, ROOT = path.join(import.meta.dirname, '..'); let dir = '', site: Awaited<ReturnType<typeof files>>, server: Awaited<ReturnType<typeof cloudServer>>; const open: { close(): Promise<void> }[] = [];
beforeAll(async () => { if (!can) return; dir = mkdtempSync(path.join(os.tmpdir(), 'account-')); execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--bypass-lock', '--mode', 'web', '--outDir', dir, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' }); site = await files(dir); server = await cloudServer([new URL(site.url).origin]); }, 120000);
afterAll(async () => { for (const p of open) await p.close(); site?.close(); await server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
async function page(store: object, cloud = server.url) {
  const p = await chrome(site.url, `globalThis.__places = ${JSON.stringify({ brokers: [], ice: [], cloud })}; try { if (!localStorage['override-sim-1']) localStorage['override-sim-1'] = ${JSON.stringify(JSON.stringify(store))}; } catch {}`); open.push(p); await p.until(`document.querySelector('canvas') && !document.querySelector('.cover')`, 60000);
  const top = `([...document.querySelectorAll('dialog[open]')].at(-1) ?? document)`;
  /** Switches to the "Sign in" or "Create account" tab of the open account dialog. */
async function tab(t: string) { await p.until(`(() => { const b = [...${top}.querySelectorAll('.seg button')].find(x => x.textContent.trim() === ${JSON.stringify(t)}); if (!b) return false; b.click(); return true; })()`, 10000); }
  /** Sends the form of the open dialog. */
  const send = () => p.until(`(() => { const b = ${top}.querySelector('form button[type=submit]'); if (!b || b.disabled) return false; b.click(); return true; })()`, 10000);
  return { ...p, hit: (t: string) => p.until(`(() => { const b = [...${top}.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(t)} || b.getAttribute('aria-label') === ${JSON.stringify(t)}); if (!b || b.disabled) return false; b.click(); return true; })()`, 10000), type: (label: string, t: string) => p.ev(`const i = [...${top}.querySelectorAll('label')].find(l => l.textContent.includes(${JSON.stringify(label)})).querySelector('input'); i.value = ${JSON.stringify(t)};`), says: (t: string, ms = 10000) => p.until(`document.body.innerText.includes(${JSON.stringify(t)})`, ms), tab, send };
}
it.skipIf(!can)('makes a profile with a password, sends a Skills run when asked, and plays it from the leaderboard', async () => {
  const s = defaults(); setUpSkills(s, true); const p = await page(s), count = async () => (await server.db.prepare('SELECT count(*) AS n FROM scores').first() as { n: number }).n;
  await p.hit('2×'); await p.hit('Start'); await p.says('Sign in to put this score on the leaderboard', 80000); await p.hit('Sign in to put this score on the leaderboard'); await p.tab('Create account'); await p.type('Username', 'Rook'); await p.type('Password', 'Rook1234-ab'); await p.send(); await p.until(`document.querySelector('.code')`);
  await p.hit('Done'); expect(await p.get(`!!document.querySelector('dialog[open] .code')`), 'stays until the code was kept').toBe(true); await p.hit('Done'); await p.until(`[...document.querySelectorAll('button')].some(b => b.textContent === 'Send to the leaderboard')`); expect(await count()).toBe(0);
  await p.hit('Send to the leaderboard'); await p.says('You are 1st of all robots and 1st of the drift tanks.'); expect(await count()).toBe(2); await p.hit('See the leaderboard'); await p.until(`document.querySelector('.board-list tr.mine')`); const score = await p.get(`document.querySelector('.board-list tr.mine b').textContent`);
  await p.hit(`Watch Rook, ${score} points`); await p.says(`Rook, ${score} points.`); expect(await p.get(`document.querySelectorAll('dialog[open]').length`)).toBe(0);
  await server.db.prepare('UPDATE scores SET score = 399').run(); await p.hit('Leaderboards'); await p.hit('Autonomous Skills'); await p.hit('Watch Rook, 399 points'); await p.says(`The list says 399 points. This replay ends with ${score}.`);
  // from the start screen it opens the field and plays by itself; lists without scores are only their headings
  await p.hit('Home'); await p.until(`document.body.dataset.screen === 'home'`); await p.hit('Leaderboards'); await p.hit('Ratings'); await p.until(`document.querySelector('.board-list table') && !document.querySelector('.board-list tbody tr')`); await p.hit('Autonomous Skills'); await p.hit('Watch Rook, 399 points'); await p.until(`document.body.dataset.screen === 'setup' && document.querySelector('[aria-label="Replay position"]')?.value > 100`); expect(await p.get(`getComputedStyle(document.querySelector('.home')).display === 'none' || !document.querySelector('.home').checkVisibility({ visibilityProperty: true })`)).toBe(true); expect(p.errors).toEqual([]);
}, 150000);
it.skipIf(!can)('asks before one of two versions goes, and shows nothing without a server', async () => {
  const who = await server.player('Mira'), s = defaults(); s.robots[0].name = 'There'; const { pack } = await import('../src/ui/sync.ts'); await server.call('PUT', '/me/save?rev=0', pack(s), who.token); const m = defaults(); m.robots[0].name = 'Here';
  const p = await page(m); await p.ev(`localStorage['override-sim-account'] = ${JSON.stringify(JSON.stringify({ token: who.token, name: who.name, team: '' }))}; dispatchEvent(new Event('account'));`); await p.says('Two versions of your robots and routines'); expect(await p.get(`JSON.parse(localStorage['override-sim-1']).robots[0].name`)).toBe('Here');
  await p.hit('Keep both'); await p.until(`JSON.parse(localStorage['override-sim-1']).robots.some(r => r.name === 'There')`); expect(await p.get(`JSON.parse(localStorage['override-sim-1']).robots[0].name`)).toBe('Here'); let names: string[] = []; for (let i = 0; i < 50 && !names.includes('Here'); i++) { await new Promise(r => setTimeout(r, 100)); names = (await server.call('GET', '/me/save', undefined, who.token)).body.data.games.override.robots.map((r: { name: string }) => r.name); } expect(names).toEqual(expect.arrayContaining(['Here', 'There'])); expect(p.errors).toEqual([]);
  const q = await page(defaults(), ''); expect(await q.get(`document.querySelectorAll('.who-am-i, .send, [aria-label=Leaderboards]').length`)).toBe(0); expect(q.errors).toEqual([]);
}, 120000);
it.skipIf(!can)('signs in with a password, and a wrong guess says the same as an unknown name', async () => {
  const s = defaults(); const p = await page(s);
  await p.hit('Sign in'); await p.tab('Create account'); await p.type('Username', 'Leo'); await p.type('Password', 'Leo1234-ab'); await p.send();
  await p.until(`document.querySelector('.code')`); await p.hit('Done'); await p.hit('Done');
  await p.hit('Leo'); await p.hit('Sign out'); await p.hit('Sign out'); await p.says('Sign in', 30000);
  await p.hit('Sign in');
  await p.type('Username', 'Leo'); await p.type('Password', 'Leo1234-cd'); await p.send();
  await p.says('Wrong username or password.', 60000);
  await p.type('Username', 'No such one'); await p.send(); await p.until(`document.querySelector('dialog[open] form button[type=submit]:not([disabled])')`, 60000); await p.says('Wrong username or password.');
  await p.type('Username', 'Leo'); await p.type('Password', 'Leo1234-ab'); await p.send();
  await p.until(`JSON.parse(localStorage['override-sim-account'] ?? 'null')?.name === 'Leo'`, 60000);
  expect(p.errors).toEqual([]);
}, 150000);
