// Where the music plays: in this page (web-player.js), or on another Spotify device such as a speaker, which
// is controlled with the Web API (Spotify Connect). Takes commands and reports like web-player.js for both,
// so player.js does not care. No DOM access.

import { delay } from '../js/dom.js';
import { SpotifyError } from '../js/spotify-auth.js';
import { PLAYER_NAME } from './web-player.js';

// The choice for this page. Every other choice is a Spotify device ID.
export const OWN = 'own';
// A device that is listed but not active can answer 404 until playback is moved to it.
const PLAY_ATTEMPTS = 5;
const RETRY_MS = 750;
// Spotify can go on naming the song before for this long.
const LATE_REPORT_MS = 10_000;

// choice: the saved one, if any.
export function createDevices({ request, web, choice }) {
  // 'auto' was a choice of an earlier version.
  let chosen = choice && choice !== 'auto' ? choice : OWN;
  // The song last sent to another device, and whether Spotify has named it since.
  let sent = null;
  // The device did not react: move playback to it before the next song is sent.
  let isStuck = false;
  const isOwn = () => chosen === OWN;

  const devices = { onState() {}, onLost() {}, onBlocked() {}, onError() {} };
  // The player in the page only counts while it is chosen.
  Object.keys(devices).forEach(event => {
    web[event] = value => { if (isOwn()) devices[event](value); };
  });

  // Spotify's devices that take commands. Pages of Chrono are left out: this one is "This device".
  async function list() {
    const answer = await request('/me/player/devices');
    return (answer?.devices ?? []).filter(device => !device.is_restricted && device.name !== PLAYER_NAME);
  }

  async function send(command, body) {
    try {
      await request(`/me/player/${command}?device_id=${encodeURIComponent(chosen)}`, { method: 'PUT', body });
    } catch (error) {
      // Spotify refuses to pause what is paused or to play what plays. That is what was asked for.
      if (error.code !== 'restricted') throw error;
    }
  }

  // A sleeping device can ignore commands until playback is moved to it. The next command tells whether it worked.
  const wake = () => request('/me/player', { method: 'PUT', body: { device_ids: [chosen], play: false } }).catch(() => {});

  async function playElsewhere(uri, positionMs, isCurrent) {
    const body = { uris: [uri], ...(positionMs > 0 ? { position_ms: Math.round(positionMs) } : {}) };
    if (isStuck) {
      isStuck = false;
      await wake();
    }
    for (let attempt = 1; isCurrent(); attempt += 1) {
      try {
        await send('play', body);
        sent = { uri, at: Date.now(), isNamed: false };
        return true;
      } catch (error) {
        // A device that wakes up can also answer with a server error.
        if (error.code !== 'notfound' && !(error.status >= 500)) throw error;
        if (attempt >= PLAY_ATTEMPTS) throw new SpotifyError('deviceunavailable');
        await wake();
        await delay(RETRY_MS);
      }
    }
    return false;
  }

  async function pauseElsewhere() {
    try {
      await send('pause');
    } catch (error) {
      if (error.code !== 'notfound') throw error; // without the device nothing plays there
    }
  }

  // Null while the chosen device does not play the song that was sent to it.
  async function stateElsewhere() {
    const song = sent;
    if (!song) return null;
    const answer = await request('/me/player?market=from_token'); // with a market, relinked songs are named
    const item = answer?.item;
    if (!item || answer.device?.id !== chosen) return null;
    song.isNamed ||= item.uri === song.uri || item.linked_from?.uri === song.uri;
    if (!song.isNamed && Date.now() - song.at < LATE_REPORT_MS) return null;
    return {
      uri: item.uri,
      linkedUri: item.linked_from?.uri ?? null,
      isPlaying: answer.is_playing,
      positionMs: answer.progress_ms ?? 0,
      durationMs: item.duration_ms ?? 0,
      name: item.name,
      artists: item.artists
    };
  }

  return Object.assign(devices, {
    list,
    choice: () => chosen,
    isElsewhere: () => !isOwn(),
    choose(value) {
      chosen = value;
      sent = null;
      isStuck = false;
      // Ready before the next song. A problem shows up with that song.
      if (isOwn()) web.connect().catch(() => {});
    },
    // Another device needs no connection, but an account that cannot be used shows up here too.
    connect: () => (isOwn() ? web.connect() : list()),
    reset: () => {
      if (isOwn()) web.reset();
      else isStuck = true;
    },
    play: (uri, positionMs, isCurrent) => (isOwn() ? web.play : playElsewhere)(uri, positionMs, isCurrent),
    pause: () => (isOwn() ? web.pause() : pauseElsewhere()),
    // Without a song sent there, going on would play whatever the device had last.
    resume: async () => (isOwn() ? web.resume() : sent && send('play')),
    state: () => (isOwn() ? web.state() : stateElsewhere()),
    activate: () => web.activate()
  });
}
