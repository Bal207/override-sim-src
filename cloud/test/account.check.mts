// Passwords: sign up and sign in with a username and password, the recovery code stays the way to reset a forgotten one.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { start } from './server.mts';
import { nameKey } from '../src/rules.ts';
let s: Awaited<ReturnType<typeof start>>; beforeAll(async () => { s = await start(); }); afterAll(() => s?.stop());
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
/** The browser's key, computed in the test runner instead. */
const secret = async (password: string, name: string) => {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode('override-sim|' + nameKey(name)), iterations: 600_000 }, material, 256);
  return hex(bits);
};
const stored = async (salt: string, key: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + '|' + key)));
const tokenHash = async (token: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));

test('signs up and in with a password, and the code still works', async () => {
  const key = await secret('Hunter22-hunter22', 'Ada Lovelace');
  const r = await s.call('POST', '/profile', { body: { name: 'Ada Lovelace', team: '1A', key } }); expect(r.status).toBe(201); expect(r.json.token).toMatch(/^[a-z0-9]{40}$/);
  const row = await s.db.prepare('SELECT pass_salt, pass_hash FROM players WHERE name = ?').bind('Ada Lovelace').first<{ pass_salt: string; pass_hash: string }>();
  expect(row?.pass_salt).toMatch(/^[0-9a-f]{32}$/); expect(row?.pass_hash).toBe(await stored(row!.pass_salt, key));
  const a = await s.call('POST', '/signin', { body: { name: 'Ada Lovelace', key } }); expect(a.status).toBe(200); expect(a.json).toMatchObject({ name: 'Ada Lovelace', team: '1A' });
  expect((await s.call('GET', '/me', { token: a.json.token })).json.pass).toBe(true);
  for (const b of [{ name: 'Ada Lovelace', key: '0'.repeat(64) }, { name: 'Nobody here', key }, { name: 'Ada Lovelace' }]) { const d = await s.call('POST', '/signin', { body: b }); expect(d.status).toBe(401); expect(d.json.error).toBe('Wrong username or password.'); }
  expect((await s.call('POST', '/signin', { body: { code: r.json.code } })).status).toBe(200); // the recovery code still signs the same profile in
  expect((await s.call('POST', '/profile', { body: { name: 'No key', key: 'not a key' } })).status).toBe(400);
});

test('limits tries by name and by address, but not by the recovery code', async () => {
  const p = await s.profile(); const bad = '0'.repeat(64);
  const byName = await Promise.all(Array.from({ length: 21 }, () => s.call('POST', '/signin', { body: { name: p.name, key: bad }, ip: '1.1.1.1' })));
  expect(byName.filter(r => r.status === 401)).toHaveLength(20); expect(byName.filter(r => r.status === 429)).toHaveLength(1); expect(byName.find(r => r.status === 429)!.json.error).toMatch(/today/);
  expect((await s.call('POST', '/signin', { body: { code: p.code }, ip: '1.1.1.1' })).status).toBe(200); // signing in by code is not locked out by a name limit
});

test('sets a password after signing in with the code, and ends the other sessions', async () => {
  const p = await s.profile(); const first = await s.call('POST', '/signin', { body: { code: p.code } }); expect(first.status).toBe(200);
  const second = await s.call('POST', '/signin', { body: { code: p.code } }); expect(second.status).toBe(200);
  const key = await secret('Newpass9-', p.name); expect((await s.call('POST', '/me/password', { token: first.json.token, body: { key } })).status).toBe(200);
  expect((await s.call('GET', '/me', { token: second.json.token })).status).toBe(401); // the other session is gone
  expect((await s.call('POST', '/signin', { body: { name: p.name, key } }))).toMatchObject({ status: 200 });
  expect((await s.call('POST', '/signin', { body: { code: p.code } })).status).toBe(200); // the code still works
});

test('an aged code session cannot set a password', async () => {
  const p = await s.profile(); const into = await s.call('POST', '/signin', { body: { code: p.code } }); expect(into.status).toBe(200);
  expect((await s.call('POST', '/me/password', { token: into.json.token, body: { key: await secret('Newpass9-', p.name) } })).status).toBe(200); // a fresh code session may set the first password
  const again = await s.call('POST', '/signin', { body: { code: p.code } }); expect(again.status).toBe(200);
  await s.db.prepare('UPDATE sessions SET started = 0 WHERE hash = ?').bind(await tokenHash(again.json.token)).run();
  expect((await s.call('POST', '/me/password', { token: again.json.token, body: { key: await secret('Other9-word', p.name) } })).status).toBe(401); // too old
  expect((await s.call('POST', '/signin', { body: { code: p.code } })).status).toBe(200); // the code still signs in
});

test('changing the password signs in with the new one only', async () => {
  const key = await secret('Hunter22-hunter22', 'Ada');
  const r = await s.call('POST', '/profile', { body: { name: 'Ada', key } }); expect(r.status).toBe(201);
  const signin = await s.call('POST', '/signin', { body: { name: 'Ada', key } }); expect(signin.status).toBe(200);
  const fresh = await secret('Hunter22-hunter22', 'Ada Cole');
  expect((await s.call('POST', '/me/password', { token: signin.json.token, body: { key: fresh } })).status).toBe(200);
  expect((await s.call('POST', '/signin', { body: { name: 'Ada', key } })).status).toBe(401);
  expect((await s.call('POST', '/signin', { body: { name: 'Ada', key: fresh } })).status).toBe(200);
});

test('renaming with a password checks the old one and moves the key to the new name', async () => {
  const key = await secret('Hunter22-hunter22', 'Ada Smith');
  const r = await s.call('POST', '/profile', { body: { name: 'Ada Smith', key } }); expect(r.status).toBe(201);
  const signin = await s.call('POST', '/signin', { body: { name: 'Ada Smith', key } }); expect(signin.status).toBe(200);
  expect((await s.call('PUT', '/me', { token: signin.json.token, body: { name: 'Ada Cole', team: '2B' } })).status).toBe(400); // the password was not sent
  const check = await secret('Hunter22-hunter22', 'Ada Smith'); const fresh = await secret('Hunter22-hunter22', 'Ada Cole');
  const done = await s.call('PUT', '/me', { token: signin.json.token, body: { name: 'Ada Cole', team: '2B', check, key: fresh } }); expect(done.status).toBe(200); expect(done.json).toEqual({ name: 'Ada Cole', team: '2B' });
  expect((await s.call('POST', '/signin', { body: { name: 'Ada Cole', key: fresh } })).status).toBe(200);
  expect((await s.call('POST', '/signin', { body: { name: 'Ada Smith', key } })).status).toBe(401);
  const row = await s.db.prepare('SELECT pass_hash, pass_salt FROM players WHERE name_key = ?').bind(nameKey('Ada Cole')).first<{ pass_hash: string; pass_salt: string }>();
  expect(row?.pass_hash).toBe(await stored(row!.pass_salt, fresh));
});
