// Imports export files: checks everything in a file, compares it with this browser and writes all of it or
// nothing. js/backup.js describes the format; play/backup.js has the buttons and questions.

import {
  APP, assertValid, BackupError, contentOf, isObject, readCardColor, readCardId, readCount, readDatapointId,
  readPlaylist, readPlaylistId, readPlaylistOrNull, readSpotifyId, readText, readTexts, VERSION
} from '../js/backup.js';
import { readCustomData } from '../js/card-fields.js';
import { isLanguage } from '../js/i18n.js';
import { LAST_IMPORT_KEY, LIBRARY_KEY, readLibrary, SESSION_KEY_PREFIX, storedSessionId } from '../js/library.js';
import { localStore } from '../js/storage.js';
import { isTarget, isValidGame, MAX_TEAMS } from './game-logic.js';
import { isClipLength, MAX_TEAM_NAME, SETTING_KEYS } from './saved-settings.js';

const MAX_FILE_BYTES = 20 * 1024 * 1024; // more than browsers store for one site

// ---------- Settings ----------

// Values of cards can be numbers or, on old cards, text.
const readCardNumber = value => (typeof value === 'string' ? value : readCount(value));

const readGameCard = card => ({
  id: readCardId(card.id),
  spotify_id: readSpotifyId(card.spotify_id) || '',
  title: readText(card.title),
  artists: readTexts(card.artists),
  playlist: readText(card.playlist),
  card_color: readCardColor(card.card_color),
  show_single_artist: card.show_single_artist === true,
  is_black_and_white: card.is_black_and_white === true,
  release_date: readText(card.release_date) || null,
  song_length: readText(card.song_length) || null,
  shazam_searches: readCardNumber(card.shazam_searches),
  spotify_streams: readCardNumber(card.spotify_streams),
  units_sold: readCardNumber(card.units_sold),
  peak_chart_position: readCardNumber(card.peak_chart_position),
  song_word_count: readCardNumber(card.song_word_count),
  estimated_earnings: readCardNumber(card.estimated_earnings),
  custom_data: readCustomData(card.custom_data),
  selected_data: Array.isArray(card.selected_data) ? readTexts(card.selected_data) : null,
  show_month: card.show_month === true
});

// Only an unfinished game.
function readGame(game) {
  assertValid(isValidGame(game) && !game.finished);
  const { version, typeId, cards, keys, teams, target, allSides, activeTeam, current, deck, revealed } = game;
  return {
    version,
    playlistId: readPlaylistId(game.playlistId),
    playlistName: readText(game.playlistName),
    typeId: readDatapointId(typeId),
    cards: cards.map(readGameCard),
    keys: keys.map(({ text, value, month }) => ({ text, value, month: Number.isInteger(month) ? month : null })),
    // slot: where the team left its timeline.
    teams: teams.map(({ name, timeline, slot }) => ({
      name, timeline: [...timeline], ...(Number.isInteger(slot) && slot >= 0 && slot <= timeline.length ? { slot } : {})
    })),
    target,
    allSides: allSides === true,
    activeTeam,
    current,
    deck: [...deck],
    revealed: revealed === true,
    finished: false
  };
}

const SETTING_READERS = {
  language(value) {
    assertValid(isLanguage(value));
    return value;
  },
  clipSeconds(value) {
    assertValid(value === 0 || isClipLength(value));
    return value;
  },
  flipToPlay(value) {
    assertValid(typeof value === 'boolean');
    return value;
  },
  gameOptions(value) {
    assertValid(isObject(value) && Array.isArray(value.names) && value.names.length <= MAX_TEAMS &&
      value.names.every(name => typeof name === 'string' && name.length <= MAX_TEAM_NAME) &&
      isTarget(value.target) && typeof value.allSides === 'boolean' &&
      Number.isInteger(value.teamCount) && value.teamCount >= 1 && value.teamCount <= MAX_TEAMS);
    return { names: [...value.names], target: value.target, allSides: value.allSides, teamCount: value.teamCount };
  },
  game: readGame
};

// Known settings that are present.
function readSettings(settings) {
  assertValid(isObject(settings));
  return Object.fromEntries(Object.entries(SETTING_READERS)
    .filter(([name]) => (settings[name] ?? null) !== null)
    .map(([name, read]) => [name, read(settings[name])]));
}

// For the export: leaves out settings that an import would refuse.
export function usableSettings(settings) {
  return Object.assign({}, ...Object.entries(settings).map(([name, value]) => {
    try {
      return readSettings({ [name]: value });
    } catch {
      return {};
    }
  }));
}

// ---------- Reading a file ----------

// The checked content of a file: { playlists, settings }. Throws a BackupError.
export function parse(fileText) {
  let content;
  try {
    content = JSON.parse(fileText);
  } catch {
    // Without the original error: its message can quote the file, and the console must not show session IDs.
    throw new BackupError('unreadable');
  }
  if (!isObject(content) || content.app !== APP) throw new BackupError('foreign');
  assertValid(Number.isInteger(content.version) && content.version >= 1);
  if (content.version > VERSION) throw new BackupError('newer');
  assertValid(['backup', 'playlist'].includes(content.kind) && Array.isArray(content.playlists));
  const playlists = content.playlists.map(readPlaylist);
  assertValid(new Set(playlists.map(({ id }) => id)).size === playlists.length);
  const settings = content.kind === 'backup' ? readSettings(content.settings ?? {}) : {};
  if (!playlists.length && !Object.keys(settings).length) throw new BackupError('empty');
  return { playlists, settings };
}

export async function readFile(file) {
  if (file.size > MAX_FILE_BYTES) throw new BackupError('tooLarge');
  let fileText;
  try {
    fileText = await file.text();
  } catch (error) {
    throw new BackupError('unreadable', error);
  }
  return parse(fileText);
}

// ---------- Comparing and writing ----------

// The entries of the library, including those that cannot be used. Throws a BackupError when it is damaged.
export function libraryEntries() {
  try {
    return readLibrary().playlists;
  } catch {
    // Without the original error, which can quote the library.
    throw new BackupError('library');
  }
}

// Compares a file with this browser: { added, identical, changed }, lists of playlists from the file.
// changed: [{ playlist, currentName, losesAccess }]; losesAccess: this browser holds another session ID,
// so after replacing the playlist it cannot edit its current cards any more.
export function compare({ playlists }) {
  const current = new Map(libraryEntries().map(entry => [entry?.id, entry]));
  const result = { added: [], identical: [], changed: [] };
  playlists.forEach(playlist => {
    const entry = current.get(playlist.id);
    if (!entry) {
      result.added.push(playlist);
      return;
    }
    const own = readPlaylistOrNull(entry);
    const sessionId = readText(entry.state?.sessionId) || storedSessionId(playlist.id);
    if (own) own.state.sessionId = sessionId || null;
    if (own && contentOf(own) === contentOf(playlist)) result.identical.push(playlist);
    else {
      result.changed.push({
        playlist,
        currentName: readText(entry.name) || playlist.name,
        losesAccess: Boolean(sessionId) && sessionId !== playlist.state.sessionId
      });
    }
  });
  return result;
}

// What to write for an import, as [[key, text]]. Playlists that are not in the list stay.
export function changesFor({ playlists, settings }) {
  const changes = [];
  if (playlists.length) {
    const imported = new Map(playlists.map(playlist => [playlist.id, playlist]));
    const kept = libraryEntries().map(entry => {
      const replacement = imported.get(entry?.id);
      imported.delete(entry?.id);
      return replacement ?? entry;
    });
    changes.push([LIBRARY_KEY, JSON.stringify({ version: 1, playlists: [...kept, ...imported.values()] })]);
    // Both places that hold the session ID change together, so an old one cannot be used again.
    playlists.filter(({ state }) => state.sessionId)
      .forEach(({ id, state }) => changes.push([SESSION_KEY_PREFIX + id, state.sessionId]));
    changes.push([LAST_IMPORT_KEY, JSON.stringify({ at: Date.now(), ids: playlists.map(({ id }) => id) })]);
  }
  Object.entries(settings).forEach(([name, value]) => {
    changes.push([SETTING_KEYS[name], typeof value === 'object' ? JSON.stringify(value) : String(value)]);
  });
  return changes;
}

// Writes all changes, or none: when one fails, the earlier ones are undone.
export function write(changes) {
  const before = changes.map(([key]) => [key, localStorage.getItem(key)]);
  try {
    changes.forEach(([key, value]) => localStorage.setItem(key, value));
  } catch (error) {
    // First removes everything new, so there is room for the old values.
    before.forEach(([key]) => localStorage.removeItem(key));
    before.filter(([, value]) => value !== null).forEach(([key, value]) => localStorage.setItem(key, value));
    throw new BackupError('storage', error);
  }
  changes.forEach(([key]) => localStore.reload(key));
}
