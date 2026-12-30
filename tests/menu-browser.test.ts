// The match behind the menu, in the built page in a real browser: it plays, follows the game, and leaves the player's own field alone. Needs Chrome.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { CHROME, chrome, files, nap } from './net-lab.ts';

const ROOT = path.join(import.meta.dirname, '..'), SHOTS = process.env.SHOTS; let dir = '', site: Awaited<ReturnType<typeof files>>, page: Awaited<ReturnType<typeof chrome>> | null = null;
/** Counts the workers that run and what they say, from outside the page. */
const WATCH = `globalThis.__places = ${JSON.stringify({ brokers: [], ice: [], cloud: '' })}; { const W = Worker, l = (globalThis.__workers = []); globalThis.Worker = class extends W { constructor(...a) { super(...a); const me = { on: true, phase: '', time: 0, game: '', robots: 0 }; l.push(me); this.__me = me; this.addEventListener('message', e => { const m = e.data; if (m.t === 'ready') me.game = m.game ?? 'override'; if (m.t === 'frame') { me.phase = m.status.phase; me.time = m.time; me.robots = m.status.robots.length; } }); } terminate() { this.__me.on = false; super.terminate(); } }; }`;
beforeAll(async () => { if (!CHROME) return; dir = mkdtempSync(path.join(os.tmpdir(), 'menu-')); execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--bypass-lock', '--mode', 'web', '--outDir', dir, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' }); site = await files(dir); }, 180000);
afterAll(async () => { await page?.close(); site?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
it.skipIf(!CHROME)('plays behind the menu and stops when a page opens', async () => {
  const p = (page = await chrome(`${site.url}#home`, WATCH)), DEMO = `__workers.slice(1).find(w => w.on)`, shot = async (n: string) => { if (SHOTS) await p.shot(path.join(SHOTS, `${n}.png`)); };
  await p.until(`${DEMO}?.phase === 'driver'`, 60000); const mine = await p.get('__workers[0].time'); for (let i = 0; i < (SHOTS ? 4 : 1); i++) { await nap(SHOTS ? 8000 : 2500); await shot(`menu-${i}`); } expect(await p.get(`${DEMO}.time`)).toBeGreaterThan(1.5); expect(await p.get(`${DEMO}.robots`)).toBeGreaterThan(1); expect(await p.get('__workers[0].time')).toBeCloseTo(mine as number, 0);
  await p.ev(`[...document.querySelectorAll('.home .games button')].find(b => b.textContent.includes('Push Back')).click()`); await p.until(`${DEMO}?.game === 'pushback' && ${DEMO}.phase === 'driver'`, 30000); expect(await p.get(`document.querySelector('.home .games [aria-pressed=true]').textContent`)).toContain('Push Back'); expect(await p.get('__workers.slice(1).filter(w => w.on).length')).toBe(1); await nap(SHOTS ? 9000 : 500); await shot('menu-pushback');
  await p.ev(`document.querySelector('.home-list [data-id=play]').click()`); await p.until(`!${DEMO}`, 5000); await nap(700); await shot('setup'); expect(await p.get('__workers[0].phase')).toBe('ready'); await p.ev(`[...document.querySelectorAll('button')].find(b => b.getClientRects().length && /^Start/.test(b.textContent.trim())).click()`); await p.until(`['auton', 'driver'].includes(__workers[0].phase)`, 15000);
  if (SHOTS) for (let i = 0; i < 6; i++) { await nap(4000); await shot(`match-${i}`); } expect(p.errors).toEqual([]);
}, 200000);
