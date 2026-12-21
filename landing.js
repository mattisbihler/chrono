"use strict";

(() => {
  const PLAYLIST_LIBRARY_KEY = 'chrono.playlistLibrary';
  const PLAYLIST_SESSION_KEY_PREFIX = 'chrono_session_';
  const LIBRARY_VERSION = 1;
  const CREATE_URL = new URL('create/', document.baseURI);
  const { t } = window.chronoI18n;

  const elements = {};

  // ---------- Data ----------

  function isValidPlaylist(playlist) {
    return Boolean(playlist) &&
      typeof playlist.id === 'string' &&
      typeof playlist.name === 'string' &&
      Boolean(playlist.state) &&
      typeof playlist.state === 'object';
  }

  function readPlaylistLibrary() {
    const saved = localStorage.getItem(PLAYLIST_LIBRARY_KEY);
    if (!saved) return { version: LIBRARY_VERSION, playlists: [] };

    const library = JSON.parse(saved);
    if (library?.version !== LIBRARY_VERSION || !Array.isArray(library.playlists) ||
        !library.playlists.every(isValidPlaylist)) {
      throw new Error('The saved playlist library has an invalid format.');
    }
    return library;
  }

  function removePlaylist(playlistId) {
    const library = readPlaylistLibrary();
    const playlists = library.playlists.filter(playlist => playlist.id !== playlistId);
    localStorage.setItem(PLAYLIST_LIBRARY_KEY, JSON.stringify({ ...library, playlists }));
    try {
      localStorage.removeItem(`${PLAYLIST_SESSION_KEY_PREFIX}${playlistId}`);
    } catch (error) {
      console.error('Unable to remove the saved playlist session.', error);
    }
  }

  // ---------- Rendering ----------

  // row: the playlist row whose Remove failed; the message then shows inside that row.
  function showLibraryError(error, row = null) {
    if (row) row.append(elements.status);
    else elements.heading.after(elements.status);
    elements.status.textContent = t('landing.readError');
    elements.status.hidden = false;
    console.error('Unable to read the playlist library.', error);
  }

  function renderPlaylistRow(playlist) {
    const row = elements.template.content.firstElementChild.cloneNode(true);
    const openLink = row.querySelector('[data-role="playlist-open"]');
    const removeButton = row.querySelector('[data-role="playlist-remove"]');
    openLink.href = `${CREATE_URL.href}?playlist=${encodeURIComponent(playlist.id)}`;
    openLink.textContent = playlist.name;
    removeButton.dataset.playlistId = playlist.id;
    removeButton.setAttribute('aria-label', t('landing.removeNamed', { name: playlist.name }));
    return row;
  }

  function renderPlaylistLibrary() {
    try {
      const rows = readPlaylistLibrary().playlists.map(renderPlaylistRow);
      elements.heading.after(elements.status);
      elements.list.replaceChildren(...rows);
      elements.empty.hidden = rows.length > 0;
      elements.status.hidden = true;
      elements.status.textContent = '';
    } catch (error) {
      showLibraryError(error);
    }
  }

  // ---------- Events ----------

  function handleListClick(event) {
    const removeButton = event.target.closest('[data-role="playlist-remove"]');
    if (!removeButton) return;

    try {
      removePlaylist(removeButton.dataset.playlistId);
      renderPlaylistLibrary();
    } catch (error) {
      showLibraryError(error, removeButton.closest('li'));
    }
  }

  function init() {
    elements.list = document.querySelector('[data-role="playlist-library-list"]');
    elements.empty = document.querySelector('[data-role="playlist-library-empty"]');
    elements.status = document.querySelector('[data-role="playlist-library-status"]');
    elements.heading = document.getElementById('playlist-library-heading');
    elements.template = document.querySelector('[data-role="playlist-library-row-template"]');

    elements.list.addEventListener('click', handleListClick);
    renderPlaylistLibrary();
    // Back from another page, restored by the browser: playlists may have been imported there.
    window.addEventListener('pageshow', event => {
      if (event.persisted) renderPlaylistLibrary();
    });
  }

  init();
})();
