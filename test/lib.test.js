import './support/env.js';
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { cleanService, exportData, importData } from '../server/lib.js';
import { getServices, saveServices, getHistory, replaceHistory, getKeepMap, replaceKeep, db } from '../server/db.js';

const svc = (over = {}) => ({ id: 'a1', type: 'radarr', name: 'Radarr', url: 'http://radarr:7878', apiKey: 'key-1', username: '', password: '', ...over });
const file = (over = {}) => ({ app: 'media-middle-manager', version: 1, services: [], ...over });

after(() => db.close());
beforeEach(() => {
  saveServices([]);
  replaceHistory([]);
  replaceKeep([]);
});

/* ---------- cleanService ---------- */
test('cleanService accepts a plain http(s) service and trims it', () => {
  const s = cleanService({ type: 'sonarr', name: '  Sonarr 4K ', url: ' https://sonarr.local:8989 ', apiKey: 'abc', id: 'my_id-1' });
  assert.deepEqual(s, { id: 'my_id-1', type: 'sonarr', name: 'Sonarr 4K', url: 'https://sonarr.local:8989', apiKey: 'abc', username: '', password: '' });
});

test('cleanService rejects unknown types, missing names and unsafe URLs', () => {
  const bad = (s, re) => assert.throws(() => cleanService(s), re);
  bad({ type: 'lidarr', name: 'x', url: 'http://x' }, /unknown type/);
  bad({ type: 'radarr', name: '  ', url: 'http://x' }, /missing name/);
  bad({ type: 'radarr', name: 'x', url: 'ftp://x' }, /http:\/\/ or https:\/\//);
  bad({ type: 'radarr', name: 'x', url: 'file:///etc/passwd' }, /http:\/\/ or https:\/\//);
  bad({ type: 'radarr', name: 'x', url: 'javascript:alert(1)' }, /http:\/\/ or https:\/\//);
  bad({ type: 'radarr', name: 'x', url: 'radarr:7878' }, /http:\/\/ or https:\/\//);
  bad({ type: 'radarr', name: 'x', url: 'http://user:pw@host' }, /username or password/);
  bad({ type: 'radarr', name: 'x', url: 'http://x', id: '../etc' }, /invalid id/);
  bad(null, /unknown type/);
});

test('cleanService ignores values that are not strings and caps long ones', () => {
  const s = cleanService({ type: 'radarr', name: 'x', url: 'http://x', apiKey: 12345, username: { a: 1 }, password: 'p'.repeat(500) });
  assert.equal(s.apiKey, '');
  assert.equal(s.username, '');
  assert.equal(s.password.length, 200);
});

/* ---------- export ---------- */
test('exportData leaves keys out unless asked, and says which it did', () => {
  saveServices([svc({ username: 'u', password: 'pw' })]);
  const plain = exportData();
  assert.equal(plain.includesSecrets, false);
  assert.equal(plain.services[0].apiKey, '');
  assert.equal(plain.services[0].password, '');
  assert.equal(plain.services[0].username, 'u');
  const full = exportData({ secrets: true });
  assert.equal(full.includesSecrets, true);
  assert.equal(full.services[0].apiKey, 'key-1');
  assert.equal(full.services[0].password, 'pw');
  assert.equal('history' in exportData({ history: false }), false);
});

test('API keys are encrypted in the database file, not just hidden on export', () => {
  saveServices([svc({ apiKey: 'plain-text-marker' })]);
  const raw = db.prepare('SELECT api_key FROM services').get().api_key;
  assert.ok(raw.startsWith('enc:v1:'));
  assert.ok(!raw.includes('plain-text-marker'));
  assert.equal(getServices()[0].apiKey, 'plain-text-marker');
});

/* ---------- import ---------- */
test('importData refuses files that are not ours, before touching anything', () => {
  saveServices([svc()]);
  assert.throws(() => importData({ app: 'other', services: [] }), /Not a Media Middle Manager export/);
  assert.throws(() => importData(null), /Not a Media Middle Manager export/);
  assert.throws(() => importData(file({ version: 2 })), /Unsupported export version/);
  assert.throws(() => importData(file({ services: new Array(101).fill(svc()) })), /Too many services/);
  assert.throws(() => importData(file(), { mode: 'wipe' }), /Invalid import mode/);
  assert.equal(getServices().length, 1);
});

test('importData validates every service first, so one bad entry changes nothing', () => {
  saveServices([svc()]);
  const data = file({ services: [{ type: 'sonarr', name: 'Good', url: 'http://sonarr' }, { type: 'sonarr', name: 'Bad', url: 'file:///x' }] });
  assert.throws(() => importData(data), /URL must start with/);
  assert.deepEqual(getServices().map((s) => s.name), ['Radarr']);
});

test('merge updates a service with the same type and URL, adds new ones, and keeps the rest', () => {
  saveServices([svc(), svc({ id: 'b2', type: 'plex', name: 'Plex', url: 'http://plex:32400', apiKey: 'tok' })]);
  const stats = importData(file({ services: [
    { type: 'radarr', name: 'Radarr (renamed)', url: 'HTTP://RADARR:7878/', apiKey: '' }, // same server: other case, trailing slash, no key in the file
    { type: 'sonarr', name: 'Sonarr', url: 'http://sonarr:8989', apiKey: 'new-key' },
  ] }));
  assert.deepEqual({ added: stats.added, updated: stats.updated, removed: stats.removed }, { added: 1, updated: 1, removed: 0 });
  const list = getServices();
  assert.equal(list.length, 3);
  const radarr = list.find((s) => s.id === 'a1');
  assert.equal(radarr.name, 'Radarr (renamed)');
  assert.equal(radarr.apiKey, 'key-1', 'a blank key in the file must not erase the stored one');
  assert.ok(list.some((s) => s.type === 'plex'));
  assert.equal(list.find((s) => s.type === 'sonarr').apiKey, 'new-key');
});

test('replace makes the file the whole list, but still keeps keys it leaves blank', () => {
  saveServices([svc(), svc({ id: 'b2', type: 'plex', name: 'Plex', url: 'http://plex:32400' })]);
  const stats = importData(file({ services: [{ type: 'radarr', name: 'Radarr', url: 'http://radarr:7878' }] }), { mode: 'replace' });
  assert.deepEqual({ added: stats.added, updated: stats.updated, removed: stats.removed }, { added: 0, updated: 1, removed: 1 });
  const list = getServices();
  assert.equal(list.length, 1);
  assert.equal(list[0].apiKey, 'key-1');
});

test('importing the same file twice does not duplicate services or history', () => {
  const data = file({
    services: [{ type: 'radarr', name: 'Radarr', url: 'http://radarr:7878', apiKey: 'k' }],
    history: [{ id: 'h1', at: '2026-01-02T00:00:00Z', title: 'Movie', freedBytes: '1000', ok: 1 }],
    keep: [{ key: 'movie:603', at: '2026-01-01T00:00:00Z' }],
  });
  const first = importData(data);
  const second = importData(data);
  assert.deepEqual({ added: first.added, historyAdded: first.historyAdded, keepAdded: first.keepAdded }, { added: 1, historyAdded: 1, keepAdded: 1 });
  assert.deepEqual({ added: second.added, updated: second.updated, historyAdded: second.historyAdded, keepAdded: second.keepAdded }, { added: 0, updated: 1, historyAdded: 0, keepAdded: 0 });
  assert.equal(getServices().length, 1);
  assert.equal(getHistory().length, 1);
});

test('imported history is cleaned up, and malformed entries are skipped', () => {
  importData(file({ history: [
    { id: 'ok', at: '2026-02-01T00:00:00Z', title: 'Good', steps: 'nope', freedBytes: 'lots', ok: 'yes' },
    { id: 'no-title', at: '2026-02-01T00:00:00Z' },
    { at: 'x', title: 'no id' },
    null,
  ] }));
  const h = getHistory();
  assert.equal(h.length, 1);
  assert.deepEqual(h[0].steps, []);
  assert.equal(h[0].freedBytes, 0);
  assert.equal(h[0].ok, true);
  assert.equal(importData(file({ history: [{ id: 'x', at: '2026-01-01T00:00:00Z', title: 'T' }] }), { history: false }).historyAdded, 0);
});

test('imported Keep entries must be well-formed library keys', () => {
  const stats = importData(file({ keep: [{ key: 'movie:1' }, { key: 'show:abc' }, { key: 'bad key' }, { key: 'episode:1' }, 'movie:2', null] }));
  assert.equal(stats.keepAdded, 2);
  assert.deepEqual(Object.keys(getKeepMap()).sort(), ['movie:1', 'show:abc']);
});
