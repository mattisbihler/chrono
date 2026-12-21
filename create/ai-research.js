// "AI research": copies a prompt for a batch of the selected songs and merges the pasted answer.

import { $ } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { applyRecords, checkRecords, describeProblems, readRecords } from './ai-import.js';
import { buildAiPrompt } from './ai-prompt.js';
import { saveSong } from './card-sync.js';
import { sayAt } from './messages.js';
import { renderSongList } from './song-list.js';
import { allFields, selectedFields, state } from './state.js';

const sayPrompt = text => sayAt('ai-prompt-status', text);
const sayImport = text => sayAt('ai-import-status', text);

// The selected songs with their positions in the playlist, cut into batches.
function batches() {
  const selected = state.songs.map((song, index) => ({ song, index })).filter(({ song }) => song.selected);
  const size = state.ai.batchSize === 'all' ? Math.max(selected.length, 1) : Number(state.ai.batchSize);
  return Array.from({ length: Math.ceil(selected.length / size) },
    (_, number) => ({ number: number + 1, start: number * size, songs: selected.slice(number * size, (number + 1) * size) }));
}

export function renderAiResearch() {
  const { ai } = state;
  const list = batches();
  if (!list.some(({ start }) => start === ai.batch)) ai.batch = 0;
  $('ai-batch-size').value = ai.batchSize;
  $('ai-batch-picker').hidden = ai.batchSize === 'all' || !list.length;
  $('ai-batch').replaceChildren(...list.map(({ number, start, songs }) =>
    new Option(t('ai.batch', { number, start: start + 1, end: start + songs.length }), start)));
  $('ai-batch').value = String(ai.batch);
  $('ai-response').hidden = !ai.responseVisible;
  $('ai-years').value = ai.response;
}

// After the songs, the datapoints or the date format changed: the copied prompt no longer fits, so a new
// one is needed before importing. Explains it below the control that was changed; returns whether it did.
export function invalidateAiPrompt(text, statusId = 'ai-prompt-status') {
  const hadPrompt = Boolean(state.ai.prompt);
  sayPrompt('');
  if (hadPrompt) {
    Object.assign(state.ai, { prompt: null, response: '', responseVisible: false });
    sayImport('');
    sayAt(statusId, text);
  }
  renderAiResearch();
  return hadPrompt;
}

async function copyPrompt() {
  sayPrompt('');
  sayImport('');
  sayAt('export-settings-status', ''); // may ask for a new prompt
  const list = batches();
  const batch = list.find(({ start }) => start === state.ai.batch);
  // The length comes from Spotify and the user's own datapoints are entered by hand: the AI gets neither.
  const fields = selectedFields().filter(field => field.aiKey);
  if (!batch || !fields.length) {
    sayPrompt(t(batch ? 'ai.noTypes' : 'create.selectSong'));
    return;
  }
  const { yearOnly } = state.settings;
  state.ai.prompt = {
    selectedTypeIds: fields.map(field => field.id), yearOnly, songIndices: batch.songs.map(({ index }) => index)
  };
  state.ai.responseVisible = true;
  renderAiResearch();
  const tracks = batch.songs.map(({ song, index }) => ({ id: index + 1, name: song.title, artist: song.artist }));
  try {
    await navigator.clipboard.writeText(buildAiPrompt({ tracks, fields, yearOnly }));
    sayPrompt(t('ai.copied', { number: batch.number, count: list.length }));
  } catch {
    sayPrompt(t('ai.clipboardFailed'));
  }
}

async function importAnswer() {
  const { prompt } = state.ai;
  const records = readRecords(state.ai.response);
  if (records === undefined) return sayImport(t('ai.parseFailed'));
  if (!Array.isArray(records) || !records.length) return sayImport(t('ai.noRecords'));
  if (!prompt) return sayImport(t('ai.copyFirst'));
  const request = { ...prompt, fields: allFields().filter(field => prompt.selectedTypeIds.includes(field.id)) };
  const { updates, problems } = checkRecords(records, request, state.songs);
  if (problems.length) return sayImport(describeProblems(problems));

  const count = applyRecords(updates, request);
  sayImport('');
  const saves = updates.map(({ song }) => saveSong(song, sayImport));
  renderSongList();
  // When a save failed, its message stays.
  if (!(await Promise.all(saves)).includes(false)) sayImport(t('ai.imported', { count, songs: updates.length }));
}

export function initAiResearch() {
  $('copy-ai-prompt').addEventListener('click', copyPrompt);
  $('import-ai-years').addEventListener('click', importAnswer);
  $('ai-years').addEventListener('input', event => { state.ai.response = event.currentTarget.value; });
  $('ai-batch').addEventListener('change', event => {
    state.ai.batch = Number(event.currentTarget.value);
    invalidateAiPrompt(t('ai.batchChanged'));
  });
  $('ai-batch-size').addEventListener('change', event => {
    state.ai.batchSize = event.currentTarget.value;
    invalidateAiPrompt(t('ai.batchSizeChanged'));
  });
}
