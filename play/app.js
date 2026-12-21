// Play page: scan a Chrono card, load it from Supabase and play the song through the Spotify Web API.
// Also runs games without printed cards (game.js, game-logic.js, timeline.js).
// Helpers: motion.js (face-down gate), backup.js (export and import), error-sound.js (sound for errors while face down), scanner.js (camera QR scanner), card-preview.js (card canvas).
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
const PLAY_DEVICE_KEY = 'chrono.playDevice';
const AUTH_KEYS = ['access', 'refresh', 'exp', 'verifier', 'state'];
const PENDING_KEYS = ['pendingCardId', 'pendingTrack', 'pendingView'];

const CARD_ID_PATTERN = /^[A-Za-z0-9]{10}$/;
const CARD_COLUMNS = 'id, spotify_id, title, artists, playlist, show_single_artist, is_black_and_white, card_color, ' +
  'release_date, song_length, shazam_searches, spotify_streams, units_sold, peak_chart_position, ' +
  'song_word_count, estimated_earnings, created_at';
const CARD_DATA_COLUMNS = ', custom_data, selected_data';
const UNKNOWN_COLUMN_CODES = ['42703', 'PGRST204'];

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
// When a device that already played music disappears, look for it again this long.
const RECONNECT_MS = 4000;
const RECONNECT_INTERVAL_MS = 750;
// Spotify sometimes reports no player for a moment. Check again before believing it.
const MISSING_PLAYER_RECHECK_MS = 1000;
// This close to the end, a missing player means that the song is over.
const SONG_END_MS = 5000;
const MAX_CLIP_SECONDS = 3600;
// Pausing takes effect about half a request after it is sent. Send it that much earlier, up to this limit.
const MAX_PAUSE_LEAD_MS = 300;
// Spotify sometimes accepts a play command without starting playback; check this often.
// The playing indicator does not wait for these checks: Spotify can report the song seconds late.
const PLAYBACK_CHECK_DELAYS_MS = [250, 250, 500, 1000, 1000];
const SPOTIFY_APP_URL = 'spotify://';
const SPOTIFY_WEB_PLAYER_URL = 'https://open.spotify.com/';
const DEVICE_ERRORS = ['nodevice', 'noowndevice', 'deviceunavailable', 'notplaying'];

// ---------- Helpers ----------

const { t } = window.chronoI18n;

const $ = id => document.getElementById(id);
const role = name => document.querySelector(`[data-role="${name}"]`);
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const isCardId = value => CARD_ID_PATTERN.test(value || '');
const isDeviceError = error => DEVICE_ERRORS.includes(error?.message);
const isMobileDevice = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// The Spotify device type of the device this page runs on.
function ownDeviceType() {
  if (!isMobileDevice()) return 'Computer';
  const agent = navigator.userAgent;
  const phone = /iPhone|iPod/i.test(agent) || (/Android/i.test(agent) && /Mobile/i.test(agent));
  return phone ? 'Smartphone' : 'Tablet';
}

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
  },
  // Drops the in-memory copy after an import changed localStorage.
  reload: key => memoryStore.delete(key)
};

const CLIENT_ID = store.get(CLIENT_ID_OVERRIDE_KEY)?.trim() || DEFAULT_CLIENT_ID;

const ui = {
  main: document.querySelector('main'),
  header: role('play-header'),
  views: {
    scan: $('scan'), play: $('play'), settings: $('play-settings'), fix: $('fix-card'),
    'game-setup': $('game-setup-view'), 'game-result': $('game-result-view')
  },
  message: $('message'),
  openSpotify: role('open-spotify'),
  messageAction: role('message-action'),
  playMessage: role('play-message'),
  settingsMessageSlot: role('settings-message-slot'),
  gameMessageSlot: role('game-message-slot'),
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
  wholeSong: role('whole-song'),
  clipLength: role('clip-length'),
  clipLengthRow: role('clip-length-row'),
  motionSetting: role('motion-setting'),
  motionSupport: role('motion-support'),
  language: role('language'),
  languageStatus: role('language-status')
};

const cardPreview = window.chronoCardPreview;
const motion = window.chronoMotion;
const scanner = window.chronoScanner.create({
  video: ui.video,
  canvas: ui.canvas,
  onCode: handleScannedCode,
  onError: message
});
const game = window.chronoGame.create({
  store, show, currentView: () => currentView(), message, flipCard: setCardFlipped, playCard: playGameCard, stopMusic
});

// ---------- State ----------

let currentCard = null;
let currentTrackUri = null;
// Promise of the track Spotify plays for currentTrackUri, see isCurrentTrack().
let playedTrack = null;
// Bumped whenever a track starts or is abandoned, so older async work can tell it is stale.
let trackSession = 0;
let previewTrackUri = null;
let paused = true;
const progress = { ms: 0, durationMs: 0, updatedAt: 0 };
let progressFrame = null;
// Play only the first seconds of each song: the timer pauses at the limit, then play starts over.
let clipTimer = null;
// How long the last play or pause request took.
let commandMs = 0;
let clipEnded = false;
let clipStopFailed = false;
// True while Spotify plays a track other than the scanned one, for example one started in the Spotify app.
let playingOtherTrack = false;
// Set when the track could not start on any device. Play then starts the track again instead of resuming.
let restartNeeded = false;
// Like restartNeeded, but only a tap on play starts the track, not coming back to the page.
let restartOnPlay = false;
// True until Spotify accepted a play command. Until then the page does not show the song as playing.
let playbackStarting = false;
// True after that, until Spotify also reports the song as playing. The song counts as playing meanwhile.
let playbackUnconfirmed = false;
// True once Spotify has the song. The playing indicator is only shown then.
let connected = false;

// 'own' (this device), 'auto' or a Spotify device ID.
let selectedDevice = store.get(PLAY_DEVICE_KEY) || 'own';
let lastDevice = null;
// The device that last played music on this page, as { id, name, type }. Reconnecting only looks for this one.
let workingDevice = null;
// How many times in a row Spotify reported no player.
let missingPlayerCount = 0;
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
// Whether the motion sensor permission was granted since the page loaded.
let motionGranted = false;
// The button shown with the current message, see message().
let messageAction = null;
let viewBeforeSettings = 'scan';
// Translation key of the motion sensor help text, kept so a language change can redraw it.
let motionSupportKey = null;

// ---------- Views and messages ----------

const currentView = () => ui.main.dataset.view;

function show(view) {
  for (const [name, element] of Object.entries(ui.views)) element.hidden = name !== view;
  ui.header.hidden = view !== 'scan' && view !== 'play';
  ui.main.dataset.view = view;
  placePlayMessage(view);
  game.shown(view);
  if (view === 'scan') stopPlaybackSync();
  updateProgressLoop();
}

// openSpotify: also show the Open Spotify link, for errors about missing Spotify devices.
// action: also show a button, as { label: translation key, run: click handler }.
function message(text = '', { openSpotify = false, action = null } = {}) {
  ui.message.textContent = text;
  ui.openSpotify.hidden = !(text && openSpotify);
  messageAction = text ? action : null;
  ui.messageAction.hidden = !messageAction;
  ui.messageAction.textContent = messageAction ? t(messageAction.label) : '';
}

// The playback message (with its Open Spotify link) sits below the camera or the card controls.
// In play settings it moves below the device picker, so device problems show next to it.
// In a game it turns with the card towards the team whose turn it is.
function placePlayMessage(view) {
  if (view === 'settings') ui.settingsMessageSlot.append(ui.playMessage);
  else if (game.isActive()) ui.gameMessageSlot.append(ui.playMessage);
  else if (ui.playMessage.parentElement !== ui.main) ui.main.append(ui.playMessage);
}

// Settings messages appear below the setting that was changed (target: a status element).
function setSettingsMessage(target, text = '') {
  [ui.motionStatus, ui.clipStatus, ui.languageStatus].forEach(status => {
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
  game.openSettings();
  show('settings');
  void refreshDevices(true);
}

// Settings opened straight from a link (the landing page Settings button): Back leads home.
function settingsBackToHome() {
  ui.settingsBack.href = '../';
  ui.settingsBack.dataset.home = 'true';
  labelSettingsBack();
}

function labelSettingsBack() {
  if (!ui.settingsBack.dataset.home) return;
  ui.settingsBack.setAttribute('aria-label', t('common.backHome'));
  ui.settingsBack.title = t('common.backHome');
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

// Redirects to Spotify. The first three options say what to reopen after signing in.
// chooseAccount: let the user switch accounts instead of signing in again right away.
async function login({ cardId, trackId, view, chooseAccount = false } = {}) {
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
    message(t('play.connecting'));
    location.href = SPOTIFY_AUTHORIZE_URL + new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
      code_challenge: challenge,
      scope: SCOPE,
      state,
      ...(chooseAccount ? { show_dialog: 'true' } : {})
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

// Spotify answers 403 both without Premium and for accounts that are not on the allowlist of
// the Spotify app. Only the text of the answer tells them apart.
async function forbiddenError(response) {
  const text = await response.text().catch(() => '');
  return new Error(/not\s+(be\s+)?registered|developer\.spotify\.com/i.test(text) ? 'unregistered' : 'premium');
}

async function throwForPlayerResponse(response) {
  if (response.status === 401) throw new Error('auth');
  if (response.status === 403) throw await forbiddenError(response);
  if (response.status === 429) throw new Error('rate');
  if (response.status === 404) {
    if (selectedDevice === 'own') throw new Error('noowndevice');
    throw new Error(selectedDevice === 'auto' ? 'nodevice' : 'deviceunavailable');
  }
  if (!response.ok) throw new Error('fail');
}

// The Spotify track, or null when Spotify does not have it or cannot play it in the user's country.
async function fetchTrack(trackId) {
  const response = await api('GET', `/tracks/${encodeURIComponent(trackId)}?market=from_token`);
  if (response.status === 400 || response.status === 404) return null;
  if (response.status === 401) throw new Error('auth');
  if (response.status === 403) throw await forbiddenError(response);
  if (response.status === 429) throw new Error('rate');
  if (!response.ok) throw new Error('fail');
  const track = await response.json();
  return track.is_playable === false ? null : track;
}

// Spotify answers play commands for missing tracks in different ways, so ask for the track itself.
// False when Spotify cannot tell: then the original error is shown.
async function isTrackGone(trackUri) {
  try {
    return await fetchTrack(trackUri.split(':').pop()) === null;
  } catch {
    return false;
  }
}

// ---------- Devices ----------

async function listDevices() {
  const response = await api('GET', '/me/player/devices');
  if (response.status === 401) throw new Error('auth');
  if (response.status === 403) throw await forbiddenError(response);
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

// The device this page runs on. Spotify does not say which one that is, so match by device type.
function ownDevice(devices) {
  const own = devices.filter(device => !device.is_restricted && device.type === ownDeviceType());
  return own.find(device => device.id === lastDevice) ||
    own.find(device => device.is_active) ||
    own[0] || null;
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
  const text = t('play.opening');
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

const isSameDevice = (device, other) => device.id === other.id ||
  Boolean(other.name) && device.name === other.name && device.type === other.type;

// Spotify can give a device a new ID when its app restarts, so the name and type count too.
function listedWorkingDevice(devices) {
  const usable = devices.filter(device => !device.is_restricted);
  return usable.find(device => device.id === workingDevice?.id) ||
    usable.find(device => workingDevice && isSameDevice(device, workingDevice)) || null;
}

// Looks for the device that worked before, for up to RECONNECT_MS. After that it counts as gone,
// and the next attempt starts from scratch.
async function findWorkingDevice() {
  const session = trackSession;
  const deadline = Date.now() + RECONNECT_MS;
  while (workingDevice) {
    const device = listedWorkingDevice(await listDevices());
    if (device) return device;
    if (session !== trackSession) return null;
    if (Date.now() >= deadline) workingDevice = null;
    else await delay(RECONNECT_INTERVAL_MS);
  }
  return null;
}

function rememberWorkingDevice() {
  const { id, name, type } = spotifyDevices.find(device => device.id === lastDevice) || { id: lastDevice };
  workingDevice = id ? { id, name, type } : null;
}

async function targetDeviceId() {
  if (selectedDevice === 'own') {
    // Without an earlier connection, look once and fail right away: no waiting and no
    // switching to other devices. A device that worked before gets a few seconds to come back.
    const own = workingDevice ? await findWorkingDevice() : ownDevice(await listDevices());
    if (!own) throw new Error('noowndevice');
    lastDevice = own.id;
    return lastDevice;
  }
  if (selectedDevice !== 'auto') return selectedDevice;
  const device = preferredDevice(await listDevices());
  if (device) lastDevice = device.id;
  return lastDevice;
}

function renderDevices() {
  const select = ui.deviceSelect;
  select.replaceChildren(new Option(t('settings.thisDevice'), 'own'), new Option(t('settings.automatic'), 'auto'));
  spotifyDevices.filter(device => !device.is_restricted).forEach(device => {
    const phone = device.type === 'Smartphone' ? t('settings.phone') : '';
    const active = device.is_active ? t('settings.active') : '';
    select.add(new Option(`${device.name}${phone}${active}`, device.id));
  });
  if (![...select.options].some(option => option.value === selectedDevice)) selectedDevice = 'own';
  select.value = selectedDevice;
}

// silent: only report sign-in problems, not other failures.
async function refreshDevices(silent = false) {
  try {
    const devices = await listDevices();
    renderDevices();
    if (!devices.some(device => !device.is_restricted)) {
      setDeviceHint(t('settings.noDevices'));
    } else if (!silent) {
      setDeviceHint();
    }
    if (!restartNeeded) message();
  } catch (error) {
    if (!silent || ['auth', 'unregistered'].includes(error.message)) showError(error);
  }
}

async function changeDevice() {
  const previous = selectedDevice;
  const previousDeviceId = lastDevice;
  selectedDevice = ui.deviceSelect.value;
  workingDevice = null;
  if (selectedDevice === 'own' || selectedDevice === 'auto') {
    store.set(PLAY_DEVICE_KEY, selectedDevice);
    lastDevice = null;
    return;
  }
  if (!currentTrackUri) store.set(PLAY_DEVICE_KEY, selectedDevice);
  if (!currentTrackUri) return;
  const device = selectedDevice;
  try {
    await queuePlayerCommand(async () => {
      await throwForPlayerResponse(await api('PUT', '/me/player', { device_ids: [device], play: !paused }));
    });
    lastDevice = device;
    rememberWorkingDevice();
    store.set(PLAY_DEVICE_KEY, device);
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
  const send = async () => {
    const started = performance.now();
    const response = await api('PUT', path + (deviceId ? '?device_id=' + encodeURIComponent(deviceId) : ''), body);
    commandMs = performance.now() - started;
    return response;
  };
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
    connected = false;
    setPauseUi();
    let device = preferredDevice((await listDevices()).filter(item => item.id !== deviceId));
    if (device) response = await sendToDevice(path, body, device.id);
    if (!device || response.status === 404) {
      device = await wakeSpotifyAndFindDevice();
      if (!device) throw new Error('nodevice');
      response = await sendToDevice(path, body, device.id);
    }
    if (response.ok) lastDevice = device.id;
  } else if (response.status === 404 && path === '/me/player/play' && workingDevice) {
    const device = await findWorkingDevice();
    if (device) {
      // The device forgot what it was playing, so always send the track and position.
      const track = body || { uris: [currentTrackUri], position_ms: Math.round(progress.ms) };
      response = await sendToDevice(path, track, device.id, true);
      if (response.ok) lastDevice = device.id;
    }
  }
  await throwForPlayerResponse(response);
}

// After a play command: true once Spotify reports the current track playing, or when it cannot tell.
// False when Spotify keeps reporting that nothing plays. Fails when that is because the track is gone.
async function playbackStarted(session) {
  const change = localChange;
  for (const wait of PLAYBACK_CHECK_DELAYS_MS) {
    await delay(wait);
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
    if (state?.is_playing && await isCurrentTrack(state.item)) {
      // Count from the position Spotify reports, so short play lengths are as exact as possible.
      if (session === trackSession && change === localChange && Number.isFinite(state.progress_ms)) {
        setProgress(state);
      }
      return true;
    }
  }
  if (session === trackSession && await isTrackGone(currentTrackUri)) throw new Error('trackgone');
  return false;
}

function setProgress(state) {
  progress.ms = state.progress_ms ?? 0;
  progress.durationMs = state.item.duration_ms ?? 0;
  progress.updatedAt = performance.now();
}

// Spotify sometimes plays the song although it answered that the device is missing, or reports it
// late. Then there is no error: takes over the running song and returns true.
async function adoptRunningTrack(session) {
  const change = localChange;
  try {
    const response = await api('GET', '/me/player');
    const state = response.status === 200 ? await response.json() : null;
    if (!state?.is_playing || !await isCurrentTrack(state.item)) return false;
    if (session !== trackSession || change !== localChange) return false;
    adoptTrack(state);
    return true;
  } catch {
    return false;
  }
}

function adoptTrack(state) {
  setProgress(state);
  paused = false;
  playbackStarting = false;
  playbackUnconfirmed = false;
  restartNeeded = false;
  restartOnPlay = false;
  playingOtherTrack = false;
  clipEnded = false;
  connected = true;
  lastDevice = state.device?.id || lastDevice;
}

// Plays the current track from positionMs and checks that Spotify really started it. If not,
// moves playback to the device and tries once more. Returns false when a newer track took over.
async function beginPlayback(session, positionMs = 0) {
  const body = { uris: [currentTrackUri], ...(positionMs > 0 ? { position_ms: Math.round(positionMs) } : {}) };
  // The music starts about when Spotify accepts the command, so the song counts as playing from then on.
  const play = async transferFirst => {
    await queuePlayerCommand(async () => {
      await sendPlayerCommand('/me/player/play', body, await targetDeviceId(), transferFirst);
      progress.ms = positionMs;
      progress.updatedAt = performance.now();
    });
    if (session !== trackSession) return;
    playbackStarting = false;
    playbackUnconfirmed = true;
    restartNeeded = false;
    restartOnPlay = false;
    clipEnded = false;
    connected = true;
    setPauseUi();
  };
  stopPlaybackSync();
  paused = false;
  progress.ms = positionMs;
  progress.updatedAt = performance.now();
  playbackStarting = true;
  connected = false;
  setPauseUi();
  message();
  try {
    await play(false);
    if (session === trackSession && !await playbackStarted(session)) {
      playbackStarting = true;
      playbackUnconfirmed = false;
      connected = false;
      setPauseUi();
      await play(true);
      if (session === trackSession && !await playbackStarted(session)) throw new Error('notplaying');
    }
  } catch (error) {
    const running = session === trackSession && isDeviceError(error) && await adoptRunningTrack(session);
    if (!running) {
      if (session === trackSession && ['fail', 'premium', ...DEVICE_ERRORS].includes(error.message) &&
          await isTrackGone(currentTrackUri)) error = new Error('trackgone');
      if (session !== trackSession) return false;
      playbackStarting = false;
      paused = true;
      connected = false;
      setPauseUi();
      if (isDeviceError(error) || error.message === 'unregistered') restartNeeded = true;
      else restartOnPlay = true;
      // Keep looking: when the song turns out to play after all, syncPlayback removes the error.
      if (isDeviceError(error) && currentView() !== 'scan') startPlaybackSync();
      throw error;
    }
  } finally {
    if (session === trackSession) playbackUnconfirmed = false;
  }
  if (session !== trackSession) return false;
  rememberWorkingDevice();
  setPauseUi();
  if (selectedDevice === 'auto') void refreshDevices(true);
  startPlaybackSync();
  return true;
}

// Pausing updates the UI right away; resuming only once Spotify accepted it.
// Rolls back if it fails and nothing newer was asked.
async function requestPaused(requested) {
  if (requested && !paused) progress.ms += performance.now() - progress.updatedAt;
  else if (!requested && paused) progress.updatedAt = performance.now();
  const session = trackSession;
  paused = requested;
  if (!requested) playbackStarting = true;
  setPauseUi();
  message();
  const command = queuePlayerCommand(async () => {
    const deviceId = requested ? lastDevice : lastDevice || await targetDeviceId();
    await sendPlayerCommand(requested ? '/me/player/pause' : '/me/player/play', undefined, deviceId);
  });
  const change = localChange;
  try {
    await command;
    if (session === trackSession) {
      connected = true;
      if (!requested) progress.updatedAt = performance.now();
      setPauseUi();
    }
  } catch (error) {
    if (change !== localChange) return;
    if (isDeviceError(error)) {
      if (!requested && await adoptRunningTrack(session)) return;
      if (change !== localChange) return;
      connected = false;
      restartNeeded = true;
      setPauseUi();
      // Nothing can be playing without a device, so the pause stands. Play then starts the track again.
      if (requested) return;
    }
    paused = !requested;
    setPauseUi();
    throw error;
  } finally {
    if (!requested && session === trackSession) {
      playbackStarting = false;
      setPauseUi();
    }
  }
}

// Browsers such as Safari forget the motion sensor permission on every page load and only ask
// for it after a tap, so this shows a button when asking right away is not possible.
// Resolves true once granted, or null when cancelled.
function requestMotionAccess() {
  return new Promise(resolve => {
    const finish = result => {
      if (cancelFaceDownWait === cancel) cancelFaceDownWait = null;
      resolve(result);
    };
    const cancel = () => finish(null);
    const ask = async () => {
      let key = 'play.motionPermission';
      try {
        if (await motion.requestPermission() === 'granted') {
          motionGranted = true;
          finish(true);
          return;
        }
        key = 'play.motionDenied';
      } catch {
        // No tap yet: the button below provides one.
      }
      if (cancelFaceDownWait === cancel) message(t(key), { action: { label: 'play.allowMotion', run: ask } });
    };
    cancelFaceDownWait = cancel;
    void ask();
  });
}

// Waits for the face-down gesture. Resolves true, false (no sensor) or null (cancelled).
async function waitForTurnOver() {
  ui.pauseButton.disabled = true;
  game.setWaiting(true);
  if (motion.needsPermission() && !motionGranted && await requestMotionAccess() !== true) {
    ui.pauseButton.disabled = false;
    game.setWaiting(false);
    return null;
  }
  message(t('play.faceDown'));
  const wait = motion.waitForFaceDown(FACE_DOWN_SENSOR_TIMEOUT_MS);
  cancelFaceDownWait = wait.cancel;
  const turnedOver = await wait.promise;
  if (cancelFaceDownWait === wait.cancel) cancelFaceDownWait = null;
  ui.pauseButton.disabled = false;
  game.setWaiting(false);
  if (turnedOver === true) message();
  else if (turnedOver === false) message(t('play.motionUnavailable'));
  return turnedOver;
}

const flipToPlayEnabled = () => store.get(FLIP_TO_PLAY_KEY) === 'true';

// ---------- Clip length ----------

// Seconds of each song to play, or 0 for the whole song.
function clipSeconds() {
  const seconds = Number(store.get(CLIP_SECONDS_KEY));
  return Number.isInteger(seconds) && seconds > 0 && seconds <= MAX_CLIP_SECONDS ? seconds : 0;
}

const elapsedMs = () => (paused ? progress.ms : progress.ms + (performance.now() - progress.updatedAt));
const clipReached = () => clipSeconds() > 0 && elapsedMs() >= clipSeconds() * 1000;

// Called whenever the play state changes. Pauses the song when it reaches the clip length.
function updateClipTimer() {
  if (clipTimer !== null) clearTimeout(clipTimer);
  clipTimer = null;
  const limitMs = clipSeconds() * 1000;
  if (!limitMs || paused || playbackStarting || playbackUnconfirmed || !currentTrackUri || playingOtherTrack || clipStopFailed) return;
  const session = trackSession;
  clipTimer = setTimeout(() => {
    clipTimer = null;
    if (session === trackSession && !paused) void stopClip();
  }, Math.max(0, limitMs - elapsedMs() - Math.min(commandMs / 2, MAX_PAUSE_LEAD_MS)));
}

async function stopClip() {
  try {
    await requestPaused(true);
    clipEnded = true;
    message(t('play.clipFinished'));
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
  restartOnPlay = false;
  playbackStarting = false;
  playbackUnconfirmed = false;
  connected = false;
  paused = true;
  setPauseUi();
  try {
    if (!store.get('refresh')) {
      scanner.stop();
      await login(game.isActive() ? { view: 'game' } : { cardId: card?.id, trackId: card?.id ? null : trackId });
      return true;
    }
    currentTrackUri = 'spotify:track:' + trackId;
    playedTrack = null;
    previewTrackUri = null;
    progress.ms = 0;
    progress.durationMs = 0;
    progress.updatedAt = performance.now();
    if (!card) cardPreview.clear();
    setCardFlipped(false);
    if (flipToPlayEnabled()) {
      show('play');
      const turnedOver = await waitForTurnOver();
      if (session !== trackSession) return false;
      if (turnedOver === null) {
        // The setting was turned off while waiting. Keep the card; play starts it.
        restartOnPlay = true;
        message();
        return true;
      }
      if (!turnedOver) return await leaveFailedTrack(t('play.motionUnavailable'));
    }
    show('play');
    return await beginPlayback(session);
  } catch (error) {
    if (session !== trackSession) return false;
    if (error.message === 'auth') {
      showError(error);
      return false;
    }
    // Keep the card on screen; the message explains what to do, and play tries again.
    if (isDeviceError(error) || ['unregistered', 'trackgone'].includes(error.message)) {
      showError(error);
      return true;
    }
    soundAlarmIfFaceDown();
    return await leaveFailedTrack(errorText(error));
  }
}

// A track that cannot be played: back to the scanner. A game keeps its card, and play tries again.
async function leaveFailedTrack(text) {
  if (game.isActive()) {
    restartOnPlay = true;
    message(text);
    return true;
  }
  await startScanWithMessage(text);
  return false;
}

// Starts the next song of a game. Its card stays turned over until the team confirms a position.
async function playGameCard(card) {
  try {
    await cardPreview.render(card);
  } catch (error) {
    console.error('Could not render the game card.', error);
    message(t('play.renderFailed'));
  }
  await startTrack(card.spotify_id, card);
}

// Ends the current track, for example when a game is over.
async function stopMusic() {
  trackSession += 1;
  playbackStarting = false;
  stopPlaybackSync();
  if (cancelFaceDownWait) cancelFaceDownWait();
  try {
    if (!paused) await requestPaused(true);
  } catch (error) {
    console.error('Could not pause the last song.', error);
  }
}

async function togglePause() {
  // The button shows Play while the song loads, so a tap must not pause it.
  if (playbackStarting) return;
  if (paused && flipToPlayEnabled() && await waitForTurnOver() !== true) return;
  try {
    if (paused) clipStopFailed = false;
    const clipOver = clipSeconds() > 0 && (clipEnded || clipReached());
    if (paused && (clipOver || restartNeeded || restartOnPlay)) {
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
  playbackStarting = false;
  playbackUnconfirmed = false;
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

// Spotify may relink a track to another URI for the user's market, and the player does not always say
// which one was asked for. Then ask for the track once and compare it with what is playing.
async function isCurrentTrack(item) {
  const trackUri = currentTrackUri;
  if (!item || !trackUri) return false;
  if (item.uri === trackUri || item.linked_from?.uri === trackUri) return true;
  const request = playedTrack ||= fetchTrack(trackUri.split(':').pop());
  try {
    const track = await request;
    if (!track || trackUri !== currentTrackUri) return false;
    return item.uri === track.uri ||
      (item.name === track.name && Boolean(item.artists?.[0]?.id) && item.artists[0].id === track.artists?.[0]?.id);
  } catch {
    if (playedTrack === request) playedTrack = null;
    return false;
  }
}

// Reads the player state, so changes made in the Spotify app show up here.
async function syncPlayback() {
  if (syncInFlight || pendingCommands || Date.now() < syncBlockedUntil) return;
  const change = localChange;
  const session = trackSession;
  const isStale = () => session !== trackSession || change !== localChange || pendingCommands > 0;
  syncInFlight = true;
  try {
    const response = await api('GET', '/me/player');
    if (response.status === 401) throw new Error('auth');
    if (response.status !== 204 && !response.ok) return;
    const state = response.status === 204 ? null : await response.json();
    if (isStale()) return;
    if (!state) {
      handleMissingPlayer();
      return;
    }
    missingPlayerCount = 0;
    const isCurrent = await isCurrentTrack(state.item);
    if (isStale()) return;
    if (restartNeeded) {
      // An error is shown because the song did not start. It only ends when the song plays.
      if (!state.is_playing || !isCurrent) return;
      adoptTrack(state);
      rememberWorkingDevice();
      message();
    }
    restartOnPlay = false;
    paused = !state.is_playing;
    connected = true;
    playingOtherTrack = Boolean(state.item) && !isCurrent;
    if (isCurrent) {
      setProgress(state);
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

// Spotify reports no player: the connection is lost. While music should be playing, starts it
// again on the same device. While paused, only remembers that play has to start the track again.
function handleMissingPlayer() {
  missingPlayerCount += 1;
  if (missingPlayerCount === 1) {
    setTimeout(() => { if (syncTimer !== null) void syncPlayback(); }, MISSING_PLAYER_RECHECK_MS);
    return;
  }
  const songOver = progress.durationMs > 0 && elapsedMs() >= progress.durationMs - SONG_END_MS;
  if (!paused && !playingOtherTrack && !songOver && !clipReached()) {
    // progress.ms is the last position Spotify confirmed.
    beginPlayback(trackSession, progress.ms).catch(showError);
    return;
  }
  if (!connected) return;
  if (songOver) progress.ms = 0;
  paused = true;
  connected = false;
  restartOnPlay = true;
  drawProgress();
  setPauseUi();
}

function startPlaybackSync() {
  stopPlaybackSync();
  missingPlayerCount = 0;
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
  const playing = !paused && !playbackStarting;
  ui.pauseIcon.textContent = playing ? 'pause' : 'play_arrow';
  ui.pauseButton.setAttribute('aria-label', t(playing ? 'play.pause' : 'play.play'));
  ui.equalizer.classList.toggle('playing', connected && playing);
  ui.equalizer.classList.toggle('idle', !connected);
  ui.equalizer.setAttribute('aria-hidden', String(!connected));
  updateProgressLoop();
  updateClipTimer();
}

function setCardFlipped(flipped) {
  cardPreview.setFlipped(flipped);
  ui.flipButton.setAttribute('aria-pressed', String(flipped));
  labelFlipButton();
  if (flipped) drawProgress();
  updateProgressLoop();
}

function drawProgress() {
  if (!cardPreview.hasMarker()) return;
  const elapsed = paused ? progress.ms : progress.ms + (performance.now() - progress.updatedAt);
  const position = progress.durationMs > 0 ? Math.max(0, Math.min(1, elapsed / progress.durationMs)) : 0;
  cardPreview.drawFront(position);
}

function labelFlipButton() {
  const label = t(cardPreview.isFlipped() ? 'play.turnBack' : 'play.turnOver');
  ui.flipButton.setAttribute('aria-label', label);
  ui.flipButton.title = label;
}

const isMarkerMoving = () => !paused && !playbackStarting && currentView() === 'play' &&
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
    message(t('play.renderFailed'));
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

// False once the database turns out to be older than supabase/schema.sql.
let hasCardDataColumns = true;

async function fetchCard(cardId) {
  const query = columns => window.chronoSupabase.from('cards').select(columns).eq('id', cardId).single();
  if (hasCardDataColumns) {
    const result = await query(CARD_COLUMNS + CARD_DATA_COLUMNS);
    if (!UNKNOWN_COLUMN_CODES.includes(result.error?.code)) return result;
    hasCardDataColumns = false;
  }
  return query(CARD_COLUMNS);
}

async function loadCardById(cardId, fromScan = false) {
  show('scan');
  if (!window.chronoSupabase) {
    message(t('play.noSupabase'));
    return false;
  }
  try {
    const { data: card, error } = await fetchCard(cardId);
    // The scanner was stopped meanwhile, for example by opening the settings.
    if (fromScan && !scanner.isRunning()) return false;
    if (error) {
      if (error.code === 'PGRST116') {
        message(t('play.cardNotFound'));
      } else {
        console.error('Could not load the Chrono card from Supabase.', error);
        message(t(error.code === '42501' ? 'play.cardAccess' : 'play.cardLoadFailed'));
      }
      return false;
    }
    if (!isValidCard(card)) {
      message(t('play.cardInvalid'));
      return false;
    }
    await cardPreview.render(card);
    if (fromScan) scanner.stop();
    const started = await startTrack(card.spotify_id, card);
    if (started) history.replaceState({}, '', '?id=' + encodeURIComponent(cardId));
    return started;
  } catch (error) {
    console.error('Could not load the Chrono card.', error);
    message(t('play.cardLoadFailed'));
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
    if (!isRecentScan(data)) message(t('play.invalidCard'));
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

const ERROR_CODES = ['nodevice', 'noowndevice', 'deviceunavailable', 'notplaying', 'trackgone', 'premium', 'unregistered', 'rate', 'auth', 'storage', 'network', 'fail'];

// Error messages are internal codes; this turns them into text for the user.
function errorText(error) {
  const code = ERROR_CODES.includes(error?.message) ? error.message : 'default';
  return t(`play.error.${code}`);
}

// Nobody sees the message while the phone lies on its screen, so make it audible.
function soundAlarmIfFaceDown() {
  if (motion.isFaceDown()) void window.chronoErrorSound.play();
}

// Shows a playback error. A sign-in problem starts a new Spotify sign-in that returns here.
function showError(error) {
  console.error('Spotify playback request failed.', error);
  soundAlarmIfFaceDown();
  if (error?.message === 'trackgone') {
    showTrackGone();
    return;
  }
  if (error?.message !== 'auth') {
    message(errorText(error), {
      openSpotify: isDeviceError(error),
      action: error?.message === 'unregistered'
        ? { label: 'play.switchAccount', run: () => signInAgain(true) }
        : null
    });
    return;
  }
  signInAgain();
}

// The form for cards whose song is gone (fix-card.js).
const cardFix = window.chronoFixCard.create({
  parseTrack,
  fetchTrack,
  describeError: errorText,
  onFixed: cardId => void loadCardById(cardId),
  onClose: card => {
    show('play');
    if (card && card === currentCard) showTrackGone();
  }
});

// Spotify no longer has the song. The browser that created the card can fix it, but not during a game:
// the form would reveal the song.
function showTrackGone() {
  const card = currentCard;
  const text = errorText(new Error('trackgone'));
  if (!card || game.isActive()) message(text);
  else if (!cardFix.canFix(card.id)) message(`${text} ${t('fix.notOwner')}`);
  else {
    message(text, {
      action: {
        label: 'fix.open',
        run: () => {
          message();
          show('fix');
          cardFix.open(card);
        }
      }
    });
  }
}

// Starts a new Spotify sign-in that returns to the current card or the settings.
function signInAgain(chooseAccount = false) {
  const trackId = currentTrackUri ? currentTrackUri.split(':').pop() : null;
  ['access', 'refresh', 'exp'].forEach(store.del);
  scanner.stop();
  const target = game.isActive() ? { view: 'game' } : {
    cardId: currentCard?.id,
    trackId: currentCard?.id ? null : trackId,
    view: currentView() === 'settings' ? 'settings' : null
  };
  login({ ...target, chooseAccount }).catch(async loginError => {
    const inGame = game.isActive();
    signOut();
    if (inGame) game.openSetup(errorText(loginError));
    else {
      await startScan();
      message(errorText(loginError));
    }
  });
}

function signOut() {
  AUTH_KEYS.forEach(store.del);
  trackSession += 1;
  currentTrackUri = null;
  currentCard = null;
  lastDevice = null;
  workingDevice = null;
  connected = false;
  playbackStarting = false;
  playbackUnconfirmed = false;
  cardPreview.clear();
}

// ---------- Settings ----------

function saveFlipToPlay() {
  if (store.set(FLIP_TO_PLAY_KEY, String(ui.flipToPlay.checked))) {
    setSettingsMessage(ui.motionStatus);
  } else {
    setSettingsMessage(ui.motionStatus, t('common.storageError'));
    console.error('Unable to save the playback setting.');
  }
}

function saveClipLength() {
  const wholeSong = ui.wholeSong.checked;
  ui.clipLengthRow.hidden = wholeSong;
  const seconds = Number(ui.clipLength.value);
  const valid = Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_CLIP_SECONDS;
  ui.clipLength.setAttribute('aria-invalid', String(!wholeSong && !valid));
  if (!wholeSong && !valid) {
    setSettingsMessage(ui.clipStatus, t('settings.clipInvalid', { max: MAX_CLIP_SECONDS }));
    return;
  }
  if (store.set(CLIP_SECONDS_KEY, wholeSong ? '0' : String(seconds))) {
    setSettingsMessage(ui.clipStatus);
  } else {
    setSettingsMessage(ui.clipStatus, t('common.storageError'));
    console.error('Unable to save the clip length setting.');
  }
  updateClipTimer();
}

function initClipSetting() {
  const seconds = clipSeconds();
  ui.wholeSong.checked = seconds === 0;
  ui.clipLengthRow.hidden = seconds === 0;
  if (seconds) ui.clipLength.value = String(seconds);
}

function setMotionSupport(key) {
  motionSupportKey = key;
  ui.motionSupport.textContent = t(key);
}

function setMotionAvailable(available) {
  ui.flipToPlay.disabled = !available;
  ui.motionSetting.classList.toggle('is-disabled', !available);
  if (available) {
    setMotionSupport('settings.motionAvailable');
    return;
  }
  ui.flipToPlay.checked = false;
  if (!store.set(FLIP_TO_PLAY_KEY, 'false')) {
    setSettingsMessage(ui.motionStatus, t('common.storageError'));
    console.error('Unable to save the playback setting.');
  }
  setMotionSupport('settings.motionMissing');
}

async function changeFlipToPlay() {
  const input = ui.flipToPlay;
  // A song waiting for the phone to be turned over no longer has to.
  if (!input.checked && cancelFaceDownWait) cancelFaceDownWait();
  if (input.checked && motion.needsPermission()) {
    try {
      if (await motion.requestPermission() !== 'granted') {
        input.checked = false;
        setMotionSupport('settings.motionDenied');
        saveFlipToPlay();
        return;
      }
      motionGranted = true;
      if (!await motion.hasReading(MOTION_CHECK_MS)) {
        setMotionAvailable(false);
        saveFlipToPlay();
        return;
      }
    } catch (error) {
      input.checked = false;
      setMotionSupport('settings.motionRequestFailed');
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

// ---------- Language ----------

function changeLanguage() {
  const saved = window.chronoI18n.setLanguage(ui.language.value);
  setSettingsMessage(ui.languageStatus, saved ? '' : t('common.storageError'));
}

// Static text is translated by js/i18n.js; this redraws the text set by this file.
function relabelForLanguage() {
  ui.language.value = window.chronoI18n.language();
  labelSettingsBack();
  labelFlipButton();
  setPauseUi();
  renderDevices();
  if (motionSupportKey) ui.motionSupport.textContent = t(motionSupportKey);
}

// ---------- Export and import ----------

// The settings for an export of everything. Settings that were never chosen are left out.
function settingsToExport() {
  const readJson = key => {
    try {
      return JSON.parse(store.get(key));
    } catch {
      return null;
    }
  };
  const keys = window.chronoBackup.SETTING_KEYS;
  return {
    language: store.get(keys.language),
    clipSeconds: store.get(CLIP_SECONDS_KEY) === null ? null : clipSeconds(),
    // Without a sensor the setting is always off here, which says nothing about other devices.
    flipToPlay: ui.flipToPlay.disabled && !flipToPlayEnabled() ? null : flipToPlayEnabled(),
    gameOptions: readJson(keys.gameOptions),
    game: readJson(keys.game)
  };
}

function applyImportedSettings(changedKeys) {
  changedKeys.forEach(store.reload);
  if (changedKeys.includes(FLIP_TO_PLAY_KEY)) initMotionSetting();
  if (changedKeys.includes(CLIP_SECONDS_KEY)) {
    initClipSetting();
    ui.clipLength.setAttribute('aria-invalid', 'false');
    updateClipTimer();
  }
  const languageKey = window.chronoBackup.SETTING_KEYS.language;
  if (changedKeys.includes(languageKey)) window.chronoI18n.setLanguage(store.get(languageKey));
}

window.chronoBackupSettings.create({ readSettings: settingsToExport, onSettingsImported: applyImportedSettings });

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

async function resumeAfterReturn() {
  // The song may already be playing in the Spotify app. Starting it again would interrupt it.
  if (syncTimer !== null) await syncPlayback();
  if (currentView() !== 'play') return;
  if (restartNeeded && paused && !ui.pauseButton.disabled) await togglePause();
}

function bindEvents() {
  ui.pauseButton.addEventListener('click', togglePause);
  ui.nextButton.addEventListener('click', nextCard);
  ui.messageAction.addEventListener('click', () => messageAction?.run());
  ui.flipButton.addEventListener('click', () => setCardFlipped(!cardPreview.isFlipped()));
  ui.deviceSelect.addEventListener('change', changeDevice);
  ui.refreshDevicesButton.addEventListener('click', () => refreshDevices());
  ui.flipToPlay.addEventListener('change', changeFlipToPlay);
  ui.wholeSong.addEventListener('change', saveClipLength);
  ui.clipLength.addEventListener('input', saveClipLength);
  ui.language.addEventListener('change', changeLanguage);
  window.addEventListener('chrono:languagechange', relabelForLanguage);
  ui.settingsOpen.addEventListener('click', event => {
    event.preventDefault();
    if (location.hash !== '#settings') location.hash = 'settings';
    openPlaySettings();
  });
  ui.settingsBack.addEventListener('click', event => {
    if (ui.settingsBack.dataset.home) return;
    event.preventDefault();
    if (location.hash) location.hash = game.isActive() ? window.chronoGame.GAME_HASH : 'play';
    else closePlaySettings();
  });
  window.addEventListener('hashchange', () => {
    if (location.hash === '#settings') openPlaySettings();
    else closePlaySettings();
  });
  // Back from the Spotify app or another tab: try the track again if it could not start.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || currentView() !== 'play') return;
    void resumeAfterReturn();
  });
  window.addEventListener('pagehide', () => scanner.stop());
  // Restart the camera when the page comes back from the back/forward cache.
  window.addEventListener('pageshow', event => {
    if (event.persisted && currentView() === 'scan') void startScan();
  });
}

const clearPending = () => PENDING_KEYS.forEach(store.del);
const isValidState = state => Boolean(state) && state === store.get('state');
const isGameView = view => view === 'game' || view === 'game-setup';

// The view to reopen after signing in, from the page address.
function requestedView() {
  if (location.hash === '#settings') return 'settings-home';
  if (location.hash === window.chronoGame.SETUP_HASH) return 'game-setup';
  return location.hash === window.chronoGame.GAME_HASH ? 'game' : null;
}

function openGameView(view) {
  if (view === 'game') game.resume();
  else game.openSetup();
}

// Signing in did not work: shows why, in the game setup when a game asked for it.
async function showSignInProblem(text) {
  const inGame = isGameView(store.get('pendingView'));
  clearPending();
  if (inGame) {
    game.openSetup(text);
    return;
  }
  await startScan();
  message(text);
}

// Back from the Spotify sign-in page with ?code= or ?error=.
async function finishLogin(params) {
  const validState = isValidState(params.get('state'));
  history.replaceState({}, '', REDIRECT);
  if (!params.has('code')) {
    store.del('state');
    await showSignInProblem(t(validState ? 'play.signInCancelled' : 'play.signInUnverified'));
    return;
  }
  if (!validState) {
    await showSignInProblem(t('play.signInUnverified'));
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
    await showSignInProblem(error.message === 'storage' ? errorText(error) : t('play.signInFailed'));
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
  } else if (isGameView(pendingView)) {
    openGameView(pendingView);
  } else {
    await startScan();
    await checkAccount();
  }
}

// After signing in: tell right away when the account cannot be used, not only after a scan.
async function checkAccount() {
  try {
    await listDevices();
  } catch (error) {
    if (error.message === 'unregistered') showError(error);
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
  window.chronoFullscreen.create({ store });
  ui.language.value = window.chronoI18n.language();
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
        view: requestedView()
      });
    } catch (error) {
      history.replaceState({}, '', REDIRECT);
      await startScan();
      message(error.message === 'storage' ? errorText(error) : t('play.signInNotStarted'));
    }
    return;
  }
  if (params.has('id')) {
    const cardId = parseCardId(params.get('id'));
    if (cardId) {
      await openCard(cardId);
    } else {
      history.replaceState({}, '', REDIRECT);
      await startScanWithMessage(t('play.invalidCard'));
    }
    return;
  }
  if (location.hash === '#settings') {
    settingsBackToHome();
    openPlaySettings();
  } else if (isGameView(requestedView())) {
    openGameView(requestedView());
  } else {
    await startScan();
  }
}

void init();
