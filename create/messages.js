// Short messages for the user, next to the control they are about.

import { $ } from '../js/dom.js';

// Messages in the status element with this ID, placed right below its control.
export function sayAt(id, text) {
  $(id).textContent = text;
}

// Page-wide messages (loading, Download) in the status line above the list.
export const say = text => sayAt('status', text);

// Messages about one song show inside its row. The list renders its rows often, so the one message
// element remembers its song, and placeRowMessage() puts it back.
let messageIndex = null;
let statusElement = null;

// Kept as a reference: while the rows are rendered, the element is briefly outside the document.
function rowStatus() {
  statusElement ||= $('song-row-status');
  return statusElement;
}

const songRow = index => document.querySelector(`#song-rows [data-role="song-row"][data-song-index="${index}"]`);

export function sayAtRow(index, text) {
  if (text && !songRow(index)) {
    // The row is filtered out: use the status line above the list.
    clearRowMessage();
    say(text);
    return;
  }
  messageIndex = text ? index : null;
  placeRowMessage();
  rowStatus().textContent = text;
}

// Clears the row message; with index only if it belongs to that song, with text only if it says that.
export function clearRowMessage(index = null, text = null) {
  if (index !== null && index !== messageIndex) return;
  if (text !== null && rowStatus().textContent !== text) return;
  messageIndex = null;
  placeRowMessage();
}

// After rendering the rows: moves the message into the row of its song, or parks it empty below the list.
export function placeRowMessage() {
  const status = rowStatus();
  const row = messageIndex === null ? null : songRow(messageIndex);
  if (row) {
    if (status.parentElement !== row) row.append(status);
    return;
  }
  messageIndex = null;
  status.textContent = '';
  if (status.previousElementSibling !== $('song-rows')) $('song-rows').after(status);
}
