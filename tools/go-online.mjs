// Puts the page on a free web address, https://NAME.github.io/override-sim/. Only the built page goes there, not this project.
//   npm run go-online                  asks first, then puts it online or updates it
//   npm run go-online -- --look        builds, checks and says what it would do, and sends nothing
//   npm run go-online -- --take-down   switches the page off and removes its files
// It touches one project on GitHub, and only if that is new, or empty and made here, or has the page of an earlier run.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

const ROOT = path.resolve(import.meta.dirname, '..'), GH = process.env.GH ?? 'gh', NAME = process.env.SITE_NAME ?? 'override-sim', BRANCH = 'gh-pages', MARK = '.override-sim-page', ABOUT = 'BSIM, a fan-made V5RC robot simulator in the browser. Not affiliated with VEX Robotics or the RECF.';
const args = process.argv.slice(2), look = args.includes('--look'), down = args.includes('--take-down'), OTHER = 'Choose another name: SITE_NAME=override-sim-page npm run go-online';
class Stop extends Error {}
const stop = t => { throw new Stop(t); }, run = (f, a, o = {}) => execFileSync(f, a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6, ...o }).trim(), why = e => String(e.stderr || e.message).trim().split('\n').slice(-6).join('\n');
/** Asks GitHub. Null only when it says that there is no such thing: no answer is not a no. */
const ask = (...a) => { try { return run(GH, ['api', ...a]); } catch (e) { if (/HTTP 404/.test(String(e.stderr) + String(e.stdout))) return null; return stop(`GitHub did not answer as expected, so nothing more was done.\n${why(e)}`); } };
const sure = async q => { if (args.includes('--yes')) return; if (!process.stdin.isTTY) stop('Nothing was sent: this has to be started in Terminal, so that you can answer.'); const r = createInterface({ input: process.stdin, output: process.stdout }), a = await r.question(q); r.close(); if (a.trim().toLowerCase() !== 'yes') stop('Nothing was sent.'); };
const files = d => readdirSync(d, { recursive: true }).map(String).filter(f => statSync(path.join(d, f)).isFile()).sort();

/** Stops when something is in the folder that does not belong on the web. */
function inspect(dir, who) {
  const user = os.userInfo().username, said = k => { try { return run('git', ['config', k], { cwd: ROOT }); } catch { return ''; } }, name = said('user.name');
  const secret = [os.homedir(), ROOT, os.tmpdir(), user.length > 3 ? user : '', os.hostname().replace(/\.local$/, ''), said('user.email'), name.toLowerCase() !== who.toLowerCase() && name.length > 3 ? name : ''].filter(s => s.length > 3), bad = [];
  const token = /\bgh[opsur]_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}|\bsk-[\w-]{30,}|\bAKIA[0-9A-Z]{16}\b|-----BEGIN [A-Z ]*PRIVATE KEY-----/, fine = /^(index\.html|README\.md|licences\.txt|preview\.jpg|\.nojekyll|\.override-sim-page|models\/[\w-]+\.glb|assets\/[\w.-]+\.(js|css|wasm|woff2))$/;
  const ours = /https:\/\/[\w.-]+\.workers\.dev/.exec(readFileSync(path.join(ROOT, 'src/net/cloud.ts'), 'utf8'))?.[0].toLowerCase(); // the address of our own server may carry the name of its account
  for (const f of files(dir)) { const t = readFileSync(path.join(dir, f), 'latin1'), low = ours ? t.toLowerCase().replaceAll(ours, '') : t.toLowerCase(); if (!fine.test(f)) bad.push(`${f}: not a kind of file that the page needs`); if (secret.some(s => low.includes(Buffer.from(s.toLowerCase()).toString('latin1')))) bad.push(`${f}: has a name, an e-mail address or a folder of this computer in it`); if (token.test(t)) bad.push(`${f}: has something in it that looks like a password`); if (/\/[/*][#@] ?sourceMappingURL=/.test(t)) bad.push(`${f}: leads to its source code`); }
  if (bad.length) stop(`Nothing was sent, because the finished page has something in it that should not be public:\n  ${bad.join('\n  ')}`);
}

const tmp = mkdtempSync(path.join(os.tmpdir(), 'go-online-'));
async function main() {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(NAME)) stop('SITE_NAME may only have letters, digits, dots and dashes.');
  let who; try { who = run(GH, ['api', 'user', '--jq', '.login']); } catch (e) { stop(`GitHub is not reachable or you are not signed in. Install its tool with "brew install gh" and run "gh auth login" once.\n${why(e)}`); } if (!/^[A-Za-z0-9-]+$/.test(who)) stop('GitHub did not say who is signed in.');
  const repo = `${who}/${NAME}`, url = `https://${who.toLowerCase()}.github.io/${NAME}/`, remote = process.env.SITE_REMOTE ?? `https://github.com/${repo}.git`, site = path.join(tmp, 'site');
  // No name, e-mail address, time zone, hook or ignore list of this computer. The word for GitHub comes from `gh` and is stored nowhere.
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), TZ: 'UTC', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...a) => { try { return run('git', ['-c', 'user.name=Override Sim', '-c', 'user.email=page@override-sim.invalid', '-c', 'core.autocrlf=false', '-c', 'credential.helper=', '-c', `credential.helper=!'${GH}' auth git-credential`, ...a], { cwd: site, env }); } catch (e) { return stop(`The files could not be sent. What was online before is still there.\n${why(e)}`); } };

  // Is that project ours? Everything that is unclear stops here.
  const seen = JSON.parse(ask(`repos/${repo}`) ?? 'null'); let head = '';
  if (seen) {
    if (seen.full_name.toLowerCase() !== repo.toLowerCase()) stop(`${repo} was renamed to ${seen.full_name}. ${OTHER}`); if (seen.private) stop(`${repo} is private, and GitHub shows pages of private projects only on paid plans. ${OTHER}`);
    const branches = JSON.parse(ask(`repos/${repo}/branches?per_page=100`) ?? '[]').map(b => b.name), old = branches.includes(BRANCH); if (branches.some(b => b !== BRANCH)) stop(`${repo} has something else in it (${branches.filter(b => b !== BRANCH).slice(0, 3).join(', ')}). This only uses a project that has nothing but the page. ${OTHER}`);
    if (old && !ask(`repos/${repo}/contents/${MARK}?ref=${BRANCH}`)) stop(`${repo} already has another page. ${OTHER}`); if (!old && seen.description !== ABOUT) stop(`${repo} exists already and was not made here. ${OTHER}`);
    if (old) head = JSON.parse(ask(`repos/${repo}/branches/${BRANCH}`)).commit.sha;
  }
  mkdirSync(site); const push = note => { git('init', '-q', '-b', BRANCH); git('add', '-A', '-f'); git('commit', '-q', '--no-gpg-sign', '-m', note); git('push', '-q', `--force-with-lease=${BRANCH}:${head}`, remote, BRANCH); }; // only if nobody changed it since the look above

  if (down) {
    if (!seen || !head) stop(`Nothing of this is online at ${repo}.`); console.log(`This switches off ${url} and removes the files of the page from https://github.com/${repo}. Nobody can open the page or its rooms after that.`); if (look) return console.log('Nothing was changed.'); await sure('Take it down? Type yes: ');
    if (ask(`repos/${repo}/pages`)) ask('-X', 'DELETE', `repos/${repo}/pages`); writeFileSync(path.join(site, MARK), 'The page was taken down.\n'); push('Taken down');
    return console.log(`The page is off. It can take ten minutes until it is gone everywhere.\nThe empty project is still there. To remove that and every earlier version too, open https://github.com/${repo}/settings and choose "Delete this repository".\n"npm run go-online" puts the page back.`);
  }

  console.log('Building the page…'); try { run(process.execPath, [path.join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', ROOT, '--mode', 'web', '--outDir', site, '--emptyOutDir', '--logLevel', 'error'], { env: { ...process.env, NODE_ENV: 'production' } }); } catch (e) { stop(`The page could not be built, so nothing was sent.\n${why(e)}`); }
  const index = path.join(site, 'index.html'); if (!existsSync(index)) stop('The build has no page in it.'); const html = readFileSync(index, 'utf8'), entry = /assets\/index-[\w-]+\.js/.exec(html)?.[0]; if (!entry) stop('The build has no program in it.');
  writeFileSync(index, html.replace('content="./preview.jpg"', `content="${url}preview.jpg"`).replace('</title>', `</title>\n<meta property="og:url" content="${url}">`)); // previews of a link need whole addresses
  writeFileSync(path.join(site, '.nojekyll'), ''); writeFileSync(path.join(site, MARK), 'Made by "npm run go-online", which replaces everything here.\n'); writeFileSync(path.join(site, 'README.md'), `# BSIM\n\n${ABOUT}\n\n**Play: ${url}**\n\nPush Back and High Stakes can be played too, alone or online.\n\nThese are the files of the finished page. The libraries in it and their licences are in [licences.txt](licences.txt).\n`);
  inspect(site, who); const all = files(site), mb = all.reduce((n, f) => n + statSync(path.join(site, f)).size, 0) / 1e6; if (mb > 200) stop(`The page has ${mb.toFixed(0)} MB, which is far more than it should have.`);
  console.log(`\nThis puts ${all.length} files (${mb.toFixed(0)} MB, only the finished page) on GitHub, where everybody can see them:\n  ${seen ? (head ? 'update of' : 'project') : 'new public project'}  https://github.com/${repo}, branch ${BRANCH}\n  address  ${url}\nIt costs nothing. "npm run go-online -- --take-down" takes it back.\n`);
  if (process.env.SITE_KEEP) cpSync(site, process.env.SITE_KEEP, { recursive: true }); if (look) return console.log(`${all.map(f => `  ${(statSync(path.join(site, f)).size / 1e3).toFixed(0).padStart(6)} KB  ${f}`).join('\n')}\nNothing was sent.`);
  await sure('Put it online? Type yes: ');
  if (!seen) try { run(GH, ['repo', 'create', repo, '--public', '--disable-issues', '--disable-wiki', '--description', ABOUT]); } catch (e) { stop(`GitHub did not make the project, so nothing was sent.\n${why(e)}`); }
  push('The page');
  const by = p => p?.source?.branch === BRANCH && p.source.path === '/', pages = () => JSON.parse(ask(`repos/${repo}/pages`) ?? 'null'), hand = `The files are there, but the page could not be switched on. Open https://github.com/${repo}/settings/pages and choose the branch ${BRANCH}, or run this again.`; let p = pages();
  if (!by(p)) { try { run(GH, ['api', '-X', p ? 'PUT' : 'POST', `repos/${repo}/pages`, '-f', `source[branch]=${BRANCH}`, '-f', 'source[path]=/']); } catch { /* GitHub may have switched it on by itself */ } p = pages(); if (!by(p)) stop(hand); }
  if (process.env.SITE_REMOTE) return console.log(`It should be at ${url} soon.`); console.log('Sent. GitHub needs a minute or two…');
  for (let i = 0; i < 50; i++) { await new Promise(r => setTimeout(r, 6000)); if (await fetch(`${url}?${Date.now()}`).then(r => r.text()).then(t => t.includes(entry)).catch(() => false)) return console.log(`Online: ${url}\nOpen it, press "Play with friends" and send the link.`); }
  console.log(`GitHub takes longer than usual. It should be at ${url} soon. If not, look at https://github.com/${repo}/actions.`);
}
try { await main(); } catch (e) { console.error(e instanceof Stop ? e.message : e); process.exitCode = 1; } finally { rmSync(tmp, { recursive: true, force: true }); }
