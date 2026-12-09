"use strict";

const DEFAULT_CLIENT_ID = '0fdf3004865545cbbe13d06debb4d77c';
const CLIENT_ID_KEY = 'chrono.spotifyClientId';
const form = document.querySelector('[data-role="settings-form"]');
const clientIdInput = document.querySelector('[data-role="spotify-client-id"]');
const status = document.querySelector('[data-role="settings-status"]');
const resetButton = document.querySelector('[data-role="reset-client-id"]');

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

function init() {
  try {
    clientIdInput.value = localStorage.getItem(CLIENT_ID_KEY) || DEFAULT_CLIENT_ID;
  } catch (error) {
    showError(error);
  }

  form.addEventListener('submit', event => event.preventDefault());

  clientIdInput.addEventListener('input', saveClientId);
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
