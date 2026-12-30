// Community-style PROS project layouts built by the same builder: a library with its own include and source folders, EZ-Template's <bits/stdc++.h>, RW-Template's sim/rw, and VEXcode projects told apart from PROS ones.
import { afterAll, describe, expect, it } from 'vitest';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, isVexcodeProject } from '../server/build.ts';

// PROS headers belong to the user's project, so these run only where one exists. Set PROS_PROJECT to use another.
const HOLO = process.env.PROS_PROJECT ?? path.join(homedir(), 'Desktop/Projects/HoloLib/HoloLib');
const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/pros');
const temps: string[] = []; afterAll(() => temps.forEach(d => rmSync(d, { recursive: true, force: true })));
/** A copy of a fixture layout with the real PROS headers linked in beside its own headers. */
const project = (name: string) => { const d = mkdtempSync(path.join(tmpdir(), 'layout-')); temps.push(d); cpSync(path.join(FIX, name), d, { recursive: true }); for (const f of existsSync(path.join(HOLO, 'include')) ? readdirSync(path.join(HOLO, 'include')) : []) { const dst = path.join(d, 'include', f); if (!existsSync(dst)) symlinkSync(path.join(HOLO, 'include', f), dst); } return d; };
describe.skipIf(!existsSync(path.join(HOLO, 'include/api.h')))('community project layouts', () => {
  it('builds a LemLib-like project with its own include folder, source folder and namespace', async () => { const b = await build(project('lemlike')); expect(b.errors).toEqual([]); }, 120000);
  it('builds an EZ-Template-like project that includes <bits/stdc++.h>', async () => { const b = await build(project('ezlike')); expect(b.errors).toEqual([]); }, 120000);
  it('builds an RW-Template-like project from the simulator source in sim/rw', async () => { const b = await build(project('rwlike')); expect(b.errors).toEqual([]); }, 120000);
  it('names a library function that is missing instead of stubbing it', async () => { const b = await build(project('missingcall')); expect(b.ok).toBe(false); expect(b.errors.map(e => e.text).join('\n')).toMatch(/not_here/); }, 120000);
});
describe('VEXcode projects', () => {
  it('are told apart from PROS projects and explained', async () => { const d = mkdtempSync(path.join(tmpdir(), 'vex-')); temps.push(d); mkdirSync(path.join(d, 'vex'), { recursive: true }); mkdirSync(path.join(d, 'src'), { recursive: true }); writeFileSync(path.join(d, 'vex/mkenv.mk'), ''); writeFileSync(path.join(d, 'vex/mkrules.mk'), ''); writeFileSync(path.join(d, 'compile_commands.json'), '[]'); writeFileSync(path.join(d, 'Test.v5code'), '{}'); writeFileSync(path.join(d, 'src/main.cpp'), '#include "vex.h"\nint main() { return 0; }\n'); expect(isVexcodeProject(d)).toBe(true); const b = await build(d); expect(b.ok).toBe(false); expect(b.errors[0].text).toMatch(/VEXcode project/); expect(b.errors[0].text).toMatch(/JAR-Template/); expect(b.errors[0].text).toMatch(/Routines page/); });
  it('keep the plain message for folders that are neither', async () => { const d = mkdtempSync(path.join(tmpdir(), 'plain-')); temps.push(d); expect(isVexcodeProject(d)).toBe(false); const b = await build(d); expect(b.ok).toBe(false); expect(b.errors[0].text).toMatch(/not a PROS project/); });
});