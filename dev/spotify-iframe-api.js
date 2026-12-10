// Fake Spotify iFrame API for the song preview buttons on the create page.
// dev/server.mjs loads it instead of https://open.spotify.com/embed/iframe-api/v1. Never deployed.
// Plays no audio: it only sends the events the real embed sends, with 30-second previews.
(() => {
  'use strict';

  const PREVIEW_MS = 30000;
  const TICK_MS = 500;

  function createController(target, options, callback) {
    const listeners = new Map();
    const frame = document.createElement('div');
    frame.className = target.className;
    frame.dataset.mockSpotifyEmbed = '';
    frame.style.cssText = `width:${options.width || 300}px;height:${options.height || 80}px`;
    target.replaceWith(frame);

    const state = { uri: options.uri, playing: false, position: 0, timer: null, destroyed: false };
    const emit = (name, data) => (listeners.get(name) || []).forEach(listener => {
      try { listener({ data }); } catch (error) { console.error(error); }
    });
    const update = (isBuffering = false) => emit('playback_update', {
      playingURI: state.uri,
      isPaused: !state.playing,
      isBuffering,
      duration: PREVIEW_MS,
      position: state.position
    });
    const stopTimer = () => {
      clearInterval(state.timer);
      state.timer = null;
    };
    const startTimer = () => {
      stopTimer();
      state.timer = setInterval(() => {
        state.position = Math.min(PREVIEW_MS, state.position + TICK_MS);
        if (state.position >= PREVIEW_MS) {
          state.playing = false;
          stopTimer();
        }
        update();
      }, TICK_MS);
    };

    const controller = {
      addListener(name, listener) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(listener);
      },
      removeListener(name, listener) {
        listeners.set(name, (listeners.get(name) || []).filter(item => item !== listener));
      },
      loadUri(uri) {
        stopTimer();
        state.uri = uri;
        state.playing = false;
        state.position = 0;
      },
      play() {
        if (state.destroyed) return;
        if (state.position >= PREVIEW_MS) state.position = 0;
        update(true);
        setTimeout(() => {
          if (state.destroyed) return;
          state.playing = true;
          emit('playback_started', { playingURI: state.uri });
          update();
          startTimer();
        }, 300);
      },
      resume() { controller.play(); },
      pause() {
        state.playing = false;
        stopTimer();
        update();
      },
      togglePlay() { return state.playing ? controller.pause() : controller.play(); },
      seek(seconds) { state.position = Math.max(0, Math.min(PREVIEW_MS, seconds * 1000)); update(); },
      destroy() {
        state.destroyed = true;
        stopTimer();
        frame.remove();
      }
    };

    setTimeout(() => {
      callback(controller);
      setTimeout(() => { if (!state.destroyed) emit('ready', {}); }, 200);
    }, 100);
  }

  const api = { createController };
  const ready = () => {
    if (typeof window.onSpotifyIframeApiReady === 'function') window.onSpotifyIframeApiReady(api);
  };
  setTimeout(ready, 0);
})();
