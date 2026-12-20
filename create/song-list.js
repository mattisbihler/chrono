// The song list: rows with editable card data, search, filters and the distribution chart.

import {
  CUSTOM_DATA_LIMITS, RELEASE_DATE_TYPE, cardDataTypes, dataPointValue, findCardDataType, selectedCardDataTypes
} from './card-data.js';
import { scheduleCardPreview } from './card-preview.js';
import { saveCard } from './cards-db.js';
import { formatDuration, parseDuration, splitArtists } from './format.js';
import {
  cancelPreload, preloadPreview, refreshPreviewButtons, togglePreview, warmPreviewPlayer
} from './preview-player.js';
import { $, clearRowMessage, placeRowMessage, sayAtRow, state, t } from './state.js';
import { scheduleSave } from './storage.js';
import { invalidateAiPrompt, renderAiBatches } from './ai-prompt.js';

// Stored filter value for missing data; shown in the page language.
const UNKNOWN = 'Unknown';
const valueLabel = value => (value === UNKNOWN ? t('common.unknown') : value);

// ---- Filters -------------------------------------------------------------

function matchesFilters(song) {
  return Object.entries(state.filters).every(([typeId, value]) => {
    const type = findCardDataType(typeId);
    return type && dataPointValue(song, type) === value;
  });
}

// Songs shown in the list (search and filters applied), with their playlist index.
function visibleSongs() {
  const search = $('song-search').value.trim().toLocaleLowerCase();
  return state.songs
    .map((song, index) => ({ song, index }))
    .filter(({ song }) => matchesFilters(song) &&
      (!search || `${song.title} ${song.artist}`.toLocaleLowerCase().includes(search)));
}

function sortedValues(values, type) {
  return [...values].sort((a, b) => {
    if (a === UNKNOWN) return 1;
    if (b === UNKNOWN) return -1;
    if (type.id === 'release-date') return Number(b) - Number(a);
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
}

function selectedCounts(type) {
  const counts = new Map();
  state.songs.filter(song => song.selected).forEach(song => {
    const value = dataPointValue(song, type);
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return counts;
}

function setFiltersOpen(open) {
  const toggle = $('toggle-year-filters');
  $('year-distribution').hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  const label = t(open ? 'create.hideFilters' : 'create.showFilters');
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
}

// Toggles a filter value; null clears the filter of that type.
function applyFilter(typeId, value) {
  if (value === null || state.filters[typeId] === value) delete state.filters[typeId];
  else state.filters[typeId] = value;
  setFiltersOpen(true);
  renderDataViews();
  renderSongRows();
  scheduleSave();
}

function makeFilterButton(typeId, value, label, count, active) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'year-filter';
  const valueLabel = document.createElement('span');
  valueLabel.textContent = label;
  const valueCount = document.createElement('span');
  valueCount.className = 'year-filter-count';
  valueCount.textContent = String(count);
  button.append(valueLabel, valueCount);
  button.setAttribute('aria-pressed', String(active));
  button.addEventListener('click', () => applyFilter(typeId, value));
  return button;
}

// The datapoint whose filter row is open, besides the release year.
let filterTypeId = null;

function makeFilterTypeSelect(types) {
  const select = document.createElement('select');
  select.className = 'data-filter-type';
  select.setAttribute('aria-label', t('list.filterType'));
  select.append(...types.map(type => {
    const option = document.createElement('option');
    option.value = type.id;
    option.textContent = type.uiLabel(state.settings.yearOnly);
    return option;
  }));
  select.value = filterTypeId;
  select.addEventListener('change', () => {
    filterTypeId = select.value;
    renderDataViews();
    document.querySelector('.data-filter-type').focus();
  });
  return select;
}

// One filter row: heading (the datapoint's name or the datapoint selector) and its values.
function makeFilterGroup(type, heading, selectedCount) {
  const group = document.createElement('div');
  group.className = 'data-filter-group';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', type.uiLabel(state.settings.yearOnly));
  const choices = document.createElement('div');
  choices.className = 'year-distribution';
  choices.dataset.filterChoices = type.id;
  const counts = selectedCounts(type);
  const values = sortedValues(new Set(state.songs.map(song => dataPointValue(song, type))), type);
  const active = state.filters[type.id];
  choices.append(makeFilterButton(
    type.id, null, t(type.id === 'release-date' ? 'list.allYears' : 'list.all'), selectedCount, active === undefined
  ));
  values.forEach(value => choices.append(
    makeFilterButton(type.id, value, valueLabel(value), counts.get(value) || 0, active === value)
  ));
  group.append(heading, choices);
  return group;
}

function makeFilterName(type) {
  const name = document.createElement('span');
  name.className = 'data-filter-name';
  name.textContent = type.uiLabel(state.settings.yearOnly);
  return name;
}

// Keeps the area low with many datapoints: the year row, one row with a datapoint selector,
// and a row for every other datapoint that is filtering the list right now.
function renderFilterGroups(types) {
  const container = $('year-distribution');
  const selectedCount = state.songs.filter(song => song.selected).length;
  const others = types.filter(type => type !== RELEASE_DATE_TYPE);
  if (!others.some(type => type.id === filterTypeId)) {
    filterTypeId = (others.find(type => state.filters[type.id] !== undefined) || others[0])?.id ?? null;
  }
  const scrolled = new Map([...container.querySelectorAll('[data-filter-choices]')]
    .map(choices => [choices.dataset.filterChoices, choices.scrollLeft]));
  container.replaceChildren(
    makeFilterGroup(RELEASE_DATE_TYPE, makeFilterName(RELEASE_DATE_TYPE), selectedCount),
    ...others.filter(type => type.id !== filterTypeId && state.filters[type.id] !== undefined)
      .map(type => makeFilterGroup(type, makeFilterName(type), selectedCount)),
    ...others.filter(type => type.id === filterTypeId)
      .map(type => makeFilterGroup(
        type, others.length > 1 ? makeFilterTypeSelect(others) : makeFilterName(type), selectedCount
      ))
  );
  container.querySelectorAll('[data-filter-choices]').forEach(choices => {
    choices.scrollLeft = scrolled.get(choices.dataset.filterChoices) || 0;
  });
}

function renderDistributionChart(type) {
  const title = type.uiLabel(state.settings.yearOnly);
  const counts = selectedCounts(type);
  const values = sortedValues(counts.keys(), type);
  const maxCount = Math.max(1, ...counts.values());
  const active = state.filters[type.id];
  const rows = values.map(value => {
    const count = counts.get(value);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'year-chart-row';
    row.setAttribute('aria-pressed', String(active === value));
    row.setAttribute('aria-label', t('list.filterBy', { label: title, value: valueLabel(value), count }));
    const label = document.createElement('span');
    label.textContent = valueLabel(value);
    const track = document.createElement('span');
    track.className = 'year-chart-track';
    const bar = document.createElement('span');
    bar.className = 'year-chart-bar';
    bar.style.setProperty('--pct', `${count / maxCount * 100}%`);
    track.append(bar);
    const countLabel = document.createElement('span');
    countLabel.className = 'year-chart-count';
    countLabel.textContent = String(count);
    row.append(label, track, countLabel);
    row.addEventListener('click', () => applyFilter(type.id, value));
    return row;
  });
  const chart = $('data-chart');
  chart.replaceChildren(...rows);
  chart.setAttribute('aria-label', values.length
    ? t('list.distribution', {
        label: title,
        values: values.map(value => `${valueLabel(value)}: ${counts.get(value)}`).join(', ')
      })
    : t('list.noDistribution', { label: title }));
}

// Distribution selector, chart and filter groups. The release year is always filterable.
export function renderDataViews() {
  const selectedTypes = selectedCardDataTypes();
  const filterTypes = [RELEASE_DATE_TYPE, ...selectedTypes.filter(type => type !== RELEASE_DATE_TYPE)];
  Object.keys(state.filters).forEach(typeId => {
    if (!filterTypes.some(type => type.id === typeId)) delete state.filters[typeId];
  });

  if (!selectedTypes.some(type => type.id === state.distributionTypeId)) {
    state.distributionTypeId = selectedTypes[0].id;
  }
  const selector = $('distribution-type');
  selector.replaceChildren(...selectedTypes.map(type => {
    const option = document.createElement('option');
    option.value = type.id;
    option.textContent = type.uiLabel(state.settings.yearOnly);
    return option;
  }));
  selector.value = state.distributionTypeId;
  renderDistributionChart(findCardDataType(state.distributionTypeId));
  renderFilterGroups(filterTypes);
}

// ---- Rows ----------------------------------------------------------------

function updateSelectAllButton(visible) {
  const button = $('toggle-visible-selection');
  const allSelected = visible.length > 0 && visible.every(({ song }) => song.selected);
  button.textContent = t(allSelected ? 'create.deselectAll' : 'create.selectAll');
  button.setAttribute('aria-label', t(allSelected ? 'create.deselectAllLabel' : 'create.selectAllLabel'));
  button.disabled = visible.length === 0;
}

function makeInput({ field, value, label, placeholder = '', inputMode = 'text' }) {
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = inputMode;
  input.defaultValue = value; // last committed value, restored after invalid input
  input.placeholder = placeholder;
  input.dataset.field = field;
  input.setAttribute('aria-label', label);
  return input;
}

function makeDataEditor(type, song, index) {
  const label = type.uiLabel(state.settings.yearOnly);
  const field = document.createElement('div');
  field.className = 'song-data-field';
  const icon = document.createElement('span');
  icon.className = 'song-data-field-icon material-symbols-sharp';
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', label);
  icon.textContent = type.symbol;

  let input;
  if (type.id === 'release-date') {
    input = makeInput({
      field: type.id,
      value: song.releaseDate,
      label: t('list.songReleaseDate', { number: index + 1 }),
      placeholder: t(state.settings.yearOnly ? 'data.yearPlaceholder' : 'data.datePlaceholder')
    });
    input.classList.add('song-date');
    input.dataset.role = 'song-date';
  } else if (type.id === 'duration') {
    input = makeInput({
      field: type.id,
      value: formatDuration(song.durationMs),
      label: t('list.songLength', { number: index + 1 }),
      placeholder: t('data.lengthPlaceholder')
    });
  } else if (type.custom) {
    input = makeInput({
      field: type.id,
      value: type.format(song),
      label: t('list.songField', { number: index + 1, label }),
      placeholder: label
    });
    input.maxLength = CUSTOM_DATA_LIMITS.value;
  } else {
    const value = song[type.property];
    input = makeInput({
      field: type.id,
      value: value == null ? '' : String(value),
      label: t('list.songField', { number: index + 1, label }),
      placeholder: type.editor.placeholder(),
      inputMode: type.editor.decimal ? 'decimal' : 'numeric'
    });
  }
  field.append(icon, input);
  return field;
}

function makeRow(song, index, types) {
  const row = $('song-row-template').content.firstElementChild.cloneNode(true);
  row.dataset.songIndex = String(index);
  const include = row.querySelector('[data-role="song-include"]');
  include.checked = song.selected;
  include.setAttribute('aria-label', t('list.include', { title: song.title }));
  const titleInput = makeInput({
    field: 'title',
    value: song.title,
    label: t('list.songName', { number: index + 1 }),
    placeholder: t('list.titlePlaceholder')
  });
  titleInput.classList.add('song-title-input');
  row.querySelector('[data-role="song-fields"]').append(
    titleInput,
    makeInput({
      field: 'artist',
      value: song.artist,
      label: t('list.songArtist', { number: index + 1 }),
      placeholder: t('list.artistPlaceholder')
    })
  );
  row.querySelector('[data-role="song-data-fields"]').append(...types.map(type => makeDataEditor(type, song, index)));
  row.querySelector('[data-role="song-preview"]').dataset.songIndex = String(index);
  return row;
}

export function renderSongRows() {
  $('clear-song-search').hidden = !$('song-search').value;
  const visible = visibleSongs();
  const types = selectedCardDataTypes();
  $('song-rows').replaceChildren(...visible.map(({ song, index }) => makeRow(song, index, types)));
  placeRowMessage();
  warmPreviewPlayer();
  refreshPreviewButtons();
  updateSelectAllButton(visible);
  scheduleCardPreview();
}

export function renderSongList() {
  renderDataViews();
  renderSongRows();
}

// After songs changed in the background: re-renders unless the user is in a field of the list.
export function refreshSongList() {
  renderDataViews();
  if (!$('song-rows').contains(document.activeElement)) renderSongRows();
  else scheduleCardPreview();
}

function setArtist(song, text) {
  song.artist = text;
  song.artists = splitArtists(text);
  song.primaryArtist = song.artists[0] || '';
}

// Parses an edited field into the song. Returns an error expectation for invalid input.
function commitField(song, type, text) {
  if (type.id === 'release-date') {
    song.dateEdited = true;
    song.releaseDate = text;
    return null;
  }
  if (type.id === 'duration') {
    if (!text) song.durationMs = null;
    else if (parseDuration(text) === null) return t('list.problemDuration');
    else song.durationMs = parseDuration(text);
    return null;
  }
  if (type.custom) {
    const { [type.id]: previous, ...rest } = song.customData || {};
    song.customData = text ? { ...rest, [type.id]: text } : rest;
    return null;
  }
  const decimal = type.editor.decimal === true;
  if (!text) song[type.property] = null;
  else if ((decimal ? /^\d+(?:\.\d+)?$/ : /^\d+$/).test(text)) song[type.property] = Number(text);
  else return t(decimal ? 'list.problemNumber' : 'list.problemWholeNumber');
  return null;
}

function rowSong(element) {
  const row = element.closest('[data-role="song-row"]');
  const index = Number(row?.dataset.songIndex);
  return { index, song: state.songs[index] };
}

// Live updates while typing, so the card preview follows the text.
function onRowInput(event) {
  const input = event.target;
  const { song } = rowSong(input);
  if (!song) return;
  if (input.dataset.field === 'title') song.title = input.value;
  else if (input.dataset.field === 'artist') setArtist(song, input.value);
  else if (input.dataset.field === 'release-date') {
    song.dateEdited = true;
    song.releaseDate = input.value.trim();
  }
  scheduleCardPreview();
}

function onRowChange(event) {
  const input = event.target;
  const { index, song } = rowSong(input);
  if (!song) return;

  if (input.dataset.role === 'song-include') {
    song.selected = input.checked;
    invalidateAiPrompt(t('ai.batchChanged'));
    renderAiBatches();
    renderDataViews();
    updateSelectAllButton(visibleSongs());
    scheduleCardPreview();
    return;
  }

  const text = input.value.trim();
  const field = input.dataset.field;
  if (field === 'title') {
    if (!text) {
      // Card titles cannot be empty: keep the last saved title.
      song.title = input.value = input.defaultValue;
      sayAtRow(index, t('list.titleEmpty'));
      scheduleCardPreview();
      return;
    }
    song.title = text;
  } else if (field === 'artist') {
    setArtist(song, text);
  } else {
    const type = findCardDataType(field);
    const problem = commitField(song, type, text);
    if (problem) {
      input.value = input.defaultValue;
      sayAtRow(index, t('list.invalidValue', {
        number: index + 1, label: type.uiLabel(state.settings.yearOnly), problem
      }));
      return;
    }
  }
  input.defaultValue = input.value;
  clearRowMessage(index);

  renderDataViews();
  const stillVisible = visibleSongs().some(item => item.index === index);
  if (stillVisible) scheduleCardPreview();
  else renderSongRows();
  saveCard(song, text => sayAtRow(index, text));
}

function onRowClick(event) {
  const button = event.target.closest('[data-role="song-preview"]');
  if (button) togglePreview(Number(button.dataset.songIndex));
}

// Hover, focus or a press on a play button loads its song early, so the click starts it faster.
function onRowPreviewIntent(event) {
  const button = event.target.closest('[data-role="song-preview"]');
  if (button) preloadPreview(Number(button.dataset.songIndex), event.type === 'pointerdown');
  else if (event.type !== 'pointerdown') cancelPreload();
}

export function initSongList() {
  const rows = $('song-rows');
  rows.addEventListener('input', onRowInput);
  rows.addEventListener('change', onRowChange);
  rows.addEventListener('click', onRowClick);
  ['pointerover', 'focusin', 'pointerdown'].forEach(type => rows.addEventListener(type, onRowPreviewIntent));

  $('song-search').addEventListener('input', renderSongRows);
  $('clear-song-search').addEventListener('click', () => {
    $('song-search').value = '';
    renderSongRows();
    $('song-search').focus();
  });
  $('toggle-visible-selection').addEventListener('click', () => {
    const visible = visibleSongs();
    const select = visible.some(({ song }) => !song.selected);
    visible.forEach(({ song }) => { song.selected = select; });
    invalidateAiPrompt(t('ai.batchChanged'));
    renderAiBatches();
    renderSongList();
  });
  $('toggle-year-filters').addEventListener('click', () => {
    setFiltersOpen($('year-distribution').hidden);
  });
  $('distribution-type').addEventListener('change', event => {
    state.distributionTypeId = event.currentTarget.value;
    renderDataViews();
  });
}

// Filters of types that no longer exist are dropped when a saved state is restored.
export function sanitizeFilters(yearFilter, dataFilters) {
  const filters = {};
  if (typeof yearFilter === 'string') filters['release-date'] = yearFilter;
  if (dataFilters && typeof dataFilters === 'object' && !Array.isArray(dataFilters)) {
    Object.entries(dataFilters).forEach(([typeId, value]) => {
      if (cardDataTypes().some(type => type.id === typeId) && typeof value === 'string') filters[typeId] = value;
    });
  }
  return filters;
}
