// Profiles, scores, results and saved robots. Everything a page sends is checked here.
import type { Env } from './index.ts';
import { GAMES, HIGHEST, LIMITS, TEAM, gain, nameKey, nameProblem, type Game } from './rules.ts';

export interface Player { id: string; name: string; name_key: string; team: string; rating: number; won: number; lost: number; tied: number; made: number; banned: number; pass_salt: string | null; pass_hash: string | null; /** of this session */ used: number; /** how it began: 'code' with the recovery code, 'key' with the password key */ kind: string; /** when it began */ started: number }
export class Refuse extends Error { constructor(readonly status: number, text: string) { super(text); } }
const day = () => Math.floor(Date.now() / 86400_000), hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
export const hash = async (s: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
/** Checks two hex strings without bailing out early: a wrong key takes the same time as almost any other string. */
const same = (a: string, b: string) => { let d = 0; for (let i = 0; i < a.length && i < b.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0 && a.length === b.length; };
/** A random 16-byte salt, as hex. */
const freshSalt = () => hex(crypto.getRandomValues(new Uint8Array(16)).buffer);
const random = (n: number, set: string) => { let o = ''; while (o.length < n) for (const b of crypto.getRandomValues(new Uint8Array(n))) if (b < 256 - (256 % set.length) && o.length < n) o += set[b % set.length]; return o; };
/** Without letters and numbers that look alike. 20 of these are 98 bits: nobody guesses that, so a plain hash is enough. */
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ23456789', tidy = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const newCode = () => random(20, LETTERS).replace(/(.{5})(?=.)/g, '$1-'), newToken = () => random(40, 'abcdefghijklmnopqrstuvwxyz0123456789');
const json = (v: unknown, status = 200, more: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...more } });
/** Counts, and refuses when it is too often for one day. */
async function count(env: Env, what: string, who: string, most: number) {
  const d = day(), r = await env.DB.prepare('INSERT INTO hits (key, n, day) VALUES (?, 1, ?) ON CONFLICT (key) DO UPDATE SET n = n + 1 WHERE n < ? RETURNING n').bind(await hash(`${d} ${what} ${who} ${env.SALT ?? ''}`), d, most).first(); if (!r) throw new Refuse(429, 'That was too often for today. Try again tomorrow.');
}
const bearer = (q: Request) => /^Bearer (\S+)$/.exec(q.headers.get('authorization') ?? '')?.[1] ?? '';
const vault = (env: Env) => env.VAULT.get(env.VAULT.idFromName('one'));
const noRoom = () => new Refuse(507, 'The server has no room left. Nothing was saved.');
export async function playerOf(env: Env, token: string): Promise<Player | null> { if (!/^[a-z0-9]{40}$/.test(token)) return null; return env.DB.prepare('SELECT p.*, s.seen AS used, s.kind, s.started FROM sessions s JOIN players p ON p.id = s.player WHERE s.hash = ? AND p.banned = 0').bind(await hash(token)).first<Player>(); }
async function me(env: Env, q: Request) {
  const t = bearer(q), p = await playerOf(env, t), now = Date.now(); if (!p) throw new Refuse(401, 'Sign in again.');
  if (now - p.used > 86400_000) await env.DB.batch([env.DB.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(now, await hash(t)), env.DB.prepare('UPDATE players SET seen = ? WHERE id = ?').bind(now, p.id)]); return p;
}
async function body(q: Request, most = 4000): Promise<Record<string, unknown>> { const t = await read(q, most); try { const v = JSON.parse(new TextDecoder().decode(t)); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch { /* below */ } throw new Refuse(400, 'The request could not be read.'); }
async function read(q: Request, most: number) { if (+(q.headers.get('content-length') ?? 0) > most) throw new Refuse(413, 'That is too large.'); const b = await q.arrayBuffer(); if (b.byteLength > most) throw new Refuse(413, 'That is too large.'); return b; }
const whole = (v: unknown, a: number, b: number) => { const n = typeof v === 'string' && v !== '' ? Number(v) : v; if (typeof n !== 'number' || !Number.isInteger(n) || n < a || n > b) throw new Refuse(400, 'A number is missing or wrong.'); return n; };
const one = <T extends string>(v: unknown, l: readonly T[]): T => { if (!l.includes(v as T)) throw new Refuse(400, 'The request could not be read.'); return v as T; };
function named(m: Record<string, unknown>) { const name = String(m.name ?? '').trim(), team = String(m.team ?? '').trim().toUpperCase(), bad = nameProblem(name); if (bad) throw new Refuse(400, bad); if (team && !TEAM.test(team)) throw new Refuse(400, 'A team number looks like 1234A.'); return { name, team }; }
const taken = (e: unknown) => { if (/UNIQUE/.test(String(e))) throw new Refuse(409, 'That username is taken.'); throw e; };
const seen = (p: Player) => ({ name: p.name, team: p.team, rating: Math.round(p.rating), won: p.won, lost: p.lost, tied: p.tied, made: p.made, pass: !!p.pass_hash });
async function begin(env: Env, id: string, /** 'code' with the recovery code, 'key' with the password key */ kind = 'code') { const token = newToken(); const now = Date.now(); await env.DB.prepare('INSERT INTO sessions (hash, player, seen, kind, started) VALUES (?, ?, ?, ?, ?)').bind(await hash(token), id, now, kind, now).run(); return token; }
/** Only the start of a board is counted, since every row that is looked at counts for the free plan. Further down `place` is null. */
const ahead = (how: string) => `(SELECT count(*) FROM (SELECT 1 FROM scores o WHERE o.game = s.game AND o.kind = s.kind AND o.class = s.class AND o.hidden = 0 AND ${how} LIMIT ${LIMITS.places}))`;
const bests = async (env: Env, id: string) => (await env.DB.prepare(`SELECT s.id, s.game, s.kind, s.class, s.score, s.robot, s.at, 1 + ${ahead('o.score > s.score')} + ${ahead('o.score = s.score AND o.at < s.at')} AS place FROM scores s WHERE s.player = ? ORDER BY s.game, s.kind, s.class`).bind(id).all<{ id: number; place: number | null }>()).results.map(x => ({ ...x, place: x.place! > LIMITS.places ? null : x.place }));
const history = (env: Env, id: string) => env.DB.prepare('SELECT m.id, m.red, m.blue, m.rated, m.at, y.side, round(y.change) AS change, (SELECT group_concat(p.name, \', \') FROM played o JOIN players p ON p.id = o.player WHERE o.match = m.id AND o.side <> y.side) AS against FROM played y JOIN matches m ON m.id = y.match WHERE y.player = ? ORDER BY y.at DESC LIMIT 20').bind(id).all();
const drop = (env: Env, id: string) => [env.DB.prepare('DELETE FROM flags WHERE by = ?1 OR score IN (SELECT id FROM scores WHERE player = ?1)').bind(id), ...['scores', 'sessions', 'pairs', 'reports', 'played'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE player = ?`).bind(id)), env.DB.prepare('DELETE FROM players WHERE id = ?').bind(id)];
const called = (s: string) => { try { return nameKey(decodeURIComponent(s)); } catch { return ''; } };

export async function api(q: Request, env: Env, path: string, from: string): Promise<Response> {
  const u = new URL(q.url), at = `${q.method} ${path}`, now = Date.now(); let m: RegExpExecArray | null;
  if (at === 'POST /profile') {
    const fields = await body(q), b = named(fields); await count(env, 'profile', from, LIMITS.profiles); const id = crypto.randomUUID(), code = newCode();
    let passSalt: string | null = null, passHash: string | null = null; const key = String(fields.key ?? '');
    if (key) { if (!/^[0-9a-f]{64}$/.test(key)) throw new Refuse(400, 'The request could not be read.'); passSalt = freshSalt(); passHash = await hash(passSalt + '|' + key); }
    await env.DB.prepare('INSERT INTO players (id, name, name_key, team, code_hash, pass_salt, pass_hash, made, seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(id, b.name, nameKey(b.name), b.team, await hash(tidy(code)), passSalt, passHash, now, now).run().catch(taken); return json({ code, token: await begin(env, id), name: b.name, team: b.team }, 201);
  }
  if (at === 'POST /signin') {
    const b = await body(q); await count(env, 'signin', from, LIMITS.logins);
    const name = String(b.name ?? '').trim();
    if (name) { // by password: the key was made from the password and the username, so an unknown name, a wrong key, or a profile without a password all look the same
      await count(env, 'name', nameKey(name), LIMITS.name);
      const key = String(b.key ?? '');
      const p = await env.DB.prepare('SELECT * FROM players WHERE name_key = ? AND banned = 0').bind(nameKey(name)).first<Player>();
      const salt = p && p.pass_salt ? p.pass_salt : '0'.repeat(32);
      const expected = p && p.pass_hash ? p.pass_hash : '0'.repeat(64);
      const ok = same(await hash(salt + '|' + key), expected);
      if (!ok || !p) throw new Refuse(401, 'Wrong username or password.');
      return json({ token: await begin(env, p.id, 'key'), name: p.name, team: p.team });
    }
    const code = String(b.code ?? '');
    const p = await env.DB.prepare('SELECT * FROM players WHERE code_hash = ?').bind(await hash(tidy(code))).first<Player>();
    if (!p) throw new Refuse(404, 'No profile has this recovery code. Check it and try again.');
    if (p.banned) throw new Refuse(403, 'This profile is blocked.');
    return json({ token: await begin(env, p.id), name: p.name, team: p.team });
  }
  if (at === 'GET /') return json({ ok: true, server: 'override-sim' });
  if (at === 'POST /signout') { await env.DB.prepare('DELETE FROM sessions WHERE hash = ?').bind(await hash(bearer(q))).run(); return json({}); }
  if (at === 'GET /me') { const p = await me(env, q), [b, h] = await Promise.all([bests(env, p.id), history(env, p.id)]); return json({ ...seen(p), bests: b, matches: h.results }); }
  if (at === 'PUT /me') { const p = await me(env, q), fields = await body(q), b = named(fields); await count(env, 'rename', p.id, 30); if (p.pass_hash && nameKey(b.name) !== p.name_key) { // the key depends on the name: checking the old one, and storing the new one, both need the password
    const check = String(fields.check ?? ''), key = String(fields.key ?? '');
    if (!/^[0-9a-f]{64}$/.test(check) || !/^[0-9a-f]{64}$/.test(key)) throw new Refuse(400, 'The request could not be read.');
    if (!same(await hash((p.pass_salt ?? '') + '|' + check), p.pass_hash)) throw new Refuse(401, 'Wrong username or password.');
    const salt = freshSalt(); await env.DB.prepare('UPDATE players SET name = ?, name_key = ?, team = ?, pass_salt = ?, pass_hash = ? WHERE id = ?').bind(b.name, nameKey(b.name), b.team, salt, await hash(salt + '|' + key), p.id).run().catch(taken); return json({ name: b.name, team: b.team });
  }
  await env.DB.prepare('UPDATE players SET name = ?, name_key = ?, team = ? WHERE id = ?').bind(b.name, nameKey(b.name), b.team, p.id).run().catch(taken); return json({ name: b.name, team: b.team }); }
  if (at === 'POST /me/code') { const p = await me(env, q), code = newCode(); await count(env, 'code', p.id, 10); await env.DB.batch([env.DB.prepare('UPDATE players SET code_hash = ? WHERE id = ?').bind(await hash(tidy(code)), p.id), env.DB.prepare('DELETE FROM sessions WHERE player = ?').bind(p.id)]); return json({ code, token: await begin(env, p.id) }); }
  if (at === 'POST /me/password') { const p = await me(env, q), key = String((await body(q)).key ?? ''); if (!/^[0-9a-f]{64}$/.test(key)) throw new Refuse(400, 'The request could not be read.'); await count(env, 'pass', p.id, 10); if (p.pass_hash && !(p.kind === 'key' || p.kind === 'code' && now - p.started <= 600_000)) throw new Refuse(401, 'Sign out, and in again with your recovery code. Then you can set a new password.');
    const salt = freshSalt(); const hashOf = await hash(bearer(q)); await env.DB.batch([env.DB.prepare('UPDATE players SET pass_salt = ?, pass_hash = ? WHERE id = ?').bind(salt, await hash(salt + '|' + key), p.id), env.DB.prepare('DELETE FROM sessions WHERE player = ? AND hash <> ?').bind(p.id, hashOf)]); return json({}); }
  if (at === 'DELETE /me') { const p = await me(env, q); await vault(env).forget(p.id); await env.DB.batch(drop(env, p.id)); return json({}); }
  if (at === 'GET /me/save') { const p = await me(env, q), s = await vault(env).saved(p.id); return new Response(s ? `{"rev":${s.rev},"at":${s.at},"data":${s.data}}` : '{"rev":0,"at":0,"data":null}', { headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }); }
  if (at === 'PUT /me/save') {
    const p = await me(env, q), rev = whole(u.searchParams.get('rev'), 0, 1e9), text = new TextDecoder().decode(await read(q, LIMITS.save)).trim(); if (!/^\{[^]*\}$/.test(text)) throw new Refuse(400, 'The request could not be read.'); await count(env, 'save', p.id, LIMITS.saves); // not parsed: that takes long, and only its owner gets it back
    const n = await vault(env).save(p.id, rev, text, now); if (n < 0) throw noRoom(); if (!n) throw new Refuse(409, 'Another computer saved something newer.'); return json({ rev: n, at: now });
  }
  if (at === 'POST /scores') {
    const p = await me(env, q), g = one(u.searchParams.get('game'), GAMES) as Game, kind = one(u.searchParams.get('kind'), ['driver', 'auton'] as const), cls = one(u.searchParams.get('class'), ['open', 'drift'] as const), score = whole(u.searchParams.get('score'), 1, 1e6), robot = (u.searchParams.get('robot') ?? '').replace(/[^\p{L}\p{N} .,()'+-]/gu, '').trim().slice(0, LIMITS.robot);
    if (score > HIGHEST[g]) throw new Refuse(400, 'That score is not possible.'); const old = await env.DB.prepare('SELECT id, score, replay FROM scores WHERE player = ? AND game = ? AND kind = ? AND class = ?').bind(p.id, g, kind, cls).first<{ id: number; score: number; replay: string }>(); if (old && old.score >= score) return json({ best: false, score: old.score });
    const data = await read(q, LIMITS.replay), h = new Uint8Array(data, 0, Math.min(4, data.byteLength)); if (data.byteLength < 500 || String.fromCharCode(...h) !== 'OSRP') throw new Refuse(400, 'A score needs its replay.'); await count(env, 'score', p.id, LIMITS.scores); if (!old) await count(env, 'board', from, LIMITS.boards);
    const key = crypto.randomUUID(), v = vault(env); if (!(await v.keep(key, p.id, data))) throw noRoom();
    const r = await env.DB.prepare('INSERT INTO scores (player, game, kind, class, score, robot, replay, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT (player, game, kind, class) DO UPDATE SET score = ?5, robot = ?6, replay = ?7, at = ?8 WHERE score < ?5 RETURNING id').bind(p.id, g, kind, cls, score, robot, key, now).first<{ id: number }>(); if (!r) { await v.lose(key); return json({ best: false, score }); } if (old) await v.lose(old.replay);
    return json({ best: true, score, place: (await bests(env, p.id)).find(x => x.id === r.id)?.place ?? null, id: r.id });
  }
  if (at === 'GET /scores') {
    const g = one(u.searchParams.get('game'), GAMES), kind = one(u.searchParams.get('kind'), ['driver', 'auton'] as const), cls = one(u.searchParams.get('class'), ['open', 'drift'] as const);
    const r = await env.DB.prepare('SELECT s.id, p.name, p.team, s.score, s.robot, s.at FROM scores s JOIN players p ON p.id = s.player WHERE s.game = ? AND s.kind = ? AND s.class = ? AND s.hidden = 0 ORDER BY s.score DESC, s.at LIMIT 100').bind(g, kind, cls).all(); return json({ rows: r.results });
  }
  if (at === 'GET /ratings') { const r = await env.DB.prepare('SELECT name, team, round(rating) AS rating, won, lost, tied FROM players WHERE banned = 0 AND won + lost + tied > 0 ORDER BY players.rating DESC LIMIT 100').all(); return json({ rows: r.results }); }
  if ((m = /^GET \/replays\/(\d{1,9})$/.exec(at))) { const r = await env.DB.prepare('SELECT replay FROM scores WHERE id = ? AND hidden = 0').bind(+m[1]).first<{ replay: string }>(), d = r && (await vault(env).replay(r.replay)); if (!d) throw new Refuse(404, 'This replay is gone.'); return new Response(d, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } }); }
  if ((m = /^GET \/players\/([^/]{1,60})$/.exec(at))) { const p = await env.DB.prepare('SELECT * FROM players WHERE name_key = ? AND banned = 0').bind(called(m[1])).first<Player>(); if (!p) throw new Refuse(404, 'No player has this username.'); const [b, h] = await Promise.all([bests(env, p.id), history(env, p.id)]); return json({ ...seen(p), bests: b, matches: h.results }); }
  if (at === 'POST /results') return json(await result(env, await me(env, q), await body(q), now));
  if (at === 'POST /flags') { const p = await me(env, q), b = await body(q); await count(env, 'flag', p.id, LIMITS.flags); await env.DB.prepare('INSERT INTO flags (score, name, by, at) VALUES (?, ?, ?, ?)').bind(b.score === undefined ? null : whole(b.score, 1, 1e9), String(b.name ?? '').slice(0, 16) || null, p.id, now).run(); return json({}); }
  if (path.startsWith('/admin/')) {
    const key = q.headers.get('x-admin') ?? ''; if (!env.ADMIN || (await hash(key)) !== (await hash(env.ADMIN))) throw new Refuse(404, 'Not found.');
    if (at === 'GET /admin/flags') return json((await env.DB.prepare('SELECT f.score, coalesce(f.name, p.name) AS name, count(*) AS times, s.score AS points FROM flags f LEFT JOIN scores s ON s.id = f.score LEFT JOIN players p ON p.id = s.player GROUP BY f.score, f.name ORDER BY times DESC LIMIT 100').all()).results);
    if ((m = /^DELETE \/admin\/scores\/(\d{1,9})$/.exec(at))) { const o = await env.DB.prepare('SELECT replay FROM scores WHERE id = ?').bind(+m[1]).first<{ replay: string }>(); if (!o) throw new Refuse(404, 'No score has this number.'); await env.DB.batch(['DELETE FROM flags WHERE score = ?', 'DELETE FROM scores WHERE id = ?'].map(s => env.DB.prepare(s).bind(+m![1]))); await vault(env).lose(o.replay); return json({}); }
    if ((m = /^(POST|DELETE) \/admin\/ban\/([^/]+)$/.exec(at))) { const b = m[1] === 'POST' ? 1 : 0, k = called(m[2]), [r] = await env.DB.batch([env.DB.prepare('UPDATE players SET banned = ? WHERE name_key = ?').bind(b, k), env.DB.prepare('UPDATE scores SET hidden = ? WHERE player = (SELECT id FROM players WHERE name_key = ?)').bind(b, k)]); if (!r.meta.changes) throw new Refuse(404, 'No player has this username.'); return json({}); }
  }
  throw new Refuse(404, 'Not found.');
}
interface Report { player: string; side: 'red' | 'blue'; red: number; blue: number; code: string; rating: number; games: number; paired: number }
/** What a match did to one player, as two statements. */
const settle = (env: Env, id: string, r: Report, theirs: number, rated: boolean, now: number) => { const d = (r.side === 'red' ? 1 : -1) * Math.sign(r.red - r.blue), c = rated ? gain(r.rating, theirs, (d + 1) / 2, r.games) : 0; return { c, sql: [env.DB.prepare('INSERT INTO played (match, player, side, change, at) VALUES (?, ?, ?, ?, ?)').bind(id, r.player, r.side, c, now), ...(rated ? [env.DB.prepare(`UPDATE players SET rating = max(100, rating + ?), ${d > 0 ? 'won = won + 1' : d < 0 ? 'lost = lost + 1' : 'tied = tied + 1'} WHERE id = ?`).bind(c, r.player)] : [])] }; };
const mean = (l: { rating: number }[]) => l.reduce((n, r) => n + r.rating, 0) / l.length;
/** A result counts once a player of each side has said the same. Only matches the matchmaker made change the rating, and only a few a day between the same players. */
async function result(env: Env, p: Player, b: Record<string, unknown>, now: number) {
  const id = String(b.match ?? ''), code = String(b.code ?? ''), side = one(b.side, ['red', 'blue'] as const), red = whole(b.red, 0, 2000), blue = whole(b.blue, 0, 2000); if (!/^[0-9a-f]{32}$/.test(id) || !/^[A-Z]{5}$/.test(code)) throw new Refuse(400, 'The request could not be read.'); await count(env, 'result', p.id, LIMITS.results);
  await env.DB.prepare('INSERT OR IGNORE INTO reports (match, player, side, red, blue, code, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, p.id, side, red, blue, code, now).run();
  const l = (await env.DB.prepare('SELECT r.*, p.rating, p.won + p.lost + p.tied AS games, EXISTS (SELECT 1 FROM pairs x WHERE x.code = r.code AND x.player = r.player AND x.at > ?) AS paired FROM reports r JOIN players p ON p.id = r.player WHERE r.match = ? AND p.banned = 0').bind(now - 2 * 3600_000, id).all<Report>()).results, mine = l.find(r => r.player === p.id); if (!mine) return { counted: false };
  const said = async () => { const y = await env.DB.prepare('SELECT m.rated, y.change FROM played y JOIN matches m ON m.id = y.match WHERE y.match = ? AND y.player = ?').bind(id, p.id).first<{ rated: number; change: number }>(); return y && { counted: true, rated: !!y.rated, change: Math.round(y.change) }; }, done = await said(); if (done) return done;
  const m = await env.DB.prepare('SELECT red, blue, rated FROM matches WHERE id = ?').bind(id).first<{ red: number; blue: number; rated: number }>();
  if (m) { // the partner of somebody whose result counts already
    if (m.red !== mine.red || m.blue !== mine.blue) return { counted: false }; const foes = (await env.DB.prepare('SELECT p.rating FROM played y JOIN players p ON p.id = y.player WHERE y.match = ? AND y.side <> ?').bind(id, mine.side).all<{ rating: number }>()).results, rated = !!m.rated && !!mine.paired && foes.length > 0, s = settle(env, id, mine, rated ? mean(foes) : 0, rated, now);
    return env.DB.batch(s.sql).then(() => ({ counted: true, rated, change: Math.round(s.c) }), async e => { const y = await said(); if (y) return y; throw e; });
  }
  const of = { red: l.filter(r => r.side === 'red'), blue: l.filter(r => r.side === 'blue') }; if (!of.red.length || !of.blue.length || !l.every(r => r.red === mine.red && r.blue === mine.blue && r.code === mine.code)) return { counted: false };
  const often = await env.DB.prepare('SELECT count(*) AS n FROM played a JOIN played b ON b.match = a.match AND b.player = ? JOIN matches m ON m.id = a.match WHERE a.player = ? AND a.at > ? AND m.rated = 1').bind(of.blue[0].player, of.red[0].player, now - 86400_000).first<{ n: number }>(), rated = l.every(r => r.paired) && (often?.n ?? 0) < LIMITS.rated;
  const s = l.map(r => ({ r, ...settle(env, id, r, mean(of[r.side === 'red' ? 'blue' : 'red']), rated, now) }));
  try { await env.DB.batch([env.DB.prepare('INSERT INTO matches (id, red, blue, rated, at) VALUES (?, ?, ?, ?, ?)').bind(id, red, blue, rated ? 1 : 0, now), ...s.flatMap(x => x.sql)]); } catch (e) { const y = await said(); if (y) return y; throw e; } // all or nothing, and the other player's page may have been quicker
  return { counted: true, rated, change: Math.round(s.find(x => x.r === mine)!.c) };
}
/** Once a day: what nobody needs any more. */
export const sweep = (env: Env, now = Date.now()) => env.DB.batch([env.DB.prepare('DELETE FROM hits WHERE day < ?').bind(day()), env.DB.prepare('DELETE FROM pairs WHERE at < ?').bind(now - 86400_000), env.DB.prepare('DELETE FROM reports WHERE at < ?').bind(now - 2 * 86400_000), env.DB.prepare('DELETE FROM sessions WHERE seen < ?').bind(now - 400 * 86400_000), env.DB.prepare('DELETE FROM flags WHERE at < ?').bind(now - 180 * 86400_000)]);
export const refuse = (e: unknown) => (e instanceof Refuse ? json({ error: e.message }, e.status) : (console.error(e), json({ error: 'The server had a problem. Try again in a moment.' }, 500)));
