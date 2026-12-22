// The controls of the play settings: device, turning the phone over, play length and language.
// Saving is not confirmed; a message below the control appears only when something went wrong.

import { $, role } from '../js/dom.js';
import { language, refreshLanguage, setLanguage, t } from '../js/i18n.js';
import { localStore } from '../js/storage.js';
import * as motion from './motion.js';
import { isClipLength, MAX_CLIP_SECONDS, SETTING_KEYS } from './saved-settings.js';

const DEVICE_KEY = 'chrono.playDevice';
const MOTION_CHECK_MS = 1500;

// 'own', 'auto' or a Spotify device ID.
export const savedDevice = () => localStore.get(DEVICE_KEY) || 'own';

// 0 for the whole song.
function savedClipLength() {
  const seconds = Number(localStore.get(SETTING_KEYS.clipSeconds));
  return isClipLength(seconds) ? seconds : 0;
}

// turnOver: see motion.js. onError(error) shows a problem with the devices.
export function createSettings({ player, devices, turnOver, messages, onError }) {
  const deviceSelect = $('device-select');
  const flipToPlay = role('flip-to-play');
  const wholeSong = role('whole-song');
  const clipLength = role('clip-length');
  const languageSelect = role('language');
  const statuses = { motion: role('motion-status'), clip: role('clip-status'), language: role('language-status') };

  let hasDevices = true;
  // Null until it is known whether there is a motion sensor.
  let hasMotionSensor = null;
  let motionHelp = 'settings.motionChecking';
  let deviceChanges = 0;

  // One message at a time, below the control that was changed.
  function say(control, text = '') {
    Object.entries(statuses).forEach(([name, status]) => { status.textContent = name === control ? text : ''; });
  }

  const save = (control, key, value) => say(control, localStore.set(key, value) ? '' : t('common.storageError'));

  // ---------- Device ----------

  function renderDevices() {
    const choice = devices.choice();
    const options = [[t('settings.thisDevice'), 'own'], [t('settings.automatic'), 'auto']];
    devices.listed().forEach(({ id, name, type, is_active: isActive }) => {
      options.push([`${name}${type === 'Smartphone' ? t('settings.phone') : ''}${isActive ? t('settings.active') : ''}`, id]);
    });
    // The chosen device stays chosen while Spotify does not list it.
    if (!options.some(([, id]) => id === choice)) options.push([t('settings.savedDevice'), choice]);
    deviceSelect.replaceChildren(...options.map(([label, id]) => new Option(label, id)));
    deviceSelect.value = choice;
    role('device-status').textContent = hasDevices ? '' : t('settings.noDevices');
  }

  // A device error is only removed when the device is there after all.
  function clearDeviceError() {
    if (devices.isAvailable()) messages.clear('device');
  }

  // silent: only report sign-in problems.
  async function refreshDevices({ silent = false } = {}) {
    try {
      hasDevices = (await devices.refresh()).length > 0;
      renderDevices();
      messages.clear('settings');
      clearDeviceError();
    } catch (error) {
      if (!silent || ['auth', 'unregistered'].includes(error.code)) onError(error);
    }
  }

  async function changeDevice() {
    const choice = deviceSelect.value;
    deviceChanges += 1;
    const change = deviceChanges;
    messages.clear('settings');
    try {
      // Music moves to a chosen device now. Everything else applies from the next song on.
      if (player.state().uri && !['own', 'auto'].includes(choice)) await player.moveTo(choice);
      else devices.choose(choice);
    } catch (error) {
      if (change !== deviceChanges) return;
      onError(error);
    }
    if (change !== deviceChanges) return;
    renderDevices();
    localStore.set(DEVICE_KEY, devices.choice());
    clearDeviceError();
  }

  // ---------- Turning the phone over ----------

  const wantsTurnOver = () => localStore.get(SETTING_KEYS.flipToPlay) === 'true';

  function renderMotion() {
    const available = Boolean(hasMotionSensor);
    flipToPlay.disabled = !available;
    flipToPlay.checked = wantsTurnOver() && hasMotionSensor !== false;
    role('motion-setting').classList.toggle('is-disabled', !available && hasMotionSensor !== null);
    role('motion-support').textContent = t(motionHelp);
  }

  function setMotionSensor(available) {
    hasMotionSensor = available;
    motionHelp = available ? 'settings.motionAvailable' : 'settings.motionMissing';
    renderMotion();
  }

  // The saved choice stays when there is no sensor: it can come back, for example after a browser setting changed.
  async function checkMotionSensor() {
    if (!motion.isSupported()) setMotionSensor(false);
    else if (motion.needsPermission()) setMotionSensor(true);
    else {
      const available = await motion.hasReading(MOTION_CHECK_MS);
      // Pages in the background get no readings. Coming back checks again.
      if (available || !document.hidden) setMotionSensor(available);
    }
  }

  async function changeFlipToPlay() {
    motionHelp = 'settings.motionAvailable';
    // A song that waits for the phone to be turned over no longer has to.
    if (!flipToPlay.checked) turnOver.cancel();
    else if (motion.needsPermission()) {
      try {
        if (!await motion.requestPermission()) {
          motionHelp = 'settings.motionDenied';
          flipToPlay.checked = false;
        } else if (!await motion.hasReading(MOTION_CHECK_MS)) {
          setMotionSensor(false);
          return;
        }
      } catch (error) {
        console.error('Could not ask for the motion sensor.', error);
        motionHelp = 'settings.motionRequestFailed';
        flipToPlay.checked = false;
      }
    }
    save('motion', SETTING_KEYS.flipToPlay, String(flipToPlay.checked));
    renderMotion();
  }

  // ---------- Play length ----------

  // The entered length in seconds, 0 for the whole song, or null when it is invalid.
  function enteredClipLength() {
    if (wholeSong.checked) return 0;
    const seconds = Number(clipLength.value);
    return isClipLength(seconds) ? seconds : null;
  }

  function saveClipLength() {
    const seconds = enteredClipLength();
    role('clip-length-row').hidden = wholeSong.checked;
    clipLength.setAttribute('aria-invalid', String(seconds === null));
    if (seconds === null) say('clip', t('settings.clipInvalid', { max: MAX_CLIP_SECONDS }));
    else save('clip', SETTING_KEYS.clipSeconds, String(seconds));
  }

  // Not while typing: "6" on the way to "60" would stop the song.
  function applyClipLength() {
    const seconds = enteredClipLength();
    if (seconds !== null) player.setClipLength(seconds);
  }

  function initClipLength() {
    const seconds = savedClipLength();
    wholeSong.checked = seconds === 0;
    role('clip-length-row').hidden = seconds === 0;
    if (seconds) clipLength.value = String(seconds);
    clipLength.setAttribute('aria-invalid', 'false');
    player.setClipLength(seconds);
  }

  // ---------- Export and import ----------

  // The settings for an export of everything. Null for those that were never chosen.
  function settingsToExport() {
    const isSaved = key => localStore.get(key) !== null;
    // Without a sensor, "off" says nothing about other devices.
    const knowsTurnOver = wantsTurnOver() || (isSaved(SETTING_KEYS.flipToPlay) && !flipToPlay.disabled);
    return {
      language: localStore.get(SETTING_KEYS.language),
      clipSeconds: isSaved(SETTING_KEYS.clipSeconds) ? savedClipLength() : null,
      flipToPlay: knowsTurnOver ? wantsTurnOver() : null,
      gameOptions: localStore.getJson(SETTING_KEYS.gameOptions),
      game: localStore.getJson(SETTING_KEYS.game)
    };
  }

  // Applies settings that an import has just saved. Game options and games are read when they are needed.
  function applyImported() {
    say();
    initClipLength();
    renderMotion();
    // A song that waits for the phone to be turned over no longer has to.
    if (!wantsTurnOver()) turnOver.cancel();
    refreshLanguage();
  }

  // ---------- Setup ----------

  deviceSelect.addEventListener('change', changeDevice);
  $('btn-refresh-devices').addEventListener('click', () => refreshDevices());
  flipToPlay.addEventListener('change', changeFlipToPlay);
  wholeSong.addEventListener('change', saveClipLength);
  clipLength.addEventListener('input', saveClipLength);
  [wholeSong, clipLength].forEach(input => input.addEventListener('change', applyClipLength));
  languageSelect.addEventListener('change', () => {
    say('language', setLanguage(languageSelect.value) ? '' : t('common.storageError'));
  });
  window.addEventListener('chrono:languagechange', () => {
    languageSelect.value = language();
    say();
    renderDevices();
    renderMotion();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !hasMotionSensor) void checkMotionSensor();
  });
  languageSelect.value = language();
  initClipLength();
  renderDevices();
  renderMotion();
  void checkMotionSensor();

  return {
    refreshDevices,
    settingsToExport,
    applyImported,
    // Whether a song has to wait until the phone is turned over.
    needsTurnOver: () => wantsTurnOver() && hasMotionSensor !== false
  };
}
