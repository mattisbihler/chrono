// Original release dates from MusicBrainz (first release of the matched recording).
// Requests run one at a time, at most about one per second, and results are cached.

import { saveCard } from './cards-db.js';
import { formatReleaseDate, normalizeText } from './format.js';
import { renderDataViews, renderSongRows } from './song-list.js';
import { $, say, state } from './state.js';
import { savePlaylistState } from './storage.js';

const SEARCH_URL = 'https://musicbrainz.org/ws/2/recording/';
const REQUEST_INTERVAL = 1100;
const PROGRESS_EVERY = 5;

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

// Cached or looked-up date; undefined when isCancelled() turned true while waiting.
function lookupOriginalDate(song, isCancelled) {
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

function showDate(index, date) {
  const input = $('song-rows')
    .querySelector(`[data-role="song-row"][data-song-index="${index}"] [data-role="song-date"]`);
  if (input) input.value = date;
}

const listHasFocus = () => $('song-rows').contains(document.activeElement);

// Replaces Spotify album dates of songs that were not edited with MusicBrainz dates.
// Stops when another playlist becomes active.
export async function enrichOriginalReleaseDates() {
  const revision = state.loadRevision;
  const songs = state.songs;
  const isCancelled = () => revision !== state.loadRevision;
  let checked = 0;
  let updated = 0;
  let unavailable = 0;
  let saveFailed = false;

  for (const [index, song] of songs.entries()) {
    if (isCancelled()) return;
    // Edited dates (including dates already stored with the card) are never replaced.
    if (!song.primaryArtist || !song.title || song.dateEdited) continue;
    const spotifyDate = song.releaseDate;
    const date = await lookupOriginalDate(song, isCancelled);
    if (date === undefined || isCancelled()) return;
    if (date === null) unavailable += 1;
    checked += 1;
    if (date && !song.dateEdited && song.releaseDate === spotifyDate) {
      song.releaseDate = formatReleaseDate(date);
      const saved = await saveCard(song);
      if (isCancelled()) return;
      if (saved) updated += 1;
      else saveFailed = true;
      showDate(index, song.releaseDate);
      renderDataViews();
      if (!listHasFocus()) renderSongRows();
    }
    if (checked % PROGRESS_EVERY === 0 || index === songs.length - 1) {
      say(`Checking original release dates… ${checked}/${songs.length}`);
    }
  }
  if (saveFailed) return;
  if (updated && unavailable) {
    say(`Updated ${updated} original release ${updated === 1 ? 'date' : 'dates'} with MusicBrainz metadata; ${unavailable} lookup${unavailable === 1 ? '' : 's'} unavailable.`);
  } else if (updated) {
    say(`Updated ${updated} original release ${updated === 1 ? 'date' : 'dates'} with MusicBrainz metadata.`);
  } else if (unavailable) {
    say(`MusicBrainz was unavailable for ${unavailable} lookup${unavailable === 1 ? '' : 's'}; Spotify album dates remain as fallback.`);
  } else {
    say('No exact MusicBrainz matches found; Spotify dates are used as fallback.');
  }
  if (!listHasFocus()) renderSongRows();
  savePlaylistState();
}
