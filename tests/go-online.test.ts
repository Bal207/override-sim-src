// Putting the page online, rehearsed with a pretend GitHub and a project in a folder. Nothing leaves this computer.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = path.resolve(import.meta.dirname, '..'), made: string[] = []; afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
type Hub = { repo: null | { full_name: string; private: boolean; description: string }; pages: null | object; down?: boolean; calls: string[] };
const FAKE = (state: string, bare: string) => `#!${process.execPath}
const fs = require('fs'), { spawnSync } = require('child_process'), a = process.argv.slice(2), s = JSON.parse(fs.readFileSync(${JSON.stringify(state)})), git = (...x) => { const r = spawnSync('git', ['--git-dir', ${JSON.stringify(bare)}, ...x], { encoding: 'utf8' }); return r.status ? null : r.stdout.trim(); };
s.calls.push(a.join(' ')); const end = (o, code = 0) => { fs.writeFileSync(${JSON.stringify(state)}, JSON.stringify(s)); if (code) process.stderr.write(o); else process.stdout.write(typeof o === 'string' ? o : JSON.stringify(o)); process.exit(code); }, none = () => end('gh: Not Found (HTTP 404)', 1);
if (a[0] === 'api' && a[1] === 'user') end('Somebody'); if (s.down) end('gh: Bad gateway (HTTP 502)', 1);
if (a[0] === 'repo' && a[1] === 'create') { s.repo = { full_name: a[2], private: false, description: a[a.indexOf('--description') + 1] }; end(''); }
if (!s.repo) none(); const p = a.find(x => x.startsWith('repos/')).split('/').slice(3).join('/'), way = a[1] === '-X' ? a[2] : 'GET', heads = (git('for-each-ref', '--format=%(refname:short)', 'refs/heads') ?? '').split('\\n').filter(Boolean);
if (p === '') end(s.repo); if (p.startsWith('branches?')) end(heads.map(name => ({ name }))); if (p.startsWith('branches/')) end({ commit: { sha: git('rev-parse', p.slice(9)) } });
if (p.startsWith('contents/')) { const f = p.slice(9).split('?')[0]; git('cat-file', '-e', 'gh-pages:' + f) === null ? none() : end({ name: f }); }
if (p === 'pages') { if (way === 'GET') s.pages ? end(s.pages) : none(); s.pages = way === 'DELETE' ? null : { source: { branch: 'gh-pages', path: '/' } }; end(''); } none();
`;
function hub(repo: Hub['repo'] = null) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'hub-')), bare = path.join(dir, 'remote.git'), state = path.join(dir, 'state.json'), gh = path.join(dir, 'gh'); made.push(dir); execFileSync('git', ['init', '-q', '--bare', bare]); writeFileSync(state, JSON.stringify({ repo, pages: null, calls: [] })); writeFileSync(gh, FAKE(state, bare)); chmodSync(gh, 0o755);
  const git = (...a: string[]) => execFileSync('git', ['--git-dir', bare, ...a], { encoding: 'utf8' }).trim(), read = (): Hub => JSON.parse(readFileSync(state, 'utf8'));
  return { dir, git, read, set: (o: Partial<Hub>) => writeFileSync(state, JSON.stringify({ ...read(), ...o })), heads: () => git('for-each-ref', '--format=%(refname:short)', 'refs/heads'), names: () => git('ls-tree', '-r', '--name-only', 'gh-pages').split('\n'),
    other: (branch: string, file: string) => { const w = path.join(dir, `w${Math.random()}`), g = (...a: string[]) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x.invalid', ...a], { cwd: w, stdio: 'pipe' }); execFileSync('git', ['init', '-q', '-b', branch, w]); writeFileSync(path.join(w, file), 'x'); g('add', '-A'); g('commit', '-q', '--no-gpg-sign', '-m', 'x'); g('push', '-q', '-f', bare, branch); },
    go: (...l: (string | Record<string, string>)[]) => { const r = spawnSync(process.execPath, [path.join(ROOT, 'tools/go-online.mjs'), ...l.filter(x => typeof x === 'string')], { encoding: 'utf8', env: { ...process.env, ...Object.assign({}, ...l.filter(x => typeof x !== 'string')), GH: gh, SITE_REMOTE: bare, SITE_NAME: 'override-sim' } }); return { code: r.status, text: r.stdout + r.stderr }; } };
}
const changes = (h: ReturnType<typeof hub>) => h.read().calls.filter(c => /^repo create|-X/.test(c));
describe('putting the page online', () => {
  it('sends only the finished page, updates it, and takes it down', () => {
    const h = hub(), look = h.go('--look'); expect(look.text).toMatch(/new public project[^]*Nothing was sent/); expect(changes(h)).toEqual([]); expect(h.heads()).toBe(''); expect(h.go().text).toMatch(/started in Terminal/); expect(changes(h)).toEqual([]); // nobody there to say yes
    const r = h.go('--yes'); expect(r.text).toMatch(/It should be at https:\/\/somebody\.github\.io\/override-sim\/ soon/); expect(r.code).toBe(0); expect(h.heads()).toBe('gh-pages'); const names = h.names(); expect(names).toEqual(expect.arrayContaining(['index.html', 'licences.txt', 'preview.jpg', '.nojekyll', 'models/field.glb'])); expect(names.filter(n => /\.(ts|map|cpp|py|json)$|^(src|server|tests|tools)\//.test(n))).toEqual([]);
    expect(h.git('log', '--format=%an %ae %cn %ce %ad', 'gh-pages')).toMatch(/^Override Sim page@override-sim\.invalid Override Sim page@override-sim\.invalid .* \+0000$/); expect(h.git('show', 'gh-pages:index.html')).toContain('content="https://somebody.github.io/override-sim/preview.jpg"'); expect(h.read().pages).toEqual({ source: { branch: 'gh-pages', path: '/' } });
    const again = h.go('--yes'); expect(again.text).toMatch(/update of/); expect(again.code).toBe(0); expect(h.git('rev-list', '--count', 'gh-pages')).toBe('1'); expect(changes(h)).toHaveLength(2);
    const off = h.go('--take-down', '--yes'); expect(off.text).toMatch(/The page is off/); expect(h.names()).toEqual(['.override-sim-page']); expect(h.read().pages).toBeNull(); expect(h.go('--yes').code).toBe(0); expect(h.names()).toContain('index.html');
  });
  it('leaves alone what it did not make, and stops when GitHub gives no clear answer', () => {
    const repo = { full_name: 'Somebody/override-sim', private: false, description: 'mine' }, refused = (h: ReturnType<typeof hub>, say: RegExp, ...a: string[]) => { const was = h.heads() && h.git('for-each-ref'), r = h.go('--yes', ...a); expect(r.code).toBe(1); expect(r.text).toMatch(say); expect(changes(h)).toEqual([]); expect(h.heads() && h.git('for-each-ref')).toBe(was); };
    refused(hub(repo), /was not made here/); refused(hub({ ...repo, private: true }), /is private/); refused(hub({ ...repo, full_name: 'Somebody/new' }), /was renamed/); let h = hub(repo); h.other('main', 'a.txt'); refused(h, /has something else in it \(main\)/); refused(h, /has something else in it/, '--take-down'); h = hub(repo); h.other('gh-pages', 'index.html'); refused(h, /already has another page/); refused(h, /already has another page/, '--take-down'); h = hub(); h.set({ down: true }); refused(h, /did not answer as expected[^]*502/); refused(hub(), /Nothing of this is online/, '--take-down');
  });
  it('stops when something private is in the page', () => {
    const h = hub(), r = h.go('--yes', { HOME: 'GLTFLoader' }); expect(r.code).toBe(1); expect(r.text).toMatch(/Nothing was sent[^]*assets\/index-\S+\.js: has a name, an e-mail address or a folder of this computer/); expect(changes(h)).toEqual([]); expect(h.heads()).toBe(''); // a home folder whose name is in the page
  });
});
