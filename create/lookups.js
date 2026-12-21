// The lookup buttons beside datapoints: explain what happens, ask, and then look up the value of every song,
// with a progress bar. Nothing is looked up without a click.

import { fieldValue, setFieldValue } from '../js/card-fields.js';
import { $ } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { saveSong } from './card-sync.js';
import { lookupReleaseDate, lookupWordCount } from './lookup-sources.js';
import { sayAt } from './messages.js';
import { refreshSongList } from './song-list.js';
import { findField, state } from './state.js';

const LOOKUPS = { 'release-date': lookupReleaseDate, 'word-count': lookupWordCount };

let askedType = null;  // the datapoint waiting for a confirmation
let activeRun = null;  // { type, updated, noMatch, unavailable }
let refreshFrame = 0;

const sayStatus = text => sayAt('data-pull-status', text);
const buttons = () => [...document.querySelectorAll('[data-role="data-pull"]')];
const focusButton = type => buttons().find(button => button.dataset.type === type).focus();

function ask(type) {
  askedType = type;
  sayStatus('');
  $('data-pull-question').textContent = t(`pull.question.${type}`, { count: state.songs.length });
  $('data-pull-confirm').hidden = false;
  $('data-pull-cancel').focus();
}

function closeQuestion() {
  $('data-pull-confirm').hidden = true;
  return askedType;
}

function showProgress(type, checked) {
  const total = state.songs.length;
  const text = t(`pull.progress.${type}`, { checked, total });
  const bar = $('data-pull-bar');
  $('data-pull-label').textContent = text;
  bar.setAttribute('aria-valuemax', String(total));
  bar.setAttribute('aria-valuenow', String(checked));
  bar.setAttribute('aria-valuetext', text);
  bar.style.setProperty('--pct', `${checked / total * 100}%`);
}

// Saved answers arrive all at once: the list is only rendered once for them.
function refreshSoon() {
  refreshFrame ||= requestAnimationFrame(() => {
    refreshFrame = 0;
    refreshSongList();
  });
}

// Looks up all songs one by one. Values the user changes meanwhile are kept.
async function lookUpSongs(run) {
  const field = findField(run.type);
  const before = state.songs.map(song => fieldValue(song, field));
  const saves = [];
  for (const [index, song] of state.songs.entries()) {
    const canSearch = song.title && song.primaryArtist;
    const value = canSearch ? await LOOKUPS[run.type](song, () => run !== activeRun) : '';
    if (run !== activeRun) return;
    if (value === null) run.unavailable += 1;
    else if (value === '') run.noMatch += 1;
    else if (fieldValue(song, field) === before[index] && value !== field.parse(field.toText(before[index]))) {
      setFieldValue(song, field, value);
      saves.push(saveSong(song, sayStatus));
      run.updated += 1;
      refreshSoon();
    }
    showProgress(run.type, index + 1);
  }
  const isSaved = !(await Promise.all(saves)).includes(false);
  // When a save failed, its message stays.
  if (run === activeRun) finish(isSaved ? t('pull.done', run) : null);
}

function start(type) {
  const run = { type, updated: 0, noMatch: 0, unavailable: 0 };
  activeRun = run;
  sayStatus('');
  buttons().forEach(button => { button.disabled = true; });
  showProgress(type, 0);
  $('data-pull-progress').hidden = false;
  $('data-pull-stop').focus();
  lookUpSongs(run).catch(error => {
    console.error('Could not look up card data.', error);
    if (run === activeRun) finish(t('common.error', { message: error.message }));
  });
}

function finish(message) {
  const { type } = activeRun;
  const hadFocus = $('data-pull-progress').contains(document.activeElement);
  activeRun = null;
  refreshSongList();
  $('data-pull-progress').hidden = true;
  buttons().forEach(button => { button.disabled = false; });
  if (hadFocus) focusButton(type);
  if (message !== null) sayStatus(message);
}

export function initLookups() {
  buttons().forEach(button => button.addEventListener('click', () => ask(button.dataset.type)));
  $('data-pull-cancel').addEventListener('click', () => focusButton(closeQuestion()));
  $('data-pull-start').addEventListener('click', () => start(closeQuestion()));
  $('data-pull-stop').addEventListener('click', () => finish(t('pull.cancelled', activeRun)));
}
