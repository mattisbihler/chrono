const DEFAULT_CLIENT_ID = 'YOUR_SPOTIFY_CLIENT_ID';
const FLIP_TO_PLAY_KEY = 'chrono.flipToPlay';
function getClientId() {
  try {
    return localStorage.getItem('chrono.spotifyClientId')?.trim() || DEFAULT_CLIENT_ID;
  } catch {
    return DEFAULT_CLIENT_ID;
  }
}
const CLIENT_ID = getClientId();
const REDIRECT = new URL('.', location.href).href;
const SCOPE = 'user-modify-playback-state user-read-playback-state';
const $ = id => document.getElementById(id);
const role = name => document.querySelector(`[data-role="${name}"]`);
const sessionTokens = new Map();
const store = {
  get: key => {
    if (sessionTokens.has(key)) return sessionTokens.get(key);
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set: (key, value) => {
    sessionTokens.set(key, value);
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      return false;
    }
  },
  del: key => {
    sessionTokens.set(key, null);
    try { localStorage.removeItem(key); } catch {}
  }
};
const previousClientId = store.get('chrono.spotifyClientIdUsed');
if ((previousClientId && previousClientId !== CLIENT_ID) ||
    (!previousClientId && CLIENT_ID !== DEFAULT_CLIENT_ID)) {
  ['access', 'refresh', 'exp', 'verifier', 'state'].forEach(store.del);
}
store.set('chrono.spotifyClientIdUsed', CLIENT_ID);

let stream = null;
let lastDevice = null;
let paused = true;
let playbackTimer = null;
let frontRenderParams = null;
let trackProgressMs = 0;
let trackDurationMs = 0;
let trackProgressUpdatedAt = 0;
let progressFrameId = null;

function updateMarkerPosition() {
  if (!frontRenderParams) return;
  const elapsed = paused
    ? trackProgressMs
    : trackProgressMs + (performance.now() - trackProgressUpdatedAt);
  const markerPosition = trackDurationMs > 0
    ? Math.max(0, Math.min(1, elapsed / trackDurationMs))
    : 0;
  window.chronoCardRenderer.drawFront(frontRenderParams.context, {
    ...frontRenderParams.options,
    markerPosition
  });
}

function startProgressLoop() {
  if (progressFrameId !== null || paused) return;
  const step = () => {
    progressFrameId = null;
    if (paused) return;
    updateMarkerPosition();
    progressFrameId = requestAnimationFrame(step);
  };
  progressFrameId = requestAnimationFrame(step);
}

function stopProgressLoop() {
  if (progressFrameId !== null) {
    cancelAnimationFrame(progressFrameId);
    progressFrameId = null;
  }
}


let pauseQueue = Promise.resolve();
let playbackRevision = 0;
let playbackSyncRevision = 0;
let pendingPlaybackCommands = 0;
let playbackSyncNotBefore = 0;
let tokenRefreshPromise = null;
let selectedDevice = 'auto';
let spotifyDevices = [];
let currentTrackUri = null;
let currentCard = null;
let pendingFlipResolve = null;
let jsQrPromise = null;
const scanSize = 480;
const scanInterval = 100;
const scanCooldown = 10_000;
let lastScan = 0;
let scanRequestId = 0;
const scannedCardCodes = new Map();
let cardLookupInProgress = false;

function show(view) {
  ['scan', 'play', 'play-settings'].forEach(id => {
    $(id).hidden = id !== (view === 'settings' ? 'play-settings' : view);
  });
  document.querySelector('[data-role="play-header"]').hidden = view === 'settings';
  document.querySelector('main').dataset.view = view;
  if (view !== 'play' && view !== 'settings') {
    stopProgressLoop();
    if (playbackTimer) {
      clearInterval(playbackTimer);
      playbackTimer = null;
    }
  }
}

let viewBeforeSettings = 'scan';

function openPlaySettings() {
  if (document.querySelector('main').dataset.view !== 'settings') {
    viewBeforeSettings = document.querySelector('main').dataset.view === 'play' ? 'play' : 'scan';
    if (viewBeforeSettings === 'scan') stopScan();
    show('settings');
    void refreshDevices(true);
  }
}

function closePlaySettings() {
  if (document.querySelector('main').dataset.view !== 'settings') return;
  show(viewBeforeSettings);
  if (viewBeforeSettings === 'scan') void startScan();
}

function message(text = '') {
  $('message').textContent = text;
}

function setSettingsMessage(text = '') {
  $('play-settings-status').textContent = text;
}

function hasOrientationReading(timeout) {
  return new Promise(resolve => {
    let timer;
    const finish = available => {
      clearTimeout(timer);
      window.removeEventListener('deviceorientation', onOrientation);
      resolve(available);
    };
    const onOrientation = event => {
      if (Number.isFinite(event.beta) && Number.isFinite(event.gamma)) finish(true);
    };
    window.addEventListener('deviceorientation', onOrientation);
    timer = setTimeout(() => finish(false), timeout);
  });
}

function setMotionAvailable(available) {
  const input = document.querySelector('[data-role="flip-to-play"]');
  const setting = document.querySelector('[data-role="motion-setting"]');
  input.disabled = !available;
  setting.classList.toggle('is-disabled', !available);
  if (!available) {
    input.checked = false;
    try {
      localStorage.setItem(FLIP_TO_PLAY_KEY, 'false');
    } catch (error) {
      setSettingsMessage('Error: Browser storage is unavailable.');
      console.error('Unable to save the playback setting.', error);
    }
    document.querySelector('[data-role="motion-support"]').textContent =
      'Unavailable: this device has no accessible motion sensor.';
    return;
  }
  document.querySelector('[data-role="motion-support"]').textContent =
    'When enabled, turn the screen face down to start playback.';
}

function saveFlipToPlay() {
  try {
    localStorage.setItem(FLIP_TO_PLAY_KEY, String($('play-settings').querySelector('[data-role="flip-to-play"]').checked));
    setSettingsMessage('Saved: Playback settings are updated.');
  } catch (error) {
    setSettingsMessage('Error: Browser storage is unavailable.');
    console.error('Unable to save the playback setting.', error);
  }
}

const random = size => Array.from(crypto.getRandomValues(new Uint8Array(size)),
  byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[byte % 62]).join('');
const base64Url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let loginRedirecting = false;

async function login(pending = {}) {
  if (loginRedirecting) return;
  loginRedirecting = true;
  setTimeout(() => { loginRedirecting = false; }, 5000);
  try {
    const verifier = random(64);
    const state = random(32);
    const saved = [
      ['verifier', verifier],
      ['state', state],
      ['pendingCardId', pending.cardId],
      ['pendingTrack', pending.trackId],
      ['pendingView', pending.view]
    ].every(([key, value]) => {
      if (value) return store.set(key, value);
      store.del(key);
      return true;
    });
    if (!saved) throw new Error('storage');
    const challenge = base64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
    message('Connecting to Spotify…');
    location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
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
    response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...params })
    });
  } catch {
    throw new Error('network');
  }
  if (response.status === 400 || response.status === 401) throw new Error('auth');
  if (!response.ok) throw new Error(response.status === 429 || response.status >= 500 ? 'network' : 'fail');
  const data = await response.json();
  store.set('access', data.access_token);
  if (data.refresh_token && !store.set('refresh', data.refresh_token)) throw new Error('storage');
  store.set('exp', String(Date.now() + data.expires_in * 1000 - 60000));
}

async function getToken() {
  if (Number(store.get('exp')) > Date.now() && store.get('access')) return store.get('access');
  await refreshAccessToken();
  return store.get('access');
}

async function refreshAccessToken() {
  const refresh = store.get('refresh');
  if (!refresh) throw new Error('auth');
  if (!tokenRefreshPromise) {
    tokenRefreshPromise = tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh })
      .finally(() => { tokenRefreshPromise = null; });
  }
  await tokenRefreshPromise;
}

function logout() {
  ['access', 'refresh', 'exp', 'verifier', 'state'].forEach(store.del);
  currentTrackUri = null;
  currentCard = null;
  lastDevice = null;
  frontRenderParams = null;
  stopProgressLoop();
  if (stream && document.querySelector('main').dataset.view === 'scan') return Promise.resolve();
  stopScan();
  return startScan();
}

async function api(method, path, body) {
  const request = token => fetch('https://api.spotify.com/v1' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const retryRequest = async token => {
    try {
      return await request(token);
    } catch {
      throw new Error('network');
    }
  };
  let token = await getToken();
  let response;
  try {
    response = await request(token);
  } catch {
    await delay(500);
    response = await retryRequest(token);
  }
  if (response.status === 401) {
    if (store.get('access') === token) await refreshAccessToken();
    token = await getToken();
    response = await retryRequest(token);
  }
  if (response.status === 429) {
    const retryAfter = response.headers.get('Retry-After');
    const seconds = retryAfter === null || retryAfter.trim() === '' ? NaN : Number(retryAfter);
    const retryAt = retryAfter ? Date.parse(retryAfter) : NaN;
    const wait = Number.isFinite(seconds)
      ? seconds * 1000
      : Number.isFinite(retryAt) ? Math.max(0, retryAt - Date.now()) : 1000;
    await delay(wait);
    response = await retryRequest(token);
  } else if (response.status >= 500) {
    await delay(500);
    response = await retryRequest(token);
  }
  return response;
}

function canOpenSpotifyApp() {
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function openSpotifyApp() {
  if (!canOpenSpotifyApp()) return false;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.src = 'spotify://';
  document.body.append(frame);
  setTimeout(() => frame.remove(), 1000);
  return true;
}

const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

async function listSpotifyDevices() {
  const devicesResponse = await api('GET', '/me/player/devices');
  if (devicesResponse.status === 401) throw new Error('auth');
  if (devicesResponse.status === 403) throw new Error('premium');
  if (!devicesResponse.ok) throw new Error('fail');
  spotifyDevices = (await devicesResponse.json()).devices || [];
  return spotifyDevices;
}

function findPreferredDevice(devices) {
  return devices.find(item => item.type === 'Smartphone' && item.is_active && !item.is_restricted) ||
    devices.find(item => item.type === 'Smartphone' && !item.is_restricted) ||
    devices.find(item => item.is_active && !item.is_restricted) ||
    devices.find(item => item.id === lastDevice && !item.is_restricted) ||
    devices.find(item => !item.is_restricted) || null;
}

async function findDevice() {
  const devices = await listSpotifyDevices();
  return findPreferredDevice(devices);
}

async function wakeAndFindDevice(phoneOnly = false) {
  if (!openSpotifyApp()) return null;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    await delay(750);
    const devices = await listSpotifyDevices();
    const device = phoneOnly
      ? devices.find(item => item.type === 'Smartphone' && !item.is_restricted)
      : findPreferredDevice(devices);
    if (device) return device;
  }
  return null;
}

async function selectedDeviceId() {
  if (selectedDevice === 'auto') {
    const device = await findDevice();
    if (device) lastDevice = device.id;
    return device?.id || lastDevice;
  }
  if (selectedDevice !== 'phone') return selectedDevice;

  const devices = await listSpotifyDevices();
  let device = devices.find(item => item.type === 'Smartphone' && !item.is_restricted);
  if (!device) {
    device = await wakeAndFindDevice(true);
  }
  if (!device) throw new Error('phoneunavailable');
  return device.id;
}

function renderDevices() {
  const select = $('device-select');
  const previous = selectedDevice;
  select.replaceChildren(
    new Option('Automatic', 'auto'),
  );
  spotifyDevices.filter(device => !device.is_restricted).forEach(device => {
    const phone = device.type === 'Smartphone' ? ' · phone' : '';
    const active = device.is_active ? ' · active' : '';
    select.add(new Option(`${device.name}${phone}${active}`, device.id));
  });
  selectedDevice = [...select.options].some(option => option.value === previous) ? previous : 'auto';
  select.value = selectedDevice;
}

async function refreshDevices(silentNonAuth = false) {
  try {
    await listSpotifyDevices();
    renderDevices();
    message();
  } catch (error) {
    if (!silentNonAuth || error.message === 'auth') showError(error);
  }
}

async function sendPlayerCommand(path, body, device = lastDevice) {
  const send = device => api('PUT', path + (device ? '?device_id=' + encodeURIComponent(device) : ''), body);
  let response = await send(device);
  if (response.status === 404) {
    if (selectedDevice !== 'auto') throw new Error('deviceunavailable');
    let device = await findDevice();
    if (!device) device = await wakeAndFindDevice();
    if (!device) throw new Error('nodevice');
    lastDevice = device.id;
    response = await send(lastDevice);
    if (response.status === 404) {
      device = await wakeAndFindDevice();
      if (device) {
        lastDevice = device.id;
        response = await send(lastDevice);
      }
    }
  }
  if (response.status === 403) throw new Error('premium');
  if (response.status === 429) throw new Error('rate');
  if (response.status === 401) throw new Error('auth');
  if (response.status === 404) throw new Error(selectedDevice === 'auto' ? 'nodevice' : 'deviceunavailable');
  if (!response.ok) throw new Error('fail');
}

async function playUri(uri) {
  await sendPlayerCommand('/me/player/play', { uris: [uri] }, await selectedDeviceId());
}

function parseTrack(text) {
  const match = String(text).match(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/);
  return match ? match[1] : null;
}

function parseCardId(value) {
  const text = String(value || '').trim();
  if (/^[A-Za-z0-9]{10}$/.test(text)) return text;
  try {
    return new URL(text, location.href).searchParams.get('id');
  } catch {
    return null;
  }
}

function cardStatEntries(card) {
  const fields = [
    ['release_date', 'release-date', 'Release date', 'calendar_today', formatReleaseYear],
    ['song_length', 'duration', 'Song length', 'schedule', value => value],
    ['shazam_searches', 'shazam-tags', 'Shazam searches', 'search', formatCardNumber],
    ['spotify_streams', 'spotify-streams', 'Spotify streams', 'play_arrow', formatCardNumber],
    ['units_sold', 'units-sold', 'Units sold', 'album', formatCardNumber],
    ['peak_chart_position', 'peak-chart', 'Peak chart position', 'leaderboard', formatCardNumber],
    ['song_word_count', 'word-count', 'Song word count', 'lyrics', formatCardNumber],
    ['estimated_earnings', 'earnings', 'Estimated earnings', 'attach_money', value =>
      new Intl.NumberFormat('en', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 }).format(value)]
  ];
  return fields.flatMap(([key, id, label, icon, format]) => {
    const value = card[key];
    if (value === null || value === undefined || value === '') return [];
    return [{ id, label, icon, value: format(value) }];
  });
}

function formatCardNumber(value) {
  const number = Number(value);
  return Number.isFinite(number)
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(number)
    : String(value);
}

function formatReleaseYear(value) {
  const date = String(value || '').trim();
  const match = date.match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/) ||
    date.match(/^\d{1,2}\/(\d{4})$/);
  return match ? match[1] || match[2] : '';
}

function playCardPalette() {
  const style = getComputedStyle(document.documentElement);
  const value = name => style.getPropertyValue(name).trim();
  return {
    font: value('--font-sans'),
    qrBackground: value('--qr-background'),
    printBackground: value('--print-bg'),
    printForeground: value('--print-fg'),
    cards: [0, 1, 2, 3, 4].map(index => ({
      background: value(`--card-${index}-background`),
      foreground: value(`--card-${index}-text`)
    }))
  };
}

async function applyCardToPreview(card, markerPosition = 0) {
  const palette = playCardPalette();
  const cardColor = /^#[\da-f]{6}$/i.test(card.card_color || '')
    ? card.card_color.toLowerCase()
    : palette.cards[0].background;
  const knownColor = palette.cards.find(item => item.background.toLowerCase() === cardColor);
  const monochrome = card.is_black_and_white;
  const colors = monochrome
    ? { background: palette.printBackground, foreground: palette.printForeground }
    : {
      background: cardColor,
      foreground: knownColor?.foreground || palette.printForeground
    };
  const entries = cardStatEntries(card);
  if (entries.length) {
    const font = await document.fonts.load(
      '300 16px "Material Symbols Sharp"',
      entries.map(({ icon }) => icon).join(' ')
    );
    if (!font.length) throw new Error('Material Symbols could not be loaded for card rendering.');
  }

  const pixelSize = window.chronoCardRenderer.pixelsForMillimeters(52.5);
  const front = role('play-card-front-render');
  front.width = pixelSize;
  front.height = pixelSize;
  const artists = card.artists.join(', ');
  const statsLabel = entries.map(({ label, value }) => `${label}: ${value}`).join(', ');
  front.setAttribute(
    'aria-label',
    `${card.playlist ? `${card.playlist}: ` : ''}Front of ${card.title} by ${artists}` +
      (statsLabel ? `. ${statsLabel}` : '')
  );
  const frontContext = front.getContext('2d', { alpha: false });
    const frontOptions = {
      song: { title: card.title },
      x: 0,
      y: 0,
      size: pixelSize,
      palette,
      iconColor: getComputedStyle(document.documentElement)
        .getPropertyValue('--card-stat-icon-color').trim(),
      colors,
      playlistName: card.playlist || '',
      entries,
      artist: card.show_single_artist ? card.artists[0] || '' : card.artists.join(', '),
      monochrome
    };
    frontRenderParams = { context: frontContext, options: frontOptions };
  window.chronoCardRenderer.drawFront(frontContext, {
    ...frontOptions,
    markerPosition
  });

  const back = role('play-card-back-render');
  back.width = pixelSize;
  back.height = pixelSize;
  window.chronoCardRenderer.drawBackBase(back.getContext('2d', { alpha: false }), {
    x: 0,
    y: 0,
    size: pixelSize,
    palette
  });
}

async function loadCardById(cardId, fromScan = false) {
  show('scan');
  if (!window.chronoSupabase) {
    message('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in js/supabase.js to load Chrono cards.');
    return false;
  }
  try {
    const { data: card, error } = await window.chronoSupabase
      .from('cards')
      .select('id, spotify_id, title, artists, playlist, show_single_artist, is_black_and_white, card_color, release_date, song_length, shazam_searches, spotify_streams, units_sold, peak_chart_position, song_word_count, estimated_earnings, created_at')
      .eq('id', cardId)
      .single();
    if (error) {
      if (error.code === 'PGRST116') {
        message('No Chrono card was found for this ID. Check the QR code and try again.');
      } else if (error.code === '42501') {
        console.error('Could not load the Chrono card from Supabase.', error);
        message('Card access is misconfigured.');
      } else {
        console.error('Could not load the Chrono card from Supabase.', error);
        message('Could not load this card. Check your connection and try again.');
      }
      return false;
    }
    if (!card || typeof card.spotify_id !== 'string' || !Array.isArray(card.artists) ||
        !card.artists.every(artist => typeof artist === 'string')) {
      message('This Chrono card has incomplete or invalid data.');
      return false;
    }
    await applyCardToPreview(card);
    currentCard = card;
    if (fromScan) stopScan();
    const started = await startTrack(card.spotify_id, card);
    if (started) history.replaceState({}, '', '?id=' + encodeURIComponent(cardId));
    return started;
  } catch (error) {
    console.error('Could not load the Chrono card.', error);
    message('Could not load this card. Check your connection and try again.');
    return false;
  }
}

async function loadCardFromCode(value, fromScan = false) {
  const cardId = parseCardId(value);
  if (!cardId || !/^[A-Za-z0-9]{10}$/.test(cardId)) {
    message('This QR code does not contain a valid Chrono card ID.');
    return false;
  }
  return loadCardById(cardId, fromScan);
}

function isScanCoolingDown(code) {
  const now = Date.now();
  for (const [scannedCode, scannedAt] of scannedCardCodes) {
    if (now - scannedAt >= scanCooldown) scannedCardCodes.delete(scannedCode);
  }
  const scannedAt = scannedCardCodes.get(code);
  if (scannedAt !== undefined && now - scannedAt < scanCooldown) return true;
  scannedCardCodes.set(code, now);
  return false;
}

function waitForPhoneFaceDown() {
  return new Promise(resolve => {
    let hasSensorReading = false;
    const finish = result => {
      clearTimeout(sensorTimeout);
      window.removeEventListener('deviceorientation', onOrientation);
      pendingFlipResolve = null;
      resolve(result);
    };
    const onOrientation = event => {
      if (!Number.isFinite(event.beta) || !Number.isFinite(event.gamma)) return;
      hasSensorReading = true;
      const beta = event.beta * Math.PI / 180;
      const gamma = event.gamma * Math.PI / 180;
      if (Math.cos(beta) * Math.cos(gamma) < -0.75) finish(true);
    };
    const sensorTimeout = setTimeout(() => {
      if (!hasSensorReading) finish(false);
    }, 2500);
    pendingFlipResolve = () => finish(null);
    window.addEventListener('deviceorientation', onOrientation);
  });
}

async function waitForTurnOver() {
  $('btn-pause').disabled = true;
  message('Turn your phone face down to start playback.');
  const turnedOver = await waitForPhoneFaceDown();
  $('btn-pause').disabled = false;
  if (turnedOver === true) message();
  else if (turnedOver === false) message('Motion sensor unavailable. Check the device settings and try again.');
  return turnedOver;
}

async function startTrack(id, card = null) {
  try {
    currentCard = card;
    if (!store.get('refresh')) {
      stopScan();
      await login({ cardId: card?.id, trackId: card?.id ? null : id });
      return true;
    }
    currentTrackUri = 'spotify:track:' + id;
    if (!card) frontRenderParams = null;
    trackProgressMs = 0;
    trackDurationMs = 0;
    trackProgressUpdatedAt = performance.now();
    if (!card) {
      ['play-card-front-render', 'play-card-back-render'].forEach(name => {
        const canvas = role(name);
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
      });
    }
    setCardFlipped(false);
    if (store.get(FLIP_TO_PLAY_KEY) === 'true') {
      show('play');
      const turnedOver = await waitForTurnOver();
      if (turnedOver === null) return;
      if (!turnedOver) {
        if (await startScan()) {
          message('Motion sensor unavailable. Check the device settings and try again.');
        }
        return;
      }
    }
    playbackRevision += 1;
    paused = false;
    trackProgressUpdatedAt = performance.now();
    setPauseUi();
    show('play');
    message();
    await playUri(currentTrackUri);
    void refreshDevices(true);
    if (document.querySelector('main').dataset.view === 'play') {
      playbackSyncNotBefore = Date.now() + 1500;
      void syncPlayback();
      playbackTimer = setInterval(syncPlayback, 2500);
    }
    return true;
  } catch (error) {
    if (error.message === 'auth') {
      showError(error);
      return false;
    }
    const text = errorText(error);
    if (await startScan()) message(text);
    return false;
  }
}

function errorText(error) {
  const reason = error?.message;
  if (reason === 'nodevice') return 'No active Spotify device found.';
  if (reason === 'deviceunavailable') return 'That Spotify device is unavailable. Refresh the device list and try again.';
  if (reason === 'phoneunavailable') return 'Spotify on this phone is unavailable. Open Spotify and refresh the device list.';
  if (reason === 'premium') return 'Spotify Premium is required for playback.';
  if (reason === 'rate') return 'Spotify is busy. Try again shortly.';
  if (reason === 'auth') return 'Please connect Spotify again.';
  if (reason === 'storage') return 'Browser storage is required to connect Spotify.';
  if (reason === 'network') return 'Could not reach Spotify. Check your connection and try again.';
  if (reason === 'fail') return 'Spotify could not start playback. Refresh devices and try again.';
  return 'Playback failed. Check that Spotify is open.';
}

function showError(error) {
  console.error('Spotify playback request failed.', error);
  if (error?.message === 'auth') {
    const view = document.querySelector('main').dataset.view;
    const trackId = currentTrackUri ? currentTrackUri.split(':').pop() : null;
    ['access', 'refresh', 'exp'].forEach(store.del);
    stopScan();
    login({
      cardId: currentCard?.id,
      trackId: currentCard?.id ? null : trackId,
      view: view === 'settings' ? 'settings' : null
    }).catch(loginError => {
      logout().then(() => message(errorText(loginError)));
    });
    return;
  }
  message(errorText(error));
}

function setPauseUi() {
  $('pause-icon').textContent = paused ? 'play_arrow' : 'pause';
  $('btn-pause').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  $('equalizer').classList.toggle('playing', !paused);
  if (paused) stopProgressLoop();
  else startProgressLoop();
}

function setCardFlipped(flipped) {
  const card = role('play-card');
  const back = role('play-card-back');
  const front = role('play-card-front');
  const button = $('btn-flip');
  card.classList.toggle('is-flipped', flipped);
  back.setAttribute('aria-hidden', String(flipped));
  front.setAttribute('aria-hidden', String(!flipped));
  button.setAttribute('aria-pressed', String(flipped));
  button.setAttribute('aria-label', flipped ? 'Turn card back' : 'Turn over card');
  button.title = flipped ? 'Turn card back' : 'Turn over card';
}

async function showTrackDetails(track) {
  if (currentCard || !track || track.uri !== currentTrackUri) return;
  const artists = (track.artists || [])
    .map(artist => artist.name)
    .filter(Boolean);
  try {
    await applyCardToPreview({
      title: track.name || '',
      artists,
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

async function togglePause() {
  if (paused && store.get(FLIP_TO_PLAY_KEY) === 'true') {
    const turnedOver = await waitForTurnOver();
    if (turnedOver !== true) return;
  }
  try {
    await requestPauseState(!paused);
  } catch {}
}

function requestPauseState(requestedPaused) {
  if (requestedPaused && !paused) {
    trackProgressMs += performance.now() - trackProgressUpdatedAt;
  } else if (!requestedPaused && paused) {
    trackProgressUpdatedAt = performance.now();
  }
  paused = requestedPaused;
  const revision = ++playbackRevision;
  setPauseUi();
  message();
  pendingPlaybackCommands += 1;
  const command = pauseQueue.then(async () => {
    try {
      await sendPlayerCommand(requestedPaused ? '/me/player/pause' : '/me/player/play');
      playbackSyncNotBefore = Date.now() + 1500;
    } catch (error) {
      if (revision === playbackRevision) {
        paused = !requestedPaused;
        setPauseUi();
        showError(error);
      }
      throw error;
    }
  }).finally(() => {
    pendingPlaybackCommands -= 1;
  });
  pauseQueue = command.catch(() => {});
  return command;
}

async function syncPlayback() {
  if (pendingPlaybackCommands || Date.now() < playbackSyncNotBefore) return;
  const revision = playbackRevision;
  const syncRevision = ++playbackSyncRevision;
  try {
    const response = await api('GET', '/me/player');
    if (revision !== playbackRevision || syncRevision !== playbackSyncRevision) return;
    if (response.status === 204) paused = true;
    else if (response.ok) {
      const state = await response.json();
      if (revision !== playbackRevision || syncRevision !== playbackSyncRevision) return;
      paused = !state.is_playing;
      if (state.item?.uri === currentTrackUri) {
        trackProgressMs = state.progress_ms ?? 0;
        trackDurationMs = state.item.duration_ms ?? 0;
        trackProgressUpdatedAt = performance.now();
      }
      await showTrackDetails(state.item);
      updateMarkerPosition();
    }
    else {
      if (response.status === 401) showError(new Error('auth'));
      return;
    }
    setPauseUi();
  } catch (error) {
    if (error.message === 'auth' && revision === playbackRevision) showError(error);
  }
}

function loadJsQr() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (jsQrPromise) return jsQrPromise;
  jsQrPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
    script.onload = () => resolve(window.jsQR);
    script.onerror = () => {
      jsQrPromise = null;
      reject(new Error('QR scanner failed to load.'));
    };
    document.head.append(script);
  });
  return jsQrPromise;
}

async function startScan() {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  stopProgressLoop();
  stopScan();
  const id = ++scanRequestId;
  message();
  show('scan');
  try {
    let detector = null;
    try {
      if (typeof window.BarcodeDetector === 'function') {
        detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      }
    } catch {}
    const camera = navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 }
      },
      audio: false
    });
    const cameraWithCleanup = camera.then(cameraStream => {
      if (id !== scanRequestId) cameraStream.getTracks().forEach(track => track.stop());
      return cameraStream;
    });
    const decoder = detector
      ? { native: true, decode: detector }
      : { native: false, decode: loadJsQr() };
    const [cameraResult, decoderResult] = await Promise.allSettled([cameraWithCleanup, decoder.decode]);
    if (id !== scanRequestId) {
      if (cameraResult.status === 'fulfilled') {
        cameraResult.value.getTracks().forEach(track => track.stop());
      }
      return false;
    }
    if (cameraResult.status === 'fulfilled') stream = cameraResult.value;
    if (cameraResult.status === 'rejected') throw cameraResult.reason;
    if (decoderResult.status === 'rejected') throw decoderResult.reason;
    decoder.decode = decoderResult.value;
    const video = $('video');
    const viewfinder = video.parentElement;
    const activeStream = stream;
    viewfinder.classList.remove('is-ready');
    video.srcObject = activeStream;
    await video.play();
    if (video.readyState >= video.HAVE_CURRENT_DATA) {
      viewfinder.classList.add('is-ready');
    } else {
      video.addEventListener('loadeddata', () => {
        if (video.srcObject === activeStream) viewfinder.classList.add('is-ready');
      }, { once: true });
    }
    lastScan = 0;
    requestAnimationFrame(() => tick(decoder));
    return true;
  } catch (error) {
    if (error.name === 'AbortError' && id !== scanRequestId) return false;
    stopScan();
    message(error.message === 'QR scanner failed to load.'
      ? error.message
      : 'Camera access is unavailable.');
    return false;
  }
}

function stopScan() {
  scanRequestId += 1;
  $('video').parentElement.classList.remove('is-ready');
  if (stream) {
    stream.getTracks().forEach(track => track.stop());
    stream = null;
  }
  $('video').srcObject = null;
}

async function tick(decoder) {
  if (!stream) return;
  const video = $('video');
  if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth &&
      performance.now() - lastScan >= scanInterval) {
    lastScan = performance.now();
    let data;
    if (decoder.native) {
      try {
        const codes = await decoder.decode.detect(video);
        data = codes[0]?.rawValue;
      } catch {
        decoder.native = false;
        try {
          decoder.decode = await loadJsQr();
        } catch (error) {
          stopScan();
          message(error.message);
          return;
        }
      }
    }
    if (!decoder.native) {
      const canvas = $('canvas');
      if (canvas.width !== scanSize || canvas.height !== scanSize) {
        canvas.width = scanSize;
        canvas.height = scanSize;
      }
      const context = canvas.getContext('2d', { willReadFrequently: true });
      const cropSize = Math.min(video.videoWidth, video.videoHeight);
      const left = (video.videoWidth - cropSize) / 2;
      const top = (video.videoHeight - cropSize) / 2;
      context.drawImage(video, left, top, cropSize, cropSize, 0, 0, scanSize, scanSize);
      const image = context.getImageData(0, 0, scanSize, scanSize);
      const code = decoder.decode(image.data, scanSize, scanSize, { inversionAttempts: 'dontInvert' });
      data = code?.data;
    }
    const trackId = data && parseTrack(data);
    if (trackId && stream && !cardLookupInProgress) {
      stopScan();
      startTrack(trackId);
      return;
    }
    if (data && stream && !cardLookupInProgress) {
      const cardId = parseCardId(data);
      if (!cardId || !/^[A-Za-z0-9]{10}$/.test(cardId)) {
        if (!isScanCoolingDown(data)) {
          message('This QR code does not contain a valid Chrono card ID.');
        }
      } else if (!isScanCoolingDown(cardId)) {
        cardLookupInProgress = true;
        void loadCardFromCode(data, true).finally(() => {
          cardLookupInProgress = false;
        });
      }
    }
  }
  if (stream) requestAnimationFrame(() => tick(decoder));
}

async function nextCard() {
  history.replaceState({}, '', REDIRECT);
  if (pendingFlipResolve) {
    pendingFlipResolve();
    await startScan();
    return;
  }
  let failure = null;
  try {
    await requestPauseState(true);
  } catch (error) {
    failure = error;
  }
  await startScan();
  if (failure) showError(failure);
}

async function changeDevice() {
  const previous = selectedDevice;
  const previousDeviceId = lastDevice;
  selectedDevice = $('device-select').value;
  if (selectedDevice === 'auto') {
    lastDevice = null;
    return;
  }
  if (!currentTrackUri) return;
  try {
    let device = await selectedDeviceId();
    let response = await api('PUT', '/me/player', { device_ids: [device], play: !paused });
    if (response.status === 404 && selectedDevice === 'phone') {
      const availablePhone = await wakeAndFindDevice(true);
      if (availablePhone) {
        device = availablePhone.id;
        response = await api('PUT', '/me/player', { device_ids: [device], play: !paused });
      }
    }
    if (response.status === 401) throw new Error('auth');
    if (response.status === 403) throw new Error('premium');
    if (response.status === 429) throw new Error('rate');
    if (response.status === 404) throw new Error('deviceunavailable');
    if (!response.ok) throw new Error('fail');
    lastDevice = device;
    playbackSyncNotBefore = Date.now() + 1500;
    void syncPlayback();
  } catch (error) {
    selectedDevice = previous;
    lastDevice = previousDeviceId;
    $('device-select').value = previous;
    showError(error);
  }
}

$('btn-pause').addEventListener('click', togglePause);
$('btn-next').addEventListener('click', nextCard);
$('btn-flip').addEventListener('click', () => {
  setCardFlipped($('btn-flip').getAttribute('aria-pressed') !== 'true');
});
$('device-select').addEventListener('change', changeDevice);
$('btn-refresh-devices').addEventListener('click', refreshDevices);
document.querySelector('[data-role="play-settings-open"]').addEventListener('click', event => {
  event.preventDefault();
  if (location.hash !== '#settings') location.hash = 'settings';
  openPlaySettings();
});
document.querySelector('[data-role="play-settings-back"]').addEventListener('click', event => {
  event.preventDefault();
  if (location.hash) location.hash = 'play';
  else closePlaySettings();
});
window.addEventListener('hashchange', () => {
  if (location.hash === '#settings') openPlaySettings();
  else closePlaySettings();
});
const flipToPlayInput = document.querySelector('[data-role="flip-to-play"]');
try {
  flipToPlayInput.checked = localStorage.getItem(FLIP_TO_PLAY_KEY) === 'true';
} catch (error) {
  setSettingsMessage('Error: Browser storage is unavailable.');
  console.error('Unable to read the playback setting.', error);
}
if (typeof window.DeviceOrientationEvent === 'undefined') {
  setMotionAvailable(false);
} else if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
  setMotionAvailable(true);
} else {
  hasOrientationReading(1500).then(setMotionAvailable);
}
flipToPlayInput.addEventListener('change', async () => {
  if (flipToPlayInput.checked && window.DeviceOrientationEvent
    && typeof window.DeviceOrientationEvent.requestPermission === 'function') {
    try {
      const permission = await window.DeviceOrientationEvent.requestPermission();
      if (permission !== 'granted') {
        flipToPlayInput.checked = false;
        document.querySelector('[data-role="motion-support"]').textContent =
          'Motion sensor permission was not granted.';
        saveFlipToPlay();
        return;
      }
      if (!await hasOrientationReading(1500)) {
        setMotionAvailable(false);
        saveFlipToPlay();
        return;
      }
    } catch (error) {
      flipToPlayInput.checked = false;
      document.querySelector('[data-role="motion-support"]').textContent =
        'Motion sensor permission could not be requested.';
      console.error('Unable to access the device motion sensor.', error);
      return;
    }
  }
  saveFlipToPlay();
});
window.addEventListener('pagehide', stopScan);

async function recoverScanWithMessage() {
  if (scanRequestId) return;
  const status = $('message').textContent;
  if (await startScan() && status) message(status);
}

(async function initialize() {
  const params = new URLSearchParams(location.search);
  const clearPending = () => ['pendingCardId', 'pendingTrack', 'pendingView'].forEach(store.del);

  if (params.has('code')) {
    const validState = params.get('state') && params.get('state') === store.get('state');
    history.replaceState({}, '', REDIRECT);
    if (!validState) {
      clearPending();
      await startScan();
      return message('Spotify sign-in could not be verified.');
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
      return message(error.message === 'storage'
        ? errorText(error)
        : 'Spotify sign-in failed.');
    }
    store.del('verifier');
    store.del('state');
    const pendingCardId = store.get('pendingCardId');
    const pendingTrack = store.get('pendingTrack');
    const pendingView = store.get('pendingView');
    clearPending();
    if (pendingCardId) {
      const loaded = await loadCardById(pendingCardId);
      if (!loaded) await recoverScanWithMessage();
      return;
    }
    if (pendingTrack) return startTrack(pendingTrack);
    if (pendingView === 'settings') {
      history.replaceState({}, '', REDIRECT + '#settings');
      return openPlaySettings();
    }
  } else if (params.has('error')) {
    const validState = params.get('state') && params.get('state') === store.get('state');
    history.replaceState({}, '', REDIRECT);
    store.del('state');
    clearPending();
    await startScan();
    return message(validState ? 'Spotify sign-in was cancelled.' : 'Spotify sign-in could not be verified.');
  } else if (!store.get('refresh')) {
    const cardId = params.has('id') ? parseCardId(params.get('id')) : null;
    try {
      await login({
        cardId: /^[A-Za-z0-9]{10}$/.test(cardId || '') ? cardId : null,
        view: location.hash === '#settings' ? 'settings' : null
      });
      return;
    } catch (error) {
      history.replaceState({}, '', REDIRECT);
      await startScan();
      return message(error.message === 'storage'
        ? errorText(error)
        : 'Spotify sign-in could not be started.');
    }
  } else if (params.has('id')) {
    const loaded = await loadCardFromCode(params.get('id'));
    if (!loaded) {
      history.replaceState({}, '', REDIRECT);
      await recoverScanWithMessage();
    }
    return;
  }

  if (location.hash === '#settings') openPlaySettings();
  else await startScan();
})();
