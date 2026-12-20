// "Show on card fronts" in Export settings: the datapoint checkboxes and the user's own datapoints.

import { MAX_CARD_DATA, MAX_CUSTOM_TYPES, findCardDataType, readCustomTypes, selectedCardDataTypes } from './card-data.js';
import { $, sayAt, state, t } from './state.js';

const KEY_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const KEY_LENGTH = 10;
const sayStatus = text => sayAt('export-settings-status', text);

let onSelectionChange = () => {};
let deletingKey = null; // the datapoint waiting for a confirmation

const checkboxes = () => [...document.querySelectorAll('[data-card-data]')];
const checkedCount = () => checkboxes().filter(input => input.checked).length;

function newKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(KEY_LENGTH));
  return `custom-${[...bytes].map(byte => KEY_ALPHABET[byte % KEY_ALPHABET.length]).join('')}`;
}

function makeCustomOption({ key, name, icon }) {
  const option = $('custom-data-option-template').content.firstElementChild.cloneNode(true);
  option.querySelector('[data-card-data]').value = key;
  option.querySelector('[data-role="custom-data-icon"]').textContent = icon;
  option.querySelector('[data-role="custom-data-name"]').textContent = name;
  const remove = option.querySelector('[data-role="custom-data-delete"]');
  const label = t('custom.delete', { name });
  remove.dataset.key = key;
  remove.setAttribute('aria-label', label);
  remove.title = label;
  return option;
}

// Replaces the user's datapoints and ticks the given ones (at least one, at most MAX_CARD_DATA).
export function setCardDataTypes(customTypes, selectedIds) {
  state.customTypes = readCustomTypes(customTypes);
  document.querySelectorAll('[data-role="custom-data-option"]').forEach(option => option.remove());
  document.querySelector('[data-role="card-data-option-list"]').append(...state.customTypes.map(makeCustomOption));
  const inputs = checkboxes();
  const shown = new Set(inputs.map(input => input.value).filter(id => selectedIds.includes(id)).slice(0, MAX_CARD_DATA));
  if (!shown.size) shown.add('release-date');
  inputs.forEach(input => { input.checked = shown.has(input.value); });
}

const selectedIds = () => selectedCardDataTypes().map(type => type.id);

// ---- Adding ----------------------------------------------------------------

function setFormOpen(open) {
  $('custom-data-form').hidden = !open;
  $('add-custom-data').setAttribute('aria-expanded', String(open));
  $(open ? 'custom-data-name' : 'add-custom-data').focus();
}

function addCustomType(event) {
  event.preventDefault();
  const say = text => sayAt('custom-data-status', text);
  const nameInput = $('custom-data-name');
  const name = nameInput.value.trim().replace(/\s+/g, ' ');
  const taken = [...document.querySelectorAll('[data-role="card-data-option-list"] [data-option-name]')]
    .some(element => element.textContent.replace(/[*\u00ad]/g, '').toLocaleLowerCase() === name.toLocaleLowerCase());
  if (!name || taken) {
    say(t(name ? 'custom.nameTaken' : 'custom.nameMissing'));
    nameInput.focus();
    return;
  }
  if (state.customTypes.length >= MAX_CUSTOM_TYPES) {
    say(t('custom.tooMany', { count: MAX_CUSTOM_TYPES }));
    return;
  }
  const icon = document.querySelector('[name="custom-data-icon"]:checked').value;
  const key = newKey();
  const full = checkedCount() >= MAX_CARD_DATA;
  setCardDataTypes([...state.customTypes, { key, name, icon }], full ? selectedIds() : [...selectedIds(), key]);
  nameInput.value = '';
  say('');
  setFormOpen(false);
  onSelectionChange();
  sayStatus(t(full ? 'custom.addedHidden' : 'custom.added', { name, count: MAX_CARD_DATA }));
}

function renderIconPicker() {
  const { CUSTOM_DATA_ICONS } = window.chronoCardRenderer;
  $('custom-data-icons').append(...CUSTOM_DATA_ICONS.map((icon, index) => {
    const option = $('custom-data-icon-template').content.firstElementChild.cloneNode(true);
    const input = option.querySelector('input');
    const label = t(`icon.${icon}`);
    input.value = icon;
    input.defaultChecked = index === 0;
    input.setAttribute('aria-label', label);
    option.title = label;
    option.querySelector('[data-role="icon"]').textContent = icon;
    return option;
  }));
}

// ---- Deleting --------------------------------------------------------------

const songsWithValue = key => state.songs.filter(song => song.customData?.[key]).length;

function closeDeleteQuestion() {
  deletingKey = null;
  $('custom-data-confirm').hidden = true;
}

function deleteCustomType(key) {
  const name = findCardDataType(key).uiLabel();
  closeDeleteQuestion();
  state.songs.forEach(song => {
    if (!song.customData) return;
    const { [key]: removed, ...rest } = song.customData;
    song.customData = rest;
  });
  setCardDataTypes(state.customTypes.filter(type => type.key !== key), selectedIds());
  onSelectionChange();
  sayStatus(t('custom.deleted', { name }));
  $('add-custom-data').focus();
}

// Asks first when values would be lost with the datapoint.
function requestDelete(key) {
  const count = songsWithValue(key);
  if (!count) {
    deleteCustomType(key);
    return;
  }
  deletingKey = key;
  $('custom-data-question').textContent = t('custom.deleteQuestion', { name: findCardDataType(key).uiLabel(), count });
  $('custom-data-confirm').hidden = false;
  $('custom-data-keep').focus();
}

function keepCustomType() {
  const key = deletingKey;
  closeDeleteQuestion();
  document.querySelector(`[data-role="custom-data-delete"][data-key="${key}"]`)?.focus();
}

// ---- Start -----------------------------------------------------------------

function onOptionChange({ target: input }) {
  if (!input.matches('[data-card-data]')) return;
  const problem = !checkedCount() ? t('create.selectDatapoint')
    : checkedCount() > MAX_CARD_DATA ? t('create.tooManyDatapoints', { count: MAX_CARD_DATA }) : '';
  if (problem) {
    input.checked = !input.checked;
    sayStatus(problem);
    return;
  }
  onSelectionChange();
}

// onChange runs after the shown datapoints changed.
export function initCardDataOptions(onChange) {
  onSelectionChange = onChange;
  renderIconPicker();
  const list = document.querySelector('[data-role="card-data-option-list"]');
  list.addEventListener('change', onOptionChange);
  list.addEventListener('click', event => {
    const remove = event.target.closest('[data-role="custom-data-delete"]');
    if (remove) requestDelete(remove.dataset.key);
  });
  $('add-custom-data').addEventListener('click', () => setFormOpen($('custom-data-form').hidden));
  $('custom-data-form').addEventListener('submit', addCustomType);
  $('custom-data-cancel').addEventListener('click', () => setFormOpen(false));
  $('custom-data-keep').addEventListener('click', keepCustomType);
  $('custom-data-delete').addEventListener('click', () => deleteCustomType(deletingKey));
}
