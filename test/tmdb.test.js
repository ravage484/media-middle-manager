import { test } from 'node:test';
import assert from 'node:assert/strict';
import { num, text, image, id, isReleased, mediaStatus, shapeResult, shapeResults, shapeCast, shapePeople, libraryIndex, inLibraryOf, withLibrary } from '../server/tmdb.js';

test('image only accepts plain TMDB file names', () => {
  assert.equal(image('/abcdef12.jpg', 'w342'), 'https://image.tmdb.org/t/p/w342/abcdef12.jpg');
  for (const bad of ['/../etc/passwd.jpg', 'https://evil.test/a.jpg', '/a.jpg', '/abcdef.gif', '/abc def.jpg', '', null, 5]) assert.equal(image(bad, 'w92'), null, String(bad));
});

test('num, text and id validate their input', () => {
  assert.equal(num(3), 3);
  assert.equal(num('3'), null);
  assert.equal(num(NaN), null);
  assert.equal(text('  hi\u0007there '), 'hi there');
  assert.equal(text('abcdef', 3), 'abc');
  assert.equal(text('   ', 3), null);
  assert.equal(id(603), 603);
  for (const bad of [0, -1, 1.5, '5', 1e12, null]) assert.equal(id(bad), null, String(bad));
});

test('isReleased compares the release date with today', () => {
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  assert.equal(isReleased({ releaseDate: day(-30) }), true);
  assert.equal(isReleased({ firstAirDate: day(-1) }), true);
  assert.equal(isReleased({ releaseDate: day(30) }), false);
  assert.equal(isReleased({}), false);
  assert.equal(isReleased({ releaseDate: 'soon' }), false);
});

test('mediaStatus accepts Overseerr statuses 1 to 6 only', () => {
  assert.equal(mediaStatus({ status: 5 }), 5);
  for (const bad of [{ status: 0 }, { status: 7 }, { status: '5' }, null, undefined]) assert.equal(mediaStatus(bad), null);
});

test('shapeResult turns an Overseerr result into a safe title, and drops people', () => {
  const r = shapeResult({ mediaType: 'tv', id: 1396, name: 'Breaking Bad', firstAirDate: '2008-01-20', posterPath: '/poster12345.jpg', voteAverage: 8.912, overview: 'x', mediaInfo: { status: 5 } });
  assert.equal(r.type, 'show');
  assert.equal(r.tmdbId, 1396);
  assert.equal(r.year, 2008);
  assert.equal(r.rating, 8.9);
  assert.equal(r.poster, 'https://image.tmdb.org/t/p/w342/poster12345.jpg');
  assert.equal(r.backdrop, null);
  assert.equal(r.status, 5);
  assert.equal(r.released, true);
  assert.equal(r.adult, false);
  assert.equal(shapeResult({ mediaType: 'person', id: 1, name: 'Someone' }), null);
  assert.equal(shapeResult({ mediaType: 'movie', id: 1 }), null); // no title
  assert.equal(shapeResult({ mediaType: 'movie', title: 'x' }), null); // no id
  assert.equal(shapeResult(null), null);
});

test('shapeResult flags adult titles, but not legitimate films', () => {
  const movie = (title, extra = {}) => shapeResult({ mediaType: 'movie', id: 5, title, ...extra });
  assert.equal(movie('Anything', { adult: true }).adult, true);
  assert.equal(movie('Nude Celebrities 4').adult, true);
  assert.equal(movie('Some Film', { overview: 'A compilation of nude scenes' }).adult, true);
  assert.equal(movie('The Naked Gun').adult, false);
  assert.equal(movie('Nudge').adult, false);
});

test('shapeResults, shapeCast and shapePeople skip malformed entries and respect limits', () => {
  assert.deepEqual(shapeResults('nope'), []);
  assert.equal(shapeResults([{ mediaType: 'movie', id: 1, title: 'A' }, null, { mediaType: 'person', id: 2, name: 'P' }]).length, 1);
  const cast = shapeCast([{ id: 1, name: 'Neo', character: 'The One', profilePath: '/profile1234.jpg' }, { id: 2 }, { id: 3, name: 'C' }], 2);
  assert.equal(cast.length, 1); // the cap applies first, then the entry with no name is dropped
  assert.equal(cast[0].photo, 'https://image.tmdb.org/t/p/w185/profile1234.jpg');
  const people = shapePeople([{ mediaType: 'person', id: 9, name: 'Keanu', knownForDepartment: 'Acting' }, { mediaType: 'movie', id: 8, name: 'x' }, { mediaType: 'person', name: 'no id' }]);
  assert.deepEqual(people.map((p) => p.id), [9]);
  assert.equal(people[0].character, 'Acting');
});

test('library index links search results to titles you own', () => {
  const have = libraryIndex([{ key: 'movie:1', type: 'movie', tmdbId: 603, hasFile: true }, { key: 'show:2', type: 'show', tmdbId: 10 }, { key: 'movie:3', type: 'movie' }]);
  assert.equal(have.size, 2); // no tmdbId, no entry
  assert.deepEqual(inLibraryOf(have, 'movie', 603), { inLibrary: 'movie:1', onDisk: true });
  assert.deepEqual(inLibraryOf(have, 'show', 10), { inLibrary: 'show:2', onDisk: false });
  assert.deepEqual(inLibraryOf(have, 'movie', 999), { inLibrary: null, onDisk: false });
  const merged = withLibrary([{ type: 'movie', tmdbId: 603, title: 'The Matrix' }], have);
  assert.equal(merged[0].inLibrary, 'movie:1');
  assert.equal(merged[0].title, 'The Matrix');
});
