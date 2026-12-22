// "Share playlist": saves the open playlist, including the session ID of its cards, as a file
// that the play settings of another browser can import (js/backup.js).

import { collectPlaylists, createFile, saveFile } from '../js/backup.js';
import { $, delay } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { savesSettled } from './card-sync.js';
import { sayAt } from './messages.js';
import { currentEntry, savePlaylistNow } from './saved-playlist.js';

const MAX_WAIT_MS = 5000;

const sayStatus = text => sayAt('export-playlist-status', text);

async function exportPlaylist() {
  const button = $('export-playlist');
  button.disabled = true;
  sayStatus('');
  try {
    // Edits that are still being saved can give a song a new card. The database may never answer.
    await Promise.race([savesSettled(), delay(MAX_WAIT_MS)]);
    savePlaylistNow();
    const { playlists } = collectPlaylists([currentEntry()]);
    if (!playlists.length) {
      sayStatus(t('backup.skipped', { count: 1 }));
      return;
    }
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

export function initPlaylistExport() {
  $('export-playlist').addEventListener('click', exportPlaylist);
}
