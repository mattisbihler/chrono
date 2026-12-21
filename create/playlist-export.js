// "Share playlist": saves the open playlist, including the session ID of its cards, as a file
// that the play settings of another browser can import (js/backup.js).

import { savesSettled } from './cards-db.js';
import { spotifyPlaylistId } from './format.js';
import { $, sayAt, state, t } from './state.js';
import { currentPlaylistEntry, savePlaylistState } from './storage.js';

const sayStatus = text => sayAt('export-playlist-status', text);

// playlistKey: returns the key under which the session ID of the open playlist is stored.
async function exportPlaylist(playlistKey) {
  const { collectPlaylists, createFile, saveFile } = window.chronoBackup;
  const button = $('export-playlist');
  button.disabled = true;
  sayStatus('');
  try {
    // Edits that are still being saved can give a song a new card.
    await savesSettled();
    savePlaylistState();
    const fallbackId = spotifyPlaylistId(state.playlist.url) || playlistKey() || 'playlist';
    const { playlists } = collectPlaylists([currentPlaylistEntry(fallbackId)], localStorage);
    if (!playlists.length) throw new Error(t('create.libraryInvalid'));
    const file = createFile({ playlists });
    if (await saveFile(file)) sayStatus(t('backup.exported', { file: file.name }));
  } catch (error) {
    console.error('Could not export the playlist.', error);
    sayStatus(t('common.error', { message: error.message }));
  } finally {
    button.disabled = false;
    button.focus();
  }
}

export function initPlaylistExport(playlistKey) {
  $('export-playlist').addEventListener('click', () => exportPlaylist(playlistKey));
}
