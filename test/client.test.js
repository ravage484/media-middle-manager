// The browser-side helpers that are plain functions (no React, no DOM), run here under Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, lastUse, stale, staleness, BANDS } from '../src/stale.js';
import { statusOf } from '../src/status.js';
import { saveKeep } from '../src/keep.js';
import { fmtDay } from '../src/home/format.js';
import { THEMES, LOGO_STYLES, FONTS, DEFAULT, WELCOME_MAX, normalizeAppearance, isLight, logoSvg } from '../src/themes.js';

const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const watched = (days) => ({ plays: 3, last: Math.floor((Date.now() - days * DAY) / 1000) }); // Tautulli and Plex give seconds

/* ---------- stale ---------- */
test('lastUse is the last play, or the date added when it was never played', () => {
  const t = Date.now() - 10 * DAY;
  assert.equal(lastUse({ watch: { plays: 2, last: Math.floor(t / 1000) }, added: ago(500) }), Math.floor(t / 1000) * 1000);
  assert.equal(lastUse({ watch: { plays: 0, last: 0 }, added: '2026-01-01T00:00:00Z' }), Date.parse('2026-01-01T00:00:00Z'));
  assert.equal(lastUse({ added: 'garbage' }), 0);
});

test('stale needs watch data before it will say anything', () => {
  assert.equal(stale({ added: ago(900) }, 365), false, 'no watch data: nothing to say');
  assert.equal(stale({ watch: watched(400), added: ago(900) }, 365), true);
  assert.equal(stale({ watch: watched(100), added: ago(900) }, 365), false);
  assert.equal(stale({ watch: { plays: 0, last: 0 }, added: ago(500) }, 365), true, 'never played, added long ago');
  assert.equal(stale({ watch: { plays: 0, last: 0 }, added: ago(20) }, 365), false, 'never played, but new');
});

test('staleness runs from fresh to fossil', () => {
  const fresh = staleness({ watch: watched(1), added: ago(900) });
  assert.equal(fresh.label, 'Fresh');
  assert.ok(fresh.score < 5);
  assert.equal(fresh.never, false);

  const fossil = staleness({ added: ago(800) });
  assert.equal(fossil.score, 100);
  assert.equal(fossil.label, 'Fossil');
  assert.equal(fossil.never, true);
  assert.equal(fossil.hue, 0);

  const mid = staleness({ watch: watched(365), added: ago(730) });
  assert.equal(mid.score, 41);
  assert.equal(mid.label, 'Stale');
  assert.equal(mid.hue, 71);
});

test('a title watched often but not lately is less stale than one never touched, for the same idle time', () => {
  const touched = staleness({ watch: watched(300), added: ago(1500) });
  const untouched = staleness({ added: ago(300) });
  assert.ok(untouched.score > touched.score, `${untouched.score} should beat ${touched.score}`);
});

test('every score lands in a band', () => {
  assert.deepEqual(BANDS.map(([, name]) => name), ['Fresh', 'Cooling', 'Stale', 'Moldy', 'Fossil']);
  for (const days of [0, 30, 120, 300, 500, 700, 5000]) {
    const s = staleness({ added: ago(days) });
    assert.ok(s.score >= 0 && s.score <= 100, `${days} days -> ${s.score}`);
    assert.ok(BANDS.some(([, name]) => name === s.label));
  }
});

/* ---------- status badges ---------- */
test('statusOf says where a title stands, in Overseerr terms', () => {
  assert.deepEqual(statusOf({ status: 5 }), ['Available', 'ok']);
  assert.deepEqual(statusOf({ status: 2 }), ['Pending', 'warn']);
  assert.deepEqual(statusOf({ status: 4 }), ['Partially available', 'warn']);
  assert.deepEqual(statusOf({ status: 4, onDisk: true }), ['Partially available', 'warn']);
  assert.deepEqual(statusOf({ onDisk: true }), ['In library', 'ok']);
  assert.deepEqual(statusOf({ inLibrary: 'movie:1' }), ['Not on disk', 'dim']);
  assert.equal(statusOf({}), null);
});

test('a request Overseerr has handed on is Downloading, Searching or Requested', () => {
  assert.deepEqual(statusOf({ status: 3, downloading: true, released: true }), ['Downloading', 'warn']);
  assert.deepEqual(statusOf({ status: 3, released: true }), ['Searching', 'warn']);
  assert.deepEqual(statusOf({ status: 3 }), ['Requested', 'warn']);
  assert.deepEqual(statusOf({ status: 3, onDisk: true }), ['In library', 'ok']);
});

/* ---------- dates ---------- */
test('fmtDay names today and yesterday, and adds the time to a moment but not a plain date', () => {
  const now = new Date();
  // The time itself is written the way this machine's locale does it, so only its presence is checked.
  assert.match(fmtDay(now.toISOString()), /^Today ./);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1); // a calendar day back: 24 hours is not one when the clocks change
  assert.match(fmtDay(yesterday.toISOString()), /^Yesterday ./);
  const farAgo = fmtDay(new Date(now.getTime() - 100 * DAY).toISOString());
  assert.doesNotMatch(farAgo, /^(Today|Yesterday)/);
  assert.equal(fmtDay('not a date'), '');
  // A release date arrives as midnight UTC: it is a calendar day, so it must read as that day wherever you are.
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())).toISOString();
  assert.equal(fmtDay(today, true), 'Today');
});

/* ---------- themes ---------- */
test('every theme is well-formed and has a unique id', () => {
  const ids = THEMES.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const t of THEMES) {
    for (const k of ['bg', 'panel', 'panel2', 'text', 'dim', 'accent', 'accent2', 'on', 'mark']) assert.match(t[k], /^#([0-9a-f]{3}|[0-9a-f]{6})$/i, `${t.id}.${k}`);
  }
  assert.ok(THEMES.some(isLight) && THEMES.some((t) => !isLight(t)), 'both light and dark themes exist');
  assert.ok(THEMES.some((t) => t.id === DEFAULT.theme));
});

test('normalizeAppearance accepts known choices and refuses the rest', () => {
  const ok = { theme: THEMES[0].id, logo: LOGO_STYLES[0][0], font: FONTS[0].id, welcome: 'Hello' };
  assert.deepEqual(normalizeAppearance(ok), ok);
  assert.equal(normalizeAppearance(null), null);
  assert.equal(normalizeAppearance('x'), null);
  assert.equal(normalizeAppearance({ ...ok, theme: 'no-such-theme' }), null);
  assert.equal(normalizeAppearance({ ...ok, logo: 'no-such-logo' }), null);
  assert.equal(normalizeAppearance({ ...ok, font: 'Comic Sans' }).font, DEFAULT.font);
  assert.equal(normalizeAppearance({ ...ok, welcome: 'x'.repeat(200) }).welcome.length, WELCOME_MAX);
  assert.equal(normalizeAppearance({ ...ok, welcome: 42 }).welcome, '');
});

test('themes that were renamed still resolve from a saved choice or an old export', () => {
  const old = normalizeAppearance({ theme: 'itunes-night', logo: LOGO_STYLES[0][0] });
  assert.equal(old.theme, 'pink-night');
  assert.ok(THEMES.some((t) => t.id === old.theme));
});

test('every logo style draws an SVG in every theme', () => {
  for (const [style] of LOGO_STYLES) {
    for (const th of THEMES) {
      const svg = logoSvg(style, th);
      assert.match(svg, /^<svg [^>]*viewBox="0 0 100 130">.*<\/svg>$/s, `${style} / ${th.id}`);
      assert.ok(!svg.includes('undefined'), `${style} / ${th.id}`);
    }
  }
});

/* ---------- keep ---------- */
test('keeping more titles than one request takes is sent in batches', async (t) => {
  const sizes = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sizes.push(JSON.parse(init.body).keys.length);
    return new Response(JSON.stringify({ keep: {} }));
  });
  await saveKeep(Array.from({ length: 2500 }, (_, i) => `movie:${i}`), true);
  assert.deepEqual(sizes, [1000, 1000, 500]);
});
