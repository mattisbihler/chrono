// "Card design": the card options, the datapoints shown on card fronts and the user's own datapoints.

import { CUSTOM_DATA_ICONS, MAX_CARD_DATA, MAX_CUSTOM_TYPES } from '../js/card-fields.js';
import { $, role } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { invalidateAiPrompt } from './ai-research.js';
import { scheduleCardPreview } from './card-preview.js';
import { saveSong, scheduleSelectionSync } from './card-sync.js';
import { sayAt } from './messages.js';
import { setCardData } from './saved-playlist.js';
import { renderSongList } from './song-list.js';
import { state } from './state.js';

const TOGGLES = {
  'color-mode': 'monochrome',
  'duplex-mode': 'duplex',
  'artist-mode': 'singleArtist',
  'spacing-mode': 'cardSpacing',
  'year-only-mode': 'yearOnly',
  'cover-mode': 'coverCard'
};
// Also stored with every card, so the play page shows them. Setting -> property of the songs.
const CARD_SETTINGS = { monochrome: 'isBlackAndWhite', singleArtist: 'showSingleArtist' };
const KEY_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const KEY_LENGTH = 10;

let deletingKey = null; // the datapoint waiting for a confirmation

const sayDesign = text => sayAt('export-settings-status', text);
const optionList = () => role('card-data-option-list');

// ---------- Rendering ----------

function makeCustomOption({ key, name, icon }) {
  const option = $('custom-data-option-template').content.firstElementChild.cloneNode(true);
  option.querySelector('[data-card-data]').value = key;
  role('custom-data-icon', option).textContent = icon;
  role('custom-data-name', option).textContent = name;
  const remove = role('custom-data-delete', option);
  remove.dataset.key = key;
  remove.setAttribute('aria-label', t('custom.delete', { name }));
  remove.title = t('custom.delete', { name });
  return option;
}

function renderToggles() {
  const { settings } = state;
  Object.entries(TOGGLES).forEach(([id, setting]) => $(id).setAttribute('aria-pressed', String(settings[setting])));
  const button = $('year-only-mode');
  const label = t(settings.yearOnly ? 'create.yearLabel' : 'create.monthLabel');
  button.textContent = t(settings.yearOnly ? 'create.year' : 'create.month');
  button.setAttribute('aria-label', label);
  button.title = label;
}

function renderSelection() {
  optionList().querySelectorAll('[data-card-data]').forEach(input => { input.checked = state.selectedIds.includes(input.value); });
}

export function renderCardDesign() {
  renderToggles();
  optionList().querySelectorAll('[data-role="custom-data-option"]').forEach(option => option.remove());
  optionList().append(...state.customTypes.map(makeCustomOption));
  renderSelection();
}

// ---------- Card options ----------

function toggleSetting(setting) {
  const value = !state.settings[setting];
  const property = CARD_SETTINGS[setting];
  state.settings[setting] = value;
  sayDesign('');
  renderToggles();
  if (setting === 'yearOnly') {
    invalidateAiPrompt(t('create.dateFormatChanged'), 'export-settings-status');
    renderSongList(); // the date has other labels
  }
  if (property) {
    state.songs.forEach(song => {
      song[property] = value;
      saveSong(song, sayDesign);
    });
  }
  scheduleCardPreview();
}

// ---------- Datapoints ----------

function changeCardData(customTypes, selectedIds, message = '') {
  const hasOtherTypes = customTypes !== state.customTypes;
  setCardData(customTypes, selectedIds);
  // Rendering all options again would take the keyboard focus from the one just ticked.
  if (hasOtherTypes) renderCardDesign();
  else renderSelection();
  sayDesign('');
  invalidateAiPrompt(t('create.datapointsChanged'), 'export-settings-status');
  if (message) sayDesign(message);
  renderSongList();
  scheduleSelectionSync(sayDesign);
}

function onOptionChange({ target: input }) {
  const { selectedIds } = state;
  const ids = input.checked ? [...selectedIds, input.value] : selectedIds.filter(id => id !== input.value);
  if (ids.length && ids.length <= MAX_CARD_DATA) {
    changeCardData(state.customTypes, ids);
    return;
  }
  renderSelection();
  sayDesign(t(ids.length ? 'create.tooManyDatapoints' : 'create.selectDatapoint', { count: MAX_CARD_DATA }));
}

function setFormOpen(open) {
  $('custom-data-form').hidden = !open;
  $('add-custom-data').setAttribute('aria-expanded', String(open));
  sayAt('custom-data-status', '');
  $(open ? 'custom-data-name' : 'add-custom-data').focus();
}

// Compares with the names on the page, which may have a footnote star or soft hyphens.
function isNameTaken(name) {
  return [...optionList().querySelectorAll('[data-option-name]')]
    .some(({ textContent }) => textContent.replace(/[*\u00ad]/g, '').toLocaleLowerCase() === name.toLocaleLowerCase());
}

const newKey = () => `custom-${Array.from(crypto.getRandomValues(new Uint8Array(KEY_LENGTH)),
  byte => KEY_ALPHABET[byte % KEY_ALPHABET.length]).join('')}`;

function addCustomType(event) {
  event.preventDefault();
  const input = $('custom-data-name');
  const name = input.value.trim().replace(/\s+/g, ' ');
  const problem = !name ? 'custom.nameMissing' : isNameTaken(name) ? 'custom.nameTaken'
    : state.customTypes.length >= MAX_CUSTOM_TYPES ? 'custom.tooMany' : '';
  if (problem) {
    sayAt('custom-data-status', t(problem, { count: MAX_CUSTOM_TYPES }));
    input.focus();
    return;
  }
  const key = newKey();
  const icon = document.querySelector('[name="custom-data-icon"]:checked').value;
  const isFull = state.selectedIds.length >= MAX_CARD_DATA;
  input.value = '';
  setFormOpen(false);
  changeCardData([...state.customTypes, { key, name, icon }], isFull ? state.selectedIds : [...state.selectedIds, key],
    t(isFull ? 'custom.addedHidden' : 'custom.added', { name, count: MAX_CARD_DATA }));
}

function closeDeleteQuestion() {
  $('custom-data-confirm').hidden = true;
  deletingKey = null;
}

// Asks first when values would be lost with the datapoint.
function requestDelete(key) {
  const { name } = state.customTypes.find(type => type.key === key);
  const count = state.songs.filter(song => song.customData?.[key]).length;
  if (!count) {
    deleteCustomType(key);
    return;
  }
  deletingKey = key;
  $('custom-data-question').textContent = t('custom.deleteQuestion', { name, count });
  $('custom-data-confirm').hidden = false;
  $('custom-data-keep').focus();
}

// The values in the database are deleted together with the selection, see set_card_data_for_session.
function deleteCustomType(key) {
  const { name } = state.customTypes.find(type => type.key === key);
  closeDeleteQuestion();
  state.songs.forEach(song => { delete song.customData?.[key]; });
  changeCardData(state.customTypes.filter(type => type.key !== key), state.selectedIds, t('custom.deleted', { name }));
  $('add-custom-data').focus();
}

function keepCustomType() {
  const key = deletingKey;
  closeDeleteQuestion();
  optionList().querySelector(`[data-role="custom-data-delete"][data-key="${key}"]`).focus();
}

function makeIconOption(icon, index) {
  const option = $('custom-data-icon-template').content.firstElementChild.cloneNode(true);
  const input = option.querySelector('input');
  input.value = icon;
  input.defaultChecked = index === 0;
  input.setAttribute('aria-label', t(`icon.${icon}`));
  option.title = t(`icon.${icon}`);
  role('icon', option).textContent = icon;
  return option;
}

export function initCardDesign() {
  Object.entries(TOGGLES).forEach(([id, setting]) => $(id).addEventListener('click', () => toggleSetting(setting)));
  $('custom-data-icons').append(...CUSTOM_DATA_ICONS.map(makeIconOption));
  optionList().addEventListener('change', onOptionChange);
  optionList().addEventListener('click', event => {
    const button = event.target.closest('[data-role="custom-data-delete"]');
    if (button) requestDelete(button.dataset.key);
  });
  $('add-custom-data').addEventListener('click', () => setFormOpen($('custom-data-form').hidden));
  $('custom-data-form').addEventListener('submit', addCustomType);
  $('custom-data-cancel').addEventListener('click', () => setFormOpen(false));
  $('custom-data-keep').addEventListener('click', keepCustomType);
  $('custom-data-delete').addEventListener('click', () => deleteCustomType(deletingKey));
}
