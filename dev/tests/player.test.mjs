// Tests of the player of the play page (play/player.js, play/web-player.js, play/devices.js) with a small
// fake Spotify and mocked time, without a browser: node --test dev/tests/player.test.mjs
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createSpotifyApi } from '../../js/spotify-api.js';
import { SpotifyError } from '../../js/spotify-auth.js';
import { createDevices } from '../../play/devices.js';
import { createPlayer } from '../../play/player.js';
import { createWebPlayer } from '../../play/web-player.js';

const SONG = 'spotify:track:one';
const NEXT_SONG = 'spotify:track:two';
const now = performance.now;

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] });
  performance.now = () => Date.now();
});
afterEach(() => {
  mock.timers.reset();
  performance.now = now;
});

const settle = () => new Promise(resolve => setImmediate(resolve));
async function pass(milliseconds) {
  await settle();
  for (let time = 0; time < milliseconds; time += 50) {
    mock.timers.tick(50);
    await settle();
  }
}

// A Spotify with one song and the SDK's player in the page.
// refuse: path without parameters -> error code of its next answers. tracks: uri -> more details of a song.
// silent: play commands are accepted without playing. blocked: the browser does not let sound start.
// forgotten: the player lost the song and Spotify does not know it, until it connects again.
// slowUntil: the time until which the player still reports the song as paused. offline: it cannot connect.
function setup() {
  const spotify = {
    uri: null, playing: false, startedAt: 0, position: 0, delayMs: 0, slowUntil: 0, tracks: {}, refuse: {}, commands: [],
    registered: false, silent: false, blocked: false, forgotten: false, offline: false, connects: 0, listeners: {}
  };
  const seen = { errors: [], recoveries: 0, clipEnds: 0 };
  const position = () => (spotify.playing ? Date.now() - spotify.startedAt : spotify.position);
  const state = () => (!spotify.uri || !spotify.registered || spotify.forgotten ? null : {
    paused: !spotify.playing || Date.now() < spotify.slowUntil,
    position: position(),
    duration: 200_000,
    track_window: { current_track: { uri: spotify.uri, ...spotify.tracks[spotify.uri] } }
  });
  spotify.emit = (name, value) => spotify.listeners[name]?.(value);
  spotify.change = () => spotify.emit('player_state_changed', state());
  spotify.pause = () => Object.assign(spotify, { position: position(), playing: false });

  class Player {
    addListener(name, listener) { spotify.listeners[name] = listener; }
    async connect() {
      if (spotify.offline) return false;
      spotify.connects += 1;
      setTimeout(() => {
        Object.assign(spotify, { registered: true, forgotten: false });
        spotify.emit('ready', { device_id: 'page' });
      }, 100);
      return true;
    }
    disconnect() { spotify.registered = false; spotify.pause(); }
    async pause() { spotify.commands.push('pause'); spotify.pause(); }
    async resume() {
      spotify.commands.push('resume');
      if (!spotify.forgotten && !spotify.blocked) Object.assign(spotify, { playing: true, startedAt: Date.now() - spotify.position });
    }
    async getCurrentState() { return state(); }
  }

  async function request(path, { method = 'GET', body } = {}) {
    const name = path.split('?')[0];
    if (method === 'PUT') spotify.commands.push('play');
    if (spotify.delayMs) await new Promise(resolve => setTimeout(resolve, spotify.delayMs));
    if (spotify.refuse[name]) throw new SpotifyError(spotify.refuse[name]);
    if (name.startsWith('/tracks/')) return { is_playable: true };
    if (name === '/me') return {};
    if (!spotify.registered || spotify.forgotten) throw new SpotifyError('notfound', { status: 404 });
    if (!spotify.silent) {
      const ms = body.position_ms ?? 0;
      Object.assign(spotify, { uri: body.uris[0], position: ms, startedAt: Date.now() - ms, playing: !spotify.blocked });
    }
    return null;
  }

  const web = createWebPlayer({ loadSdk: async () => ({ Player }), getToken: async () => 'token', request });
  const player = createPlayer({
    request,
    web,
    onChange() {},
    onError: error => seen.errors.push(error.code),
    onRecover() { seen.recoveries += 1; },
    onClipEnd() { seen.clipEnds += 1; },
    onTrack() {}
  });
  return { player, web, spotify, seen, phase: () => player.state().phase };
}

// Waits for a command while time passes.
async function done(promise, milliseconds = 1000) {
  promise.catch(() => {}); // the caller gets the error
  await pass(milliseconds);
  return promise;
}

async function playing() {
  const all = setup();
  all.player.load(SONG);
  await done(all.player.start());
  await pass(3000);
  return all;
}

const plays = spotify => spotify.commands.filter(name => name === 'play').length;

test('starts, pauses and goes on', async () => {
  const { player, spotify, phase } = setup();
  player.load(SONG);
  assert.equal(phase(), 'idle');
  const started = player.start();
  assert.equal(phase(), 'starting');
  assert.equal(await done(started), true);
  assert.deepEqual([phase(), player.state().confirmed, spotify.uri], ['playing', true, SONG]);
  await done(player.pause());
  assert.deepEqual([phase(), spotify.playing], ['paused', false]);
  await done(player.play());
  assert.deepEqual([phase(), spotify.playing], ['playing', true]);
  assert.deepEqual(spotify.commands, ['play', 'pause', 'resume']);
});

test('a player that forgot the song during a pause gets it again, from where it was', async () => {
  const { player, spotify, seen, phase } = await playing();
  await done(player.pause());
  spotify.forgotten = true;
  await done(player.play(), 8000);
  assert.deepEqual([phase(), spotify.playing, spotify.connects, seen.errors], ['playing', true, 2, []]);
  assert.ok(Date.now() - spotify.startedAt > 3000, 'the song started over');
});

test('a song that is replaced while it starts leaves no trace', async () => {
  const { player, spotify, seen, phase } = setup();
  spotify.delayMs = 300;
  player.load(SONG);
  const first = player.start();
  await pass(200);
  const stopped = player.stop();
  player.load(NEXT_SONG);
  const second = player.start();
  await pass(5000);
  assert.deepEqual([await first, await second], [false, true]);
  await stopped;
  assert.deepEqual([phase(), player.state().uri, spotify.uri, spotify.playing], ['playing', NEXT_SONG, NEXT_SONG, true]);
  assert.deepEqual(seen.errors, []);
});

test('a song that starts after it was stopped is paused', async () => {
  const { player, spotify } = await playing();
  await done(player.stop());
  Object.assign(spotify, { playing: true });
  spotify.change();
  await pass(100);
  assert.equal(spotify.playing, false);
});

test('a song that does not start silences the one before it', async () => {
  const { player, spotify, phase } = await playing();
  spotify.refuse['/me/player/play'] = 'fail';
  player.load(NEXT_SONG);
  await assert.rejects(done(player.start()), { code: 'fail' });
  await pass(1000);
  assert.deepEqual([phase(), spotify.playing], ['idle', false]);
});

test('a slow start reports no old song as the new one', async () => {
  const { player, spotify, seen, phase } = await playing();
  spotify.silent = true;
  player.load(NEXT_SONG);
  await done(player.start(), 500);
  spotify.playing = true; // still the song before
  await pass(20_000);
  assert.deepEqual([phase(), seen.errors], ['idle', ['notplaying']]);
});

test('a song that plays late removes the error', async () => {
  const { player, spotify, seen, phase } = setup();
  spotify.silent = true;
  player.load(SONG);
  await done(player.start());
  await pass(12_000);
  assert.deepEqual([phase(), seen.errors], ['idle', ['notplaying']]);
  Object.assign(spotify, { uri: SONG, playing: true, startedAt: Date.now() });
  await pass(3000);
  assert.deepEqual([phase(), seen.recoveries], ['playing', 1]);
});

test('a browser that wants a tap leaves the song ready to play', async () => {
  for (const announces of [true, false]) {
    const { player, spotify, seen, phase } = setup();
    spotify.blocked = true;
    player.load(SONG);
    await done(player.start());
    if (announces) spotify.emit('autoplay_failed', null);
    await pass(6000);
    assert.deepEqual([phase(), seen.errors, plays(spotify)], ['paused', [], 1]);
    spotify.blocked = false;
    await done(player.play());
    assert.deepEqual([phase(), spotify.playing], ['playing', true]);
  }
});

test('recognizes the version of a song for another country', async () => {
  const { player, spotify, seen, phase } = setup();
  spotify.tracks = { 'spotify:track:linked': { linked_from: { uri: SONG } } };
  player.load(SONG);
  await done(player.start(), 100);
  spotify.uri = 'spotify:track:linked';
  await pass(5000);
  assert.deepEqual([phase(), seen.errors, plays(spotify)], ['playing', [], 1]);
});

test('a pause that fails is taken back, without a jump in the progress', async () => {
  const { player, web, phase } = await playing();
  const before = player.progress();
  web.pause = async () => { throw new SpotifyError('fail'); };
  await assert.rejects(player.pause(), { code: 'fail' });
  assert.equal(phase(), 'playing');
  assert.ok(Math.abs(player.progress() - before) < 0.001);
});

test('the play length stops the song, and Play starts it again', async () => {
  const { player, spotify, seen, phase } = await playing();
  player.setClipLength(5);
  await pass(3000);
  assert.deepEqual([phase(), seen.clipEnds, spotify.playing], ['paused', 1, false]);
  await done(player.play());
  assert.ok(Date.now() - spotify.startedAt < 2000);
});

test('a lost connection is restored, or reported', async () => {
  const { player, spotify, seen, phase } = await playing();
  const drop = () => {
    spotify.pause();
    spotify.registered = false;
    spotify.emit('not_ready', { device_id: 'page' });
  };
  drop();
  await pass(3000);
  assert.deepEqual([phase(), spotify.playing, seen.errors], ['playing', true, []]);
  spotify.offline = true;
  drop();
  await pass(12_000);
  assert.deepEqual([phase(), player.state().retryOnReturn, seen.errors], ['idle', true, ['noplayer']]);
});

test('a lost connection that nobody reports is noticed', async () => {
  const { spotify, phase } = await playing();
  spotify.forgotten = true;
  await pass(15_000);
  assert.deepEqual([phase(), spotify.connects, spotify.playing], ['playing', 2, true]);
});

test('a pause from the lock screen stays a pause', async () => {
  const { spotify, seen, phase } = await playing();
  spotify.pause();
  spotify.change();
  await pass(10_000);
  assert.deepEqual([phase(), plays(spotify), seen.errors], ['paused', 1, []]);
});

test('an account that cannot play is told, also without a song', async () => {
  for (const [answer, code] of [[undefined, 'premium'], ['unregistered', 'unregistered']]) {
    const { web, spotify } = setup();
    if (answer) spotify.refuse['/me'] = answer;
    const connected = assert.rejects(web.connect(), { code });
    await settle();
    spotify.emit('account_error', { message: '' });
    await connected;
  }
});

test('a long wait asked for by Spotify fails at once, and nothing is sent before it is over', async () => {
  const fetched = mock.method(globalThis, 'fetch', async () => new Response('', { status: 429, headers: { 'Retry-After': '3600' } }));
  try {
    const request = createSpotifyApi({ getToken: async () => 'token' });
    const web = { connect: async () => 'page' };
    web.play = async () => { await request('/me/player/play', { method: 'PUT' }); return true; };
    web.pause = async () => {};
    const player = createPlayer({ request, web, onChange() {}, onError() {}, onClipEnd() {}, onTrack() {} });
    player.load(SONG);
    await assert.rejects(player.start(), { code: 'rate' });
    await assert.rejects(player.play(), { code: 'rate' });
    assert.equal(fetched.mock.callCount(), 1);
    assert.equal(player.state().phase, 'idle');
  } finally {
    fetched.mock.restore();
  }
});

// A speaker as the Web API sees it, and the page's own player, which must not be touched.
function speaker() {
  const spotify = { item: { uri: 'spotify:track:other' }, playing: true, commands: [], refuse: null };
  async function request(path, { method = 'GET', body } = {}) {
    if (method === 'GET') return { device: { id: 'speaker' }, item: spotify.item, is_playing: spotify.playing, progress_ms: 0 };
    spotify.commands.push(path.split('?')[0].split('/').pop());
    if (spotify.refuse) throw new SpotifyError(spotify.refuse, { status: 404 });
    if (body?.uris) spotify.next = { uri: body.uris[0], duration_ms: 200_000 };
    return null;
  }
  const web = { connect: async () => 'page', pause: async () => assert.fail('the page does not play') };
  const devices = createDevices({ request, web, choice: 'speaker' });
  return { devices, web, spotify };
}

test('another device: the song that played there before is not taken for the new one', async () => {
  const { devices, spotify } = speaker();
  assert.equal(await devices.state(), null);
  await devices.play(SONG, 0, () => true);
  assert.equal(await devices.state(), null); // Spotify still names the song before
  spotify.item = spotify.next;
  assert.equal((await devices.state()).uri, SONG);
  spotify.item = { uri: 'spotify:track:other' }; // skipped on the device itself
  assert.equal((await devices.state()).uri, 'spotify:track:other');
});

test('another device: what the page\'s own player reports does not count', async () => {
  const { devices, web } = speaker();
  devices.onState = () => assert.fail('reported');
  devices.onError = () => assert.fail('reported');
  web.onState(null);
  web.onError(new SpotifyError('premium'));
});

test('another device: one that stays away is told, and there is nothing to pause on it', async () => {
  const { devices, spotify } = speaker();
  spotify.refuse = 'notfound';
  await assert.rejects(done(devices.play(SONG, 0, () => true), 5000), { code: 'deviceunavailable' });
  assert.equal(spotify.commands.filter(name => name === 'play').length, 5);
  await devices.pause();
});

// A speaker that does what it is told only after wakeMs, and the player that uses it. asleep: it ignores
// play commands until playback was moved to it. failures: server errors before a play command works.
function playerOnSpeaker({ wakeMs = 0, asleep = false, failures = 0 } = {}) {
  const spotify = { uri: null, playing: false, asleep, failures, plays: 0 };
  const errors = [];
  const later = change => setTimeout(() => Object.assign(spotify, change), wakeMs);
  async function request(path, { method = 'GET', body } = {}) {
    const name = path.split('?')[0];
    if (name.startsWith('/tracks/')) return { is_playable: true };
    if (method === 'GET') {
      return spotify.uri && { device: { id: 'speaker' }, item: { uri: spotify.uri, duration_ms: 200_000 }, is_playing: spotify.playing, progress_ms: 0 };
    }
    if (name === '/me/player') spotify.asleep = false;
    else if (name.endsWith('/pause')) later({ playing: false });
    else {
      spotify.plays += 1;
      if (spotify.failures > 0) {
        spotify.failures -= 1;
        throw new SpotifyError('fail', { status: 502 });
      }
      if (!spotify.asleep) later({ playing: true, ...(body?.uris ? { uri: body.uris[0] } : {}) });
    }
    return null;
  }
  const web = { connect: async () => 'page', pause: async () => {} };
  const devices = createDevices({ request, web, choice: 'speaker' });
  const player = createPlayer({ request, web: devices, onChange() {}, onError: error => errors.push(error.code), onRecover() {}, onClipEnd() {}, onTrack() {} });
  player.load(SONG);
  return { player, spotify, errors };
}

test('another device: a slow one gets the time it needs, to start and to go on', async () => {
  const { player, spotify, errors } = playerOnSpeaker({ wakeMs: 7000 });
  await done(player.start());
  await pass(12_000);
  assert.deepEqual([player.state().phase, player.state().confirmed, spotify.plays, errors], ['playing', true, 1, []]);
  await done(player.pause());
  await pass(8000);
  await done(player.play(), 10_000);
  assert.deepEqual([player.state().phase, spotify.playing, spotify.plays, errors], ['playing', true, 2, []]);
});

test('another device: playback is moved to one that ignores the song, before it is sent again', async () => {
  const { player, spotify, errors } = playerOnSpeaker({ asleep: true });
  await done(player.start());
  await pass(20_000);
  assert.deepEqual([player.state().phase, spotify.playing, spotify.plays, errors], ['playing', true, 2, []]);
});

test('another device: server errors while it wakes up are retried', async () => {
  const { player, spotify, errors } = playerOnSpeaker({ failures: 2 });
  assert.equal(await done(player.start(), 5000), true);
  await pass(3000);
  assert.deepEqual([player.state().phase, spotify.playing, errors], ['playing', true, []]);
});
