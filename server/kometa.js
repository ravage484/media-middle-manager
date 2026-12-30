import { getSetting, setSetting } from './db.js';

/*
 * Kometa runs on its own schedule and has no API to connect to; what it can do is call webhooks. The last run it reported
 * (when it started and finished, what it changed, what went wrong) is kept in the settings table for the Services page.
 */
const text = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const count = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);
const COUNTS = { created: 'collections_created', modified: 'collections_modified', deleted: 'collections_deleted', added: 'items_added', removed: 'items_removed' };

export const lastKometaRun = () => getSetting('kometa.last', null);

// true when the event was one that is used here.
export function recordKometa(body, now = new Date().toISOString()) {
  const event = body?.event;
  const last = lastKometaRun() || { startedAt: null, finishedAt: null, counts: null, errors: [] };
  if (event === 'run_start') setSetting('kometa.last', { startedAt: now, finishedAt: null, counts: null, errors: [] });
  else if (event === 'run_end') {
    const counts = Object.fromEntries(Object.entries(COUNTS).map(([k, field]) => [k, count(body[field])]));
    setSetting('kometa.last', { ...last, finishedAt: now, counts });
  } else if (event === 'error') {
    const where = [body.library_name, body.collection ?? body.playlist].map((x) => text(x, 80)).filter(Boolean).join(', ');
    const msg = [where, text(body.error, 300) || 'Unknown error'].filter(Boolean).join(': ');
    setSetting('kometa.last', { ...last, errors: [...last.errors, msg].slice(-5) });
  } else return false;
  return true;
}
