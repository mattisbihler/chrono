// The Spotify player inside this page (Web Playback SDK): the page is its own Spotify device. No DOM access,
// app.js loads the SDK.

import { delay } from '../js/dom.js';
import { SpotifyError } from '../js/spotify-auth.js';

// The name under which the page shows up in Spotify.
export const PLAYER_NAME = 'Chrono';
// How long to wait for Spotify to accept the player, and for the SDK to answer a command.
const READY_TIMEOUT_MS = 8000;
const COMMAND_TIMEOUT_MS = 3000;
// A player that just connected can be unknown to the Web API for a moment.
const PLAY_ATTEMPTS = 6;
const PLAY_RETRY_MS = 500;
// From this attempt on, a new connection is used.
const RECONNECT_ATTEMPT = 3;

const CONNECTION_ERRORS = ['noplayer', 'notplaying', 'deviceunavailable'];
export const isConnectionError = error => CONNECTION_ERRORS.includes(error?.code);

// What the SDK reports, as player.js needs it. Null while this page is not the device that plays.
function toReport(state) {
  const track = state?.track_window?.current_track;
  if (!track) return null;
  return {
    uri: track.uri,
    linkedUri: track.linked_from?.uri ?? null,
    isPlaying: !state.paused,
    positionMs: state.position,
    durationMs: state.duration ?? track.duration_ms ?? 0,
    name: track.name,
    artists: track.artists
  };
}

function within(milliseconds, promise) {
  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new SpotifyError('noplayer')), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// loadSdk(): resolves to the Spotify namespace of the SDK.
// Returns an object whose on… properties are set by the caller: onState(report or null) for every change,
// onLost() when the connection broke, onBlocked() when the browser did not allow the sound to start,
// and onError(error) for a problem that no command is waiting for.
export function createWebPlayer({ loadSdk, getToken, request }) {
  let sdk = null;
  let deviceId = null;
  let connecting = null;
  // Settles the running connection attempt.
  let attempt = null;

  const web = { onState() {}, onLost() {}, onBlocked() {}, onError() {} };

  // Accounts that are not on the allowlist fail like accounts without Premium. The Web API tells them apart.
  async function explain(code) {
    if (code === 'premium' || code === 'playerauth') {
      const isUnregistered = await request('/me').then(() => false, error => error.code === 'unregistered');
      if (isUnregistered) return new SpotifyError('unregistered');
    }
    return new SpotifyError(code);
  }

  function fail(code) {
    const waiting = attempt;
    deviceId = null;
    void explain(code).then(error => (waiting ? waiting.reject(error) : web.onError(error)));
  }

  async function create() {
    const { Player } = await loadSdk();
    const player = new Player({
      name: PLAYER_NAME,
      getOAuthToken: give => getToken().then(give, error => fail(error.code)),
      volume: 1
    });
    player.addListener('ready', ({ device_id: id }) => {
      deviceId = id;
      attempt?.resolve(id);
    });
    player.addListener('not_ready', () => {
      deviceId = null;
      web.onLost();
    });
    player.addListener('player_state_changed', state => web.onState(toReport(state)));
    player.addListener('autoplay_failed', () => web.onBlocked());
    player.addListener('initialization_error', () => fail('unsupported'));
    player.addListener('authentication_error', () => fail('playerauth'));
    player.addListener('account_error', () => fail('premium'));
    player.addListener('playback_error', ({ message }) => console.error('The Spotify player reported a problem.', message));
    return player;
  }

  async function open() {
    try {
      sdk ??= await create();
      const ready = new Promise((resolve, reject) => { attempt = { resolve, reject }; });
      ready.catch(() => {}); // it can fail before anyone waits for it
      const isConnected = await within(READY_TIMEOUT_MS, sdk.connect());
      if (!isConnected) throw new SpotifyError('noplayer');
      return await within(READY_TIMEOUT_MS, ready);
    } catch (error) {
      throw error instanceof SpotifyError ? error : new SpotifyError('noplayer');
    } finally {
      attempt = null;
    }
  }

  // Resolves to the device ID once Spotify accepted the player.
  function connect() {
    if (deviceId) return Promise.resolve(deviceId);
    connecting ??= open().finally(() => { connecting = null; });
    return connecting;
  }

  // Drops the connection, so that the next command makes a new one.
  function reset() {
    sdk?.disconnect();
    deviceId = null;
  }

  // Starts the song at this position. Resolves to false when something newer was asked meanwhile.
  async function play(uri, positionMs, isCurrent) {
    const body = { uris: [uri], ...(positionMs > 0 ? { position_ms: Math.round(positionMs) } : {}) };
    for (let number = 1; isCurrent(); number += 1) {
      const id = await connect();
      if (!isCurrent()) break;
      try {
        await request(`/me/player/play?device_id=${encodeURIComponent(id)}`, { method: 'PUT', body });
        return true;
      } catch (error) {
        // Spotify refuses to play what plays. That is what was asked for.
        if (error.code === 'restricted') return true;
        if (error.code !== 'notfound') throw error;
        if (number >= PLAY_ATTEMPTS) throw new SpotifyError('noplayer');
        if (number === RECONNECT_ATTEMPT) reset();
        await delay(PLAY_RETRY_MS);
      }
    }
    return false;
  }

  // Without a connection there is nothing to pause, and nothing to report.
  const command = async run => (sdk && deviceId ? within(COMMAND_TIMEOUT_MS, run(sdk)) : null);

  return Object.assign(web, {
    connect,
    reset,
    play,
    pause: () => command(player => player.pause()),
    resume: () => command(player => player.resume()),
    seek: positionMs => command(player => player.seek(Math.round(positionMs))),
    state: async () => toReport(await command(player => player.getCurrentState())),
    // Browsers on phones only play sound after a tap. Call this in every one, before anything is awaited.
    activate() {
      void sdk?.activateElement?.()?.catch?.(() => {});
    }
  });
}
