// Full screen on phones and tablets, so the address bar does not take up space.
// Browsers leave full screen on every page load and only enter it after a tap. While the setting is on,
// the next tap enters it again. Leaving it another way, such as the back gesture, turns the setting off.

import { role } from '../js/dom.js';
import { localStore } from '../js/storage.js';

const FULLSCREEN_KEY = 'chrono.fullscreen';
const page = document.documentElement;
// Safari on older iPads only has the prefixed names. iPhones may not support it at all.
const enter = page.requestFullscreen ?? page.webkitRequestFullscreen;
const leave = document.exitFullscreen ?? document.webkitExitFullscreen;
const isFullscreen = () => Boolean(document.fullscreenElement ?? document.webkitFullscreenElement);
const isSupported = () => Boolean(enter && leave) &&
  Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
  window.matchMedia('(any-pointer: coarse)').matches;

export function initFullscreen() {
  if (!isSupported()) return;
  const input = role('fullscreen');

  function set(on) {
    localStore.set(FULLSCREEN_KEY, String(on));
    input.checked = on;
  }

  async function request() {
    try {
      await enter.call(page, { navigationUI: 'hide' });
    } catch (error) {
      console.error('Could not enter full screen.', error);
    }
  }

  function change() {
    set(input.checked);
    if (input.checked) void request();
    else if (isFullscreen()) void leave.call(document);
  }

  function handleTap(event) {
    const isElsewhere = !event.target.closest('a, [data-role="fullscreen-setting"]');
    if (input.checked && !isFullscreen() && isElsewhere) void request();
  }

  function handleChange() {
    if (!isFullscreen() && !document.hidden) set(false);
  }

  input.checked = localStore.get(FULLSCREEN_KEY) === 'true';
  role('fullscreen-setting').hidden = false;
  input.addEventListener('change', change);
  document.addEventListener('click', handleTap);
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(name => document.addEventListener(name, handleChange));
}
