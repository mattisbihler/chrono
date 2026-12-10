// "AI export": batch research prompts for card data and merging the pasted JSON answers.

import { selectedCardDataTypes } from './card-data.js';
import { saveCard } from './cards-db.js';
import { renderSongList } from './song-list.js';
import { $, sayAt, state } from './state.js';

const NO_SEARCH_BATCH_SIZE = 20; // larger batches must be answered without searching
const BATCH_SIZES = ['all', '5', '10', '20', '50'];

const responseFields = (types, yearOnly) => types.flatMap(type => type.responseFields(yearOnly));

function setPromptStatus(text) {
  $('ai-prompt-status').textContent = text;
}

// Song length comes from Spotify and is never part of a prompt.
export function aiPromptTypes(types = selectedCardDataTypes()) {
  return types.filter(type => type.id !== 'duration');
}

export function isBatchSize(value) {
  return BATCH_SIZES.includes(value);
}

function batchSize() {
  const value = $('ai-batch-size').value;
  return value === 'all' ? Math.max(state.songs.length, 1) : Number(value);
}

function batchStart() {
  return Number($('ai-batch').value) || 0;
}

// Prompt text for songs [startIndex, startIndex + size). Pure apart from its arguments.
export function buildAiPrompt({ songs, startIndex, size, types, yearOnly }) {
  const hasType = id => types.some(type => type.id === id);
  const tracks = songs.slice(startIndex, startIndex + size).map((song, offset) => (
    { id: startIndex + offset + 1, name: song.title, artist: song.artist }
  ));

  const fields = responseFields(types, yearOnly);
  const hasField = pattern => fields.some(field => pattern.test(field));

  const sample = { id: tracks[0]?.id || 1, name: 'Song title', artist: 'Artist' };
  const sampleValues = {
    year: '1984',
    release_date: '06/1984',
    duration_seconds: 213,
    peak_chart_position: 5,
    estimated_earnings_usd: 100000
  };
  fields.forEach(field => {
    sample[field] = sampleValues[field] ?? 1000;
  });

  const requestedData = types.map(type => `- ${type.label(yearOnly)}: ${type.responseFields(yearOnly).join(', ')}`);

  const hasDate = hasType('release-date');
  const noSearch = tracks.length > NO_SEARCH_BATCH_SIZE;
  const dateField = yearOnly ? 'year' : 'release_date';
  const dateFormat = yearOnly ? 'YYYY' : 'MM/YYYY';
  const researchRules = noSearch
    ? [
      '- Do not search the web, use external sources, or perform any other research. Answer using only your existing knowledge.',
      '- If you do not know a value or are not confident in it, return null.'
    ]
    : [
      hasDate && `- Release date: For well-known songs, answer from your own knowledge without searching${yearOnly ? '' : ' if you are sure of both month and year'}. Search only if you are unsure, the song is obscure, or it may be newer than your knowledge.`,
      types.some(type => type.id !== 'release-date') && '- Other data: Use your knowledge only for stable facts you are confident about. Search for anything that changes over time (counts, sales, chart positions, earnings), preferring official sources.',
      '- Answer what you know first, then search only to fill gaps.',
      '- If a value is still uncertain after research, return null.'
    ];

  const fieldRules = [
    hasDate && noSearch && yearOnly
      ? '- year: String "YYYY". Always use the earliest known year the underlying musical work was originally composed or first released, not the year of this specific performance, recording, cover, or orchestral arrangement.'
      : hasDate && `- ${dateField}: String "${dateFormat}". The date this artist's version was first released, not a reissue, remaster or compilation. A cover or new arrangement gets its own date, not the date the work was composed.`,
    hasType('duration') && '- Duration: whole seconds.',
    hasField(/word/i) && '- Word count: count the words in the lyrics. Never quote or return lyrics.',
    hasField(/shazam/i) && '- Shazam: cumulative recognitions, if publicly available.',
    hasField(/unit|sold|sales/i) && '- Units sold: documented sales or certifications, not estimates.',
    hasField(/chart/i) && '- Chart: best peak position only, as a positive integer.',
    hasField(/earnings/i) && '- Earnings: USD, only if a credible public estimate exists.',
    '- Numeric values are plain JSON numbers without commas or suffixes.'
  ];

  const lines = rules => rules.filter(Boolean).join('\n');

  return `Fill in the selected data fields for each song below.

SELECTED FIELDS (label: JSON keys)
${requestedData.join('\n')}

HOW TO GET THE DATA
${lines(researchRules)}

FIELD RULES
${lines(fieldRules)}

OUTPUT
Return only a JSON array with one object per input song, in the same order. Copy id, name and artist exactly from the input. The id is the song's original one-based playlist position. Include every selected field with its updated value. Do not include extra fields, sources, explanations or Markdown.

Example: ${JSON.stringify([sample])}

SONGS
${JSON.stringify(tracks, null, 2)}`;
}

export function renderAiBatches() {
  const select = $('ai-batch');
  const size = batchSize();
  const count = Math.ceil(state.songs.length / size);
  $('ai-batch-picker').hidden = $('ai-batch-size').value === 'all';
  select.replaceChildren(...Array.from({ length: count }, (_, batch) => {
    const start = batch * size;
    const option = document.createElement('option');
    option.value = String(start);
    option.textContent = `Batch ${batch + 1} (${start + 1}–${Math.min(start + size, state.songs.length)})`;
    return option;
  }));
  select.value = '0';
}

// Hides the response field; a new prompt has to be copied first.
export function resetAiPrompt() {
  state.aiPrompt = null;
  $('ai-years').value = '';
  $('ai-response').hidden = true;
  setPromptStatus('');
}

// Called when the batch or the requested data changes after a prompt was copied.
// statusId: the status element below the control that was changed.
export function invalidateAiPrompt(message, statusId = 'ai-prompt-status') {
  if (!state.aiPrompt) return false;
  resetAiPrompt();
  sayAt(statusId, message);
  return true;
}

async function copyAiPrompt() {
  $('ai-response').hidden = false;
  sayAt('export-settings-status', '');
  sayAt('ai-import-status', '');
  setPromptStatus('');
  const types = aiPromptTypes();
  const { yearOnly } = state.settings;
  const startIndex = batchStart();
  const size = batchSize();
  const songIndices = state.songs.slice(startIndex, startIndex + size).map((_, offset) => startIndex + offset);
  state.aiPrompt = { selectedTypes: types, yearOnly, songIndices };
  try {
    await navigator.clipboard.writeText(buildAiPrompt({ songs: state.songs, startIndex, size, types, yearOnly }));
    const batchNumber = Math.floor(startIndex / size) + 1;
    const batchCount = Math.ceil(state.songs.length / size);
    setPromptStatus(`Batch ${batchNumber} of ${batchCount} copied. Paste its JSON response below to merge the selected data.`);
  } catch {
    setPromptStatus('Could not access the clipboard. Allow clipboard access and try again; the JSON response field is ready below.');
  }
}

function validSources(sources, requestedFields) {
  if (sources === undefined) return true;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return false;
  return Object.entries(sources).every(([field, source]) => {
    if (!requestedFields.includes(field)) return false;
    if (source === null) return true;
    if (typeof source !== 'string') return false;
    try {
      return ['http:', 'https:'].includes(new URL(source).protocol);
    } catch {
      return false;
    }
  });
}

function validFieldValue(field, value, types, yearOnly) {
  if (value === null) return true;
  if (field === 'year') return typeof value === 'string' && /^\d{4}$/.test(value);
  if (field === 'release_date') return typeof value === 'string' && /^(0[1-9]|1[0-2])\/\d{4}$/.test(value);
  const type = types.find(item => item.responseFields(yearOnly).includes(field));
  return Boolean(type?.validate?.(value));
}

// Checks every record against the copied batch. Returns the matched songs or null.
function matchRecords(records, prompt) {
  const { selectedTypes: types, yearOnly } = prompt;
  const fields = responseFields(types, yearOnly);
  const requested = new Set(prompt.songIndices);
  const seen = new Set();
  const updates = [];
  for (const record of records) {
    const index = Number(record?.id) - 1;
    const song = state.songs[index];
    const valid = Number.isInteger(index) && song && requested.has(index) && !seen.has(index) &&
      validSources(record?.sources, fields) &&
      record.name === song.title && record.artist === song.artist &&
      fields.every(field => Object.hasOwn(record, field) && validFieldValue(field, record[field], types, yearOnly));
    if (!valid) return null;
    seen.add(index);
    updates.push({ song, record });
  }
  return updates;
}

// Writes non-null values into the songs. Returns how many values changed.
function applyRecords(updates, { selectedTypes: types, yearOnly }) {
  let count = 0;
  updates.forEach(({ song, record }) => {
    types.forEach(type => {
      const value = record[type.responseFields(yearOnly)[0]];
      if (value === null) return;
      if (type.id === 'release-date') song.dateEdited = true;
      song[type.property] = value;
      count += 1;
    });
    if (record.sources && typeof record.sources === 'object' && !Array.isArray(record.sources)) {
      song.dataSources = { ...(song.dataSources || {}), ...record.sources };
    }
  });
  return count;
}

// Import results and errors show below the Merge batch data button.
const sayImportStatus = text => sayAt('ai-import-status', text);

async function importAiResponse() {
  let records;
  try {
    const parsed = JSON.parse($('ai-years').value.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''));
    records = Array.isArray(parsed) ? parsed : parsed?.songs;
  } catch {
    sayImportStatus('Could not parse the response. Paste a JSON array from the AI prompt.');
    return;
  }
  if (!Array.isArray(records) || !records.length) {
    sayImportStatus('No card data records found. Paste a JSON array from the AI prompt.');
    return;
  }
  const prompt = state.aiPrompt;
  if (!prompt) {
    sayImportStatus('Copy a batch prompt before importing its response.');
    return;
  }
  const updates = matchRecords(records, prompt);
  if (!updates) {
    sayImportStatus('Import stopped: each record must match a song in the copied batch by ID, name, and artist, and include its selected fields. Counts must be non-negative integers, chart positions positive integers, earnings non-negative numbers, and dates in the requested format (or null). No songs were changed.');
    return;
  }
  const count = applyRecords(updates, prompt);
  renderSongList();
  const saved = await Promise.all(updates.map(({ song }) => saveCard(song, sayImportStatus)));
  if (saved.includes(false)) return; // the save error is already shown
  sayImportStatus(`Imported ${count} selected data value${count === 1 ? '' : 's'} across ${updates.length} song${updates.length === 1 ? '' : 's'}.`);
}

export function initAiExport() {
  $('copy-ai-prompt').addEventListener('click', copyAiPrompt);
  $('import-ai-years').addEventListener('click', () => {
    importAiResponse().catch(error => {
      console.error('Could not import card data.', error);
      sayImportStatus(`Error: ${error.message}`);
    });
  });
  $('ai-batch').addEventListener('change', () => {
    invalidateAiPrompt('Batch changed. Copy its prompt before importing data.');
  });
  $('ai-batch-size').addEventListener('change', () => {
    invalidateAiPrompt('Batch size changed. Copy a new batch prompt before importing.');
    renderAiBatches();
  });
}
