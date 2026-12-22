// The datapoints a card can show, and the card colors. Pure data and functions.
//
// A value exists in three forms: in a song on the create page (`property`), in a database row
// (`column`) and as text in an input. Every field converts between them:
//   format(value, yearOnly)  text on the card, '' without a value
//   toText(value)            text for an input
//   parse(text)              value of an input; `empty` for no text, undefined for invalid text
//   isValid(value)           for values that do not come from an input
//   fromColumn(value), toColumn(value)

import {
  formatCompactCurrency, formatCompactNumber, formatDuration, formatReleaseDate, parseDuration, parseReleaseDate
} from './format.js';

export const CARD_COLORS = [
  { value: '#e8f1f8', foreground: '#172f46' },
  { value: '#f8e9e9', foreground: '#42252c' },
  { value: '#f1f0d9', foreground: '#34351e' },
  { value: '#e4f1e9', foreground: '#1d382b' },
  { value: '#f1eaf5', foreground: '#392642' }
];

export const defaultCardColor = index => CARD_COLORS[index % CARD_COLORS.length].value;
export const normalizeCardColor = value =>
  (/^#[\da-f]{6}$/i.test(value ?? '') ? value.toLowerCase() : CARD_COLORS[0].value);

// palette: colors of the page, see readPalette() in card-renderer.js.
export function cardColors(cardColor, monochrome, palette) {
  if (monochrome) return { background: palette.printBackground, foreground: palette.printForeground };
  const background = normalizeCardColor(cardColor);
  const known = CARD_COLORS.find(color => color.value === background);
  return { background, foreground: known?.foreground ?? palette.printForeground };
}

// ---------- Kinds of values ----------

function numberKind({ pattern, isValid, format, problemKey, inputMode = 'numeric' }) {
  const read = value => (value !== null && value !== '' && isValid(Number(value)) ? Number(value) : null);
  return {
    empty: null,
    inputMode,
    problemKey,
    format,
    isValid,
    toText: value => String(value ?? ''),
    parse(text) {
      const trimmed = text.trim();
      if (!trimmed) return null;
      return pattern.test(trimmed) && isValid(Number(trimmed)) ? Number(trimmed) : undefined;
    },
    fromColumn: (value = null) => read(value),
    toColumn: (value = null) => read(value)
  };
}

const COUNT = numberKind({
  pattern: /^\d+$/,
  isValid: value => Number.isSafeInteger(value) && value >= 0,
  format: formatCompactNumber,
  problemKey: 'list.problemWholeNumber'
});

const POSITION = numberKind({
  pattern: /^\d+$/,
  isValid: value => Number.isSafeInteger(value) && value > 0,
  format: value => String(value ?? ''),
  problemKey: 'fix.problemPosition'
});

const MONEY = numberKind({
  pattern: /^\d+(?:\.\d+)?$/,
  isValid: value => Number.isFinite(value) && value >= 0,
  format: formatCompactCurrency,
  problemKey: 'list.problemNumber',
  inputMode: 'decimal'
});

const DATE = {
  empty: '',
  inputMode: 'text',
  problemKey: 'fix.problemDate',
  format: formatReleaseDate,
  isValid: value => parseReleaseDate(value) !== null,
  toText: value => formatReleaseDate(value),
  parse: text => (!text.trim() || parseReleaseDate(text) ? formatReleaseDate(text) : undefined),
  fromColumn: value => value ?? '',
  toColumn: value => String(value ?? '').trim() || null
};

const DURATION = {
  empty: null,
  inputMode: 'text',
  problemKey: 'list.problemDuration',
  format: formatDuration,
  isValid: COUNT.isValid,
  toText: formatDuration,
  parse: text => (text.trim() ? parseDuration(text) ?? undefined : null),
  fromColumn: parseDuration,
  toColumn: value => formatDuration(value) || null
};

// ---------- Fields ----------

// In the order of the card and of the AI prompt. labelKey: label on the create page,
// statLabelKey: on the play page. aiLabel and aiKey are for the AI prompt, which is always English;
// the length has none, because it comes from Spotify and must never be part of a prompt.
export const CARD_FIELDS = [
  {
    ...DATE, id: 'release-date', icon: 'calendar_today', property: 'releaseDate', column: 'release_date',
    labelKey: 'data.releaseDate', statLabelKey: 'play.stat.releaseDate', placeholderKey: 'data.datePlaceholder',
    aiLabel: 'Release date', aiKey: 'release_date',
    // Used instead of the ones above while only years are shown.
    yearOnly: { labelKey: 'data.releaseYear', placeholderKey: 'data.yearPlaceholder', aiLabel: 'Release year', aiKey: 'year' }
  },
  {
    ...DURATION, id: 'duration', icon: 'schedule', property: 'durationMs', column: 'song_length',
    labelKey: 'data.length', statLabelKey: 'play.stat.songLength', placeholderKey: 'data.lengthPlaceholder'
  },
  {
    ...COUNT, id: 'shazam-tags', icon: 'search', property: 'shazamTags', column: 'shazam_searches',
    labelKey: 'data.shazams', statLabelKey: 'play.stat.shazam', placeholderKey: 'data.shazamsPlaceholder',
    aiLabel: 'Shazams', aiKey: 'shazam_tags'
  },
  {
    ...COUNT, id: 'spotify-streams', icon: 'play_arrow', property: 'spotifyStreams', column: 'spotify_streams',
    labelKey: 'data.streams', statLabelKey: 'play.stat.streams', placeholderKey: 'data.streamsPlaceholder',
    aiLabel: 'Streams', aiKey: 'spotify_streams'
  },
  {
    ...COUNT, id: 'units-sold', icon: 'album', property: 'unitsSold', column: 'units_sold',
    labelKey: 'data.unitsSold', statLabelKey: 'play.stat.unitsSold', placeholderKey: 'data.unitsSoldPlaceholder',
    aiLabel: 'Units sold', aiKey: 'units_sold'
  },
  {
    ...POSITION, id: 'peak-chart', icon: 'leaderboard', property: 'peakChartPosition', column: 'peak_chart_position',
    labelKey: 'data.peak', statLabelKey: 'play.stat.peakChart', placeholderKey: 'data.peakPlaceholder',
    aiLabel: 'Peak', aiKey: 'peak_chart_position'
  },
  {
    ...COUNT, id: 'word-count', icon: 'lyrics', property: 'wordCount', column: 'song_word_count',
    labelKey: 'data.words', statLabelKey: 'play.stat.wordCount', placeholderKey: 'data.wordsPlaceholder',
    aiLabel: 'Words', aiKey: 'word_count'
  },
  {
    ...MONEY, id: 'earnings', icon: 'attach_money', property: 'estimatedEarningsUsd', column: 'estimated_earnings',
    labelKey: 'data.earnings', statLabelKey: 'play.stat.earnings', placeholderKey: 'data.earningsPlaceholder',
    aiLabel: 'Est. USD', aiKey: 'estimated_earnings_usd'
  }
];

export const MAX_CARD_DATA = 8; // values that fit on a card front

// ---------- The user's own datapoints ----------

// Material Symbols Sharp names to choose from. Every name must also be in the icon_names list of the
// Google Fonts link in create/index.html and play/index.html.
export const CUSTOM_DATA_ICONS = [
  'star', 'favorite', 'mood', 'thumb_up', 'person', 'group', 'public', 'translate',
  'location_on', 'flag', 'music_note', 'piano', 'mic', 'headphones', 'radio', 'tv',
  'movie', 'theater_comedy', 'celebration', 'emoji_events', 'speed', 'bolt', 'local_fire_department', 'category'
];
const FALLBACK_ICON = 'category';
export const CUSTOM_DATA_LIMITS = { name: 30, value: 60 }; // characters
export const MAX_CUSTOM_TYPES = 12; // per playlist

const shorten = (value, length) =>
  (typeof value === 'string' ? Array.from(value.trim()).slice(0, length).join('') : '');

// Custom datapoints from the database or browser storage: [{ key, name, icon, value }].
// Drops invalid and repeated entries and replaces icons that are not in the list above.
export function readCustomData(entries) {
  const seen = new Set();
  return (Array.isArray(entries) ? entries : []).flatMap(entry => {
    const key = entry?.key;
    const name = shorten(entry?.name, CUSTOM_DATA_LIMITS.name);
    if (typeof key !== 'string' || !/^custom-[a-z0-9]{1,32}$/.test(key) || !name || seen.has(key)) return [];
    seen.add(key);
    const icon = CUSTOM_DATA_ICONS.includes(entry.icon) ? entry.icon : FALLBACK_ICON;
    return [{ key, name, icon, value: shorten(entry.value, CUSTOM_DATA_LIMITS.value) }];
  });
}

// A datapoint of the user in the shape of CARD_FIELDS. It has a name instead of label keys, no
// property (see fieldValue) and no column.
export const customField = ({ key, name, icon }) => ({
  id: key,
  custom: true,
  name,
  icon,
  empty: '',
  inputMode: 'text',
  format: value => value ?? '',
  isValid: value => typeof value === 'string',
  toText: value => value ?? '',
  parse: text => shorten(text, CUSTOM_DATA_LIMITS.value)
});

// ---------- Values of songs and rows ----------

export const fieldValue = (song, field) =>
  (field.custom ? song.customData?.[field.id] ?? '' : song[field.property] ?? field.empty);

export function setFieldValue(song, field, value) {
  if (field.custom) {
    const { [field.id]: _previous, ...others } = song.customData ?? {};
    song.customData = value ? { ...others, [field.id]: value } : others;
    return;
  }
  song[field.property] = value;
  if (field.id === 'release-date') song.dateEdited = true; // part of the saved format
}

export const rowValue = (row, field) => (field.custom
  ? readCustomData(row.custom_data).find(({ key }) => key === field.id)?.value ?? ''
  : field.fromColumn(row[field.column]));

// The fields a card shows, in order, including selected ones without a value.
// Cards saved without a selection show everything they have.
export function shownFields(row) {
  const fields = [...CARD_FIELDS, ...readCustomData(row.custom_data).map(customField)];
  if (!Array.isArray(row.selected_data)) {
    return fields.filter(field => rowValue(row, field) !== field.empty);
  }
  return [...new Set(row.selected_data)].flatMap(id => fields.find(field => field.id === id) ?? []);
}
