// Shared create-page state and tiny DOM helpers used by every module.

export const $ = id => document.getElementById(id);

// Text in the page language (js/i18n.js). User data is never passed through it.
export const t = (key, params) => window.chronoI18n.t(key, params);

// Page-wide messages (loading, Download) in the status line above the list.
export function say(text) {
  $('status').textContent = text;
}

// Messages about one control, in the status element (id) placed right below it.
export function sayAt(id, text) {
  $(id).textContent = text;
}

// Messages about one song (editing, preview) show inside its row. The list re-renders its
// rows often, so the message remembers its song and placeRowMessage() puts it back.
let rowMessageIndex = null;
let rowStatusElement = null;

// Kept as a reference: while the rows re-render, the element is briefly outside the document.
function rowStatus() {
  rowStatusElement ||= $('song-row-status');
  return rowStatusElement;
}

function songRow(index) {
  return document.querySelector(`#song-rows [data-role="song-row"][data-song-index="${index}"]`);
}

export function sayAtRow(index, text) {
  if (text && !songRow(index)) {
    // The row is filtered out or gone: fall back to the status line above the list.
    clearRowMessage();
    say(text);
    return;
  }
  rowMessageIndex = text ? index : null;
  placeRowMessage();
  rowStatus().textContent = text;
}

// Clears the row message; with index, only if it belongs to that song (and has that text).
export function clearRowMessage(index = null, text = null) {
  const status = rowStatus();
  if (index !== null && index !== rowMessageIndex) return;
  if (text !== null && status.textContent !== text) return;
  rowMessageIndex = null;
  status.textContent = '';
  placeRowMessage();
}

// After rendering the rows: move the row message into its song's row, or park it below the list.
export function placeRowMessage() {
  const status = rowStatus();
  const row = rowMessageIndex === null ? null : songRow(rowMessageIndex);
  if (row) {
    if (status.parentElement !== row) row.append(status);
    return;
  }
  if (rowMessageIndex !== null) {
    rowMessageIndex = null;
    status.textContent = '';
  }
  if (status.previousElementSibling !== $('song-rows')) $('song-rows').after(status);
}

export const config = {
  // Set once by app.js; the literal lives there because deploy and dev tooling rewrite it.
  cardUrlPrefix: ''
};

export const state = {
  songs: [],
  playlist: { id: null, sessionId: null, name: '', url: '' },
  settings: {
    monochrome: false,
    duplex: false,
    singleArtist: false,
    cardSpacing: false,
    yearOnly: true,
    coverCard: false
  },
  // The user's own datapoints: { key, name, icon }. Songs hold their values in customData[key].
  customTypes: [],
  // Selection last saved to the playlist's cards (cardDataSignature), and whether values of
  // custom datapoints are still only in this browser.
  savedCardData: null,
  customDataUnsaved: false,
  // Active list filters: card-data type id -> value ("release-date" holds the year filter).
  filters: {},
  distributionTypeId: 'release-date',
  // The batch whose prompt was copied last: { selectedTypes, yearOnly, songIndices }.
  aiPrompt: null,
  // Bumped whenever another playlist becomes active, so stale async work can stop.
  loadRevision: 0
};

export function cardUrl(id) {
  return `${config.cardUrlPrefix}${encodeURIComponent(id)}`;
}
