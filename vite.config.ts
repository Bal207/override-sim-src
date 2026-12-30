import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const ROOT = import.meta.dirname, WHAT = ['src', 'server/play', 'cloud/src/rules.ts', 'public', 'index.html', 'package-lock.json'];
/** A number that changes with everything that is in the page. Two pages play together only when theirs is the same. */
function build() {
  const sum = createHash('sha256'), add = (f: string) => { if (path.basename(f).startsWith('.')) return; if (statSync(f).isDirectory()) return readdirSync(f).sort().forEach(n => add(path.join(f, n))); sum.update(path.relative(ROOT, f)).update('\0').update(readFileSync(f)); };
  for (const f of WHAT) add(path.join(ROOT, f)); return 1000 + sum.digest().readUInt32BE() % 998000;
}
/** The libraries in the page ask that their licences come along. */
const PARTS: [string, string][] = [['three', 'LICENSE'], ['@mujoco/mujoco', '../../typescript/LICENSE'], ['@fontsource-variable/archivo', 'LICENSE']];
const licences = (): Plugin => ({ name: 'licences', apply: 'build', generateBundle() {
  const all = PARTS.map(([name, file]) => { const dir = path.join(ROOT, 'node_modules', name), p = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')), f = path.join(dir, file); if (!existsSync(f)) this.error(`No licence text for ${name}.`); return `${'='.repeat(78)}\n${name} ${p.version}, ${p.license}, unchanged. Source: https://www.npmjs.com/package/${name}/v/${p.version}\n${'='.repeat(78)}\n\n${readFileSync(f, 'utf8').trim()}\n`; });
  this.emitFile({ type: 'asset', fileName: 'licences.txt', source: `BSIM is a fan project. It is not affiliated with VEX Robotics or the RECF. Field, game and robot parts are drawn from CAD files that VEX Robotics publishes, and remain theirs.\n\nThe page contains these libraries:\n\n${all.join('\n')}` });
} });
/** The author's own routines stay private: the public page knows them by name only, so that a saved copy is still recognised. */
const PRIVATE = /\/src\/(ui\/(high-score|skills-score)|games\/\w+\/routines)\.ts$/;
const withoutSteps = (t: string) => { let out = '', i = 0; for (;;) { const k = t.indexOf('steps: [', i); if (k < 0) return out + t.slice(i); let j = k + 8, deep = 1, quote = ''; for (; deep; j++) { if (j >= t.length) throw new Error('A list of steps has no end.'); const c = t[j]; if (quote) { if (c === '\\') j++; else if (c === quote) quote = ''; } else if (/['"`]/.test(c)) quote = c; else if (c === '[') deep++; else if (c === ']') deep--; } out += t.slice(i, k) + 'steps: []'; i = j; } };
const unowned = (): Plugin => ({ name: 'without the routines of the author', enforce: 'pre', transform: (code, id) => (PRIVATE.test(id.split('?')[0]) ? { code: withoutSteps(code), map: null } : null) });
// `base` is relative, so the built page also works in a folder of a web address, as on GitHub Pages.
export default defineConfig(({ mode }) => ({ base: './', plugins: [licences(), ...(mode === 'web' ? [unowned()] : [])], ...(mode === 'web' ? { define: { __BUILD__: String(build()) } } : {}), worker: { format: 'es', plugins: () => (mode === 'web' ? [unowned()] : []) }, optimizeDeps: { exclude: ['@mujoco/mujoco'] }, build: { target: 'es2023' }, server: { watch: { ignored: ['**/.cache/**', '**/tests/**'] } }, test: { testTimeout: 60000, exclude: ['**/node_modules/**', '**/dist/**', '.cache/**'] /* copies in there have tests of their own */ } }) as never);
