// Looks for a newer release on GitHub, and hands an "Update now" click to the updater outside the app.
// The app cannot change its own files. It only leaves an empty request file in the data folder; a root-owned systemd path unit
// (proxmox/systemd) sees it and runs `update`, then writes how that went into a folder the app can read but not change.
import fs from 'node:fs';
import path from 'node:path';
import { DATA } from './db.js';
import { log } from './log.js';
import { AUTH_DISABLED } from './auth.js';

const LATEST = 'https://api.github.com/repos/ravage484/media-middle-manager/releases/latest';
const EVERY = 12 * 3600000;
const REQUEST = path.join(DATA, 'update-request');
// The updater's own folder: it exists only where the updater is installed.
const UPDATER_DIR = process.env.MMM_UPDATER_DIR || '/var/lib/media-middle-manager-update';
const STATUS = path.join(UPDATER_DIR, 'status');

let latest = null; // the newest release's tag, e.g. "v0.6.0"

const parse = (v) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v))?.slice(1).map(Number);
export function newer(a, b) {
  const x = parse(a), y = parse(b);
  return !!x && !!y && (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0;
}

export async function checkForUpdate(fetcher = fetch) {
  try {
    const r = await fetcher(LATEST, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'media-middle-manager' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    const tag = (await r.json()).tag_name;
    if (parse(tag)) latest = tag; // anything else is not a version we can compare, or safe to put in a link
  } catch (e) {
    log.debug('update', 'could not check for a new release', { err: e.message }); // being offline is not an error
  }
}

export function startUpdateChecks() {
  if (process.env.MMM_UPDATE_CHECK === 'false') return;
  checkForUpdate();
  setInterval(checkForUpdate, EVERY).unref();
}

const age = (file) => Date.now() - fs.statSync(file).mtimeMs;
// idle | requested | running | done | failed
function state() {
  try {
    if (fs.existsSync(REQUEST)) return age(REQUEST) < 120000 ? 'requested' : 'failed'; // nobody picked it up
    const s = fs.readFileSync(STATUS, 'utf8').trim();
    if (s === 'running') return age(STATUS) < 3600000 ? 'running' : 'failed'; // cut off, by a reboot for instance
    if (s === 'success') return 'done';
    // A failure from before this process started is old news: the app has been restarted or updated by hand since.
    return fs.statSync(STATUS).mtimeMs > Date.now() - process.uptime() * 1000 ? 'failed' : 'idle';
  } catch {
    return 'idle';
  }
}

// With sign-in turned off, anyone who can reach the port could start an update as root, so there is no button then.
const canUpdate = () => !AUTH_DISABLED && fs.existsSync(UPDATER_DIR);

// Restarting is leaving with an error and letting systemd start the app again, so it is only offered where our own install runs it as a
// service (Restart=on-failure). Anywhere else, leaving would just stop the app.
export const canRestart = () => !!process.env.INVOCATION_ID && fs.existsSync(UPDATER_DIR);

export const updateInfo = (current) => ({ latest: newer(latest, current) ? latest : null, canUpdate: canUpdate(), state: state() });

export function requestUpdate(current) {
  const u = updateInfo(current);
  const refuse = (msg) => { throw Object.assign(new Error(msg), { userError: true }); };
  if (!u.canUpdate) refuse('Updating from the app is not available on this install');
  if (!u.latest) refuse('There is no newer release');
  if (u.state === 'requested' || u.state === 'running') refuse('An update is already under way');
  fs.writeFileSync(REQUEST, '');
}
