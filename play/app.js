const CLIENT_ID = '0fdf3004865545cbbe13d06debb4d77c';
const REDIRECT = new URL('.', location.href).href;
const SCOPE = 'user-modify-playback-state user-read-playback-state';
const $ = id => document.getElementById(id);
const store = {
  get: key => {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set: (key, value) => {
    try { localStorage.setItem(key, value); } catch {}
  },
  del: key => {
    try { localStorage.removeItem(key); } catch {}
  }
};

let stream = null;
let lastDevice = null;
let paused = true;
let playbackTimer = null;

function show(view) {
  ['scan', 'play'].forEach(id => { $(id).hidden = id !== view; });
  document.querySelector('main').dataset.view = view;
  if (view !== 'play' && playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
}

function message(text = '') {
  $('message').textContent = text;
}

const random = size => Array.from(crypto.getRandomValues(new Uint8Array(size)),
  byte => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'[byte % 62]).join('');
const base64Url = buffer => btoa(String.fromCharCode(...new Uint8Array(buffer)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function login() {
  const verifier = random(64);
  const state = random(32);
  store.set('verifier', verifier);
  store.set('state', state);
  const challenge = base64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    scope: SCOPE,
    state
  });
}

async function tokenRequest(params) {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, ...params })
  });
  if (!response.ok) throw new Error('token');
  const data = await response.json();
  store.set('access', data.access_token);
  if (data.refresh_token) store.set('refresh', data.refresh_token);
  store.set('exp', String(Date.now() + data.expires_in * 1000 - 60000));
}

async function getToken() {
  if (Number(store.get('exp')) > Date.now() && store.get('access')) return store.get('access');
  const refresh = store.get('refresh');
  if (!refresh) throw new Error('auth');
  try {
    await tokenRequest({ grant_type: 'refresh_token', refresh_token: refresh });
  } catch {
    throw new Error('auth');
  }
  return store.get('access');
}

function logout() {
  ['access', 'refresh', 'exp', 'verifier', 'state'].forEach(store.del);
  if (stream && document.querySelector('main').dataset.view === 'scan') return Promise.resolve();
  stopScan();
  return startScan();
}

async function api(method, path, body) {
  const token = await getToken();
  return fetch('https://api.spotify.com/v1' + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + token,
      ...(body ? { 'Content-Type': 'application/json' } : {})
    },
    body: body ? JSON.stringify(body) : undefined
  });
}

async function playUri(uri) {
  const send = device => api('PUT', '/me/player/play' + (device ? '?device_id=' + device : ''), { uris: [uri] });
  let response = await send(lastDevice);
  if (response.status === 404) {
    const devicesResponse = await api('GET', '/me/player/devices');
    const devices = devicesResponse.ok ? (await devicesResponse.json()).devices || [] : [];
    const device = devices.find(item => item.type === 'Smartphone' && !item.is_restricted) ||
      devices.find(item => !item.is_restricted);
    if (!device) throw new Error('nodevice');
    lastDevice = device.id;
    response = await send(device.id);
  }
  if (response.status === 403) throw new Error('premium');
  if (response.status === 429) throw new Error('rate');
  if (!response.ok) throw new Error('fail');
}

function parseTrack(text) {
  const match = String(text).match(/(?:open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/|spotify:track:)([A-Za-z0-9]{22})/);
  return match ? match[1] : null;
}

async function startTrack(id) {
  try {
    if (!store.get('refresh')) {
      sessionStorage.pendingTrack = id;
      await login();
      return;
    }
    await playUri('spotify:track:' + id);
    paused = false;
    setPauseUi();
    show('play');
    message();
    await syncPlayback();
    if (document.querySelector('main').dataset.view === 'play') playbackTimer = setInterval(syncPlayback, 2500);
  } catch (error) {
    if (error.message === 'auth') {
      showError(error);
      return;
    }
    const text = errorText(error);
    await startScan();
    message(text);
  }
}

function errorText(error) {
  const reason = error?.message;
  if (reason === 'nodevice') return 'No active Spotify device found.';
  if (reason === 'premium') return 'Spotify Premium is required for playback.';
  if (reason === 'rate') return 'Spotify is busy. Try again shortly.';
  if (reason === 'auth') return 'Please connect Spotify again.';
  return 'Playback failed. Check that Spotify is open.';
}

function showError(error) {
  if (error?.message === 'auth') {
    logout().then(() => message(errorText(error)));
    return;
  }
  message(errorText(error));
}

function setPauseUi() {
  $('btn-pause').textContent = paused ? '▶' : 'Ⅱ';
  $('btn-pause').setAttribute('aria-label', paused ? 'Play' : 'Pause');
  $('equalizer').classList.toggle('playing', !paused);
}

async function togglePause() {
  try {
    const response = paused ? await api('PUT', '/me/player/play') : await api('PUT', '/me/player/pause');
    if (response.ok || response.status === 204) {
      paused = !paused;
      setPauseUi();
      message();
    } else {
      showError(new Error('fail'));
    }
  } catch (error) {
    showError(error);
  }
}

async function syncPlayback() {
  try {
    const response = await api('GET', '/me/player');
    if (response.status === 204) paused = true;
    else if (response.ok) paused = !(await response.json()).is_playing;
    else {
      if (response.status === 401) showError(new Error('auth'));
      return;
    }
    setPauseUi();
  } catch (error) {
    if (error.message === 'auth') showError(error);
  }
}

async function startScan() {
  if (playbackTimer) {
    clearInterval(playbackTimer);
    playbackTimer = null;
  }
  stopScan();
  message();
  show('scan');
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    });
    const video = $('video');
    video.srcObject = stream;
    await video.play();
    requestAnimationFrame(tick);
  } catch {
    stopScan();
    message('Camera access is unavailable.');
  }
}

function stopScan() {
  if (stream) {
    stream.getTracks().forEach(track => track.stop());
    stream = null;
  }
  $('video').srcObject = null;
}

function tick() {
  if (!stream) return;
  const video = $('video');
  const canvas = $('canvas');
  if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth) {
    const scale = Math.min(1, 720 / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const image = context.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(image.data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
    const trackId = code && parseTrack(code.data);
    if (trackId) {
      stopScan();
      startTrack(trackId);
      return;
    }
  }
  requestAnimationFrame(tick);
}

async function nextCard() {
  let failure = null;
  try {
    const response = await api('PUT', '/me/player/pause');
    if (!response.ok && response.status !== 204) failure = new Error('fail');
  } catch (error) {
    failure = error;
  }
  paused = true;
  setPauseUi();
  await startScan();
  if (failure) showError(failure);
}

$('btn-pause').addEventListener('click', togglePause);
$('btn-next').addEventListener('click', nextCard);
window.addEventListener('pagehide', stopScan);

(async function initialize() {
  const params = new URLSearchParams(location.search);
  if (params.has('code')) {
    const validState = params.get('state') && params.get('state') === store.get('state');
    history.replaceState({}, '', REDIRECT);
    if (!validState) {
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
    } catch {
      await startScan();
      return message('Spotify sign-in failed.');
    }
    store.del('verifier');
    store.del('state');
    const pendingTrack = sessionStorage.pendingTrack;
    sessionStorage.removeItem('pendingTrack');
    if (pendingTrack) return startTrack(pendingTrack);
  } else if (params.has('error')) {
    const validState = params.get('state') && params.get('state') === store.get('state');
    history.replaceState({}, '', REDIRECT);
    store.del('state');
    await startScan();
    return message(validState ? 'Spotify sign-in was cancelled.' : 'Spotify sign-in could not be verified.');
  }

  await startScan();
})();
