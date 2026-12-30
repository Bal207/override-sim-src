// Changing the game quickly, during a countdown and in a match, in the built page in a real browser. Needs Chrome.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { gameOf } from '../src/games/index.ts';
import { CHROME, chrome, files, nap } from './net-lab.ts';

const ROOT = path.join(import.meta.dirname, '..'); let dir = '', site: Awaited<ReturnType<typeof files>>, page: Awaited<ReturnType<typeof chrome>> | null = null;
beforeAll(async () => { if (!CHROME) return; dir = mkdtempSync(path.join(os.tmpdir(), 'switch-')); execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--bypass-lock', '--mode', 'web', '--outDir', dir, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' }); site = await files(dir); }, 180000);
afterAll(async () => { await page?.close(); site?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
it.skipIf(!CHROME)('quick changes, and changes during a match, end on a working field', async () => {
  const p = (page = await chrome(site.url, `globalThis.__places = ${JSON.stringify({ brokers: [], ice: [], cloud: '' })};`)), STRIP: Record<string, string> = { override: 'Stacks on each goal', highstakes: 'Rings on each stake', pushback: 'Blocks in each goal and loader' };
  await p.until(`document.querySelector('canvas') && !document.querySelector('.cover')`, 90000);
  const open = (id: string) => p.ev(`[...document.querySelectorAll('.home .games button')].find(b => b.textContent.includes(${JSON.stringify(gameOf(id as never).name)})).click()`);
  /** The strip belongs to the game, the clock is ready, and no error was told. */
  const works = async (id: string) => { await p.until(`document.querySelector('.goals').getAttribute('aria-label') === ${JSON.stringify(STRIP[id])}`, 40000); await nap(500); expect(await p.get(`document.querySelector('.goals').getAttribute('aria-label')`)).toBe(STRIP[id]); expect(await p.get(`[...document.querySelectorAll('.flag')].map(f => f.textContent).filter(t => /error/i.test(t))`)).toEqual([]); expect(p.errors).toEqual([]); };
  for (const id of ['highstakes', 'pushback', 'override', 'pushback', 'highstakes', 'override']) { await open(id); await works(id); }
  for (const wait of [0, 150, 300]) { await open('highstakes'); await nap(wait); await open('pushback'); await nap(wait); await open('override'); await nap(wait); await open('pushback'); await works('pushback'); await open('override'); await works('override'); }
  // During the countdown and in the middle of a match.
  for (const wait of [300, 3500]) {
    await p.ev(`document.querySelector('.home-list [data-id=play]').click()`); await nap(300); await p.ev(`[...document.querySelectorAll('button')].find(b => b.getClientRects().length && /^Start/.test(b.textContent.trim())).click()`); await nap(wait);
    await open('highstakes'); await works('highstakes'); await nap(1000); await works('highstakes'); await p.ev(`history.back()`); await nap(400); await open('override'); await works('override');
    if (await p.get(`document.body.dataset.screen !== 'home'`)) { await p.ev(`document.querySelector('.to-home')?.click()`); await nap(400); }
  }
}, 300000);
