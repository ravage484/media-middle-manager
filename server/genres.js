/*
 * One main genre per title, for people who want "Comedy" to mean comedies and not every horror film with jokes in it. Radarr and
 * Sonarr list several genres in no dependable order, so the choice is by this ranking: the genre that says most about a title
 * comes first, the broad ones and mere labels last. Change the order here to change the rule.
 */
export const GENRE_ORDER = [
  'Documentary', 'Reality', 'Game Show', 'Talk Show', 'News', 'Anime', 'Animation', 'Children',
  'Horror', 'Western', 'War', 'Musical', 'Science Fiction', 'Fantasy', 'Crime', 'Action', 'Thriller', 'Suspense', 'Mystery', 'Adventure',
  'Comedy', 'Romance', 'Family', 'Drama',
];
const rank = (g) => { const n = GENRE_ORDER.indexOf(g); return n < 0 ? GENRE_ORDER.length : n; };

// Genres not in the ranking come after all of it; among those, the first listed wins. null when a title has none.
export const mainGenre = (genres) => (genres || []).reduce((best, g) => (best === null || rank(g) < rank(best) ? g : best), null);

// Blends that are a genre of their own. The first one a title has both halves of is it.
export const SUB_GENRES = [
  ['Comedy Horror', 'Comedy', 'Horror'],
  ['Sci-Fi Horror', 'Science Fiction', 'Horror'],
  ['Action Comedy', 'Action', 'Comedy'],
  ['Romantic Comedy', 'Romance', 'Comedy'],
  ['Crime Comedy', 'Crime', 'Comedy'],
  ['Sci-Fi Comedy', 'Science Fiction', 'Comedy'],
  ['Fantasy Comedy', 'Fantasy', 'Comedy'],
  ['Sci-Fi Action', 'Science Fiction', 'Action'],
  ['Action Thriller', 'Action', 'Thriller'],
  ['Crime Thriller', 'Crime', 'Thriller'],
  ['Comedy Drama', 'Comedy', 'Drama'],
];
// A cartoon or a documentary stays one, whatever else it is.
const KEEP_WHOLE = new Set(['Documentary', 'Reality', 'Game Show', 'Talk Show', 'News', 'Anime', 'Animation', 'Children']);

export function subGenre(genres) {
  const main = mainGenre(genres);
  if (main === null || KEEP_WHOLE.has(main)) return null;
  return SUB_GENRES.find(([, a, b]) => genres.includes(a) && genres.includes(b))?.[0] ?? null;
}
// The one group a title is filed under: its blend when it is one, else its main genre.
export const genreGroup = (genres) => subGenre(genres) ?? mainGenre(genres);
