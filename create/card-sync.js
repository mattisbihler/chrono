// Keeps the cards in the database up to date with the songs of the playlist.
//
// Every edit marks its song as `unsaved`, and the mark is saved with the playlist. Only a save that sent the
// latest values removes it, so an edit that could not be saved is sent again when the playlist is opened or
// downloaded. Requests run one after the other. A save never changes what the user entered: a song only takes
// the ID, link and session of its card.

import { createCardsApi, rowFromSong, songFromRow } from '../js/cards-api.js';
import { formatDuration } from '../js/format.js';
import { t } from '../js/i18n.js';
import { supabase } from '../js/supabase.js';
import { scheduleCardPreview } from './card-preview.js';
import { say } from './messages.js';
import { scheduleSave } from './saved-playlist.js';
import { selectedFields, state } from './state.js';

const SELECTION_DELAY_MS = 800;
// Errors with a message of their own. All others show the details of the database.
const PROBLEM_KEYS = {
  nodatabase: 'db.noSupabase',
  missingInserted: 'db.missingInserted',
  invalidOwnership: 'db.invalidOwnership',
  invalidArtists: 'db.invalidArtists'
};

const cards = createCardsApi(supabase);
let cardUrlPrefix = '';
let queue = Promise.resolve();
const waiting = new Map(); // song -> promise of its save that has not started yet
let selectionTimer = 0;

// prefix: address of the play page up to the card ID. It is what the QR codes contain.
export function initCardSync(prefix) {
  cardUrlPrefix = prefix;
}

function databaseProblem(error, key) {
  console.error('A request to the card database failed.', error);
  return new Error(t(PROBLEM_KEYS[error.code] ?? key, { details: error.message, id: error.message }));
}

// Runs a task after the ones before it, also when they failed.
function enqueue(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

// Resolves when no request is running or waiting any more, also not one that followed from another.
export async function savesSettled() {
  let settled = null;
  while (settled !== queue) {
    settled = queue;
    await settled;
  }
}

const customKeys = () => state.customTypes.map(({ key }) => key);
const hasCustomValues = song => Object.keys(song.customData ?? {}).length > 0;

export const cardRow = song => rowFromSong(song, {
  playlistName: state.playlist.name,
  customTypes: state.customTypes,
  selectedIds: selectedFields().map(field => field.id)
});

// ---------- Cards for songs ----------

export const hasCard = song => Boolean(song.id && song.url);
// False for cards that saving may replace with a new one, which has another QR code.
export const hasOwnCard = song => hasCard(song) && song.sessionId === state.playlist.sessionId;

const cardUrl = id => cardUrlPrefix + encodeURIComponent(id);
const assignCard = (song, id) => Object.assign(song, { id, url: cardUrl(id), sessionId: state.playlist.sessionId });

// The link in the QR code always belongs to the card, also in a playlist imported from a file.
export function renewCardLinks() {
  state.songs.filter(song => song.id).forEach(song => { song.url = cardUrl(song.id); });
}

// Gives a song its card from the database, with the values of the card unless the song was edited.
function adoptCard(song, row) {
  if (!song.unsaved) {
    const values = songFromRow(row);
    // The card only has full seconds, if any. The exact length is still right unless the user changed it.
    const length = formatDuration(values.durationMs);
    if (!length || length === formatDuration(song.durationMs)) values.durationMs = song.durationMs;
    if (!Array.isArray(row.custom_data) && hasCustomValues(song)) {
      // A card from before custom datapoints: the values in this browser are the only copy.
      values.customData = song.customData;
      state.customDataUnsaved = true;
    }
    Object.assign(song, values, { dateEdited: true });
  }
  assignCard(song, row.id);
}

// The cards of this playlist in the database, oldest first.
export function fetchCards(sessionId) {
  return cards.cardsOfSession(sessionId).catch(error => { throw databaseProblem(error, 'db.ownershipFailed'); });
}

// Removes the first match from the list and returns it.
export function takeFirst(items, matches) {
  const index = items.findIndex(matches);
  return index < 0 ? null : items.splice(index, 1)[0];
}

// Gives every song a card: one of these rows with the same Spotify song, or else a new one.
// A row is used once, so a song that is in the playlist twice has two cards.
export async function linkCards(songs, rows) {
  const free = [...rows];
  const without = [];
  try {
    songs.forEach(song => {
      const row = takeFirst(free, card => card.spotify_id === song.spotifyId);
      if (row) adoptCard(song, row);
      else without.push(song);
    });
    const inserted = await cards.insertCards(without.map(cardRow), state.playlist.sessionId);
    without.forEach((song, index) => assignCard(song, inserted[index].id));
  } catch (error) {
    throw databaseProblem(error, 'db.insertFailed');
  }
}

// ---------- Saving ----------

// Everything a save sends, except what other requests take care of.
const savedValues = row => JSON.stringify({ ...row, id: null, selected_data: null });

async function saveNow(song) {
  const { sessionId } = state.playlist;
  const row = cardRow(song);
  if (!row.title) throw new Error(t('db.titleEmpty'));
  const isUpdated = hasOwnCard(song) && await cards.updateCard(row, sessionId)
    .catch(error => { throw databaseProblem(error, 'db.updateFailed'); });
  if (!isUpdated) {
    // Not a card of this browser, or it has none yet: the edit becomes a new card.
    const [copy] = await cards.insertCards([row], sessionId)
      .catch(error => { throw databaseProblem(error, 'db.copyFailed'); });
    assignCard(song, copy.id);
    scheduleCardPreview();
  }
  if (savedValues(row) === savedValues(cardRow(song))) delete song.unsaved;
  scheduleSave();
}

// Saves an edited song. While it waits for its turn, further edits of it need no request of their own.
// Resolves to false on failure, after report(text) told the user.
export async function saveSong(song, report = say) {
  song.unsaved = true;
  scheduleSave();
  if (!waiting.has(song)) {
    waiting.set(song, enqueue(() => {
      waiting.delete(song);
      return saveNow(song);
    }));
  }
  try {
    await waiting.get(song);
  } catch (error) {
    report(`${t('common.error', { message: error.message })} ${t('db.savedLater')}`);
    return false;
  }
  if (!cards.storesCardData() && hasCustomValues(song)) {
    state.customDataUnsaved = true;
    report(t('db.customNotSaved'));
  }
  return true;
}

// Saves to all cards at once which datapoints they show. An old database cannot store that: then
// savedCardData stays as it is, so the selection is sent again when the playlist is opened the next time.
async function saveSelection(report) {
  const selectedIds = selectedFields().map(field => field.id);
  const signature = JSON.stringify([selectedIds, customKeys()]);
  if (state.savedCardData === signature && !state.customDataUnsaved) return;
  const isStored = await cards.setCardData(state.playlist.sessionId, selectedIds, customKeys())
    .catch(error => { throw databaseProblem(error, 'db.selectionFailed'); });
  if (!isStored) {
    if (state.customTypes.length) report(t('db.customNotSaved'));
    return;
  }
  state.savedCardData = signature;
  if (state.customDataUnsaved) state.songs.filter(hasCustomValues).forEach(song => { song.unsaved = true; });
  state.customDataUnsaved = false;
  scheduleSave();
}

async function linkMissingCards() {
  const isLinked = song => song.id && song.sessionId;
  const songs = state.songs.filter(song => !isLinked(song) && song.spotifyId);
  if (!songs.length) return;
  const used = new Set(state.songs.filter(isLinked).map(({ id }) => id));
  await linkCards(songs, (await fetchCards(state.playlist.sessionId)).filter(({ id }) => !used.has(id)));
  scheduleSave();
}

// Sends everything the database misses: cards of songs without one, the selection and unsaved edits.
export async function syncCards(report = say) {
  if (!supabase) return;
  clearTimeout(selectionTimer);
  try {
    await enqueue(linkMissingCards);
    await enqueue(() => saveSelection(report));
  } catch (error) {
    report(t('common.error', { message: error.message }));
    return;
  }
  await Promise.all(state.songs.filter(song => song.unsaved).map(song => saveSong(song, report)));
}

// Combines quick changes of the selection into one request.
export function scheduleSelectionSync(report) {
  clearTimeout(selectionTimer);
  selectionTimer = setTimeout(() => syncCards(report), SELECTION_DELAY_MS);
}
