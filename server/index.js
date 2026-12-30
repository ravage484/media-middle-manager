import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { getServices, saveServices, getHistory, getLibrary, warmLibrary, plan, execute, testService, exportData, importData, resetLibraryCache, cleanService } from './lib.js';
import { listEpisodes, planEpisodes, executeEpisodes } from './episodes.js';
import { getDetails } from './details.js';
import { plexAct, resetPlexIndex } from './plex.js';
import { getRecommendations } from './recommendations.js';
import { keepMap, setKeep } from './keep.js';
import { listWidgets, widgetData, widgetAction, resetWidgetCache } from './widgets/index.js';
import { browse, search as discoverSearch, genres as discoverGenres, titleDetails, personDetails, personLibrary, requestTitle, cancelRequest } from './discover.js';
import { plexPayload, syncPlexData, refreshEntry, acceptPlexHook, plexTick } from './plexcache.js';
import { keywordsPayload, startSync, stopSync, setAuto, getAuto, syncStatus, tick, acceptHook, authHook, hookToken } from './keywords.js';
import { recordKometa, lastKometaRun } from './kometa.js';
import { listSuggestions, createSuggestion, validId, setAutoUpdate } from './suggestions.js';
import { snapshot, restoreFrom, DATA, securityInfo } from './db.js';
import { getPrefs, setPrefs } from './prefs.js';
import { log, note, requestLog, readLog, LOG_FILE } from './log.js';
import { downloadStates } from './widgets/arr.js';
import { authRoutes, requireAuth, sameOrigin, bootstrapAdmin, AUTH_DISABLED } from './auth.js';
import { startUpdateChecks, updateInfo, requestUpdate, canRestart } from './updates.js';

const { version: VERSION } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const MASK = '********';
const app = express();
app.disable('x-powered-by');
if (process.env.MMM_TRUST_PROXY === 'true') app.set('trust proxy', true); // behind a reverse proxy: honour X-Forwarded-* (client IP, https)

// Everything the app loads comes from itself, except poster images, which are fetched from the image hosts Radarr/Sonarr name.
const CSP = [
  "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: https: http:",
  "font-src 'self' data:", "connect-src 'self'", 'frame-src https://www.youtube-nocookie.com', "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');
app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000'); // 180 days; only sent over HTTPS
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store'); // library, exports and backups must not be cached
  next();
});

// Bodies are parsed before anyone is signed in, so the default limit is small. Only the (authenticated) import may be large.
const smallJson = express.json({ limit: '100kb' });
const bigJson = express.json({ limit: '20mb' }); // an import can carry a long history
const kometaJson = express.json({ limit: '5mb' }); // a run report names every collection; read only once its token has passed
const OWN_PARSER = new Set(['/api/import', '/api/hooks/kometa']);
app.use((req, res, next) => (req.method === 'POST' && OWN_PARSER.has(req.path) ? next() : smallJson(req, res, next)));
app.use(requestLog); // first, so refused and failed requests are seen too
app.use('/api', sameOrigin);
authRoutes(app); // /api/auth/* handles its own access rules
// Radarr/Sonarr "Connect > Webhook" calls this when something is added or imported. It has its own secret token instead of a session.
app.post('/api/hooks/library', (req, res) => {
  const code = acceptHook(req);
  res.status(code).json(code === 200 ? { ok: true } : { error: { 401: 'Wrong token', 404: 'Not found', 429: 'Too many attempts' }[code] });
});
// Plex's own webhook (Plex Pass): multipart, so the body is read raw; only the event name inside it is used.
app.post('/api/hooks/plex', express.raw({ type: () => true, limit: '2mb' }), (req, res) => {
  const code = acceptPlexHook(req);
  res.status(code).json(code === 200 ? { ok: true } : { error: { 401: 'Wrong token', 404: 'Not found', 429: 'Too many attempts' }[code] });
});
// Kometa's webhooks: the same secret token; only counts and error text are kept (see kometa.js).
app.post('/api/hooks/kometa', (req, res, next) => {
  const code = authHook(req);
  if (code !== 200) return res.status(code).json({ error: code === 429 ? 'Too many attempts' : 'Wrong token' });
  next();
}, kometaJson, (req, res) => {
  recordKometa(req.body);
  res.json({ ok: true });
});
app.use('/api', requireAuth); // everything below needs a signed-in user

// Errors marked userError (bad selection, show not found) are the caller's mistake: 400, not 500.
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => {
  res.locals.error = e.message; // the request line says why it failed
  if (!e.userError) log.error('http', `${req.method} ${req.originalUrl.split('?')[0]} failed`, { err: e }); // a mistake by the caller is not ours to shout about
  res.status(e.userError ? 400 : 500).json({ error: e.message });
});
const bad = (res, msg) => res.status(400).json({ error: msg });
const mask = (s) => ({ ...s, apiKey: s.apiKey ? MASK : '', password: s.password ? MASK : '' });
// Replace masked secrets with the stored ones.
const unmask = (s, old) => {
  const prev = old.find((o) => o.id === s.id) || {};
  return {
    ...s,
    id: s.id || crypto.randomUUID(),
    apiKey: s.apiKey === MASK ? prev.apiKey || '' : s.apiKey || '',
    password: s.password === MASK ? prev.password || '' : s.password || '',
  };
};
// Adult titles (see tmdb.js) are left out of lists unless this account turned them on (see prefs.js). Applied to what leaves the server,
// so the cached lists stay whole and one account's choice never leaks into another's.
const sfw = (req, d) => {
  if (!d || typeof d !== 'object' || getPrefs(req).showAdult) return d;
  const out = { ...d };
  for (const k of ['results', 'items', 'credits']) if (Array.isArray(d[k])) out[k] = d[k].filter((r) => !r?.adult);
  return out;
};
const asObject = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// Titles are addressed by keys like "movie:603" or "show:81189"; nothing else is accepted.
const KEY_RE = /^(movie|show):[A-Za-z0-9@._-]{1,120}$/;
function cleanKeys(keys) {
  if (!Array.isArray(keys) || !keys.length || keys.length > 1000 || !keys.every((k) => typeof k === 'string' && KEY_RE.test(k))) {
    throw new Error('Expected a list of 1 to 1000 titles');
  }
  return [...new Set(keys)];
}
// Missing options mean the least destructive choice; unknown values are rejected rather than guessed.
function cleanOptions(o) {
  o = asObject(o);
  if (o.overseerr !== undefined && !['delete', 'decline', 'none'].includes(o.overseerr)) throw new Error('Invalid Overseerr option');
  return { overseerr: o.overseerr ?? 'none', unmonitor: true, files: o.files === true, torrents: o.torrents === true, plex: o.plex === true };
}

app.get('/api/services', (req, res) => res.json(getServices().map(mask)));
app.put('/api/services', wrap((req, res) => {
  if (!Array.isArray(req.body) || req.body.length > 100) return bad(res, 'Expected a list of at most 100 services');
  const old = getServices();
  let list;
  try { list = req.body.map((s, i) => cleanService(unmask(asObject(s), old), i)); } catch (e) { return bad(res, e.message); }
  if (new Set(list.map((s) => s.id)).size !== list.length) return bad(res, 'Duplicate service ids');
  saveServices(list);
  note(res, `${list.length} services saved: ${list.map((s) => s.type).join(', ')}`);
  resetPlexIndex();
  resetWidgetCache();
  res.json(getServices().map(mask));
}));
app.post('/api/services/test', wrap(async (req, res) => {
  let svc;
  try { svc = cleanService(unmask({ name: 'test', ...asObject(req.body) }, getServices())); } catch (e) { return bad(res, e.message); }
  try { res.json({ ok: true, detail: await testService(svc) }); note(res, `tested ${svc.type}: ok`); }
  catch (e) { note(res, `tested ${svc.type}: failed`); log.warn('service', `connection test failed for ${svc.type}`, { err: e.message }); res.json({ ok: false, detail: e.message }); }
}));

app.get('/api/library', wrap(async (req, res) => {
  const { items, errors } = await getLibrary(req.query.refresh === '1');
  res.json({ items, errors, serviceTypes: [...new Set(getServices().map((s) => s.type))] });
}));
app.post('/api/plan', wrap(async (req, res) => {
  let keys;
  try { keys = cleanKeys(asObject(req.body).keys); } catch (e) { return bad(res, e.message); }
  res.json(await plan(keys));
}));
app.post('/api/delete', wrap(async (req, res) => {
  let keys, options;
  try { keys = cleanKeys(asObject(req.body).keys); options = cleanOptions(asObject(req.body).options); } catch (e) { return bad(res, e.message); }
  note(res, `delete ${keys.length} title(s) files=${options.files} torrents=${options.torrents} plex=${options.plex} overseerr=${options.overseerr}`);
  res.json(await execute(keys, options));
}));
app.get('/api/history', (req, res) => res.json(getHistory()));

// Per-episode delete (shows only). The key must be a show; the selection says which episodes in which Sonarr.
const SHOW_KEY_RE = /^show:[A-Za-z0-9@._-]{1,120}$/;
function cleanShowKey(k) { if (typeof k !== 'string' || !SHOW_KEY_RE.test(k)) throw new Error('Expected a show'); return k; }
function cleanSelection(sel) {
  if (!Array.isArray(sel) || !sel.length || sel.length > 20) throw new Error('Expected a selection of episodes');
  return sel.map((s) => {
    s = asObject(s);
    const ids = s.episodeIds;
    if (typeof s.serviceId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(s.serviceId)) throw new Error('Invalid service in the selection');
    if (!Array.isArray(ids) || !ids.length || ids.length > 5000 || !ids.every((n) => Number.isInteger(n) && n > 0)) throw new Error('Invalid episode ids in the selection');
    return { serviceId: s.serviceId, episodeIds: ids };
  });
}
// Keywords from Overseerr (TMDB), cached so the library can filter by them. The sync runs in the background.
app.get('/api/keywords', (req, res) => res.json(keywordsPayload()));
app.post('/api/keywords/sync', wrap(async (req, res) => { const force = asObject(req.body).force === true; note(res, `keyword sync force=${force}`); res.json(await startSync({ force })); }));
app.post('/api/keywords/stop', (req, res) => res.json(stopSync()));
app.post('/api/keywords/webhook/token', (req, res) => { hookToken(true); res.json(syncStatus()); }); // a new token; the old one stops working
app.put('/api/keywords/auto', wrap(async (req, res) => {
  setAuto(req.body);
  tick(); plexTick(); // switching something on takes effect now, not at the next minute
  res.json(syncStatus());
}));

app.get('/api/kometa', (req, res) => res.json({ token: hookToken(), last: lastKometaRun() }));

// Plex's "..." menu for a title: what it is in (collections, playlists, watched), and changing that.
app.get('/api/plex/item', wrap(async (req, res) => {
  let key; try { key = cleanKeys([req.query.key])[0]; } catch { return bad(res, 'Expected a title'); }
  res.json((await refreshEntry(key)).info); // asks Plex, and keeps the cached entry for this title current
}));
app.get('/api/plex/cache', wrap(async (req, res) => res.json(await plexPayload())));
app.post('/api/plex/sync', wrap(async (req, res) => res.json(await syncPlexData({ trigger: 'manual' }))));
app.post('/api/plex/act', wrap(async (req, res) => {
  const b = asObject(req.body);
  let key; try { key = cleanKeys([b.key])[0]; } catch { return bad(res, 'Expected a title'); }
  note(res, `plex change on ${key}`);
  const result = await plexAct(key, b);
  await refreshEntry(key).catch(() => {}); // the cache follows the change at once
  res.json(result);
}));

// Suggested collections, and making one (see suggestions.js).
app.get('/api/plex/suggestions', wrap(async (req, res) => res.json(await listSuggestions())));
app.post('/api/plex/suggestions', wrap(async (req, res) => {
  const { id, auto } = asObject(req.body);
  if (!validId(id)) return bad(res, 'Expected a collection');
  note(res, `create suggested collection ${id}`);
  res.json(await createSuggestion(id, { auto: auto === true }));
}));

app.post('/api/plex/suggestions/auto', wrap(async (req, res) => {
  const { ratingKey, on } = asObject(req.body);
  if (!/^\d{1,12}$/.test(String(ratingKey)) || typeof on !== 'boolean') return bad(res, 'Expected a collection and on or off');
  note(res, `automatic updates ${on ? 'on' : 'off'} for collection ${ratingKey}`);
  res.json(await setAutoUpdate(ratingKey, on));
}));

// Discover (through Overseerr): browse, search, one title, and asking for it. Only the last one changes anything.
const pageOf = (q) => Number(q.page || 1);
app.get('/api/discover', wrap(async (req, res) => res.json(sfw(req, await browse({ section: String(req.query.section || ''), type: req.query.type, genre: Number(req.query.genre), page: pageOf(req.query) })))));
app.get('/api/downloads', wrap(async (req, res) => res.json({ states: await downloadStates() })));
app.get('/api/prefs', wrap(async (req, res) => res.json(getPrefs(req))));
app.put('/api/prefs', wrap(async (req, res) => { note(res, `changed ${Object.keys(asObject(req.body)).join(', ')}`); res.json(setPrefs(req, req.body)); }));
app.get('/api/discover/search', wrap(async (req, res) => res.json(sfw(req, await discoverSearch(req.query.q, pageOf(req.query))))));
app.get('/api/discover/genres', wrap(async (req, res) => res.json(await discoverGenres(req.query.type))));
app.get('/api/discover/title', wrap(async (req, res) => res.json(await titleDetails(req.query.type, req.query.id))));
app.get('/api/library/person', wrap(async (req, res) => res.json(await personLibrary(Number(req.query.id)))));
app.get('/api/discover/person', wrap(async (req, res) => res.json(sfw(req, await personDetails(Number(req.query.id))))));
app.post('/api/discover/request', wrap(async (req, res) => { const b = asObject(req.body); note(res, `request ${b.type}:${b.id}${b.is4k ? ' 4k' : ''}`); res.json(await requestTitle({ type: b.type, tmdbId: b.id, seasons: b.seasons, is4k: b.is4k })); }));
app.post('/api/discover/unrequest', wrap(async (req, res) => { const b = asObject(req.body); note(res, `cancel request ${b.requestId}`); res.json(await cancelRequest(b.requestId)); }));

// Home widgets: what can be shown, the data for one, and the few things a widget may change (each named in its adapter).
app.get('/api/widgets', (req, res) => res.json({ widgets: listWidgets() }));
app.get('/api/widgets/data', wrap(async (req, res) => { const r = await widgetData(typeof req.query.id === 'string' ? req.query.id : ''); res.json(r.data ? { ...r, data: sfw(req, r.data) } : r); }));
app.post('/api/widgets/action', wrap(async (req, res) => { const b = asObject(req.body); note(res, `${b.id}.${b.action} ${b.arg}`); res.json(await widgetAction(b.id, b.action, b.arg)); }));

// Keep: titles the Stale list leaves alone.
app.get('/api/keep', (req, res) => res.json({ keep: keepMap() }));
app.post('/api/keep', wrap(async (req, res) => { const b = asObject(req.body); const keep = setKeep(b.keys, b.keep); note(res, `${b.keep ? 'keep' : 'unkeep'} ${Array.isArray(b.keys) ? b.keys.length : 0} title(s)`); resetWidgetCache(); res.json({ keep }); }));

// Recommendations / similar titles from Overseerr, for the bottom of a title's window.
app.get('/api/recommendations', wrap(async (req, res) => {
  let key; try { key = cleanKeys([req.query.key])[0]; } catch { return bad(res, 'Expected a title'); }
  res.json(sfw(req, await getRecommendations(key, String(req.query.kind || 'recommendations'), Number(req.query.page || 1))));
}));

// Backdrop, ratings, dates and links for one title's window.
app.get('/api/details', wrap(async (req, res) => {
  let key; try { key = cleanKeys([req.query.key])[0]; } catch { return bad(res, 'Expected a title'); }
  res.json(await getDetails(key));
}));
app.get('/api/episodes', wrap(async (req, res) => {
  let key; try { key = cleanShowKey(req.query.key); } catch (e) { return bad(res, e.message); }
  res.json(await listEpisodes(key));
}));
app.post('/api/episodes/plan', wrap(async (req, res) => {
  let key, selection;
  try { key = cleanShowKey(asObject(req.body).key); selection = cleanSelection(asObject(req.body).selection); } catch (e) { return bad(res, e.message); }
  res.json(await planEpisodes(key, selection));
}));
app.post('/api/episodes/delete', wrap(async (req, res) => {
  let key, selection;
  try { key = cleanShowKey(asObject(req.body).key); selection = cleanSelection(asObject(req.body).selection); } catch (e) { return bad(res, e.message); }
  const o = asObject(asObject(req.body).options);
  note(res, `delete episodes of ${key}`);
  res.json(await executeEpisodes(key, selection, { torrents: o.torrents === true, plex: o.plex === true })); // files are the point; nothing else is on by default
}));

// App-wide settings that live in the database rather than in services: how the keyword and Plex caches are kept up to date.
// Webhook tokens are left out on purpose (they are secrets; a new one is made when the webhook is switched on).
app.get('/api/export', wrap((req, res) => {
  res.json({ ...exportData({ secrets: req.query.secrets === '1', history: req.query.history !== '0' }), settings: { autoUpdate: getAuto() } });
}));
app.post('/api/import', bigJson, wrap((req, res) => {
  try {
    const body = asObject(req.body);
    const stats = importData(body.data, asObject(body.options));
    note(res, `import: ${stats.added} added, ${stats.updated} updated, ${stats.removed} removed`);
    const auto = asObject(asObject(body.data).settings).autoUpdate;
    if (auto !== undefined) {
      try { setAuto(auto); stats.settingsApplied = true; } catch { stats.settingsApplied = false; } // a bad value in the file never undoes the import
      tick(); plexTick();
    }
    res.json(stats);
  } catch (e) { res.status(400).json({ error: e.message }); }
}));

app.get('/api/security', (req, res) => res.json(securityInfo()));
// The log, for the Logs tab: the newest lines (filtered), and the whole file to download. Reading it is a debug-level event, not a logged one.
app.get('/api/logs', wrap((req, res) => {
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 300));
  res.json(readLog({ level: String(req.query.level || 'info'), area: String(req.query.area || '').slice(0, 40), q: String(req.query.q || ''), limit }));
}));
app.get('/api/logs/download', (req, res) => {
  if (!log.settings().file || !fs.existsSync(LOG_FILE)) return res.status(404).json({ error: 'There is no log file' });
  res.download(LOG_FILE, `mmm-${new Date().toISOString().slice(0, 10)}.log`, { dotfiles: 'allow' });
});
const STARTED = Date.now(); // lets the page tell that a restart has happened, however quick it was
app.get('/api/about', (req, res) => res.json({ version: VERSION, node: process.version, started: STARTED, canRestart: canRestart(), update: updateInfo(VERSION) }));
app.post('/api/restart', (req, res) => {
  if (!canRestart()) return bad(res, 'Restarting from the app is not available on this install');
  log.warn('server', 'restart requested', { user: req.user?.username });
  res.json({ ok: true });
  setTimeout(() => process.exit(75), 500); // once the answer is out; any non-zero code makes systemd start the app again
});
app.post('/api/update', wrap((req, res) => {
  requestUpdate(VERSION);
  log.info('update', 'update requested', { user: req.user?.username });
  res.json(updateInfo(VERSION));
}));

// Whole-database backup. API keys inside it are encrypted, but the password hash is not, so keep it private.
app.get('/api/backup/db', wrap((req, res) => {
  res.setHeader('Content-Type', 'application/vnd.sqlite3');
  res.setHeader('Content-Disposition', `attachment; filename="mmm-backup-${new Date().toISOString().slice(0, 10)}.db"`);
  res.send(snapshot());
}));
app.post('/api/restore', express.raw({ type: () => true, limit: '100mb' }), wrap((req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'No file received' });
  // Optional key of the install that made the backup, sent base64-encoded in a header (never in the URL). It is not logged or stored.
  let sourceKey;
  const hdr = req.headers['x-source-key'];
  if (hdr !== undefined) {
    if (typeof hdr !== 'string' || hdr.length > 2000 || !/^[A-Za-z0-9+/=]*$/.test(hdr)) return res.status(400).json({ error: 'The key was not sent in the expected format' });
    sourceKey = Buffer.from(hdr, 'base64').toString('utf8');
    if (!sourceKey.trim()) sourceKey = undefined;
  }
  const tmp = path.join(DATA, `restore-${Date.now()}.tmp.db`);
  fs.writeFileSync(tmp, req.body);
  try {
    const result = restoreFrom(tmp, sourceKey);
    log.warn('db', 'database restored from a backup file', { user: req.user?.username });
    resetLibraryCache();
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message });
  } finally {
    for (const f of [tmp, `${tmp}-wal`, `${tmp}-shm`]) fs.rmSync(f, { force: true });
  }
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' })); // unknown API paths never fall through to the web page

const dist = path.resolve('dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { dotfiles: 'ignore' }));
  app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

// Last resort: never send a stack trace or an HTML error page.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request is not valid JSON' });
  const status = Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) log.error('http', `${req.method} ${req.path} failed`, { err });
  res.status(status).json({ error: status >= 500 ? 'Internal error' : 'Bad request' });
});

await bootstrapAdmin();
const port = process.env.PORT || 3001;
const host = process.env.MMM_HOST || undefined; // e.g. 127.0.0.1 when a reverse proxy on the same machine is the only client
app.listen(port, host, () => {
  warmLibrary(); // so the first page load after a start finds the library ready
  startUpdateChecks();
  log.info('server', `Media Middle Manager ${VERSION} listening on http://${host || 'localhost'}:${port}`, { node: process.version, data: DATA, services: getServices().length });
  const l = log.settings();
  log.info('server', 'logging', { level: l.level, format: l.format, file: l.file || 'off' });
  if (AUTH_DISABLED) log.warn('server', 'authentication is disabled (MMM_AUTH_DISABLED=true). Anyone who can reach this port can delete media.');
});

// Nothing that goes wrong should vanish: it is logged, and a crash is logged before the process ends.
process.on('unhandledRejection', (err) => log.error('process', 'unhandled promise rejection', { err: err instanceof Error ? err : new Error(String(err)) }));
process.on('uncaughtException', (err) => { log.error('process', 'uncaught exception, exiting', { err }); process.exit(1); });
