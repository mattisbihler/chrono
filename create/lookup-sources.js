// Original release dates from MusicBrainz and word counts of lyrics from LRCLIB. Both are free, need no key
// and want few requests: they run one after the other and their answers are kept in the browser.
//
// A lookup(song, isCancelled) resolves to the value, '' without a match, null when the service could not be
// reached, or undefined when it was cancelled before its request was sent.

import { delay } from '../js/dom.js';
import { formatReleaseDate, normalizeText, parseReleaseDate } from '../js/format.js';
import { localStore } from '../js/storage.js';

const MUSICBRAINZ_URL = 'https://musicbrainz.org/ws/2/recording/';
const MUSICBRAINZ_INTERVAL_MS = 1100; // at most one request per second is allowed
const LRCLIB_URL = 'https://lrclib.net/api/';
const LRCLIB_INTERVAL_MS = 300;

// Titles that only consist of symbols are compared as they are.
const comparable = text => normalizeText(text) || String(text ?? '').trim();

// cacheKey(song): name of the saved answer. search(song): asks the service. read(text): value of a saved answer.
function createLookup({ cacheKey, intervalMs, search, read }) {
  let queue = Promise.resolve();
  let lastStart = 0;
  return (song, isCancelled) => {
    const key = cacheKey(song);
    const saved = localStore.get(key);
    if (saved !== null) return Promise.resolve(saved && read(saved));
    const lookup = queue.then(async () => {
      await delay(Math.max(0, lastStart + intervalMs - Date.now()));
      if (isCancelled()) return undefined;
      lastStart = Date.now();
      const answer = await search(song);
      if (answer === null) return null;
      localStore.set(key, answer);
      return answer === '' ? '' : read(String(answer));
    });
    queue = lookup.catch(() => {});
    return lookup;
  };
}

const cacheName = (...parts) => encodeURIComponent(parts.join('|').toLocaleLowerCase());

// The JSON of an answer, 'notfound' for 404, or null when the service could not be reached.
async function fetchJson(url, params) {
  try {
    const response = await fetch(url + new URLSearchParams(params));
    if (response.status === 404) return 'notfound';
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

// ---------- Release dates ----------

const quote = text => `"${text.replace(/([\\"])/g, '\\$1')}"`;
// Words that tell a recording apart from the original one.
const OTHER_VERSION = /\b(live|demo|cover|karaoke|instrumental|remix)\b/i;

// The earliest first release of a recording with the same title and artist.
async function searchReleaseDate(song) {
  const query = song.isrc ? `isrc:${song.isrc}` : `recording:${quote(song.title)} AND artist:${quote(song.primaryArtist)}`;
  const data = await fetchJson(`${MUSICBRAINZ_URL}?`, { query, fmt: 'json', limit: '25' });
  if (!data || data === 'notfound') return null;
  const title = comparable(song.title);
  const artist = comparable(song.primaryArtist);
  const dates = (data.recordings ?? [])
    .filter(recording => comparable(recording.title) === title && !OTHER_VERSION.test(recording.disambiguation ?? '') &&
      (recording['artist-credit'] ?? []).some(credit => comparable(credit.name || credit.artist?.name) === artist))
    .map(recording => recording['first-release-date'])
    .filter(parseReleaseDate)
    .sort();
  return dates[0] ?? '';
}

export const lookupReleaseDate = createLookup({
  cacheKey: song => `chrono:musicbrainz:${cacheName(song.isrc ?? '', song.title, song.primaryArtist)}`,
  intervalMs: MUSICBRAINZ_INTERVAL_MS,
  search: searchReleaseDate,
  read: text => formatReleaseDate(text)
});

// ---------- Word counts ----------

function countWords(lyrics) {
  const text = lyrics
    .replace(/\[\d{1,2}:\d{2}(?:\.\d+)?\]/g, ' ') // timestamps
    .replace(/\[[^\]]+\]/g, ' ');                 // sections such as [Chorus]
  return text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
}

// Null when the record has no lyrics.
function wordCountOf(record) {
  const lyrics = record?.plainLyrics || record?.syncedLyrics || '';
  if (lyrics.trim()) return countWords(lyrics);
  return record?.instrumental === true ? 0 : null;
}

// Without endings such as " - Remastered 2011" or " (feat. Someone)".
const baseTitle = title => title
  .replace(/\s*[-–—]\s*(?:remaster|live|acoustic|radio|single|edit|version|mix|bonus).*$/i, '')
  .replace(/\s*\((?:feat\.|ft\.|with|remaster|live|acoustic|radio|single|edit|version|mix)[^)]*\)/gi, '')
  .trim() || title;

async function searchWordCount(song) {
  const { title, primaryArtist, durationMs } = song;
  const exact = await fetchJson(`${LRCLIB_URL}get?`, {
    track_name: title, artist_name: primaryArtist, ...(durationMs > 0 ? { duration: Math.round(durationMs / 1000) } : {})
  });
  if (exact === null) return null;
  const exactCount = wordCountOf(exact);
  if (exactCount !== null) return exactCount;

  const found = await fetchJson(`${LRCLIB_URL}search?`, { track_name: baseTitle(title), artist_name: primaryArtist });
  if (found === 'notfound') return '';
  if (!Array.isArray(found)) return null;
  const titles = [title, baseTitle(title)].map(comparable);
  const match = found.find(record => titles.includes(comparable(record.trackName)) &&
    comparable(record.artistName).includes(comparable(primaryArtist)) && wordCountOf(record) !== null);
  return match ? wordCountOf(match) : '';
}

export const lookupWordCount = createLookup({
  cacheKey: song => `chrono:lyrics:${cacheName(song.spotifyId || song.isrc || '', song.title, song.primaryArtist)}`,
  intervalMs: LRCLIB_INTERVAL_MS,
  search: searchWordCount,
  read: Number
});
