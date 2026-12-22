// The playlists imported in this browser: { version: 1, playlists: [{ id, name, state }] }.
// The create page saves them, the landing page lists them and Fix card on the play page edits single songs.
// Reads and writes localStorage directly: a copy in memory would bring back what another tab removed.

import { localStore } from './storage.js';

export const LIBRARY_KEY = 'chrono.playlistLibrary';
export const SESSION_KEY_PREFIX = 'chrono_session_';
// Tells open create pages which playlists an import has just written: { at, ids }.
export const LAST_IMPORT_KEY = 'chrono.lastImport';
// One playlist without a Spotify ID, from versions before the library.
export const LEGACY_PLAYLIST_KEY = 'chrono.createPlaylistState';
const VERSION = 1;

const isUsable = entry => typeof entry?.id === 'string' && typeof entry.name === 'string' &&
  Boolean(entry.state) && typeof entry.state === 'object';

// The whole library, including entries that cannot be used: they must survive writing.
// Throws when storage is blocked or the library is unreadable.
export function readLibrary() {
  const library = JSON.parse(localStorage.getItem(LIBRARY_KEY)) ?? { version: VERSION, playlists: [] };
  if (library.version !== VERSION || !Array.isArray(library.playlists)) {
    throw new Error('The saved playlist library has an unknown format.');
  }
  return library;
}

const writeLibrary = library => localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));

// Usable entries in the order they were added. Throws when storage is blocked or the library is unreadable.
export const readPlaylists = () => readLibrary().playlists.filter(isUsable);

export function findPlaylist(id) {
  try {
    return readPlaylists().find(entry => entry.id === id) ?? null;
  } catch {
    return null;
  }
}

// Adds the playlist or replaces it in its place. Throws when it cannot be saved.
export function savePlaylist({ id, name, state }) {
  const library = readLibrary();
  const index = library.playlists.findIndex(entry => entry?.id === id);
  library.playlists.splice(index < 0 ? library.playlists.length : index, 1, { id, name, state });
  writeLibrary(library);
}

// Also removes the edit secret of its cards. Throws when it cannot be saved.
export function removePlaylist(id) {
  const library = readLibrary();
  library.playlists = library.playlists.filter(entry => entry?.id !== id);
  writeLibrary(library);
  localStore.remove(SESSION_KEY_PREFIX + id);
}

// ---------- Edit secret ----------

// Playlists without a Spotify ID use their name instead.
export const nameKey = name => name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-');

export const storedSessionId = playlistKey => localStore.get(SESSION_KEY_PREFIX + playlistKey);

// The session ID of a playlist proves that its cards were created in this browser. Never log it.
// known: the ID in the saved playlist, which wins over the stored one. Created on first use.
export function playlistSessionId(playlistKey, known = null) {
  const stored = storedSessionId(playlistKey);
  const sessionId = known || stored || crypto.randomUUID();
  if (!stored) localStore.set(SESSION_KEY_PREFIX + playlistKey, sessionId);
  return sessionId;
}

// ---------- Single cards, for Fix card ----------

function findSong(library, cardId) {
  for (const { id, state } of library.playlists.filter(isUsable)) {
    const song = Array.isArray(state.songs) && state.songs.find(item => item?.id === cardId);
    // Older saved playlists do not contain their session ID.
    if (song) return { song, sessionId: song.sessionId || state.sessionId || storedSessionId(id) };
  }
  return null;
}

// The saved song of a card as { song, sessionId }, or null when the card is not from this browser.
export function findSavedCard(cardId) {
  try {
    return findSong(readLibrary(), cardId);
  } catch {
    return null;
  }
}

// Runs change(song) on the saved song of a card and saves the library. Throws when it cannot be saved.
export function updateSavedCard(cardId, change) {
  const library = readLibrary();
  const found = findSong(library, cardId);
  if (!found) return;
  change(found.song);
  writeLibrary(library);
}
