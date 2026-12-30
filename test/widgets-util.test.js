import { test } from 'node:test';
import assert from 'node:assert/strict';
import { str, int, pct, httpUrl, isoDate, fmtBytes, fmtEta, timeleftSec, posterOf } from '../server/widgets/util.js';

test('str trims, strips control characters and caps the length', () => {
  assert.equal(str('  hello  '), 'hello');
  assert.equal(str('a\u0000b\nc'), 'a b c');
  assert.equal(str('x'.repeat(500), 10), 'xxxxxxxxxx');
  for (const v of ['', '   ', null, undefined, 42, {}]) assert.equal(str(v), '');
});

test('int and pct only accept finite numbers', () => {
  assert.equal(int(3.6), 4);
  assert.equal(int('3'), 0);
  assert.equal(int(NaN), 0);
  assert.equal(int(Infinity), 0);
  assert.equal(pct(0.5), 0.5);
  assert.equal(pct(7), 1);
  assert.equal(pct(-2), 0);
  assert.equal(pct('0.5'), 0);
});

test('httpUrl allows only http and https', () => {
  assert.equal(httpUrl('https://example.com/a b'), 'https://example.com/a%20b');
  assert.equal(httpUrl('http://localhost:8080'), 'http://localhost:8080/');
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'not a url', '', null, undefined]) assert.equal(httpUrl(bad), null, String(bad));
});

test('isoDate normalises dates and rejects nonsense', () => {
  assert.equal(isoDate('2026-01-02T03:04:05Z'), '2026-01-02T03:04:05.000Z');
  assert.equal(isoDate('nope'), null);
  assert.equal(isoDate(undefined), null);
});

test('fmtBytes picks a sensible unit', () => {
  assert.equal(fmtBytes(0), '0 B');
  assert.equal(fmtBytes(-5), '0 B');
  assert.equal(fmtBytes('abc'), '0 B');
  assert.equal(fmtBytes(512), '512 B');
  assert.equal(fmtBytes(1024), '1.0 KB');
  assert.equal(fmtBytes(1536), '1.5 KB');
  assert.equal(fmtBytes(150 * 1024 ** 2), '150 MB');
  assert.equal(fmtBytes(2 * 1024 ** 4), '2.0 TB');
  assert.match(fmtBytes(Number.MAX_VALUE), /PB$/); // never runs off the end of the unit list
});

test('fmtEta rounds a duration to what is worth reading', () => {
  assert.equal(fmtEta(10), '1m');
  assert.equal(fmtEta(12 * 60), '12m');
  assert.equal(fmtEta(80 * 60), '1h 20m');
  assert.equal(fmtEta(2 * 3600), '2h');
  assert.equal(fmtEta(28 * 3600), '1d 4h');
  assert.equal(fmtEta(48 * 3600), '2d');
  for (const v of [0, -1, NaN, 'x', 8640000]) assert.equal(fmtEta(v), '', String(v));
});

test('timeleftSec reads [d.]hh:mm:ss', () => {
  assert.equal(timeleftSec('00:00:30'), 30);
  assert.equal(timeleftSec('01:02:03'), 3723);
  assert.equal(timeleftSec('2.01:00:00'), 2 * 86400 + 3600);
  for (const v of ['', null, undefined, 'soon', '12:30']) assert.equal(timeleftSec(v), 0, String(v));
});

test('posterOf cuts a library title down to safe poster-card fields', () => {
  const p = posterOf({ key: 'movie:1', type: 'movie', tmdbId: 603, title: ' The Matrix ', year: 1999, poster: 'javascript:x', backdrop: 'https://x.test/b.jpg', genres: ['A', 'B', 'C', 'D'], hasFile: 1, rating: 8.7 }, 'New');
  assert.equal(p.title, 'The Matrix');
  assert.equal(p.poster, null);
  assert.equal(p.backdrop, 'https://x.test/b.jpg');
  assert.deepEqual(p.genres, ['A', 'B', 'C']);
  assert.equal(p.onDisk, true);
  assert.equal(p.inLibrary, 'movie:1');
  assert.equal(p.badge, 'New');
  assert.equal('badge' in posterOf({ key: 'k', type: 'movie' }), false);
});
