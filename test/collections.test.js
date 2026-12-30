import './support/env.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createSuggestion, listSuggestions, setAutoUpdate } from '../server/suggestions.js';
import { db, saveServices, setPlexMeta } from '../server/db.js';

// One franchise bigger than a single request to Plex, served by a stand-in for both Radarr and Plex.
const FILMS = Array.from({ length: 250 }, (_, i) => ({ id: i + 1, tmdbId: i + 1, title: `Film ${i + 1}`, year: 2000, collection: { tmdbId: 7, title: 'Long Saga Collection' } }));
let collections = [];
let failAdds = true;
const added = [];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const list = (md) => send({ MediaContainer: { Metadata: md, size: md.length, totalSize: md.length } });
  if (url.pathname === '/api/v3/movie') return send(FILMS);
  if (url.pathname === '/api/v3/tag') return send([]);
  if (url.pathname === '/') return send({ MediaContainer: { machineIdentifier: 'abcdef123456' } });
  if (url.pathname === '/library/sections') return send({ MediaContainer: { Directory: [{ key: '1', type: 'movie', title: 'Movies' }] } });
  if (url.pathname === '/library/sections/1/all') {
    const from = Number(url.searchParams.get('X-Plex-Container-Start'));
    const md = FILMS.slice(from, from + 500).map((f) => ({ ratingKey: String(1000 + f.id), title: f.title, year: f.year, Guid: [{ id: `tmdb://${f.tmdbId}` }] }));
    return send({ MediaContainer: { Metadata: md, totalSize: FILMS.length } });
  }
  if (url.pathname === '/library/sections/1/collections') return list(collections);
  if (url.pathname === '/library/collections' && req.method === 'POST') {
    collections = [{ ratingKey: '900', title: url.searchParams.get('title') }];
    return list(collections);
  }
  if (url.pathname === '/library/collections/900/items') {
    if (failAdds) return send({}, 500);
    added.push(...url.searchParams.get('uri').split('/').pop().split(','));
    return send({});
  }
  if (url.pathname === '/library/metadata/900') return list([{ ratingKey: '900' }]);
  return send({}, 404);
});

await new Promise((done) => server.listen(0, '127.0.0.1', done));
const at = `http://127.0.0.1:${server.address().port}`;
const services = (plexId) => saveServices([{ id: 'r1', type: 'radarr', name: 'Radarr', url: at, apiKey: 'test' }, { id: plexId, type: 'plex', name: 'Plex', url: at, apiKey: 'test' }]);
services('p1');
// What a read of Plex leaves in the cache while no film is in a collection.
const readPlex = () => { for (const f of FILMS) setPlexMeta(`movie:${f.tmdbId}`, { found: true, collections: [], matches: [{ sectionId: '1', section: 'Movies', ratingKey: String(1000 + f.id) }] }); };
readPlex();

after(() => { server.close(); db.close(); });

test('a collection whose later batch fails is still known, and ticking it adds the rest', async () => {
  await assert.rejects(createSuggestion(7), /500/);
  const { made, suggestions } = await listSuggestions();
  assert.deepEqual(made.map((k) => [k.name, k.films, k.auto]), [['Long Saga', 200, false]]);
  assert.deepEqual(suggestions, []);

  failAdds = false;
  await setAutoUpdate('900', true);
  assert.equal(added.length, 50);
  assert.equal((await listSuggestions()).made[0].films, 250);
});

test('records from a removed Plex server are not listed, and its suggestion comes back', async () => {
  services('p2');
  assert.deepEqual((await listSuggestions()).made, []);
  readPlex();
  // Plex still has a collection of that name, though none of the cached films say they are in it.
  assert.deepEqual((await listSuggestions()).suggestions, []);
  collections = [];
  assert.deepEqual((await listSuggestions()).suggestions.map((s) => s.name), ['Long Saga']);
});
