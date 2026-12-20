// Card colors and the selectable card-data fields shown on card fronts.

import {
  formatCompactCurrency, formatCompactNumber, formatDuration, releaseYear
} from './format.js';
import { state, t } from './state.js';

export const CARD_COLORS = [
  { value: '#e8f1f8', foreground: '#172f46', name: 'Blue' },
  { value: '#f8e9e9', foreground: '#42252c', name: 'Rose' },
  { value: '#f1f0d9', foreground: '#34351e', name: 'Yellow' },
  { value: '#e4f1e9', foreground: '#1d382b', name: 'Green' },
  { value: '#f1eaf5', foreground: '#392642', name: 'Purple' }
];

const isCount = value => Number.isInteger(value) && value >= 0;

// Order matters: it is the order of the icons on the card and of the AI prompt fields.
// `property` is the song field, `responseFields` the JSON keys of the AI prompt,
// `editor` describes the in-list input for numeric fields.
// `label` is English and goes into the AI prompt; `uiLabel` is the label shown on the page.
export const CARD_DATA_TYPES = [
  {
    id: 'release-date',
    symbol: 'calendar_today',
    property: 'releaseDate',
    label: yearOnly => yearOnly ? 'Release year' : 'Release date',
    uiLabel: yearOnly => t(yearOnly ? 'data.releaseYear' : 'data.releaseDate'),
    responseFields: yearOnly => [yearOnly ? 'year' : 'release_date'],
    format: (song, yearOnly) => yearOnly ? releaseYear(song.releaseDate) : song.releaseDate
  },
  {
    id: 'duration',
    symbol: 'schedule',
    property: 'durationMs',
    label: () => 'Length',
    uiLabel: () => t('data.length'),
    responseFields: () => ['duration_seconds'],
    format: song => formatDuration(song.durationMs),
    validate: isCount
  },
  {
    id: 'shazam-tags',
    symbol: 'search',
    property: 'shazamTags',
    label: () => 'Shazams',
    uiLabel: () => t('data.shazams'),
    responseFields: () => ['shazam_tags'],
    format: song => formatCompactNumber(song.shazamTags),
    validate: isCount,
    editor: { placeholder: () => t('data.shazamsPlaceholder') }
  },
  {
    id: 'spotify-streams',
    symbol: 'play_arrow',
    property: 'spotifyStreams',
    label: () => 'Streams',
    uiLabel: () => t('data.streams'),
    responseFields: () => ['spotify_streams'],
    format: song => formatCompactNumber(song.spotifyStreams),
    validate: isCount,
    editor: { placeholder: () => t('data.streamsPlaceholder') }
  },
  {
    id: 'units-sold',
    symbol: 'album',
    property: 'unitsSold',
    label: () => 'Units sold',
    uiLabel: () => t('data.unitsSold'),
    responseFields: () => ['units_sold'],
    format: song => formatCompactNumber(song.unitsSold),
    validate: isCount,
    editor: { placeholder: () => t('data.unitsSoldPlaceholder') }
  },
  {
    id: 'peak-chart',
    symbol: 'leaderboard',
    property: 'peakChartPosition',
    label: () => 'Peak',
    uiLabel: () => t('data.peak'),
    responseFields: () => ['peak_chart_position'],
    format: song => song.peakChartPosition == null ? '' : String(song.peakChartPosition),
    validate: position => position === null || (Number.isInteger(position) && position > 0),
    editor: { placeholder: () => t('data.peakPlaceholder') }
  },
  {
    id: 'word-count',
    symbol: 'lyrics',
    property: 'wordCount',
    label: () => 'Words',
    uiLabel: () => t('data.words'),
    responseFields: () => ['word_count'],
    format: song => formatCompactNumber(song.wordCount),
    validate: isCount,
    editor: { placeholder: () => t('data.wordsPlaceholder') }
  },
  {
    id: 'earnings',
    symbol: 'attach_money',
    property: 'estimatedEarningsUsd',
    label: () => 'Est. USD',
    uiLabel: () => t('data.earnings'),
    responseFields: () => ['estimated_earnings_usd'],
    format: song => formatCompactCurrency(song.estimatedEarningsUsd),
    validate: value => typeof value === 'number' && Number.isFinite(value) && value >= 0,
    editor: { placeholder: () => t('data.earningsPlaceholder'), decimal: true }
  }
];

export const RELEASE_DATE_TYPE = CARD_DATA_TYPES[0];

export const { CUSTOM_DATA_LIMITS, MAX_CARD_DATA } = window.chronoCardRenderer;
export const MAX_CUSTOM_TYPES = 12;

// Definitions of custom datapoints from browser storage or database rows.
export function readCustomTypes(entries) {
  return window.chronoCardRenderer.readCustomData(entries)
    .slice(0, MAX_CUSTOM_TYPES)
    .map(({ key, name, icon }) => ({ key, name, icon }));
}

// A custom datapoint in the shape of CARD_DATA_TYPES. It has no AI prompt fields.
const customCardDataType = ({ key, name, icon }) => ({
  id: key,
  custom: true,
  symbol: icon,
  label: () => name,
  uiLabel: () => name,
  format: song => song.customData?.[key] || ''
});

// Built-in types, then the user's own, in card order.
export function cardDataTypes() {
  return [...CARD_DATA_TYPES, ...state.customTypes.map(customCardDataType)];
}

export function findCardDataType(id) {
  return cardDataTypes().find(type => type.id === id);
}

// Song values of custom datapoints (key -> text) read from a saved song.
export function readCustomValues(values) {
  if (!values || typeof values !== 'object') return {};
  return Object.fromEntries(Object.entries(values).filter(([, value]) => typeof value === 'string' && value));
}

// Identifies the selection and the custom datapoints, to notice when cards need an update.
export function cardDataSignature() {
  return JSON.stringify([selectedCardDataTypes().map(type => type.id), state.customTypes.map(type => type.key)]);
}

// Types whose checkbox is ticked in Export settings, in card order.
export function selectedCardDataTypes() {
  const selectedIds = new Set([...document.querySelectorAll('[data-card-data]:checked')]
    .map(input => input.value));
  return cardDataTypes().filter(type => selectedIds.has(type.id));
}

// Value used by the distribution chart and the filters.
export function dataPointValue(song, type) {
  if (type.id === 'release-date') return releaseYear(song.releaseDate) || 'Unknown';
  return type.format(song) || 'Unknown';
}

// Selected values for a card front, with "—" for missing data.
export function cardDataEntries(song, types, yearOnly) {
  return types.map(type => ({
    id: type.id,
    icon: type.symbol,
    label: type.label(yearOnly),
    value: type.format(song, yearOnly) || '—'
  }));
}

export function normalizedCardColor(value) {
  return /^#[\da-f]{6}$/i.test(value || '') ? value : CARD_COLORS[0].value;
}

export function defaultCardColor(index) {
  return CARD_COLORS[index % CARD_COLORS.length].value;
}
