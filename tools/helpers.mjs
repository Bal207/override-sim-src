// Runs OpenCode agents on small, separate tasks, each in its own copy of the project, and reports what they changed.
//   node tools/helpers.mjs <work folder> <task.md>...
// A task file starts with `check: <test files>` on its first line; the rest is what the agent is told. Nothing is merged: read <work folder>/<task>/changes.diff.
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, createWriteStream, rmSync } from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(import.meta.dirname, '..'), [work, ...tasks] = process.argv.slice(2);
if (!work || !tasks.length) { console.log('node tools/helpers.mjs <work folder> <task.md>...'); process.exit(1); }
/** Free ones only, best first. The next one takes over when one fails or writes nothing. */
const MODELS = (process.env.MODELS ?? 'opencode/deepseek-v4.1-flash-free,opencode/mimo-v2.6-flash-free,nvidia/z-ai/glm-5.3-flash').split(','), LIMIT = (+process.env.MINUTES || 25) * 60e3;
/** How long to wait for a used-up free limit (HOURS), and how many work at once (JOBS). */
const WAIT = (+process.env.HOURS || 0) * 3600e3, JOBS = +process.env.JOBS || 4;
const SKIP = new Set(['.git', '.cache', '.claude', '.freebuff', 'dist', '.env', '.dev.vars']);
/** They may read and change their own copy and run the checks. Nothing outside it, no web. */
const RULES = { $schema: 'https://opencode.ai/config.json', share: 'disabled', permission: { edit: 'allow', read: 'allow', glob: 'allow', grep: 'allow', external_directory: 'deny', webfetch: 'deny', websearch: 'deny', task: 'deny', bash: { '*': 'deny', 'npx tsc*': 'allow', 'npx vitest run*': 'allow', 'ls*': 'allow', 'cat *': 'allow', 'grep *': 'allow', 'rg *': 'allow', 'sed -n*': 'allow', 'head*': 'allow', 'tail*': 'allow', 'wc*': 'allow', 'echo *': 'allow', 'sort*': 'allow', 'diff *': 'allow', pwd: 'allow', 'git diff*': 'allow', 'git status*': 'allow' } } };
const MANNERS = '\n\nRules: work only in this folder. Strict TypeScript, imports with the .ts ending, dense lines and short comments that say why, like the files around. No new packages. Change only the files named above. No text in the interface beyond short plain labels. Run `npx tsc --noEmit` and the tests named above with --maxWorkers=2 and fix what fails; never weaken a test to make it pass. End with a short report: what you changed, the real test result, and what you are unsure about.';
const copy = (from, to, libs = true) => { mkdirSync(to, { recursive: true }); for (const f of readdirSync(from)) if (!SKIP.has(f) && (libs || f !== 'node_modules')) execFileSync('cp', process.platform === 'darwin' ? ['-Rc', path.join(from, f), to] : ['-R', '--reflink=auto', path.join(from, f), to]); for (const t of ['.vite', '.vite-temp', '.vitest-cache']) rmSync(path.join(to, 'node_modules', t), { recursive: true, force: true }); };
const run = (cmd, args, cwd, log, limit) => new Promise(done => { const out = createWriteStream(log, { flags: 'a' }), c = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }), t = setTimeout(() => c.kill(), limit); c.stdout.pipe(out, { end: false }); c.stderr.pipe(out, { end: false }); c.on('error', () => done(-1)); c.on('close', x => { clearTimeout(t); out.end(); done(x ?? -1); }); });
const diff = (a, b) => { try { return execFileSync('diff', ['-ruN', '-x', 'node_modules', '-x', 'opencode.json', '-x', '.git', a, b], { encoding: 'utf8', maxBuffer: 1e8 }); } catch (e) { return e.stdout ?? ''; } };
async function one(file) {
  const text = readFileSync(file, 'utf8'), name = path.basename(file, '.md'), dir = path.join(path.resolve(work), name), box = path.join(dir, 'copy'), was = path.join(dir, 'before'), checks = /^check:(.*)$/m.exec(text)?.[1].trim().split(/\s+/).filter(Boolean) ?? [], said = path.join(dir, 'agent.log');
  if (existsSync(dir)) return `${name}: ${dir} is there already. Move it away first.`; copy(ROOT, was, false);
  for (const m of MODELS) {
    if (existsSync(box)) rmSync(box, { recursive: true }); copy(ROOT, box); writeFileSync(path.join(box, 'opencode.json'), JSON.stringify(RULES)); execFileSync('git', ['init', '-q'], { cwd: box }); /* its own project: otherwise the real one around it counts as inside */ const t0 = Date.now(); let code = -1, seen = 0;
    for (let again = 0; ; again++) { // the free limit comes back after a while: wait, then go on with what is there already
      code = await run('opencode', ['run', '--standalone', '-m', m, '--title', `override-sim ${name}`, (again ? 'You were interrupted while working on the task below. Part of it may be in this folder already: look first, then finish it.\n\n' : '') + text + MANNERS], box, said, LIMIT);
      const log = readFileSync(said, 'utf8'), out = /usage limit reached|rate limit|too many requests/i.test(log.slice(seen).slice(-600)); seen = log.length; if (!out || Date.now() - t0 > WAIT) break; console.log(`${name}: limit reached, waiting`); await new Promise(r => setTimeout(r, 15 * 60e3));
    }
    const d = diff(was, box);
    if (!d) { console.log(`${name}: ${m} changed nothing (exit ${code})`); continue; }
    writeFileSync(path.join(dir, 'changes.diff'), d); const types = await run('npx', ['tsc', '--noEmit'], box, path.join(dir, 'types.log'), 3e5), tests = checks.length ? await run('npx', ['vitest', 'run', ...checks, '--maxWorkers=2'], box, path.join(dir, 'tests.log'), 6e5) : null;
    return `${name}: ${m}, ${Math.round((Date.now() - t0) / 1e3)} s, exit ${code}, types ${types ? 'WRONG' : 'ok'}, tests ${tests === null ? 'none named' : tests ? 'FAIL' : 'pass'}\n  ${[...d.matchAll(/^\+\+\+ (\S+)/gm)].map(x => path.relative(box, x[1])).join(', ')}`;
  } return `${name}: no model finished it`;
}
const queue = [...tasks]; await Promise.all(Array.from({ length: JOBS }, async () => { for (let t; (t = queue.shift()); ) console.log(await one(t).catch(e => `${path.basename(t, '.md')}: ${e.message.split('\n')[0]}`)); }));
