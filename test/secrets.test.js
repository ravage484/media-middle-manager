import { DATA_DIR } from './support/env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as secrets from '../server/secrets.js';

test('deriveKey uses base64 of 32 bytes as is, and stretches anything else', () => {
  const raw = crypto.randomBytes(32);
  assert.deepEqual(secrets.deriveKey(raw.toString('base64')), raw);
  const a = secrets.deriveKey('correct horse battery staple');
  assert.equal(a.length, 32);
  assert.deepEqual(a, secrets.deriveKey('correct horse battery staple'));
  assert.notDeepEqual(a, secrets.deriveKey('another passphrase'));
});

test('a key file is generated on first start and reused after', () => {
  secrets.initKey(DATA_DIR);
  assert.equal(secrets.keySource, 'file');
  const file = path.join(DATA_DIR, 'secret.key');
  const first = fs.readFileSync(file, 'utf8');
  assert.equal(Buffer.from(first, 'base64').length, 32);
  const sealed = secrets.encryptSecret('hunter2', 'aad');
  secrets.initKey(DATA_DIR);
  assert.equal(fs.readFileSync(file, 'utf8'), first);
  assert.equal(secrets.decryptSecret(sealed, 'aad'), 'hunter2');
});

test('a damaged key file is refused with a clear message', () => {
  const dir = fs.mkdtempSync(path.join(DATA_DIR, 'bad-'));
  fs.writeFileSync(path.join(dir, 'secret.key'), 'dG9vIHNob3J0');
  assert.throws(() => secrets.initKey(dir), /not a valid key/);
  secrets.initKey(DATA_DIR);
});

test('encrypt then decrypt round-trips, with a fresh IV each time', () => {
  secrets.initKey(DATA_DIR);
  const aad = secrets.aadFor('svc1', 'api_key');
  const a = secrets.encryptSecret('s3cret', aad);
  const b = secrets.encryptSecret('s3cret', aad);
  assert.ok(secrets.isEncrypted(a));
  assert.ok(!a.includes('s3cret'));
  assert.notEqual(a, b);
  assert.equal(secrets.decryptSecret(a, aad), 's3cret');
  assert.equal(secrets.decryptSecret(b, aad), 's3cret');
  assert.equal(secrets.decryptSecret(secrets.encryptSecret('päss wörd ✓', aad), aad), 'päss wörd ✓');
});

test('an encrypted value cannot be moved to another row or column', () => {
  secrets.initKey(DATA_DIR);
  const sealed = secrets.encryptSecret('s3cret', secrets.aadFor('svc1', 'api_key'));
  assert.throws(() => secrets.decryptSecret(sealed, secrets.aadFor('svc2', 'api_key')));
  assert.throws(() => secrets.decryptSecret(sealed, secrets.aadFor('svc1', 'password')));
  assert.equal(secrets.canDecrypt(sealed, secrets.aadFor('svc1', 'api_key')), true);
  assert.equal(secrets.canDecrypt(sealed, secrets.aadFor('svc2', 'api_key')), false);
});

test('tampering and the wrong key are detected', () => {
  secrets.initKey(DATA_DIR);
  const aad = 'x';
  const sealed = secrets.encryptSecret('s3cret', aad);
  const buf = Buffer.from(sealed.slice('enc:v1:'.length), 'base64');
  buf[buf.length - 1] ^= 1;
  assert.throws(() => secrets.decryptSecret(`enc:v1:${buf.toString('base64')}`, aad));
  assert.equal(secrets.canDecrypt(sealed, aad, crypto.randomBytes(32)), false);
});

test('empty and legacy plain-text values pass through', () => {
  secrets.initKey(DATA_DIR);
  assert.equal(secrets.encryptSecret('', 'aad'), '');
  assert.equal(secrets.decryptSecret('', 'aad'), '');
  assert.equal(secrets.decryptSecret('plain-old-key', 'aad'), 'plain-old-key');
  assert.equal(secrets.isEncrypted('plain'), false);
  assert.equal(secrets.isEncrypted(null), false);
});

test('MMM_SECRET_KEY takes precedence over the key file', () => {
  process.env.MMM_SECRET_KEY = 'a passphrase from the environment';
  try {
    secrets.initKey(DATA_DIR);
    assert.equal(secrets.keySource, 'env');
    const sealed = secrets.encryptSecret('v', 'aad');
    assert.equal(secrets.decryptSecretWith(secrets.deriveKey('a passphrase from the environment'), sealed, 'aad'), 'v');
  } finally {
    delete process.env.MMM_SECRET_KEY;
    secrets.initKey(DATA_DIR);
  }
});
