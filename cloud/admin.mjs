// Looks after the leaderboards. `npm run go-cloud` has put the address and the key into .cache/cloud/server.json.
//   npm run cloud-admin                       what players reported
//   npm run cloud-admin -- delete 12          deletes score 12 and its replay
//   npm run cloud-admin -- block "Some name"  signs a player out and hides their scores
//   npm run cloud-admin -- unblock "Some name"
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
const FILE = path.join(process.env.CLOUD_DIR ?? path.resolve(import.meta.dirname, '../.cache/cloud'), 'server.json'), [what = 'flags', ...rest] = process.argv.slice(2), about = rest.join(' ').trim(), out = (t, code = 0) => { console[code ? 'error' : 'log'](t); process.exit(code); };
const DO = { flags: ['GET', '/admin/flags'], delete: ['DELETE', `/admin/scores/${about}`, 'The score is deleted.'], block: ['POST', `/admin/ban/${encodeURIComponent(about)}`, `${about} is blocked.`], unblock: ['DELETE', `/admin/ban/${encodeURIComponent(about)}`, `${about} is not blocked any more.`] };
if (!Object.hasOwn(DO, what) || (what !== 'flags' && !about) || (what === 'delete' && !/^\d+$/.test(about))) out('Use: flags, delete NUMBER, block NAME or unblock NAME.', 1);
const { url, admin } = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}; if (!url || !admin) out('There is no server yet. Run `npm run go-cloud` first.', 1);
const [method, at, done] = DO[what], r = await fetch(url + at, { method, headers: { 'x-admin': admin }, signal: AbortSignal.timeout(20000) }).catch(() => null); if (!r) out(`${url} does not answer.`, 1);
const v = await r.json().catch(() => ({})); if (!r.ok) out(v.error === 'Not found.' ? 'The server does not take this admin key. Make a new one with `npm run go-cloud -- --new-key`.' : v.error ?? `The server answered ${r.status}.`, 1); if (done) out(done);
out(v.length ? ['Score  Points  Reports  Player', ...v.map(f => `${String(f.score ?? '-').padEnd(7)}${String(f.points ?? '-').padEnd(8)}${String(f.times).padEnd(9)}${String(f.name ?? '(score is gone)').replace(/[^\x20-\x7e]/g, '?')}`)].join('\n') : 'Nothing was reported.');
