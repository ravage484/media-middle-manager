import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));

// npm 12 silently leaves out an install script that package.json does not allow, and still exits 0: for better-sqlite3 that is an app
// that builds fine and crashes on start.
test('every dependency with an install script is allowed to run it', () => {
  const allowed = read('package.json').allowScripts || {};
  const needing = Object.entries(read('package-lock.json').packages)
    .filter(([, p]) => p.hasInstallScript)
    .map(([where]) => where.split('node_modules/').pop());
  assert.ok(needing.includes('better-sqlite3'));
  for (const name of needing) assert.equal(allowed[name], true, `add "${name}" to allowScripts in package.json`);
});
