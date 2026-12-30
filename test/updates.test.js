import { DATA_DIR } from './support/env.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// Read when the module loads. The folder does not exist yet: that is an install without the updater.
const UPDATER = path.join(DATA_DIR, 'updater');
process.env.MMM_UPDATER_DIR = UPDATER;
const { newer, checkForUpdate, updateInfo, requestUpdate, canRestart } = await import('../server/updates.js');
const { db } = await import('../server/db.js');
after(() => db.close());

const answer = (tag) => async () => ({ ok: true, json: async () => ({ tag_name: tag }) });
const request = path.join(DATA_DIR, 'update-request');
const status = path.join(UPDATER, 'status');

test('newer compares versions as numbers, and refuses what is not one', () => {
  assert.ok(newer('v0.10.0', '0.9.9'));
  assert.ok(newer('1.0.0', 'v0.99.99'));
  assert.ok(!newer('v0.5.1', '0.5.1'));
  assert.ok(!newer('v0.5.0', '0.5.1'));
  assert.ok(!newer('nightly', '0.5.1'));
  assert.ok(!newer(null, '0.5.1'));
});

test('a newer release is reported, and a failed or odd answer keeps what was known', async () => {
  assert.equal(updateInfo('0.5.1').latest, null);
  await checkForUpdate(answer('v0.6.0'));
  assert.equal(updateInfo('0.5.1').latest, 'v0.6.0');
  assert.equal(updateInfo('0.6.0').latest, null);
  await checkForUpdate(async () => ({ ok: false, status: 403 }));
  await checkForUpdate(async () => { throw new Error('offline'); });
  await checkForUpdate(answer('v9.9.9/../../evil'));
  assert.equal(updateInfo('0.5.1').latest, 'v0.6.0');
});

test('without the updater there is no button and no request', () => {
  assert.equal(updateInfo('0.5.1').canUpdate, false);
  assert.throws(() => requestUpdate('0.5.1'), /not available/);
  assert.ok(!fs.existsSync(request));
});

test('restart is offered only to a systemd service of an install that has the updater', () => {
  const was = process.env.INVOCATION_ID;
  delete process.env.INVOCATION_ID;
  fs.mkdirSync(UPDATER, { recursive: true });
  assert.equal(canRestart(), false);
  process.env.INVOCATION_ID = 'a-service';
  assert.equal(canRestart(), true);
  fs.rmdirSync(UPDATER);
  assert.equal(canRestart(), false);
  if (was === undefined) delete process.env.INVOCATION_ID; else process.env.INVOCATION_ID = was;
});

test('a request is left once, and the state follows the updater', () => {
  fs.mkdirSync(UPDATER);
  assert.equal(updateInfo('0.5.1').state, 'idle');
  assert.throws(() => requestUpdate('0.6.0'), /no newer release/);

  requestUpdate('0.5.1');
  assert.equal(fs.readFileSync(request, 'utf8'), '');
  assert.equal(updateInfo('0.5.1').state, 'requested');
  assert.throws(() => requestUpdate('0.5.1'), /under way/);

  // The updater picks it up, and finishes well or badly.
  fs.writeFileSync(status, 'running\n');
  fs.rmSync(request);
  assert.equal(updateInfo('0.5.1').state, 'running');
  assert.throws(() => requestUpdate('0.5.1'), /under way/);
  fs.writeFileSync(status, 'success\n');
  assert.equal(updateInfo('0.5.1').state, 'done');
  fs.writeFileSync(status, 'exit-code\n');
  assert.equal(updateInfo('0.5.1').state, 'failed');
});

test('a request nobody picks up fails, and an old failure is forgotten', () => {
  const longAgo = new Date(Date.now() - 86400000);
  fs.utimesSync(status, longAgo, longAgo);
  assert.equal(updateInfo('0.5.1').state, 'idle');

  fs.writeFileSync(request, '');
  fs.utimesSync(request, longAgo, longAgo);
  assert.equal(updateInfo('0.5.1').state, 'failed');
  requestUpdate('0.5.1'); // and can be tried again
  assert.equal(updateInfo('0.5.1').state, 'requested');
});
