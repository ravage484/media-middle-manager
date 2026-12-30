import './support/env.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { recordKometa, lastKometaRun } from '../server/kometa.js';
import { db } from '../server/db.js';

after(() => db.close());

test('a Kometa run is remembered from its webhooks, keeping only counts and error text', () => {
  assert.equal(lastKometaRun(), null);
  assert.equal(recordKometa({ event: 'run_start' }, '2026-01-01T00:00:00.000Z'), true);
  recordKometa({ event: 'error', error: 'TMDb\nfailed', library_name: 'Movies', collection: 'Alien' });
  recordKometa({ event: 'run_end', collections_created: 2, items_added: '9', secret: 'x' }, '2026-01-01T01:00:00.000Z');
  assert.deepEqual(lastKometaRun(), {
    startedAt: '2026-01-01T00:00:00.000Z', finishedAt: '2026-01-01T01:00:00.000Z',
    counts: { created: 2, modified: 0, deleted: 0, added: 0, removed: 0 }, errors: ['Movies, Alien: TMDb failed'],
  });
});

test('other events and junk change nothing, and a new run clears old errors', () => {
  const before = lastKometaRun();
  for (const body of [undefined, {}, { event: 'changes' }, 'run_end']) assert.equal(recordKometa(body), false);
  assert.deepEqual(lastKometaRun(), before);
  recordKometa({ event: 'run_start' });
  assert.deepEqual(lastKometaRun().errors, []);
});
