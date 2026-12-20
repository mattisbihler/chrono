// Original release dates from MusicBrainz (first release of the matched recording).
// Requests run one at a time, at most about one per second, and results are cached.

import { normalizeText } from './format.js';

const SEARCH_URL = 'https://musicbrainz.org/ws/2/recording/';
const REQUEST_INTERVAL = 1100;

let lastRequestAt = 0;
let requestQueue = Promise.resolve();

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function cacheKey(song) {
  return `chrono:musicbrainz:${encodeURIComponent(`${song.isrc}|${song.title}|${song.primaryArtist}`.toLocaleLowerCase())}`;
}

// The cached date ('' = no match) or null when nothing is cached.
function cachedDate(song) {
  try {
    return localStorage.getItem(cacheKey(song));
  } catch {
    return null;
  }
}

function cacheDate(song, date) {
  try {
    localStorage.setItem(cacheKey(song), date);
  } catch {}
}

const quote = text => text.replace(/([\\"])/g, '\\$1');

// Earliest first-release date of an exact title and artist match, '' when there is none,
// or null when MusicBrainz could not be reached.
async function searchOriginalDate(song) {
  const query = song.isrc
    ? `isrc:${song.isrc}`
    : `recording:"${quote(song.title)}" AND artist:"${quote(song.primaryArtist)}"`;
  const url = new URL(SEARCH_URL);
  url.search = new URLSearchParams({ query, fmt: 'json', limit: '25' });
  let data;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    data = await response.json();
  } catch {
    return null;
  }
  const title = normalizeText(song.title);
  const artist = normalizeText(song.primaryArtist);
  const dates = (data.recordings || [])
    .filter(recording => {
      const credits = (recording['artist-credit'] || [])
        .map(credit => normalizeText(credit.name || credit.artist?.name || ''));
      return normalizeText(recording.title) === title &&
        credits.includes(artist) &&
        !/(live|demo|cover|karaoke|instrumental|remix)/.test(normalizeText(recording.disambiguation)) &&
        /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(recording['first-release-date'] || '');
    })
    .map(recording => recording['first-release-date'])
    .sort();
  return dates[0] || '';
}

// Cached or looked-up date ('' = no match, null = MusicBrainz could not be reached);
// undefined when isCancelled() turned true while waiting.
export function lookupOriginalDate(song, isCancelled) {
  const cached = cachedDate(song);
  if (cached !== null) return Promise.resolve(cached);
  const lookup = requestQueue.then(async () => {
    const wait = REQUEST_INTERVAL - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    if (isCancelled()) return undefined;
    lastRequestAt = Date.now();
    const date = await searchOriginalDate(song);
    if (date !== null) cacheDate(song, date);
    return date;
  });
  requestQueue = lookup.catch(() => {});
  return lookup;
}
