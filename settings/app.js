"use strict";

const DEFAULT_CLIENT_ID = '0fdf3004865545cbbe13d06debb4d77c';
const CLIENT_ID_KEY = 'chrono.spotifyClientId';
const FLIP_TO_PLAY_KEY = 'chrono.flipToPlay';
const form = document.querySelector('[data-role="settings-form"]');
const clientIdInput = document.querySelector('[data-role="spotify-client-id"]');
const status = document.querySelector('[data-role="settings-status"]');
const resetButton = document.querySelector('[data-role="reset-client-id"]');
const flipToPlayInput = document.querySelector('[data-role="flip-to-play"]');
const motionSetting = document.querySelector('[data-role="motion-setting"]');
const motionSupport = document.querySelector('[data-role="motion-support"]');

function hasOrientationReading(timeout) {
  return new Promise(resolve => {
    let timer;
    const finish = available => {
      clearTimeout(timer);
      window.removeEventListener('deviceorientation', onOrientation);
      resolve(available);
    };
    const onOrientation = event => {
      if (Number.isFinite(event.beta) && Number.isFinite(event.gamma)) finish(true);
    };
    window.addEventListener('deviceorientation', onOrientation);
    timer = setTimeout(() => finish(false), timeout);
  });
}

function setMotionAvailable(available) {
  flipToPlayInput.disabled = !available;
  motionSetting.classList.toggle('is-disabled', !available);
  if (!available) {
    flipToPlayInput.checked = false;
    try {
      localStorage.setItem(FLIP_TO_PLAY_KEY, 'false');
    } catch (error) {
      showError(error);
    }
    motionSupport.textContent = 'Unavailable: this device has no accessible motion sensor.';
    return;
  }
  motionSupport.textContent = 'When enabled, turn the screen face down to start playback.';
}

function showError(error) {
  status.textContent = 'Error: Browser storage is unavailable.';
  console.error('Unable to save Spotify client ID setting.', error);
}

function saveClientId() {
  const clientId = clientIdInput.value.trim();
  if (!clientId) {
    clientIdInput.setCustomValidity('Enter a Spotify client ID.');
    status.textContent = 'Error: Enter a Spotify client ID.';
    return;
  }

  clientIdInput.setCustomValidity('');
  try {
    if (clientId === DEFAULT_CLIENT_ID) {
      localStorage.removeItem(CLIENT_ID_KEY);
    } else {
      localStorage.setItem(CLIENT_ID_KEY, clientId);
    }
    status.textContent = 'Saved: Spotify will use this client ID the next time you connect.';
  } catch (error) {
    showError(error);
  }
}

function saveFlipToPlay() {
  try {
    localStorage.setItem(FLIP_TO_PLAY_KEY, String(flipToPlayInput.checked));
    status.textContent = 'Saved: Playback settings are updated.';
  } catch (error) {
    showError(error);
  }
}

function init() {
  try {
    clientIdInput.value = localStorage.getItem(CLIENT_ID_KEY) || DEFAULT_CLIENT_ID;
    flipToPlayInput.checked = localStorage.getItem(FLIP_TO_PLAY_KEY) === 'true';
  } catch (error) {
    showError(error);
  }

  if (typeof window.DeviceOrientationEvent === 'undefined') {
    setMotionAvailable(false);
  } else if (typeof window.DeviceOrientationEvent.requestPermission === 'function') {
    setMotionAvailable(true);
  } else {
    hasOrientationReading(1500).then(setMotionAvailable);
  }

  form.addEventListener('submit', event => event.preventDefault());

  clientIdInput.addEventListener('input', saveClientId);
  flipToPlayInput.addEventListener('change', async () => {
    if (flipToPlayInput.checked && window.DeviceOrientationEvent
      && typeof window.DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const permission = await window.DeviceOrientationEvent.requestPermission();
        if (permission !== 'granted') {
          flipToPlayInput.checked = false;
          motionSupport.textContent = 'Motion sensor permission was not granted.';
          saveFlipToPlay();
          return;
        }
        if (!await hasOrientationReading(1500)) {
          setMotionAvailable(false);
          saveFlipToPlay();
          return;
        }
      } catch (error) {
        flipToPlayInput.checked = false;
        motionSupport.textContent = 'Motion sensor permission could not be requested.';
        console.error('Unable to access the device motion sensor.', error);
        return;
      }
    }
    saveFlipToPlay();
  });

  resetButton.addEventListener('click', () => {
    try {
      localStorage.removeItem(CLIENT_ID_KEY);
      clientIdInput.value = DEFAULT_CLIENT_ID;
      clientIdInput.setCustomValidity('');
      status.textContent = 'Saved: Using Chrono’s default Spotify client ID.';
    } catch (error) {
      showError(error);
    }
  });
}

init();
