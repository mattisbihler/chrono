// "Playlists and settings" in the play settings: exports everything and imports files made here or
// on the create page. The format is in js/backup.js, checking and writing files in backup-import.js.

import { BackupError, collectPlaylists, createFile, entryFromState, isObject, saveFile } from '../js/backup.js';
import { role } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { LEGACY_PLAYLIST_KEY, LIBRARY_KEY } from '../js/library.js';
import { localStore } from '../js/storage.js';
import { changesFor, compare, libraryEntries, readFile, usableSettings, write } from './backup-import.js';
import { isValidGame } from './game-logic.js';
import { SETTING_KEYS } from './saved-settings.js';

const names = playlists => playlists.map(({ name }) => t('backup.quoted', { name })).join(', ');
const currentNames = changed => names(changed.map(({ currentName }) => ({ name: currentName })));
const libraryText = () => localStorage.getItem(LIBRARY_KEY);

// All playlists of this browser. One from before playlists had IDs is saved outside the library.
function savedEntries() {
  const entries = libraryEntries();
  const legacy = localStore.getJson(LEGACY_PLAYLIST_KEY);
  if (!isObject(legacy)) return entries;
  const entry = entryFromState(legacy);
  return entries.some(other => other?.id === entry.id) ? entries : [...entries, entry];
}

// An unfinished game in this browser is never replaced.
function hasOwnGame() {
  const own = localStore.getJson(SETTING_KEYS.game);
  return isValidGame(own) && !own.finished;
}

// settings: from createSettings() in settings.js.
export function initBackup(settings) {
  const exportButton = role('backup-export');
  const importButton = role('backup-import');
  const fileInput = role('backup-file');
  const confirm = role('backup-confirm');
  const warning = role('backup-warning');
  const cancelButton = role('backup-cancel');
  const keepButton = role('backup-keep');
  const links = role('backup-links');
  // The file waiting for an answer: { content, comparison, library }. library is the saved text it was
  // compared with.
  let pending = null;

  const say = (text = '') => { role('backup-status').textContent = text; };

  function showLinks(playlists) {
    links.replaceChildren(...playlists.map(({ id, name }) => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = `../create/?playlist=${encodeURIComponent(id)}`;
      link.textContent = t('backup.open', { name });
      item.append(link);
      return item;
    }));
    links.hidden = !playlists.length;
  }

  function closeQuestion() {
    pending = null;
    confirm.hidden = true;
  }

  function reset() {
    closeQuestion();
    showLinks([]);
    say();
  }

  function showProblem(error) {
    console.error('Could not export or import the data.', error);
    say(error instanceof BackupError ? t(`backup.error.${error.code}`) : t('common.error', { message: error.message }));
  }

  // ---------- Export ----------

  async function exportAll() {
    reset();
    exportButton.disabled = true;
    try {
      const { playlists, skipped } = collectPlaylists(savedEntries());
      const file = createFile({ playlists, settings: usableSettings(settings.settingsToExport()) });
      if (!await saveFile(file)) return;
      say([t('backup.exported', { file: file.name }), skipped && t('backup.skipped', { count: skipped })]
        .filter(Boolean).join(' '));
    } catch (error) {
      showProblem(error);
    } finally {
      exportButton.disabled = false;
      exportButton.focus();
    }
  }

  // ---------- Import ----------

  function ask() {
    const { content, comparison: { added, changed } } = pending;
    const lost = changed.filter(({ losesAccess }) => losesAccess);
    role('backup-question').textContent = t('backup.question', { names: currentNames(changed), count: changed.length });
    warning.textContent = lost.length ? t('backup.warning', { names: currentNames(lost), count: lost.length }) : '';
    warning.hidden = !lost.length;
    keepButton.hidden = !added.length && !Object.keys(content.settings).length;
    confirm.hidden = false;
  }

  function runImport({ content, comparison: { added, identical, changed } }, replacesChanged) {
    const replaced = replacesChanged ? changed.map(({ playlist }) => playlist) : [];
    const { game, ...otherSettings } = content.settings;
    const keepsOwnGame = Boolean(game) && hasOwnGame();
    const imported = game && !keepsOwnGame ? content.settings : otherSettings;
    const hasSettings = Object.keys(imported).length > 0;
    // Identical playlists stay as they are, with their filters and AI research.
    const written = [...added, ...replaced];
    write(changesFor({ playlists: written, settings: imported }));
    if (hasSettings) settings.applyImported();

    const result = [
      added.length && t('backup.added', { names: names(added) }),
      replaced.length && t('backup.replaced', { names: names(replaced) }),
      identical.length && t('backup.identical', { names: names(identical) }),
      hasSettings && t('backup.settingsImported'),
      keepsOwnGame && t('backup.gameKept')
    ];
    say(result.filter(Boolean).join(' '));
    showLinks(written.length ? written : identical);
    importButton.focus();
  }

  function start(content) {
    const checked = { content, comparison: compare(content), library: libraryText() };
    if (!checked.comparison.changed.length) {
      runImport(checked, false);
      return;
    }
    pending = checked;
    ask();
    cancelButton.focus();
  }

  async function importFile() {
    const [file] = fileInput.files;
    if (!file) return;
    reset();
    importButton.disabled = true;
    try {
      const content = await readFile(file);
      importButton.disabled = false;
      start(content);
    } catch (error) {
      importButton.disabled = false;
      closeQuestion();
      showProblem(error);
      importButton.focus();
    } finally {
      fileInput.value = ''; // the same file can be chosen again
    }
  }

  function answer(replacesChanged) {
    const answered = pending;
    closeQuestion();
    try {
      // Another tab changed the playlists meanwhile: compare again, and ask again if needed.
      if (libraryText() !== answered.library) start(answered.content);
      else runImport(answered, replacesChanged);
    } catch (error) {
      closeQuestion();
      showProblem(error);
      importButton.focus();
    }
  }

  exportButton.addEventListener('click', exportAll);
  importButton.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', importFile);
  cancelButton.addEventListener('click', () => {
    closeQuestion();
    say(t('backup.cancelled'));
    importButton.focus();
  });
  keepButton.addEventListener('click', () => answer(false));
  role('backup-replace').addEventListener('click', () => answer(true));
  // The texts above are not marked for translation, so they would stay in the old language.
  window.addEventListener('chrono:languagechange', () => {
    if (pending) ask();
    else {
      say();
      showLinks([]);
    }
  });
}
