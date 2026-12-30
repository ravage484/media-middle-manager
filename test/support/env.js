// Import this FIRST in any test that touches the server code. The server reads its settings and opens its database when a module is
// loaded, so the data folder has to be a throwaway one before that happens. Each test file runs in its own process, so each gets its own.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'mmm-test-'));
process.env.DATA_DIR = DATA_DIR;
process.env.LOG_LEVEL = 'error'; // keep the test output readable
process.env.MMM_LOG_FILE = 'false';
// Settings in the shell that runs the tests must not change what they see.
for (const k of ['MMM_SECRET_KEY', 'MMM_AUTH_DISABLED', 'MMM_LOG_FORMAT', 'MMM_ADMIN_USER', 'MMM_ADMIN_PASSWORD']) delete process.env[k];

// Windows cannot delete an open database: a test that opens it closes it in an after() hook, before this runs.
process.on('exit', () => { try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch { /* left for the system's temp cleanup */ } });
