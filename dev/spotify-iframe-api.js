// Fake Spotify iFrame API for the song preview buttons on the create page.
// dev/server.mjs loads it instead of https://open.spotify.com/embed/iframe-api/v1. Never deployed.
// Plays no audio: it only sends the events the real embed sends, with 30-second previews.
//
// It copies the timing of the real API (embed-cdn.spotifycdn.com iframe_api bundle):
// - the iframe has loading="lazy", so it does not load while it is far outside the viewport;
// - every loadUri() navigates the iframe again and fires 'ready' again when the new track is loaded;
// - play()/pause()/resume() sent while a track loads are queued and sent after 'ready'.
(() => {
  'use strict';

  const PREVIEW_MS = 30000;
  const TICK_MS = 500;
  const LAZY_MARGIN = '1250px'; // Chrome loads lazy iframes about this far before they scroll into view
  const scenarios = (sessionStorage.getItem('chrono.mock.scenario') || '').split(',');
  const LOAD_MS = scenarios.includes('slow') ? 2500 : 400; // one embed page load
  const NO_AUTOPLAY = scenarios.includes('noautoplay');     // play() is refused, as Safari may do

  function createController(target, options, callback) {
    const listeners = new Map();
    const frame = document.createElement('iframe');
    frame.dataset.mockSpotifyEmbed = '';
    frame.setAttribute('loading', 'lazy');
    frame.setAttribute('allow', 'autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture');
    frame.setAttribute('width', String(options.width ?? '100%'));
    frame.setAttribute('height', String(options.height ?? 352));
    target.parentElement?.replaceChild(frame, target);

    const state = {
      uri: '', playing: false, position: 0, timer: null, destroyed: false,
      loading: false, loadTimer: 0, nearViewport: false, queue: []
    };
    const emit = (name, data) => (listeners.get(name) || []).forEach(listener => {
      try { listener({ data }); } catch (error) { console.error(error); }
    });
    // data-mock-state on the iframe shows what the fake player does, for checks from the console.
    const update = (isBuffering = false) => {
      frame.dataset.mockState = `${state.uri} ${state.playing ? 'playing' : 'paused'}`;
      emitUpdate(isBuffering);
    };
    const emitUpdate = isBuffering => emit('playback_update', {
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

    const commands = {
      play() {
        if (state.position >= PREVIEW_MS) state.position = 0;
        update(true);
        setTimeout(() => {
          if (NO_AUTOPLAY) {
            update();
            return;
          }
          if (state.destroyed) return;
          state.playing = true;
          emit('playback_started', { playingURI: state.uri });
          update();
          startTimer();
        }, 300);
      },
      resume() { commands.play(); },
      pause() {
        state.playing = false;
        stopTimer();
        update();
      }
    };
    const send = name => {
      if (state.destroyed) return;
      if (state.loading) state.queue.push(name);
      else commands[name]();
    };

    // Like the real embed: lazy iframes wait until they are near the viewport.
    const lazy = () => frame.getAttribute('loading') === 'lazy';
    const startLoad = () => {
      if (!state.loading || state.loadTimer || state.destroyed) return;
      if (lazy() && !state.nearViewport) return;
      state.loadTimer = setTimeout(() => {
        state.loadTimer = 0;
        if (state.destroyed) return;
        state.loading = false;
        const queued = state.queue;
        state.queue = [];
        queued.forEach(name => setTimeout(() => send(name), 0));
        emit('ready', {});
      }, LOAD_MS);
    };
    const load = uri => {
      clearTimeout(state.loadTimer);
      state.loadTimer = 0;
      stopTimer();
      Object.assign(state, { uri, playing: false, position: 0, loading: true });
      startLoad();
    };
    const observer = new IntersectionObserver(entries => {
      state.nearViewport = entries.some(entry => entry.isIntersecting);
      startLoad();
    }, { rootMargin: LAZY_MARGIN });
    observer.observe(frame);
    const attributeObserver = new MutationObserver(startLoad);
    attributeObserver.observe(frame, { attributes: true, attributeFilter: ['loading'] });

    const controller = {
      addListener(name, listener) {
        if (!listeners.has(name)) listeners.set(name, []);
        listeners.get(name).push(listener);
      },
      removeListener(name, listener) {
        listeners.set(name, (listeners.get(name) || []).filter(item => item !== listener));
      },
      loadUri(uri) { load(uri); },
      loadEntity(uri) { load(uri); },
      play() { send('play'); },
      resume() { send('resume'); },
      pause() { send('pause'); },
      togglePlay() { send(state.playing ? 'pause' : 'play'); },
      seek(seconds) { state.position = Math.max(0, Math.min(PREVIEW_MS, seconds * 1000)); update(); },
      destroy() {
        state.destroyed = true;
        stopTimer();
        clearTimeout(state.loadTimer);
        observer.disconnect();
        attributeObserver.disconnect();
        frame.remove();
      }
    };

    // The real API loads the first track and then calls back synchronously.
    if (options.uri) load(options.uri);
    callback(controller);
  }

  const api = { createController };
  const ready = () => {
    if (typeof window.onSpotifyIframeApiReady === 'function') window.onSpotifyIframeApiReady(api);
  };
  setTimeout(ready, 0);
})();
