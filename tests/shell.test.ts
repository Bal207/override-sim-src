// The screens: loading, the start screen, setting up, the match over the whole window, its menu and the way back. Needs Chrome.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { CHROME, chrome, files, nap } from './net-lab.ts';
import { defaults } from '../src/ui/store.ts';

const ROOT = path.join(import.meta.dirname, '..'); let dir = '', site: Awaited<ReturnType<typeof files>>; const open: Awaited<ReturnType<typeof chrome>>[] = [];
const PLACES = `globalThis.__places = ${JSON.stringify({ brokers: [], ice: [], cloud: '' })};`;
beforeAll(async () => { if (!CHROME) return; dir = mkdtempSync(path.join(os.tmpdir(), 'shell-')); execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--bypass-lock', '--mode', 'web', '--outDir', dir, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' }); site = await files(dir); }, 120000);
afterAll(async () => { for (const p of open) await p.close(); site?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
const visit = async (hash: string) => { const p = await chrome(site.url + hash, PLACES); open.push(p); await p.until(`!document.getElementById('boot') && document.querySelector('.view > canvas')`, 60000); return p; };
const at = `document.body.dataset.screen`;

it.skipIf(!CHROME)('leads from the start screen into a match that fills the window, and back', async () => {
  const p = await visit('#home'); expect(await p.get(at)).toBe('home');
  expect(await p.get(`[...document.querySelectorAll('.home-list b')].map(b => b.textContent)`)).toEqual(expect.arrayContaining(['Play', 'Skills', 'Practice', 'Routines', 'Robots', 'Multiplayer', 'Settings']));
  expect(await p.get(`['aside', '.board', '.bench'].every(q => !document.querySelector(q).getClientRects().length)`)).toBe(true);
  for (const [id, to] of [['routines', 'routines'], ['robots', 'robots'], ['settings', 'settings'], ['skills', 'setup'], ['play', 'setup']]) { await p.ev(`document.querySelector('.home-list [data-id=${id}]').click()`); expect(await p.get(at)).toBe(to); expect(await p.get(`document.querySelector('.panel').innerText.length > 40`)).toBe(true); await p.click('Home'); expect(await p.get(at)).toBe('home'); }
  await p.ev(`document.querySelector('.home-list [data-id=practice]').click()`); await p.click('Start practice'); await p.until(`${at} === 'play'`); await nap(800);
  expect(await p.get(`(() => { const r = document.querySelector('.view > canvas').getBoundingClientRect(); return [r.width, r.height, r.x, r.y].join() === [innerWidth, innerHeight, 0, 0].join(); })()`)).toBe(true);
  await p.click('Menu'); await p.until(`document.querySelector('dialog.match-menu[open]')`); await p.click('Resume'); await p.until(`!document.querySelector('dialog.match-menu')`); expect(await p.get(at)).toBe('play');
  await p.click('Menu'); await p.click('Leave'); await p.until(`${at} === 'home'`); expect(p.errors).toEqual([]);
}, 120000);

it.skipIf(!CHROME)('the Back button goes back, and an address opens its screen', async () => {
  const p = await visit('#routines'); expect(await p.get(at)).toBe('routines'); await p.click('Home'); await p.ev(`document.querySelector('.home-list [data-id=robots]').click()`); expect(await p.get(at)).toBe('robots');
  await p.ev('history.back()'); await p.until(`${at} === 'home'`); await p.ev('history.back()'); await p.until(`${at} === 'routines'`); expect(p.errors).toEqual([]);
}, 90000);

it.skipIf(!CHROME)('a link to a room goes straight to multiplayer', async () => { const p = await visit('#friends'); expect(await p.get(at)).toBe('online'); expect(p.errors).toEqual([]); }, 90000);

it.skipIf(!CHROME)('opens also when the saved settings cannot start, and says what is wrong', async () => {
  const saved = { ...defaults(), start: { x: -70, y: 0, heading: 90 } }, p = await chrome(site.url + '#home', `${PLACES} if (!localStorage.getItem('override-sim-1')) localStorage.setItem('override-sim-1', ${JSON.stringify(JSON.stringify(saved))});`); open.push(p);
  await p.until(`!document.getElementById('boot')`, 30000); await p.until(`document.body.innerText.includes('Move its start position')`); expect(await p.get(`document.querySelector('.view > canvas') !== null`)).toBe(true); expect(p.errors).toEqual([]);
}, 90000);
