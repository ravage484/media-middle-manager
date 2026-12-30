import { getLibrary, api } from './lib.js';
import { plexService, plexIndex, matchRows, plexUri } from './plex.js';
import { getPlexMap, setPlexMeta, getSetting, setSetting } from './db.js';
import { log } from './log.js';
import { subGenre, SUB_GENRES } from './genres.js';

/*
 * Suggested Plex collections: film franchises (Harry Potter, Alien...), from the TMDB collection Radarr says each movie belongs
 * to, and blended genres (Comedy Horror, Action Comedy...), from Radarr's genres (see genres.js). A group with two or more films
 * in one Plex library, and no collection of its name yet, is suggested. Existing collections are never touched, so ones kept by
 * Kometa or by hand stay as they are.
 *
 * A collection made here can be kept up to date, which is off unless it is ticked: films that arrive later and belong to it are
 * added. It only ever adds, and each copy of a film only once, so one you take out stays out. A collection that was deleted is
 * forgotten, and one Kometa has taken on is left to Kometa.
 */
const userError = (msg) => Object.assign(new Error(msg), { userError: true });
const asList = (r) => r?.MediaContainer?.Metadata || [];
const BATCH = 200; // ids per request, so a big genre does not make an address Plex refuses
const NUM = /^\d{1,12}$/;
const KEPT = 'collections.kept'; // [{ serviceId, id, name, sectionId, section, ratingKey, auto, seen: [ratingKey], lastAdded, lastError }]

const keptList = () => getSetting(KEPT, []);
const sameKept = (a, b) => a.serviceId === b.serviceId && a.ratingKey === b.ratingKey;
// Read again before writing: the box may have been ticked or unticked while Plex was being asked.
const saveKept = (rec) => setSetting(KEPT, keptList().map((k) => (sameKept(k, rec) ? { ...rec, auto: k.auto } : k)));
const dropKept = (rec) => setSetting(KEPT, keptList().filter((k) => !sameKept(k, rec)));

async function addToCollection(svc, collection, ratingKeys) {
  for (let from = 0; from < ratingKeys.length; from += BATCH) {
    const uri = await plexUri(svc, ratingKeys.slice(from, from + BATCH).join(','));
    await api(svc, `/library/collections/${collection}/items?${new URLSearchParams({ uri })}`, { method: 'PUT' });
  }
}

// The Plex copies in this collection's library that belong to it and were never added.
export function newMembers(rec, items, rows) {
  const seen = new Set(rec.seen);
  return items
    .filter((i) => groupsOf(i).some((g) => g.id === rec.id))
    .flatMap((item) => matchRows(rows, item).filter((m) => m.sectionId === rec.sectionId && !seen.has(m.ratingKey)).map((m) => ({ key: item.key, title: item.title, ratingKey: m.ratingKey })));
}

// "Harry Potter Collection" -> "Harry Potter", which is also what Plex and Kometa call these.
export const franchiseName = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+collection\s*$/i, '').trim().slice(0, 120);
const sameName = (t) => franchiseName(t).toLowerCase().replace(/\s+/g, ' ');

// The collections a title could be part of. A franchise's id is TMDB's number; a blend's is its name.
function groupsOf(item) {
  if (item.type !== 'movie') return [];
  const blend = subGenre(item.genres);
  return [
    ...(item.franchise ? [{ id: item.franchise.id, kind: 'franchise', name: franchiseName(item.franchise.name) }] : []),
    ...(blend ? [{ id: blend, kind: 'genre', name: blend }] : []),
  ];
}

// items: the library; plexMap: what the last read of Plex says about each title.
export function suggestions(items, plexMap) {
  const groups = new Map();
  for (const item of items) {
    const entry = plexMap[item.key];
    if (!entry?.found) continue;
    for (const of of groupsOf(item)) {
      let g = groups.get(of.id);
      if (!g) groups.set(of.id, (g = { ...of, titles: [], libraries: new Map(), exists: false }));
      g.titles.push({ key: item.key, title: item.title, year: item.year });
      g.exists ||= (entry.collections || []).some((c) => sameName(c) === sameName(g.name));
      for (const m of entry.matches) {
        if (!g.libraries.has(m.sectionId)) g.libraries.set(m.sectionId, { section: m.section, keys: new Set() });
        g.libraries.get(m.sectionId).keys.add(item.key);
      }
    }
  }
  return [...groups.values()]
    .filter((g) => g.name && !g.exists)
    .map(({ libraries, exists, ...g }) => ({ ...g, libraries: [...libraries.values()].filter((l) => l.keys.size > 1).map((l) => l.section), titles: g.titles.sort((a, b) => (a.year || 0) - (b.year || 0)) }))
    .filter((g) => g.libraries.length)
    .sort((a, b) => b.titles.length - a.titles.length || a.name.localeCompare(b.name));
}

export async function listSuggestions() {
  const { items } = await getLibrary(false);
  const plexMap = getPlexMap();
  const svc = plexService();
  // Plex is asked for its collection names too: one that holds none of the films is not in the cache.
  const sections = [...new Set(Object.values(plexMap).flatMap((e) => (e.matches || []).map((m) => m.sectionId)))];
  const lists = await Promise.all(sections.map((s) => api(svc, `/library/sections/${s}/collections`).then(asList).catch(() => [])));
  const names = new Set(lists.flat().map((c) => sameName(c.title)));
  // Records from a Plex server that has since been removed are left out: nothing here can act on them.
  const made = keptList().filter((k) => k.serviceId === svc.id).map(({ id, name, sectionId, section, ratingKey, auto, seen, lastAdded, lastError }) => ({ id, name, sectionId, section, ratingKey, auto: auto === true, films: seen.length, lastAdded, lastError }));
  // One made here is not offered again, even after being renamed in Plex.
  const have = new Set(made.map((k) => k.id));
  return { read: Object.keys(plexMap).length > 0, suggestions: suggestions(items, plexMap).filter((s) => !have.has(s.id) && !names.has(sameName(s.name))), made };
}

// The cache follows at once, so a suggestion goes away and the library's collection filter knows the collection.
function remember(keys, name) {
  const plexMap = getPlexMap();
  for (const key of keys) if (plexMap[key]) setPlexMeta(key, { ...plexMap[key], collections: [...new Set([...plexMap[key].collections, name])] });
}

// Ticking the box also adds what has arrived since the collection was made, without waiting for the next check.
export async function setAutoUpdate(ratingKey, on) {
  setSetting(KEPT, keptList().map((k) => (k.ratingKey === String(ratingKey) ? { ...k, auto: on, lastError: null } : k)));
  if (on) {
    await updating?.catch(() => {}); // a run already under way chose its collections before this tick
    await updateCollections().catch((e) => log.warn('collections', 'update failed', { err: e.message }));
  }
  return { ok: true };
}

let updating = null; // one run at a time, shared by whoever asks
export const updateCollections = (opts) => (updating ??= runUpdate(opts).finally(() => { updating = null; }));

// fresh: ask Plex for its libraries again (not needed right after a read of Plex).
async function runUpdate({ fresh = true } = {}) {
  if (!keptList().length) return;
  const svc = plexService();
  const ticked = [];
  for (const rec of keptList().filter((k) => k.serviceId === svc.id)) {
    try {
      const have = asList(await api(svc, `/library/sections/${rec.sectionId}/collections`));
      if (!have.some((c) => String(c.ratingKey) === rec.ratingKey)) { dropKept(rec); log.info('collections', `"${rec.name}" is gone from Plex, forgotten`); continue; }
      if (rec.auto === true) ticked.push(rec);
    } catch (e) { log.warn('collections', `could not check "${rec.name}"`, { err: e.message }); }
  }
  if (!ticked.length) return;
  const { items } = await getLibrary(false);
  const rows = await plexIndex(svc, fresh);
  for (const rec of ticked) {
    try {
      const added = newMembers(rec, items, rows);
      if (!added.length) continue;
      const meta = asList(await api(svc, `/library/metadata/${rec.ratingKey}`))[0];
      if ((meta?.Label || []).some((l) => String(l.tag).toLowerCase() === 'kometa')) { dropKept(rec); log.info('collections', `"${rec.name}" is now Kometa's, no longer updated`); continue; }
      await addToCollection(svc, rec.ratingKey, added.map((a) => a.ratingKey));
      remember(added.map((a) => a.key), rec.name);
      saveKept({ ...rec, seen: [...rec.seen, ...added.map((a) => a.ratingKey)], lastAdded: { at: new Date().toISOString(), titles: added.slice(0, 5).map((a) => a.title), count: added.length }, lastError: null });
      log.info('collections', `added ${added.length} film(s) to "${rec.name}"`);
    } catch (e) {
      saveKept({ ...rec, lastError: String(e.message).slice(0, 200) }); // tried again next time
      log.warn('collections', `could not update "${rec.name}"`, { err: e.message });
    }
  }
}

export const validId = (id) => (Number.isInteger(id) && id > 0) || SUB_GENRES.some(([name]) => name === id);

// Makes the collection in every Plex library that holds two or more of the films, asking Plex as it is now rather than the cache.
export async function createSuggestion(id, { auto = false } = {}) {
  const svc = plexService();
  const { items } = await getLibrary(false);
  const films = items.filter((i) => groupsOf(i).some((g) => g.id === id));
  const name = films.length ? groupsOf(films[0]).find((g) => g.id === id).name : '';
  if (!name) throw userError('That collection was not found in your library. Refresh the library and try again.');

  const rows = await plexIndex(svc, true);
  const libraries = new Map(); // sectionId -> { section, keys: title keys, ratingKeys }
  for (const item of films) {
    for (const m of matchRows(rows, item)) {
      if (!libraries.has(m.sectionId)) libraries.set(m.sectionId, { section: m.section, keys: new Set(), ratingKeys: [] });
      const l = libraries.get(m.sectionId);
      l.keys.add(item.key);
      l.ratingKeys.push(m.ratingKey);
    }
  }
  const wanted = [...libraries].filter(([, l]) => l.keys.size > 1);
  if (!wanted.length) throw userError('Plex has fewer than two of these films in any one library.');

  const created = [], existing = [], added = new Set();
  for (const [sectionId, l] of wanted) {
    const have = asList(await api(svc, `/library/sections/${sectionId}/collections`));
    if (have.some((c) => sameName(c.title) === sameName(name))) { existing.push(l.section); continue; }
    const query = new URLSearchParams({ type: 1, title: name, smart: 0, sectionId, uri: await plexUri(svc, l.ratingKeys.slice(0, BATCH).join(',')) });
    const made = String(asList(await api(svc, `/library/collections?${query}`, { method: 'POST' }))[0]?.ratingKey);
    if (!NUM.test(made)) throw new Error(`Plex did not say which collection it made, so "${name}" cannot be kept up to date`);
    // Recorded before the rest is added: if that fails, the collection is still known here and ticking its box adds the rest.
    const rec = { serviceId: svc.id, id, name, sectionId, section: l.section, ratingKey: made, auto, seen: l.ratingKeys.slice(0, BATCH), lastAdded: null, lastError: null };
    setSetting(KEPT, [...keptList(), rec]);
    await addToCollection(svc, made, l.ratingKeys.slice(BATCH));
    saveKept({ ...rec, seen: l.ratingKeys });
    created.push(l.section);
    l.keys.forEach((k) => added.add(k));
  }
  remember(added, name);
  return { name, created, existing };
}
