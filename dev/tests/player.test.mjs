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
// reportsFrom: the time until which it still names the song before. tracks: uri -> more details of a song.
// leftover: without a device, it reports its song as paused. silent: it accepts play commands without playing.
function setup() {
  const spotify = { devices: [LAPTOP], uri: null, playing: false, startedAt: 0, delayMs: 0, reportsFrom: 0, tracks: {}, refuse: {}, commands: [] };
  const seen = { errors: [], recoveries: 0, clipEnds: 0 };

  async function request(path, { method = 'GET', body } = {}) {
    const name = path.split('?')[0];
    if (method === 'PUT') spotify.commands.push(name.split('/').pop());
    if (spotify.delayMs) await new Promise(resolve => setTimeout(resolve, spotify.delayMs));
    if (spotify.refuse[name]) throw new SpotifyError(spotify.refuse[name]);
    if (name === '/me/player/devices') return { devices: spotify.devices };
    if (name.startsWith('/tracks/')) return { is_playable: true, ...spotify.tracks[`spotify:track:${name.split('/').pop()}`] };
    if (method === 'GET') {
      const uri = Date.now() < spotify.reportsFrom ? spotify.uriBefore : spotify.uri;
      if (!uri || (!spotify.devices.length && !spotify.leftover)) return null;
      return {
        device: spotify.devices[0], is_playing: spotify.playing && spotify.devices.length > 0, progress_ms: Date.now() - spotify.startedAt, item: { uri, duration_ms: 200_000, ...spotify.tracks[uri] }
      };
    }
    if (!spotify.devices.length || (spotify.gone && path.endsWith(`=${spotify.gone}`))) throw new SpotifyError('notfound', { status: 404 });
    if (name.endsWith('/pause')) spotify.playing = false;
    if (name.endsWith('/play') && !spotify.silent) {
      spotify.playing = true;
      if (body) Object.assign(spotify, { uri: body.uris[0], startedAt: Date.now() - (body.position_ms ?? 0) });
    }
    return null;
  }

  const devices = createDevices({ request, ownType: 'Computer', openApp: () => false });
  const player = createPlayer({
    request,
    devices,
    onChange() {},
    onError: error => seen.errors.push(error.code),
    onRecover() { seen.recoveries += 1; },
    onClipEnd() { seen.clipEnds += 1; },
    onTrack() {}
  });
  return { player, devices, spotify, seen, phase: () => player.state().phase };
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

test('an error about the device is no error while the song plays', async () => {
  const { player, spotify, seen, phase } = await playing();
  spotify.refuse['/me/player/play'] = 'notfound';
  spotify.uri = NEXT_SONG; // Spotify started it anyway
  player.load(NEXT_SONG);
  const started = player.start();
  await pass(20_000);
  assert.equal(await started, true);
  assert.deepEqual([phase(), player.state().foreign, spotify.playing, seen.errors], ['playing', false, true, []]);
});

test('a song that Spotify reports late removes the error, and is not paused as the one before it', async () => {
  const { player, spotify, seen, phase } = await playing();
  Object.assign(spotify, { uriBefore: SONG, reportsFrom: Date.now() + 14_000 });
  player.load(NEXT_SONG);
  await player.start();
  await pass(12_000);
  assert.deepEqual([phase(), seen.errors], ['idle', ['notplaying']]);
  await pass(6000);
  assert.deepEqual([phase(), seen.recoveries, spotify.playing], ['playing', 1, true]);
  assert.ok(!spotify.commands.includes('pause'));
});

test('a song that never takes over silences the one before it in the end', async () => {
  const { player, spotify, seen, phase } = await playing();
  Object.assign(spotify, { uriBefore: SONG, reportsFrom: Infinity });
  player.load(NEXT_SONG);
  await player.start();
  await pass(30_000);
  assert.deepEqual([phase(), seen.errors, spotify.commands.filter(name => name === 'pause')], ['idle', ['notplaying'], ['pause']]);
});

test('a song that starts although Spotify refused it is not paused while the one before it is still reported', async () => {
  const { player, spotify, seen, phase } = await playing();
  spotify.refuse['/me/player/play'] = 'notfound';
  Object.assign(spotify, { uri: NEXT_SONG, uriBefore: SONG, reportsFrom: Date.now() + 8000 });
  player.load(NEXT_SONG);
  const started = assert.rejects(player.start(), { code: 'noowndevice' });
  await pass(15_000);
  await started;
  assert.deepEqual([phase(), seen.recoveries, spotify.playing], ['playing', 1, true]);
  assert.ok(!spotify.commands.includes('pause'));
});

test('stopping after an error silences what may still be heard, but no music from elsewhere and no newer song', async () => {
  const stopped = async (heard, pauses) => {
    const { player, spotify, phase } = await playing();
    spotify.refuse['/me/player/play'] = 'notfound';
    player.load(NEXT_SONG);
    const started = assert.rejects(player.start(), { code: 'noowndevice' });
    await pass(6000);
    await started;
    spotify.uri = heard;
    spotify.refuse = {};
    spotify.delayMs = 200;
    void player.stop();
    player.load('spotify:track:three');
    void player.start();
    await pass(5000);
    assert.equal(spotify.commands.filter(name => name === 'pause').length, pauses, heard);
    assert.deepEqual([phase(), spotify.uri, spotify.playing, spotify.commands.at(-1)], ['playing', 'spotify:track:three', true, 'play']);
  };
  await stopped(SONG, 1);
  await stopped(NEXT_SONG, 1);
  await stopped('spotify:track:elsewhere', 0);
});

test('stopping a song that Spotify accepted but does not report yet pauses it', async () => {
  const { player, spotify, seen } = setup();
  Object.assign(spotify, { uriBefore: 'spotify:track:elsewhere', reportsFrom: Infinity });
  player.load(SONG);
  await player.start();
  while (!seen.errors.length) await pass(50);
  await player.stop();
  assert.equal(spotify.playing, false);
});

test('recognizes the version of a song for another country, but no other song', async () => {
  const LINKED = 'spotify:track:linked';
  const song = { name: 'Song', artists: [{ id: 'artist' }] };
  for (const [name, foreign] of [['Song', false], ['Another song', true]]) {
    const { player, spotify, seen } = await playing();
    spotify.tracks = { [NEXT_SONG]: song, [LINKED]: { ...song, name } };
    player.load(NEXT_SONG);
    await player.start();
    await pass(3000);
    spotify.uri = LINKED;
    await pass(3000);
    assert.deepEqual([player.state().foreign, seen.errors], [foreign, []]);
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

test('a lost connection that Spotify reports as a pause is restored, or reported without pressing Play', async () => {
  for (const [returns, result] of [[true, ['playing', []]], [false, ['idle', ['noowndevice']]]]) {
    const { player, spotify, seen, phase } = await playing();
    Object.assign(spotify, { devices: [], leftover: true });
    await pass(5000);
    if (returns) spotify.devices = [LAPTOP];
    await pass(8000);
    assert.deepEqual([phase(), seen.errors], result);
    assert.equal(player.state().retryOnReturn, !returns);
  }
});

test('a pause in the Spotify app stays a pause', async () => {
  const { spotify, seen, phase } = await playing();
  spotify.playing = false;
  await pass(10_000);
  assert.deepEqual([phase(), spotify.commands, seen.errors], ['paused', ['play'], []]);
});

test('going on without any sound is tried once more, then reported', async () => {
  const { player, spotify, seen, phase } = await playing();
  await player.pause();
  spotify.silent = true;
  await player.play();
  await pass(10_000);
  assert.deepEqual([phase(), seen.errors], ['idle', ['notplaying']]);
  assert.equal(spotify.commands.filter(name => name === 'play').length, 3);
});

test('a listed device that sleeps gets time to answer, also after the page was loaded again', async () => {
  const { player, spotify, phase } = setup();
  spotify.refuse = { '/me/player/play': 'notfound', '/me/player': 'notfound' };
  player.load(SONG);
  const started = player.start();
  await pass(2000);
  spotify.refuse = {};
  await pass(3000);
  assert.equal(await started, true);
  assert.deepEqual([phase(), spotify.uri], ['playing', SONG]);
});

test('Spotify gets time to connect after it was opened, but an error at the start comes at once', async () => {
  const { player, spotify, phase } = setup();
  spotify.devices = [];
  player.load(SONG);
  await assert.rejects(player.start(), { code: 'noowndevice' });
  const played = player.play({ justOpened: true });
  await pass(2000);
  spotify.devices = [LAPTOP];
  await pass(3000);
  assert.equal(await played, true);
  assert.equal(phase(), 'playing');
});

test('finds a device by its name when it was never listed before its ID changed', async () => {
  const { player, spotify, seen, phase, devices } = setup();
  devices.choose('laptop'); // saved in the settings, so nothing looks for devices
  player.load(SONG);
  await player.start();
  await pass(3000);
  Object.assign(spotify, { devices: [{ ...LAPTOP, id: 'laptop-after-restart' }], uri: null, gone: 'laptop' });
  await pass(8000);
  assert.deepEqual([phase(), spotify.uri, seen.errors], ['playing', SONG, []]);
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
