"use strict";

const PLAYLIST_LIBRARY_KEY = 'chrono.playlistLibrary';
const playlistList = document.querySelector('[data-role="playlist-library-list"]');
const playlistEmpty = document.querySelector('[data-role="playlist-library-empty"]');
const playlistStatus = document.querySelector('[data-role="playlist-library-status"]');
const playlistTemplate = document.getElementById('playlist-library-row');

function readPlaylistLibrary() {
  const saved = localStorage.getItem(PLAYLIST_LIBRARY_KEY);
  if (!saved) return { version: 1, playlists: [] };

  const library = JSON.parse(saved);
  if (library?.version !== 1 || !Array.isArray(library.playlists) ||
      !library.playlists.every(playlist =>
        playlist && typeof playlist.id === 'string' &&
        typeof playlist.name === 'string' && playlist.state &&
        typeof playlist.state === 'object')) {
    throw new Error('The saved playlist library has an invalid format.');
  }
  return library;
}

function showPlaylistLibraryError(error) {
  playlistStatus.hidden = false;
  playlistStatus.textContent = 'Error: Could not read the saved playlists from this browser.';
  console.error('Unable to read the playlist library.', error);
}

function renderPlaylistLibrary() {
  try {
    const library = readPlaylistLibrary();
    const createUrl = new URL('create/', document.baseURI);
    const rows = library.playlists.map(playlist => {
      const row = playlistTemplate.content.firstElementChild.cloneNode(true);
      const openLink = row.querySelector('[data-role="playlist-open"]');
      const removeButton = row.querySelector('[data-role="playlist-remove"]');
      openLink.href = `${createUrl.href}?playlist=${encodeURIComponent(playlist.id)}`;
      openLink.textContent = playlist.name;
      removeButton.dataset.playlistId = playlist.id;
      removeButton.setAttribute('aria-label', `Remove ${playlist.name}`);
      return row;
    });
    playlistList.replaceChildren(...rows);
    playlistEmpty.hidden = rows.length > 0;
    playlistStatus.hidden = true;
    playlistStatus.textContent = '';
  } catch (error) {
    showPlaylistLibraryError(error);
  }
}

playlistList.addEventListener('click', event => {
  const removeButton = event.target.closest('[data-role="playlist-remove"]');
  if (!removeButton) return;

  try {
    const library = readPlaylistLibrary();
    const playlists = library.playlists.filter(playlist => playlist.id !== removeButton.dataset.playlistId);
    localStorage.setItem(PLAYLIST_LIBRARY_KEY, JSON.stringify({ ...library, playlists }));
    try {
      localStorage.removeItem(`chrono_session_${removeButton.dataset.playlistId}`);
    } catch (error) {
      console.error('Unable to remove the saved playlist session.', error);
    }
    renderPlaylistLibrary();
  } catch (error) {
    showPlaylistLibraryError(error);
  }
});

renderPlaylistLibrary();
