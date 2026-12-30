import './support/env.js';
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { KEY_RE, setKeep, keepMap, keepForExport, keepFromImport } from '../server/keep.js';
import { getPrefs, setPrefs } from '../server/prefs.js';
import { replaceKeep, db } from '../server/db.js';

after(() => db.close());

const userError = (e) => e instanceof Error && e.userError === true;

/* ---------- Keep ---------- */
beforeEach(() => replaceKeep([]));

test('KEY_RE only matches movie: and show: keys', () => {
  for (const ok of ['movie:603', 'show:81189', 'movie:tt0133093', 'show:a.b_c-d@e']) assert.match(ok, KEY_RE);
  for (const bad of ['', 'movie:', 'episode:1', 'movie:1 2', 'movie:../x', 'movie:' + 'x'.repeat(121), 'MOVIE:1']) assert.doesNotMatch(bad, KEY_RE, bad);
});

test('setKeep marks and unmarks titles, ignoring duplicates', () => {
  let map = setKeep(['movie:1', 'show:2', 'movie:1'], true);
  assert.deepEqual(Object.keys(map).sort(), ['movie:1', 'show:2']);
  assert.ok(!Number.isNaN(Date.parse(map['movie:1'])));
  map = setKeep(['movie:1'], false);
  assert.deepEqual(Object.keys(map), ['show:2']);
  assert.deepEqual(Object.keys(keepMap()), ['show:2']);
  assert.deepEqual(keepForExport().map((e) => e.key), ['show:2']);
});

test('setKeep refuses bad input with a user-facing error', () => {
  const bad = (keys, on) => assert.throws(() => setKeep(keys, on), userError);
  bad('movie:1', true);
  bad([], true);
  bad(['nope'], true);
  bad(['movie:1', 5], true);
  bad(['movie:1'], 'yes');
  bad(Array.from({ length: 1001 }, (_, i) => `movie:${i}`), true);
  assert.deepEqual(keepMap(), {});
});

test('keepFromImport merges without overwriting dates, or replaces everything', () => {
  setKeep(['movie:1'], true);
  const before = keepMap()['movie:1'];
  assert.equal(keepFromImport([{ key: 'movie:1', at: '2020-01-01T00:00:00Z' }, { key: 'movie:2', at: '2020-01-01T00:00:00Z' }, { key: 'junk' }], 'merge'), 1);
  assert.equal(keepMap()['movie:1'], before);
  assert.equal(keepMap()['movie:2'], '2020-01-01T00:00:00.000Z');
  assert.equal(keepFromImport([{ key: 'show:9' }], 'replace'), 1);
  assert.deepEqual(Object.keys(keepMap()), ['show:9']);
  assert.equal(keepFromImport('not a list', 'merge'), 0);
});

/* ---------- preferences ---------- */
const as = (userId) => ({ user: { userId } });
const look = { theme: 'indigo', logo: 'classic', font: 'system', welcome: 'Hi' };

test('preferences start empty', () => {
  assert.deepEqual(getPrefs(as(101)), { appearance: null, showAdult: false });
});

test('setPrefs changes only what it is given', () => {
  assert.deepEqual(setPrefs(as(102), { showAdult: true }), { appearance: null, showAdult: true });
  const next = setPrefs(as(102), { appearance: look });
  assert.deepEqual(next, { appearance: look, showAdult: true });
  assert.deepEqual(getPrefs(as(102)), next);
});

test('each account has its own preferences, and sign-in turned off shares one', () => {
  setPrefs(as(103), { showAdult: true });
  assert.equal(getPrefs(as(104)).showAdult, false);
  setPrefs({}, { appearance: { ...look, theme: 'graphite-blue' } });
  assert.equal(getPrefs({ user: undefined }).appearance.theme, 'graphite-blue');
});

test('setPrefs validates the shape of what it stores', () => {
  const bad = (body) => assert.throws(() => setPrefs(as(105), body), userError);
  bad(null);
  bad([]);
  bad({ showAdult: 'yes' });
  bad({ appearance: null });
  bad({ appearance: { ...look, theme: 'Not A Slug!' } });
  bad({ appearance: { ...look, font: '' } });
  bad({ appearance: { ...look, welcome: 5 } });
  assert.deepEqual(getPrefs(as(105)), { appearance: null, showAdult: false });
});

test('the welcome heading loses control characters and is capped', () => {
  const { appearance } = setPrefs(as(106), { appearance: { ...look, welcome: `a\nb${'x'.repeat(100)}` } });
  assert.ok(!/[\u0000-\u001f]/.test(appearance.welcome));
  assert.equal(appearance.welcome.length, 60);
  assert.equal(setPrefs(as(106), { appearance: { theme: 'indigo', logo: 'classic', font: 'system' } }).appearance.welcome, '');
});
