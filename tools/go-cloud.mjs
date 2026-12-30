// Puts the server of the leaderboards and the matchmaker on the free plan of Cloudflare Workers, or updates it.
//   npx --prefix cloud wrangler login   once, by you, in the browser
//   npm run go-cloud                    asks first, then sets everything up and tries it out
//   npm run go-cloud -- --look          bundles the server and sends nothing
//   npm run go-cloud -- --new-key       also makes a new admin key
// It never chooses a paid plan. What belongs to your account (address, database, admin key) stays in .cache/cloud, which git ignores.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

const ROOT = path.resolve(import.meta.dirname, '..'), CLOUD = path.join(ROOT, 'cloud'), DIR = process.env.CLOUD_DIR ?? path.join(ROOT, '.cache/cloud'), STATE = path.join(DIR, 'server.json'), CONFIG = path.join(DIR, 'wrangler.json'), SECRETS = path.join(DIR, 'secrets.json'), SAID = path.join(DIR, 'said.ndjson');
const WRANGLER = process.env.WRANGLER ?? path.join(CLOUD, 'node_modules/wrangler/bin/wrangler.js'), args = process.argv.slice(2), look = args.includes('--look'), fresh = args.includes('--new-key'), env = { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', WRANGLER_OUTPUT_FILE_PATH: SAID };
class Stop extends Error {}
const stop = t => { throw new Stop(t); }, clean = s => String(s).replace(/\x1b\[[0-9;]*m/g, ''), PAID = /payment|billing|credit card|paid plan|upgrade (your|to)|purchase|subscri(be|ption)/i;
const PAY = 'Cloudflare asks for a payment or a paid plan. This script never agrees to that, so it stopped here. The server is made for the free plan. Nothing was bought.';
const failed = t => stop(PAID.test(t) ? `${PAY}\nCloudflare said: ${t.trim().slice(-600)}` : `Cloudflare did not do it, so nothing more was done.\n${t.trim().slice(-1200)}`);
/** Runs wrangler and gives what it prints. */
const read = (a, fine) => { try { return clean(execFileSync(process.execPath, [WRANGLER, ...a], { cwd: DIR, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6 })); } catch (e) { const t = clean(`${e.stdout ?? ''}\n${e.stderr ?? ''}`); return fine?.test(t) ? null : failed(t); } };
/** Runs wrangler where you can see it and answer it. Gives what it noted for scripts. */
const show = a => { rmSync(SAID, { force: true }); const r = spawnSync(process.execPath, [WRANGLER, ...a], { cwd: DIR, env, stdio: 'inherit' }), l = existsSync(SAID) ? readFileSync(SAID, 'utf8').split('\n').filter(Boolean).map(x => JSON.parse(x)) : []; if (r.status !== 0) failed(l.find(x => x.type === 'command-failed')?.message ?? 'The reason is above.'); return l; };
const json = t => { const i = t.search(/[[{]/); try { return JSON.parse(t.slice(i)); } catch { return stop(`Wrangler answered something unexpected:\n${t.slice(0, 400)}`); } };
const hidden = (f, v) => { writeFileSync(f, JSON.stringify(v, null, 2), { mode: 0o600 }); chmodSync(f, 0o600); };

async function main() {
  if (!existsSync(WRANGLER)) stop('The tools of the server are missing. Run this first:  npm ci --prefix cloud');
  const base = JSON.parse(readFileSync(path.join(CLOUD, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '')), NAME = base.name, state = existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {}, back = path.relative(DIR, CLOUD); mkdirSync(DIR, { recursive: true });
  const config = id => writeFileSync(CONFIG, JSON.stringify({ ...base, main: path.join(back, base.main), d1_databases: [{ ...base.d1_databases[0], database_id: id, migrations_dir: path.join(back, 'migrations') }] }, null, 2));
  if (look) { config(state.database ?? base.d1_databases[0].database_id); show(['deploy', '--dry-run', '--config', CONFIG, '--outdir', path.join(DIR, 'look')]); return console.log('\nThe server can be bundled. Nothing was sent.'); }

  const who = read(['whoami', '--json'], /not (logged|authenticated)|loggedIn"?: ?false|login/i), account = who && json(who); if (!account?.accounts?.length) stop('You are not signed in to Cloudflare. An account is free. Run this, sign in in the browser, and start again:\n\n  npx --prefix cloud wrangler login\n');
  if (account.accounts.length > 1 && !process.env.CLOUDFLARE_ACCOUNT_ID) stop(`You have several Cloudflare accounts. Say which one:\n${account.accounts.map(a => `  CLOUDFLARE_ACCOUNT_ID=${a.id} npm run go-cloud    (${a.name})`).join('\n')}`);
  const bases = json(read(['d1', 'list', '--json'])), old = bases.find(d => d.name === NAME), secrets = read(['secret', 'list', '--name', NAME, '--format', 'json'], /10007|does not exist|not found/i);
  if (secrets !== null && !old) stop(`Your account has a Worker called ${NAME} that was not made by this script, and it would be overwritten. Rename or delete it first.`);
  console.log(`\nThis ${secrets === null ? 'puts the server online' : 'updates the server'} in your Cloudflare account, on the free plan:\n  Worker    ${NAME}, with three Durable Objects\n  Database  ${NAME} (D1)${old ? ', kept as it is' : ', new'}\nEverybody with the address can reach it. It keeps nicknames, scores, replays and results.`);
  if (!args.includes('--yes')) { if (!process.stdin.isTTY) stop('Start this in a terminal, so that you can say yes.'); const r = createInterface({ input: process.stdin, output: process.stdout }), a = await r.question('\nGo on? (yes/no) '); r.close(); if (!/^y(es)?$/i.test(a.trim())) return console.log('Nothing was done.'); }

  let id = old?.uuid; if (!id) { console.log('\nMaking the database …'); read(['d1', 'create', NAME]); id = json(read(['d1', 'list', '--json'])).find(d => d.name === NAME)?.uuid; } if (!/^[0-9a-f-]{36}$/.test(id ?? '')) stop('Cloudflare did not say the number of the database.');
  config(id); const has = secrets === null ? [] : json(secrets).map(s => s.name), made = {}; if (fresh || !state.admin || !has.includes('ADMIN')) made.ADMIN = randomBytes(24).toString('hex'); if (!has.includes('SALT')) made.SALT = randomBytes(24).toString('hex');
  const next = { ...state, database: id, admin: made.ADMIN ?? state.admin }; hidden(STATE, next); // before it is sent, so it cannot get lost
  console.log('\nSetting up the tables …'); show(['d1', 'migrations', 'apply', NAME, '--remote', '--config', CONFIG]);
  console.log('\nSending the server …'); let said; try { if (Object.keys(made).length) hidden(SECRETS, made); said = show(['deploy', '--config', CONFIG, ...(Object.keys(made).length ? ['--secrets-file', SECRETS] : [])]); } finally { rmSync(SECRETS, { force: true }); }
  const url = said.find(x => x.type === 'deploy')?.targets?.map(t => (/^https?:/.test(t) ? t : `https://${t}`)).find(t => /workers\.dev|localhost|127\.0\.0\.1/.test(t))?.replace(/\/$/, ''); if (!url) stop('The server was sent, but Cloudflare named no address on workers.dev. Look at it on dash.cloudflare.com under Workers.');
  hidden(STATE, { ...next, url }); console.log('\nTrying it out. A new address can take a minute …'); await check(url, next.admin, base.vars.ORIGINS.split(' ')[0]);
  console.log(`\nThe server works: ${url}\nAdmin key: in ${STATE}, only on this computer. \`npm run cloud-admin\` uses it.`);
}
/** Uses the server like a page would, with a player that is deleted again. */
async function check(url, admin, origin) {
  const call = async (method, at, o = {}) => { const r = await fetch(url + at, { method, signal: AbortSignal.timeout(20000), headers: { origin, ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers }, body: o.body }); return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()), headers: r.headers }; }, need = (ok, t) => ok || stop(`The server is online, but this did not work: ${t}\nIt is at ${url}. Run \`npm run go-cloud\` again; if that does not help, \`npx --prefix cloud wrangler tail ${'override-sim'}\` shows what goes wrong.`);
  for (let i = 0, t = Date.now(); ; i++) { try { const r = await call('GET', '/'); if (r.status === 200 && JSON.parse(r.bytes).ok) break; } catch { /* not there yet */ } if (Date.now() - t > 150_000) need(false, 'it does not answer yet. A new workers.dev name can take some minutes'); await new Promise(r => setTimeout(r, Math.min(8000, 1000 * 2 ** i))); }
  const p = await call('POST', '/profile', { body: JSON.stringify({ name: `Check ${randomBytes(3).toString('hex')}` }) }); need(p.status === 201, `making a profile (${p.status} ${p.bytes.toString().slice(0, 200)})`); const { token } = JSON.parse(p.bytes);
  try {
    need(p.headers.get('access-control-allow-origin') === origin, 'letting the page in'); const replay = Buffer.concat([Buffer.from('OSRP'), randomBytes(200_000)]), s = await call('POST', '/scores?game=override&kind=driver&class=open&score=1&robot=Check', { token, body: replay }); need(s.status === 200, `keeping a score (${s.status})`); need((await call('GET', `/replays/${JSON.parse(s.bytes).id}`)).bytes.equals(replay), 'giving a replay back');
    need((await call('GET', '/admin/flags', { headers: { 'x-admin': admin } })).status === 200, 'the admin key. Make a new one with `npm run go-cloud -- --new-key`'); need((await call('GET', '/admin/flags', { headers: { 'x-admin': 'wrong' } })).status === 404, 'refusing a wrong admin key');
  } finally { await call('DELETE', '/me', { token }).catch(() => {}); }
  const { WebSocket } = createRequire(path.join(CLOUD, 'package.json'))('ws'), line = (at, first, ok) => new Promise(r => { const w = new WebSocket(url.replace(/^http/, 'ws') + at, { origin }), end = v => { clearTimeout(t); w.terminate(); r(v); }, t = setTimeout(() => end(false), 15000); w.on('open', () => first && w.send(first)); w.on('message', d => ok(d.toString()) && end(true)); w.on('error', () => end(false)); w.on('close', () => end(false)); });
  need(await line('/find', '{"t":"hi"}', t => JSON.parse(t).t === 'rooms'), 'the matchmaker'); const pipe = `/pipe/${randomBytes(16).toString('hex')}`; need((await Promise.all([line(pipe, '', t => t === 'up'), line(pipe, '', t => t === 'up')])).some(Boolean), 'passing on a match');
}
main().then(() => process.exit(0), e => { console.error(e instanceof Stop ? `\n${e.message}` : e); process.exit(1); });
