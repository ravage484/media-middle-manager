import './support/env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { authRoutes, requireAuth, sameOrigin, hashPassword, bootstrapAdmin } from '../server/auth.js';
import { db } from '../server/db.js';

/* ---------- middleware, with stand-in requests ---------- */
const fakeRes = () => {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
  return res;
};
const run = (mw, req) => { const res = fakeRes(); let nexted = false; mw(req, res, () => { nexted = true; }); return { res, nexted }; };
const app = (trust = false) => ({ get: (k) => (k === 'trust proxy' ? trust : undefined) });

test('sameOrigin lets reads through and blocks writes that name another origin', () => {
  assert.equal(run(sameOrigin, { method: 'GET', headers: { origin: 'http://evil.test', host: 'mmm:3001' }, app: app() }).nexted, true);
  const ok = run(sameOrigin, { method: 'POST', headers: { origin: 'http://mmm:3001', host: 'mmm:3001' }, app: app() });
  assert.equal(ok.nexted, true);
  const noOrigin = run(sameOrigin, { method: 'POST', headers: { host: 'mmm:3001' }, app: app() }); // curl and friends send none
  assert.equal(noOrigin.nexted, true);
  for (const origin of ['http://evil.test', 'http://mmm:3002', 'not a url']) {
    const r = run(sameOrigin, { method: 'POST', headers: { origin, host: 'mmm:3001' }, app: app() });
    assert.equal(r.nexted, false, origin);
    assert.equal(r.res.code, 403, origin);
  }
});

test('sameOrigin trusts X-Forwarded-Host only when told to trust the proxy', () => {
  const headers = { origin: 'https://mmm.example.com', host: 'internal:3001', 'x-forwarded-host': 'mmm.example.com' };
  assert.equal(run(sameOrigin, { method: 'PUT', headers, app: app(true) }).nexted, true);
  assert.equal(run(sameOrigin, { method: 'PUT', headers, app: app(false) }).res.code, 403);
});

test('requireAuth refuses a request with no session or a made-up one', () => {
  for (const headers of [{}, { cookie: 'mmm_session=made-up-token' }, { cookie: 'other=1; mmm_session=%E0%A4%A' }]) {
    const r = run(requireAuth, { headers });
    assert.equal(r.nexted, false);
    assert.equal(r.res.code, 401);
  }
});

/* ---------- password hashing ---------- */
test('passwords are stored as salted scrypt hashes with their parameters', async () => {
  const [a, b] = await Promise.all([hashPassword('correct horse'), hashPassword('correct horse')]);
  assert.match(a, /^scrypt\$65536\$8\$2\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(a, b, 'every hash gets its own salt');
  assert.ok(!a.includes('correct horse'));
});

/* ---------- the routes, over real HTTP ---------- */
let server;
let base;
before(async () => {
  const a = express();
  a.use(express.json());
  authRoutes(a);
  a.get('/api/private', requireAuth, (req, res) => res.json({ user: req.user.username }));
  await new Promise((r) => { server = a.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  db.close();
});

const call = async (method, path, { body, cookie } = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) }); // a handler that never answers fails the test instead of hanging it
  const setCookie = res.headers.getSetCookie?.()[0] || '';
  return { status: res.status, body: await res.json().catch(() => null), setCookie, cookie: setCookie.split(';')[0], headers: res.headers };
};
const GOOD = { username: 'admin', password: 'a long enough password' };

test('before setup, the app says an account is needed and no one is signed in', async () => {
  const r = await call('GET', '/api/auth/status');
  assert.deepEqual(r.body, { authDisabled: false, setupRequired: true, authenticated: false, username: null });
  assert.equal((await call('GET', '/api/private')).status, 401);
});

test('setup refuses weak usernames and passwords', async () => {
  const cases = [
    [{ username: 'ab', password: GOOD.password }, /Username/],
    [{ username: 'has space', password: GOOD.password }, /Username/],
    [{ username: 'admin', password: 'short' }, /Password/],
    [{ username: 'admin', password: 'x'.repeat(201) }, /Password/],
    [{ username: 'administrator', password: 'Administrator' }, /Password/], // the same as the username, ignoring case
    [{ username: 'admin', password: 'aaaaaaaaaaaa' }, /Password/],
    [{ username: 'admin', password: 'abababababab' }, /Password/],
    [{}, /Username/],
  ];
  for (const [body, re] of cases) {
    const r = await call('POST', '/api/auth/setup', { body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, re);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 0);
});

let session;
test('setup creates the first account and signs it in with a locked-down cookie', async () => {
  const r = await call('POST', '/api/auth/setup', { body: GOOD });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { username: 'admin' });
  assert.match(r.setCookie, /^mmm_session=[\w-]{40,}; HttpOnly; SameSite=Strict; Path=\//);
  assert.ok(!r.setCookie.includes('Secure'), 'Secure is only added over HTTPS');
  session = r.cookie;
  const stored = db.prepare('SELECT password_hash FROM users').get().password_hash;
  assert.ok(stored.startsWith('scrypt$') && !stored.includes(GOOD.password));
  const token = session.split('=')[1];
  const rows = db.prepare('SELECT token_hash FROM sessions').all();
  assert.ok(rows.length === 1 && rows[0].token_hash !== token, 'only a hash of the token is stored');
});

test('the session works, and a second setup is refused', async () => {
  assert.deepEqual((await call('GET', '/api/auth/status', { cookie: session })).body, { authDisabled: false, setupRequired: false, authenticated: true, username: 'admin' });
  assert.deepEqual((await call('GET', '/api/private', { cookie: session })).body, { user: 'admin' });
  const again = await call('POST', '/api/auth/setup', { body: { username: 'intruder', password: 'another long password' } });
  assert.equal(again.status, 409);
});

test('a wrong password and an unknown user get the same answer', async () => {
  const wrong = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'not the password' } });
  const unknown = await call('POST', '/api/auth/login', { body: { username: 'nobody', password: 'not the password' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.body, unknown.body);
  assert.equal((await call('POST', '/api/auth/login', { body: { username: { $ne: 1 }, password: ['x'] } })).status, 401);
});

test('signing in, changing the password and signing out', async () => {
  const login = await call('POST', '/api/auth/login', { body: GOOD });
  assert.equal(login.status, 200);
  const other = login.cookie;
  assert.notEqual(other, session);

  const wrongCurrent = await call('POST', '/api/auth/password', { cookie: other, body: { current: 'nope nope nope', next: 'a brand new password' } });
  assert.equal(wrongCurrent.status, 401);
  const weak = await call('POST', '/api/auth/password', { cookie: other, body: { current: GOOD.password, next: 'short' } });
  assert.equal(weak.status, 400);
  const changed = await call('POST', '/api/auth/password', { cookie: other, body: { current: GOOD.password, next: 'a brand new password' } });
  assert.equal(changed.status, 200);

  assert.equal((await call('GET', '/api/private', { cookie: session })).status, 401, 'the other session is signed out');
  assert.equal((await call('GET', '/api/private', { cookie: other })).status, 200, 'the one that changed it stays in');
  assert.equal((await call('POST', '/api/auth/login', { body: GOOD })).status, 401, 'the old password stops working');
  const fresh = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'a brand new password' } });
  assert.equal(fresh.status, 200);

  const out = await call('POST', '/api/auth/logout', { cookie: fresh.cookie });
  assert.match(out.setCookie, /Max-Age=0/);
  assert.equal((await call('GET', '/api/private', { cookie: fresh.cookie })).status, 401);
});

test('an old, weaker password hash still works and is upgraded on sign-in', async () => {
  const crypto = await import('node:crypto');
  const salt = crypto.randomBytes(16);
  const legacy = `scrypt$16384$${salt.toString('base64')}$${crypto.scryptSync('legacy password!', salt, 64, { N: 16384, r: 8, p: 1 }).toString('base64')}`;
  db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)').run('legacy', legacy, new Date().toISOString());
  const r = await call('POST', '/api/auth/login', { body: { username: 'legacy', password: 'legacy password!' } });
  assert.equal(r.status, 200);
  assert.match(db.prepare('SELECT password_hash FROM users WHERE username = ?').get('legacy').password_hash, /^scrypt\$65536\$8\$2\$/);
});

test('a hash that asks for absurd work is rejected rather than run', async () => {
  const bomb = `scrypt$${2 ** 30}$8$2$${Buffer.from('salt').toString('base64')}$${Buffer.from('hash').toString('base64')}`;
  db.prepare('INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)').run('tampered', bomb, new Date().toISOString());
  const r = await call('POST', '/api/auth/login', { body: { username: 'tampered', password: 'whatever it is' } });
  assert.equal(r.status, 401);
});

test('repeated failures lock the address out, with Retry-After', async () => {
  // A good sign-in clears the address's earlier failures, so the count starts from zero here.
  assert.equal((await call('POST', '/api/auth/login', { body: { username: 'legacy', password: 'legacy password!' } })).status, 200);
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/api/auth/login', { body: { username: 'admin', password: `wrong guess ${i}` } })).status, 401, `attempt ${i + 1}`);
  const locked = await call('POST', '/api/auth/login', { body: { username: 'admin', password: 'a brand new password' } });
  assert.equal(locked.status, 429, 'even the right password is refused while locked out');
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
});

test('bootstrapAdmin only creates an account from valid environment settings', async () => {
  db.prepare('DELETE FROM users').run();
  process.env.MMM_ADMIN_USER = 'x';
  process.env.MMM_ADMIN_PASSWORD = 'short';
  await bootstrapAdmin();
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 0);
  process.env.MMM_ADMIN_USER = 'boot';
  process.env.MMM_ADMIN_PASSWORD = 'a perfectly fine password';
  await bootstrapAdmin();
  assert.equal(db.prepare('SELECT username FROM users').get().username, 'boot');
  process.env.MMM_ADMIN_USER = 'second';
  await bootstrapAdmin(); // an account exists: nothing more is created
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM users').get().c, 1);
});
