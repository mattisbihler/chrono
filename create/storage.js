// Saves the active playlist (songs, edits and page settings) in localStorage.
// The landing page reads the same library to list imported playlists.

import { selectedCardDataTypes } from './card-data.js';
import { $, say, state, t } from './state.js';

const LEGACY_PLAYLIST_KEY = 'chrono.createPlaylistState';
const PLAYLIST_LIBRARY_KEY = 'chrono.playlistLibrary';
const SAVE_DELAY = 250;

let saveTimer = 0;
const readLastImport = () => {
  try {
    return localStorage.getItem(window.chronoBackup.LAST_IMPORT_KEY);
  } catch {
    return null;
  }
};
// The last import when the open playlist was read.
let knownImport = readLastImport();

export function readPlaylistLibrary() {
  const stored = localStorage.getItem(PLAYLIST_LIBRARY_KEY);
  if (!stored) return { version: 1, playlists: [] };
  const library = JSON.parse(stored);
  if (library?.version !== 1 || !Array.isArray(library.playlists) ||
      !library.playlists.every(playlist =>
        playlist && typeof playlist.id === 'string' &&
        typeof playlist.name === 'string' && playlist.state &&
        typeof playlist.state === 'object')) {
    throw new Error(t('create.libraryInvalid'));
  }
  return library;
}

// State saved before playlists had IDs. Only read when no playlist was requested.
export function readLegacyPlaylistState() {
  try {
    const stored = localStorage.getItem(LEGACY_PLAYLIST_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

export function isValidSavedState(saved) {
  const validSong = song => song && typeof song.url === 'string' &&
    typeof song.title === 'string' && typeof song.artist === 'string' &&
    typeof song.primaryArtist === 'string' && typeof song.releaseDate === 'string' &&
    typeof song.dateEdited === 'boolean' && typeof song.selected === 'boolean';
  return saved?.version === 1 && Array.isArray(saved.songs) &&
    saved.songs.length > 0 && saved.songs.every(validSong);
}

// True when the open playlist was imported (in the play settings) while this page was open.
// The page then shows the old version and must not save it over the imported one.
export function replacedByImport() {
  const lastImport = readLastImport();
  return lastImport !== knownImport && Boolean(JSON.parse(lastImport)?.ids.includes(state.playlist.id));
}

// Call this when another playlist becomes active: it is newer than all imports so far.
export function markImportsSeen() {
  knownImport = readLastImport();
}

// The open playlist as a library entry, for the export. A playlist from before playlists had IDs gets fallbackId.
export function currentPlaylistEntry(fallbackId) {
  return JSON.parse(JSON.stringify({
    id: state.playlist.id || fallbackId, name: state.playlist.name, state: serializeState()
  }));
}

function serializeState() {
  const { songs, playlist, settings, filters, aiPrompt } = state;
  const { 'release-date': yearFilter = null, ...dataFilters } = filters;
  return {
    version: 1,
    playlistId: playlist.id,
    sessionId: playlist.sessionId,
    playlistName: playlist.name,
    playlistUrl: playlist.url,
    songs,
    settings: {
      ...settings,
      selectedYearFilter: yearFilter,
      selectedDataFilters: dataFilters,
      distributionTypeId: state.distributionTypeId,
      songSearch: $('song-search').value,
      customDataTypes: state.customTypes,
      savedCardData: state.savedCardData,
      customDataUnsaved: state.customDataUnsaved,
      cardDataTypes: selectedCardDataTypes().map(type => type.id),
      aiBatchSize: $('ai-batch-size').value,
      aiBatch: $('ai-batch').value,
      aiResponse: $('ai-years').value,
      aiResponseVisible: !$('ai-response').hidden,
      aiPromptState: aiPrompt && {
        selectedTypeIds: aiPrompt.selectedTypes.map(type => type.id),
        yearOnly: aiPrompt.yearOnly,
        songIndices: aiPrompt.songIndices
      }
    }
  };
}

export function savePlaylistState() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (!state.songs.length) return;
  try {
    if (replacedByImport()) return;
    const saved = serializeState();
    if (!state.playlist.id) {
      localStorage.setItem(LEGACY_PLAYLIST_KEY, JSON.stringify(saved));
      return;
    }
    const playlists = readPlaylistLibrary().playlists.filter(item => item.id !== state.playlist.id);
    playlists.push({ id: state.playlist.id, name: state.playlist.name, state: saved });
    localStorage.setItem(PLAYLIST_LIBRARY_KEY, JSON.stringify({ version: 1, playlists }));
    localStorage.removeItem(LEGACY_PLAYLIST_KEY);
  } catch (error) {
    console.error('Could not save the playlist state.', error);
    say(t('create.saveFailed'));
  }
}

// Coalesces saves while typing; pagehide saves right away.
export function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(savePlaylistState, SAVE_DELAY);
}
