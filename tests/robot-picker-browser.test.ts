// The robot card and the window that changes it, in the built page in a real browser. Needs Chrome.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { robotTags } from '../src/ui/robot-stats.ts';
import { defaults } from '../src/ui/store.ts';
import { CHROME, chrome, files, nap } from './net-lab.ts';

const ROOT = path.join(import.meta.dirname, '..'); let dir = '', site: Awaited<ReturnType<typeof files>>, page: Awaited<ReturnType<typeof chrome>> | null = null;
beforeAll(async () => { if (!CHROME) return; dir = mkdtempSync(path.join(os.tmpdir(), 'picker-')); execFileSync(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--bypass-lock', '--mode', 'web', '--outDir', dir, '--emptyOutDir'], { cwd: ROOT, stdio: 'ignore' }); site = await files(dir); }, 120000);
afterAll(async () => { await page?.close(); site?.close(); if (dir) rmSync(dir, { recursive: true, force: true }); });
const press = async (p: Awaited<ReturnType<typeof chrome>>, key: string, vk: number) => { const o = { key, code: key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }; await p.send('Input.dispatchKeyEvent', { type: 'keyDown', ...o }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...o }); };

it.skipIf(!CHROME)('the Match tab card and the robot window show, search, filter, pick, close and move', async () => {
  const store = defaults(), robots = store.robots, mine = robots[store.robot], p = (page = await chrome(site.url, `globalThis.__places = ${JSON.stringify({ brokers: [], ice: [], cloud: '' })}; try { localStorage['override-sim-1'] = ${JSON.stringify(JSON.stringify(store))}; } catch {}`));
  await p.until(`document.querySelector('canvas') && !document.querySelector('.cover')`, 60000);
  // (1) The card shows the current robot's picture, name, tags and three bars.
  await p.until(`(() => { const c = document.querySelector('.panel .bot-card canvas.portrait.there'); if (!c) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return n > 1000; })()`, 30000);
  const card = await p.get(`(() => { const c = document.querySelector('.panel .bot-card'), cv = c.querySelector('canvas.portrait'), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i]) n++; return { name: c.querySelector('h3').textContent, tags: [...c.querySelectorAll('.bot-tags span')].map(e => e.textContent), bars: [...c.querySelectorAll('.stats .stat')].map(e => [e.querySelector('span').textContent, e.querySelector('b').textContent, e.querySelector('i > i').style.width]), canvases: c.querySelectorAll('canvas.portrait').length, there: cv.classList.contains('there'), px: cv.width + 'x' + cv.height, opaque: n }; })()`);
  expect(card.name).toBe(mine.name); expect(card.tags).toEqual(robotTags(mine)); expect(card.tags.length).toBeGreaterThan(0); expect(card.bars.map((b: string[]) => b[0])).toEqual(['Speed', 'Turning', 'Lift']);
  for (const [, text, width] of card.bars as [string, string, string][]) { expect(text.trim()).not.toBe(''); expect(width.endsWith('%')).toBe(true); expect(parseFloat(width)).toBeGreaterThan(0); }
  expect(card.canvases).toBe(1); expect(card.there).toBe(true); expect(card.px).toBe('440x440'); expect(card.opaque).toBeGreaterThan(1000);

  // (2) 'Change robot' opens the window with one tile for each saved robot and the current one marked Selected.
  await p.click('Change robot'); await p.until(`document.querySelector('dialog.bots[open]')`, 10000);
  const tiles = () => p.get(`[...document.querySelectorAll('dialog.bots[open] .bot-tile')].map(e => ({ name: e.querySelector('h3').textContent, pressed: e.getAttribute('aria-pressed'), note: e.querySelector('.bot-name em')?.textContent ?? '', off: e.hidden || !e.getClientRects().length }))`) as Promise<{ name: string; pressed: string; note: string; off: boolean }[]>;
  const all = await tiles(); expect(all.map(t => t.name)).toEqual(robots.map(r => r.name)); expect(all.filter(t => t.pressed === 'true').map(t => t.name)).toEqual([mine.name]); expect(all.filter(t => t.note === 'Selected').map(t => t.name)).toEqual([mine.name]); expect(all.filter(t => t.note).length).toBe(1);
  const shown = async () => (await tiles()).filter(t => !t.off).map(t => t.name), search = (text: string) => p.ev(`const i = document.querySelector('dialog.bots[open] input[type=search]'); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new Event('input', { bubbles: true }));`);
  const none = () => p.get(`(() => { const e = document.querySelector('dialog.bots[open] .nothing-found'); return { hidden: e.hidden, shown: !!e.getClientRects().length, text: e.textContent }; })()`) as Promise<{ hidden: boolean; shown: boolean; text: string }>;

  // (3) Search hides the tiles that do not fit, an empty result says so, and the lift buttons filter.
  await search('850'); expect(await shown()).toEqual(['8501A Bullet']); expect((await none()).shown).toBe(false);
  await search('zzzz'); expect(await shown()).toEqual([]); const msg = await none(); expect(msg.shown).toBe(true); expect(msg.hidden).toBe(false); expect(msg.text).toContain('No robot matches'); expect(msg.text).toContain('zzzz');
  await search(''); expect(await shown()).toEqual(robots.map(r => r.name)); expect((await none()).shown).toBe(false);
  const chip = (text: string) => p.ev(`[...document.querySelectorAll('dialog.bots[open] .chips button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
  await chip('Double reverse four-bar'); const arm = robots.filter(r => r.lift.type === 'dr4b').map(r => r.name); expect(arm.length).toBeGreaterThan(0); expect(await shown()).toEqual(arm);
  expect(await p.get(`[...document.querySelectorAll('dialog.bots[open] .chips button')].filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.textContent.trim())`)).toEqual(['Double reverse four-bar']);
  await chip('All'); expect(await shown()).toEqual(robots.map(r => r.name));

  // (4) Pressing another tile closes the window, saves the robot in localStorage and shows it on the card.
  const pick = robots.findIndex(r => r.lift.type === 'dr4b'), pickName = robots[pick].name;
  await p.ev(`[...document.querySelectorAll('dialog.bots[open] .bot-tile')].find(e => e.querySelector('h3').textContent === ${JSON.stringify(pickName)}).click()`);
  await p.until(`!document.querySelector('dialog.bots[open]')`, 10000); await p.until(`!document.querySelector('dialog.bots')`, 10000);
  await p.until(`(() => { try { const s = JSON.parse(localStorage['override-sim-1']); return s.robot === ${pick} && s.robots[s.robot].name === ${JSON.stringify(pickName)}; } catch { return false; } })()`, 10000);
  await p.until(`document.querySelector('.panel .bot-card h3')?.textContent === ${JSON.stringify(pickName)}`, 10000);
  await p.until(`(() => { const c = document.querySelector('.panel .bot-card canvas.portrait.there'); if (!c) return false; const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; for (let i = 3; i < d.length; i += 4) if (d[i]) return true; return false; })()`, 30000);
  expect(await p.get(`[...document.querySelectorAll('.panel .bot-card .bot-tags span')].map(e => e.textContent)`)).toEqual(robotTags(robots[pick]));

  // (5) Escape closes the window without changing anything.
  await p.click('Change robot'); await p.until(`document.querySelector('dialog.bots[open]') && document.activeElement?.matches('.bot-tile')`, 10000);
  const kept = await p.get(`localStorage['override-sim-1']`); await press(p, 'Escape', 27); await p.until(`!document.querySelector('dialog.bots[open]')`, 10000); await p.until(`!document.querySelector('dialog.bots')`, 10000); await nap(350);
  expect(await p.get(`localStorage['override-sim-1']`)).toBe(kept); expect(await p.get(`JSON.parse(localStorage['override-sim-1']).robot`)).toBe(pick); expect(await p.get(`document.querySelector('.panel .bot-card h3')?.textContent`)).toBe(pickName);

  // (6) Arrow keys move between the tiles; Home and End go to the ends.
  await p.click('Change robot'); await p.until(`document.querySelector('dialog.bots[open]') && document.activeElement?.matches('.bot-tile[aria-pressed=true]')`, 10000);
  const at = () => p.get(`document.activeElement?.closest('.bot-tile')?.querySelector('h3')?.textContent ?? ''`), names = robots.map(r => r.name);
  await press(p, 'ArrowRight', 39); expect(await at()).toBe(names[pick + 1]);
  await press(p, 'ArrowDown', 40); expect(await at()).toBe(names[pick + 3]);
  await press(p, 'ArrowLeft', 37); expect(await at()).toBe(names[pick + 2]);
  await press(p, 'ArrowUp', 38); expect(await at()).toBe(names[pick]);
  await press(p, 'End', 35); expect(await at()).toBe(names[names.length - 1]);
  await press(p, 'Home', 36); expect(await at()).toBe(names[0]);
  await press(p, 'Escape', 27); await p.until(`!document.querySelector('dialog.bots[open]')`, 10000);
  expect(await p.get(`JSON.parse(localStorage['override-sim-1']).robot`)).toBe(pick); expect(await p.get(`document.querySelector('.panel .bot-card h3')?.textContent`)).toBe(pickName);

  // (7) Nothing was logged as an error.
  expect(p.errors).toEqual([]);
}, 90000);
