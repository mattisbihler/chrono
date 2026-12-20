// The lookup buttons next to datapoints in "Show on card fronts": explain what happens, ask, then
// fetch the values of all songs one by one with a progress bar. Nothing is looked up without a click.

import { saveCard } from './cards-db.js';
import { formatReleaseDate } from './format.js';
import { lookupWordCount } from './lyrics.js';
import { lookupOriginalDate } from './musicbrainz.js';
import { refreshSongList } from './song-list.js';
import { $, sayAt, state, t } from './state.js';
import { savePlaylistState } from './storage.js';

// Datapoint ID -> its song field and lookup. A lookup resolves to the value, '' without a match,
// null when the service could not be reached, or undefined when it was cancelled.
const SOURCES = {
  'release-date': { property: 'releaseDate', lookup: lookupOriginalDate, read: formatReleaseDate },
  'word-count': { property: 'wordCount', lookup: lookupWordCount, read: count => count }
};

const sayStatus = text => sayAt('data-pull-status', text);
const pullButtons = () => [...document.querySelectorAll('[data-role="data-pull"]')];
const pullButton = typeId => pullButtons().find(button => button.dataset.type === typeId);

let askedTypeId = null; // the datapoint waiting for a confirmation

function closeQuestion() {
  const typeId = askedTypeId;
  askedTypeId = null;
  $('data-pull-confirm').hidden = true;
  return typeId;
}

function askToPull(typeId) {
  askedTypeId = typeId;
  sayStatus('');
  $('data-pull-question').textContent = t(`pull.question.${typeId}`, { count: state.songs.length });
  $('data-pull-confirm').hidden = false;
  $('data-pull-cancel').focus();
}

function showProgress(typeId, checked, total) {
  const text = t(`pull.progress.${typeId}`, { checked, total });
  const bar = $('data-pull-bar');
  $('data-pull-progress').hidden = false;
  $('data-pull-label').textContent = text;
  bar.setAttribute('aria-valuemax', String(total));
  bar.setAttribute('aria-valuenow', String(checked));
  bar.setAttribute('aria-valuetext', text);
  bar.style.setProperty('--pct', `${checked / total * 100}%`);
}

// While the user is in a field of the list, the rows are not rendered again: update the one input.
function showValue(index, typeId, value) {
  const input = $('song-rows')
    .querySelector(`[data-role="song-row"][data-song-index="${index}"] [data-field="${typeId}"]`);
  if (!input || input === document.activeElement) return;
  input.value = String(value);
  input.defaultValue = input.value;
}

// Replaces the values of all songs that have a match. Values edited while this runs are kept.
// Returns the counts for the summary, or null when another playlist became active.
async function pullValues(typeId) {
  const { property, lookup, read } = SOURCES[typeId];
  const revision = state.loadRevision;
  const isCancelled = () => revision !== state.loadRevision;
  const songs = state.songs;
  const before = songs.map(song => song[property]);
  const counts = { updated: 0, noMatch: 0, unavailable: 0, saveFailed: false };

  showProgress(typeId, 0, songs.length);
  for (const [index, song] of songs.entries()) {
    const found = song.title && song.primaryArtist ? await lookup(song, isCancelled) : '';
    if (isCancelled()) return null;
    if (found === null) counts.unavailable += 1;
    else if (found === '') counts.noMatch += 1;
    else if (song[property] === before[index] && song[property] !== read(found)) {
      song[property] = read(found);
      showValue(index, typeId, song[property]);
      refreshSongList();
      const saved = await saveCard(song, sayStatus);
      if (isCancelled()) return null;
      if (saved) counts.updated += 1;
      else counts.saveFailed = true;
    }
    showProgress(typeId, index + 1, songs.length);
  }
  return counts;
}

async function runPull(typeId) {
  pullButtons().forEach(button => { button.disabled = true; });
  try {
    const counts = await pullValues(typeId);
    savePlaylistState();
    // A save error is already shown.
    if (counts && !counts.saveFailed) sayStatus(t('pull.done', counts));
  } catch (error) {
    console.error('Could not look up card data.', error);
    sayStatus(t('common.error', { message: error.message }));
  } finally {
    $('data-pull-progress').hidden = true;
    pullButtons().forEach(button => { button.disabled = false; });
  }
}

export function initDataPull() {
  pullButtons().forEach(button => button.addEventListener('click', () => askToPull(button.dataset.type)));
  $('data-pull-cancel').addEventListener('click', () => pullButton(closeQuestion()).focus());
  $('data-pull-start').addEventListener('click', () => runPull(closeQuestion()));
}
