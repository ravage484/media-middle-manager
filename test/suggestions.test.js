import './support/env.js';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { suggestions, franchiseName, validId, newMembers } from '../server/suggestions.js';
import { db } from '../server/db.js';

after(() => db.close());

const film = (n, franchise, year, genres = []) => ({ key: `movie:${n}`, type: 'movie', title: `Film ${n}`, year, franchise, genres });
const inPlex = (collections = [], ...sections) => ({ found: true, collections, matches: (sections.length ? sections : ['1']).map((s) => ({ sectionId: s, section: `Lib ${s}`, ratingKey: '9' })) });
const HP = { id: 1241, name: 'Harry Potter Collection' };

test('franchiseName drops the trailing "Collection"', () => {
  assert.equal(franchiseName('Harry Potter Collection'), 'Harry Potter');
  assert.equal(franchiseName('The Collection'), 'The');
  assert.equal(franchiseName('Alien'), 'Alien');
});

test('a franchise with two films in one Plex library is suggested, in release order', () => {
  const items = [film(2, HP, 2002), film(1, HP, 2001), film(3, null, 1999)];
  const [s, ...rest] = suggestions(items, { 'movie:1': inPlex(), 'movie:2': inPlex(), 'movie:3': inPlex() });
  assert.equal(rest.length, 0);
  assert.deepEqual([s.id, s.name, s.libraries, s.titles.map((t) => t.key)], [1241, 'Harry Potter', ['Lib 1'], ['movie:1', 'movie:2']]);
});

test('no suggestion for one film, films not in Plex, films split over libraries, or an existing collection', () => {
  const items = [film(1, HP, 2001), film(2, HP, 2002)];
  const none = (map) => assert.deepEqual(suggestions(items, map), []);
  none({ 'movie:1': inPlex() });
  none({ 'movie:1': inPlex(), 'movie:2': { found: false, matches: [], collections: [] } });
  none({ 'movie:1': inPlex([], '1'), 'movie:2': inPlex([], '2') });
  none({ 'movie:1': inPlex(['harry potter']), 'movie:2': inPlex() });
  none({ 'movie:1': inPlex(), 'movie:2': inPlex(['Harry Potter Collection']) });
});

test('films of the same blended genre are suggested together, films only', () => {
  const items = [film(1, null, 2004, ['Horror', 'Comedy']), film(2, null, 2009, ['Comedy', 'Horror']), film(3, null, 2007, ['Comedy']), { ...film(4, null, 2010, ['Comedy', 'Horror']), type: 'show' }];
  const map = Object.fromEntries(items.map((i) => [i.key, inPlex()]));
  assert.deepEqual(suggestions(items, map).map((s) => [s.id, s.kind, s.titles.map((t) => t.key)]), [['Comedy Horror', 'genre', ['movie:1', 'movie:2']]]);
});

test('only a TMDB number or a known blend can be asked for', () => {
  for (const ok of [1241, 'Comedy Horror']) assert.ok(validId(ok), String(ok));
  for (const bad of [0, -1, 1.5, '1241', 'Comedy', undefined, {}]) assert.ok(!validId(bad), String(bad));
});

test('a kept collection gets only films in its library that were never added', () => {
  const items = [1, 2, 3, 4].map((n) => ({ ...film(n, n < 4 ? HP : null, 2000 + n), tmdbId: n }));
  const row = (ratingKey, n, sectionId = '1') => ({ ratingKey, sectionId, type: 'movie', guids: [`tmdb://${n}`], title: '', year: 0 });
  const rows = [row('11', 1), row('12', 2), row('13', 3), row('23', 3, '2'), row('14', 4)];
  const rec = { id: 1241, sectionId: '1', seen: ['11', '12'] };
  assert.deepEqual(newMembers(rec, items, rows).map((m) => m.ratingKey), ['13']);
  assert.deepEqual(newMembers({ ...rec, seen: ['11', '12', '13'] }, items, rows), []); // added once: taking it out later is respected
});
