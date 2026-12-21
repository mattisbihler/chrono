// Full screen on phones and tablets, so the address bar does not take up space.
// Browsers leave full screen on every page load and only enter it after a tap. While the setting is on,
// the next tap enters it again. Leaving it another way, such as the back gesture, turns the setting off.
"use strict";

(function () {
  const FULLSCREEN_KEY = 'chrono.fullscreen';
  const root = document.documentElement;
  // Safari on older iPads only has the prefixed names. iPhones may not support it at all.
  const enter = root.requestFullscreen || root.webkitRequestFullscreen;
  const leave = document.exitFullscreen || document.webkitExitFullscreen;
  const isFullscreen = () => Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  const isSupported = () => Boolean(enter && leave) &&
    Boolean(document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
    window.matchMedia('(any-pointer: coarse)').matches;

  // store: { get, set } from app.js.
  function create({ store }) {
    const group = document.querySelector('[data-role="fullscreen-setting"]');
    const input = document.querySelector('[data-role="fullscreen"]');
    if (!isSupported()) return;

    const isOn = () => store.get(FULLSCREEN_KEY) === 'true';

    function set(on) {
      store.set(FULLSCREEN_KEY, String(on));
      input.checked = on;
    }

    async function request() {
      try {
        await enter.call(root, { navigationUI: 'hide' });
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
      if (isOn() && !isFullscreen() && !event.target.closest('a, [data-role="fullscreen-setting"]')) void request();
    }

    function handleChange() {
      if (!isFullscreen() && document.visibilityState === 'visible') set(false);
    }

    group.hidden = false;
    input.checked = isOn();
    input.addEventListener('change', change);
    document.addEventListener('click', handleTap);
    ['fullscreenchange', 'webkitfullscreenchange'].forEach(name => document.addEventListener(name, handleChange));
  }

  window.chronoFullscreen = { create };
})();
