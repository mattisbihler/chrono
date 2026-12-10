const DEFAULT_CLIENT_ID = 'YOUR_SPOTIFY_CLIENT_ID';
function getClientId() {
  try {
    return localStorage.getItem('chrono.spotifyClientId')?.trim() || DEFAULT_CLIENT_ID;
  } catch {
    return DEFAULT_CLIENT_ID;
  }
}
const CLIENT_ID = getClientId();
const PLAYLIST_STORAGE_KEY = 'chrono.createPlaylistState';
const PLAYLIST_LIBRARY_KEY = 'chrono.playlistLibrary';
const CARD_URL_PREFIX = 'https://<YOUR-HOSTNAME>/chrono/play/?id=';
const inMemoryPlaylistSessionIds = new Map();
const CARD_COLORS = [
  { value: '#e8f1f8', foreground: '#172f46', name: 'Blue' },
  { value: '#f8e9e9', foreground: '#42252c', name: 'Rose' },
  { value: '#f1f0d9', foreground: '#34351e', name: 'Yellow' },
  { value: '#e4f1e9', foreground: '#1d382b', name: 'Green' },
  { value: '#f1eaf5', foreground: '#392642', name: 'Purple' }
];
const previousClientId = sessionStorage.getItem('chrono.spotifyClientIdUsed');
if ((previousClientId && previousClientId !== CLIENT_ID) ||
    (!previousClientId && CLIENT_ID !== DEFAULT_CLIENT_ID)) {
  ['token', 'expires', 'verifier', 'state', 'playlistUrl'].forEach(key => sessionStorage.removeItem(key));
}
sessionStorage.setItem('chrono.spotifyClientIdUsed', CLIENT_ID);
const REDIRECT = new URL('.', location.href).href;
const $ = id => document.getElementById(id);
const form = $('playlist-form');
const status = $('status');
const aiPromptStatus = $('ai-prompt-status');
const say = text => { status.textContent = text; };
let songs = [];
let activePlaylistId = null;
let activeSessionId = null;
let activePlaylistName = '';
let activePlaylistUrl = '';
let playlistLoadRevision = 0;
let monochrome = false;
let duplex = false;
let singleArtist = false;
let cardSpacing = false;
let yearOnly = true;
let selectedYearFilter = null;
let selectedDataFilters = {};
let distributionTypeId = 'release-date';
let aiPromptState = null;
let musicBrainzLastRequest = 0;
let spotifyIframeApi = null;
let spotifyIframeApiLoading = false;
const spotifyPreviewControllers = new Map(); // uri -> player
let cardSaveQueue = Promise.resolve();
let spotifyPreviewObserver = null;
const visiblePreviewRows = new Set();
const previewCreateQueue = [];               // players waiting for their iframe
let previewLoadingCount = 0;
let previewSongUri = null;
let previewStatus = 'idle';                  // 'idle' | 'loading' | 'playing'
let previewStartTimer = 0;
let previewStartedAt = 0;
const PREVIEW_IS_TOUCH = window.matchMedia?.('(pointer: coarse)').matches ?? false;
const PREVIEW_MAX_PLAYERS = PREVIEW_IS_TOUCH ? 6 : 10; // every embed is a full web app, keep few alive
const PREVIEW_MAX_CONCURRENT_LOADS = PREVIEW_IS_TOUCH ? 3 : 4;
const PREVIEW_READY_TIMEOUT = 20000;         // embed never became ready -> drop it so it can retry
const PREVIEW_START_TIMEOUT = 8000;          // play was requested but audio never started
const PREVIEW_START_GRACE = 1200;            // ignore stale "paused" updates right after start
const CARD_DATA_TYPES = [
  {
    id: 'release-date',
    label: yearOnlyMode => yearOnlyMode ? 'Release year' : 'Release date',
    responseFields: yearOnlyMode => [yearOnlyMode ? 'year' : 'release_date'],
    format: song => yearOnly ? releaseYear(song.releaseDate) : song.releaseDate
  },
  {
    id: 'duration',
    label: 'Length',
    responseFields: ['duration_seconds'],
    format: song => formatDuration(song.durationMs),
    validate: value => Number.isInteger(value) && value >= 0
  },
  {
    id: 'shazam-tags',
    label: 'Shazams',
    responseFields: ['shazam_tags'],
    format: song => formatCompactNumber(song.shazamTags),
    validate: value => Number.isInteger(value) && value >= 0
  },
  {
    id: 'spotify-streams',
    label: 'Streams',
    responseFields: ['spotify_streams'],
    format: song => formatCompactNumber(song.spotifyStreams),
    validate: value => Number.isInteger(value) && value >= 0
  },
  {
    id: 'units-sold',
    label: 'Units sold',
    responseFields: ['units_sold'],
    format: song => formatCompactNumber(song.unitsSold),
    validate: value => Number.isInteger(value) && value >= 0
  },
  {
    id: 'peak-chart',
    label: 'Peak',
    responseFields: ['peak_chart_position'],
    format: song => song.peakChartPosition == null
      ? ''
      : String(song.peakChartPosition),
    validate: position => position === null || (Number.isInteger(position) && position > 0)
  },
  {
    id: 'word-count',
    label: 'Words',
    responseFields: ['word_count'],
    format: song => formatCompactNumber(song.wordCount),
    validate: value => Number.isInteger(value) && value >= 0
  },
  {
    id: 'earnings',
    label: 'Est. USD',
    responseFields: ['estimated_earnings_usd'],
    format: song => formatCompactCurrency(song.estimatedEarningsUsd),
    validate: value => typeof value === 'number' && Number.isFinite(value) && value >= 0
  }
];
const PDF_DPI = 600;
const CARD_DATA_SYMBOLS = {
  'release-date': 'calendar_today',
  duration: 'schedule',
  'shazam-tags': 'search',
  'spotify-streams': 'play_arrow',
  'units-sold': 'album',
  'peak-chart': 'leaderboard',
  'word-count': 'lyrics',
  earnings: 'attach_money'
};
const encode = value => btoa(String.fromCharCode(...new Uint8Array(value)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = size => encode(crypto.getRandomValues(new Uint8Array(size)));

function spotifyTrackUri(song) {
  if (!song) return '';
  const trackId = song.spotifyId ||
    song.url?.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9]+)/)?.[1];
  return trackId ? `spotify:track:${trackId}` : '';
}

function cardUrl(id) {
  return `${CARD_URL_PREFIX}${encodeURIComponent(id)}`;
}

function getSupabaseClient() {
  if (!window.chronoSupabase) {
    throw new Error('Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in js/supabase.js before importing playlists.');
  }
  return window.chronoSupabase;
}

function playlistSessionId(playlistId) {
  const key = `chrono_session_${playlistId}`;
  let sessionId = inMemoryPlaylistSessionIds.get(key);
  try {
    sessionId ||= localStorage.getItem(key);
  } catch {}
  if (!sessionId) {
    sessionId = crypto.randomUUID();
  }
  inMemoryPlaylistSessionIds.set(key, sessionId);
  try {
    localStorage.setItem(key, sessionId);
  } catch {}
  return sessionId;
}

function newCardId(usedIds = new Set()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id;
  do {
    id = [...crypto.getRandomValues(new Uint8Array(10))]
      .map(byte => alphabet[byte % alphabet.length])
      .join('');
  } while (usedIds.has(id));
  usedIds.add(id);
  return id;
}

function visiblePreviewUris() {
  const uris = new Set();
  visiblePreviewRows.forEach(row => {
    const song = songs[Number(row.dataset.songIndex)];
    const uri = song && spotifyTrackUri(song);
    if (uri) uris.add(uri);
  });
  return uris;
}

function updatePreviewButtons() {
  document.querySelectorAll('[data-role="song-preview"]').forEach(button => {
    const song = songs[Number(button.dataset.songIndex)];
    if (!song) return;
    const uri = spotifyTrackUri(song);
    const state = !uri ? 'none' : uri === previewSongUri ? previewStatus : 'idle';
    const key = `${state}|${song.title}`;
    if (button.dataset.previewKey === key) return; // nothing changed -> no DOM writes
    button.dataset.previewKey = key;

    const isOn = state === 'loading' || state === 'playing';
    const label = `${isOn ? 'Pause' : 'Play'} preview of ${song.title}`;
    button.querySelector('.material-symbols-sharp').textContent = isOn ? 'pause' : 'play_arrow';
    button.disabled = state === 'none'; // only songs without a Spotify id are disabled
    button.classList.toggle('is-loading', state === 'loading');
    button.setAttribute('aria-busy', String(state === 'loading'));
    button.setAttribute('aria-pressed', String(isOn));
    button.setAttribute('aria-label', label);
    button.title = label;
  });
}

function setPreviewState(uri, status) {
  if (previewSongUri === uri && previewStatus === status) return;
  clearTimeout(previewStartTimer);
  previewSongUri = uri;
  previewStatus = status;
  if (status === 'playing') previewStartedAt = performance.now();
  if (status === 'loading') {
    // Safari can silently refuse playback (no user gesture reaches the iframe).
    // Don't leave the button stuck on "pause" – fall back so the next tap retries.
    previewStartTimer = setTimeout(() => {
      if (previewSongUri !== uri || previewStatus !== 'loading') return;
      const player = spotifyPreviewControllers.get(uri);
      if (player) player.wantsPlay = false;
      setPreviewState(uri, 'idle');
    }, PREVIEW_START_TIMEOUT);
  }
  updatePreviewButtons();
}

function handlePreviewPlaybackUpdate(uri, event) {
  const data = event.data;
  if (!data || typeof data.isPaused !== 'boolean') return;
  if (data.playingURI && data.playingURI !== uri) return;
  if (uri !== previewSongUri || previewStatus === 'idle') return; // late events of a stopped player

  if (!data.isPaused) {
    if (!data.isBuffering) setPreviewState(uri, 'playing');
    return;
  }
  // Paused: while starting, Spotify reports isPaused=true (buffering / old state) – that was the flicker.
  if (previewStatus !== 'playing' || data.isBuffering) return;
  if (performance.now() - previewStartedAt < PREVIEW_START_GRACE) return;
  const player = spotifyPreviewControllers.get(uri);
  if (player && data.duration && data.position >= data.duration - 1000) player.resumable = false; // ended
  setPreviewState(uri, 'idle');
}

function handlePreviewPlaybackStarted(uri, event) {
  if (event.data?.playingURI && event.data.playingURI !== uri) return;
  if (uri === previewSongUri && previewStatus === 'loading') setPreviewState(uri, 'playing');
}

// Frees a slot when the pool is full. Never touches the current song.
function makeRoomForPreviewPlayer(allowVisible) {
  if (spotifyPreviewControllers.size < PREVIEW_MAX_PLAYERS) return true;
  const visible = visiblePreviewUris();
  let victim = null;
  let victimRank = Infinity;
  for (const player of spotifyPreviewControllers.values()) {
    if (player.uri === previewSongUri) continue;
    const isVisible = visible.has(player.uri);
    if (isVisible && !allowVisible) continue;
    const rank = (isVisible ? 1e15 : 0) + player.lastUsed; // off-screen + least recently used first
    if (rank < victimRank) { victim = player; victimRank = rank; }
  }
  if (!victim) return false;
  destroyPreviewPlayer(victim);
  return true;
}

// options.front: jump the load queue (hover / focus / tap)
// options.now:   start loading immediately, ignoring the concurrency limit (click)
function createSpotifyPreviewController(song, { front = false, now = false } = {}) {
  const uri = song && spotifyTrackUri(song);
  if (!spotifyIframeApi || !uri) return null;

  let player = spotifyPreviewControllers.get(uri);
  if (player) {
    player.lastUsed = performance.now();
    if (!player.started && (front || now)) {
      const index = previewCreateQueue.indexOf(player);
      if (index > 0) {
        previewCreateQueue.splice(index, 1);
        previewCreateQueue.unshift(player);
      }
      if (now) startPreviewPlayer(player);
    }
    return player;
  }

  if (!makeRoomForPreviewPlayer(front || now)) return null;
  player = {
    uri, controller: null, host: null, ready: false, started: false, loading: false,
    wantsPlay: false, resumable: false, readyTimer: 0, lastUsed: performance.now()
  };
  spotifyPreviewControllers.set(uri, player);
  if (now) startPreviewPlayer(player);
  else {
    if (front) previewCreateQueue.unshift(player);
    else previewCreateQueue.push(player);
    pumpPreviewQueue();
  }
  return player;
}

function pumpPreviewQueue() {
  while (previewLoadingCount < PREVIEW_MAX_CONCURRENT_LOADS && previewCreateQueue.length) {
    startPreviewPlayer(previewCreateQueue.shift());
  }
}

function startPreviewPlayer(player) {
  const queued = previewCreateQueue.indexOf(player);
  if (queued >= 0) previewCreateQueue.splice(queued, 1);
  if (player.started || spotifyPreviewControllers.get(player.uri) !== player) return;
  player.started = true;
  player.loading = true;
  previewLoadingCount++;

  // The API replaces the target element with the iframe, so keep our own wrapper to remove later.
  const host = document.createElement('div');
  host.className = 'spotify-preview-player';
  const target = document.createElement('div');
  host.append(target);
  $('spotify-preview-players').append(host);
  player.host = host;

  player.readyTimer = setTimeout(() => {
    // Stalled (slow network, throttled iframe, Spotify rate limit) -> discard so a tap can retry.
    destroyPreviewPlayer(player);
    if (previewSongUri === player.uri && previewStatus === 'loading') setPreviewState(player.uri, 'idle');
  }, PREVIEW_READY_TIMEOUT);

  try {
    spotifyIframeApi.createController(target, { uri: player.uri, width: 300, height: 80 }, controller => {
      if (spotifyPreviewControllers.get(player.uri) !== player) {
        controller.destroy();
        return;
      }
      player.controller = controller;
      controller.addListener('ready', () => {
        if (player.ready) return;
        player.ready = true;
        finishPreviewLoad(player);
        if (player.wantsPlay) {
          player.wantsPlay = false;
          if (previewSongUri === player.uri && previewStatus === 'loading') startPreview(player);
        }
      });
      controller.addListener('playback_started', event => handlePreviewPlaybackStarted(player.uri, event));
      controller.addListener('playback_update', event => handlePreviewPlaybackUpdate(player.uri, event));
    });
  } catch (error) {
    destroyPreviewPlayer(player);
    console.error('Could not initialize the Spotify preview player.', error);
    say('Spotify previews could not be initialized.');
  }
}

function finishPreviewLoad(player) {
  clearTimeout(player.readyTimer);
  if (!player.loading) return;
  player.loading = false;
  previewLoadingCount--;
  pumpPreviewQueue();
}

function destroyPreviewPlayer(player) {
  if (spotifyPreviewControllers.get(player.uri) === player) spotifyPreviewControllers.delete(player.uri);
  const queued = previewCreateQueue.indexOf(player);
  if (queued >= 0) previewCreateQueue.splice(queued, 1);
  finishPreviewLoad(player);
  try { player.controller?.destroy(); } catch (error) { /* iframe already gone */ }
  player.host?.remove();
}

// Called on scroll changes: only drops players that were queued but never started.
// Loaded players stay as a small cache and are evicted LRU by makeRoomForPreviewPlayer.
function pruneSpotifyPreviewPlayers() {
  if (!previewCreateQueue.length) return;
  const visible = visiblePreviewUris();
  [...previewCreateQueue].forEach(player => {
    if (!visible.has(player.uri) && player.uri !== previewSongUri) destroyPreviewPlayer(player);
  });
}

function observePreviewRows() {
  if (!spotifyIframeApi) return;
  const rows = document.querySelectorAll('[data-role="song-row"]');
  if (!('IntersectionObserver' in window)) {
    visiblePreviewRows.clear();
    rows.forEach(row => {
      visiblePreviewRows.add(row);
      createSpotifyPreviewController(songs[Number(row.dataset.songIndex)]);
    });
    return;
  }
  if (!spotifyPreviewObserver) {
    spotifyPreviewObserver = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) visiblePreviewRows.add(entry.target);
        else visiblePreviewRows.delete(entry.target);
      });
      pruneSpotifyPreviewPlayers();
      // Preload in on-screen order so the rows the user sees first become ready first.
      [...visiblePreviewRows]
        .sort((a, b) => Number(a.dataset.songIndex) - Number(b.dataset.songIndex))
        .forEach(row => createSpotifyPreviewController(songs[Number(row.dataset.songIndex)]));
    }, { rootMargin: '150px 0px' });
  } else {
    spotifyPreviewObserver.disconnect();
    visiblePreviewRows.clear();
  }
  rows.forEach(row => spotifyPreviewObserver.observe(row));
}

function addSpotifyPreconnects() {
  // Open the connections the embeds need before the first iframe asks for them.
  ['https://open.spotify.com', 'https://embed-cdn.spotifycdn.com', 'https://p.scdn.co', 'https://i.scdn.co']
    .forEach(href => {
      if (document.querySelector(`link[rel="preconnect"][href="${href}"]`)) return;
      const link = document.createElement('link');
      link.rel = 'preconnect';
      link.href = href;
      link.crossOrigin = 'anonymous';
      document.head.append(link);
    });
}

function loadSpotifyIframeApi() {
  if (spotifyIframeApiLoading || spotifyIframeApi) return;
  spotifyIframeApiLoading = true;
  addSpotifyPreconnects();
  window.onSpotifyIframeApiReady = api => {
    spotifyIframeApi = api;
    spotifyIframeApiLoading = false;
    // A tap that happened before the API was ready.
    if (previewSongUri && previewStatus === 'loading') {
      const song = songs.find(item => spotifyTrackUri(item) === previewSongUri);
      const player = createSpotifyPreviewController(song, { now: true });
      if (player) player.wantsPlay = true;
    }
    observePreviewRows();
  };
  const script = document.createElement('script');
  script.src = 'https://open.spotify.com/embed/iframe-api/v1';
  script.async = true;
  script.onerror = () => {
    spotifyIframeApiLoading = false;
    script.remove();
    if (previewStatus === 'loading') setPreviewState(previewSongUri, 'idle');
    console.error('Could not load the Spotify iFrame API.');
    say('Spotify previews could not be loaded.');
  };
  document.head.append(script);
}

function startPreview(player) {
  try {
    if (player.resumable) player.controller.resume();
    else player.controller.play();
    player.resumable = true;
  } catch (error) {
    console.error('Could not play the Spotify preview.', error);
    setPreviewState(player.uri, 'idle');
    say(error.message);
  }
}

function toggleSongPreview(index) {
  const song = songs[index];
  const uri = song && spotifyTrackUri(song);
  if (!uri) return;

  // Same song is loading or playing -> pause.
  if (uri === previewSongUri && previewStatus !== 'idle') {
    const player = spotifyPreviewControllers.get(uri);
    if (player) {
      player.wantsPlay = false;
      try { if (player.ready) player.controller.pause(); } catch (error) { console.error(error); }
    }
    setPreviewState(uri, 'idle');
    return;
  }

  // Stop the previous song; switching back later restarts it from the beginning.
  if (previewSongUri && previewSongUri !== uri) {
    const previous = spotifyPreviewControllers.get(previewSongUri);
    if (previous) {
      previous.wantsPlay = false;
      previous.resumable = false;
      try { if (previous.ready && previewStatus !== 'idle') previous.controller.pause(); } catch (error) { /* ignore */ }
    }
  }

  setPreviewState(uri, 'loading'); // pause icon immediately, it stays until audio really stops
  if (!spotifyIframeApi) {
    loadSpotifyIframeApi();
    return;
  }
  const player = createSpotifyPreviewController(song, { now: true });
  if (!player) return setPreviewState(uri, 'idle');
  // Call play() synchronously inside the tap when possible – the most reliable path on iOS Safari.
  if (player.ready) startPreview(player);
  else player.wantsPlay = true;
}

async function login() {
  sessionStorage.verifier = random(48);
  sessionStorage.state = random(12);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionStorage.verifier));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT,
    scope: 'playlist-read-private playlist-read-collaborative',
    code_challenge_method: 'S256',
    code_challenge: encode(hash),
    state: sessionStorage.state
  });
}

async function create() {
  const url = $('playlist-url').value.trim();
  const playlist = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/([A-Za-z0-9]+)/);
  if (!playlist) {
    say('Enter a valid Spotify playlist link.');
    return;
  }
  sessionStorage.playlistUrl = url;
  if (!sessionStorage.token || Date.now() > Number(sessionStorage.expires)) {
    await login();
    return;
  }

  $('generate').disabled = true;
  say('Loading playlist…');
  const songs = [];
  const playlistId = playlist[1];
  let next = `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=50`;
  while (next) {
    const response = await fetch(next, {
      headers: { Authorization: 'Bearer ' + sessionStorage.token }
    });
    if (response.status === 401) {
      sessionStorage.removeItem('token');
      await login();
      return;
    }
    if (response.status === 429) {
      await new Promise(resolve => setTimeout(resolve, 1000 * (Number(response.headers.get('Retry-After')) || 5)));
      continue;
    }
    if (response.status === 403) throw new Error('You do not have access to this playlist.');
    if (!response.ok) throw new Error(`Could not load playlist (${response.status}).`);
    const data = await response.json();
    songs.push(...data.items.map(item => item.item || item.track));
    next = data.next;
  }
  let detailsResponse;
  while (true) {
    detailsResponse = await fetch(`https://api.spotify.com/v1/playlists/${playlistId}?fields=name`, {
      headers: { Authorization: 'Bearer ' + sessionStorage.token }
    });
    if (detailsResponse.status !== 429) break;
    await new Promise(resolve => setTimeout(resolve, 1000 * (Number(detailsResponse.headers.get('Retry-After')) || 5)));
  }
  if (detailsResponse.status === 401) {
    sessionStorage.removeItem('token');
    await login();
    return;
  }
  if (detailsResponse.status === 403) throw new Error('You do not have access to this playlist.');
  if (!detailsResponse.ok) throw new Error(`Could not load playlist details (${detailsResponse.status}).`);
  const details = await detailsResponse.json();
  if (typeof details.name !== 'string' || !details.name.trim()) {
    throw new Error('Spotify did not return a name for this playlist.');
  }
  await render(songs, { id: playlistId, name: details.name.trim(), url });
}

function formatReleaseDate(releaseDate) {
  const match = releaseDate?.match(/^(\d{4})(?:-(\d{2}))?/);
  if (!match) return '';
  return match[2] ? `${Number(match[2])}/${match[1]}` : match[1];
}

function releaseYear(releaseDate) {
  const date = String(releaseDate || '').trim();
  const match = date.match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/) ||
    date.match(/^\d{1,2}\/(\d{4})$/);
  return match ? match[1] || match[2] : '';
}

function formatDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '';
  const totalSeconds = Math.floor(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function durationMilliseconds(songLength) {
  const match = String(songLength || '').match(/^(\d+):([0-5]\d)$/);
  return match ? (Number(match[1]) * 60 + Number(match[2])) * 1000 : null;
}

function nullableText(value) {
  if (value == null) return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function nullableNumber(value, integer = false) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && (!integer || Number.isInteger(number)) ? number : null;
}

function normalizedCardColor(value) {
  return /^#[\da-f]{6}$/i.test(value || '') ? value : CARD_COLORS[0].value;
}

function songFromCardRow(row, selected = true) {
  if (!Array.isArray(row.artists) || !row.artists.every(artist => typeof artist === 'string')) {
    throw new Error(`Card ${row.id} has invalid artist data in Supabase.`);
  }
  const artists = row.artists.slice();
  const artist = artists.join(', ');
  return {
    id: row.id,
    spotifyId: row.spotify_id,
    url: cardUrl(row.id),
    title: row.title,
    artists,
    artist,
    primaryArtist: artists[0] || '',
    isrc: '',
    durationMs: durationMilliseconds(row.song_length),
    releaseDate: row.release_date || '',
    dateEdited: true,
    shazamTags: nullableNumber(row.shazam_searches, true),
    spotifyStreams: nullableNumber(row.spotify_streams, true),
    unitsSold: nullableNumber(row.units_sold, true),
    peakChartPosition: nullableNumber(row.peak_chart_position, true),
    wordCount: nullableNumber(row.song_word_count, true),
    estimatedEarningsUsd: nullableNumber(row.estimated_earnings),
    cardColor: normalizedCardColor(row.card_color),
    showSingleArtist: row.show_single_artist === true,
    isBlackAndWhite: row.is_black_and_white === true,
    sessionId: row.session_id,
    playlist: row.playlist,
    selected
  };
}

function cardRowFromSong(song, id = song.id, sessionId = song.sessionId) {
  const artists = Array.isArray(song.artists)
    ? song.artists.filter(artist => typeof artist === 'string').map(artist => artist.trim()).filter(Boolean)
    : [];
  return {
    id,
    spotify_id: song.spotifyId,
    title: String(song.title || '').trim(),
    artists,
    playlist: activePlaylistName,
    card_color: normalizedCardColor(song.cardColor),
    show_single_artist: song.showSingleArtist === true,
    is_black_and_white: song.isBlackAndWhite === true,
    release_date: nullableText(song.releaseDate),
    song_length: nullableText(formatDuration(song.durationMs)),
    shazam_searches: nullableNumber(song.shazamTags, true),
    spotify_streams: nullableNumber(song.spotifyStreams, true),
    units_sold: nullableNumber(song.unitsSold, true),
    peak_chart_position: nullableNumber(song.peakChartPosition, true),
    song_word_count: nullableNumber(song.wordCount, true),
    estimated_earnings: nullableNumber(song.estimatedEarningsUsd),
    session_id: sessionId
  };
}

function applyCardRow(song, row, { preserveLocal = false } = {}) {
  const selected = song.selected;
  const localFields = preserveLocal
    ? {
        isrc: song.isrc || '',
        dateEdited: song.dateEdited === true,
        durationMs: song.durationMs ?? durationMilliseconds(row.song_length),
        ...(song.dataSources ? { dataSources: song.dataSources } : {})
      }
    : {};
  Object.assign(song, songFromCardRow(row, selected), localFields);
}

async function saveNewCardRows(db, rows, cardSongs) {
  if (!rows.length) return;
  const usedIds = new Set(rows.map(row => row.id));
  let data;
  while (true) {
    const result = await db.from('cards').insert(rows)
      .select('id, spotify_id, title, artists, playlist, show_single_artist, is_black_and_white, card_color, release_date, song_length, shazam_searches, spotify_streams, units_sold, peak_chart_position, song_word_count, estimated_earnings');
    if (!result.error) {
      data = result.data;
      break;
    }
    if (result.error.code !== '23505') {
      const details = [result.error.code, result.error.hint ? `hint: ${result.error.hint}` : ''].filter(Boolean).join(', ');
      throw new Error(`Could not save new cards to Supabase: ${result.error.message}${details ? ` (${details})` : ''}`);
    }
    const replacements = new Map(rows.map(row => [row.id, newCardId(usedIds)]));
    rows.forEach(row => { row.id = replacements.get(row.id); });
    cardSongs.forEach(entry => { entry.id = replacements.get(entry.id); });
  }
  const inserted = new Map((data || []).map(row => [row.id, row]));
  const sessionIds = new Map(rows.map(row => [row.id, row.session_id]));
  cardSongs.forEach(({ song, id }) => {
    const row = inserted.get(id);
    if (!row) throw new Error('Supabase did not return every inserted card.');
    applyCardRow(song, row, { preserveLocal: true });
    song.sessionId = sessionIds.get(id);
  });
}

async function persistImportedSongs(importedSongs, playlist) {
  const db = getSupabaseClient();
  activeSessionId = playlist.sessionId || playlistSessionId(playlist.id);
  const { data: ownedRows, error: ownershipError } = await db.rpc('get_cards_for_session', {
    p_session_id: activeSessionId
  });
  if (ownershipError) {
    const details = [ownershipError.code, ownershipError.hint ? `hint: ${ownershipError.hint}` : ''].filter(Boolean).join(', ');
    throw new Error(`Could not verify card ownership in Supabase: ${ownershipError.message}${details ? ` (${details})` : ''}`);
  }
  const earliestBySpotifyId = new Map();
  [...(ownedRows || [])]
    .sort((a, b) => {
      const aTime = Date.parse(a.created_at);
      const bTime = Date.parse(b.created_at);
      if (Number.isFinite(aTime) && Number.isFinite(bTime) && aTime !== bTime) {
        return aTime - bTime;
      }
      return String(a.created_at || '').localeCompare(String(b.created_at || ''));
    })
    .forEach(row => {
      if (row.spotify_id && !earliestBySpotifyId.has(row.spotify_id)) {
        earliestBySpotifyId.set(row.spotify_id, row);
      }
    });
  const usedIds = new Set((ownedRows || []).map(row => row.id));
  const rowsToInsert = [];
  const songsToInsert = [];
  importedSongs.forEach((song, index) => {
    const existing = earliestBySpotifyId.get(song.spotifyId);
    if (existing) {
      applyCardRow(song, existing);
      song.sessionId = activeSessionId;
      return;
    }
    const id = newCardId(usedIds);
    const cardColor = song.cardColor || CARD_COLORS[index % CARD_COLORS.length].value;
    const showSingleArtist = typeof song.showSingleArtist === 'boolean' ? song.showSingleArtist : singleArtist;
    const isBlackAndWhite = typeof song.isBlackAndWhite === 'boolean' ? song.isBlackAndWhite : monochrome;
    rowsToInsert.push(cardRowFromSong({
      ...song,
      cardColor,
      showSingleArtist,
      isBlackAndWhite
    }, id, activeSessionId));
    songsToInsert.push({ song, id });
  });
  await saveNewCardRows(db, rowsToInsert, songsToInsert);
}

async function saveCardChangesNow(song) {
  const db = getSupabaseClient();
  const row = cardRowFromSong(song);
  if (!row.title) {
    throw new Error('Song titles cannot be empty.');
  }
  if (song.id && song.sessionId && song.sessionId === activeSessionId) {
    const { data, error } = await db.rpc('update_card_if_owner', {
      p_id: song.id,
      p_session_id: activeSessionId,
      p_title: row.title,
      p_artists: row.artists,
      p_card_color: row.card_color,
      p_show_single_artist: row.show_single_artist,
      p_is_black_and_white: row.is_black_and_white,
      p_release_date: row.release_date,
      p_song_length: row.song_length,
      p_shazam_searches: row.shazam_searches,
      p_spotify_streams: row.spotify_streams,
      p_units_sold: row.units_sold,
      p_peak_chart_position: row.peak_chart_position,
      p_song_word_count: row.song_word_count,
      p_estimated_earnings: row.estimated_earnings
    });
    if (error) throw new Error(`Could not update this card in Supabase: ${error.message}`);
    if (data === true) {
      song.artists = row.artists;
      song.artist = row.artists.join(', ');
      song.primaryArtist = row.artists[0] || '';
      savePlaylistState();
      return true;
    }
    if (data !== false) throw new Error('Supabase returned an invalid card ownership result.');
  }

  const id = newCardId();
  const copiedRow = cardRowFromSong(song, id, activeSessionId);
  const { data: inserted, error } = await db.from('cards').insert(copiedRow)
    .select('id, spotify_id, title, artists, playlist, show_single_artist, is_black_and_white, card_color, release_date, song_length, shazam_searches, spotify_streams, units_sold, peak_chart_position, song_word_count, estimated_earnings')
    .single();
  if (error) throw new Error(`Could not save this copied card to Supabase: ${error.message}`);
  applyCardRow(song, inserted, { preserveLocal: true });
  song.sessionId = activeSessionId;
  song.url = cardUrl(song.id);
  savePlaylistState();
  renderCardPreview();
  return true;
}

function saveCardChanges(song) {
  const operation = cardSaveQueue.then(() => saveCardChangesNow(song));
  const reported = operation.catch(error => {
    console.error('Could not save the card edit.', error);
    say(`Error: ${error.message}`);
    status.hidden = false;
    return false;
  });
  cardSaveQueue = reported;
  return reported;
}

function formatCompactNumber(value) {
  return Number.isFinite(value)
    ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
    : '';
}

function formatCompactCurrency(value) {
  return Number.isFinite(value)
    ? new Intl.NumberFormat('en', {
      style: 'currency',
      currency: 'USD',
      notation: 'compact',
      maximumFractionDigits: 1
    }).format(value)
    : '';
}

function selectedCardDataTypes() {
  const selectedIds = new Set([...document.querySelectorAll('[data-card-data]:checked')]
    .map(input => input.value));
  return CARD_DATA_TYPES.filter(type => selectedIds.has(type.id));
}

function cardDataResponseFields(type, yearOnlyMode = yearOnly) {
  return typeof type.responseFields === 'function' ? type.responseFields(yearOnlyMode) : type.responseFields;
}

function aiPromptCardDataTypes(selectedTypes = selectedCardDataTypes()) {
  return selectedTypes.filter(type => type.id !== 'duration');
}

function aiPromptBatchSize() {
  const selectedSize = $('ai-batch-size').value;
  return selectedSize === 'all' ? Math.max(songs.length, 1) : Number(selectedSize);
}

function cardDataEntries(song) {
  return selectedCardDataTypes().map(type => ({
    id: type.id,
    label: typeof type.label === 'function' ? type.label(yearOnly) : type.label,
    value: type.format(song) || '—'
  }));
}

function makeCardDataIcon(id, label) {
  const icon = document.createElement('span');
  icon.className = 'card-stat-icon material-symbols-sharp';
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', label);
  icon.textContent = CARD_DATA_SYMBOLS[id];
  return icon;
}

function validResearchSources(sources, requestedFields) {
  if (sources === undefined) return true;
  if (!sources || typeof sources !== 'object' || Array.isArray(sources)) return false;
  return Object.entries(sources).every(([field, source]) => {
    if (!requestedFields.includes(field)) return false;
    if (source === null) return true;
    if (typeof source !== 'string') return false;
    try {
      return ['http:', 'https:'].includes(new URL(source).protocol);
    } catch {
      return false;
    }
  });
}

function aiReleaseDatePrompt(
  selectedTypes = selectedCardDataTypes(),
  yearOnlyMode = yearOnly,
  startIndex = Number($('ai-batch').value) || 0
) {
  selectedTypes = aiPromptCardDataTypes(selectedTypes);
  const batchSize = aiPromptBatchSize();
  const hasType = id => selectedTypes.some(type => type.id === id);
  const tracks = songs.slice(startIndex, startIndex + batchSize).map((song, offset) => {
    return { id: startIndex + offset + 1, name: song.title, artist: song.artist };
  });

  const fields = selectedTypes.flatMap(type => cardDataResponseFields(type, yearOnlyMode));
  const hasField = pattern => fields.some(field => pattern.test(field));

  const sample = { id: tracks[0]?.id || 1, name: 'Song title', artist: 'Artist' };
  const sampleValues = {
    year: '1984',
    release_date: '06/1984',
    duration_seconds: 213,
    peak_chart_position: 5,
    estimated_earnings_usd: 100000
  };
  fields.forEach(field => {
    sample[field] = sampleValues[field] ?? 1000;
  });

  const requestedData = selectedTypes.map(type => {
    const label = typeof type.label === 'function' ? type.label(yearOnlyMode) : type.label;
    return `- ${label}: ${cardDataResponseFields(type, yearOnlyMode).join(', ')}`;
  });

  const hasDate = hasType('release-date');
  const dateField = yearOnlyMode ? 'year' : 'release_date';
  const dateFormat = yearOnlyMode ? 'YYYY' : 'MM/YYYY';
  const researchRules = tracks.length > 20
    ? [
      '- Do not search the web, use external sources, or perform any other research. Answer using only your existing knowledge.',
      '- If you do not know a value or are not confident in it, return null.'
    ]
    : [
      hasDate && `- Release date: For well-known songs, answer from your own knowledge without searching${yearOnlyMode ? '' : ' if you are sure of both month and year'}. Search only if you are unsure, the song is obscure, or it may be newer than your knowledge.`,
      selectedTypes.some(type => type.id !== 'release-date') && '- Other data: Use your knowledge only for stable facts you are confident about. Search for anything that changes over time (counts, sales, chart positions, earnings), preferring official sources.',
      '- Answer what you know first, then search only to fill gaps.',
      '- If a value is still uncertain after research, return null.'
    ];

  const fieldRules = [
    hasDate && tracks.length > 20 && yearOnlyMode
      ? '- year: String "YYYY". Always use the earliest known year the underlying musical work was originally composed or first released, not the year of this specific performance, recording, cover, or orchestral arrangement.'
      : hasDate && `- ${dateField}: String "${dateFormat}". The date this artist's version was first released, not a reissue, remaster or compilation. A cover or new arrangement gets its own date, not the date the work was composed.`,
    hasType('duration') && '- Duration: whole seconds.',
    hasField(/word/i) && '- Word count: count the words in the lyrics. Never quote or return lyrics.',
    hasField(/shazam/i) && '- Shazam: cumulative recognitions, if publicly available.',
    hasField(/unit|sold|sales/i) && '- Units sold: documented sales or certifications, not estimates.',
    hasField(/chart/i) && '- Chart: best peak position only, as a positive integer.',
    hasField(/earnings/i) && '- Earnings: USD, only if a credible public estimate exists.',
    '- Numeric values are plain JSON numbers without commas or suffixes.'
  ];

  const lines = rules => rules.filter(Boolean).join('\n');

  return `Fill in the selected data fields for each song below.

SELECTED FIELDS (label: JSON keys)
${requestedData.join('\n')}

HOW TO GET THE DATA
${lines(researchRules)}

FIELD RULES
${lines(fieldRules)}

OUTPUT
Return only a JSON array with one object per input song, in the same order. Copy id, name and artist exactly from the input. The id is the song's original one-based playlist position. Include every selected field with its updated value. Do not include extra fields, sources, explanations or Markdown.

Example: ${JSON.stringify([sample])}

SONGS
${JSON.stringify(tracks, null, 2)}`;
}

function renderAiPromptBatches() {
  const select = $('ai-batch');
  const batchSize = aiPromptBatchSize();
  const batchCount = Math.ceil(songs.length / batchSize);
  $('ai-batch-picker').hidden = $('ai-batch-size').value === 'all';
  const options = Array.from({ length: batchCount }, (_, batchIndex) => {
    const start = batchIndex * batchSize;
    const first = start + 1;
    const last = Math.min(start + batchSize, songs.length);
    const option = document.createElement('option');
    option.value = String(start);
    option.textContent = `Batch ${batchIndex + 1} (${first}–${last})`;
    return option;
  });
  select.replaceChildren(...options);
  select.value = '0';
}

function invalidateAiPromptState(message) {
  if (!aiPromptState) return false;
  aiPromptState = null;
  $('ai-years').value = '';
  $('ai-response').hidden = true;
  say(message);
  return true;
}

async function copyAiReleaseDatePrompt() {
  $('ai-response').hidden = false;
  say('');
  aiPromptStatus.textContent = '';
  const selectedTypes = aiPromptCardDataTypes();
  const promptYearOnly = yearOnly;
  const startIndex = Number($('ai-batch').value) || 0;
  const batchSize = aiPromptBatchSize();
  const songIndices = songs
    .slice(startIndex, startIndex + batchSize)
    .map((song, offset) => startIndex + offset);
  aiPromptState = { selectedTypes, yearOnly: promptYearOnly, songIndices };
  try {
    await navigator.clipboard.writeText(aiReleaseDatePrompt(selectedTypes, promptYearOnly, startIndex));
    const batchNumber = Math.floor(startIndex / batchSize) + 1;
    const batchCount = Math.ceil(songs.length / batchSize);
    aiPromptStatus.textContent = `Batch ${batchNumber} of ${batchCount} copied. Paste its JSON response below to merge the selected data.`;
  } catch {
    aiPromptStatus.textContent = 'Could not access the clipboard. Allow clipboard access and try again; the JSON response field is ready below.';
  }
}

async function importAiReleaseDates() {
  let records;
  try {
    const response = $('ai-years').value.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
    const parsed = JSON.parse(response);
    records = Array.isArray(parsed) ? parsed : parsed?.songs;
  } catch {
    say('Could not parse the response. Paste a JSON array from the AI prompt.');
    return;
  }
  if (!Array.isArray(records) || !records.length) {
    say('No card data records found. Paste a JSON array from the AI prompt.');
    return;
  }

  if (!aiPromptState) {
    say('Copy a batch prompt before importing its response.');
    return;
  }
  const selectedTypes = aiPromptState.selectedTypes;
  const promptYearOnly = aiPromptState?.yearOnly ?? yearOnly;
  const requestedFields = selectedTypes.flatMap(type => cardDataResponseFields(type, promptYearOnly));
  const requestedIndices = new Set(aiPromptState.songIndices);
  const seen = new Set();
  const updates = [];
  for (const record of records) {
    const index = Number(record?.id) - 1;
    const song = songs[index];
    const fieldsValid = requestedFields.every(field => {
      if (!Object.hasOwn(record || {}, field)) return false;
      const value = record[field];
      if (value === null) return true;
      if (field === 'year') return typeof value === 'string' && /^\d{4}$/.test(value);
      if (field === 'release_date') return typeof value === 'string' && /^(0[1-9]|1[0-2])\/\d{4}$/.test(value);
      const type = selectedTypes.find(item => cardDataResponseFields(item, promptYearOnly).includes(field));
      if (!type) return false;
      return type.validate(value);
    });
    if (!Number.isInteger(index) || !song || !requestedIndices.has(index) || seen.has(index) ||
        !validResearchSources(record?.sources, requestedFields) ||
        record?.name !== song.title || record?.artist !== song.artist || !fieldsValid) {
      say('Import stopped: each record must match a song in the copied batch by ID, name, and artist, and include its selected fields. Counts must be non-negative integers, chart positions positive integers, earnings non-negative numbers, and dates in the requested format (or null). No songs were changed.');
      return;
    }
    seen.add(index);
    updates.push({ song, record, selectedTypes });
  }

  let pendingValues = 0;
  updates.forEach(({ song, record, selectedTypes }) => {
    selectedTypes.forEach(type => {
      const fields = cardDataResponseFields(type, promptYearOnly);
      const values = fields.map(field => record[field]);
      if (type.id === 'release-date') {
        if (values[0] !== null) {
          song.releaseDate = values[0];
          song.dateEdited = true;
          pendingValues += 1;
        }
      } else if (values.some(value => value !== null)) {
        if (type.id === 'duration') song.durationMs = values[0] * 1000;
        if (type.id === 'shazam-tags') song.shazamTags = values[0];
        if (type.id === 'spotify-streams') song.spotifyStreams = values[0];
        if (type.id === 'units-sold') song.unitsSold = values[0];
        if (type.id === 'peak-chart') song.peakChartPosition = values[0];
        if (type.id === 'word-count') song.wordCount = values[0];
        if (type.id === 'earnings') song.estimatedEarningsUsd = values[0];
        pendingValues += 1;
      }
    });
    if (record.sources && typeof record.sources === 'object' && !Array.isArray(record.sources)) {
      song.dataSources = { ...(song.dataSources || {}), ...record.sources };
    }
  });
  const saved = await Promise.all(updates.map(({ song }) => saveCardChanges(song)));
  if (saved.some(success => !success)) return;
  const updatedValues = pendingValues;
  renderSongList();
  say(`Imported ${updatedValues} selected data value${updatedValues === 1 ? '' : 's'} across ${updates.length} song${updates.length === 1 ? '' : 's'}.`);
}

function dataPointValue(song, type) {
  if (type.id === 'release-date') return releaseYear(song.releaseDate) || 'Unknown';
  return type.format(song) || 'Unknown';
}

function sortedDataPointValues(values, type) {
  return [...values].sort((a, b) => {
    if (a === 'Unknown') return 1;
    if (b === 'Unknown') return -1;
    if (type.id === 'release-date') return Number(b) - Number(a);
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
}

function openDataFilters() {
  const filters = $('year-distribution');
  const toggle = $('toggle-year-filters');
  filters.hidden = false;
  toggle.setAttribute('aria-expanded', 'true');
  toggle.setAttribute('aria-label', 'Hide filters');
  toggle.title = 'Hide filters';
}

function applyDataFilter(type, value) {
  const currentValue = type === 'release-date' ? selectedYearFilter : selectedDataFilters[type];
  if (type === 'release-date') {
    selectedYearFilter = value === null || currentValue === value ? null : value;
  } else if (value === null) {
    delete selectedDataFilters[type];
  } else if (currentValue === value) {
    delete selectedDataFilters[type];
  } else {
    selectedDataFilters[type] = value;
  }
  openDataFilters();
  renderYearDistribution();
  renderSongRows();
}

function renderDistributionChart(container, type, title) {
  const allValues = new Set(songs.map(song => dataPointValue(song, type)));
  const counts = new Map();
  songs.filter(song => song.selected).forEach(song => {
    const value = dataPointValue(song, type);
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  const values = sortedDataPointValues([...allValues].filter(value => counts.has(value)), type);
  const maxCount = Math.max(1, ...values.map(value => counts.get(value)));
  const rows = values.map(value => {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'year-chart-row';
    row.setAttribute('aria-label', `Filter by ${title}: ${value}, ${counts.get(value)} selected`);

    const label = document.createElement('span');
    label.textContent = value;

    const track = document.createElement('span');
    track.className = 'year-chart-track';
    const bar = document.createElement('span');
    bar.className = 'year-chart-bar';
    bar.style.width = `${counts.get(value) / maxCount * 100}%`;
    track.append(bar);

    const count = document.createElement('span');
    count.className = 'year-chart-count';
    count.textContent = String(counts.get(value));
    row.append(label, track, count);
    row.addEventListener('click', () => applyDataFilter(type.id, value));
    return row;
  });
  container.replaceChildren(...rows);
  container.setAttribute('aria-label', values.length
    ? `Distribution of selected songs by ${title}: ${values.map(value => `${value}: ${counts.get(value)}`).join(', ')}`
    : `No selected songs to show in the ${title} distribution.`);
}

function makeDataFilter(typeId, value, label, count, active) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'year-filter';
  const valueLabel = document.createElement('span');
  valueLabel.textContent = label;
  const valueCount = document.createElement('span');
  valueCount.className = 'year-filter-count';
  valueCount.textContent = String(count);
  button.append(valueLabel, valueCount);
  button.setAttribute('aria-pressed', String(active));
  button.addEventListener('click', () => applyDataFilter(typeId, value));
  return button;
}

function renderDataFilters(selectedTypes) {
  const filters = $('year-distribution');
  const groups = selectedTypes.map(type => {
    const group = document.createElement('section');
    group.className = 'data-filter-group';
    const heading = document.createElement('h2');
    heading.textContent = typeof type.label === 'function' ? type.label(yearOnly) : type.label;
    const choices = document.createElement('div');
    choices.className = 'year-distribution';
    const values = sortedDataPointValues(
      new Set(songs.map(song => dataPointValue(song, type))),
      type
    );
    const counts = new Map();
    songs.filter(song => song.selected).forEach(song => {
      const value = dataPointValue(song, type);
      counts.set(value, (counts.get(value) || 0) + 1);
    });
    const activeValue = type.id === 'release-date' ? selectedYearFilter : selectedDataFilters[type.id];
    choices.append(makeDataFilter(
      type.id,
      null,
      type.id === 'release-date' ? 'All years' : 'All',
      songs.filter(song => song.selected).length,
      activeValue === null || activeValue === undefined
    ));
    values.forEach(value => choices.append(makeDataFilter(
      type.id,
      value,
      value,
      counts.get(value) || 0,
      activeValue === value
    )));
    group.append(heading, choices);
    return group;
  });
  filters.replaceChildren(...groups);
}

function renderYearDistribution() {
  const selectedTypes = selectedCardDataTypes();
  const filterTypes = [
    CARD_DATA_TYPES[0],
    ...selectedTypes.filter(type => type.id !== 'release-date')
  ];
  const selectedTypeIds = new Set(filterTypes.map(type => type.id));
  Object.keys(selectedDataFilters).forEach(typeId => {
    if (!selectedTypeIds.has(typeId)) delete selectedDataFilters[typeId];
  });

  const selector = $('distribution-type');
  const currentType = selectedTypes.some(type => type.id === distributionTypeId)
    ? distributionTypeId
    : selectedTypes[0].id;
  distributionTypeId = currentType;
  selector.replaceChildren(...selectedTypes.map(type => {
    const option = document.createElement('option');
    option.value = type.id;
    option.textContent = typeof type.label === 'function' ? type.label(yearOnly) : type.label;
    return option;
  }));
  selector.value = currentType;
  const distributionType = CARD_DATA_TYPES.find(type => type.id === currentType);
  renderDistributionChart(
    $('data-chart'),
    distributionType,
    typeof distributionType.label === 'function'
      ? distributionType.label(yearOnly).toLocaleLowerCase()
      : distributionType.label.toLocaleLowerCase()
  );
  renderDataFilters(filterTypes);
}

function visibleSongs() {
  const search = $('song-search').value.trim().toLocaleLowerCase();
  return songs.map((song, index) => ({ song, index }))
    .filter(({ song }) => {
      const year = releaseYear(song.releaseDate) || 'Unknown';
      const matchesYear = selectedYearFilter === null || year === selectedYearFilter;
      const matchesDataFilters = Object.entries(selectedDataFilters).every(([typeId, value]) => {
        const type = CARD_DATA_TYPES.find(item => item.id === typeId);
        return type && dataPointValue(song, type) === value;
      });
      const matchesSearch = !search ||
        `${song.title} ${song.artist}`.toLocaleLowerCase().includes(search);
      return matchesYear && matchesDataFilters && matchesSearch;
    });
}

function updateVisibleSelectionButton(visible) {
  const button = $('toggle-visible-selection');
  const allSelected = visible.length > 0 && visible.every(({ song }) => song.selected);
  button.textContent = allSelected ? 'Deselect all' : 'Select all';
  button.setAttribute('aria-label', `${allSelected ? 'Deselect' : 'Select'} all visible songs`);
  button.disabled = visible.length === 0;
}

function makeSongDataInput(value, label, placeholder, onChange, inputMode = 'text') {
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = inputMode;
  input.value = value;
  input.placeholder = placeholder;
  input.setAttribute('aria-label', label);
  input.addEventListener('change', () => {
    const row = input.closest('[data-role="song-row"]');
    const songIndex = Number(row?.dataset.songIndex);
    const wasVisible = Boolean(row?.isConnected);
    onChange(input.value.trim());
    renderYearDistribution();
    const hasActiveFilters = selectedYearFilter !== null ||
      Object.keys(selectedDataFilters).length > 0 ||
      Boolean($('song-search').value.trim());
    const remainsVisible = visibleSongs().some(({ index }) => index === songIndex);
    if (hasActiveFilters && wasVisible !== remainsVisible) {
      renderSongRows();
    } else {
      renderCardPreview();
    }
  });
  return input;
}

function makeSongDataEditor(type, song, index) {
  const label = typeof type.label === 'function' ? type.label(yearOnly) : type.label;
  const field = document.createElement('div');
  field.className = 'song-data-field';

  const icon = document.createElement('span');
  icon.className = 'song-data-field-icon material-symbols-sharp';
  icon.setAttribute('role', 'img');
  icon.setAttribute('aria-label', label);
  icon.textContent = CARD_DATA_SYMBOLS[type.id];
  field.append(icon);

  const invalidValue = expectation => {
    say(`Song ${index + 1} ${label} must be ${expectation}.`);
  };
  const clearableNumber = (value, onChange, expectation, decimal = false) => {
    const pattern = decimal ? /^\d+(?:\.\d+)?$/ : /^\d+$/;
    return makeSongDataInput(value == null ? '' : String(value), `Song ${index + 1} ${label}`, expectation, text => {
      if (!text) {
        onChange(null);
      } else if (pattern.test(text)) {
        onChange(Number(text));
      } else {
        invalidValue(decimal ? 'a non-negative number' : 'a non-negative whole number');
      }
    }, decimal ? 'decimal' : 'numeric');
  };

  if (type.id === 'release-date') {
    const date = makeSongDataInput(song.releaseDate, `Song ${index + 1} release date`, 'YYYY or MM/YYYY', value => {
      song.dateEdited = true;
      song.releaseDate = value;
    });
    date.classList.add('song-date');
    date.dataset.songIndex = String(index);
    date.addEventListener('input', () => {
      song.dateEdited = true;
      song.releaseDate = date.value.trim();
    });
    field.append(date);
  } else if (type.id === 'duration') {
    field.append(makeSongDataInput(formatDuration(song.durationMs), `Song ${index + 1} song length`, 'm:ss', value => {
      if (!value) {
        song.durationMs = null;
        return;
      }
      const match = value.match(/^(\d+):([0-5]\d)$/);
      if (!match) {
        invalidValue('a duration in m:ss format');
        return;
      }
      song.durationMs = (Number(match[1]) * 60 + Number(match[2])) * 1000;
    }));
  } else if (type.id === 'peak-chart') {
    field.append(clearableNumber(
      song.peakChartPosition,
      value => { song.peakChartPosition = value; },
      'Position',
      false
    ));
  } else {
    const property = {
      'shazam-tags': 'shazamTags',
      'spotify-streams': 'spotifyStreams',
      'units-sold': 'unitsSold',
      'word-count': 'wordCount',
      earnings: 'estimatedEarningsUsd'
    }[type.id];
    field.append(clearableNumber(
      song[property],
      value => { song[property] = value; },
      type.id === 'earnings' ? 'USD amount' : 'whole number',
      type.id === 'earnings'
    ));
  }
  return field;
}

function renderSongRows() {
  $('clear-song-search').hidden = !$('song-search').value;
  const visible = visibleSongs();
  const rows = visible.map(({ song, index }) => {
    const row = document.createElement('article');
    row.className = 'song-row';
    row.dataset.role = 'song-row';
    row.dataset.songIndex = String(index);

    const selected = document.createElement('input');
    selected.type = 'checkbox';
    selected.checked = song.selected;
    selected.setAttribute('aria-label', `Include ${song.title}`);
    selected.addEventListener('change', () => {
      song.selected = selected.checked;
      renderYearDistribution();
      updateVisibleSelectionButton(visibleSongs());
      renderCardPreview();
    });

    const details = document.createElement('div');
    details.className = 'song-fields';

    const title = makeSongDataInput(song.title, `Song ${index + 1} name`, '', value => {
      song.title = value;
    });
    title.addEventListener('input', () => { song.title = title.value; });

    const artist = makeSongDataInput(song.artist, `Song ${index + 1} artist`, '', value => {
      song.artist = value;
      song.artists = value.split(',').map(item => item.trim()).filter(Boolean);
      song.primaryArtist = song.artists[0] || '';
    });
    artist.addEventListener('input', () => {
      song.artist = artist.value;
      song.artists = artist.value.split(',').map(value => value.trim()).filter(Boolean);
      song.primaryArtist = song.artists[0] || '';
    });

    details.append(title, artist,
      ...selectedCardDataTypes().map(type => makeSongDataEditor(type, song, index)));
    const preview = document.createElement('button');
    preview.type = 'button';
    preview.className = 'song-preview-button';
    preview.dataset.role = 'song-preview';
    preview.dataset.songIndex = String(index);
    preview.setAttribute('aria-pressed', 'false');
    const previewIcon = document.createElement('span');
    previewIcon.className = 'material-symbols-sharp';
    previewIcon.setAttribute('aria-hidden', 'true');
    previewIcon.textContent = 'play_arrow';
    preview.append(previewIcon);
    const warmPreview = () => createSpotifyPreviewController(song, { front: true });
    preview.addEventListener('pointerenter', warmPreview);
    preview.addEventListener('focus', warmPreview);
    preview.addEventListener('click', () => toggleSongPreview(index));
    row.append(selected, details, preview);
    return row;
  });
  $('song-rows').replaceChildren(...rows);
  observePreviewRows();
  updatePreviewButtons();
  updateVisibleSelectionButton(visible);
  renderCardPreview();
}

async function loadCardDataFont(errorMessage = 'Material Symbols could not be loaded for card rendering.') {
  const iconFonts = await document.fonts.load(
    '300 16px "Material Symbols Sharp"',
    Object.values(CARD_DATA_SYMBOLS).join(' ')
  );
  if (!iconFonts.length) throw new Error(errorMessage);
}

let cardPreviewRenderId = 0;
async function renderCardPreview() {
  const scene = document.querySelector('[data-role="card-preview-scene"]');
  const song = songs.find(item => item.selected) || songs[0];
  const renderId = ++cardPreviewRenderId;
  if (!song) {
    scene.replaceChildren();
    return;
  }

  try {
    await loadCardDataFont();
    if (renderId !== cardPreviewRenderId) return;
    const pixelSize = Math.round(printLayout().cardSize * PDF_DPI / 25.4);
    const palette = pdfPalette();
    const iconColor = getComputedStyle(document.documentElement)
      .getPropertyValue('--card-stat-icon-color').trim();
    const front = document.createElement('canvas');
    front.className = 'card-preview-face card-preview-front';
    front.width = pixelSize;
    front.height = pixelSize;
    front.setAttribute('role', 'img');
    front.setAttribute(
      'aria-label',
      `${activePlaylistName ? `${activePlaylistName}: ` : ''}Front of ${song.title} by ${song.artist}`
    );
    drawPdfCard(front.getContext('2d', { alpha: false }), song, 0, 0, pixelSize, palette, iconColor);
    const back = document.createElement('canvas');
    back.className = 'card-preview-face card-preview-back';
    back.width = pixelSize;
    back.height = pixelSize;
    back.setAttribute('role', 'img');
    back.setAttribute('aria-label', `QR code for ${song.title} by ${song.artist}`);
    drawPdfQrCard(back.getContext('2d', { alpha: false }), song, 0, 0, pixelSize, palette);
    if (renderId !== cardPreviewRenderId) return;
    scene.replaceChildren(front, back);
  } catch (error) {
    console.error('Could not render the card preview.', error);
    say(`Error: ${error.message}`);
    status.hidden = false;
  }
}

function renderSongList() {
  renderYearDistribution();
  renderSongRows();
}

function initCardPreviewInteraction() {
  const preview = document.querySelector('[data-role="card-preview"]');
  const scene = document.querySelector('[data-role="card-preview-scene"]');
  let pointerId = null;
  let pointerStartX = 0;
  let keyboardAngle = 0;
  const setAngle = angle => scene.style.setProperty('--preview-angle', `${angle}deg`);
  const returnToFront = () => {
    pointerId = null;
    keyboardAngle = 0;
    preview.classList.remove('is-dragging');
    setAngle(0);
  };

  preview.addEventListener('pointerdown', event => {
    if (pointerId !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerId = event.pointerId;
    pointerStartX = event.clientX;
    preview.classList.add('is-dragging');
    preview.setPointerCapture(pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (event.pointerId !== pointerId) return;
    const degreesPerPixel = 200 / Math.max(preview.clientWidth, 1);
    setAngle((event.clientX - pointerStartX) * degreesPerPixel);
  });
  preview.addEventListener('pointerup', event => {
    if (event.pointerId === pointerId) returnToFront();
  });
  preview.addEventListener('pointercancel', event => {
    if (event.pointerId === pointerId) returnToFront();
  });
  preview.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    preview.classList.add('is-dragging');
    keyboardAngle += event.key === 'ArrowRight' ? 30 : -30;
    setAngle(keyboardAngle);
  });
  preview.addEventListener('keyup', event => {
    if (['ArrowLeft', 'ArrowRight'].includes(event.key)) returnToFront();
  });
  preview.addEventListener('blur', returnToFront);
}
initCardPreviewInteraction();

function musicBrainzCacheKey(song) {
  return `chrono:musicbrainz:${encodeURIComponent(`${song.isrc}|${song.title}|${song.primaryArtist}`.toLocaleLowerCase())}`;
}

function cachedMusicBrainzDate(song) {
  try {
    return localStorage.getItem(musicBrainzCacheKey(song));
  } catch {
    return null;
  }
}

function cacheMusicBrainzDate(song, date) {
  try {
    localStorage.setItem(musicBrainzCacheKey(song), date || '');
  } catch {}
}

function normalizeText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

async function findMusicBrainzDate(song) {
  const query = song.isrc
    ? `isrc:${song.isrc}`
    : `recording:"${song.title.replace(/([\\"])/g, '\\$1')}" AND artist:"${song.primaryArtist.replace(/([\\"])/g, '\\$1')}"`;
  const url = new URL('https://musicbrainz.org/ws/2/recording/');
  url.search = new URLSearchParams({ query, fmt: 'json', limit: '25' });
  const response = await fetch(url);
  if (!response.ok) return null;
  const data = await response.json();
  const title = normalizeText(song.title);
  const artist = normalizeText(song.primaryArtist);
  const dates = (data.recordings || []).filter(recording => {
    const credit = (recording['artist-credit'] || [])
      .map(item => normalizeText(item.name || item.artist?.name || ''));
    const disambiguation = normalizeText(recording.disambiguation);
    return normalizeText(recording.title) === title &&
      credit.includes(artist) &&
      !/(live|demo|cover|karaoke|instrumental|remix)/.test(disambiguation) &&
      /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(recording['first-release-date'] || '');
  });
  return dates.map(recording => recording['first-release-date']).sort()[0] || '';
}

async function enrichOriginalReleaseDates({ revision, songs: playlistSongs, playlistName, sessionId }) {
  let updated = 0;
  let checked = 0;
  let unavailable = 0;
  let saveFailed = false;
  for (const [index, song] of playlistSongs.entries()) {
    if (revision !== playlistLoadRevision) return;
    if (!song.primaryArtist || !song.title) continue;
    const originalDate = song.releaseDate;
    let date = cachedMusicBrainzDate(song);
    if (date === null) {
      const wait = Math.max(0, 1100 - (Date.now() - musicBrainzLastRequest));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      if (revision !== playlistLoadRevision) return;
      musicBrainzLastRequest = Date.now();
      try {
        date = await findMusicBrainzDate(song);
      } catch {
        date = null;
      }
      if (revision !== playlistLoadRevision) return;
      if (date !== null) cacheMusicBrainzDate(song, date);
    }
    if (date === null) unavailable += 1;
    checked += 1;
    if (date && !song.dateEdited && song.releaseDate === originalDate) {
      song.releaseDate = formatReleaseDate(date);
      if (playlistName !== activePlaylistName || sessionId !== activeSessionId) return;
      const saved = await saveCardChanges(song);
      if (revision !== playlistLoadRevision) return;
      if (saved) updated += 1;
      else saveFailed = true;
      const dateInput = $('song-rows').querySelector(`[data-song-index="${index}"]`);
      if (dateInput) dateInput.value = song.releaseDate;
      renderYearDistribution();
      if (!$('song-rows').contains(document.activeElement)) renderSongRows();
    }
    if (checked % 5 === 0 || index === playlistSongs.length - 1) {
      say(`Checking original release dates… ${checked}/${playlistSongs.length}`);
    }
  }
  if (saveFailed) {
    return;
  }
  if (updated && unavailable) {
    say(`Updated ${updated} original release ${updated === 1 ? 'date' : 'dates'} with MusicBrainz metadata; ${unavailable} lookup${unavailable === 1 ? '' : 's'} unavailable.`);
  } else if (updated) {
    say(`Updated ${updated} original release ${updated === 1 ? 'date' : 'dates'} with MusicBrainz metadata.`);
  } else if (unavailable) {
    say(`MusicBrainz was unavailable for ${unavailable} lookup${unavailable === 1 ? '' : 's'}; Spotify album dates remain as fallback.`);
  } else {
    say('No exact MusicBrainz matches found; Spotify dates are used as fallback.');
  }
  if (revision !== playlistLoadRevision) return;
  if (!$('song-rows').contains(document.activeElement)) renderSongRows();
  savePlaylistState();
}

function makeQr(song) {
  const qr = document.createElement('div');
  qr.className = 'card-qr';
  const code = qrcode(0, 'M');
  code.addData(song.url);
  code.make();
  qr.innerHTML = code.createSvgTag({ scalable: true, margin: 0 });
  qr.querySelector('svg').setAttribute('shape-rendering', 'crispEdges');
  return qr;
}

function makeWordmark() {
  const wordmark = document.createElement('div');
  wordmark.className = 'card-wordmark';
  wordmark.textContent = 'CHRONO';
  return wordmark;
}

function styleSongCard(card, song) {
  const cardColor = normalizedCardColor(song.cardColor);
  const colorIndex = CARD_COLORS.findIndex(item => item.value === cardColor);
  card.dataset.cardColor = colorIndex < 0 ? 'custom' : String(colorIndex);
  card.dataset.cardMode = monochrome ? 'monochrome' : 'color';
  if (monochrome || card.classList.contains('qr-only') || card.classList.contains('qr-back')) {
    card.style.removeProperty('--card-background');
  } else {
    card.style.setProperty('--card-background', cardColor);
  }
}

function makeQrCard(song, className = '') {
  const card = document.createElement('article');
  card.className = `card ${className}`.trim();
  styleSongCard(card, song);
  card.append(makeWordmark(), makeQr(song));
  return card;
}

function makeCard(song) {
  const card = document.createElement('article');
  card.className = 'card';
  styleSongCard(card, song);

  const playlistTitle = document.createElement('div');
  playlistTitle.className = 'card-playlist-title';
  playlistTitle.textContent = activePlaylistName;

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = song.title;

  const middle = document.createElement('div');
  middle.className = 'card-middle';

  const artist = document.createElement('div');
  artist.className = 'card-artist';
  artist.textContent = singleArtist ? song.primaryArtist : song.artist;
  middle.append(title, artist);

  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const divider = document.createElement('div');
  divider.className = 'card-divider';
  divider.setAttribute('aria-hidden', 'true');

  const stats = document.createElement('div');
  stats.className = 'card-stats';
  const entries = cardDataEntries(song);
  stats.dataset.count = String(entries.length);
  entries.forEach(({ id, label, value }) => {
    const stat = document.createElement('div');
    stat.className = 'card-stat';
    const statValue = document.createElement('span');
    statValue.className = 'card-stat-value';
    statValue.textContent = value;
    if (entries.length > 1) stat.append(makeCardDataIcon(id, label));
    stat.append(statValue);
    stats.append(stat);
  });

  footer.append(divider, stats);
  card.append(playlistTitle, middle, footer);
  return card;
}

async function render(allSongs, playlist) {
  const revision = ++playlistLoadRevision;
  const nextSongs = allSongs
    .filter(song => song?.type === 'track' && !song.is_local && /^[A-Za-z0-9]+$/.test(song.id || ''))
    .map(song => {
      const artists = (song.artists || []).map(item => item.name).filter(Boolean);
      return {
        spotifyId: song.id,
        url: '',
        title: song.name || '',
        artists,
        artist: artists.join(', '),
        primaryArtist: artists[0] || '',
        isrc: song.external_ids?.isrc || '',
        durationMs: song.duration_ms,
        releaseDate: formatReleaseDate(song.album?.release_date),
        dateEdited: false,
        shazamTags: null,
        spotifyStreams: null,
        unitsSold: null,
        peakChartPosition: null,
        wordCount: null,
        estimatedEarningsUsd: null,
        cardColor: '',
        showSingleArtist: singleArtist,
        isBlackAndWhite: monochrome,
        sessionId: null,
        playlist: playlist.name,
        selected: true
      };
    });
  if (!nextSongs.length) {
    $('generate').disabled = false;
    say('No playable tracks found.');
    return;
  }
  const previousPlaylist = {
    id: activePlaylistId,
    sessionId: activeSessionId,
    name: activePlaylistName,
    url: activePlaylistUrl
  };
  activePlaylistId = playlist.id;
  activePlaylistName = playlist.name;
  activePlaylistUrl = playlist.url;
  try {
    await persistImportedSongs(nextSongs, playlist);
  } catch (error) {
    activePlaylistId = previousPlaylist.id;
    activeSessionId = previousPlaylist.sessionId;
    activePlaylistName = previousPlaylist.name;
    activePlaylistUrl = previousPlaylist.url;
    throw error;
  }
  songs = nextSongs;
  aiPromptState = null;
  $('ai-response').hidden = true;
  $('ai-years').value = '';
  renderAiPromptBatches();
  showSongList();
  savePlaylistState();
  say('Checking original release dates…');
  enrichOriginalReleaseDates({
    revision,
    songs,
    playlistName: activePlaylistName,
    sessionId: activeSessionId
  });
}

function updatePlaylistTitle() {
  const playlistTitle = document.querySelector('[data-role="playlist-title"]');
  playlistTitle.textContent = activePlaylistName;
  playlistTitle.hidden = !activePlaylistName;
}

function showSongList() {
  selectedYearFilter = null;
  selectedDataFilters = {};
  distributionTypeId = 'release-date';
  renderSongList();
  loadSpotifyIframeApi();
  form.hidden = true;
  updatePlaylistTitle();
  $('generate').disabled = false;
  $('download').disabled = false;
  status.hidden = false;
  $('song-list').hidden = false;
  document.querySelector('main').dataset.view = 'list';
}

function savePlaylistState() {
  if (!songs.length) return;
  const savedState = {
    version: 1,
    playlistId: activePlaylistId,
    sessionId: activeSessionId,
    playlistName: activePlaylistName,
    playlistUrl: activePlaylistUrl,
    songs,
    settings: {
      monochrome,
      duplex,
      singleArtist,
      cardSpacing,
      yearOnly,
      selectedYearFilter,
      selectedDataFilters,
      distributionTypeId,
      songSearch: $('song-search').value,
      cardDataTypes: selectedCardDataTypes().map(type => type.id),
      aiBatchSize: $('ai-batch-size').value,
      aiBatch: $('ai-batch').value,
      aiResponse: $('ai-years').value,
      aiResponseVisible: !$('ai-response').hidden,
      aiPromptState: aiPromptState && {
        selectedTypeIds: aiPromptState.selectedTypes.map(type => type.id),
        yearOnly: aiPromptState.yearOnly,
        songIndices: aiPromptState.songIndices
      }
    }
  };
  try {
    if (!activePlaylistId) {
      localStorage.setItem(PLAYLIST_STORAGE_KEY, JSON.stringify(savedState));
      return;
    }
    const library = readPlaylistLibrary();
    const playlist = {
      id: activePlaylistId,
      name: activePlaylistName,
      state: savedState
    };
    const playlists = library.playlists.filter(item => item.id !== activePlaylistId);
    playlists.push(playlist);
    localStorage.setItem(PLAYLIST_LIBRARY_KEY, JSON.stringify({ version: 1, playlists }));
    localStorage.removeItem(PLAYLIST_STORAGE_KEY);
  } catch (error) {
    console.error('Could not save the playlist state.', error);
    say('Could not save this playlist in this browser. Check available storage and try again.');
  }
}

function readPlaylistLibrary() {
  const stored = localStorage.getItem(PLAYLIST_LIBRARY_KEY);
  if (!stored) return { version: 1, playlists: [] };
  const library = JSON.parse(stored);
  if (library?.version !== 1 || !Array.isArray(library.playlists) ||
      !library.playlists.every(playlist =>
        playlist && typeof playlist.id === 'string' &&
        typeof playlist.name === 'string' && playlist.state &&
        typeof playlist.state === 'object')) {
    throw new Error('The saved playlist library has an invalid format.');
  }
  return library;
}

async function restorePlaylistState(savedState) {
  playlistLoadRevision += 1;
  if (!savedState) return false;
  const validSong = song => song && typeof song.url === 'string' &&
    typeof song.title === 'string' && typeof song.artist === 'string' &&
    typeof song.primaryArtist === 'string' && typeof song.releaseDate === 'string' &&
    typeof song.dateEdited === 'boolean' && typeof song.selected === 'boolean';
  if (savedState?.version !== 1 || !Array.isArray(savedState.songs) ||
      !savedState.songs.length || !savedState.songs.every(validSong)) {
    console.error('The saved playlist state has an invalid format.');
    say('The saved playlist could not be restored. Load the playlist again.');
    return false;
  }

  const settings = savedState.settings || {};
  activePlaylistId = typeof savedState.playlistId === 'string' ? savedState.playlistId : null;
  activePlaylistName = typeof savedState.playlistName === 'string' ? savedState.playlistName : '';
  activePlaylistUrl = typeof savedState.playlistUrl === 'string' ? savedState.playlistUrl : '';
  songs = savedState.songs.map(({ peakChartName, ...song }) => song);
  monochrome = settings.monochrome === true;
  duplex = settings.duplex === true;
  singleArtist = settings.singleArtist === true;
  cardSpacing = settings.cardSpacing === true;
  yearOnly = settings.yearOnly !== false;
  selectedYearFilter = typeof settings.selectedYearFilter === 'string'
    ? settings.selectedYearFilter
    : null;
  selectedDataFilters = settings.selectedDataFilters &&
    typeof settings.selectedDataFilters === 'object' &&
    !Array.isArray(settings.selectedDataFilters)
    ? Object.fromEntries(Object.entries(settings.selectedDataFilters)
      .filter(([typeId, value]) =>
        CARD_DATA_TYPES.some(type => type.id === typeId) && typeof value === 'string'))
    : {};
  distributionTypeId = typeof settings.distributionTypeId === 'string'
    ? settings.distributionTypeId
    : 'release-date';
  document.querySelector('main').dataset.color = monochrome ? 'monochrome' : 'color';
  $('color-mode').setAttribute('aria-pressed', String(monochrome));
  $('duplex-mode').setAttribute('aria-pressed', String(duplex));
  $('artist-mode').setAttribute('aria-pressed', String(singleArtist));
  $('spacing-mode').setAttribute('aria-pressed', String(cardSpacing));
  $('year-only-mode').setAttribute('aria-pressed', String(yearOnly));
  $('year-only-mode').textContent = yearOnly ? 'Year' : 'Month';
  const dateLabel = yearOnly ? 'Show year only on cards' : 'Show month and year on cards';
  $('year-only-mode').setAttribute('aria-label', dateLabel);
  $('year-only-mode').title = dateLabel;
  const selectedTypeIds = Array.isArray(settings.cardDataTypes) ? settings.cardDataTypes : ['release-date'];
  document.querySelectorAll('[data-card-data]').forEach(input => {
    input.checked = selectedTypeIds.includes(input.value);
  });
  if (!selectedCardDataTypes().length) {
    document.querySelector('[data-card-data][value="release-date"]').checked = true;
  }
  $('song-search').value = typeof settings.songSearch === 'string' ? settings.songSearch : '';
  $('ai-years').value = typeof settings.aiResponse === 'string' ? settings.aiResponse : '';
  const batchSize = ['all', '5', '10', '20', '50'].includes(settings.aiBatchSize)
    ? settings.aiBatchSize
    : 'all';
  $('ai-batch-size').value = batchSize;
  renderAiPromptBatches();
  if ([...$('ai-batch').options].some(option => option.value === settings.aiBatch)) {
    $('ai-batch').value = settings.aiBatch;
  }
  const prompt = settings.aiPromptState;
  if (prompt && Array.isArray(prompt.selectedTypeIds) && Array.isArray(prompt.songIndices) &&
      prompt.songIndices.every(index => Number.isInteger(index) && index >= 0 && index < songs.length)) {
    aiPromptState = {
      selectedTypes: CARD_DATA_TYPES.filter(type => prompt.selectedTypeIds.includes(type.id)),
      yearOnly: prompt.yearOnly !== false,
      songIndices: prompt.songIndices
    };
  } else {
    aiPromptState = null;
  }
  $('ai-response').hidden = settings.aiResponseVisible !== true;
  const playlistKey = activePlaylistId || activePlaylistName.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-');
  songs.forEach((song, index) => {
    song.spotifyId ||= song.url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9]+)/)?.[1] || '';
    song.artists = Array.isArray(song.artists)
      ? song.artists.filter(artist => typeof artist === 'string')
      : song.artist.split(',').map(artist => artist.trim()).filter(Boolean);
    song.cardColor ||= CARD_COLORS[index % CARD_COLORS.length].value;
    song.showSingleArtist = song.showSingleArtist === true || (!Object.hasOwn(song, 'showSingleArtist') && singleArtist);
    song.isBlackAndWhite = song.isBlackAndWhite === true || (!Object.hasOwn(song, 'isBlackAndWhite') && monochrome);
  });
  const savedSessionId = typeof savedState.sessionId === 'string' && savedState.sessionId ? savedState.sessionId : null;
  activeSessionId = savedSessionId || (playlistKey ? playlistSessionId(playlistKey) : crypto.randomUUID());
  if (activeSessionId && playlistKey) {
    try {
      if (!localStorage.getItem(`chrono_session_${playlistKey}`)) {
        localStorage.setItem(`chrono_session_${playlistKey}`, activeSessionId);
      }
    } catch {}
  }
  const unpersistedSongs = songs.filter(song => (!song.id || !song.sessionId) && song.spotifyId);
  if (unpersistedSongs.length && window.chronoSupabase && playlistKey) {
    try {
      await persistImportedSongs(unpersistedSongs, { id: playlistKey, name: activePlaylistName, sessionId: activeSessionId });
    } catch (error) {
      console.error('Could not sync saved playlist with Supabase.', error);
    }
  }
  form.hidden = true;
  updatePlaylistTitle();
  $('generate').disabled = false;
  $('download').disabled = false;
  $('status').hidden = false;
  $('song-list').hidden = false;
  $('output').hidden = true;
  document.querySelector('main').dataset.view = 'list';
  renderSongList();
  loadSpotifyIframeApi();
  savePlaylistState();
  return true;
}

function printLayout() {
  const margin = cardSpacing ? 3 : 0;
  const gap = cardSpacing ? 16 * 25.4 / 96 + 2 : 0;
  const cardSize = (210 - 2 * margin - 3 * gap) / 4;
  const rowsPerPage = Math.floor((297 - 2 * margin + gap) / (cardSize + gap));
  const cardsPerRow = 4;
  const slotsPerPage = rowsPerPage * cardsPerRow;
  const songsPerPage = duplex ? slotsPerPage : rowsPerPage * 2;
  return { margin, gap, cardSize, rowsPerPage, cardsPerRow, slotsPerPage, songsPerPage };
}

function pdfCardColors(song, palette) {
  if (monochrome) {
    return { background: palette.printBackground, foreground: palette.printForeground };
  }
  const cardColor = normalizedCardColor(song.cardColor);
  const knownColor = CARD_COLORS.find(item => item.value === cardColor);
  return {
    background: cardColor,
    foreground: knownColor?.foreground || palette.printForeground
  };
}

function drawPdfCard(context, song, x, y, size, palette, iconColor) {
  const colors = pdfCardColors(song, palette);
  window.chronoCardRenderer.drawFront(context, {
    song,
    x,
    y,
    size,
    palette,
    iconColor,
    colors,
    playlistName: activePlaylistName,
    entries: cardDataEntries(song),
    artist: singleArtist ? song.primaryArtist : song.artist,
    monochrome
  });
}

function drawPdfQrCard(context, song, x, y, size, palette) {
  const foreground = palette.printForeground;
  window.chronoCardRenderer.drawBackBase(context, { x, y, size, palette });

  const code = qrcode(0, 'M');
  code.addData(song.url);
  code.make();
  const modules = code.getModuleCount();
  const qrSize = size * 0.43;
  const qrX = x + (size - qrSize) / 2;
  const qrY = y + (size - qrSize) / 2;
  const moduleSize = qrSize / modules;
  const moduleOverlap = 0.5;
  context.fillStyle = foreground;
  for (let row = 0; row < modules; row += 1) {
    for (let column = 0; column < modules; column += 1) {
      if (code.isDark(row, column)) {
        context.fillRect(
          qrX + column * moduleSize - moduleOverlap,
          qrY + row * moduleSize - moduleOverlap,
          moduleSize + moduleOverlap * 2,
          moduleSize + moduleOverlap * 2
        );
      }
    }
  }
}

function pdfPalette() {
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

async function compressPdfPage(canvas) {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('PDF download is not supported by this browser version. Update Safari and try again.');
  }
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const rowLength = width * 3;
  const rgb = new Uint8Array((rowLength + 1) * height);
  for (let row = 0; row < height; row += 1) {
    const outputOffset = row * (rowLength + 1);
    const inputOffset = row * width * 4;
    rgb[outputOffset] = 0;
    for (let column = 0; column < width; column += 1) {
      const input = inputOffset + column * 4;
      const output = outputOffset + 1 + column * 3;
      rgb[output] = rgba[input];
      rgb[output + 1] = rgba[input + 1];
      rgb[output + 2] = rgba[input + 2];
    }
  }
  const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function assemblePdf(images, width, height) {
  const pageWidth = (210 * 72 / 25.4).toFixed(3);
  const pageHeight = (297 * 72 / 25.4).toFixed(3);
  const objectCount = 2 + images.length * 3;
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const append = value => {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  };

  append('%PDF-1.5\n');
  offsets[1] = length;
  append('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = length;
  const kids = images.map((_, index) => `${3 + index * 3} 0 R`).join(' ');
  append(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${images.length} >>\nendobj\n`);

  images.forEach((image, index) => {
    const pageObject = 3 + index * 3;
    const contentObject = pageObject + 1;
    const imageObject = pageObject + 2;
    offsets[pageObject] = length;
    append(`${pageObject} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>\nendobj\n`);
    const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ`;
    offsets[contentObject] = length;
    append(`${contentObject} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    offsets[imageObject] = length;
    append(`${imageObject} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width} >> /Length ${image.length} >>\nstream\n`);
    append(image);
    append('\nendstream\nendobj\n');
  });

  const xrefOffset = length;
  append(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let index = 1; index <= objectCount; index += 1) {
    append(`${String(offsets[index]).padStart(10, '0')} 00000 n \n`);
  }
  append(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return new Blob(chunks, { type: 'application/pdf' });
}

async function createCardsPdf(selectedSongs) {
  await loadCardDataFont('Material Symbols could not be loaded for card export.');
  const layout = printLayout();
  const { margin, gap, cardSize, cardsPerRow, songsPerPage } = layout;
  const width = Math.round(210 * PDF_DPI / 25.4);
  const height = Math.round(297 * PDF_DPI / 25.4);
  const scale = PDF_DPI / 25.4;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const palette = pdfPalette();
  const iconColor = getComputedStyle(document.documentElement)
    .getPropertyValue('--card-stat-icon-color').trim();
  const images = [];

  for (let start = 0; start < selectedSongs.length; start += songsPerPage) {
    const batch = selectedSongs.slice(start, start + songsPerPage);
    context.fillStyle = palette.printBackground;
    context.fillRect(0, 0, width, height);
    if (duplex) {
      batch.forEach((song, index) => {
        const row = Math.floor(index / cardsPerRow);
        const column = index % cardsPerRow;
        const x = (margin + column * (cardSize + gap)) * scale;
        const y = (margin + row * (cardSize + gap)) * scale;
        drawPdfCard(context, song, x, y, cardSize * scale, palette, iconColor);
      });
    } else {
      batch.forEach((song, index) => {
        const row = Math.floor(index / 2);
        const pairColumn = (index % 2) * 2;
        const y = (margin + row * (cardSize + gap)) * scale;
        drawPdfCard(context, song, (margin + pairColumn * (cardSize + gap)) * scale, y, cardSize * scale, palette, iconColor);
        drawPdfQrCard(context, song, (margin + (pairColumn + 1) * (cardSize + gap)) * scale, y, cardSize * scale, palette);
      });
    }
    images.push(await compressPdfPage(canvas));

    if (duplex) {
      context.fillStyle = palette.printBackground;
      context.fillRect(0, 0, width, height);
      for (let rowStart = 0; rowStart < batch.length; rowStart += cardsPerRow) {
        const row = batch.slice(rowStart, rowStart + cardsPerRow);
        for (let column = cardsPerRow - 1; column >= 0; column -= 1) {
          const song = row[column];
          if (!song) continue;
          const rowIndex = Math.floor(rowStart / cardsPerRow);
          const x = (margin + (cardsPerRow - 1 - column) * (cardSize + gap)) * scale;
          const y = (margin + rowIndex * (cardSize + gap)) * scale;
          drawPdfQrCard(context, song, x, y, cardSize * scale, palette);
        }
      }
      images.push(await compressPdfPage(canvas));
    }
  }
  return assemblePdf(images, width, height);
}

async function shareOrDownloadPdf(pdf) {
  const file = new File([pdf], 'chrono-cards.pdf', { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({ files: [file], title: 'Chrono cards' });
      return;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      if (error.name !== 'NotAllowedError') throw error;
    }
  }
  const url = URL.createObjectURL(pdf);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function buildPrintPages() {
  const selectedSongs = songs.filter(song => song.selected);
  if (!selectedSongs.length) {
    say('Select at least one song to download.');
    status.hidden = false;
    return false;
  }

  const { margin, gap, cardSize, rowsPerPage, cardsPerRow, songsPerPage } = printLayout();
  const pages = [];
  for (let start = 0; start < selectedSongs.length; start += songsPerPage) {
    const batch = selectedSongs.slice(start, start + songsPerPage);
    const front = document.createElement('section');
    front.className = 'card-page';
    front.setAttribute('aria-label', 'Printable song cards');
    if (duplex) {
      batch.forEach(song => front.append(makeCard(song)));
    } else {
      batch.forEach(song => {
        front.append(makeCard(song), makeQrCard(song, 'qr-only'));
      });
    }
    pages.push(front);

    if (duplex) {
      const back = document.createElement('section');
      back.className = 'card-page back-page';
      back.setAttribute('aria-label', 'QR code backs');
      for (let rowStart = 0; rowStart < batch.length; rowStart += cardsPerRow) {
        const row = batch.slice(rowStart, rowStart + cardsPerRow);
        for (let column = cardsPerRow - 1; column >= 0; column -= 1) {
          const song = row[column];
          if (song) back.append(makeQrCard(song, 'qr-back'));
          else {
            const placeholder = document.createElement('article');
            placeholder.className = 'card card-placeholder';
            placeholder.setAttribute('aria-hidden', 'true');
            back.append(placeholder);
          }
        }
      }
      pages.push(back);
    }
  }

  const cards = $('cards');
  cards.style.setProperty('--print-margin', `${margin}mm`);
  cards.style.setProperty('--grid-gap', cardSpacing ? 'calc(16px + 2mm)' : '0mm');
  cards.style.setProperty('--card-size', `${cardSize}mm`);
  cards.style.setProperty('--rows-per-page', rowsPerPage);
  cards.replaceChildren(...pages);
  $('output').hidden = false;
  return true;
}

async function finishLogin() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return false;
  const verifier = sessionStorage.verifier;
  const expectedState = sessionStorage.state;
  try {
    history.replaceState(null, '', REDIRECT);
    if (params.has('error') || params.get('state') !== expectedState) {
      throw new Error('Spotify sign-in was cancelled or could not be verified.');
    }
    const response = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.get('code'),
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
        code_verifier: verifier
      })
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) throw new Error(data?.error_description || 'Spotify sign-in failed.');
    if (!data || typeof data.access_token !== 'string' || !Number.isFinite(data.expires_in)) {
      throw new Error('Spotify sign-in returned an invalid response.');
    }
    sessionStorage.token = data.access_token;
    sessionStorage.expires = Date.now() + data.expires_in * 1000;
    const savedUrl = sessionStorage.playlistUrl;
    if (savedUrl) {
      $('playlist-url').value = savedUrl;
      await create();
    }
    return true;
  } finally {
    sessionStorage.removeItem('verifier');
    sessionStorage.removeItem('state');
  }
}

async function restoreRequestedPlaylist() {
  const playlistId = new URLSearchParams(location.search).get('playlist');
  if (!playlistId) return false;
  const playlist = readPlaylistLibrary().playlists.find(item => item.id === playlistId);
  if (!playlist) {
    say('This saved playlist could not be found in this browser.');
    return false;
  }
  const restored = await restorePlaylistState(playlist.state);
  if (!restored) return false;
  activePlaylistId = playlist.id;
  activePlaylistName = playlist.name;
  activePlaylistUrl = playlist.state.playlistUrl || '';
  return true;
}

function readLegacyPlaylistState() {
  try {
    const stored = localStorage.getItem(PLAYLIST_STORAGE_KEY);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  create().catch(error => {
    $('generate').disabled = false;
    say(error.message);
  });
});
$('color-mode').addEventListener('click', event => {
  monochrome = !monochrome;
  event.currentTarget.setAttribute('aria-pressed', String(monochrome));
  document.querySelector('main').dataset.color = monochrome ? 'monochrome' : 'color';
  songs.forEach(song => { song.isBlackAndWhite = monochrome; });
  songs.forEach(song => { void saveCardChanges(song); });
  renderSongRows();
  renderCardPreview();
});
$('duplex-mode').addEventListener('click', event => {
  duplex = !duplex;
  event.currentTarget.setAttribute('aria-pressed', String(duplex));
  renderCardPreview();
});
$('artist-mode').addEventListener('click', event => {
  singleArtist = !singleArtist;
  event.currentTarget.setAttribute('aria-pressed', String(singleArtist));
  songs.forEach(song => { song.showSingleArtist = singleArtist; });
  songs.forEach(song => { void saveCardChanges(song); });
  renderSongRows();
  renderCardPreview();
});
$('spacing-mode').addEventListener('click', event => {
  cardSpacing = !cardSpacing;
  event.currentTarget.setAttribute('aria-pressed', String(cardSpacing));
  renderCardPreview();
});
$('year-only-mode').addEventListener('click', event => {
  yearOnly = !yearOnly;
  invalidateAiPromptState('Date format changed. Copy a new batch prompt before importing.');
  event.currentTarget.setAttribute('aria-pressed', String(yearOnly));
  event.currentTarget.textContent = yearOnly ? 'Year' : 'Month';
  const label = yearOnly ? 'Show year only on cards' : 'Show month and year on cards';
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
  renderYearDistribution();
  renderCardPreview();
});
$('distribution-type').addEventListener('change', event => {
  distributionTypeId = event.currentTarget.value;
  renderYearDistribution();
  savePlaylistState();
});
$('copy-ai-prompt').addEventListener('click', copyAiReleaseDatePrompt);
$('import-ai-years').addEventListener('click', () => {
  importAiReleaseDates().catch(error => {
    console.error('Could not import card data.', error);
    say(`Error: ${error.message}`);
  });
});
$('ai-batch').addEventListener('change', () => {
  invalidateAiPromptState('Batch changed. Copy its prompt before importing data.');
});
$('ai-batch-size').addEventListener('change', () => {
  invalidateAiPromptState('Batch size changed. Copy a new batch prompt before importing.');
  renderAiPromptBatches();
});
$('toggle-visible-selection').addEventListener('click', () => {
  const visible = visibleSongs();
  const shouldSelect = visible.some(({ song }) => !song.selected);
  visible.forEach(({ song }) => { song.selected = shouldSelect; });
  renderSongList();
});
$('toggle-year-filters').addEventListener('click', event => {
  const filters = $('year-distribution');
  filters.hidden = !filters.hidden;
  const expanded = !filters.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(expanded));
  const label = `${expanded ? 'Hide' : 'Show'} filters`;
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
});
$('download').addEventListener('click', async () => {
  const selectedSongs = songs.filter(song => song.selected);
  if (!selectedSongs.length) {
    say('Select at least one song to download.');
    status.hidden = false;
    return;
  }
  $('download').disabled = true;
  try {
    if (!selectedSongs.every(song => song.id && song.url)) {
      const playlistKey = activePlaylistId ||
        activePlaylistName.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-') ||
        crypto.randomUUID();
      await persistImportedSongs(selectedSongs, {
        id: playlistKey,
        name: activePlaylistName,
        sessionId: activeSessionId
      });
      savePlaylistState();
    }
    if (!selectedSongs.every(song => song.id && song.url)) {
      throw new Error('Some selected songs could not be saved for download.');
    }
    await shareOrDownloadPdf(await createCardsPdf(selectedSongs));
  } catch (error) {
    if (error.name === 'AbortError') return;
    console.error(error);
    say(`Error: ${error.message}`);
    status.hidden = false;
  } finally {
    $('download').disabled = false;
  }
});
$('song-search').addEventListener('input', renderSongRows);
$('clear-song-search').addEventListener('click', () => {
  $('song-search').value = '';
  renderSongRows();
  $('song-search').focus();
});
document.querySelectorAll('[data-card-data]').forEach(input => {
  input.addEventListener('change', () => {
    if (!selectedCardDataTypes().length) {
      input.checked = true;
      say('Select at least one datapoint to show on card fronts.');
      return;
    }
    const invalidated = invalidateAiPromptState('Selected datapoints changed. Copy a new batch prompt before importing.');
    if (!invalidated) say('');
    renderYearDistribution();
    renderSongRows();
  });
});
document.addEventListener('input', event => {
  if (event.target.closest('#song-rows')) renderCardPreview();
  savePlaylistState();
});
document.addEventListener('change', event => {
  const row = event.target.closest('[data-role="song-row"]');
  if (!row || row.firstElementChild === event.target) return;
  const song = songs[Number(row.dataset.songIndex)];
  if (song) queueMicrotask(() => { void saveCardChanges(song); });
}, true);
document.addEventListener('change', event => {
  if (event.target.closest('#song-rows')) renderCardPreview();
  savePlaylistState();
});
document.addEventListener('click', savePlaylistState);
window.addEventListener('pagehide', savePlaylistState);

(async () => {
  try {
    const params = new URLSearchParams(location.search);
    let restoredPlaylist = false;
    if (params.has('playlist')) {
      restoredPlaylist = await restoreRequestedPlaylist();
    } else if (!params.has('new') && !params.has('code') && !params.has('error')) {
      restoredPlaylist = await restorePlaylistState(readLegacyPlaylistState());
    }
    const returnedFromLogin = await finishLogin();
    if (!returnedFromLogin && !restoredPlaylist && sessionStorage.playlistUrl) {
      $('playlist-url').value = sessionStorage.playlistUrl;
    }
  } catch (error) {
    $('generate').disabled = false;
    say(error.message);
  }
})();
