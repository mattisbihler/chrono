// Plays one song at a time through Spotify and keeps track of what Spotify really does. No DOM access.
//
// Phases:
//   idle      Spotify does not have the song: not started yet, failed, or the connection was lost
//   starting  until Spotify accepted the play command
//   playing   from then on, although Spotify can report the song seconds later (confirmed: false)
//   paused
//   resuming  until Spotify accepted to go on
//
// Every command makes the ones before it outdated. After each await, outdated work stops without
// touching the state, so nothing of an old song can show up for a new one.

import { delay } from '../js/dom.js';
import { SpotifyError } from '../js/spotify-auth.js';
import { isDeviceError } from './devices.js';

const POLL_INTERVAL_MS = 2500;
// After a command, Spotify can still report the old state for a moment.
const POLL_GRACE_MS = 1500;
// Spotify sometimes reports no player for a moment. Check again before believing it.
const MISSING_PLAYER_RECHECK_MS = 1000;
// Spotify sometimes accepts a play command without playing; check this often.
const CHECK_DELAYS_MS = [250, 250, 500, 1000, 1000];
// Spotify can take this long to report the song it plays, and still names the one before until then.
const LATE_REPORT_MS = 10_000;
// This close to its end, a song that stopped is over.
const SONG_END_MS = 5000;
// Pausing takes effect about half a request after it is sent. Send it that much earlier, up to this limit.
const MAX_PAUSE_LEAD_MS = 300;

const NO_SONG = {
  uri: null,
  phase: 'idle',
  confirmed: false,
  // The song did not start because Spotify was not ready. It starts again when the user comes back to the
  // page, probably after opening Spotify.
  retryOnReturn: false,
  // Spotify plays something else, for example a song started in the Spotify app.
  foreign: false,
  // The play length is over, and whether Spotify refused to stop the song then.
  clipEnded: false,
  clipStopFailed: false,
  // The Spotify app is being opened.
  waking: false
};

// Commands throw a SpotifyError and resolve to false when something newer was asked meanwhile.
// onChange(): the state changed. onError(error): a problem without a command, such as a lost connection.
// onRecover(): the song plays after all, although a device error was reported.
// onClipEnd(): the play length is over. onTrack(track): Spotify's details of the current song.
export function createPlayer({ request, devices, onChange, onError, onRecover, onClipEnd, onTrack }) {
  let state = { ...NO_SONG };
  // The position at the time `at`. It moves on while the song plays.
  let progress = { ms: 0, durationMs: 0, at: 0 };
  let clipMs = 0;
  let clipTimer = null;
  // Songs of this page that may still be heard, until the current one has taken over (followPlayback).
  let replaced = [];
  // Until then, Spotify may already play the current song although it still reports the one before.
  let reportsLateUntil = 0;
  let wasAccepted = false; // Spotify accepted the last start of the song
  // Song -> promise of its details, for songs that Spotify plays under another ID.
  const details = new Map();

  let latestCommand = 0;
  let queue = Promise.resolve();
  let pendingCommands = 0;

  let pollTimer = null;
  let recheckTimer = null;
  let polling = null; // promise of the running poll
  let quietUntil = 0;
  let missingReports = 0;

  // ---------- State ----------

  function change(values) {
    state = { ...state, ...values };
    updateClipTimer();
    onChange();
  }

  function position() {
    const moves = state.phase === 'playing' && !state.foreign;
    return moves ? progress.ms + performance.now() - progress.at : progress.ms;
  }

  const setPosition = (ms, durationMs = progress.durationMs) => { progress = { ms, durationMs, at: performance.now() }; };
  const isSongOver = () => progress.durationMs > 0 && position() >= progress.durationMs - SONG_END_MS;
  const isClipOver = () => clipMs > 0 && (state.clipEnded || position() >= clipMs);
  const shouldPlay = () => state.phase === 'playing' && !state.foreign && !isSongOver() && !isClipOver();
  const isSounding = () => ['starting', 'playing', 'resuming'].includes(state.phase);
  // A device error is shown. It only ends when the song plays.
  const hasDeviceError = () => state.phase === 'idle' && state.retryOnReturn;

  // Returns a function that tells whether this is still the latest command.
  function newCommand() {
    latestCommand += 1;
    const command = latestCommand;
    return () => command === latestCommand;
  }

  // ---------- Recognizing songs ----------

  function lookUp(uri) {
    if (!details.has(uri)) {
      const track = findTrack(request, uri.split(':').pop());
      details.set(uri, track);
      track.catch(() => details.delete(uri)); // ask again the next time
    }
    return details.get(uri);
  }

  // Spotify can play another version of a song, the one for the user's country, and does not always say
  // which one was asked for. Then the details of the song tell.
  async function isTrack(track, uri) {
    if (!track || !uri) return false;
    if (track.uri === uri || track.linked_from?.uri === uri) return true;
    const wanted = await lookUp(uri).catch(() => null);
    const artist = track.artists?.[0]?.id;
    return Boolean(wanted) &&
      (track.uri === wanted.uri || (Boolean(artist) && artist === wanted.artists?.[0]?.id && track.name === wanted.name));
  }

  const isOwnTrack = track => isTrack(track, state.uri);

  // ---------- Commands ----------

  // Commands reach Spotify strictly one after another, so a late play cannot overtake a pause.
  function enqueue(run) {
    pendingCommands += 1;
    const result = queue.then(run).finally(() => {
      pendingCommands -= 1;
      quietUntil = Date.now() + POLL_GRACE_MS;
    });
    queue = result.catch(() => {});
    return result;
  }

  // ---------- Play length ----------

  function updateClipTimer() {
    clearTimeout(clipTimer);
    if (!clipMs || state.phase !== 'playing' || !state.confirmed || state.foreign || state.clipStopFailed) return;
    const lead = Math.min(devices.commandMs() / 2, MAX_PAUSE_LEAD_MS);
    clipTimer = setTimeout(endClip, Math.max(0, clipMs - position() - lead));
  }

  async function endClip() {
    try {
      if (!await pause()) return;
      change({ clipEnded: true });
      onClipEnd();
    } catch (error) {
      // Do not keep asking for a pause that Spotify refuses.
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

  async function sendPlay(isCurrent, options) {
    const ms = progress.ms;
    const song = { uris: [state.uri], ...(ms > 0 ? { position_ms: Math.round(ms) } : {}) };
    const onWaking = waking => { if (isCurrent()) change({ waking }); };
    const isHeard = async () => Boolean(await runningReport());
    await enqueue(async () => {
      if (isCurrent()) await devices.play(song, { ...options, isCurrent, isHeard, onWaking });
    });
    if (!isCurrent()) return false;
    // The music starts about when Spotify accepts the command.
    setPosition(ms);
    wasAccepted = true;
    reportsLateUntil = Date.now() + LATE_REPORT_MS;
    change({ phase: 'playing' });
    return true;
  }

  // Resolves to false when Spotify keeps reporting that the song does not play.
  async function isPlayingNow(isCurrent) {
    for (const wait of CHECK_DELAYS_MS) {
      await delay(wait);
      let report;
      try {
        report = isCurrent() && await request('/me/player');
      } catch {
        return true; // Spotify cannot tell
      }
      const isPlaying = Boolean(report?.is_playing) && await isOwnTrack(report.item);
      if (!isCurrent()) return true;
      if (isPlaying) {
        applyReport(report, true);
        return true;
      }
    }
    return false;
  }

  // After Spotify accepted the song: checks that it plays. If not, moves the music to the device first
  // and tries once more.
  async function confirmStart(isCurrent) {
    if (!await isPlayingNow(isCurrent)) {
      if (await isTrackGone()) throw new SpotifyError('trackgone');
      if (!isCurrent()) return;
      change({ phase: 'starting' });
      if (!await sendPlay(isCurrent, { transferFirst: true })) return;
      if (!await isPlayingNow(isCurrent)) throw new SpotifyError('notplaying');
    }
    if (!isCurrent()) return;
    change({ confirmed: true }); // also when Spotify could not tell
    followPlayback();
  }

  // Spotify's report when it plays the current song, otherwise null.
  async function runningReport() {
    const report = await request('/me/player').catch(() => null);
    return report?.is_playing && await isOwnTrack(report.item) ? report : null;
  }

  // Spotify sometimes plays the song although it answered that the device is missing, or reports it late.
  // Then there is no error: goes on with the running song. Resolves to false when it does not play.
  async function adoptRunning(isCurrent) {
    const report = await runningReport();
    if (!report || !isCurrent()) return false;
    adopt(report);
    return true;
  }

  function adopt(report) {
    devices.use(report.device?.id);
    applyReport(report, true);
    followPlayback();
  }

  // A song that does not start takes nothing over, so the one before it would go on. Pauses that one, but
  // not the current song, and not music that was started elsewhere meanwhile. A newer command makes this
  // unnecessary.
  async function pauseReplaced(isCurrent) {
    if (!replaced.length) return;
    await enqueue(async () => {
      const report = isCurrent() && await request('/me/player');
      if (!isCurrent()) return;
      if (report?.is_playing && !await isOwnTrack(report.item)) {
        const matches = await Promise.all(replaced.map(uri => isTrack(report.item, uri)));
        if (!isCurrent()) return;
        if (matches.includes(true)) await devices.pause();
      }
      if (isCurrent()) replaced = [];
    });
  }

  const silenceReplaced = isCurrent =>
    pauseReplaced(isCurrent).catch(problem => console.error('Could not pause the last song.', problem));

  // Ends a start that did not work. Throws the error, unless the song plays after all (true) or something
  // newer was asked (false).
  async function failStart(error, isCurrent) {
    if (isDeviceError(error) && isCurrent() && await adoptRunning(isCurrent)) return true;
    const maybeGone = isDeviceError(error) || ['fail', 'forbidden'].includes(error.code);
    const cause = maybeGone && isCurrent() && await isTrackGone() ? new SpotifyError('trackgone') : error;
    if (!isCurrent()) return false;
    change({ phase: 'idle', retryOnReturn: isDeviceError(cause) || cause.code === 'unregistered' });
    // After a device error the song can still start, or play already while Spotify names the one before.
    // Pausing now could hit it, so poll() waits for late reports first.
    if (isDeviceError(cause)) {
      reportsLateUntil ||= Date.now() + LATE_REPORT_MS;
      startPolling();
    } else void silenceReplaced(isCurrent);
    throw cause;
  }

  // Checks an accepted song in the background. Problems go to onError.
  function watchStart(isCurrent) {
    confirmStart(isCurrent).catch(error => failStart(error, isCurrent)).catch(onError);
  }

  // Starts the song. Resolves once Spotify accepted it; later problems go to onError.
  // options: see devices.play().
  async function start(positionMs = 0, options = {}) {
    const isCurrent = newCommand();
    stopPolling();
    reportsLateUntil = 0;
    wasAccepted = false;
    setPosition(positionMs);
    change({ ...NO_SONG, uri: state.uri, phase: 'starting' });
    try {
      if (!await sendPlay(isCurrent, options)) return false;
    } catch (error) {
      return failStart(error, isCurrent);
    }
    watchStart(isCurrent);
    return true;
  }

  // ---------- Pausing and going on ----------

  // The pause shows right away, and is taken back when it fails.
  async function pause() {
    const isCurrent = newCommand();
    setPosition(position());
    change({ phase: 'paused', confirmed: true });
    try {
      const reached = await enqueue(devices.pause);
      if (!isCurrent()) return false;
      // Nothing can be playing without the device, so the pause stands, and Play starts the song again.
      if (!reached) change({ phase: 'idle' });
    } catch (error) {
      if (!isCurrent()) return false;
      change({ phase: 'playing' });
      throw error;
    } finally {
      if (isCurrent()) followPlayback();
    }
    return true;
  }

  async function resume() {
    const isCurrent = newCommand();
    change({ phase: 'resuming', confirmed: true, clipStopFailed: false });
    try {
      if (!await sendPlay(isCurrent, { resume: true })) return false;
    } catch (error) {
      if (isDeviceError(error) && isCurrent() && await adoptRunning(isCurrent)) return true;
      if (!isCurrent()) return false;
      change(isDeviceError(error) ? { phase: 'idle', retryOnReturn: true } : { phase: 'paused' });
      throw error;
    }
    // Spotify also accepts this for an app that lost its connection. Until it is clear that the song plays,
    // a poll must not take the old pause for a new one.
    stopPolling();
    watchStart(isCurrent);
    return true;
  }

  // Goes on with the song, or starts it again when Spotify does not have it (any more).
  // justOpened: see devices.play().
  async function play({ justOpened = false } = {}) {
    if (!state.uri || !['idle', 'paused'].includes(state.phase)) return false;
    if (state.phase === 'paused' && !state.foreign && !isClipOver()) return resume();
    return start(isClipOver() || isSongOver() ? 0 : progress.ms, { justOpened });
  }

  // ---------- Changing the song ----------

  // After a device error the song can still start.
  function rememberReplaced() {
    if ((isSounding() || hasDeviceError()) && !state.foreign) replaced.push(state.uri);
  }

  // Pauses these songs if Spotify plays one of them, but no music that was started elsewhere meanwhile.
  async function pauseOnly(uris) {
    const report = await request('/me/player');
    if (!report?.is_playing) return;
    const matches = await Promise.all(uris.map(uri => isTrack(report.item, uri)));
    if (matches.includes(true)) await devices.pause();
  }

  // Forgets the song. Resolves once Spotify stopped it.
  async function stop() {
    // An accepted song can play although Spotify still names another one.
    const sounds = isSounding() || (hasDeviceError() && wasAccepted && Date.now() < reportsLateUntil);
    rememberReplaced();
    const mayPlay = [...replaced];
    newCommand();
    stopPolling();
    setPosition(0, 0);
    change(NO_SONG);
    if (sounds) await enqueue(devices.pause);
    else if (mayPlay.length) {
      await enqueue(() => pauseOnly(mayPlay)).catch(problem => console.error('Could not pause the last song.', problem));
    }
    replaced = [];
  }

  // Selects the next song without starting it. The last one plays on until then; call stop() before,
  // if the start has to wait.
  function load(uri) {
    rememberReplaced();
    newCommand();
    stopPolling();
    setPosition(0, 0);
    change({ ...NO_SONG, uri });
  }

  // Moves the music to another device, see devices.js.
  const moveTo = deviceId => enqueue(() => devices.moveTo(deviceId, isSounding()));

  // ---------- Following what Spotify does ----------

  // Reads the player state, so changes made in the Spotify app show up here. Resolves when that is done.
  function poll() {
    polling ??= readPlayer().finally(() => { polling = null; });
    return polling;
  }

  async function readPlayer() {
    if (pollTimer === null || pendingCommands || Date.now() < quietUntil) return;
    const command = latestCommand;
    const isLatest = () => command === latestCommand;
    const isCurrent = () => isLatest() && !pendingCommands;
    try {
      const report = await request('/me/player');
      const isOwn = Boolean(report) && await isOwnTrack(report.item);
      if (!isCurrent()) return;
      if (hasDeviceError()) {
        if (isOwn && report.is_playing) {
          adopt(report);
          onRecover();
        } else if (Date.now() >= reportsLateUntil) void silenceReplaced(isLatest);
      } else if (report && !await isLeftover(report)) {
        if (isCurrent()) applyReport(report, isOwn);
      } else if (isCurrent()) handleMissingPlayer();
    } catch (error) {
      if (error.code === 'auth' && isCurrent()) onError(error);
    }
  }

  // When the Spotify app loses its connection, Spotify can go on reporting its song as paused. Without the
  // device nobody paused it, so that counts as no player.
  async function isLeftover(report) {
    if (report.is_playing || !shouldPlay()) return false;
    return !await devices.isConnected().catch(() => true);
  }

  // isOwn: the reported song is the current one.
  function applyReport({ device, item, is_playing: isPlaying, progress_ms: ms }, isOwn) {
    missingReports = 0;
    if (isOwn) {
      setPosition(ms ?? 0, item.duration_ms ?? 0);
      devices.report(device);
    }
    change({
      phase: isPlaying ? 'playing' : 'paused',
      confirmed: true,
      retryOnReturn: false,
      foreign: Boolean(item) && !isOwn
    });
    if (isOwn) onTrack(item);
  }

  // Spotify reports no player: the connection is lost. While music should be playing, starts it again on
  // the same device. Otherwise Play has to start the song again.
  function handleMissingPlayer() {
    missingReports += 1;
    if (missingReports === 1) {
      recheckTimer = setTimeout(poll, MISSING_PLAYER_RECHECK_MS);
      return;
    }
    if (shouldPlay()) {
      start(progress.ms).catch(onError); // the last position that Spotify confirmed
      return;
    }
    if (state.phase === 'idle') return;
    setPosition(position());
    change({ phase: 'idle' });
  }

  // The music plays (or paused) as asked: from now on, watch what happens to it.
  function followPlayback() {
    replaced = [];
    devices.rememberWorking();
    startPolling();
  }

  function startPolling() {
    if (pollTimer !== null) return;
    missingReports = 0;
    pollTimer = setInterval(poll, POLL_INTERVAL_MS);
  }

  function stopPolling() {
    clearInterval(pollTimer);
    clearTimeout(recheckTimer);
    pollTimer = null;
  }

  return {
    load, start, play, pause, stop, moveTo, poll, setClipLength,
    state: () => state,
    // Share of the song that was played, 0 to 1.
    progress: () => (progress.durationMs > 0 ? Math.max(0, Math.min(1, position() / progress.durationMs)) : 0)
  };
}

// The Spotify track, or null when Spotify does not have it or cannot play it in the user's country.
// is_playable is only reported with a market. from_token may need a scope that Chrono does not ask for;
// Spotify then answers 403 and nobody can tell that the song is gone.
export async function findTrack(request, trackId) {
  try {
    const track = await request(`/tracks/${encodeURIComponent(trackId)}?market=from_token`);
    return track.is_playable === false ? null : track;
  } catch (error) {
    if (error.code === 'notfound' || error.status === 400) return null;
    throw error;
  }
}
