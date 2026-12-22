// Search, filters and Song statistics: which songs of the list are shown, and how their values are spread.

import { CARD_FIELDS, fieldValue } from '../js/card-fields.js';
import { $ } from '../js/dom.js';
import { foldText } from '../js/format.js';
import { t } from '../js/i18n.js';
import { fieldLabel, findField, selectedFields, selectedSongs, state } from './state.js';

// Stands for a missing value in saved filters; shown in the page language.
const UNKNOWN = 'Unknown';
const DATE_FIELD = CARD_FIELDS[0];

let onChange = () => {};

const shownValue = value => (value === UNKNOWN ? t('common.unknown') : value);
// Filters use the values as they are on the cards, but always only the year of a date.
const filterValue = (song, field) => field.format(fieldValue(song, field), true) || UNKNOWN;

// ---------- Values ----------

export function visibleSongs() {
  const search = foldText(state.songSearch.trim());
  const filters = Object.entries(state.filters).map(([id, value]) => [findField(id), value]);
  return state.songs
    .map((song, index) => ({ song, index }))
    .filter(({ song }) => filters.every(([field, value]) => filterValue(song, field) === value) &&
      foldText(`${song.title} ${song.artist}`).includes(search));
}

// All values of a datapoint with their number of selected songs, sorted: [{ value, count }].
function countValues(field) {
  const values = new Map();
  state.songs.forEach(song => {
    const value = filterValue(song, field);
    const entry = values.get(value) ?? { value, count: 0, number: fieldValue(song, field) };
    entry.count += Number(song.selected);
    values.set(value, entry);
  });
  const compare = (a, b) => {
    if (field === DATE_FIELD) return Number(b.value) - Number(a.value);
    if (field.custom) return a.value.localeCompare(b.value, undefined, { numeric: true, sensitivity: 'base' });
    return a.number - b.number; // "98K" comes before "1.2M"
  };
  return [...values.values()].sort((a, b) => (a.value === UNKNOWN) - (b.value === UNKNOWN) || compare(a, b));
}

// ---------- Rendering ----------

function setFiltersOpen(open) {
  const toggle = $('toggle-year-filters');
  const label = t(open ? 'create.hideFilters' : 'create.showFilters');
  $('year-distribution').hidden = !open;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
}

// Choosing the active value again clears the filter, and so does null.
function applyFilter(field, value) {
  if (value === null || state.filters[field.id] === value) delete state.filters[field.id];
  else state.filters[field.id] = value;
  setFiltersOpen(true);
  renderFilters();
  onChange();
}

function makeElement(tag, className, ...content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...content);
  return element;
}

function makeChoice(className, field, value, ...content) {
  const button = makeElement('button', className, ...content);
  button.type = 'button';
  button.dataset.choice = JSON.stringify([field.id, value]);
  button.setAttribute('aria-pressed', String((state.filters[field.id] ?? null) === value));
  button.addEventListener('click', () => applyFilter(field, value));
  return button;
}

// Every choice renders new buttons: the keyboard focus moves to the new button of the same value.
function replaceChoices(container, children) {
  const focused = container.contains(document.activeElement) ? document.activeElement.dataset.choice : null;
  container.replaceChildren(...children);
  if (!focused) return;
  [...container.querySelectorAll('[data-choice]')].find(({ dataset }) => dataset.choice === focused)?.focus({ preventScroll: true });
}

function makeFilterRow(field) {
  const label = fieldLabel(field);
  const makeFilter = (value, text, count) => makeChoice('year-filter', field, value,
    makeElement('span', '', text), makeElement('span', 'year-filter-count', String(count)));
  const choices = makeElement('div', 'year-distribution',
    makeFilter(null, t(field === DATE_FIELD ? 'list.allYears' : 'list.all'), selectedSongs().length),
    ...countValues(field).map(({ value, count }) => makeFilter(value, shownValue(value), count)));
  choices.dataset.filterChoices = field.id;
  const row = makeElement('div', 'data-filter-group', makeElement('span', 'data-filter-name', label), choices);
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  return row;
}

function renderFilterRows(fields) {
  const container = $('year-distribution');
  const choices = () => [...container.querySelectorAll('[data-filter-choices]')];
  const scrolled = new Map(choices().map(row => [row.dataset.filterChoices, row.scrollLeft]));
  replaceChoices(container, fields.map(makeFilterRow));
  choices().forEach(row => { row.scrollLeft = scrolled.get(row.dataset.filterChoices) ?? 0; });
}

function renderChart(field) {
  const label = fieldLabel(field);
  const values = countValues(field).filter(({ count }) => count > 0);
  const maxCount = Math.max(...values.map(({ count }) => count));
  const chart = $('data-chart');
  if (!values.length) {
    const text = t('list.noDistribution', { label });
    chart.replaceChildren(makeElement('p', 'year-chart-empty', text));
    chart.setAttribute('aria-label', text);
    return;
  }
  replaceChoices(chart, values.map(({ value, count }) => {
    const bar = makeElement('span', 'year-chart-bar');
    bar.style.setProperty('--pct', `${count / maxCount * 100}%`);
    const row = makeChoice('year-chart-row', field, value, makeElement('span', '', shownValue(value)),
      makeElement('span', 'year-chart-track', bar), makeElement('span', 'year-chart-count', String(count)));
    row.setAttribute('aria-label', t('list.filterBy', { label, value: shownValue(value), count }));
    return row;
  }));
  chart.setAttribute('aria-label', t('list.distribution', {
    label, values: values.map(({ value, count }) => `${shownValue(value)}: ${count}`).join(', ')
  }));
}

// The options are only replaced when they change: songs updated in the background render this again,
// which would close a selector the user has just opened.
function renderChartSelector(fields) {
  const select = $('distribution-type');
  const options = fields.map(field => new Option(fieldLabel(field), field.id));
  const describe = list => JSON.stringify([...list].map(option => [option.value, option.text]));
  if (describe(select.options) !== describe(options)) select.replaceChildren(...options);
  select.value = state.distributionTypeId;
}

// Filter rows and chart. The release year comes first and can always be filtered.
export function renderFilters() {
  const selected = selectedFields();
  const fields = [DATE_FIELD, ...selected.filter(field => field !== DATE_FIELD)];
  Object.keys(state.filters).filter(id => !fields.some(field => field.id === id)).forEach(id => { delete state.filters[id]; });
  if (!selected.some(field => field.id === state.distributionTypeId)) state.distributionTypeId = selected[0].id;
  renderChartSelector(selected);
  renderChart(findField(state.distributionTypeId));
  renderFilterRows(fields);
}

const showClearButton = () => { $('clear-song-search').hidden = !state.songSearch; };

// For a playlist that was just opened: its search and filters must be visible, because songs are missing.
export function showSavedFilters() {
  $('song-search').value = state.songSearch;
  showClearButton();
  if (Object.keys(state.filters).length) setFiltersOpen(true);
}

// changed: runs when other songs are visible.
export function initFilters(changed) {
  onChange = changed;
  const search = $('song-search');
  const setSearch = text => {
    state.songSearch = text;
    showClearButton();
    onChange();
  };
  search.addEventListener('input', () => setSearch(search.value));
  $('clear-song-search').addEventListener('click', () => {
    search.value = '';
    setSearch('');
    search.focus();
  });
  $('toggle-year-filters').addEventListener('click', () => setFiltersOpen($('year-distribution').hidden));
  $('distribution-type').addEventListener('change', event => {
    state.distributionTypeId = event.currentTarget.value;
    renderFilters();
  });
}
