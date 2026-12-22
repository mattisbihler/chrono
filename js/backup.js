// Export files of saved playlists and play settings, shared by the create and play pages: their format,
// the check of every playlist, and saving the file. Reading files is in play/backup-import.js.
//
// A file is JSON: { app: "chrono", kind, version, exportedAt, playlists: [{ id, name, state }], settings? }.
// kind is "backup" (all playlists and the settings) or "playlist" (one playlist, no settings).
// state is what create/saved-playlist.js saves, and holds the session ID, the secret that allows editing
// the playlist's cards. Only the fields listed here are ever written or read, so Spotify tokens cannot get
// into a file, and unknown data in a file cannot get into the browser.

import { CUSTOM_DATA_LIMITS, MAX_CUSTOM_TYPES, readCustomData } from './card-fields.js';
import { downloadFile } from './dom.js';
import { spotifyPlaylistId } from './format.js';
import { nameKey, storedSessionId } from './library.js';

export const APP = 'chrono';
export const VERSION = 1;

const PLAYLIST_ID = /^[A-Za-z0-9-]{1,300}$/;
const SESSION_ID = /^[A-Za-z0-9-]{8,100}$/;
const CARD_ID = /^[A-Za-z0-9]{10}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]{1,64}$/;
const CARD_COLOR = /^#[\da-f]{6}$/i;
const CUSTOM_KEY = /^custom-[a-z0-9]{1,32}$/;
const DATAPOINT_ID = /^[a-z0-9-]{1,40}$/;
const SOURCE_FIELD = /^[a-z_]{1,40}$/;

// code: the end of a translation key (backup.error.<code>).
export class BackupError extends Error {
  constructor(code, cause) {
    super(`Import or export failed: ${code}`, { cause });
    this.name = 'BackupError';
    this.code = code;
  }
}

// ---------- Reading single values ----------

export const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const readText = value => (typeof value === 'string' ? value : '');
export const readCount = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
export const readTexts = value => (Array.isArray(value) ? value.filter(item => typeof item === 'string') : []);
const matching = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : '');

export function assertValid(condition) {
  if (!condition) throw new BackupError('invalid');
}

// An ID that may be missing, but must not have another format.
function optionalId(value, pattern) {
  if (value === undefined || value === null || value === '') return null;
  assertValid(matching(value, pattern));
  return value;
}
export const readPlaylistId = value => optionalId(value, PLAYLIST_ID);
export const readCardId = value => optionalId(value, CARD_ID);
export const readSpotifyId = value => optionalId(value, SPOTIFY_ID);
export const readCardColor = value => matching(value, CARD_COLOR);
export const readDatapointId = value => matching(value, DATAPOINT_ID);

// The entries of an object whose key and value pass, sorted by key.
const pickEntries = (value, accepts) => Object.fromEntries((isObject(value) ? Object.entries(value) : [])
  .filter(([key, item]) => accepts(key, item)).sort(([a], [b]) => (a < b ? -1 : 1)));

// ---------- Playlists ----------

function readCustomValues(values) {
  const known = pickEntries(values, (key, value) => CUSTOM_KEY.test(key) && typeof value === 'string' && value);
  return Object.fromEntries(Object.entries(known)
    .map(([key, value]) => [key, Array.from(value).slice(0, CUSTOM_DATA_LIMITS.value).join('')]));
}

// The required fields are those of isValidSavedPlaylist() in create/saved-playlist.js: a playlist without
// them could not be opened. Other fields fall back to "no value".
function readSong(song) {
  assertValid(isObject(song) &&
    ['url', 'title', 'artist', 'primaryArtist', 'releaseDate'].every(field => typeof song[field] === 'string') &&
    typeof song.dateEdited === 'boolean' && typeof song.selected === 'boolean');
  const sources = pickEntries(song.dataSources, (key, value) => SOURCE_FIELD.test(key) && typeof value === 'string');
  return {
    id: readCardId(song.id),
    spotifyId: readSpotifyId(song.spotifyId),
    // Opening the playlist writes the card link again for songs with a card ID.
    url: /^https?:\/\//i.test(song.url) ? song.url : '',
    title: song.title,
    ...(Array.isArray(song.artists) ? { artists: readTexts(song.artists) } : {}),
    artist: song.artist,
    primaryArtist: song.primaryArtist,
    isrc: readText(song.isrc),
    durationMs: readCount(song.durationMs),
    releaseDate: song.releaseDate,
    dateEdited: song.dateEdited,
    shazamTags: readCount(song.shazamTags),
    spotifyStreams: readCount(song.spotifyStreams),
    unitsSold: readCount(song.unitsSold),
    peakChartPosition: readCount(song.peakChartPosition),
    wordCount: readCount(song.wordCount),
    estimatedEarningsUsd: readCount(song.estimatedEarningsUsd),
    customData: readCustomValues(song.customData),
    ...(Object.keys(sources).length ? { dataSources: sources } : {}),
    cardColor: readCardColor(song.cardColor),
    ...(typeof song.showSingleArtist === 'boolean' ? { showSingleArtist: song.showSingleArtist } : {}),
    ...(typeof song.isBlackAndWhite === 'boolean' ? { isBlackAndWhite: song.isBlackAndWhite } : {}),
    sessionId: optionalId(song.sessionId, SESSION_ID),
    playlist: readText(song.playlist),
    selected: song.selected
    // Not `unsaved`: opening an old file would overwrite newer cards in the database.
  };
}

function readAiPrompt(prompt) {
  if (!isObject(prompt) || !Array.isArray(prompt.songIndices)) return null;
  return {
    selectedTypeIds: readTexts(prompt.selectedTypeIds).filter(readDatapointId),
    yearOnly: prompt.yearOnly !== false,
    songIndices: prompt.songIndices.filter(index => Number.isInteger(index) && index >= 0)
  };
}

// The search and the filters are left out: whoever opens the file should see all songs.
function readCardSettings(settings) {
  const saved = isObject(settings) ? settings : {};
  return {
    monochrome: saved.monochrome === true,
    duplex: saved.duplex === true,
    singleArtist: saved.singleArtist === true,
    cardSpacing: saved.cardSpacing === true,
    yearOnly: saved.yearOnly !== false,
    coverCard: saved.coverCard === true,
    customDataTypes: readCustomData(saved.customDataTypes)
      .slice(0, MAX_CUSTOM_TYPES)
      .map(({ key, name, icon }) => ({ key, name, icon })),
    cardDataTypes: Array.isArray(saved.cardDataTypes)
      ? readTexts(saved.cardDataTypes).filter(readDatapointId)
      : ['release-date']
  };
}

// Parts of the page state that are kept but do not make two versions of a playlist different.
function readPageState(settings) {
  const saved = isObject(settings) ? settings : {};
  return {
    distributionTypeId: readDatapointId(saved.distributionTypeId) || 'release-date',
    savedCardData: typeof saved.savedCardData === 'string' ? saved.savedCardData : null,
    customDataUnsaved: saved.customDataUnsaved === true,
    aiBatchSize: readText(saved.aiBatchSize),
    aiBatch: readText(saved.aiBatch),
    aiResponse: readText(saved.aiResponse),
    aiResponseVisible: saved.aiResponseVisible === true,
    aiPromptState: readAiPrompt(saved.aiPromptState)
  };
}

// A library entry with known fields only. Throws a BackupError when it could not be opened.
export function readPlaylist(entry) {
  assertValid(isObject(entry) && matching(entry.id, PLAYLIST_ID) && typeof entry.name === 'string');
  const { state } = entry;
  assertValid(isObject(state) && state.version === 1 && Array.isArray(state.songs) && state.songs.length > 0);
  return {
    id: entry.id,
    name: entry.name,
    state: {
      version: 1,
      playlistId: entry.id,
      sessionId: optionalId(state.sessionId, SESSION_ID),
      playlistName: entry.name,
      playlistUrl: /^https:\/\/open\.spotify\.com\//.test(state.playlistUrl) ? state.playlistUrl : '',
      songs: state.songs.map(readSong),
      settings: { ...readCardSettings(state.settings), ...readPageState(state.settings) }
    }
  };
}

export function readPlaylistOrNull(entry) {
  try {
    return readPlaylist(entry);
  } catch (error) {
    if (error instanceof BackupError) return null;
    throw error;
  }
}

// Text that is equal for two versions of a playlist with the same content.
export const contentOf = ({ name, state }) => JSON.stringify([
  name, state.sessionId, state.songs, readCardSettings(state.settings)
]);

// ---------- Files ----------

// A saved state as a library entry. Playlists from before the library have no ID, so they get one.
export function entryFromState(state) {
  const name = readText(state.playlistName);
  const id = state.playlistId || spotifyPlaylistId(state.playlistUrl) || nameKey(name) || 'playlist';
  return { id, name, state: { ...state, sessionId: state.sessionId || storedSessionId(nameKey(name)) } };
}

// Splits library entries into { playlists, skipped }: skipped is the number that cannot be exported.
export function collectPlaylists(entries) {
  const playlists = entries.map(readPlaylistOrNull).filter(Boolean);
  // Older saved playlists do not contain their session ID.
  playlists.forEach(({ id, state }) => { state.sessionId ||= matching(storedSessionId(id), SESSION_ID) || null; });
  return { playlists, skipped: entries.length - playlists.length };
}

// settings: null for a file with a single playlist, otherwise from usableSettings() in play/backup-import.js.
export function createFile({ playlists, settings = null, date = new Date() }) {
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
  // Letters and digits of any language; everything else could be a problem in a file name.
  const slug = settings ? '' : Array.from(playlists[0].name.normalize('NFC').toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')).slice(0, 60).join('').replace(/^-+|-+$/g, '');
  const name = settings ? `chrono-backup-${day}.json` : `chrono-${slug || 'playlist'}.json`;
  const content = {
    app: APP,
    kind: settings ? 'backup' : 'playlist',
    version: VERSION,
    exportedAt: date.toISOString(),
    playlists,
    ...(settings ? { settings } : {})
  };
  return new File([JSON.stringify(content)], name, { type: 'application/json' });
}

// Opens the share sheet on phones and tablets that can share the file, otherwise downloads it.
// Resolves to false when the user closed the share sheet.
export async function saveFile(file) {
  if (window.matchMedia('(pointer: coarse)').matches && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (error) {
      if (error.name === 'AbortError') return false;
      console.error('Could not share the file, downloading it instead.', error);
    }
  }
  downloadFile(file);
  return true;
}
