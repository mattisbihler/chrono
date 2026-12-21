// The message block of the play page: a text, the Open Spotify link and one button.
// Every message has an owner, so that one part of the page cannot remove the message of another.

import { $, role } from '../js/dom.js';
import { t } from '../js/i18n.js';

// The most important first. Only the first message is shown; the others wait below it.
// settings: a problem with the device list. motion: what to do before the music starts.
// game: the result of a turn. device: Spotify is not open on the device. playback: other problems of a
// song. page: camera, card and sign-in.
const OWNERS = ['settings', 'motion', 'game', 'device', 'playback', 'page'];

export function createMessages() {
  const block = role('play-message');
  const main = block.parentElement;
  const text = $('message');
  const link = role('open-spotify');
  const button = role('message-action');
  const messages = new Map();
  const shownMessage = () => messages.get(OWNERS.find(owner => messages.has(owner)));

  function render() {
    const shown = shownMessage();
    const content = !shown ? '' : typeof shown.text === 'function' ? shown.text() : t(shown.text);
    if (text.textContent !== content) text.textContent = content;
    link.hidden = !shown?.openSpotify;
    button.hidden = !shown?.action;
    button.textContent = shown?.action ? t(shown.action.key) : '';
  }

  // text: a translation key, or a function that returns the text in the current language.
  // openSpotify: also show the Open Spotify link. action: also show a button, as { key, run }.
  function show(owner, content, { openSpotify = false, action = null } = {}) {
    messages.set(owner, { text: content, openSpotify, action });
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
