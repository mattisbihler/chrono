// Tests of the player of the play page (play/player.js, play/devices.js) with a small fake Spotify and
// mocked time, without a browser: node --test dev/tests/player.test.mjs
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { createSpotifyApi } from '../../js/spotify-api.js';
import { SpotifyError } from '../../js/spotify-auth.js';
import { createDevices } from '../../play/devices.js';
import { createPlayer } from '../../play/player.js';

const SONG = 'spotify:track:one';
const NEXT_SONG = 'spotify:track:two';
const LAPTOP = { id: 'laptop', name: 'Laptop', type: 'Computer', is_active: true };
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

// A Spotify with one song and one device. refuse: path without parameters -> error code of its next answers.
function setup() {
  const spotify = { devices: [LAPTOP], uri: null, playing: false, startedAt: 0, delayMs: 0, refuse: {}, commands: [] };
  const seen = { errors: [], clipEnds: 0 };

  async function request(path, { method = 'GET', body } = {}) {
    const name = path.split('?')[0];
    if (method === 'PUT') spotify.commands.push(name.split('/').pop());
    if (spotify.delayMs) await new Promise(resolve => setTimeout(resolve, spotify.delayMs));
    if (spotify.refuse[name]) throw new SpotifyError(spotify.refuse[name]);
    if (name === '/me/player/devices') return { devices: spotify.devices };
    if (name.startsWith('/tracks/')) return { is_playable: true };
    if (method === 'GET') {
      if (!spotify.devices.length || !spotify.uri) return null;
      return {
        is_playing: spotify.playing, progress_ms: Date.now() - spotify.startedAt, item: { uri: spotify.uri, duration_ms: 200_000 }
      };
    }
    if (!spotify.devices.length) throw new SpotifyError('notfound', { status: 404 });
    if (name.endsWith('/pause')) spotify.playing = false;
    if (name.endsWith('/play')) {
      spotify.playing = true;
      if (body) Object.assign(spotify, { uri: body.uris[0], startedAt: Date.now() - (body.position_ms ?? 0) });
    }
    return null;
  }

  const player = createPlayer({
    request,
    devices: createDevices({ request, ownType: 'Computer', openApp: () => false }),
    onChange() {},
    onError: error => seen.errors.push(error.code),
    onClipEnd() { seen.clipEnds += 1; },
    onTrack() {}
  });
  return { player, spotify, seen, phase: () => player.state().phase };
}

async function playing() {
  const all = setup();
  all.player.load(SONG);
  await all.player.start();
  await pass(3000);
  return all;
}

test('starts, pauses and goes on', async () => {
  const { player, spotify, phase } = setup();
  player.load(SONG);
  assert.equal(phase(), 'idle');
  const started = player.start();
  assert.equal(phase(), 'starting');
  assert.equal(await started, true);
  assert.deepEqual([phase(), player.state().confirmed, spotify.uri], ['playing', false, SONG]);
  await pass(1000);
  assert.equal(player.state().confirmed, true);
  await player.pause();
  assert.deepEqual([phase(), spotify.playing], ['paused', false]);
  await player.play();
  assert.deepEqual([phase(), spotify.playing], ['playing', true]);
  assert.deepEqual(spotify.commands, ['play', 'pause', 'play']);
});

test('a song that is replaced while it starts leaves no trace', async () => {
  const { player, spotify, seen, phase } = setup();
  spotify.delayMs = 300;
  player.load(SONG);
  const first = player.start();
  await pass(100);
  const stopped = player.stop();
  player.load(NEXT_SONG);
  const second = player.start();
  await pass(5000);
  assert.deepEqual([await first, await second], [false, true]);
  await stopped;
  assert.deepEqual([phase(), player.state().uri, spotify.uri, spotify.playing], ['playing', NEXT_SONG, NEXT_SONG, true]);
  assert.deepEqual(seen.errors, []);
});

test('a song that does not start silences the one before it, but no music from elsewhere', async () => {
  for (const [heard, commands] of [[SONG, ['play', 'play', 'pause']], ['spotify:track:elsewhere', ['play', 'play']]]) {
    const { player, spotify, phase } = await playing();
    spotify.uri = heard;
    spotify.refuse['/me/player/play'] = 'fail';
    player.load(NEXT_SONG);
    await assert.rejects(player.start(), { code: 'fail' });
    await pass(1000);
    assert.deepEqual([phase(), spotify.commands], ['idle', commands]);
  }
});

test('pausing what is already paused is no error', async () => {
  const { player, spotify, phase } = await playing();
  spotify.refuse['/me/player/pause'] = 'restricted';
  assert.equal(await player.pause(), true);
  assert.equal(phase(), 'paused');
});

test('a pause that fails is taken back, without a jump in the progress', async () => {
  const { player, spotify, phase } = await playing();
  const before = player.progress();
  spotify.refuse['/me/player/pause'] = 'forbidden';
  await assert.rejects(player.pause(), { code: 'forbidden' });
  assert.equal(phase(), 'playing');
  assert.ok(Math.abs(player.progress() - before) < 0.001);
});

test('a pause without a device stays a pause, and nothing starts on its own', async () => {
  const { player, spotify, seen, phase } = await playing();
  Object.assign(spotify, { devices: [], playing: false });
  await player.pause();
  spotify.devices = [LAPTOP];
  await pass(10_000);
  assert.deepEqual([phase(), player.state().retryOnReturn], ['paused', false]);
  assert.deepEqual([spotify.commands, seen.errors], [['play', 'pause'], []]);
});

test('the play length stops the song, and Play starts it again', async () => {
  const { player, spotify, seen, phase } = await playing();
  player.setClipLength(5);
  await pass(3000);
  assert.deepEqual([phase(), seen.clipEnds, spotify.playing], ['paused', 1, false]);
  await player.play();
  await pass(1000);
  assert.ok(Date.now() - spotify.startedAt < 2000);
});

test('the play length says nothing about a song that is already gone', async () => {
  const { player, spotify, seen } = await playing();
  spotify.delayMs = 500;
  player.setClipLength(4);
  while (!spotify.commands.includes('pause')) await pass(50);
  void player.stop();
  await pass(3000);
  assert.deepEqual([seen.clipEnds, player.state().phase], [0, 'idle']);
});

test('a lost connection comes back on the same device, or is reported', async () => {
  const { player, spotify, seen, phase } = await playing();
  spotify.devices = [{ ...LAPTOP, id: 'phone', type: 'Smartphone' }];
  spotify.uri = null;
  await pass(5000);
  assert.deepEqual(spotify.commands, ['play']); // never on another device
  spotify.devices = [{ ...LAPTOP, id: 'laptop-after-restart' }];
  await pass(3000);
  assert.deepEqual([phase(), spotify.uri, seen.errors], ['playing', SONG, []]);
  spotify.devices = [];
  await pass(12_000);
  assert.deepEqual([phase(), player.state().retryOnReturn, seen.errors], ['idle', true, ['noowndevice']]);
});

test('a long wait asked for by Spotify fails at once, and nothing is sent before it is over', async () => {
  const fetched = mock.method(globalThis, 'fetch', async () => new Response('', { status: 429, headers: { 'Retry-After': '3600' } }));
  try {
    const request = createSpotifyApi({ getToken: async () => 'token' });
    const devices = createDevices({ request, ownType: 'Computer', openApp: () => false });
    const player = createPlayer({ request, devices, onChange() {}, onError() {}, onClipEnd() {}, onTrack() {} });
    player.load(SONG);
    await assert.rejects(player.start(), { code: 'rate' });
    await assert.rejects(player.play(), { code: 'rate' });
    assert.equal(fetched.mock.callCount(), 1);
    assert.equal(player.state().phase, 'idle');
  } finally {
    fetched.mock.restore();
  }
});
