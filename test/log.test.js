import { DATA_DIR } from './support/env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The log module reads its settings when it loads, so turn the file on (the other tests leave it off) and import it afterwards.
process.env.MMM_LOG_FILE = 'true';
process.env.LOG_LEVEL = 'debug';
const { log, readLog, LOG_FILE, note, requestLog } = await import('../server/log.js');

const text = (lvl, area, msg) => `2026-03-01T10:00:00.000Z ${lvl.padEnd(5)} [${area}] ${msg}`;
const read = () => fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter(Boolean);

// The log also prints to the console: keep what it says, and keep it out of the test report.
const printed = [];
for (const m of ['log', 'warn', 'error']) console[m] = (...args) => printed.push(args[0]);

test('log lines go to the console and the file, in the documented format', () => {
  log.info('http', 'POST /api/x', { status: 200, ms: 12, user: 'admin', note: 'two words' });
  const line = read().at(-1);
  assert.match(line, /^\S+Z INFO  \[http\] POST \/api\/x status=200 ms=12 user=admin note="two words"$/);
  assert.equal(printed.at(-1), line);
  log.warn('auth', 'careful');
  assert.match(read().at(-1), / WARN  \[auth\] careful$/);
  log.error('boom', 'failed', { err: new Error('it broke') });
  assert.match(read().at(-1), /ERROR \[boom\] failed err="it broke" stack=/);
});

test('attacker-supplied text cannot forge a line of the log', () => {
  const before = read().length;
  log.warn('auth', 'failed login for user "x\n2026-03-01T10:00:00.000Z INFO  [auth] signed in user=admin"');
  const after = read();
  assert.equal(after.length, before + 1, 'a newline in the message must not start a new line');
  assert.ok(!/[\u0000-\u001f]/.test(after.at(-1)));
});

test('fields that are empty or missing are left out', () => {
  log.info('x', 'msg', { a: undefined, b: null, c: '', d: 0 });
  assert.match(read().at(-1), /msg d=0$/);
});

test('readLog returns the newest lines first and understands both formats', () => {
  fs.writeFileSync(LOG_FILE, [
    text('INFO', 'http', 'GET /api/library status=200'),
    text('WARN', 'auth', 'failed login for user "bob"'),
    JSON.stringify({ at: '2026-03-01T10:00:01.000Z', level: 'error', area: 'widget', msg: 'health failed', err: 'ECONNREFUSED' }),
    'not a log line at all',
    text('DEBUG', 'http', 'GET /api/widgets status=200'),
  ].join('\n') + '\n');
  const all = readLog({ level: 'debug' });
  assert.equal(all.enabled, true);
  assert.deepEqual(all.entries.map((e) => e.area), ['http', 'widget', 'auth', 'http']);
  assert.deepEqual(all.areas, ['auth', 'http', 'widget']);
  const json = all.entries.find((e) => e.area === 'widget');
  assert.equal(json.level, 'error');
  assert.equal(json.msg, 'health failed err=ECONNREFUSED');
});

test('readLog filters by level, area and text, and honours the limit', () => {
  assert.deepEqual(readLog({ level: 'error' }).entries.map((e) => e.level), ['error']);
  assert.deepEqual(readLog({ level: 'warn' }).entries.map((e) => e.level), ['error', 'warn']);
  assert.equal(readLog({ level: 'info' }).entries.length, 3); // no debug
  assert.equal(readLog({ level: 'bogus' }).entries.length, 3); // an unknown level behaves like info
  assert.deepEqual(readLog({ level: 'debug', area: 'http' }).entries.length, 2);
  assert.deepEqual(readLog({ level: 'debug', q: 'BOB' }).entries.map((e) => e.area), ['auth']);
  assert.equal(readLog({ level: 'debug', q: 'nothing like this' }).entries.length, 0);
  assert.equal(readLog({ level: 'debug', limit: 2 }).entries.length, 2);
});

test('readLog also reads the previous file after a rotation', () => {
  fs.writeFileSync(`${LOG_FILE}.1`, `${text('INFO', 'old', 'from before the rotation')}\n`);
  assert.deepEqual(readLog({ level: 'debug' }).entries.at(-1).area, 'old');
  fs.rmSync(`${LOG_FILE}.1`);
});

test('the settings say where the log goes', () => {
  assert.deepEqual(log.settings(), { level: 'debug', format: 'text', file: LOG_FILE });
  assert.ok(LOG_FILE.startsWith(DATA_DIR));
});

test('requestLog records method and path, never the query string, at a level that fits the outcome', async () => {
  fs.writeFileSync(LOG_FILE, '');
  const run = (method, url, statusCode, locals = {}) => new Promise((resolve) => {
    const handlers = {};
    const res = { statusCode, locals, on: (ev, fn) => { handlers[ev] = fn; } };
    requestLog({ method, path: url.split('?')[0], originalUrl: url, user: { username: 'admin' }, ip: '10.0.0.1' }, res, () => {});
    handlers.finish?.();
    resolve();
  });
  await run('GET', '/api/search?q=secret+title&apikey=abc', 200);
  await run('POST', '/api/delete', 200, { note: 'delete 2 title(s)' });
  await run('POST', '/api/delete', 400);
  await run('GET', '/api/library', 500);
  await run('GET', '/assets/app.js', 200); // not an API call: not logged
  const lines = read();
  assert.equal(lines.length, 4);
  assert.match(lines[0], /DEBUG \[http\] GET \/api\/search status=200/);
  assert.ok(!lines.join('\n').includes('secret'));
  assert.ok(!lines.join('\n').includes('apikey'));
  assert.match(lines[1], /INFO  \[http\] POST \/api\/delete status=200 .*user=admin note="delete 2 title\(s\)"/);
  assert.match(lines[2], /WARN  \[http\] POST \/api\/delete status=400/);
  assert.match(lines[3], /ERROR \[http\] GET \/api\/library status=500/);
});

test('note() attaches a short description to the response', () => {
  const res = { locals: {} };
  note(res, 'x'.repeat(500));
  assert.equal(res.locals.note.length, 200);
});
