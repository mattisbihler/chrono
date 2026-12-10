// Song previews in the list, played through one shared Spotify embed (iFrame API).
//
// The preview of the tapped song is 'idle', 'loading' (play requested, no audio yet)
// or 'playing'. The embed is created once, off-screen, and loads other songs with loadUri().

import { spotifyTrackIdFromUrl } from './format.js';
import { $, say, state } from './state.js';

const READY_TIMEOUT = 20000;  // embed never became ready -> drop it so a tap can retry
const START_TIMEOUT = 8000;   // play was requested but audio never started
const START_GRACE = 1200;     // ignore stale "paused" updates right after start
const PRECONNECT_ORIGINS = [
  'https://open.spotify.com',
  'https://embed-cdn.spotifycdn.com',
  'https://p.scdn.co',
  'https://i.scdn.co'
];

let apiUrl = '';
let api = null;
let apiLoading = false;

// The shared embed.
const embed = {
  controller: null,
  host: null,
  ready: false,
  readyTimer: 0,
  loadedUri: null,  // track currently loaded in the controller
  resumable: false, // loaded track was paused mid-way -> resume() instead of play()
  playRetried: false
};

// The song the user tapped.
const preview = {
  uri: null,
  status: 'idle',
  pendingUri: null, // tapped before the embed was ready
  startTimer: 0,
  startedAt: 0
};

function spotifyTrackUri(song) {
  const trackId = song && (song.spotifyId || spotifyTrackIdFromUrl(song.url));
  return trackId ? `spotify:track:${trackId}` : '';
}

export function refreshPreviewButtons() {
  document.querySelectorAll('[data-role="song-preview"]').forEach(button => {
    const song = state.songs[Number(button.dataset.songIndex)];
    if (!song) return;
    const uri = spotifyTrackUri(song);
    const status = !uri ? 'none' : uri === preview.uri ? preview.status : 'idle';
    const key = `${status}|${song.title}`;
    if (button.dataset.previewKey === key) return;
    button.dataset.previewKey = key;

    const isOn = status === 'loading' || status === 'playing';
    const label = `${isOn ? 'Pause' : 'Play'} preview of ${song.title}`;
    button.querySelector('[data-role="song-preview-icon"]').textContent = isOn ? 'pause' : 'play_arrow';
    button.disabled = status === 'none';
    button.classList.toggle('is-loading', status === 'loading');
    button.setAttribute('aria-busy', String(status === 'loading'));
    button.setAttribute('aria-pressed', String(isOn));
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}

function setPreview(uri, status) {
  if (preview.uri === uri && preview.status === status) return;
  clearTimeout(preview.startTimer);
  preview.uri = uri;
  preview.status = status;
  if (status === 'playing') preview.startedAt = performance.now();
  if (status === 'loading') {
    // Safari can silently refuse playback (no user gesture reaches the iframe).
    // Do not leave the button stuck on "pause": fall back so the next tap retries.
    preview.startTimer = setTimeout(() => {
      if (preview.uri !== uri || preview.status !== 'loading') return;
      if (preview.pendingUri === uri) preview.pendingUri = null;
      setPreview(uri, 'idle');
    }, START_TIMEOUT);
  }
  refreshPreviewButtons();
}

function stopLoading() {
  if (preview.status === 'loading') setPreview(preview.uri, 'idle');
}

function onPlaybackUpdate({ data }) {
  const uri = preview.uri;
  if (!uri || !data || typeof data.isPaused !== 'boolean') return;
  if (data.playingURI && data.playingURI !== uri) return; // late events of the previous track
  if (preview.status === 'idle') return;

  if (!data.isPaused) {
    if (!data.isBuffering) setPreview(uri, 'playing');
    return;
  }
  if (preview.status === 'loading') {
    // The new track finished loading but swallowed the play() sent right after loadUri(): ask once more.
    if (!data.isBuffering && data.playingURI === uri && !embed.playRetried) {
      embed.playRetried = true;
      try { embed.controller.play(); } catch { /* the start timeout resets the button */ }
    }
    return;
  }
  // While starting, Spotify reports isPaused=true (buffering or old state): ignore it.
  if (data.isBuffering || performance.now() - preview.startedAt < START_GRACE) return;
  embed.resumable = !(data.duration && data.position >= data.duration - 1000); // ended -> restart next time
  setPreview(uri, 'idle');
}

function onPlaybackStarted({ data }) {
  if (data?.playingURI && data.playingURI !== preview.uri) return;
  if (preview.uri && preview.status === 'loading') setPreview(preview.uri, 'playing');
}

function destroyEmbed() {
  clearTimeout(embed.readyTimer);
  try { embed.controller?.destroy(); } catch { /* iframe already gone */ }
  embed.host?.remove();
  Object.assign(embed, {
    controller: null, host: null, ready: false, readyTimer: 0, loadedUri: null, resumable: false
  });
}

// Loads uri into the embed if needed and starts it.
function play(uri) {
  try {
    if (embed.loadedUri === uri) {
      if (embed.resumable) embed.controller.resume();
      else embed.controller.play();
    } else {
      embed.controller.loadUri(uri);
      embed.loadedUri = uri;
      embed.playRetried = false;
      embed.controller.play();
    }
    embed.resumable = true;
  } catch (error) {
    console.error('Could not play the Spotify preview.', error);
    setPreview(uri, 'idle');
    say(error.message);
  }
}

// Creates the shared embed once. initialUri only seeds its first track.
function createEmbed(initialUri) {
  if (embed.host || !api || !initialUri) return;

  // The API replaces the target element with the iframe, so keep our own wrapper to remove later.
  // The wrapper is off-screen, not display:none: hidden iframes may be throttled or refuse to play.
  const host = document.createElement('div');
  host.className = 'spotify-preview-player';
  const target = document.createElement('div');
  host.append(target);
  $('spotify-preview-players').append(host);
  embed.host = host;
  embed.loadedUri = initialUri;

  embed.readyTimer = setTimeout(() => {
    // Stalled (slow network, throttled iframe, rate limit): discard it so a tap can retry.
    destroyEmbed();
    stopLoading();
  }, READY_TIMEOUT);

  try {
    api.createController(target, { uri: initialUri, width: 300, height: 80 }, controller => {
      if (embed.host !== host) {
        controller.destroy();
        return;
      }
      embed.controller = controller;
      // The embed is invisible: keep its iframe out of the tab order.
      host.querySelector('iframe')?.setAttribute('tabindex', '-1');
      controller.addListener('ready', () => {
        clearTimeout(embed.readyTimer);
        if (embed.ready) return;
        embed.ready = true;
        const pending = preview.pendingUri;
        preview.pendingUri = null;
        if (pending && pending === preview.uri && preview.status === 'loading') play(pending);
      });
      controller.addListener('playback_started', onPlaybackStarted);
      controller.addListener('playback_update', onPlaybackUpdate);
    });
  } catch (error) {
    destroyEmbed();
    stopLoading();
    console.error('Could not initialize the Spotify preview player.', error);
    say('Spotify previews could not be initialized.');
  }
}

// Boots the embed early (after the list renders) so the first tap starts quickly.
export function warmPreviewPlayer() {
  if (!api || embed.host) return;
  const uri = state.songs.map(spotifyTrackUri).find(Boolean);
  if (uri) createEmbed(uri);
}

export function loadPreviewApi(url = apiUrl) {
  apiUrl = url;
  if (apiLoading || api) return;
  apiLoading = true;
  PRECONNECT_ORIGINS.forEach(href => {
    if (document.querySelector(`link[rel="preconnect"][href="${href}"]`)) return;
    const link = document.createElement('link');
    link.rel = 'preconnect';
    link.href = href;
    link.crossOrigin = 'anonymous';
    document.head.append(link);
  });
  window.onSpotifyIframeApiReady = readyApi => {
    api = readyApi;
    apiLoading = false;
    if (preview.uri && preview.status === 'loading') {
      // A tap happened before the API was ready.
      preview.pendingUri = preview.uri;
      createEmbed(preview.uri);
    } else {
      warmPreviewPlayer();
    }
  };
  const script = document.createElement('script');
  script.src = apiUrl;
  script.async = true;
  script.onerror = () => {
    apiLoading = false;
    script.remove();
    stopLoading();
    console.error('Could not load the Spotify iFrame API.');
    say('Spotify previews could not be loaded.');
  };
  document.head.append(script);
}

export function togglePreview(index) {
  const uri = spotifyTrackUri(state.songs[index]);
  if (!uri) return;

  // The same song is loading or playing: pause it.
  if (uri === preview.uri && preview.status !== 'idle') {
    if (preview.pendingUri === uri) preview.pendingUri = null;
    try { if (embed.ready) embed.controller.pause(); } catch (error) { console.error(error); }
    setPreview(uri, 'idle');
    return;
  }

  // Another song: loadUri() replaces the current track, so switching back later restarts it.
  if (preview.uri && preview.uri !== uri) embed.resumable = false;

  setPreview(uri, 'loading'); // pause icon right away; it stays until audio really stops
  if (!api) {
    loadPreviewApi();
    return;
  }
  if (!embed.ready) {
    preview.pendingUri = uri;
    createEmbed(uri);
    return;
  }
  // Call loadUri()/play() synchronously inside the tap: the most reliable path on iOS Safari.
  play(uri);
}
