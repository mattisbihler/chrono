// Song previews in the list, played through invisible Spotify embeds (iFrame API).
//
// The preview of the tapped song is 'idle', 'loading' (play requested, no audio yet)
// or 'playing'. It plays in the active embed. A second, standby embed is created on the
// first hover, focus or press of a play button and loads that song in advance, so a tap
// can switch to it without waiting for a new embed page.
//
// How the real API behaves (open.spotify.com/embed/iframe-api/v1):
// - The iframe gets loading="lazy". A lazy iframe far outside the viewport does not load at all,
//   so each embed is switched to eager loading as soon as it exists.
// - loadUri() navigates the iframe to a new embed page. 'ready' fires again when that page is
//   loaded; play()/pause() sent meanwhile are queued by the API and sent after 'ready'.

import { $ } from '../js/dom.js';
import { spotifyTrackId } from '../js/format.js';
import { t } from '../js/i18n.js';
import { clearRowMessage, say, sayAtRow } from './messages.js';
import { state } from './state.js';

const READY_TIMEOUT = 20000;  // embed never became ready -> drop it so a tap can retry
const LOAD_TIMEOUT = 20000;   // play was requested while the track was still loading
const START_TIMEOUT = 5000;   // the track is loaded and play was requested, but audio never started
const START_GRACE = 1200;     // ignore stale "paused" updates right after start
const PRELOAD_DELAY = 150;    // hover or focus this long on a play button before its song is loaded
const startFailed = () => t('preview.startFailed');
const PRECONNECT_ORIGINS = [
  'https://open.spotify.com',
  'https://embed-cdn.spotifycdn.com',
  'https://p.scdn.co',
  'https://i.scdn.co'
];

let apiUrl = '';
let api = null;
let apiLoading = false;

// Embeds: { controller, host, ready, readyTimer, loadedUri, trackReady, resumable, playRetried }.
// ready: the embed answered once. loadedUri: track loaded in it. trackReady: 'ready' arrived for
// loadedUri. resumable: loadedUri was paused mid-way -> resume() instead of play().
let active = null;   // plays the tapped song
let standby = null;  // preloads the next song
let preloadTimer = 0;

// The song the user tapped.
const preview = {
  uri: null,
  status: 'idle',
  pendingUri: null, // tapped before the active embed was ready
  startTimer: 0,
  startedAt: 0,
  index: null // playlist index of the tapped song: its row shows preview problems
};

// Preview problems show in the row of the tapped song, or above the list before any tap.
function sayPreview(text) {
  if (preview.index === null) say(text);
  else sayAtRow(preview.index, text);
}

function spotifyTrackUri(song) {
  const trackId = song && (song.spotifyId || spotifyTrackId(song.url));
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
    const label = t(isOn ? 'preview.pause' : 'preview.play', { title: song.title });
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
  if (status === 'playing') {
    preview.startedAt = performance.now();
    clearRowMessage(null, startFailed());
  }
  if (status === 'loading') {
    const loaded = active?.trackReady && active.loadedUri === uri;
    armStartTimer(uri, loaded ? START_TIMEOUT : LOAD_TIMEOUT);
  }
  refreshPreviewButtons();
}

// Safari can silently refuse playback (no user gesture reaches the iframe).
// Do not leave the button stuck on "pause": fall back so the next tap retries.
function armStartTimer(uri, ms) {
  clearTimeout(preview.startTimer);
  preview.startTimer = setTimeout(() => {
    if (preview.uri !== uri || preview.status !== 'loading') return;
    if (preview.pendingUri === uri) preview.pendingUri = null;
    setPreview(uri, 'idle');
    sayPreview(startFailed());
  }, ms);
}

function stopLoading() {
  if (preview.status === 'loading') setPreview(preview.uri, 'idle');
}

function pauseEmbed(embed) {
  try { embed?.controller?.pause(); } catch (error) { console.error(error); }
}

function onPlaybackUpdate(embed, { data }) {
  if (!data || typeof data.isPaused !== 'boolean') return;
  if (embed !== active) {
    // The standby embed must stay silent (for example a queued play() that arrived late).
    if (!data.isPaused) pauseEmbed(embed);
    return;
  }
  const uri = preview.uri;
  if (!uri) return;
  if (data.playingURI && data.playingURI !== uri) return; // late events of the previous track
  if (preview.status === 'idle') {
    // Paused while it was still loading, but the queued play() went through: stop it again.
    if (!data.isPaused && embed.loadedUri === uri) pauseEmbed(embed);
    return;
  }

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

function onPlaybackStarted(embed, { data }) {
  if (embed !== active) return;
  if (data?.playingURI && data.playingURI !== preview.uri) return;
  if (preview.uri && preview.status === 'loading') setPreview(preview.uri, 'playing');
}

function onEmbedReady(embed) {
  clearTimeout(embed.readyTimer);
  embed.trackReady = true;
  const first = !embed.ready;
  embed.ready = true;
  if (embed !== active) return;
  if (first) {
    const pending = preview.pendingUri;
    preview.pendingUri = null;
    if (pending && pending === preview.uri && preview.status === 'loading') play(pending);
    return;
  }
  // A later track finished loading; its queued play() is sent now, so start waiting for audio.
  if (preview.status === 'loading' && preview.uri === embed.loadedUri) armStartTimer(preview.uri, START_TIMEOUT);
}

function onEmbedError(embed, { data }) {
  console.error('Spotify preview error.', data);
  if (embed !== active || preview.status !== 'loading') return;
  setPreview(preview.uri, 'idle');
  sayPreview(t('preview.playFailed'));
}

function destroyEmbed(embed) {
  if (!embed) return;
  clearTimeout(embed.readyTimer);
  try { embed.controller?.destroy(); } catch { /* iframe already gone */ }
  embed.host?.remove();
  embed.controller = null;
  if (active === embed) active = null;
  if (standby === embed) standby = null;
}

function loadTrack(embed, uri) {
  embed.controller.loadUri(uri);
  Object.assign(embed, { loadedUri: uri, trackReady: false, resumable: false, playRetried: false });
}

// Starts uri in the active embed, loading it first if needed.
function play(uri) {
  try {
    if (active.loadedUri === uri) {
      if (active.resumable) active.controller.resume();
      else active.controller.play();
    } else {
      loadTrack(active, uri);
      active.controller.play(); // queued by the API until the new track is ready
    }
    active.resumable = true;
  } catch (error) {
    console.error('Could not play the Spotify preview.', error);
    setPreview(uri, 'idle');
    sayPreview(error.message);
  }
}

// Creates an embed that starts with initialUri loaded.
function createEmbed(initialUri) {
  if (!api || !initialUri) return null;

  // The API replaces the target element with the iframe, so keep our own wrapper to remove later.
  // The wrapper is tiny and clipped, not display:none: hidden iframes may be throttled or refuse to play.
  const host = document.createElement('div');
  host.className = 'spotify-preview-player';
  const target = document.createElement('div');
  host.append(target);
  $('spotify-preview-players').append(host);
  const embed = {
    controller: null, host, ready: false, readyTimer: 0,
    loadedUri: initialUri, trackReady: false, resumable: false, playRetried: false
  };

  embed.readyTimer = setTimeout(() => {
    // Stalled (slow network, throttled iframe, rate limit): discard it so a tap can retry.
    const wasActive = embed === active;
    destroyEmbed(embed);
    if (wasActive) stopLoading();
  }, READY_TIMEOUT);

  try {
    api.createController(target, { uri: initialUri, width: 300, height: 80 }, controller => {
      if (!host.isConnected) {
        controller.destroy();
        return;
      }
      embed.controller = controller;
      const iframe = host.querySelector('iframe');
      // The API makes the iframe lazy; a lazy iframe outside the viewport never loads a track.
      iframe?.setAttribute('loading', 'eager');
      // The embed is invisible: keep its iframe out of the tab order.
      iframe?.setAttribute('tabindex', '-1');
      controller.addListener('ready', () => onEmbedReady(embed));
      controller.addListener('error', event => onEmbedError(embed, event));
      controller.addListener('playback_started', event => onPlaybackStarted(embed, event));
      controller.addListener('playback_update', event => onPlaybackUpdate(embed, event));
    });
  } catch (error) {
    destroyEmbed(embed);
    console.error('Could not initialize the Spotify preview player.', error);
    sayPreview(t('preview.initFailed'));
    return null;
  }
  return embed;
}

// Boots the active embed early (after the list renders) so the first tap starts quickly.
export function warmPreviewPlayer() {
  if (!api || active) return;
  const uri = state.songs.map(spotifyTrackUri).find(Boolean);
  if (uri) active = createEmbed(uri);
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
      active = createEmbed(preview.uri);
      if (!active) stopLoading();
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
    sayPreview(t('preview.loadFailed'));
  };
  document.head.append(script);
}

export function togglePreview(index) {
  const uri = spotifyTrackUri(state.songs[index]);
  if (!uri) return;
  clearTimeout(preloadTimer);
  preview.index = index;

  // The same song is loading or playing: pause it.
  if (uri === preview.uri && preview.status !== 'idle') {
    if (preview.pendingUri === uri) preview.pendingUri = null;
    if (active?.ready) pauseEmbed(active);
    setPreview(uri, 'idle');
    return;
  }

  // The standby embed already holds this song: swap the embeds instead of loading it again.
  if (standby?.controller && standby.loadedUri === uri && active?.loadedUri !== uri) {
    if (preview.status !== 'idle') pauseEmbed(active);
    [active, standby] = [standby, active];
    preview.pendingUri = null;
  }

  setPreview(uri, 'loading'); // pause icon right away; it stays until audio really stops
  if (!api) {
    loadPreviewApi();
    return;
  }
  if (!active) active = createEmbed(uri);
  if (!active) {
    stopLoading();
    return;
  }
  if (!active.ready) {
    preview.pendingUri = uri;
    return;
  }
  // Call loadUri()/play() synchronously inside the tap: the most reliable path on iOS Safari.
  play(uri);
}

// Loads a song into the standby embed before it is tapped, so the tap only has to start it.
// Hover and keyboard focus wait briefly; the start of a press (pointerdown) loads at once.
export function preloadPreview(index, press = false) {
  clearTimeout(preloadTimer);
  const uri = spotifyTrackUri(state.songs[index]);
  if (!uri || !api || !active?.ready) return;
  const preload = () => {
    if (!active?.ready || uri === active.loadedUri || uri === standby?.loadedUri) return;
    if (!standby) {
      standby = createEmbed(uri);
      return;
    }
    if (!standby.controller) return;
    try {
      pauseEmbed(standby);
      loadTrack(standby, uri);
    } catch (error) {
      console.error('Could not preload the Spotify preview.', error);
    }
  };
  if (press) preload();
  else preloadTimer = setTimeout(preload, PRELOAD_DELAY);
}

export function cancelPreload() {
  clearTimeout(preloadTimer);
}
