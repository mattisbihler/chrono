// Play page: scan a Chrono card, load it from Supabase and play the song through the Spotify Web API.
// Helpers: motion.js (face-down gate), scanner.js (camera QR scanner), card-preview.js (card canvas).
"use strict";

// ---------- Constants ----------

const DEFAULT_CLIENT_ID = 'YOUR_SPOTIFY_CLIENT_ID';
const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize?';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_URL = 'https://api.spotify.com/v1';
const REDIRECT = new URL('.', location.href).href;
const SCOPE = 'user-modify-playback-state user-read-playback-state';

const FLIP_TO_PLAY_KEY = 'chrono.flipToPlay';
const CLIP_SECONDS_KEY = 'chrono.clipSeconds';
const CLIENT_ID_OVERRIDE_KEY = 'chrono.spotifyClientId';
const CLIENT_ID_USED_KEY = 'chrono.spotifyClientIdUsed';
const AUTH_KEYS = ['access', 'refresh', 'exp', 'verifier', 'state'];
const PENDING_KEYS = ['pendingCardId', 'pendingTrack', 'pendingView'];

const CARD_ID_PATTERN = /^[A-Za-z0-9]{10}$/;
const CARD_COLUMNS = 'id, spotify_id, title, artists, playlist, show_single_artist, is_black_and_white, card_color, ' +
  'release_date, song_length, shazam_searches, spotify_streams, units_sold, peak_chart_position, ' +
  'song_word_count, estimated_earnings, created_at';

const SCAN_COOLDOWN_MS = 10_000;
const SYNC_INTERVAL_MS = 2500;
// After a local play/pause/transfer, Spotify can still report the old state for a moment.
const SYNC_GRACE_MS = 1500;
const MOTION_CHECK_MS = 1500;
const FACE_DOWN_SENSOR_TIMEOUT_MS = 2500;
const DEVICE_WAKE_ATTEMPTS = 10;
const DEVICE_WAKE_INTERVAL_MS = 750;
// A device that just received playback needs a moment before it accepts commands.
const DEVICE_TRANSFER_DELAY_MS = 500;
// Spotify sometimes accepts a play command without starting playback; check this often.
const PLAYBACK_CHECK_ATTEMPTS = 3;
const PLAYBACK_CHECK_INTERVAL_MS = 1000;
const SPOTIFY_APP_URL = 'spotify://';
const SPOTIFY_WEB_PLAYER_URL = 'https://open.spotify.com/';
const DEVICE_ERRORS = ['nodevice', 'deviceunavailable', 'notplaying'];

const MOTION_UNAVAILABLE = 'Motion sensor unavailable. Check the device settings and try again.';
const INVALID_CARD_CODE = 'This QR code does not contain a valid Chrono card ID.';
const CLIP_FINISHED = 'Time is up. Press play to hear the start again.';

// ---------- Helpers ----------

const $ = id => document.getElementById(id);
const role = name => document.querySelector(`[data-role="${name}"]`);
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const isCardId = value => CARD_ID_PATTERN.test(value || '');
const isDeviceError = error => DEVICE_ERRORS.includes(error?.message);
const isMobileDevice = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// localStorage with an in-memory copy, so a session keeps working when storage is unavailable.
const memoryStore = new Map();
const store = {
  get: key => {
    if (memoryStore.has(key)) return memoryStore.get(key);
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set: (key, value) => {
    memoryStore.set(key, value);
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  del: key => {
    memoryStore.set(key, null);
    try { localStorage.removeItem(key); } catch {}
  }
};

const CLIENT_ID = store.get(CLIENT_ID_OVERRIDE_KEY)?.trim() || DEFAULT_CLIENT_ID;

const ui = {
  main: document.querySelector('main'),
  header: role('play-header'),
  views: { scan: $('scan'), play: $('play'), settings: $('play-settings') },
  message: $('message'),
  openSpotify: role('open-spotify'),
  playMessage: role('play-message'),
  settingsMessageSlot: role('settings-message-slot'),
  deviceStatus: role('device-status'),
  motionStatus: role('motion-status'),
  clipStatus: role('clip-status'),
  video: $('video'),
  canvas: $('canvas'),
  equalizer: $('equalizer'),
  flipButton: $('btn-flip'),
  pauseButton: $('btn-pause'),
  pauseIcon: $('pause-icon'),
  nextButton: $('btn-next'),
  deviceSelect: $('device-select'),
  refreshDevicesButton: $('btn-refresh-devices'),
  settingsOpen: role('play-settings-open'),
  settingsBack: role('play-settings-back'),
  flipToPlay: role('flip-to-play'),
  clipLength: role('clip-length'),
  motionSetting: role('motion-setting'),
  motionSupport: role('motion-support')
};

const cardPreview = window.chronoCardPreview;
const motion = window.chronoMotion;
const scanner = window.chronoScanner.create({
  video: ui.video,
  canvas: ui.canvas,
  onCode: handleScannedCode,
  onError: message
});

// ---------- State ----------

let currentCard = null;
let currentTrackUri = null;
// Bumped whenever a track starts or is abandoned, so older async work can tell it is stale.
let trackSession = 0;
let previewTrackUri = null;
let paused = true;
const progress = { ms: 0, durationMs: 0, updatedAt: 0 };
let progressFrame = null;
// Play only the first seconds of each song: the timer pauses at the limit, then play starts over.
let clipTimer = null;
let clipEnded = false;
let clipStopFailed = false;
// True while Spotify plays a track other than the scanned one, for example one started in the Spotify app.
let playingOtherTrack = false;
// Set when the track could not start on any device. Play then starts the track again instead of resuming.
let restartNeeded = false;
// True while a play command is sent and checked. The clip timer waits until playback has started.
let playbackStarting = false;

let selectedDevice = 'auto';
let lastDevice = null;
let spotifyDevices = [];

// Player commands run one at a time, in order. Syncing waits until they are done.
let playerQueue = Promise.resolve();
let pendingCommands = 0;
let localChange = 0;
let syncBlockedUntil = 0;
let syncInFlight = false;
let syncTimer = null;

let tokenRefreshPromise = null;
let loginRedirecting = false;
let scanStarted = false;
let cardLookupInProgress = false;
const recentScans = new Map();
let cancelFaceDownWait = null;
let viewBeforeSettings = 'scan';

// ---------- Views and messages ----------

const currentView = () => ui.main.dataset.view;

function show(view) {
  for (const [name, element] of Object.entries(ui.views)) element.hidden = name !== view;
  ui.header.hidden = view === 'settings';
  ui.main.dataset.view = view;
  placePlayMessage(view);
  if (view === 'scan') stopPlaybackSync();
  updateProgressLoop();
}

// openSpotify: also show the Open Spotify link, for errors about missing Spotify devices.
function message(text = '', { openSpotify = false } = {}) {
  ui.message.textContent = text;
  ui.openSpotify.hidden = !(text && openSpotify);
}

// The playback message (with its Open Spotify link) sits below the camera or the card controls.
// In play settings it moves below the device picker, so device problems show next to it.
function placePlayMessage(view) {
  if (view === 'settings') ui.settingsMessageSlot.append(ui.playMessage);
  else if (ui.playMessage.parentElement !== ui.main) ui.main.append(ui.playMessage);
}

// Settings messages appear below the setting that was changed (target: a status element).
function setSettingsMessage(target, text = '') {
  [ui.motionStatus, ui.clipStatus].forEach(status => {
    status.textContent = status === target ? text : '';
  });
}

function setDeviceHint(text = '') {
  ui.deviceStatus.textContent = text;
}

function openPlaySettings() {
  if (currentView() === 'settings') return;
  viewBeforeSettings = currentView() === 'play' ? 'play' : 'scan';
  if (viewBeforeSettings === 'scan') scanner.stop();
  show('settings');
  void refreshDevices(true);
}

// Settings opened straight from a link (the landing page Settings button): Back leads home.
function settingsBackToHome() {
  ui.settingsBack.href = '../';
  ui.settingsBack.setAttribute('aria-label', 'Back to home');
  ui.settingsBack.title = 'Back to home';
  ui.settingsBack.dataset.home = 'true';
}

function closePlaySettings() {
  if (currentView() !== 'settings') return;
  show(viewBeforeSettings);
  if (viewBeforeSettings === 'scan') void startScan();
}

// ---------- Spotify sign-in (PKCE) ----------

const random = size => Array.from(crypto.getRandomValues(new Uint8Array(size)),
  byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[byte % 62]).join('');
const base64Url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// Tokens from another client ID are useless; drop them when the client ID changes.
function forgetTokensOfOtherClient() {
  const previous = store.get(CLIENT_ID_USED_KEY);
  if ((previous && previous !== CLIENT_ID) || (!previous && CLIENT_ID !== DEFAULT_CLIENT_ID)) {
    AUTH_KEYS.forEach(store.del);
  }
  store.set(CLIENT_ID_USED_KEY, CLIENT_ID);
}

// Redirects to Spotify. pending says what to reopen after signing in.
async function login({ cardId, trackId, view } = {}) {
  if (loginRedirecting) return;
  loginRedirecting = true;
  setTimeout(() => { loginRedirecting = false; }, 5000);
  try {
    const verifier = random(64);
    const state = random(32);
    const saved = [
      ['verifier', verifier],
      ['state', state],
      ['pendingCardId', cardId],
      ['pendingTrack', trackId],
      ['pendingView', view]
    ].every(([key, value]) => {
      if (value) return store.set(key, value);
      store.del(key);
      return true;
    });
    if (!saved) throw new Error('storage');
    const challenge = base64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    message('Connecting to Spotify…');
    location.href = SPOTIFY_AUTHORIZE_URL + new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPE,
      state
    });
  } catch (error) {
    loginRedirecting = false;
    throw error;
  }
}

async function tokenRequest(params) {
  let response;
  try {
    response = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...params })
    });
  } catch {
    throw new Error('network');
  }
  if (response.status === 400 || response.status === 401) throw new Error('auth');
  if (!response.ok) throw new Error(response.status === 429 || response.status >= 500 ? 'network' : 'fail');
  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error('fail');
  }
  if (!data.access_token) throw new Error('fail');
  store.set('access', data.access_token);
  if (data.refresh_token && !store.set('refresh', data.refresh_token)) throw new Error('storage');
  store.set('exp', String(Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60000));
}

// Concurrent callers share one refresh request.
async function refreshAccessToken() {
  const refresh = store.get('refresh');
  if (!refresh) throw new Error('auth');
  if (!tokenRefreshPromise) {
    tokenRefreshPromise = tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh })
      .finally(() => { tokenRefreshPromise = null; });
  }
  await tokenRefreshPromise;
}

async function getToken() {
  if (Number(store.get('exp')) > Date.now() && store.get('access')) return store.get('access');
  await refreshAccessToken();
  return store.get('access');
}

// ---------- Spotify Web API ----------

function retryAfterMs(response) {
  const header = response.headers.get('Retry-After');
  if (!header || !header.trim()) return 1000;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 1000;
}

// Sends a request, retrying once after a network error, an expired token, 429 or 5xx.
async function api(method, path, body) {
  const send = async token => {
    try {
      return await fetch(SPOTIFY_API_URL + path, {
        method,
        headers: {
          Authorization: 'Bearer ' + token,
          ...(body ? { 'Content-Type': 'application/json' } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      throw new Error('network');
    }
  };
  let token = await getToken();
  let response;
  try {
    response = await send(token);
  } catch {
    await delay(500);
    response = await send(token);
  }
  if (response.status === 401) {
    // Another request may already have refreshed the token.
    if (store.get('access') === token) await refreshAccessToken();
    token = await getToken();
    response = await send(token);
  }
  if (response.status === 429) {
    await delay(retryAfterMs(response));
    response = await send(token);
  } else if (response.status >= 500) {
    await delay(500);
    response = await send(token);
  }
  return response;
}

function throwForPlayerResponse(response) {
  if (response.status === 401) throw new Error('auth');
  if (response.status === 403) throw new Error('premium');
  if (response.status === 429) throw new Error('rate');
  if (response.status === 404) throw new Error(selectedDevice === 'auto' ? 'nodevice' : 'deviceunavailable');
  if (!response.ok) throw new Error('fail');
}

// ---------- Devices ----------

async function listDevices() {
  const response = await api('GET', '/me/player/devices');
  if (response.status === 401) throw new Error('auth');
  if (response.status === 403) throw new Error('premium');
  if (!response.ok) throw new Error('fail');
  spotifyDevices = (await response.json()).devices || [];
  return spotifyDevices;
}

function preferredDevice(devices) {
  const usable = devices.filter(device => !device.is_restricted);
  return usable.find(device => device.type === 'Smartphone' && device.is_active) ||
    usable.find(device => device.type === 'Smartphone') ||
    usable.find(device => device.is_active) ||
    usable.find(device => device.id === lastDevice) ||
    usable[0] || null;
}

// Best effort: on phones and tablets, try to open the Spotify app so it registers as a device.
function openSpotifyApp() {
  if (!isMobileDevice()) return false;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = SPOTIFY_APP_URL;
  document.body.append(frame);
  setTimeout(() => frame.remove(), 1000);
  return true;
}

async function wakeSpotifyAndFindDevice() {
  if (!openSpotifyApp()) return null;
  const text = 'Opening Spotify…';
  message(text);
  try {
    for (let attempt = 0; attempt < DEVICE_WAKE_ATTEMPTS; attempt += 1) {
      await delay(DEVICE_WAKE_INTERVAL_MS);
      const device = preferredDevice(await listDevices());
      if (device) return device;
    }
    return null;
  } finally {
    if (ui.message.textContent === text) message();
  }
}

async function targetDeviceId() {
  if (selectedDevice !== 'auto') return selectedDevice;
  const device = preferredDevice(await listDevices());
  if (device) lastDevice = device.id;
  return lastDevice;
}

function renderDevices() {
  const select = ui.deviceSelect;
  select.replaceChildren(new Option('Automatic', 'auto'));
  spotifyDevices.filter(device => !device.is_restricted).forEach(device => {
    const phone = device.type === 'Smartphone' ? ' · phone' : '';
    const active = device.is_active ? ' · active' : '';
    select.add(new Option(`${device.name}${phone}${active}`, device.id));
  });
  if (![...select.options].some(option => option.value === selectedDevice)) selectedDevice = 'auto';
  select.value = selectedDevice;
}

// silent: only report sign-in problems, not other failures.
async function refreshDevices(silent = false) {
  try {
    const devices = await listDevices();
    renderDevices();
    if (!devices.some(device => !device.is_restricted)) {
      setDeviceHint('No Spotify devices found. Open Spotify on your phone or computer, then refresh devices.');
    } else if (!silent) {
      setDeviceHint();
    }
    if (!restartNeeded) message();
  } catch (error) {
    if (!silent || error.message === 'auth') showError(error);
  }
}

async function changeDevice() {
  const previous = selectedDevice;
  const previousDeviceId = lastDevice;
  selectedDevice = ui.deviceSelect.value;
  if (selectedDevice === 'auto') {
    lastDevice = null;
    return;
  }
  if (!currentTrackUri) return;
  const device = selectedDevice;
  try {
    await queuePlayerCommand(async () => {
      throwForPlayerResponse(await api('PUT', '/me/player', { device_ids: [device], play: !paused }));
    });
    lastDevice = device;
  } catch (error) {
    selectedDevice = previous;
    lastDevice = previousDeviceId;
    ui.deviceSelect.value = previous;
    showError(error);
  }
}

// ---------- Playback ----------

function queuePlayerCommand(run) {
  pendingCommands += 1;
  localChange += 1;
  const command = playerQueue.then(run).finally(() => {
    pendingCommands -= 1;
    syncBlockedUntil = Date.now() + SYNC_GRACE_MS;
  });
  playerQueue = command.catch(() => {});
  return command;
}

// Moves playback to a device without starting it. Wakes up devices that are listed but not active.
async function transferPlayback(deviceId) {
  const response = await api('PUT', '/me/player', { device_ids: [deviceId], play: false });
  if (response.ok) await delay(DEVICE_TRANSFER_DELAY_MS);
  return response.ok;
}

// Sends a command to one device. An inactive device often answers a play command with 404;
// then playback is transferred to it and the command is sent again.
async function sendToDevice(path, body, deviceId, transferFirst = false) {
  const send = () => api('PUT', path + (deviceId ? '?device_id=' + encodeURIComponent(deviceId) : ''), body);
  const isPlay = path === '/me/player/play';
  if (transferFirst && isPlay && deviceId) await transferPlayback(deviceId);
  let response = await send();
  if (response.status === 404 && isPlay && deviceId && !transferFirst && await transferPlayback(deviceId)) {
    response = await send();
  }
  return response;
}

// Sends a play or pause command. When the device is gone in automatic mode, picks another one,
// and as a last resort tries to open the Spotify app.
async function sendPlayerCommand(path, body, deviceId = lastDevice, transferFirst = false) {
  let response = await sendToDevice(path, body, deviceId, transferFirst);
  if (response.status === 404 && selectedDevice === 'auto') {
    let device = preferredDevice((await listDevices()).filter(item => item.id !== deviceId));
    if (device) response = await sendToDevice(path, body, device.id);
    if (!device || response.status === 404) {
      device = await wakeSpotifyAndFindDevice();
      if (!device) throw new Error('nodevice');
      response = await sendToDevice(path, body, device.id);
    }
    if (response.ok) lastDevice = device.id;
  }
  throwForPlayerResponse(response);
}

// After a play command: true once Spotify reports the current track playing, or when it cannot tell.
// False when Spotify keeps reporting that nothing plays.
async function playbackStarted(session) {
  const change = localChange;
  for (let attempt = 0; attempt < PLAYBACK_CHECK_ATTEMPTS; attempt += 1) {
    await delay(PLAYBACK_CHECK_INTERVAL_MS);
    // The user paused or moved on meanwhile.
    if (session !== trackSession || change !== localChange) return true;
    let state = null;
    try {
      const response = await api('GET', '/me/player');
      if (response.status !== 204 && !response.ok) return true;
      if (response.status !== 204) state = await response.json();
    } catch {
      return true;
    }
    if (state?.is_playing && isCurrentTrack(state.item)) return true;
  }
  return false;
}

// Plays the current track from positionMs and checks that Spotify really started it. If not,
// moves playback to the device and tries once more. Returns false when a newer track took over.
async function beginPlayback(session, positionMs = 0) {
  const body = { uris: [currentTrackUri], ...(positionMs > 0 ? { position_ms: Math.round(positionMs) } : {}) };
  const play = transferFirst => queuePlayerCommand(async () => {
    await sendPlayerCommand('/me/player/play', body, await targetDeviceId(), transferFirst);
    progress.ms = positionMs;
    progress.updatedAt = performance.now();
  });
  stopPlaybackSync();
  paused = false;
  progress.ms = positionMs;
  progress.updatedAt = performance.now();
  playbackStarting = true;
  setPauseUi();
  message();
  try {
    await play(false);
    if (session === trackSession && !await playbackStarted(session)) {
      await play(true);
      if (session === trackSession && !await playbackStarted(session)) throw new Error('notplaying');
    }
  } catch (error) {
    if (session !== trackSession) return false;
    playbackStarting = false;
    paused = true;
    setPauseUi();
    if (isDeviceError(error)) restartNeeded = true;
    throw error;
  } finally {
    if (session === trackSession) playbackStarting = false;
  }
  if (session !== trackSession) return false;
  restartNeeded = false;
  clipEnded = false;
  setPauseUi();
  void refreshDevices(true);
  startPlaybackSync();
  return true;
}

// Updates the UI right away, then asks Spotify. Rolls back if it fails and nothing newer was asked.
async function requestPaused(requested) {
  if (requested && !paused) progress.ms += performance.now() - progress.updatedAt;
  else if (!requested && paused) progress.updatedAt = performance.now();
  paused = requested;
  setPauseUi();
  message();
  const command = queuePlayerCommand(() =>
    sendPlayerCommand(requested ? '/me/player/pause' : '/me/player/play'));
  const change = localChange;
  try {
    await command;
  } catch (error) {
    if (change !== localChange) return;
    // Nothing can be playing without a device, so the pause stands. Play then starts the track again.
    if (requested && isDeviceError(error)) {
      restartNeeded = true;
      return;
    }
    paused = !requested;
    setPauseUi();
    throw error;
  }
}

// Waits for the face-down gesture. Resolves true, false (no sensor) or null (cancelled).
async function waitForTurnOver() {
  ui.pauseButton.disabled = true;
  message('Turn your phone face down to start playback.');
  const wait = motion.waitForFaceDown(FACE_DOWN_SENSOR_TIMEOUT_MS);
  cancelFaceDownWait = wait.cancel;
  const turnedOver = await wait.promise;
  if (cancelFaceDownWait === wait.cancel) cancelFaceDownWait = null;
  ui.pauseButton.disabled = false;
  if (turnedOver === true) message();
  else if (turnedOver === false) message(MOTION_UNAVAILABLE);
  return turnedOver;
}

const flipToPlayEnabled = () => store.get(FLIP_TO_PLAY_KEY) === 'true';

// ---------- Clip length ----------

// Seconds of each song to play, or 0 for the whole song.
function clipSeconds() {
  const seconds = Number(store.get(CLIP_SECONDS_KEY));
  return Number.isInteger(seconds) && seconds > 0 ? seconds : 0;
}

const elapsedMs = () => (paused ? progress.ms : progress.ms + (performance.now() - progress.updatedAt));
const clipReached = () => clipSeconds() > 0 && elapsedMs() >= clipSeconds() * 1000;

// Called whenever the play state changes. Pauses the song when it reaches the clip length.
function updateClipTimer() {
  if (clipTimer !== null) clearTimeout(clipTimer);
  clipTimer = null;
  const limitMs = clipSeconds() * 1000;
  if (!limitMs || paused || playbackStarting || !currentTrackUri || playingOtherTrack || clipStopFailed) return;
  const session = trackSession;
  clipTimer = setTimeout(() => {
    clipTimer = null;
    if (session === trackSession && !paused) void stopClip();
  }, Math.max(0, limitMs - elapsedMs()));
}

async function stopClip() {
  try {
    await requestPaused(true);
    clipEnded = true;
    message(CLIP_FINISHED);
  } catch (error) {
    // Do not keep retrying a pause that Spotify rejects.
    clipStopFailed = true;
    showError(error);
  }
}

// Starts a song. Returns true when playback (or the Spotify sign-in) started.
async function startTrack(trackId, card = null) {
  const session = ++trackSession;
  currentCard = card;
  clipEnded = false;
  clipStopFailed = false;
  playingOtherTrack = false;
  restartNeeded = false;
  try {
    if (!store.get('refresh')) {
      scanner.stop();
      await login({ cardId: card?.id, trackId: card?.id ? null : trackId });
      return true;
    }
    currentTrackUri = 'spotify:track:' + trackId;
    previewTrackUri = null;
    progress.ms = 0;
    progress.durationMs = 0;
    progress.updatedAt = performance.now();
    if (!card) cardPreview.clear();
    setCardFlipped(false);
    if (flipToPlayEnabled()) {
      show('play');
      const turnedOver = await waitForTurnOver();
      if (session !== trackSession || turnedOver === null) return false;
      if (!turnedOver) {
        await startScanWithMessage(MOTION_UNAVAILABLE);
        return false;
      }
    }
    show('play');
    return await beginPlayback(session);
  } catch (error) {
    if (session !== trackSession) return false;
    if (error.message === 'auth') {
      showError(error);
      return false;
    }
    // Keep the card on screen; the message explains how to open Spotify, and play tries again.
    if (isDeviceError(error)) {
      showError(error);
      return true;
    }
    await startScanWithMessage(errorText(error));
    return false;
  }
}

async function togglePause() {
  if (paused && flipToPlayEnabled() && await waitForTurnOver() !== true) return;
  try {
    if (paused) clipStopFailed = false;
    const clipOver = clipSeconds() > 0 && (clipEnded || clipReached());
    if (paused && (clipOver || restartNeeded)) {
      // Start the track again: from the beginning when the clip is over, otherwise where it stopped.
      await beginPlayback(trackSession, clipOver ? 0 : progress.ms);
      return;
    }
    await requestPaused(!paused);
  } catch (error) {
    showError(error);
  }
}

async function nextCard() {
  history.replaceState({}, '', REDIRECT);
  trackSession += 1;
  if (cancelFaceDownWait) {
    cancelFaceDownWait();
    await startScan();
    return;
  }
  let failure = null;
  try {
    // Spotify rejects pausing a player that is already paused.
    if (!paused) await requestPaused(true);
  } catch (error) {
    failure = error;
  }
  await startScan();
  if (failure) showError(failure);
}

// Spotify may relink a track to another URI for the user's market.
const isCurrentTrack = item => Boolean(item) &&
  (item.uri === currentTrackUri || item.linked_from?.uri === currentTrackUri);

// Reads the player state, so changes made in the Spotify app show up here.
async function syncPlayback() {
  if (syncInFlight || pendingCommands || Date.now() < syncBlockedUntil) return;
  const change = localChange;
  const isStale = () => change !== localChange || pendingCommands > 0;
  syncInFlight = true;
  try {
    const response = await api('GET', '/me/player');
    if (response.status === 401) throw new Error('auth');
    if (response.status !== 204 && !response.ok) return;
    const state = response.status === 204 ? null : await response.json();
    if (isStale()) return;
    paused = !state?.is_playing;
    playingOtherTrack = Boolean(state?.item) && !isCurrentTrack(state.item);
    if (isCurrentTrack(state?.item)) {
      progress.ms = state.progress_ms ?? 0;
      progress.durationMs = state.item.duration_ms ?? 0;
      progress.updatedAt = performance.now();
      if (!currentCard && previewTrackUri !== currentTrackUri) await renderTrackPreview(state.item);
    }
    drawProgress();
    setPauseUi();
  } catch (error) {
    if (error.message === 'auth' && change === localChange) showError(error);
  } finally {
    syncInFlight = false;
  }
}

function startPlaybackSync() {
  stopPlaybackSync();
  syncBlockedUntil = Date.now() + SYNC_GRACE_MS;
  void syncPlayback();
  syncTimer = setInterval(syncPlayback, SYNC_INTERVAL_MS);
}

function stopPlaybackSync() {
  if (syncTimer !== null) clearInterval(syncTimer);
  syncTimer = null;
}

// ---------- Card preview ----------

function setPauseUi() {
  ui.pauseIcon.textContent = paused ? 'play_arrow' : 'pause';
  ui.pauseButton.setAttribute('aria-label', paused ? 'Play' : 'Pause');
  ui.equalizer.classList.toggle('playing', !paused);
  updateProgressLoop();
  updateClipTimer();
}

function setCardFlipped(flipped) {
  cardPreview.setFlipped(flipped);
  const label = flipped ? 'Turn card back' : 'Turn over card';
  ui.flipButton.setAttribute('aria-pressed', String(flipped));
  ui.flipButton.setAttribute('aria-label', label);
  ui.flipButton.title = label;
  if (flipped) drawProgress();
  updateProgressLoop();
}

function drawProgress() {
  if (!cardPreview.hasMarker()) return;
  const elapsed = paused ? progress.ms : progress.ms + (performance.now() - progress.updatedAt);
  const position = progress.durationMs > 0 ? Math.max(0, Math.min(1, elapsed / progress.durationMs)) : 0;
  cardPreview.drawFront(position);
}

const isMarkerMoving = () => !paused && currentView() === 'play' &&
  cardPreview.isFlipped() && cardPreview.hasMarker();

// Animates the progress marker only while it moves and can be seen.
function updateProgressLoop() {
  if (!isMarkerMoving()) {
    if (progressFrame !== null) cancelAnimationFrame(progressFrame);
    progressFrame = null;
    return;
  }
  if (progressFrame !== null) return;
  const step = () => {
    progressFrame = null;
    if (!isMarkerMoving()) return;
    drawProgress();
    progressFrame = requestAnimationFrame(step);
  };
  progressFrame = requestAnimationFrame(step);
}

// Plain Spotify track QR codes have no card data; show the title and artist from Spotify.
async function renderTrackPreview(track) {
  previewTrackUri = currentTrackUri;
  try {
    await cardPreview.render({
      title: track.name || '',
      artists: (track.artists || []).map(artist => artist.name).filter(Boolean),
      show_single_artist: false,
      playlist: '',
      card_color: null,
      is_black_and_white: false
    });
  } catch (error) {
    console.error('Could not render the Spotify track card.', error);
    message('Could not render this card preview.');
  }
}

// ---------- Cards ----------

function parseTrack(text) {
  const match = String(text).match(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/);
  return match ? match[1] : null;
}

// Accepts a bare card ID or any URL with an ?id= parameter.
function parseCardId(value) {
  const text = String(value || '').trim();
  if (isCardId(text)) return text;
  try {
    const id = new URL(text, location.href).searchParams.get('id');
    return isCardId(id) ? id : null;
  } catch {
    return null;
  }
}

const isValidCard = card => Boolean(card) && typeof card.spotify_id === 'string' &&
  Array.isArray(card.artists) && card.artists.every(artist => typeof artist === 'string');

async function loadCardById(cardId, fromScan = false) {
  show('scan');
  if (!window.chronoSupabase) {
    message('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in js/supabase.js to load Chrono cards.');
    return false;
  }
  try {
    const { data: card, error } = await window.chronoSupabase
      .from('cards')
      .select(CARD_COLUMNS)
      .eq('id', cardId)
      .single();
    // The scanner was stopped meanwhile, for example by opening the settings.
    if (fromScan && !scanner.isRunning()) return false;
    if (error) {
      if (error.code === 'PGRST116') {
        message('No Chrono card was found for this ID. Check the QR code and try again.');
      } else {
        console.error('Could not load the Chrono card from Supabase.', error);
        message(error.code === '42501'
          ? 'Card access is misconfigured.'
          : 'Could not load this card. Check your connection and try again.');
      }
      return false;
    }
    if (!isValidCard(card)) {
      message('This Chrono card has incomplete or invalid data.');
      return false;
    }
    await cardPreview.render(card);
    if (fromScan) scanner.stop();
    const started = await startTrack(card.spotify_id, card);
    if (started) history.replaceState({}, '', '?id=' + encodeURIComponent(cardId));
    return started;
  } catch (error) {
    console.error('Could not load the Chrono card.', error);
    message('Could not load this card. Check your connection and try again.');
    return false;
  }
}

// ---------- Scanner ----------

// True when the same code was handled within the cooldown. Otherwise records it.
function isRecentScan(code) {
  const now = Date.now();
  for (const [scannedCode, scannedAt] of recentScans) {
    if (now - scannedAt >= SCAN_COOLDOWN_MS) recentScans.delete(scannedCode);
  }
  if (recentScans.has(code)) return true;
  recentScans.set(code, now);
  return false;
}

function handleScannedCode(data) {
  if (cardLookupInProgress) return;
  const trackId = parseTrack(data);
  if (trackId) {
    scanner.stop();
    void startTrack(trackId);
    return;
  }
  const cardId = parseCardId(data);
  if (!cardId) {
    if (!isRecentScan(data)) message(INVALID_CARD_CODE);
    return;
  }
  if (isRecentScan(cardId)) return;
  cardLookupInProgress = true;
  void loadCardById(cardId, true).finally(() => {
    cardLookupInProgress = false;
  });
}

async function startScan() {
  scanStarted = true;
  message();
  show('scan');
  return scanner.start();
}

// Starts the camera and then shows text, unless the camera failed with its own message.
async function startScanWithMessage(text) {
  if (await startScan() && text) message(text);
}

// ---------- Errors ----------

function errorText(error) {
  switch (error?.message) {
    case 'nodevice': return 'Spotify is not open on any device. Open Spotify on your phone or computer, then press play.';
    case 'deviceunavailable': return 'That Spotify device is unavailable. Open Spotify on it or choose another device in the play settings, then press play.';
    case 'notplaying': return 'Spotify did not start playing. Open Spotify on your phone or computer, then press play.';
    case 'premium': return 'Spotify Premium is required for playback.';
    case 'rate': return 'Spotify is busy. Try again shortly.';
    case 'auth': return 'Please connect Spotify again.';
    case 'storage': return 'Browser storage is required to connect Spotify.';
    case 'network': return 'Could not reach Spotify. Check your connection and try again.';
    case 'fail': return 'Spotify could not start playback. Refresh devices and try again.';
    default: return 'Playback failed. Check that Spotify is open.';
  }
}

// Shows a playback error. A sign-in problem starts a new Spotify sign-in that returns here.
function showError(error) {
  console.error('Spotify playback request failed.', error);
  if (error?.message !== 'auth') {
    message(errorText(error), { openSpotify: isDeviceError(error) });
    return;
  }
  const trackId = currentTrackUri ? currentTrackUri.split(':').pop() : null;
  ['access', 'refresh', 'exp'].forEach(store.del);
  scanner.stop();
  login({
    cardId: currentCard?.id,
    trackId: currentCard?.id ? null : trackId,
    view: currentView() === 'settings' ? 'settings' : null
  }).catch(async loginError => {
    signOut();
    await startScan();
    message(errorText(loginError));
  });
}

function signOut() {
  AUTH_KEYS.forEach(store.del);
  trackSession += 1;
  currentTrackUri = null;
  currentCard = null;
  lastDevice = null;
  cardPreview.clear();
}

// ---------- Settings ----------

function saveFlipToPlay() {
  if (store.set(FLIP_TO_PLAY_KEY, String(ui.flipToPlay.checked))) {
    setSettingsMessage(ui.motionStatus, 'Saved: Playback settings are updated.');
  } else {
    setSettingsMessage(ui.motionStatus, 'Error: Browser storage is unavailable.');
    console.error('Unable to save the playback setting.');
  }
}

function saveClipLength() {
  if (store.set(CLIP_SECONDS_KEY, ui.clipLength.value)) {
    setSettingsMessage(ui.clipStatus, 'Saved: Playback settings are updated.');
  } else {
    setSettingsMessage(ui.clipStatus, 'Error: Browser storage is unavailable.');
    console.error('Unable to save the clip length setting.');
  }
  updateClipTimer();
}

function initClipSetting() {
  const value = String(clipSeconds());
  if ([...ui.clipLength.options].some(option => option.value === value)) {
    ui.clipLength.value = value;
  } else {
    ui.clipLength.value = '0';
    store.del(CLIP_SECONDS_KEY);
  }
}

function setMotionAvailable(available) {
  ui.flipToPlay.disabled = !available;
  ui.motionSetting.classList.toggle('is-disabled', !available);
  if (available) {
    ui.motionSupport.textContent = 'When enabled, turn the screen face down to start playback.';
    return;
  }
  ui.flipToPlay.checked = false;
  if (!store.set(FLIP_TO_PLAY_KEY, 'false')) {
    setSettingsMessage(ui.motionStatus, 'Error: Browser storage is unavailable.');
    console.error('Unable to save the playback setting.');
  }
  ui.motionSupport.textContent = 'Unavailable: this device has no accessible motion sensor.';
}

async function changeFlipToPlay() {
  const input = ui.flipToPlay;
  if (input.checked && motion.needsPermission()) {
    try {
      if (await motion.requestPermission() !== 'granted') {
        input.checked = false;
        ui.motionSupport.textContent = 'Motion sensor permission was not granted.';
        saveFlipToPlay();
        return;
      }
      if (!await motion.hasReading(MOTION_CHECK_MS)) {
        setMotionAvailable(false);
        saveFlipToPlay();
        return;
      }
    } catch (error) {
      input.checked = false;
      ui.motionSupport.textContent = 'Motion sensor permission could not be requested.';
      console.error('Unable to access the device motion sensor.', error);
      return;
    }
  }
  saveFlipToPlay();
}

function initMotionSetting() {
  ui.flipToPlay.checked = flipToPlayEnabled();
  if (!motion.isSupported()) setMotionAvailable(false);
  else if (motion.needsPermission()) setMotionAvailable(true);
  else motion.hasReading(MOTION_CHECK_MS).then(setMotionAvailable);
}

// ---------- Startup ----------

// On phones the link opens the Spotify app; elsewhere the Spotify web player in a new tab,
// which also counts as a playback device.
function initOpenSpotifyLink() {
  if (isMobileDevice()) {
    ui.openSpotify.href = SPOTIFY_APP_URL;
    return;
  }
  ui.openSpotify.href = SPOTIFY_WEB_PLAYER_URL;
  ui.openSpotify.target = '_blank';
  ui.openSpotify.rel = 'noopener';
}

function bindEvents() {
  ui.pauseButton.addEventListener('click', togglePause);
  ui.nextButton.addEventListener('click', nextCard);
  ui.flipButton.addEventListener('click', () => setCardFlipped(!cardPreview.isFlipped()));
  ui.deviceSelect.addEventListener('change', changeDevice);
  ui.refreshDevicesButton.addEventListener('click', () => refreshDevices());
  ui.flipToPlay.addEventListener('change', changeFlipToPlay);
  ui.clipLength.addEventListener('change', saveClipLength);
  ui.settingsOpen.addEventListener('click', event => {
    event.preventDefault();
    if (location.hash !== '#settings') location.hash = 'settings';
    openPlaySettings();
  });
  ui.settingsBack.addEventListener('click', event => {
    if (ui.settingsBack.dataset.home) return;
    event.preventDefault();
    if (location.hash) location.hash = 'play';
    else closePlaySettings();
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#settings') openPlaySettings();
    else closePlaySettings();
  });
  // Back from the Spotify app or another tab: try the track again if it could not start.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && restartNeeded && paused &&
      currentView() === 'play' && !ui.pauseButton.disabled) void togglePause();
  });
  window.addEventListener('pagehide', () => scanner.stop());
  // Restart the camera when the page comes back from the back/forward cache.
  window.addEventListener('pageshow', event => {
    if (event.persisted && currentView() === 'scan') void startScan();
  });
}

const clearPending = () => PENDING_KEYS.forEach(store.del);
const isValidState = state => Boolean(state) && state === store.get('state');

// Back from the Spotify sign-in page with ?code= or ?error=.
async function finishLogin(params) {
  const validState = isValidState(params.get('state'));
  history.replaceState({}, '', REDIRECT);
  if (!params.has('code')) {
    store.del('state');
    clearPending();
    await startScan();
    message(validState ? 'Spotify sign-in was cancelled.' : 'Spotify sign-in could not be verified.');
    return;
  }
  if (!validState) {
    clearPending();
    await startScan();
    message('Spotify sign-in could not be verified.');
    return;
  }
  try {
    await tokenRequest({
      grant_type: 'authorization_code',
      code: params.get('code'),
      redirect_uri: REDIRECT,
      code_verifier: store.get('verifier') || ''
    });
  } catch (error) {
    clearPending();
    await startScan();
    message(error.message === 'storage' ? errorText(error) : 'Spotify sign-in failed.');
    return;
  }
  store.del('verifier');
  store.del('state');
  const pendingCardId = store.get('pendingCardId');
  const pendingTrack = store.get('pendingTrack');
  const pendingView = store.get('pendingView');
  clearPending();
  if (pendingCardId) {
    await openCard(pendingCardId);
  } else if (pendingTrack) {
    await startTrack(pendingTrack);
  } else if (pendingView === 'settings' || pendingView === 'settings-home') {
    history.replaceState({}, '', REDIRECT + '#settings');
    if (pendingView === 'settings-home') settingsBackToHome();
    openPlaySettings();
  } else {
    await startScan();
  }
}

// Opens a card from the page URL or after sign-in. Falls back to the scanner, keeping any message.
async function openCard(cardId) {
  const loaded = await loadCardById(cardId);
  if (loaded) return;
  history.replaceState({}, '', REDIRECT);
  // startTrack may already have started the scanner or a new Spotify sign-in.
  if (!scanStarted && !loginRedirecting) await startScanWithMessage(ui.message.textContent);
}

async function init() {
  forgetTokensOfOtherClient();
  bindEvents();
  initMotionSetting();
  initClipSetting();
  initOpenSpotifyLink();
  setPauseUi();

  const params = new URLSearchParams(location.search);
  if (params.has('code') || params.has('error')) {
    await finishLogin(params);
    return;
  }
  if (!store.get('refresh')) {
    // Sign in right away, then come back to the scanned card or the settings.
    try {
      await login({
        cardId: parseCardId(params.get('id')),
        view: location.hash === '#settings' ? 'settings-home' : null
      });
    } catch (error) {
      history.replaceState({}, '', REDIRECT);
      await startScan();
      message(error.message === 'storage' ? errorText(error) : 'Spotify sign-in could not be started.');
    }
    return;
  }
  if (params.has('id')) {
    const cardId = parseCardId(params.get('id'));
    if (cardId) {
      await openCard(cardId);
    } else {
      history.replaceState({}, '', REDIRECT);
      await startScanWithMessage(INVALID_CARD_CODE);
    }
    return;
  }
  if (location.hash === '#settings') {
    settingsBackToHome();
    openPlaySettings();
  } else {
    await startScan();
  }
}

void init();
