// Landing page: the list of imported playlists and the decorative fan of cards.

import { role } from './js/dom.js';
import { apply, refreshLanguage, t } from './js/i18n.js';
import { readPlaylists, removePlaylist } from './js/library.js';
import { initFan } from './landing-fan.js';

const list = role('playlist-library-list');
const heading = document.getElementById('playlist-library-heading');
const empty = role('playlist-library-empty');
const status = role('playlist-library-status');
const rowTemplate = role('playlist-library-row-template');

// The message goes below the heading, or into the row of a playlist that could not be removed.
function showError(error, row = null) {
  if (row) row.append(status);
  else heading.after(status);
  status.textContent = t('landing.readError');
  status.hidden = false;
  console.error('Could not read or change the playlist library.', error);
}

function makeRow({ id, name }) {
  const row = rowTemplate.content.firstElementChild.cloneNode(true);
  const link = role('playlist-open', row);
  const confirm = role('playlist-confirm', row);
  const removeButton = role('playlist-remove', row);
  link.href = `create/?playlist=${encodeURIComponent(id)}`;
  link.textContent = name;
  removeButton.setAttribute('aria-label', t('landing.removeNamed', { name }));
  const question = t('landing.removeQuestion', { name });
  role('playlist-question', row).textContent = question;
  confirm.setAttribute('aria-label', question);

  // Removing also deletes the only key for changing the printed cards, so ask first.
  removeButton.addEventListener('click', () => {
    confirm.hidden = false;
    role('playlist-keep', row).focus();
  });
  role('playlist-keep', row).addEventListener('click', () => {
    confirm.hidden = true;
    removeButton.focus();
  });
  role('playlist-confirm-remove', row).addEventListener('click', () => {
    const index = [...list.children].indexOf(row);
    try {
      removePlaylist(id);
    } catch (error) {
      showError(error, row);
      return;
    }
    renderPlaylists();
    const next = list.children[index] ?? list.lastElementChild;
    (next ? role('playlist-open', next) : heading).focus();
  });
  return row;
}

function renderPlaylists() {
  heading.after(status);
  status.hidden = true;
  status.textContent = '';
  try {
    list.replaceChildren(...readPlaylists().map(makeRow));
    empty.hidden = list.children.length > 0;
  } catch (error) {
    list.replaceChildren();
    empty.hidden = true;
    showError(error);
  }
}

function init() {
  apply();
  renderPlaylists();
  initFan();
  // The browser can show this page again as it was left, while other pages changed the list or the language.
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    refreshLanguage();
    renderPlaylists();
  });
}

init();
