// Plays one song at a time, in this page or on another Spotify device (devices.js), and keeps track of what
// really happens. No DOM access.
//
// Phases:
//   idle      the player does not have the song: not started yet, failed, or the connection was lost
//   starting  until Spotify accepted the play command
//   playing   from then on, although the player can report the song a moment later (confirmed: false)
//   paused
//   resuming  until the player goes on
//
// Every command makes the ones before it outdated. After each await, outdated work stops without
// touching the state, so nothing of an old song can show up for a new one.

import { delay } from '../js/dom.js';
import { SpotifyError } from '../js/spotify-auth.js';
import { isConnectionError } from './web-player.js';

const POLL_INTERVAL_MS = 2500;
// After a command, the player can still report the old state for a moment.
const GRACE_MS = 1500;
// How long a song that was not wanted any more can still start.
const LATE_START_MS = 10_000;
// After a play command, check this often whether the song plays.
const CHECK_DELAYS_MS = [250, 250, 500, 1000, 1000, 1000];
// Going on takes no time. When it does not happen, the song is sent again.
const RESUME_DELAYS_MS = [250, 250, 500];
// This close to its end, a song that stopped is over.
const SONG_END_MS = 5000;

const NO_SONG = {
  uri: null,
  phase: 'idle',
  confirmed: false,
  // The song did not start because there was no connection. It starts again when the user comes back to
  // the page.
  retryOnReturn: false,
  // The whole song was asked for: the play length does not count for it.
  isWhole: false,
  // The play length is over, and whether Spotify refused to stop the song then.
  clipEnded: false,
  clipStopFailed: false
};

// Commands throw a SpotifyError and resolve to false when something newer was asked meanwhile.
// web: from devices.js. onChange(): the state changed. onError(error): a problem without a command, such
// as a lost connection. onRecover(): the song plays after all, although a connection error was reported.
// onClipEnd(): the play length is over. onTrack(report): what the player knows about the current song.
export function createPlayer({ request, web, onChange, onError, onRecover, onClipEnd, onTrack }) {
  let state = { ...NO_SONG };
  // The position at the time `at`. It moves on while the song plays.
  let progress = { ms: 0, durationMs: 0, at: 0 };
  let clipMs = 0;
  let clipTimer = null;
  // Songs that came before the current one. A late report of one of them is not about this song.
  const earlier = new Set();
  // The song that the player named last.
  let heard = null;
  // Until then, a song that starts to play without being asked for is paused.
  let unwantedUntil = 0;

  let latestCommand = 0;
  let queue = Promise.resolve();
  let pendingCommands = 0;

  let pollTimer = null;
  let quietUntil = 0;
  let missingReports = 0;

  // ---------- State ----------

  function change(values) {
    state = { ...state, ...values };
    updateClipTimer();
    onChange();
  }

  function position() {
    const moves = state.phase === 'playing';
    return moves ? progress.ms + performance.now() - progress.at : progress.ms;
  }

  const setPosition = (ms, durationMs = progress.durationMs) => { progress = { ms, durationMs, at: performance.now() }; };
  const isSongOver = () => progress.durationMs > 0 && position() >= progress.durationMs - SONG_END_MS;
  const playLength = () => (state.isWhole ? 0 : clipMs);
  const isClipOver = () => playLength() > 0 && (state.clipEnded || position() >= playLength());
  const shouldPlay = () => state.phase === 'playing' && !isSongOver() && !isClipOver();
  const isSounding = () => ['starting', 'playing', 'resuming'].includes(state.phase);
  // A connection error is shown. It only ends when the song plays.
  const hasConnectionError = () => state.phase === 'idle' && state.retryOnReturn;
  // Spotify can play another version of a song, the one for the user's country.
  const isOwn = report => report.uri === state.uri || report.linkedUri === state.uri || !earlier.has(report.uri);

  // Returns a function that tells whether this is still the latest command.
  function newCommand() {
    latestCommand += 1;
    const command = latestCommand;
    return () => command === latestCommand;
  }

  // Commands reach the player strictly one after another, so a late play cannot overtake a pause.
  function enqueue(run) {
    pendingCommands += 1;
    const result = queue.then(run).finally(() => {
      pendingCommands -= 1;
      quietUntil = Date.now() + GRACE_MS;
    });
    queue = result.catch(() => {});
    return result;
  }

  const silence = () => enqueue(web.pause).catch(problem => console.error('Could not pause the last song.', problem));

  // ---------- Play length ----------

  function updateClipTimer() {
    clearTimeout(clipTimer);
    if (!playLength() || state.phase !== 'playing' || !state.confirmed || state.clipStopFailed) return;
    clipTimer = setTimeout(endClip, Math.max(0, playLength() - position()));
  }

  async function endClip() {
    try {
      if (!await pause()) return;
      change({ clipEnded: true });
      onClipEnd();
    } catch (error) {
      // Do not keep asking for a pause that is refused.
      change({ clipStopFailed: true });
      onError(error);
    }
  }

  // Seconds of each song to play, 0 for the whole song.
  function setClipLength(seconds) {
    clipMs = seconds * 1000;
    updateClipTimer();
  }

  // ---------- Starting ----------

  // Spotify answers play commands for missing songs in different ways, so ask for the song itself.
  // False when Spotify cannot tell: then the original error is shown.
  const isTrackGone = () => findTrack(request, state.uri.split(':').pop()).then(track => track === null, () => false);

  async function sendPlay(isCurrent) {
    const ms = progress.ms;
    let wasSent = false;
    await enqueue(async () => {
      if (isCurrent()) wasSent = await web.play(state.uri, ms, isCurrent);
    });
    if (!wasSent || !isCurrent()) return false;
    // The music starts about when Spotify accepts the command.
    setPosition(ms);
    change({ phase: 'playing' });
    return true;
  }

  // Asks the player until it plays the song. Resolves to its last report about the song, if there is one.
  async function waitForSound(isCurrent, delays) {
    let last = null;
    for (const wait of delays) {
      await delay(wait);
      if (!isCurrent()) return null;
      const report = await web.state().catch(() => null);
      if (!isCurrent()) return null;
      if (!report || !isOwn(report)) continue;
      last = report;
      if (report.isPlaying) break;
    }
    return last;
  }

  // The browser did not let the sound start: the song waits for Play.
  function block() {
    newCommand();
    setPosition(position());
    change({ phase: 'paused', confirmed: true });
    followPlayback();
  }

  // After Spotify accepted the song: checks that it plays. If not, connects again and tries once more.
  async function confirmStart(isCurrent) {
    let report = await waitForSound(isCurrent, CHECK_DELAYS_MS);
    if (!isCurrent()) return;
    if (!report?.isPlaying) {
      if (await isTrackGone()) throw new SpotifyError('trackgone');
      if (!isCurrent()) return;
      if (!report) {
        web.reset();
        change({ phase: 'starting' });
        if (!await sendPlay(isCurrent)) return;
        report = await waitForSound(isCurrent, CHECK_DELAYS_MS);
        if (!isCurrent()) return;
        if (!report) throw new SpotifyError('notplaying');
      }
      // The player has the song but stays paused: some browsers want a tap first.
      if (!report.isPlaying) {
        block();
        return;
      }
    }
    apply(report);
    followPlayback();
  }

  // Ends a start that did not work. Throws the error, unless something newer was asked (false).
  async function failStart(error, isCurrent) {
    if (!isCurrent()) return false;
    const maybeGone = isConnectionError(error) || ['fail', 'forbidden'].includes(error.code);
    const cause = maybeGone && await isTrackGone() ? new SpotifyError('trackgone') : error;
    if (!isCurrent()) return false;
    change({ phase: 'idle', retryOnReturn: isConnectionError(cause) || cause.code === 'unregistered' });
    // The song can still start: keep watching. Anything else would leave the song before playing.
    if (isConnectionError(cause)) startPolling();
    else void silence();
    throw cause;
  }

  // Starts the song. Resolves once Spotify accepted it; later problems go to onError.
  async function start(positionMs = 0) {
    const isCurrent = newCommand();
    stopPolling();
    unwantedUntil = 0;
    setPosition(positionMs);
    change({ ...NO_SONG, uri: state.uri, isWhole: state.isWhole, phase: 'starting' });
    try {
      if (!await sendPlay(isCurrent)) return false;
    } catch (error) {
      return failStart(error, isCurrent);
    }
    confirmStart(isCurrent).catch(error => failStart(error, isCurrent)).catch(onError);
    return true;
  }

  // ---------- Pausing and going on ----------

  // The pause shows right away, and is taken back when it fails.
  async function pause() {
    const isCurrent = newCommand();
    setPosition(position());
    change({ phase: 'paused', confirmed: true });
    try {
      await enqueue(web.pause);
    } catch (error) {
      if (!isCurrent()) return false;
      change({ phase: 'playing' });
      throw error;
    } finally {
      if (isCurrent()) followPlayback();
    }
    return isCurrent();
  }

  // After a longer pause the player can have lost its connection, or forgotten the song. Then the song is
  // sent again, from where it was.
  async function resume() {
    const isCurrent = newCommand();
    stopPolling();
    change({ phase: 'resuming', confirmed: true, clipStopFailed: false });
    await enqueue(web.resume).catch(problem => console.error('Could not go on with the song.', problem));
    if (!isCurrent()) return false;
    const report = await waitForSound(isCurrent, RESUME_DELAYS_MS);
    if (!isCurrent()) return false;
    if (!report?.isPlaying) return start(progress.ms);
    apply(report);
    followPlayback();
    return true;
  }

  // Goes on with the song, or starts it again when the player does not have it (any more).
  async function play() {
    if (!state.uri || !['idle', 'paused'].includes(state.phase)) return false;
    if (state.phase === 'paused' && !isClipOver()) return resume();
    return start(isClipOver() || isSongOver() ? 0 : progress.ms);
  }

  // Lifts the play length for this song, and goes on where it stopped.
  async function playWhole() {
    change({ isWhole: true, clipEnded: false });
    return play();
  }

  // Goes to this share of the song, 0 to 1. Whoever does that wants to hear more than the play length.
  async function seek(share) {
    if (!['playing', 'paused'].includes(state.phase) || !progress.durationMs) return false;
    const isCurrent = newCommand();
    const back = position();
    // Not the very end: the song would be over at once.
    const ms = Math.max(0, Math.min(progress.durationMs - 1000, share * progress.durationMs));
    setPosition(ms);
    change({ isWhole: true, clipEnded: false });
    try {
      await enqueue(() => web.seek(ms));
    } catch (error) {
      if (!isCurrent()) return false;
      setPosition(back);
      change({});
      throw error;
    } finally {
      if (isCurrent()) followPlayback();
    }
    return isCurrent();
  }

  // ---------- Changing the song ----------

  // Whatever the player has now belongs to the song before.
  function leaveSong() {
    if (state.uri) earlier.add(state.uri);
    if (heard) earlier.add(heard);
    stopPolling();
  }

  // Forgets the song. Resolves once the player stopped it.
  async function stop() {
    const sounds = isSounding() || hasConnectionError();
    leaveSong();
    newCommand();
    unwantedUntil = Date.now() + LATE_START_MS;
    setPosition(0, 0);
    change(NO_SONG);
    if (sounds) await enqueue(web.pause);
  }

  // Selects the next song without starting it, and pauses the last one.
  function load(uri) {
    const sounds = isSounding() || hasConnectionError();
    leaveSong();
    earlier.delete(uri);
    newCommand();
    unwantedUntil = Date.now() + LATE_START_MS;
    setPosition(0, 0);
    change({ ...NO_SONG, uri });
    if (sounds) void silence();
  }

  // Changes the device that plays, with choose(). Stops the music on the old one first. A song that played goes
  // on at the new one, everything else waits for Play.
  async function move(choose) {
    const sounds = isSounding();
    const mayPlay = sounds || hasConnectionError();
    setPosition(position());
    const isCurrent = newCommand();
    stopPolling();
    change({ phase: 'idle', confirmed: false, retryOnReturn: false });
    await enqueue(async () => {
      if (mayPlay) await web.pause().catch(problem => console.error('Could not pause the last song.', problem));
      choose();
    });
    if (sounds && isCurrent()) await start(progress.ms);
  }

  // ---------- Following what the player does ----------

  function apply(report) {
    missingReports = 0;
    setPosition(report.positionMs, report.durationMs);
    change({ phase: report.isPlaying ? 'playing' : 'paused', confirmed: true, retryOnReturn: false });
    onTrack(report);
  }

  // A change that the player reports on its own, for example from the media keys or the lock screen.
  function receive(report) {
    if (report) heard = report.uri;
    // A command that runs reads the state itself.
    if (!report || pendingCommands || ['starting', 'resuming'].includes(state.phase)) return;
    const isWaiting = !state.uri || (state.phase === 'idle' && !state.retryOnReturn);
    if (isWaiting) {
      if (report.isPlaying && Date.now() < unwantedUntil) void silence();
      return;
    }
    if (!isOwn(report)) return;
    const isQuiet = Date.now() < quietUntil;
    if (hasConnectionError()) {
      if (!report.isPlaying) return;
      apply(report);
      followPlayback();
      onRecover();
    } else if (state.phase === 'paused' && report.isPlaying && isQuiet) void silence();
    else if (!(state.phase === 'playing' && !report.isPlaying && isQuiet)) apply(report);
  }

  // The connection broke. While music should be playing, connects again and goes on. Otherwise Play does.
  function lose() {
    if (shouldPlay()) start(progress.ms).catch(onError);
  }

  // Reads the player state, so that a silent loss of the connection shows up. Resolves when that is done.
  async function sync() {
    if (pollTimer === null || pendingCommands || Date.now() < quietUntil) return;
    const command = latestCommand;
    const report = await web.state().catch(() => null);
    if (command !== latestCommand || pendingCommands) return;
    if (report) {
      missingReports = 0;
      receive(report);
    } else if (shouldPlay()) {
      // The player can report nothing for a moment.
      missingReports += 1;
      if (missingReports > 1) lose();
    }
  }

  // The song plays (or paused) as asked: from now on, watch what happens to it.
  function followPlayback() {
    if (pollTimer === null) startPolling();
  }

  function startPolling() {
    stopPolling();
    missingReports = 0;
    pollTimer = setInterval(sync, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    clearInterval(pollTimer);
    pollTimer = null;
  }

  web.onState = receive;
  web.onLost = lose;
  web.onBlocked = () => {
    if (isSounding()) block();
  };

  return {
    load, start, play, playWhole, seek, pause, stop, move, sync, setClipLength,
    state: () => state,
    // The play length still counts for the current song.
    isLimited: () => Boolean(state.uri) && playLength() > 0,
    // Share of the song that was played, 0 to 1.
    progress: () => (progress.durationMs > 0 ? Math.max(0, Math.min(1, position() / progress.durationMs)) : 0)
  };
}

// The Spotify track, or null when Spotify does not have it or cannot play it in the user's country.
// is_playable is only reported with a market.
export async function findTrack(request, trackId) {
  try {
    const track = await request(`/tracks/${encodeURIComponent(trackId)}?market=from_token`);
    return track.is_playable === false ? null : track;
  } catch (error) {
    if (error.code === 'notfound' || error.status === 400) return null;
    throw error;
  }
}
