// Spotify devices: which one plays, and how to reach it when it does not answer.

import { delay } from '../js/dom.js';
import { SpotifyError } from '../js/spotify-auth.js';

// A device that just received playback needs a moment before it accepts commands.
const TRANSFER_DELAY_MS = 500;
// How often and how long to look for a device after opening the Spotify app.
const WAKE_INTERVAL_MS = 750;
const WAKE_ATTEMPTS = 10;
// A device that already played and disappeared: look for it again this often, for about 4 seconds. Counted,
// not timed, because a phone that is locked meanwhile stops the page.
const RECONNECT_INTERVAL_MS = 750;
const RECONNECT_ATTEMPTS = 6;
// The Spotify app can sleep in the background: Spotify lists it, but it takes seconds to answer.
const ANSWER_ATTEMPTS = 5;
// "This device", "Automatic" or a Spotify device ID.
const OWN = 'own';
const AUTO = 'auto';

const DEVICE_ERRORS = ['nodevice', 'noowndevice', 'deviceunavailable', 'notplaying'];
export const isDeviceError = error => DEVICE_ERRORS.includes(error?.code);

// iPads can claim to be a Mac.
export const isMobileDevice = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// The Spotify device type of the device this page runs on.
export function ownDeviceType() {
  if (!isMobileDevice()) return 'Computer';
  const agent = navigator.userAgent;
  return /iPhone|iPod/i.test(agent) || (/Android/i.test(agent) && /Mobile/i.test(agent)) ? 'Smartphone' : 'Tablet';
}

const isSameDevice = (device, other) => device.id === other.id ||
  (Boolean(other.name) && device.name === other.name && device.type === other.type);

// choice: 'own', 'auto' or a device ID. ownType: see ownDeviceType().
// openApp: tries to open the Spotify app and returns false when that is not possible here.
export function createDevices({ request, ownType, openApp, choice = OWN }) {
  let listed = [];
  // ID of the device that got the last command.
  let last = null;
  // The device that last played music on this page, as { id, name, type }.
  let working = null;
  // The device that Spotify last named as the one that plays.
  let reported = null;
  let changes = 0;
  // How long the last command took.
  let commandMs = 0;

  // Restricted devices do not accept commands.
  async function refresh() {
    const answer = await request('/me/player/devices');
    listed = (answer?.devices ?? []).filter(device => !device.is_restricted);
    return listed;
  }

  // Spotify does not say which device this page runs on, so match by type.
  function ownDevice(devices) {
    const own = devices.filter(device => device.type === ownType);
    return own.find(device => device.id === last) ?? own.find(device => device.is_active) ?? own[0];
  }

  function preferredDevice(devices) {
    const phones = devices.filter(device => device.type === 'Smartphone');
    return phones.find(device => device.is_active) ?? phones[0] ??
      devices.find(device => device.is_active) ?? devices.find(device => device.id === last) ?? devices[0];
  }

  // Whether the listed devices include one for the current choice.
  const isAvailable = () => Boolean(choice === OWN ? ownDevice(listed)
    : choice === AUTO ? preferredDevice(listed) : listed.some(device => device.id === choice));

  // Calls find with the listed devices until it returns one.
  async function lookFor(find, isCurrent) {
    for (let attempt = 1; isCurrent(); attempt += 1) {
      const found = find(await refresh());
      if (found) return found;
      if (attempt >= RECONNECT_ATTEMPTS) break;
      await delay(RECONNECT_INTERVAL_MS);
    }
    return null;
  }

  // Spotify can give a device a new ID when its app restarts, so the name and type count too.
  const findSame = (devices, wanted) => devices.find(device => device.id === wanted.id) ??
    devices.find(device => isSameDevice(device, wanted));

  // Looks for the device that worked before. If it stays away, it counts as gone, and the next attempt
  // starts from scratch.
  async function findWorking(isCurrent) {
    const found = working && await lookFor(devices => working && findSame(devices, working), isCurrent);
    if (!found && isCurrent()) working = null;
    return found;
  }

  // Whether Spotify still lists the device that got the last command.
  async function isConnected() {
    const devices = await refresh();
    return last === null || Boolean(findSame(devices, working ?? { id: last }));
  }

  // Best effort: opens the Spotify app, so that it registers as a device.
  async function wake(isCurrent, onWaking) {
    if (!openApp()) return null;
    onWaking(true);
    try {
      for (let attempt = 0; attempt < WAKE_ATTEMPTS; attempt += 1) {
        await delay(WAKE_INTERVAL_MS);
        if (!isCurrent()) return null;
        const device = preferredDevice(await refresh().catch(() => []));
        if (device) return device;
      }
      return null;
    } finally {
      onWaking(false);
    }
  }

  // "This device" never waits for or switches to another device: without an earlier connection it looks
  // once and fails right away. Only when Spotify was probably just opened, it gives it time to connect.
  async function target(isCurrent, justOpened) {
    if (choice === AUTO) return preferredDevice(await refresh())?.id ?? last;
    if (choice !== OWN) return choice;
    const own = working ? await findWorking(isCurrent)
      : justOpened ? await lookFor(ownDevice, isCurrent) : ownDevice(await refresh());
    if (!own) throw new SpotifyError('noowndevice');
    return own.id;
  }

  async function transfer(id, play) {
    await request('/me/player', { method: 'PUT', body: { device_ids: [id], play } });
  }

  async function send(command, id, body) {
    const startedAt = performance.now();
    const query = id ? `?device_id=${encodeURIComponent(id)}` : '';
    try {
      await request(`/me/player/${command}${query}`, { method: 'PUT', body });
    } catch (error) {
      // Spotify refuses to pause what is paused or to play what plays. That is what was asked for.
      if (error.code !== 'restricted') throw error;
    }
    commandMs = performance.now() - startedAt;
  }

  // Resolves to false when the device is not there. A device that is listed but not active often answers
  // 404; then playback is moved to it and the command is sent again.
  async function playOn(id, body, transferFirst = false) {
    const wakeUp = async () => {
      await transfer(id, false);
      await delay(TRANSFER_DELAY_MS);
    };
    try {
      if (transferFirst && id) await wakeUp().catch(() => {});
      try {
        await send('play', id, body);
      } catch (error) {
        if (error.code !== 'notfound' || !id || transferFirst) throw error;
        await wakeUp();
        await send('play', id, body);
      }
    } catch (error) {
      if (error.code === 'notfound') return false;
      throw error;
    }
    last = id;
    return true;
  }

  // Plays song ({ uris, position_ms }). resume: the last device still has it, just continue there.
  // justOpened: the user comes back to the page, probably after opening Spotify.
  // isCurrent: false once something newer was asked; then nothing more is sent.
  // isHeard(): whether the song plays, although Spotify said that the device is missing.
  // onWaking(true or false): the Spotify app is being opened.
  async function play(song, { resume = false, transferFirst = false, justOpened = false, isCurrent, isHeard, onWaking }) {
    const tryOn = (id, ...rest) => {
      if (!isCurrent()) throw new SpotifyError('cancelled');
      return playOn(id, ...rest);
    };
    const goesOn = resume && last !== null;
    const first = goesOn ? last : await target(isCurrent, justOpened);
    if (await tryOn(first, goesOn ? undefined : song, transferFirst)) return;
    if (choice === AUTO) {
      const other = preferredDevice((await refresh()).filter(device => device.id !== first));
      if (other && await tryOn(other.id, song)) return;
      const woken = await wake(isCurrent, onWaking);
      if (woken && await tryOn(woken.id, song)) return;
      throw new SpotifyError('nodevice');
    }
    // A device that Spotify lists is open, even if it did not play on this page yet.
    working ??= justOpened ? { id: first } : (await refresh()).find(device => device.id === first) ?? null;
    for (let attempt = 1; attempt <= ANSWER_ATTEMPTS; attempt += 1) {
      const found = await findWorking(isCurrent);
      // Sending a song that plays again would interrupt it. The player goes on with it after the error.
      if (!found || await isHeard()) break;
      // The device forgot what it was playing, so send the song and its position.
      if (await tryOn(found.id, song, true)) return;
      if (attempt < ANSWER_ATTEMPTS) await delay(RECONNECT_INTERVAL_MS);
    }
    throw new SpotifyError(choice === OWN ? 'noowndevice' : 'deviceunavailable');
  }

  // Never looks for devices: without the device, nothing plays anyway.
  async function pause() {
    try {
      await send('pause', last);
      return true;
    } catch (error) {
      if (error.code === 'notfound') return false;
      throw error;
    }
  }

  // The last device plays music. If it disappears, only this one is looked for.
  function rememberWorking() {
    const { id, name, type } = [...listed, reported].find(device => device?.id === last) ?? { id: last };
    working = id ? { id, name, type } : null;
  }

  // The music turned out to play on this device, although Spotify said that it is missing.
  function use(id) {
    last = id ?? last;
  }

  // Spotify named the device that plays. Its name finds it again when its ID changes.
  function report(device) {
    reported = device ?? null;
  }

  // Applies from the next play command on.
  function choose(value) {
    changes += 1;
    choice = value;
    last = null;
    working = null;
  }

  // Moves the music to a device now. Resolves to false when something else was chosen meanwhile;
  // when it fails, the old choice stays.
  async function moveTo(id, play) {
    changes += 1;
    const change = changes;
    try {
      await transfer(id, play);
    } catch (error) {
      throw error.code === 'notfound' ? new SpotifyError('deviceunavailable') : error;
    }
    if (change !== changes) return false;
    choice = id;
    last = id;
    rememberWorking();
    return true;
  }

  return {
    refresh, play, pause, use, report, isConnected, choose, moveTo, rememberWorking, isAvailable,
    listed: () => listed,
    choice: () => choice,
    commandMs: () => commandMs
  };
}
