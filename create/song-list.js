// The song list: one row per song with fields that can be edited in place.

import { CUSTOM_DATA_LIMITS, fieldValue, setFieldValue } from '../js/card-fields.js';
import { $, role } from '../js/dom.js';
import { splitArtists } from '../js/format.js';
import { t } from '../js/i18n.js';
import { scheduleCardPreview } from './card-preview.js';
import { saveSong } from './card-sync.js';
import { initFilters, renderFilters, visibleSongs } from './filters.js';
import { clearRowMessage, placeRowMessage, sayAtRow } from './messages.js';
import {
  cancelPreload, preloadPreview, refreshPreviewButtons, togglePreview, warmPreviewPlayer
} from './preview-player.js';
import { fieldKeys, fieldLabel, findField, selectedFields, state } from './state.js';

let onSelectionChange = () => {};
// The last valid value the user left a field with. Invalid text goes back to it.
const committedValues = new WeakMap(); // input -> value

// ---------- Editable fields ----------

// What an input edits: value(song), text(song), set(song, value), and parse(text, committed), which returns
// undefined for invalid text. problem(number) is the message for that.
const TITLE = {
  value: song => song.title,
  text: song => song.title,
  set: (song, title) => { song.title = title; },
  parse: text => text.trim() || undefined,
  problem: () => t('list.titleEmpty')
};
const ARTIST = {
  value: song => song.artists,
  text: song => song.artist,
  set: (song, artists) => {
    song.artists = artists;
    song.artist = artists.join(', ');
    song.primaryArtist = artists[0] ?? '';
  },
  // Names that contain a comma themselves stay together.
  parse: splitArtists
};

const datapoint = field => ({
  value: song => fieldValue(song, field),
  text: song => field.toText(fieldValue(song, field)),
  set: (song, value) => setFieldValue(song, field, value),
  parse: field.parse,
  problem: number => t('list.invalidValue', { number, label: fieldLabel(field), problem: t(field.problemKey) })
});

function editorOf(input) {
  const { field } = input.dataset;
  if (field === 'title') return TITLE;
  return field === 'artist' ? ARTIST : datapoint(findField(field));
}

// Shows the value of the song in its input.
function showValue(input, song) {
  const editor = editorOf(input);
  input.value = input.defaultValue = editor.text(song);
  committedValues.set(input, editor.value(song));
}

// ---------- Rows ----------

function makeInput(song, field, { label, placeholder, inputMode = 'text' }) {
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = inputMode;
  input.placeholder = placeholder;
  input.dataset.field = field;
  input.setAttribute('aria-label', label);
  showValue(input, song);
  return input;
}

const LABEL_KEYS = { 'release-date': 'list.songReleaseDate', duration: 'list.songLength' };

function makeDatapoint(song, field, number) {
  const label = fieldLabel(field);
  const icon = document.createElement('span');
  icon.className = 'song-data-field-icon material-symbols-sharp';
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', label);
  icon.textContent = field.icon;
  const input = makeInput(song, field.id, {
    label: t(LABEL_KEYS[field.id] ?? 'list.songField', { number, label }),
    placeholder: field.custom ? label : t(fieldKeys(field).placeholderKey),
    inputMode: field.inputMode
  });
  if (field.custom) input.maxLength = CUSTOM_DATA_LIMITS.value;
  const element = document.createElement('div');
  element.className = 'song-data-field';
  element.append(icon, input);
  return element;
}

const showIncludeLabel = (row, song) =>
  role('song-include', row).setAttribute('aria-label', t('list.include', { title: song.title }));

function makeRow({ song, index }) {
  const number = index + 1;
  const row = $('song-row-template').content.firstElementChild.cloneNode(true);
  row.dataset.songIndex = String(index);
  role('song-preview', row).dataset.songIndex = String(index);
  role('song-include', row).checked = song.selected;
  showIncludeLabel(row, song);
  const title = makeInput(song, 'title', {
    label: t('list.songName', { number }), placeholder: t('list.titlePlaceholder')
  });
  title.classList.add('song-title-input');
  role('song-fields', row).append(title, makeInput(song, 'artist', {
    label: t('list.songArtist', { number }), placeholder: t('list.artistPlaceholder')
  }));
  role('song-data-fields', row).append(...selectedFields().map(field => makeDatapoint(song, field, number)));
  return row;
}

function renderSelectAll() {
  const visible = visibleSongs();
  const button = $('toggle-visible-selection');
  const allSelected = visible.length > 0 && visible.every(({ song }) => song.selected);
  button.textContent = t(allSelected ? 'create.deselectAll' : 'create.selectAll');
  button.setAttribute('aria-label', t(allSelected ? 'create.deselectAllLabel' : 'create.selectAllLabel'));
  button.disabled = !visible.length;
}

function renderRows() {
  $('song-rows').replaceChildren(...visibleSongs().map(makeRow));
  placeRowMessage();
  warmPreviewPlayer();
  refreshPreviewButtons();
  renderSelectAll();
  scheduleCardPreview();
}

export function renderSongList() {
  renderFilters();
  renderRows();
}

// After songs changed in the background. While the user is in a field, the rows stay as they are and only
// show the new values, except in a field with text that was not accepted yet.
export function refreshSongList() {
  const rows = $('song-rows');
  if (!rows.contains(document.activeElement)) {
    renderSongList();
    return;
  }
  renderFilters();
  rows.querySelectorAll('input[data-field]').forEach(input => {
    const isBeingEdited = input === document.activeElement && input.value !== input.defaultValue;
    if (!isBeingEdited) showValue(input, rowOf(input).song);
  });
  scheduleCardPreview();
}

// ---------- Editing ----------

function rowOf(element) {
  const row = element.closest('[data-role="song-row"]');
  const index = Number(row.dataset.songIndex);
  return { row, index, song: state.songs[index] };
}

// Puts the text of an input into the song. Invalid text brings back the committed value; returns false then.
function applyText(input, song) {
  const editor = editorOf(input);
  const committed = committedValues.get(input);
  const value = editor.parse(input.value, committed);
  editor.set(song, value === undefined ? committed : value);
  return value !== undefined;
}

// While typing, the song already takes every valid text: the card preview follows, and nothing is
// lost when the page is closed before the user leaves the field.
function onInput({ target: input }) {
  if (!input.dataset.field) return;
  const { song } = rowOf(input);
  applyText(input, song);
  song.unsaved = true;
  scheduleCardPreview();
}

function onChange({ target: input }) {
  if (input.dataset.role === 'song-include') onInclude(input);
  else if (input.dataset.field) commitField(input);
}

function onInclude(input) {
  rowOf(input).song.selected = input.checked;
  onSelectionChange();
  renderFilters();
  renderSelectAll();
  scheduleCardPreview();
}

function commitField(input) {
  const { row, index, song } = rowOf(input);
  const isValid = applyText(input, song);
  showValue(input, song);
  if (!isValid) {
    sayAtRow(index, editorOf(input).problem(index + 1));
    scheduleCardPreview();
    return;
  }
  clearRowMessage(index);
  showIncludeLabel(row, song);
  refreshPreviewButtons();
  renderFilters();
  if (!visibleSongs().some(item => item.index === index)) {
    // The song no longer matches the filter. The other rows stay, and with them the keyboard focus.
    row.remove();
    placeRowMessage();
    renderSelectAll();
  }
  scheduleCardPreview();
  saveSong(song, text => sayAtRow(index, text));
}

function toggleVisibleSongs() {
  const visible = visibleSongs();
  const selected = visible.some(({ song }) => !song.selected);
  visible.forEach(({ song }) => { song.selected = selected; });
  onSelectionChange();
  renderSongList();
}

// ---------- Song previews ----------

const previewIndex = event => {
  const button = event.target.closest('[data-role="song-preview"]');
  return button && Number(button.dataset.songIndex);
};

// Hover, focus or the start of a press loads the song early, so the click starts it faster.
function onPreviewIntent(event) {
  const index = previewIndex(event);
  const isPress = event.type === 'pointerdown';
  if (index !== null) preloadPreview(index, isPress);
  else if (!isPress) cancelPreload();
}

// selectionChanged: runs when other songs are selected.
export function initSongList(selectionChanged) {
  onSelectionChange = selectionChanged;
  initFilters(renderRows);
  const rows = $('song-rows');
  rows.addEventListener('input', onInput);
  rows.addEventListener('change', onChange);
  rows.addEventListener('click', event => {
    const index = previewIndex(event);
    if (index !== null) togglePreview(index);
  });
  ['pointerover', 'focusin', 'pointerdown'].forEach(type => rows.addEventListener(type, onPreviewIntent));
  $('toggle-visible-selection').addEventListener('click', toggleVisibleSongs);
}
