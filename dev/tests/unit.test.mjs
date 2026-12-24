// Unit tests of the shared modules in js/, without a browser: node --test dev/tests/unit.test.mjs
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// In-memory localStorage and sessionStorage, installed before the modules use them.
class FakeStorage {
  items = new Map();
  blocked = false;
  check() { if (this.blocked) throw new Error('blocked'); }
  getItem(key) { this.check(); return this.items.get(key) ?? null; }
  setItem(key, value) { this.check(); this.items.set(key, String(value)); }
  removeItem(key) { this.check(); this.items.delete(key); }
}
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

const {
  foldText, formatCompactCurrency, formatCompactNumber, formatDuration, formatReleaseDate, normalizeText,
  parseDuration, parseReleaseDate, splitArtists, spotifyPlaylistId, spotifyTrackId
} = await import('../../js/format.js');
const {
  CARD_FIELDS, CUSTOM_DATA_ICONS, cardColors, customField, fieldValue, readCustomData, rowValue, setFieldValue, shownFields
} = await import('../../js/card-fields.js');
const { createCardsApi, isOldSchemaError, rowFromSong, songFromRow } = await import('../../js/cards-api.js');
const library = await import('../../js/library.js');
const { localStore } = await import('../../js/storage.js');
const backup = await import('../../js/backup.js');
const backupImport = await import('../../play/backup-import.js');
const { createAuth } = await import('../../js/spotify-auth.js');
const { createSpotifyApi } = await import('../../js/spotify-api.js');

const field = id => CARD_FIELDS.find(item => item.id === id);
const hasCode = code => error => error.code === code;

beforeEach(() => {
  define('localStorage', new FakeStorage());
  define('sessionStorage', new FakeStorage());
});

// ---------- format.js ----------

test('dates', () => {
  assert.deepEqual(parseReleaseDate('1984'), { year: 1984, month: null });
  assert.deepEqual(parseReleaseDate(' 6/1984 '), { year: 1984, month: 6 });
  assert.deepEqual(parseReleaseDate('1984-06-23'), { year: 1984, month: 6 });
  for (const text of ['13/1999', '0/1984', '1984-13', 'banana', '84', '', null]) assert.equal(parseReleaseDate(text), null);
  assert.equal(formatReleaseDate('6/1984'), '06/1984');
  assert.equal(formatReleaseDate('1984-06'), '06/1984');
  assert.equal(formatReleaseDate('6/1984', true), '1984');
  assert.equal(formatReleaseDate('around 1984'), 'around 1984');
  assert.equal(formatReleaseDate('around 1984', true), '');
  assert.equal(formatReleaseDate(undefined), '');
});

test('lengths and numbers', () => {
  assert.equal(formatDuration(213_900), '3:33');
  assert.equal(formatDuration(null), '');
  assert.equal(parseDuration('3:33'), 213_000);
  assert.equal(parseDuration('3:73'), null);
  assert.equal(formatCompactNumber(1_250_000), '1.3M');
  assert.equal(formatCompactNumber(null), '');
  assert.equal(formatCompactCurrency(98_000.5), '$98K');
});

test('artists and comparing text', () => {
  assert.deepEqual(splitArtists('Queen,  David Bowie, '), ['Queen', 'David Bowie']);
  assert.deepEqual(splitArtists('Tyler, The Creator, Kali Uchis', ['Tyler, The Creator', 'Kali Uchis']),
    ['Tyler, The Creator', 'Kali Uchis']);
  assert.deepEqual(splitArtists('Tyler, The Creators', ['Tyler, The Creator']), ['Tyler', 'The Creators']);
  assert.equal(foldText('Café del Mar'), 'cafe del mar');
  assert.equal(normalizeText('Beyoncé – "Halo"!'), 'beyoncehalo');
  assert.notEqual(normalizeText('夜に駆ける'), normalizeText('群青'));
});

test('Spotify links', () => {
  const track = '4uLU6hMCjMI75M1A2tKUQC';
  const playlist = '37i9dQZF1DXcBWIGoYBM5M';
  assert.equal(spotifyTrackId(`https://open.spotify.com/intl-de/track/${track}?si=x`), track);
  assert.equal(spotifyTrackId(`spotify:track:${track}`), track);
  assert.equal(spotifyTrackId(`https://open.spotify.com/playlist/${playlist}`), null);
  for (const link of [`https://open.spotify.com/playlist/${playlist}?si=x`, `open.spotify.com/playlist/${playlist}`,
    `https://open.spotify.com/intl-pt-BR/playlist/${playlist}`, `spotify:playlist:${playlist}`]) {
    assert.equal(spotifyPlaylistId(link), playlist);
  }
  assert.equal(spotifyPlaylistId('https://example.com/playlist/abc'), null);
});

// ---------- card-fields.js ----------

test('field input is validated', () => {
  const cases = [
    ['release-date', '6/1984', '06/1984'], ['release-date', 'banana 13/99', undefined], ['release-date', ' ', ''],
    ['duration', '3:33', 213_000], ['duration', '213', undefined], ['duration', '', null],
    ['shazam-tags', ' 12 ', 12], ['shazam-tags', '0', 0], ['shazam-tags', '1.5', undefined], ['shazam-tags', '-1', undefined],
    ['peak-chart', '1', 1], ['peak-chart', '0', undefined],
    ['earnings', '10.5', 10.5], ['earnings', '1e3', undefined], ['earnings', '', null]
  ];
  for (const [id, text, value] of cases) assert.equal(field(id).parse(text), value, `${id}: "${text}"`);
  assert.equal(field('peak-chart').isValid(0), false);
  assert.equal(field('word-count').isValid('5'), false);
  assert.equal(customField({ key: 'custom-a', name: 'Mood' }).parse(` ${'x'.repeat(70)}`).length, 60);
});

test('custom datapoints and shown fields', () => {
  const [mood, other] = readCustomData([
    { key: 'custom-a', name: ' Mood ', icon: 'mood', value: 'Happy' }, { key: 'custom-a', name: 'Again' },
    { key: 'custom-b', name: 'Other', icon: 'unknown' }, { key: 'bad', name: 'Bad' }, null
  ]);
  assert.deepEqual(mood, { key: 'custom-a', name: 'Mood', icon: 'mood', value: 'Happy' });
  assert.ok(CUSTOM_DATA_ICONS.includes(other.icon));

  const row = { release_date: '1984', song_length: null, units_sold: 0, custom_data: [mood] };
  const ids = data => shownFields(data).map(({ id }) => id);
  assert.deepEqual(ids(row), ['release-date', 'units-sold', 'custom-a']);
  const selected_data = ['custom-a', 'duration', 'custom-gone', 'custom-a'];
  assert.deepEqual(ids({ ...row, selected_data }), ['custom-a', 'duration']);
  assert.equal(rowValue(row, customField(mood)), 'Happy');

  const song = { customData: { 'custom-a': 'Happy' } };
  setFieldValue(song, customField(mood), '');
  assert.deepEqual(song.customData, {});
  assert.equal(fieldValue(song, field('duration')), null);
});

test('card colors', () => {
  const palette = { printBackground: 'white', printForeground: 'black' };
  assert.deepEqual(cardColors('#F8E9E9', false, palette), { background: '#f8e9e9', foreground: '#42252c' });
  assert.equal(cardColors('red', false, palette).background, '#e8f1f8');
  assert.equal(cardColors('#f8e9e9', true, palette).background, 'white');
});

// ---------- cards-api.js ----------

const customTypes = [{ key: 'custom-a', name: 'Mood', icon: 'mood' }];
const song = {
  id: 'MockCard01', spotifyId: 's1', title: ' Song ', artists: ['A', 'B'], artist: 'A, B', primaryArtist: 'A', playlist: 'P',
  cardColor: '#f8e9e9', showSingleArtist: true, isBlackAndWhite: false, releaseDate: '06/1984', durationMs: 213_000,
  shazamTags: 5, spotifyStreams: null, unitsSold: null, peakChartPosition: 1, wordCount: null, estimatedEarningsUsd: 1.5,
  customData: { 'custom-a': 'Happy' }
};
const row = rowFromSong(song, { playlistName: 'P', customTypes, selectedIds: ['release-date'] });

test('songs and rows convert into each other', () => {
  assert.equal(row.song_length, '3:33');
  assert.equal(row.custom_data[0].value, 'Happy');
  assert.deepEqual(songFromRow(row), { ...song, title: 'Song' });
  assert.throws(() => songFromRow({ ...row, artists: 'A' }), hasCode('invalidArtists'));
});

// A Supabase client that answers with the given results, in order, and records the inserted rows and RPC calls.
function fakeDatabase(...answers) {
  const calls = [];
  const next = call => {
    calls.push(call);
    const answer = answers.shift();
    return Promise.resolve(typeof answer === 'function' ? answer(call) : answer);
  };
  return { calls, from: () => ({ insert: rows => ({ select: () => next(rows) }) }), rpc: (_name, args) => next(args) };
}
const failure = code => ({ data: null, error: { code, message: 'no' } });

test('inserting redraws taken IDs and falls back to the old schema', async () => {
  const saved = rows => ({ data: [...rows].reverse(), error: null });
  const db = fakeDatabase(failure('23505'), failure('PGRST204'), saved);
  const api = createCardsApi(db);
  const inserted = await api.insertCards([row, { ...row, title: 'Second' }], 'secret');
  assert.deepEqual(inserted.map(({ title }) => title), ['Song', 'Second']);
  assert.notEqual(db.calls[0][0].id, db.calls[1][0].id);
  assert.match(inserted[0].id, /^[A-Za-z0-9]{10}$/);
  assert.equal('custom_data' in db.calls[2][0], false);
  assert.equal(api.storesCardData(), false);
  await assert.rejects(createCardsApi(null).insertCards([row], 'secret'), hasCode('nodatabase'));
});

test('updating reports ownership, and an old database when the song is replaced', async () => {
  const db = fakeDatabase({ data: false, error: null }, failure('PGRST202'));
  const api = createCardsApi(db);
  assert.equal(await api.updateCard(row, 'secret'), false);
  assert.equal(db.calls[0].p_song_length, '3:33');
  await assert.rejects(api.updateCard({ ...row, custom_data: null }, 'secret', 's2'), isOldSchemaError);
  assert.equal(db.calls[1].p_custom_data, null);
});

// ---------- storage.js and library.js ----------

test('the library survives broken entries and keeps its order', () => {
  const broken = { id: 7 };
  const entry = (id, name) => ({ id, name, state: { sessionId: `s-${id}`, songs: [{ id: `card-${id}` }] } });
  localStorage.setItem('chrono.playlistLibrary',
    JSON.stringify({ version: 1, playlists: [entry('a', 'A'), broken, null, entry('b', 'B')] }));
  library.savePlaylist(entry('a', 'A2'));
  assert.deepEqual(library.readPlaylists().map(({ name }) => name), ['A2', 'B']);
  assert.equal(library.findSavedCard('card-b').sessionId, 's-b');
  library.updateSavedCard('card-b', saved => { saved.isrc = 'new'; });
  assert.equal(library.findPlaylist('b').state.songs[0].isrc, 'new');
  assert.equal(library.playlistSessionId('a', 'known'), 'known');
  library.savePlaylist({ id: 'old', name: 'Old', state: { songs: [{ id: 'card-old' }] } });
  localStorage.setItem('chrono_session_old', 's-old');
  assert.equal(library.findSavedCard('card-old').sessionId, 's-old');
  library.removePlaylist('a');
  assert.equal(localStorage.getItem('chrono_session_a'), null);
  assert.deepEqual(JSON.parse(localStorage.getItem('chrono.playlistLibrary')).playlists.slice(0, 2), [broken, null]);
  localStorage.setItem('chrono.playlistLibrary', '{broken');
  assert.throws(library.readPlaylists);
  assert.equal(library.findPlaylist('b'), null);
});

test('storage works from memory only while it is blocked', () => {
  localStorage.setItem('key', 'other tab');
  assert.equal(localStore.get('key'), 'other tab');
  localStorage.blocked = true;
  assert.equal(localStore.setJson('key', { a: 1 }), false);
  assert.deepEqual(localStore.getJson('key'), { a: 1 });
  localStorage.blocked = false;
  assert.equal(localStore.set('key', 'saved'), true);
  localStorage.setItem('key', 'newer');
  assert.equal(localStore.get('key'), 'newer');
});

// ---------- backup.js and backup-import.js ----------

const savedSong = (values = {}) => ({
  id: 'MockCard01', url: 'https://example.org/play/?id=MockCard01', title: 'Song', artist: 'Artist', primaryArtist: 'Artist',
  releaseDate: '6/1984', dateEdited: false, selected: true, cardColor: '#ff0000', ...values
});
const savedPlaylist = (id, name, { sessionId = `session-${id}`, songs = [savedSong()], settings = {} } = {}) =>
  ({ id, name, state: { version: 1, playlistId: id, sessionId, playlistName: name, playlistUrl: '', songs, settings } });
const fileText = content => JSON.stringify({ app: 'chrono', kind: 'backup', version: 1, playlists: [], settings: {}, ...content });
const setLibrary = (...playlists) => localStorage.setItem(library.LIBRARY_KEY, JSON.stringify({ version: 1, playlists }));
const importAll = content => {
  const { added, changed } = backupImport.compare(content);
  backupImport.write(backupImport.changesFor({ ...content, playlists: [...added, ...changed.map(({ playlist }) => playlist)] }));
};

test('an export holds what an import needs, but nothing unknown', async () => {
  const songs = [savedSong({ unsaved: true, customData: { 'custom-1': 'x', other: 'y' }, accessToken: 'secret' })];
  const entries = [savedPlaylist('a', 'Müsli & Mix!', { sessionId: null, songs }), { id: 'broken' }];
  localStorage.setItem('chrono_session_a', 'session-a');
  const { playlists, skipped } = backup.collectPlaylists(entries);
  assert.deepEqual([playlists.length, skipped, playlists[0].state.sessionId], [1, 1, 'session-a']);
  const date = new Date(2026, 0, 5);
  assert.equal(backup.createFile({ playlists, date }).name, 'chrono-müsli-mix.json');
  const file = backup.createFile({ playlists, settings: { language: 'de' }, date });
  assert.equal(file.name, 'chrono-backup-2026-01-05.json');
  assert.doesNotMatch(await file.text(), /secret|other|unsaved/); // an old file must not overwrite newer cards
  const read = await backupImport.readFile(file);
  assert.deepEqual(read, { playlists: JSON.parse(JSON.stringify(playlists)), settings: { language: 'de' } });
  assert.deepEqual(read.playlists[0].state.songs[0].customData, { 'custom-1': 'x' });
  const marked = backupImport.parse(fileText({ playlists: [savedPlaylist('a', 'A', { songs })] }));
  assert.ok(!('unsaved' in marked.playlists[0].state.songs[0]));
});

test('files that are no export, damaged or too new are refused as a whole', () => {
  const good = savedPlaylist('a', 'A');
  for (const [code, text] of [
    ['unreadable', '{broken'], ['foreign', '{}'], ['newer', fileText({ version: 2 })], ['empty', fileText({})],
    ['invalid', fileText({ kind: 'other' })], ['invalid', fileText({ playlists: [good, good] })],
    ['invalid', fileText({ playlists: [good, savedPlaylist('b', 'B', { songs: [] })] })],
    ['invalid', fileText({ playlists: [savedPlaylist('../a', 'A')] })],
    ['invalid', fileText({ playlists: [savedPlaylist('a', 'A', { songs: [savedSong({ id: 'x"><script>' })] })] })],
    ['invalid', fileText({ settings: { clipSeconds: 3601 } })], ['invalid', fileText({ settings: { language: 'fr' } })]
  ]) assert.throws(() => backupImport.parse(text), { name: 'BackupError', code }, text);
  // The settings of a file with one playlist do not count, and damaged own settings are not exported.
  assert.deepEqual(backupImport.parse(fileText({ kind: 'playlist', playlists: [good], settings: { language: 'de' } })).settings, {});
  assert.deepEqual(backupImport.usableSettings({ language: 'fr', clipSeconds: 30, flipToPlay: null }), { clipSeconds: 30 });
});

test('an import adds and replaces playlists and keeps all others', () => {
  const broken = { id: 7 };
  setLibrary(savedPlaylist('a', 'A'), broken, savedPlaylist('b', 'B', { settings: { searchQuery: 'x' } }), savedPlaylist('c', 'C'));
  const content = backupImport.parse(fileText({
    playlists: [savedPlaylist('a', 'A2', { sessionId: 'another-session' }), savedPlaylist('b', 'B'), savedPlaylist('d', 'D')],
    settings: { clipSeconds: 30 }
  }));
  const { added, identical, changed } = backupImport.compare(content);
  assert.deepEqual([added, identical].map(list => list.map(({ name }) => name)), [['D'], ['B']]);
  assert.deepEqual(changed.map(({ currentName, losesAccess }) => [currentName, losesAccess]), [['A', true]]);
  importAll(content);
  assert.deepEqual(library.readPlaylists().map(({ name }) => name), ['A2', 'B', 'C', 'D']);
  assert.deepEqual(library.readLibrary().playlists[1], broken);
  assert.equal(library.findPlaylist('b').state.settings.searchQuery, 'x'); // identical, so it was left alone
  assert.equal(localStorage.getItem('chrono_session_a'), 'another-session');
  assert.deepEqual(JSON.parse(localStorage.getItem('chrono.lastImport')).ids, ['d', 'a']);
  assert.equal(localStorage.getItem('chrono.clipSeconds'), '30');
});

test('an unfinished game keeps where the teams left their timelines', () => {
  const card = { spotify_id: 'a', artists: [] };
  const teams = [{ name: '', timeline: [0], slot: 1 }, { name: '', timeline: [1], slot: 2 }, { name: '', timeline: [2] }];
  const game = {
    version: 1, cards: Array(4).fill(card), keys: Array(4).fill({ text: '1', value: 1 }), teams, target: 5, activeTeam: 0, current: 3, deck: []
  };
  const read = backupImport.parse(fileText({ settings: { game } })).settings.game;
  assert.deepEqual(read.teams.map(({ slot }) => slot), [1, undefined, undefined]); // 2 is behind the end
});

test('an import that does not fit into the storage changes nothing', () => {
  const setItem = localStorage.setItem;
  localStorage.setItem = function (key, value) {
    const others = [...this.items].filter(([other]) => other !== key).reduce((sum, [, text]) => sum + text.length, 0);
    if (others + value.length > 100) throw new Error('full');
    setItem.call(this, key, value);
  };
  localStorage.setItem('shrinks', 'x'.repeat(80));
  localStorage.setItem('grows', 'x');
  const before = new Map(localStorage.items);
  // The old value of the first key only fits again once the second one is small.
  const changes = [['shrinks', 'y'], ['grows', 'y'.repeat(80)], ['new', 'y'.repeat(50)]];
  assert.throws(() => backupImport.write(changes), { code: 'storage' });
  assert.deepEqual(new Set(localStorage.items), new Set(before));
  localStorage.setItem(library.LIBRARY_KEY, '{broken');
  assert.throws(() => backupImport.compare({ playlists: [savedPlaylist('b', 'B')] }), { code: 'library' });
});

// ---------- i18n.js ----------

test('every text exists in English and German', async () => {
  const source = await readFile(new URL('../../js/i18n.js', import.meta.url), 'utf8');
  const [english, german] = source.split('\n  de: {').map(part => [...part.matchAll(/^    '([^']+)':/gm)].map(([, key]) => key));
  assert.ok(english.length > 300);
  assert.deepEqual(german, english);
});

// ---------- spotify-auth.js and spotify-api.js ----------

// Answers fetch with [status, body, headers] in order and records the requests.
function fakeFetch(...answers) {
  const requests = [];
  define('fetch', async (url, options) => {
    requests.push({ url, ...options });
    const [status, body = '', headers = {}] = answers.shift();
    if (!status) throw new TypeError('Failed to fetch');
    return new Response(status === 204 ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers });
  });
  return requests;
}
const auth = { getToken: async rejected => (rejected ? 'new' : 'old') };
const newAuth = () => createAuth({
  clientId: 'id', authorizeUrl: 'https://accounts.spotify.com/authorize?', redirectUri: 'http://localhost/', scope: 's',
  store: localStore, keys: { access: 'access', refresh: 'refresh', expires: 'exp' }
});

test('Retry-After is respected, and long waits fail at once', async () => {
  let requests = fakeFetch([429, '', { 'Retry-After': '0.02' }], [200, { ok: true }]);
  const started = Date.now();
  assert.deepEqual(await createSpotifyApi(auth)('/me'), { ok: true });
  assert.ok(Date.now() - started >= 15);
  assert.equal(requests.length, 2);

  fakeFetch([429, '', { 'Retry-After': '0' }], [429, '', { 'Retry-After': '0' }]);
  await assert.rejects(createSpotifyApi(auth)('/me'), hasCode('rate'));

  requests = fakeFetch([429, '', { 'Retry-After': '3600' }]);
  const request = createSpotifyApi(auth);
  await assert.rejects(request('/me'), hasCode('rate'));
  await assert.rejects(request('/other'), hasCode('rate'));
  assert.equal(requests.length, 1); // nothing is sent before the time is over
});

test('Spotify answers become results and error codes', async () => {
  const requests = fakeFetch([401], [200, { ok: true }]);
  assert.deepEqual(await createSpotifyApi(auth)('https://api.spotify.com/v1/next'), { ok: true });
  assert.deepEqual(requests.map(({ headers }) => headers.Authorization), ['Bearer old', 'Bearer new']);
  assert.equal(requests[0].url, 'https://api.spotify.com/v1/next');
  fakeFetch([204]);
  assert.equal(await createSpotifyApi(auth)('/me/player'), null);
  const cases = [
    [403, 'the user may not be registered', 'unregistered'], [403, 'Player command failed: Restriction violated', 'restricted'],
    [403, 'Premium required', 'forbidden'], [404, '', 'notfound'], [400, '', 'fail']
  ];
  for (const [status, body, code] of cases) {
    fakeFetch([status, body]);
    await assert.rejects(createSpotifyApi(auth)('/me/player/pause', { method: 'PUT' }), hasCode(code));
  }
});

test('a sign-in with other permissions than the page needs is not used', () => {
  const create = () => createAuth({
    clientId: 'id', authorizeUrl: 'https://accounts.spotify.com/authorize?', redirectUri: 'http://localhost/', scope: 'new',
    store: localStore, keys: { access: 'access', refresh: 'refresh', expires: 'exp', scope: 'scope' }
  });
  localStore.set('refresh', 'old');
  assert.equal(create().isSignedIn(), false);
  localStore.set('refresh', 'fresh');
  localStore.set('scope', 'new');
  assert.equal(create().isSignedIn(), true);
});

test('one refresh for all callers, and tokens of another tab are used', async () => {
  localStore.set('refresh', 'first');
  const signIn = newAuth();
  let requests = fakeFetch([200, { access_token: 'a1', refresh_token: 'second', expires_in: 3600 }]);
  assert.deepEqual(await Promise.all([signIn.getToken(), signIn.getToken()]), ['a1', 'a1']);
  assert.equal(requests.length, 1);
  assert.equal(localStore.get('refresh'), 'second');

  // Another tab stores new tokens while this one is refused.
  localStore.set('exp', 0);
  requests = [];
  define('fetch', async () => {
    requests.push(1);
    localStorage.setItem('refresh', 'third');
    localStorage.setItem('access', 'a2');
    localStorage.setItem('exp', Date.now() + 60_000);
    return new Response('{}', { status: 400 });
  });
  assert.equal(await signIn.getToken(), 'a2');
  assert.equal(requests.length, 1);
  signIn.forget();
  assert.equal(signIn.isSignedIn(), false);
  await assert.rejects(signIn.getToken(), hasCode('auth'));
});

test('signing in and returning', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); // login() waits seconds for a navigation that never comes here
  define('location', { href: '' });
  define('history', { replaceState: () => {} });
  const signIn = newAuth();
  await signIn.login({ pending: { pendingView: 'game', pendingTrack: '' }, chooseAccount: true });
  const sent = new URL(location.href).searchParams;
  assert.equal(sent.get('show_dialog'), 'true');
  assert.equal(localStore.get('pendingView'), 'game');
  assert.equal(sent.get('state'), localStore.get('state'));

  const requests = fakeFetch([200, { access_token: 'a', refresh_token: 'r', expires_in: 3600 }]);
  assert.equal(await signIn.finishLogin(new URLSearchParams('id=x')), false);
  assert.equal(await signIn.finishLogin(new URLSearchParams({ code: 'c', state: sent.get('state') })), true);
  assert.ok(requests[0].body.get('code_verifier').length >= 43);
  assert.equal(signIn.isSignedIn(), true);
  await assert.rejects(signIn.finishLogin(new URLSearchParams({ code: 'c', state: 'wrong' })), hasCode('unverified'));
});

// ---------- .github/build-site.mjs ----------

test('staging builds say which pull request they show, the live site does not', async t => {
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const out = await mkdtemp(join(tmpdir(), 'chrono-site-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  const env = {
    ...process.env, SUPABASE_URL: 'https://example.test', SUPABASE_PUBLISHABLE_KEY: 'key',
    SPOTIFY_CLIENT_ID: 'client', HOSTNAME: 'example.test', GITHUB_REPOSITORY: 'owner/chrono'
  };
  const build = async (name, ...staged) => {
    const target = join(out, name);
    execFileSync(process.execPath, [join(root, '.github/build-site.mjs'), root, target, 'abcdef123456', ...staged], { env });
    const read = file => readFile(join(target, file), 'utf8');
    return {
      pages: await Promise.all(['index.html', 'create/index.html', 'play/index.html'].map(read)),
      styles: await read('v/abcdef123456/assets/site.css')
    };
  };

  const pullRequest = await build('pr', '76');
  for (const page of pullRequest.pages) {
    assert.match(page, /href="https:\/\/github\.com\/owner\/chrono\/pull\/76">Staging · PR #76 · abcdef1</);
  }
  assert.match(pullRequest.styles, /\.staging-label/);

  const main = await build('main', 'main');
  for (const page of main.pages) assert.match(page, />Staging · main · abcdef1</);

  const live = await build('live');
  for (const text of [...live.pages, live.styles]) assert.doesNotMatch(text, /staging-label/);
});
