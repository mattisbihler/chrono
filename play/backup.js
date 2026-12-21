// "Playlists and settings" in the play settings: exports everything and imports files made here or
// on the create page. The file format, its checks and the merging are in js/backup.js.
"use strict";

(function () {
  const { t } = window.chronoI18n;
  const backup = window.chronoBackup;
  const role = name => document.querySelector(`[data-role="${name}"]`);

  // readSettings: returns the current settings for the file. onSettingsImported: runs with the
  // storage keys that an import has changed.
  function create({ readSettings, onSettingsImported }) {
    const ui = {
      exportButton: role('backup-export'),
      importButton: role('backup-import'),
      file: role('backup-file'),
      confirm: role('backup-confirm'),
      question: role('backup-question'),
      warning: role('backup-warning'),
      cancel: role('backup-cancel'),
      keep: role('backup-keep'),
      replace: role('backup-replace'),
      status: role('backup-status'),
      links: role('backup-links')
    };
    // The file waiting for an answer: { content, comparison, library }, library being the saved text it was compared with.
    let pending = null;

    const say = (text = '') => { ui.status.textContent = text; };
    const libraryText = () => localStorage.getItem(backup.LIBRARY_KEY);

    function showLinks(playlists) {
      ui.links.replaceChildren(...playlists.map(({ id, name }) => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = `../create/?playlist=${encodeURIComponent(id)}`;
        link.textContent = t('backup.open', { name });
        item.append(link);
        return item;
      }));
      ui.links.hidden = !playlists.length;
    }

    function closeQuestion() {
      pending = null;
      ui.confirm.hidden = true;
    }

    function reset() {
      closeQuestion();
      showLinks([]);
      say();
    }

    function showProblem(error) {
      console.error('Could not export or import the data.', error);
      say(error instanceof backup.BackupError
        ? t(`backup.error.${error.code}`)
        : t('common.error', { message: error.message }));
    }

    // ---------- Export ----------

    // A playlist from before playlists had IDs is saved outside the library.
    function legacyEntry(entries) {
      try {
        const state = JSON.parse(localStorage.getItem('chrono.createPlaylistState'));
        const name = typeof state?.playlistName === 'string' ? state.playlistName : '';
        const id = String(state?.playlistUrl || '').match(/\/playlist\/([A-Za-z0-9]+)/)?.[1] ||
          state?.playlistId || name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-') || 'playlist';
        return state && !entries.some(entry => entry.id === id) ? [{ id, name, state }] : [];
      } catch {
        return [];
      }
    }

    async function exportAll() {
      reset();
      ui.exportButton.disabled = true;
      try {
        const saved = backup.readLibrary(localStorage).playlists;
        const { playlists, skipped } = backup.collectPlaylists([...saved, ...legacyEntry(saved)], localStorage);
        const file = backup.createFile({ playlists, settings: readSettings() });
        if (!await backup.saveFile(file)) return;
        say([t('backup.exported', { file: file.name }), skipped && t('backup.skipped', { count: skipped })]
          .filter(Boolean).join(' '));
      } catch (error) {
        showProblem(error);
      } finally {
        ui.exportButton.disabled = false;
        ui.exportButton.focus();
      }
    }

    // ---------- Import ----------

    const names = playlists => playlists.map(({ name }) => t('backup.quoted', { name })).join(', ');

    function ask() {
      const { content, comparison: { added, changed } } = pending;
      const lost = changed.filter(({ losesAccess }) => losesAccess);
      ui.question.textContent = t('backup.question', {
        names: names(changed.map(({ currentName }) => ({ name: currentName }))), count: changed.length
      });
      ui.warning.textContent = lost.length
        ? t('backup.warning', { names: names(lost.map(({ currentName }) => ({ name: currentName }))), count: lost.length })
        : '';
      ui.warning.hidden = !lost.length;
      ui.keep.hidden = !added.length && !Object.keys(content.settings).length;
      ui.confirm.hidden = false;
    }

    // An unfinished game in this browser is never replaced.
    function keepsOwnGame({ game }) {
      if (!game) return false;
      try {
        const own = JSON.parse(localStorage.getItem(backup.SETTING_KEYS.game));
        return window.chronoGameLogic.isValidGame(own) && !own.finished;
      } catch {
        return false;
      }
    }

    function runImport({ content, comparison: { added, identical, changed } }, replaceChanged) {
      const replaced = replaceChanged ? changed.map(({ playlist }) => playlist) : [];
      const { game, ...otherSettings } = content.settings;
      const ownGame = keepsOwnGame(content.settings);
      const settings = ownGame || !game ? otherSettings : { ...otherSettings, game };
      const hasSettings = Object.keys(settings).length > 0;
      // Identical playlists are written too, which repairs a missing session ID.
      backup.write(backup.changesFor({ playlists: [...added, ...replaced, ...identical], settings }, localStorage), localStorage);
      if (hasSettings) onSettingsImported(Object.keys(settings).map(name => backup.SETTING_KEYS[name]));

      const written = [...added, ...replaced];
      const result = [
        added.length && t('backup.added', { names: names(added) }),
        replaced.length && t('backup.replaced', { names: names(replaced) }),
        identical.length && t('backup.identical', { names: names(identical) }),
        hasSettings && t('backup.settingsImported'),
        ownGame && t('backup.gameKept')
      ];
      say(result.filter(Boolean).join(' '));
      showLinks(written.length ? written : identical);
      ui.importButton.focus();
    }

    function start(content) {
      pending = { content, comparison: backup.compare(content, localStorage), library: libraryText() };
      if (pending.comparison.changed.length) {
        ask();
        ui.cancel.focus();
      } else {
        const checked = pending;
        closeQuestion();
        runImport(checked, false);
      }
    }

    async function importFile() {
      const [file] = ui.file.files;
      if (!file) return;
      reset();
      ui.importButton.disabled = true;
      try {
        const content = await backup.readFile(file);
        ui.importButton.disabled = false;
        start(content);
      } catch (error) {
        closeQuestion();
        showProblem(error);
        ui.importButton.disabled = false;
        ui.importButton.focus();
      } finally {
        ui.file.value = ''; // the same file can be chosen again
      }
    }

    function answer(replaceChanged) {
      const answered = pending;
      closeQuestion();
      try {
        // Another tab changed the playlists meanwhile: compare again, and ask again if needed.
        if (libraryText() !== answered.library) start(answered.content);
        else runImport(answered, replaceChanged);
      } catch (error) {
        closeQuestion();
        showProblem(error);
        ui.importButton.focus();
      }
    }

    ui.exportButton.addEventListener('click', exportAll);
    ui.importButton.addEventListener('click', () => ui.file.click());
    ui.file.addEventListener('change', importFile);
    ui.cancel.addEventListener('click', () => {
      closeQuestion();
      say(t('backup.cancelled'));
      ui.importButton.focus();
    });
    ui.keep.addEventListener('click', () => answer(false));
    ui.replace.addEventListener('click', () => answer(true));
    // The texts above are not marked for translation, so they would stay in the old language.
    window.addEventListener('chrono:languagechange', () => {
      if (pending) ask();
      else {
        say();
        showLinks([]);
      }
    });
  }

  window.chronoBackupSettings = { create };
})();
