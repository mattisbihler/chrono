// Supabase persistence of song cards (window.chronoSupabase from js/supabase.js).

import { defaultCardColor, normalizedCardColor } from './card-data.js';
import { scheduleCardPreview } from './card-preview.js';
import { formatDuration, nullableNumber, nullableText, parseDuration } from './format.js';
import { cardUrl, say, state, t } from './state.js';
import { savePlaylistState } from './storage.js';

const CARD_COLUMNS = 'id, spotify_id, title, artists, playlist, show_single_artist, is_black_and_white, ' +
  'card_color, release_date, song_length, shazam_searches, spotify_streams, units_sold, ' +
  'peak_chart_position, song_word_count, estimated_earnings';
const CARD_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const DUPLICATE_KEY = '23505';

// Session IDs prove card ownership. They survive in memory if localStorage is unavailable.
const memorySessionIds = new Map();
let saveQueue = Promise.resolve();

function database() {
  if (!window.chronoSupabase) {
    throw new Error(t('db.noSupabase'));
  }
  return window.chronoSupabase;
}

function describeError(error) {
  const details = [error.code, error.hint ? `hint: ${error.hint}` : ''].filter(Boolean).join(', ');
  return `${error.message}${details ? ` (${details})` : ''}`;
}

// Stores the session ID for a playlist key unless one is stored already.
export function rememberSessionId(playlistKey, sessionId) {
  const key = `chrono_session_${playlistKey}`;
  if (!memorySessionIds.has(key)) memorySessionIds.set(key, sessionId);
  try {
    if (!localStorage.getItem(key)) localStorage.setItem(key, sessionId);
  } catch {}
}

// The stored session ID for a playlist key, created on first use.
export function playlistSessionId(playlistKey) {
  const key = `chrono_session_${playlistKey}`;
  let sessionId = memorySessionIds.get(key);
  try {
    sessionId ||= localStorage.getItem(key);
  } catch {}
  sessionId ||= crypto.randomUUID();
  memorySessionIds.set(key, sessionId);
  try {
    localStorage.setItem(key, sessionId);
  } catch {}
  return sessionId;
}

function newCardId(usedIds) {
  let id;
  do {
    id = [...crypto.getRandomValues(new Uint8Array(10))]
      .map(byte => CARD_ID_ALPHABET[byte % CARD_ID_ALPHABET.length])
      .join('');
  } while (usedIds.has(id));
  usedIds.add(id);
  return id;
}

function songFromCardRow(row, selected) {
  if (!Array.isArray(row.artists) || !row.artists.every(artist => typeof artist === 'string')) {
    throw new Error(t('db.invalidArtists', { id: row.id }));
  }
  const artists = row.artists.slice();
  return {
    id: row.id,
    spotifyId: row.spotify_id,
    url: cardUrl(row.id),
    title: row.title,
    artists,
    artist: artists.join(', '),
    primaryArtist: artists[0] || '',
    isrc: '',
    durationMs: parseDuration(row.song_length),
    releaseDate: row.release_date || '',
    dateEdited: true,
    shazamTags: nullableNumber(row.shazam_searches, true),
    spotifyStreams: nullableNumber(row.spotify_streams, true),
    unitsSold: nullableNumber(row.units_sold, true),
    peakChartPosition: nullableNumber(row.peak_chart_position, true),
    wordCount: nullableNumber(row.song_word_count, true),
    estimatedEarningsUsd: nullableNumber(row.estimated_earnings),
    cardColor: normalizedCardColor(row.card_color),
    showSingleArtist: row.show_single_artist === true,
    isBlackAndWhite: row.is_black_and_white === true,
    sessionId: row.session_id,
    playlist: row.playlist,
    selected
  };
}

function cardRowFromSong(song, { id = song.id, sessionId = song.sessionId, playlistName }) {
  const artists = Array.isArray(song.artists)
    ? song.artists.filter(artist => typeof artist === 'string').map(artist => artist.trim()).filter(Boolean)
    : [];
  return {
    id,
    spotify_id: song.spotifyId,
    title: String(song.title || '').trim(),
    artists,
    playlist: playlistName,
    card_color: normalizedCardColor(song.cardColor),
    show_single_artist: song.showSingleArtist === true,
    is_black_and_white: song.isBlackAndWhite === true,
    release_date: nullableText(song.releaseDate),
    song_length: nullableText(formatDuration(song.durationMs)),
    shazam_searches: nullableNumber(song.shazamTags, true),
    spotify_streams: nullableNumber(song.spotifyStreams, true),
    units_sold: nullableNumber(song.unitsSold, true),
    peak_chart_position: nullableNumber(song.peakChartPosition, true),
    song_word_count: nullableNumber(song.wordCount, true),
    estimated_earnings: nullableNumber(song.estimatedEarningsUsd),
    session_id: sessionId
  };
}

// Replaces the song's card fields with a database row.
// keepLocal keeps data that only exists in this browser (ISRC, edit flag, exact length, sources).
function applyCardRow(song, row, sessionId, { keepLocal = false } = {}) {
  const local = keepLocal
    ? {
        isrc: song.isrc || '',
        dateEdited: song.dateEdited === true,
        durationMs: song.durationMs ?? parseDuration(row.song_length),
        ...(song.dataSources ? { dataSources: song.dataSources } : {})
      }
    : {};
  Object.assign(song, songFromCardRow(row, song.selected), local, { sessionId });
}

async function insertNewCards(db, rows, entries, sessionId) {
  if (!rows.length) return;
  const usedIds = new Set(rows.map(row => row.id));
  let inserted;
  for (;;) {
    const { data, error } = await db.from('cards').insert(rows).select(CARD_COLUMNS);
    if (!error) {
      inserted = new Map((data || []).map(row => [row.id, row]));
      break;
    }
    if (error.code !== DUPLICATE_KEY) {
      throw new Error(t('db.insertFailed', { details: describeError(error) }));
    }
    // A card ID is taken: draw new IDs for the whole batch and retry.
    const replacements = new Map(rows.map(row => [row.id, newCardId(usedIds)]));
    rows.forEach(row => { row.id = replacements.get(row.id); });
    entries.forEach(entry => { entry.id = replacements.get(entry.id); });
  }
  entries.forEach(({ song, id }) => {
    const row = inserted.get(id);
    if (!row) throw new Error(t('db.missingInserted'));
    applyCardRow(song, row, sessionId, { keepLocal: true });
  });
}

// Links each song to its card: reuses the earliest card of this session with the
// same Spotify track and creates cards for the rest.
export async function persistSongs(songs, { sessionId, playlistName }) {
  const db = database();
  const { data: ownedRows, error } = await db.rpc('get_cards_for_session', { p_session_id: sessionId });
  if (error) {
    throw new Error(t('db.ownershipFailed', { details: describeError(error) }));
  }
  const rowsByAge = [...(ownedRows || [])].sort((a, b) => {
    const aTime = Date.parse(a.created_at);
    const bTime = Date.parse(b.created_at);
    if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) return aTime - bTime;
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
  const earliestBySpotifyId = new Map();
  rowsByAge.forEach(row => {
    if (row.spotify_id && !earliestBySpotifyId.has(row.spotify_id)) earliestBySpotifyId.set(row.spotify_id, row);
  });

  const usedIds = new Set(rowsByAge.map(row => row.id));
  const rowsToInsert = [];
  const entries = [];
  songs.forEach((song, index) => {
    const existing = earliestBySpotifyId.get(song.spotifyId);
    if (existing) {
      applyCardRow(song, existing, sessionId);
      return;
    }
    const id = newCardId(usedIds);
    rowsToInsert.push(cardRowFromSong({
      ...song,
      cardColor: song.cardColor || defaultCardColor(index),
      showSingleArtist: typeof song.showSingleArtist === 'boolean' ? song.showSingleArtist : state.settings.singleArtist,
      isBlackAndWhite: typeof song.isBlackAndWhite === 'boolean' ? song.isBlackAndWhite : state.settings.monochrome
    }, { id, sessionId, playlistName }));
    entries.push({ song, id });
  });
  await insertNewCards(db, rowsToInsert, entries, sessionId);
}

// Runs a task after the pending card saves; later saves wait for it.
function enqueue(task) {
  const result = saveQueue.then(task);
  saveQueue = result.catch(() => {});
  return result;
}

// Resolves when every card save started so far is done.
export const savesSettled = () => saveQueue;

// persistSongs for songs that are already in the list and may be edited meanwhile.
// An edited song only gets its card; its edit is saved by the save that waits behind this one.
export function linkCards(songs, options) {
  return enqueue(async () => {
    const snapshot = song => JSON.stringify({ ...song, selected: true });
    const before = songs.map(snapshot);
    const copies = songs.map(song => ({ ...song }));
    await persistSongs(copies, options);
    songs.forEach((song, index) => {
      const { selected, ...linked } = copies[index];
      const { id, url, sessionId } = linked;
      Object.assign(song, snapshot(song) === before[index] ? linked : { id, url, sessionId });
    });
  });
}

async function saveCardNow(song) {
  const db = database();
  const { sessionId, name: playlistName } = state.playlist;
  const row = cardRowFromSong(song, { playlistName });
  if (!row.title) throw new Error(t('db.titleEmpty'));

  if (song.id && song.sessionId && song.sessionId === sessionId) {
    const { data, error } = await db.rpc('update_card_if_owner', {
      p_id: song.id,
      p_session_id: sessionId,
      p_title: row.title,
      p_artists: row.artists,
      p_card_color: row.card_color,
      p_show_single_artist: row.show_single_artist,
      p_is_black_and_white: row.is_black_and_white,
      p_release_date: row.release_date,
      p_song_length: row.song_length,
      p_shazam_searches: row.shazam_searches,
      p_spotify_streams: row.spotify_streams,
      p_units_sold: row.units_sold,
      p_peak_chart_position: row.peak_chart_position,
      p_song_word_count: row.song_word_count,
      p_estimated_earnings: row.estimated_earnings
    });
    if (error) throw new Error(t('db.updateFailed', { details: error.message }));
    if (data === true) {
      song.artists = row.artists;
      song.artist = row.artists.join(', ');
      song.primaryArtist = row.artists[0] || '';
      savePlaylistState();
      return;
    }
    if (data !== false) throw new Error(t('db.invalidOwnership'));
  }

  // Not this session's card (or not saved yet): save the edit as a new card owned by this session.
  const copiedRow = cardRowFromSong(song, { id: newCardId(new Set()), sessionId, playlistName });
  const { data: inserted, error } = await db.from('cards').insert(copiedRow).select(CARD_COLUMNS).single();
  if (error) throw new Error(t('db.copyFailed', { details: error.message }));
  applyCardRow(song, inserted, sessionId, { keepLocal: true });
  savePlaylistState();
  scheduleCardPreview();
}

// Saves card edits one at a time. Resolves to false (after showing the error) on failure.
// report shows the error next to the control that caused the save.
export function saveCard(song, report = say) {
  return enqueue(() => saveCardNow(song)).then(() => true, error => {
    console.error('Could not save the card edit.', error);
    report(t('common.error', { message: error.message }));
    return false;
  });
}
