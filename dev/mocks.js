// Local mocks for Spotify, Supabase, MusicBrainz, LRCLIB and the camera.
// Loaded only by dev/server.mjs, which injects it into every page. Never deployed.
//
// Error cases are switched with ?mock=<name>[,<name>...] on any page. The choice is kept
// for the browser tab (sessionStorage), so it survives the app's own redirects.
//   ?mock=ok      back to normal (clears the error cases)
//   ?mock=reset   wipe all local Chrono data (playlists, cards, tokens) and start over
// Camera: ?mockcam=<card id> shows one card's QR code; by default it cycles through all cards.
(() => {
  'use strict';

  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    console.warn('Chrono mocks are only for local development and were not activated.');
    return;
  }

  const SCENARIO_KEY = 'chrono.mock.scenario';
  const CAMERA_KEY = 'chrono.mock.camera';
  const FRESH_TOKENS_KEY = 'chrono.mock.freshTokens';
  const DB_KEY = 'chrono.mock.supabase.cards';
  const SCENARIOS = {
    '401': 'Spotify rejects the current access token once; the app has to refresh it or sign in again',
    authfail: 'Spotify rejects every token and every sign-in',
    '403': 'Spotify answers 403 (no access / no Premium)',
    '429': 'Spotify answers 429 with Retry-After: 2 to the first call of each endpoint',
    '500': 'Spotify answers 503 to every API call',
    unregistered: 'Sign-in works, but Spotify answers 403 because the account is not on the app\'s allowlist',
    trackgone: 'Spotify no longer has the first song, Neon Harbor',
    connectiondrop: 'The player loses its connection 5 seconds after playback starts and has it again 4 seconds later',
    connectionlost: 'The player loses its connection 5 seconds after playback starts, until the next tap',
    longpause: 'After a pause the player has forgotten the song and Spotify no longer knows it, like after a long break',
    motion: 'A motion sensor: press F (or call chronoMocks.turnOver()) to turn the phone over',
    motionpermission: 'Like motion, but asks for permission after every page load and only after a tap, like iPhones',
    motiondenied: 'Like motionpermission, but the permission is always denied',
    cameraresize: 'The camera starts with a portrait picture and switches to landscape shortly after, like iPhones',
    nodevices: 'No Spotify devices besides this page',
    sdkfail: 'The player cannot connect to Spotify',
    unsupported: 'The browser cannot play protected audio',
    silentplay: 'The first play command is accepted but nothing starts playing',
    autoplayblocked: 'Sound only starts after a tap, like on iPhones',
    lateplayer: 'The player reports a song as playing only 6 seconds after it started',
    relinked: 'Spotify plays every song under another track ID',
    nomatch: 'MusicBrainz finds no recordings',
    mberror: 'MusicBrainz answers 503',
    lyricserror: 'LRCLIB answers 503',
    dberror: 'Every Supabase call fails',
    oldschema: 'The Supabase database has no custom_data and selected_data (schema.sql was not run again)',
    unknowncard: 'Supabase finds no card for any ID',
    nocamera: 'Camera permission is denied',
    slow: 'Every mocked call takes 1.5 seconds',
    noautoplay: 'Song previews ignore play(), like Safari blocking autoplay in the embed'
  };

  // ---------- Scenario switch ----------

  const params = new URLSearchParams(location.search);
  if (params.has('mock')) {
    const requested = params.get('mock').split(',').map(item => item.trim()).filter(Boolean);
    if (requested.includes('reset')) {
      [localStorage, sessionStorage].forEach(storage => {
        Object.keys(storage)
          .filter(key => key.startsWith('chrono') || ['access', 'refresh', 'exp', 'verifier', 'state',
            'pendingCardId', 'pendingTrack', 'pendingView', 'scope', 'token', 'expires', 'playlistUrl'].includes(key))
          .forEach(key => storage.removeItem(key));
      });
    }
    const active = requested.filter(item => item in SCENARIOS);
    requested.filter(item => !(item in SCENARIOS) && !['ok', 'reset'].includes(item))
      .forEach(item => console.warn(`Unknown mock scenario "${item}". Known: ${Object.keys(SCENARIOS).join(', ')}`));
    if (active.length) sessionStorage.setItem(SCENARIO_KEY, active.join(','));
    else sessionStorage.removeItem(SCENARIO_KEY);
    // Tokens issued before the switch count as expired in the 401 case.
    localStorage.removeItem(FRESH_TOKENS_KEY);
  }
  if (params.has('mockcam')) {
    const card = params.get('mockcam').trim();
    if (card) sessionStorage.setItem(CAMERA_KEY, card);
    else sessionStorage.removeItem(CAMERA_KEY);
  }
  const scenarios = new Set((sessionStorage.getItem(SCENARIO_KEY) || '').split(',').filter(Boolean));
  const is = name => scenarios.has(name);

  const latency = () => new Promise(resolve => setTimeout(resolve, is('slow') ? 1500 : 120));
  const readJson = (key, fallback) => {
    try {
      const value = JSON.parse(localStorage.getItem(key));
      return value ?? fallback;
    } catch {
      return fallback;
    }
  };

  // ---------- Test data ----------

  const PLAYLIST_NAME = 'Chrono Mock Mix';
  const track = (n, name, artists, releaseDate, precision, durationMs, musicBrainzDate) => {
    const id = `MockTrack${String(n).padStart(13, '0')}`; // 22 characters, like a real Spotify ID
    return {
      type: 'track',
      id,
      uri: `spotify:track:${id}`,
      name,
      artists: artists.map(artist => ({ name: artist, type: 'artist' })),
      album: { name: `${name} (Album)`, release_date: releaseDate, release_date_precision: precision, images: [] },
      external_ids: { isrc: `XXMCK${String(n).padStart(7, '0')}` },
      duration_ms: durationMs,
      is_local: false,
      musicBrainzDate
    };
  };
  const TRACKS = [
    track(1, 'Neon Harbor', ['The Velvet Static'], '1984-06-12', 'day', 241000, '1983-11-01'),
    track(2, 'The Extraordinarily Long and Winding Title of a Song That Keeps Going Well Past Where Any Card Layout Would Comfortably Fit It (Extended Remastered Version)',
      ['Marigold Avenue'], '2001-02-14', 'day', 412000, '2001-02-14'),
    track(3, 'Paper Satellites', ['Luna Ortiz', 'DJ Kestrel', 'The Hollow Pines', 'Featuring Somebody With a Rather Long Stage Name'],
      '2019-03-08', 'day', 198000, '2019-03-08'),
    track(4, 'Dust and Copper', ['Old Mill Choir'], '1967', 'year', 175000, '1966'),
    track(5, 'Midnight Arcade', ['Synth Cartel'], '1991-10', 'month', 263000, '1991-09-23'),
    track(6, 'Glass Lanterns', ['Ada Winter'], '2003-04-22', 'day', 221000, null),
    track(7, 'Café Señorita', ['Los Relámpagos'], '1975-05-05', 'day', 189000, '1974-12-01'),
    track(8, 'Saltwater Radio', ['Coastline Kids'], '2012-08-30', 'day', 205000, '2012-08-30')
  ];
  const LOCAL_FILE = {
    type: 'track', id: null, uri: 'spotify:local:::My+Local+Demo:180', name: 'My Local Demo',
    artists: [{ name: 'Me' }], album: { name: '', release_date: null }, duration_ms: 180000, is_local: true
  };
  const PLAYLIST_ITEMS = [...TRACKS.slice(0, 4), LOCAL_FILE, ...TRACKS.slice(4)];
  const findTrack = id => TRACKS.find(item => item.id === id);
  const isGone = id => is('trackgone') && id === TRACKS[0].id;
  const publicTrack = item => {
    if (!item) return item;
    const { musicBrainzDate, ...rest } = item;
    return rest;
  };

  // Cards that exist from the start, so /play/?id=MockCard01 works without creating a playlist first.
  const SEED_CARDS = [
    { id: 'MockCard01', track: TRACKS[0], release_date: '6/1984', card_color: '#e8f1f8', spotify_streams: 1250000 },
    { id: 'MockCard02', track: TRACKS[2], release_date: '3/2019', card_color: '#f8e9e9', peak_chart_position: 4 },
    { id: 'MockCard03', track: TRACKS[3], release_date: '1967', card_color: '#f1f0d9', song_word_count: 212 },
    { id: 'MockCard04', track: TRACKS[1], release_date: '2/2001', card_color: '#e4f1e9', estimated_earnings: 98000.5 },
    // Custom datapoints; the streams are stored but not selected, so the card must not show them.
    {
      id: 'MockCard05', track: TRACKS[4], release_date: '9/1991', card_color: '#f1eaf5', spotify_streams: 4200000,
      custom_data: [
        { key: 'custom-mockmood', name: 'Mood', icon: 'mood', value: 'Nostalgic' },
        { key: 'custom-mockcountry', name: 'Country', icon: 'public', value: 'Iceland' }
      ],
      selected_data: ['release-date', 'duration', 'custom-mockmood', 'custom-mockcountry']
    }
  ].map(({ id, track: item, ...fields }, index) => ({
    id,
    spotify_id: item.id,
    title: item.name,
    artists: item.artists.map(artist => artist.name),
    playlist: PLAYLIST_NAME,
    show_single_artist: false,
    is_black_and_white: false,
    card_color: null,
    release_date: null,
    song_length: `${Math.floor(item.duration_ms / 60000)}:${String(Math.floor(item.duration_ms / 1000) % 60).padStart(2, '0')}`,
    shazam_searches: null,
    spotify_streams: null,
    units_sold: null,
    peak_chart_position: null,
    song_word_count: null,
    estimated_earnings: null,
    custom_data: null,
    selected_data: null,
    ...fields,
    session_id: 'mock-seed-session',
    created_at: new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString()
  }));

  // ---------- Signed-in state ----------

  // create/ keeps its token in sessionStorage, play/ keeps tokens in localStorage.
  // Pages coming back from the mock sign-in (?code= or ?error=) get no seeded tokens, so the
  // app's own token exchange decides whether the user is signed in.
  const inAnHour = () => Date.now() + 60 * 60 * 1000;
  const returningFromSignIn = params.has('code') || params.has('error');
  if (!localStorage.getItem('chrono.spotifyClientIdUsed')) localStorage.setItem('chrono.spotifyClientIdUsed', 'mock-client-id');
  if (!sessionStorage.getItem('chrono.spotifyClientIdUsed')) sessionStorage.setItem('chrono.spotifyClientIdUsed', 'mock-client-id');
  if (!returningFromSignIn && !sessionStorage.getItem('token')) {
    sessionStorage.setItem('token', 'mock-access-seeded');
    sessionStorage.setItem('expires', String(inAnHour()));
  }
  if (!returningFromSignIn && !localStorage.getItem('refresh')) {
    localStorage.setItem('access', 'mock-access-seeded');
    localStorage.setItem('refresh', 'mock-refresh-seeded');
    localStorage.setItem('exp', String(inAnHour()));
    // What play/app.js asks for. A sign-in with other permissions is not used.
    localStorage.setItem('scope', 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state');
  }

  // ---------- fetch ----------

  const json = (status, body, headers = {}) => new Response(
    body === null ? null : JSON.stringify(body),
    { status, headers: { 'Content-Type': 'application/json', ...headers } }
  );
  const spotifyError = (status, message, headers) => json(status, { error: { status, message } }, headers);

  let tokenCounter = 0;
  function tokenEndpoint(body) {
    const form = new URLSearchParams(body instanceof URLSearchParams ? body : String(body || ''));
    const grant = form.get('grant_type');
    if (is('authfail') || !['authorization_code', 'refresh_token'].includes(grant)) {
      return json(400, { error: 'invalid_grant', error_description: 'Mock: sign-in rejected.' });
    }
    const accessToken = `mock-access-${Date.now()}-${++tokenCounter}`;
    const fresh = readJson(FRESH_TOKENS_KEY, []);
    localStorage.setItem(FRESH_TOKENS_KEY, JSON.stringify([...fresh.slice(-20), accessToken]));
    return json(200, {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: 3600,
      refresh_token: 'mock-refresh-token',
      scope: 'mock'
    });
  }

  // ---------- The player in the page ----------

  const DEVICE_ID = 'mock-chrono';
  const player = { item: null, isPlaying: false, progressMs: 0, startedAt: 0 };
  // Other Spotify devices of the account. The TV is restricted and takes no commands.
  const OTHER_DEVICES = [
    { id: 'mock-speaker', name: 'Mock Speaker', type: 'Speaker', is_restricted: false },
    { id: 'mock-phone', name: 'Mock Phone', type: 'Smartphone', is_restricted: false },
    { id: 'mock-tv', name: 'Mock TV', type: 'TV', is_restricted: true }
  ];
  const otherDevices = () => (is('nodevices') ? [] : OTHER_DEVICES);
  const findDevice = id => otherDevices().find(device => device.id === id && !device.is_restricted);
  // The device that has the song.
  let activeDevice = DEVICE_ID;
  // The fake SDK player that is connected, and whether Spotify knows it.
  let connected = null;
  let registered = false;
  let silentPlayUsed = false;
  let soundAllowed = !is('autoplayblocked');
  // longpause: the song and the device are forgotten until the page connects again.
  let forgotten = false;
  // connectiondrop and connectionlost: the connection breaks once, some time after the first playback.
  let dropTimer = null;
  let droppedUntil = 0;

  // relinked: the version of a song that Spotify plays in the user's country has its own ID.
  const relinked = item => {
    if (!is('relinked')) return item;
    const id = item.id.replace(/^Mock/, 'Link');
    return { ...item, id, uri: `spotify:track:${id}`, linked_from: { id: item.id, uri: item.uri, type: 'track' } };
  };
  const progress = () => {
    if (!player.item) return 0;
    const value = player.isPlaying ? player.progressMs + (Date.now() - player.startedAt) : player.progressMs;
    if (value >= player.item.duration_ms) {
      player.isPlaying = false;
      player.progressMs = player.item.duration_ms;
    }
    return Math.min(value, player.item.duration_ms);
  };
  const playerState = () => {
    if (!player.item || !registered || forgotten || activeDevice !== DEVICE_ID) return null;
    const position = progress();
    const reported = !is('lateplayer') || Date.now() - player.startedAt >= 6000;
    return {
      paused: !(player.isPlaying && reported),
      position,
      duration: player.item.duration_ms,
      track_window: { current_track: relinked(publicTrack(player.item)) }
    };
  };
  const emit = (name, value) => connected?.listeners[name]?.(value);
  const stateChanged = () => setTimeout(() => emit('player_state_changed', playerState()), 20);
  const pausePlayer = () => {
    player.progressMs = progress();
    player.isPlaying = false;
  };
  const seekPlayer = ms => {
    player.progressMs = ms;
    player.startedAt = Date.now();
  };
  const resumePlayer = () => {
    if (!player.item) return;
    if (progress() >= player.item.duration_ms) player.progressMs = 0;
    player.startedAt = Date.now();
    player.isPlaying = soundAllowed;
    if (!soundAllowed) emit('autoplay_failed', null);
  };
  const register = () => {
    if (!connected) return;
    if (Date.now() < droppedUntil) {
      setTimeout(register, 500);
      return;
    }
    registered = true;
    emit('ready', { device_id: DEVICE_ID });
  };
  const dropConnection = () => {
    pausePlayer();
    registered = false;
    droppedUntil = is('connectiondrop') ? Date.now() + 4000 : Infinity;
    emit('not_ready', { device_id: DEVICE_ID });
    if (is('connectiondrop')) register();
  };
  // connectionlost ends with the next tap.
  document.addEventListener('click', () => {
    if (droppedUntil === Infinity) droppedUntil = 0;
  }, true);

  // Like Spotify.Player of the Web Playback SDK, as far as the app uses it.
  class MockPlayer {
    constructor({ getOAuthToken }) {
      this.getOAuthToken = getOAuthToken;
      this.listeners = {};
    }

    addListener(name, listener) {
      this.listeners[name] = listener;
      return true;
    }

    async connect() {
      await latency();
      if (is('sdkfail')) return false;
      connected = this;
      this.getOAuthToken(async () => {
        await latency();
        const problem = is('unsupported') ? 'initialization_error'
          : is('authfail') ? 'authentication_error'
          : is('403') || is('unregistered') ? 'account_error' : null;
        if (problem) emit(problem, { message: `Mock: ${problem}` });
        else {
          forgotten = false;
          register();
        }
      });
      return true;
    }

    disconnect() {
      pausePlayer();
      connected = null;
      registered = false;
    }

    async activateElement() {
      if (navigator.userActivation?.isActive) soundAllowed = true;
    }

    async getCurrentState() {
      return playerState();
    }

    async pause() {
      pausePlayer();
      if (is('longpause') && player.item) forgotten = true;
      else stateChanged();
    }

    async resume() {
      if (forgotten) return;
      resumePlayer();
      stateChanged();
    }

    async seek(ms) {
      seekPlayer(ms);
      stateChanged();
    }
  }

  const throttled = new Set();

  function spotifyApi(method, url, headers, body) {
    const token = (headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) return spotifyError(401, 'No token provided');
    if (is('authfail')) return spotifyError(401, 'Mock: invalid access token');
    if (is('401') && !readJson(FRESH_TOKENS_KEY, []).includes(token)) {
      return spotifyError(401, 'Mock: the access token expired');
    }
    if (is('unregistered')) {
      return new Response('Check settings on developer.spotify.com/dashboard, the user may not be registered.', { status: 403 });
    }
    if (is('403')) return spotifyError(403, 'Mock: forbidden');
    if (is('500')) return spotifyError(503, 'Mock: service unavailable');
    const endpoint = `${method} ${url.pathname}`;
    if (is('429') && !throttled.has(endpoint)) {
      throttled.add(endpoint);
      return spotifyError(429, 'Mock: too many requests', { 'Retry-After': '2' });
    }

    const path = url.pathname.replace(/^\/v1/, '');
    let match;
    if (method === 'GET' && (match = path.match(/^\/playlists\/([^/]+)\/items$/))) {
      const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 5); // small pages to exercise paging
      const offset = Number(url.searchParams.get('offset')) || 0;
      const next = offset + limit < PLAYLIST_ITEMS.length
        ? `https://api.spotify.com/v1/playlists/${match[1]}/items?limit=${limit}&offset=${offset + limit}`
        : null;
      return json(200, {
        items: PLAYLIST_ITEMS.slice(offset, offset + limit).map(item => ({
          added_at: '2026-01-01T00:00:00Z',
          is_local: item.is_local,
          item: publicTrack(item)
        })),
        limit,
        offset,
        total: PLAYLIST_ITEMS.length,
        next
      });
    }
    if (method === 'GET' && /^\/playlists\/[^/]+$/.test(path)) {
      return json(200, { name: PLAYLIST_NAME });
    }
    if (method === 'GET' && (match = path.match(/^\/tracks\/([^/]+)$/))) {
      const item = isGone(match[1]) ? null : findTrack(match[1]);
      if (!item) return spotifyError(404, 'Resource not found');
      const linkedFrom = is('relinked') ? { linked_from: { id: item.id, uri: item.uri, type: 'track' } } : {};
      return json(200, { ...relinked(publicTrack(item)), ...linkedFrom, is_playable: true });
    }
    if (method === 'GET' && path === '/me') {
      return json(200, { id: 'mock-user', display_name: 'Mock User' });
    }
    if (method === 'GET' && path === '/me/player/devices') {
      const page = registered ? [{ id: DEVICE_ID, name: 'Chrono', type: 'Computer', is_restricted: false }] : [];
      return json(200, { devices: [...page, ...otherDevices()] });
    }
    if (method === 'GET' && path === '/me/player') {
      if (!player.item) return new Response(null, { status: 204 });
      const position = progress();
      return json(200, {
        device: { id: activeDevice },
        item: relinked(publicTrack(player.item)),
        is_playing: player.isPlaying,
        progress_ms: position
      });
    }
    if (method === 'PUT' && path === '/me/player') {
      if (!findDevice(body?.device_ids?.[0])) return spotifyError(404, 'Device not found');
      return new Response(null, { status: 204 });
    }
    if (method === 'PUT' && path === '/me/player/pause') {
      if (!findDevice(url.searchParams.get('device_id'))) return spotifyError(404, 'Device not found');
      pausePlayer();
      return new Response(null, { status: 204 });
    }
    if (method === 'PUT' && path === '/me/player/seek') {
      if (!findDevice(url.searchParams.get('device_id'))) return spotifyError(404, 'Device not found');
      seekPlayer(Number(url.searchParams.get('position_ms')));
      return new Response(null, { status: 204 });
    }
    if (method === 'PUT' && path === '/me/player/play') {
      const deviceId = url.searchParams.get('device_id');
      const isOther = Boolean(findDevice(deviceId));
      if (!isOther && (deviceId !== DEVICE_ID || !registered || forgotten)) return spotifyError(404, 'Device not found');
      activeDevice = deviceId;
      // Without a song, the device goes on with the one it has.
      if (!body) {
        player.startedAt = Date.now();
        player.isPlaying = Boolean(player.item);
        return new Response(null, { status: 204 });
      }
      if (is('silentplay') && !silentPlayUsed) {
        silentPlayUsed = true;
        return new Response(null, { status: 204 });
      }
      const id = body.uris[0].split(':').pop();
      // Spotify accepts the command, but nothing plays.
      if (isGone(id)) return new Response(null, { status: 204 });
      player.item = findTrack(id) || {
        type: 'track', id, uri: body.uris[0], name: `Unknown mock track ${id}`,
        artists: [{ name: 'Mock Artist' }], duration_ms: 180000, album: { release_date: '2000' }
      };
      player.progressMs = Number(body.position_ms) || 0;
      if (isOther) {
        player.startedAt = Date.now();
        player.isPlaying = true;
        return new Response(null, { status: 204 });
      }
      resumePlayer();
      stateChanged();
      if (dropTimer === null && (is('connectiondrop') || is('connectionlost'))) dropTimer = setTimeout(dropConnection, 5000);
      return new Response(null, { status: 204 });
    }
    return spotifyError(404, `Mock: no handler for ${method} ${url.pathname}`);
  }

  const normalize = value => String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  function musicBrainz(url) {
    if (is('mberror')) return json(503, { error: 'Mock: MusicBrainz is unavailable' });
    if (is('nomatch')) return json(200, { created: new Date().toISOString(), count: 0, offset: 0, recordings: [] });
    const query = url.searchParams.get('query') || '';
    const isrc = query.match(/^isrc:(\S+)/)?.[1];
    const title = query.match(/recording:"((?:[^"\\]|\\.)*)"/)?.[1]?.replace(/\\(.)/g, '$1');
    const item = TRACKS.find(entry => (isrc && entry.external_ids.isrc === isrc) ||
      (title && normalize(entry.name) === normalize(title)));
    if (!item?.musicBrainzDate) return json(200, { count: 0, offset: 0, recordings: [] });
    const credit = [{ name: item.artists[0].name, artist: { name: item.artists[0].name } }];
    const year = Number(item.musicBrainzDate.slice(0, 4));
    return json(200, {
      count: 3,
      offset: 0,
      recordings: [
        // Earlier, but a live version: the app must ignore it.
        { id: `${item.id}-live`, title: item.name, disambiguation: 'live', 'artist-credit': credit, 'first-release-date': `${year - 5}` },
        { id: `${item.id}-original`, title: item.name, disambiguation: '', 'artist-credit': credit, 'first-release-date': item.musicBrainzDate },
        { id: `${item.id}-reissue`, title: item.name, disambiguation: '', 'artist-credit': credit, 'first-release-date': `${year + 10}-01-01` }
      ]
    });
  }

  // Lyrics of 101 words for the first song, 102 for the second, and so on. Glass Lanterns has none.
  function lrclib(url) {
    if (is('lyricserror')) return json(503, { message: 'Mock: LRCLIB is unavailable' });
    const title = normalize(url.searchParams.get('track_name'));
    const index = TRACKS.findIndex(item => normalize(item.name) === title && item.musicBrainzDate);
    const found = index < 0 ? null : {
      trackName: TRACKS[index].name,
      artistName: TRACKS[index].artists[0].name,
      instrumental: false,
      plainLyrics: Array(101 + index).fill('la').join(' ')
    };
    if (url.pathname === '/api/search') return json(200, found ? [found] : []);
    return found ? json(200, found) : json(404, { message: 'Failed to find specified track', name: 'TrackNotFound' });
  }

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const isRequest = input instanceof Request;
    const url = new URL(isRequest ? input.url : String(input), location.href);
    const method = (init.method || (isRequest ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init.headers || (isRequest ? input.headers : undefined));
    if (url.hostname === 'accounts.spotify.com' && url.pathname === '/api/token') {
      await latency();
      return tokenEndpoint(init.body);
    }
    if (url.hostname === 'api.spotify.com') {
      await latency();
      let body = null;
      try { body = init.body ? JSON.parse(init.body) : null; } catch {}
      return spotifyApi(method, url, headers, body);
    }
    if (url.hostname === 'musicbrainz.org') {
      await latency();
      return musicBrainz(url);
    }
    if (url.hostname === 'lrclib.net') {
      await latency();
      return lrclib(url);
    }
    return realFetch(input, init);
  };

  // ---------- Supabase ----------

  if (!localStorage.getItem(DB_KEY)) localStorage.setItem(DB_KEY, JSON.stringify(SEED_CARDS));
  const readRows = () => readJson(DB_KEY, []);
  const writeRows = rows => localStorage.setItem(DB_KEY, JSON.stringify(rows));
  const PUBLIC_COLUMNS = ['id', 'spotify_id', 'title', 'artists', 'playlist', 'show_single_artist',
    'is_black_and_white', 'card_color', 'release_date', 'song_length', 'shazam_searches', 'spotify_streams',
    'units_sold', 'peak_chart_position', 'song_word_count', 'estimated_earnings', 'created_at',
    ...(is('oldschema') ? [] : ['custom_data', 'selected_data'])];
  const UPDATE_ARGS = ['p_id', 'p_session_id', 'p_title', 'p_artists', 'p_card_color', 'p_show_single_artist',
    'p_is_black_and_white', 'p_release_date', 'p_song_length', 'p_shazam_searches', 'p_spotify_streams',
    'p_units_sold', 'p_peak_chart_position', 'p_song_word_count', 'p_estimated_earnings'];
  // The check constraints of custom_data and selected_data in supabase/schema.sql.
  const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
  const validCardData = ({ custom_data: custom, selected_data: selected }) =>
    (custom == null || (Array.isArray(custom) && custom.length <= 20 && bytes(custom) <= 8192)) &&
    (selected == null || (Array.isArray(selected) && selected.length <= 32 && bytes(selected) <= 2048));
  const dbError = (code, message) => ({ data: null, error: { code, message, details: null, hint: null } });
  const pick = (row, columns) => Object.fromEntries(columns.map(column => [column, row[column] ?? null]));

  class Query {
    constructor(table) {
      this.table = table;
      this.action = 'select';
      this.rows = null;
      this.columns = null;
      this.filters = [];
      this.wantSingle = false;
    }

    insert(rows) {
      this.action = 'insert';
      this.rows = Array.isArray(rows) ? rows : [rows];
      return this;
    }

    select(columns = '*') {
      this.columns = columns;
      return this;
    }

    eq(column, value) {
      this.filters.push([column, value]);
      return this;
    }

    single() {
      this.wantSingle = true;
      return this;
    }

    then(onFulfilled, onRejected) {
      return this.run().then(onFulfilled, onRejected);
    }

    async run() {
      await latency();
      if (is('dberror')) return dbError('500', 'Mock: Supabase is unavailable');
      if (this.table !== 'cards') return dbError('42P01', `relation "public.${this.table}" does not exist`);
      // Like the real column grants: session_id is not readable, so neither is '*'.
      const requested = (this.columns || '').split(',').map(column => column.trim()).filter(Boolean);
      const returnsRows = this.action === 'select' || this.columns !== null;
      if (returnsRows && (!requested.length || requested.includes('*') || requested.includes('session_id'))) {
        return dbError('42501', 'permission denied for table cards');
      }

      const unknown = requested.find(column => !PUBLIC_COLUMNS.includes(column));
      if (unknown) return dbError('42703', `column cards.${unknown} does not exist`);

      let result;
      if (this.action === 'insert') {
        const unknownKey = this.rows.flatMap(Object.keys)
          .find(key => key !== 'session_id' && !PUBLIC_COLUMNS.includes(key));
        if (unknownKey) return dbError('PGRST204', `Could not find the '${unknownKey}' column of 'cards' in the schema cache`);
        if (!this.rows.every(validCardData)) return dbError('23514', 'new row for relation "cards" violates check constraint');
        const rows = readRows();
        const ids = new Set(rows.map(row => row.id));
        for (const row of this.rows) {
          if (ids.has(row.id)) return dbError('23505', 'duplicate key value violates unique constraint "cards_pkey"');
          if (!row.id || !row.spotify_id || !row.title || !Array.isArray(row.artists) || !row.playlist || !row.session_id) {
            return dbError('23502', 'null value in a required column of relation "cards"');
          }
          ids.add(row.id);
        }
        const created = this.rows.map((row, index) => ({
          ...row,
          created_at: new Date(Date.now() + index).toISOString()
        }));
        writeRows([...rows, ...created]);
        if (this.columns === null) return { data: null, error: null };
        result = created;
      } else {
        result = is('unknowncard')
          ? []
          : readRows().filter(row => this.filters.every(([column, value]) => row[column] === value));
      }
      const data = result.map(row => pick(row, requested));
      if (this.wantSingle) {
        if (data.length !== 1) {
          return dbError('PGRST116', 'JSON object requested, multiple (or no) rows returned');
        }
        return { data: data[0], error: null };
      }
      return { data, error: null };
    }
  }

  async function rpc(name, args = {}) {
    await latency();
    if (is('dberror')) return dbError('500', 'Mock: Supabase is unavailable');
    if (name === 'get_cards_for_session') {
      const rows = readRows().filter(row => row.session_id === args.p_session_id);
      return { data: rows.map(row => pick(row, PUBLIC_COLUMNS)), error: null };
    }
    const noFunction = () => dbError('PGRST202', `Could not find the function public.${name} in the schema cache`);
    if (name === 'set_card_data_for_session' && !is('oldschema')) {
      const { p_session_id: sessionId, p_selected_data: selected, p_custom_keys: keys } = args;
      if (!validCardData({ selected_data: selected })) return dbError('23514', 'violates check constraint');
      const rows = readRows();
      const owned = rows.filter(row => row.session_id === sessionId);
      owned.forEach(row => {
        row.selected_data = selected;
        row.custom_data = row.custom_data?.filter(entry => keys.includes(entry.key)) ?? null;
      });
      writeRows(rows);
      return { data: owned.length, error: null };
    }
    if (name === 'update_card_if_owner') {
      const known = is('oldschema') ? UPDATE_ARGS : [...UPDATE_ARGS, 'p_custom_data', 'p_selected_data', 'p_spotify_id'];
      if (UPDATE_ARGS.some(arg => !(arg in args)) || Object.keys(args).some(arg => !known.includes(arg))) return noFunction();
      if (!validCardData({ custom_data: args.p_custom_data, selected_data: args.p_selected_data })) {
        return dbError('23514', 'violates check constraint');
      }
      const rows = readRows();
      const row = rows.find(item => item.id === args.p_id);
      if (!row || row.session_id !== args.p_session_id) return { data: false, error: null };
      Object.entries(args).forEach(([key, value]) => {
        const column = key.replace(/^p_/, '');
        // Optional arguments: null keeps the stored value.
        if (['custom_data', 'selected_data', 'spotify_id'].includes(column) && value === null) return;
        if (!['id', 'session_id'].includes(column)) row[column] = value;
      });
      writeRows(rows);
      return { data: true, error: null };
    }
    return noFunction();
  }

  window.supabase = {
    createClient: () => ({
      from: table => new Query(table),
      rpc
    })
  };

  // ---------- Camera ----------

  let qrLibrary = null;
  const loadQrLibrary = () => {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    qrLibrary ||= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
      script.onload = () => resolve(window.qrcode);
      script.onerror = () => reject(new Error('Mock camera: could not load the QR code library.'));
      document.head.append(script);
    });
    return qrLibrary;
  };

  async function fakeCameraStream() {
    const qrcode = await loadQrLibrary();
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const context = canvas.getContext('2d');
    const started = Date.now();
    const draw = () => {
      const portrait = is('cameraresize') && Date.now() - started < 400;
      const [width, height] = portrait ? [480, 640] : [640, 480];
      if (canvas.width !== width) Object.assign(canvas, { width, height });
      const fixed = sessionStorage.getItem(CAMERA_KEY);
      const ids = fixed ? [fixed] : readRows().map(row => row.id);
      const id = ids.length ? ids[Math.floor((Date.now() - started) / 5000) % ids.length] : 'NoCards000';
      const qr = qrcode(0, 'M');
      qr.addData(`${location.origin}/play/?id=${encodeURIComponent(id)}`);
      qr.make();
      const count = qr.getModuleCount();
      const cell = Math.floor(300 / (count + 8));
      const size = cell * (count + 8);
      const left = (canvas.width - size) / 2;
      const top = (canvas.height - size) / 2 - 10;
      context.fillStyle = '#2b2b2b';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.fillStyle = '#ffffff';
      context.fillRect(left, top, size, size);
      context.fillStyle = '#000000';
      for (let row = 0; row < count; row += 1) {
        for (let column = 0; column < count; column += 1) {
          if (qr.isDark(row, column)) context.fillRect(left + (column + 4) * cell, top + (row + 4) * cell, cell, cell);
        }
      }
      context.fillStyle = '#ffffff';
      context.font = '16px system-ui, sans-serif';
      context.textAlign = 'center';
      context.fillText(`Mock camera · card ${id}`, canvas.width / 2, top + size + 28);
    };
    draw();
    const stream = canvas.captureStream(15);
    const timer = setInterval(() => {
      if (stream.getVideoTracks().every(videoTrack => videoTrack.readyState === 'ended')) {
        clearInterval(timer);
        return;
      }
      draw();
    }, 200);
    return stream;
  }

  if (navigator.mediaDevices) {
    navigator.mediaDevices.getUserMedia = async constraints => {
      await latency();
      if (is('nocamera')) throw new DOMException('Mock: permission denied', 'NotAllowedError');
      if (!constraints?.video) throw new DOMException('Mock camera only provides video', 'NotSupportedError');
      return fakeCameraStream();
    };
  }

  // ---------- Motion sensor ----------

  const needsMotionPermission = is('motionpermission') || is('motiondenied');
  let motionAllowed = !needsMotionPermission;
  let faceDown = false;
  const turnOver = (value = !faceDown) => {
    faceDown = Boolean(value);
    console.info(`[mock] Phone turned face ${faceDown ? 'down' : 'up'}`);
  };
  if (is('motion') || needsMotionPermission) {
    if (needsMotionPermission) {
      window.DeviceOrientationEvent.requestPermission = async () => {
        if (motionAllowed) return 'granted';
        if (!navigator.userActivation?.isActive) {
          throw new DOMException('Mock: requesting motion access requires a user gesture', 'NotAllowedError');
        }
        if (is('motiondenied')) return 'denied';
        motionAllowed = true;
        return 'granted';
      };
    } else {
      delete window.DeviceOrientationEvent.requestPermission;
    }
    setInterval(() => {
      if (!motionAllowed) return;
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: faceDown ? 180 : 10, gamma: 0 }));
    }, 100);
    document.addEventListener('keydown', event => {
      if (event.key.toLowerCase() === 'f' && !event.target.closest?.('input, textarea, select')) turnOver();
    });
  }

  // ---------- Badge ----------

  const showBadge = () => {
    const badge = document.createElement('div');
    badge.setAttribute('aria-hidden', 'true');
    badge.textContent = `MOCK${scenarios.size ? ` · ${[...scenarios].join(', ')}` : ''}`;
    badge.style.cssText = 'position:fixed;right:6px;bottom:6px;z-index:2147483647;padding:2px 6px;' +
      'font:600 11px/1.4 system-ui,sans-serif;color:#111;background:#ffd84d;opacity:.85;pointer-events:none';
    document.body.append(badge);
  };
  if (document.body) showBadge();
  else document.addEventListener('DOMContentLoaded', showBadge, { once: true });

  window.chronoMocks = { Player: MockPlayer, turnOver, scenarios: [...scenarios], available: SCENARIOS, tracks: TRACKS.map(publicTrack) };
  console.info(`Chrono mocks active${scenarios.size ? ` (${[...scenarios].join(', ')})` : ''}.`);
})();
