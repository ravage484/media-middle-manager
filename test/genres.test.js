import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mainGenre, genreGroup, subGenre } from '../server/genres.js';

test('the more telling genre wins, whatever order the genres come in', () => {
  assert.equal(mainGenre(['Comedy', 'Horror']), 'Horror');
  assert.equal(mainGenre(['Horror', 'Comedy']), 'Horror');
  assert.equal(mainGenre(['Comedy', 'Romance', 'Drama']), 'Comedy');
  assert.equal(mainGenre(['Family', 'Animation', 'Comedy']), 'Animation');
});

test('unranked genres come last, and no genres means none', () => {
  assert.equal(mainGenre(['Indie', 'Drama']), 'Drama');
  assert.equal(mainGenre(['History', 'Music']), 'History');
  assert.equal(mainGenre([]), null);
  assert.equal(mainGenre(undefined), null);
});

test('blends are a group of their own, but a cartoon or documentary stays one', () => {
  assert.equal(genreGroup(['Horror', 'Comedy']), 'Comedy Horror');
  assert.equal(genreGroup(['Comedy', 'Action', 'Crime']), 'Action Comedy');
  assert.equal(genreGroup(['Comedy']), 'Comedy');
  assert.equal(genreGroup(['Horror', 'Thriller']), 'Horror');
  assert.equal(subGenre(['Animation', 'Action', 'Comedy']), null);
  assert.equal(subGenre([]), null);
  assert.equal(genreGroup(undefined), null);
});
