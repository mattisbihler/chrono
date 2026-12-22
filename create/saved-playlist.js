// Saves the playlist on screen in this browser and reads it back. The format must stay compatible:
// playlists saved years ago still have to open, and js/library.js and the landing page read it too.

import { entryFromState } from '../js/backup.js';
import { CARD_FIELDS, defaultCardColor, MAX_CARD_DATA, MAX_CUSTOM_TYPES, readCustomData } from '../js/card-fields.js';
import { splitArtists, spotifyTrackId } from '../js/format.js';
import { t } from '../js/i18n.js';
import {
  LAST_IMPORT_KEY, LEGACY_PLAYLIST_KEY, nameKey, playlistSessionId, readPlaylists, savePlaylist
} from '../js/library.js';
import { localStore } from '../js/storage.js';
import { say } from './messages.js';
import { allFields, DEFAULT_SETTINGS, selectedFields, state } from './state.js';

const SAVE_DELAY_MS = 250;
const BATCH_SIZES = ['all', '5', '10', '20', '50'];

let saveTimer = 0;
let isListed = false; // the playlist was saved in the library by this page
let knownImport = null; // the last import at that time
let isStopped = false;

export const readLegacyPlaylist = () => localStore.getJson(LEGACY_PLAYLIST_KEY);

// ---------- Changes in other tabs ----------

// True when the open playlist was imported from a file (in the play settings) since this page saved it.
export const wasImportedElsewhere = () => isListed && localStore.get(LAST_IMPORT_KEY) !== knownImport &&
  Boolean(localStore.getJson(LAST_IMPORT_KEY)?.ids?.includes(state.playlist.id));

const wasRemovedElsewhere = () => isListed && !readPlaylists().some(({ id }) => id === state.playlist.id);

// ---------- Saving ----------

function serialize() {
  const { playlist, songs, settings, ai } = state;
  const { 'release-date': selectedYearFilter = null, ...selectedDataFilters } = state.filters;
  return {
    version: 1,
    playlistId: playlist.id,
    sessionId: playlist.sessionId,
    playlistName: playlist.name,
    playlistUrl: playlist.url,
    songs,
    settings: {
      ...settings,
      selectedYearFilter,
      selectedDataFilters,
      distributionTypeId: state.distributionTypeId,
      songSearch: state.songSearch,
      customDataTypes: state.customTypes,
      savedCardData: state.savedCardData,
      customDataUnsaved: state.customDataUnsaved,
      cardDataTypes: selectedFields().map(field => field.id),
      aiBatchSize: ai.batchSize,
      aiBatch: String(ai.batch),
      aiResponse: ai.response,
      aiResponseVisible: ai.responseVisible,
      aiPromptState: ai.prompt
    }
  };
}

// The playlist on screen as an entry of the library, for the export.
export const currentEntry = () => entryFromState(serialize());

// Returns false (after telling the user) when the playlist is only kept in memory.
export function savePlaylistNow() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  const { id, name } = state.playlist;
  if (!state.songs.length || isStopped) return true;
  try {
    if (id) {
      // Saving the version on screen would bring back what the user removed or replaced in another tab.
      if (wasImportedElsewhere() || wasRemovedElsewhere()) return true;
      savePlaylist({ id, name, state: serialize() });
      if (!isListed) knownImport = localStore.get(LAST_IMPORT_KEY);
      isListed = true;
      localStore.remove(LEGACY_PLAYLIST_KEY);
    } else if (!localStore.setJson(LEGACY_PLAYLIST_KEY, serialize())) {
      throw new Error('The browser storage is blocked or full.');
    }
    return true;
  } catch (error) {
    console.error('Could not save the playlist in this browser.', error);
    say(t('create.saveFailed'));
    return false;
  }
}

// Combines the saves of quick changes. app.js saves right away when the page is left.
export function scheduleSave() {
  saveTimer ||= setTimeout(savePlaylistNow, SAVE_DELAY_MS);
}

// For a page that is about to be loaded again, because the saved playlist may be newer than the state.
export function stopSaving() {
  isStopped = true;
}

// ---------- Restoring ----------

export function isValidSavedPlaylist(saved) {
  const isValidSong = song => ['url', 'title', 'artist', 'primaryArtist', 'releaseDate'].every(key => typeof song?.[key] === 'string') &&
    typeof song.dateEdited === 'boolean' && typeof song.selected === 'boolean';
  return saved?.version === 1 && Array.isArray(saved.songs) && saved.songs.length > 0 && saved.songs.every(isValidSong);
}

const readText = value => (typeof value === 'string' ? value : '');
const readTexts = values => Object.entries(values && typeof values === 'object' ? values : {})
  .filter(([, value]) => typeof value === 'string' && value);

// Sets the user's datapoints and the shown ones: at least one, at most as many as fit.
export function setCardData(customTypes, selectedIds) {
  state.customTypes = readCustomData(customTypes).slice(0, MAX_CUSTOM_TYPES).map(({ key, name, icon }) => ({ key, name, icon }));
  state.selectedIds = allFields().map(field => field.id).filter(id => selectedIds.includes(id)).slice(0, MAX_CARD_DATA);
  if (!state.selectedIds.length) state.selectedIds = ['release-date'];
}

function readPrompt(prompt, songCount) {
  const isValid = Array.isArray(prompt?.selectedTypeIds) && Array.isArray(prompt.songIndices) &&
    prompt.songIndices.every(index => Number.isInteger(index) && index >= 0 && index < songCount);
  if (!isValid) return null;
  const isResearchable = id => CARD_FIELDS.some(field => field.id === id && field.aiKey);
  return {
    selectedTypeIds: prompt.selectedTypeIds.filter(isResearchable),
    yearOnly: prompt.yearOnly !== false,
    songIndices: prompt.songIndices
  };
}

// Fills in what songs saved by older versions do not have.
function upgradeSong({ peakChartName, ...song }, index) {
  return {
    ...song,
    spotifyId: song.spotifyId || spotifyTrackId(song.url) || '',
    artists: Array.isArray(song.artists) ? song.artists.filter(artist => typeof artist === 'string') : splitArtists(song.artist),
    customData: Object.fromEntries(readTexts(song.customData)),
    cardColor: song.cardColor || defaultCardColor(index),
    showSingleArtist: song.showSingleArtist ?? state.settings.singleArtist,
    isBlackAndWhite: song.isBlackAndWhite ?? state.settings.monochrome
  };
}

// Replaces the state with a saved playlist.
export function restorePlaylist(saved) {
  const settings = saved.settings ?? {};
  const id = readText(saved.playlistId) || null;
  const name = readText(saved.playlistName);
  state.playlist = {
    id,
    name,
    sessionId: playlistSessionId(id || nameKey(name), readText(saved.sessionId) || null),
    url: readText(saved.playlistUrl)
  };
  state.settings = Object.fromEntries(Object.entries(DEFAULT_SETTINGS)
    .map(([key, value]) => [key, typeof settings[key] === 'boolean' ? settings[key] : value]));
  setCardData(settings.customDataTypes, Array.isArray(settings.cardDataTypes) ? settings.cardDataTypes : []);
  state.savedCardData = readText(settings.savedCardData) || null;
  state.customDataUnsaved = settings.customDataUnsaved === true;
  state.filters = Object.fromEntries(
    readTexts({ ...settings.selectedDataFilters, 'release-date': settings.selectedYearFilter })
      .filter(([fieldId]) => fieldId === 'release-date' || state.selectedIds.includes(fieldId))
  );
  state.songSearch = readText(settings.songSearch);
  state.distributionTypeId = readText(settings.distributionTypeId) || 'release-date';
  state.ai = {
    batchSize: BATCH_SIZES.includes(settings.aiBatchSize) ? settings.aiBatchSize : 'all',
    batch: Number(settings.aiBatch) || 0,
    prompt: readPrompt(settings.aiPromptState, saved.songs.length),
    response: readText(settings.aiResponse),
    responseVisible: settings.aiResponseVisible === true
  };
  state.songs = saved.songs.map(upgradeSong);
}
