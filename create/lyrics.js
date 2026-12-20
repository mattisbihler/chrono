// Song lyric word counts from LRCLIB (free, no API key required).
// Requests run one at a time and results are cached in localStorage.

import { normalizeText } from './format.js';

const GET_URL = 'https://lrclib.net/api/get';
const SEARCH_URL = 'https://lrclib.net/api/search';
const REQUEST_INTERVAL = 300;

let lastRequestAt = 0;
let requestQueue = Promise.resolve();

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

function cacheKey(song) {
  const id = song.spotifyId || song.isrc || '';
  return `chrono:lyrics:${encodeURIComponent(`${id}|${song.title}|${song.primaryArtist}`.toLocaleLowerCase())}`;
}

// The cached word count ('' = no lyrics found) or null when nothing is cached.
function cachedWordCount(song) {
  try {
    const value = localStorage.getItem(cacheKey(song));
    if (value === null || value === '') return value;
    const count = Number(value);
    return Number.isInteger(count) && count >= 0 ? count : null;
  } catch {
    return null;
  }
}

function cacheWordCount(song, count) {
  try {
    localStorage.setItem(cacheKey(song), count === '' ? '' : String(count));
  } catch {}
}

// Strips LRC timestamps and bracketed section tags ([Chorus], [Verse 1], etc.), then counts words.
function countLyricWords(lyrics) {
  const cleaned = String(lyrics || '')
    .replace(/\[\d{1,2}:\d{2}(?:\.\d+)?\]/g, ' ')
    .replace(/\[[^\]]+\]/g, ' ');
  const words = cleaned.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  return words ? words.length : 0;
}

function wordCountFromRecord(record) {
  if (!record || typeof record !== 'object') return null;
  const rawLyrics = record.plainLyrics || record.syncedLyrics || '';
  if (rawLyrics.trim()) return countLyricWords(rawLyrics);
  if (record.instrumental === true) return 0;
  return null;
}

// Removes trailing edition/feature suffixes like " - Remastered" or " (feat. ...)" for search fallback.
const baseTitle = title => String(title || '')
  .replace(/\s*[-–—]\s*(?:remaster|live|acoustic|radio|single|edit|version|mix|bonus).*$/i, '')
  .replace(/\s*\((?:feat\.|ft\.|with|remaster|live|acoustic|radio|single|edit|version|mix)[^)]*\)/gi, '')
  .trim();

async function fetchJson(url) {
  try {
    const response = await fetch(url);
    if (response.status === 404) return { notFound: true, data: null };
    if (!response.ok) return { notFound: false, data: null };
    return { notFound: false, data: await response.json() };
  } catch {
    return { notFound: false, data: null };
  }
}

// Word count of the matched song, '' when no lyrics exist, or null when LRCLIB could not be reached.
async function searchWordCount(song) {
  const getUrl = new URL(GET_URL);
  const params = {
    track_name: song.title,
    artist_name: song.primaryArtist
  };
  if (Number.isFinite(song.durationMs) && song.durationMs > 0) {
    params.duration = String(Math.round(song.durationMs / 1000));
  }
  getUrl.search = new URLSearchParams(params);

  const exact = await fetchJson(getUrl);
  if (exact.data) {
    const count = wordCountFromRecord(exact.data);
    if (count !== null) return count;
  } else if (!exact.notFound) {
    return null;
  }

  // Fallback to search when exact title/duration lookup returns 404.
  const searchUrl = new URL(SEARCH_URL);
  searchUrl.search = new URLSearchParams({
    track_name: baseTitle(song.title) || song.title,
    artist_name: song.primaryArtist
  });
  const search = await fetchJson(searchUrl);
  if (!Array.isArray(search.data)) return search.notFound ? '' : null;

  const expectedTitles = new Set([normalizeText(song.title), normalizeText(baseTitle(song.title))].filter(Boolean));
  const expectedArtist = normalizeText(song.primaryArtist);

  const match = search.data.find(item => {
    const candidateTitle = normalizeText(item.trackName);
    const candidateArtist = normalizeText(item.artistName);
    return expectedTitles.has(candidateTitle) &&
      (candidateArtist === expectedArtist || candidateArtist.includes(expectedArtist)) &&
      wordCountFromRecord(item) !== null;
  });

  return match ? wordCountFromRecord(match) : '';
}

// Cached or looked-up word count ('' = no lyrics, null = LRCLIB could not be reached);
// undefined when isCancelled() turned true while waiting.
export function lookupWordCount(song, isCancelled) {
  const cached = cachedWordCount(song);
  if (cached !== null) return Promise.resolve(cached);
  const lookup = requestQueue.then(async () => {
    const wait = REQUEST_INTERVAL - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    if (isCancelled()) return undefined;
    lastRequestAt = Date.now();
    const count = await searchWordCount(song);
    if (count !== null) cacheWordCount(song, count);
    return count;
  });
  requestQueue = lookup.catch(() => {});
  return lookup;
}
