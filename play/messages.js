// The message block of the play page: a text and one button.
// Every message has an owner, so that one part of the page cannot remove the message of another.

import { $, role } from '../js/dom.js';
import { t } from '../js/i18n.js';

// The most important first. Only the first message is shown; the others wait below it.
// settings: a problem with the device list. motion: what to do before the music starts. connection: no
// connection to Spotify or the device. playback: other problems of a song. camera: the scanner cannot run.
// page: card and sign-in.
const OWNERS = ['settings', 'motion', 'connection', 'playback', 'camera', 'page'];

export function createMessages() {
  const block = role('play-message');
  const main = block.parentElement;
  const text = $('message');
  const button = role('message-action');
  const messages = new Map();
  const shownMessage = () => messages.get(OWNERS.find(owner => messages.has(owner)));

  function render() {
    const shown = shownMessage();
    const content = !shown ? '' : typeof shown.text === 'function' ? shown.text() : t(shown.text);
    if (text.textContent !== content) text.textContent = content;
    button.hidden = !shown?.action;
    button.textContent = shown?.action ? t(shown.action.key) : '';
  }

  // text: a translation key, or a function that returns the text in the current language.
  // action: also show a button, as { key, run }.
  function show(owner, content, { action = null } = {}) {
    messages.set(owner, { text: content, action });
    render();
  }

  // Without owners, removes every message.
  function clear(...owners) {
    (owners.length ? owners : OWNERS).forEach(owner => messages.delete(owner));
    render();
  }

  // slot: the element below which the block belongs in the current view, or null for the page itself.
  function place(slot) {
    const parent = slot ?? main;
    if (block.parentElement !== parent) parent.append(block);
  }

  button.addEventListener('click', () => shownMessage()?.action?.run());
  window.addEventListener('chrono:languagechange', render);

  return { show, clear, place };
}
