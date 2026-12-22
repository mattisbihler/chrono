// The create page: signs in to Spotify, opens a playlist and offers Download and the game.
// .github/workflows/deploy.yml and dev/server.mjs replace the first four literals: keep them in this file.

import { $, role } from '../js/dom.js';
import { spotifyPlaylistId } from '../js/format.js';
import { apply, refreshLanguage, t } from '../js/i18n.js';
import { findPlaylist } from '../js/library.js';
import { createSpotifyApi } from '../js/spotify-api.js';
import { createAuth } from '../js/spotify-auth.js';
import { localStore, sessionStore } from '../js/storage.js';
import { initAiResearch, invalidateAiPrompt, renderAiResearch } from './ai-research.js';
import { initCardDesign, renderCardDesign } from './card-design.js';
import { initCardPreviews } from './card-preview.js';
import { cardRow, hasCard, hasOwnCard, initCardSync, renewCardLinks, syncCards } from './card-sync.js';
import { showSavedFilters } from './filters.js';
import { initLookups } from './lookups.js';
import { clearRowMessage, say } from './messages.js';
import { createCardsPdf, shareOrDownloadPdf } from './pdf.js';
import { initPlaylistExport } from './playlist-export.js';
import { loadPreviewApi } from './preview-player.js';
import {
  isValidSavedPlaylist, readLegacyPlaylist, restorePlaylist, savePlaylistNow, scheduleSave, stopSaving, wasImportedElsewhere
} from './saved-playlist.js';
import { initSongList, refreshSongList, renderSongList } from './song-list.js';
import { loadSpotifyPlaylist } from './spotify-playlist.js';
import { selectedSongs, state } from './state.js';

const SPOTIFY_CLIENT_ID = 'YOUR_SPOTIFY_CLIENT_ID';
const CARD_URL_PREFIX = 'https://<YOUR-HOSTNAME>/chrono/play/?id=';
const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize?';
const SPOTIFY_IFRAME_API_URL = 'https://open.spotify.com/embed/iframe-api/v1';
const SPOTIFY_SCOPE = 'playlist-read-private playlist-read-collaborative';
const REDIRECT_URI = new URL('.', location.href).href;
const PLAYLIST_URL_KEY = 'playlistUrl'; // the link in the form, also while the user is at Spotify
const MAX_RATE_WAIT_MS = 30_000;
const RATE_RETRIES = 10;
// The songs for a game without printed cards, and the page that sets it up.
const GAME_DECK_KEY = 'chrono.gameDeck';
const GAME_URL = '../play/#game-setup';

let auth = null;
let request = null;
let isStored = false; // the last save reached the browser storage

// ---------- Opening a playlist ----------

function showForm() {
  $('playlist-url').value ||= sessionStore.get(PLAYLIST_URL_KEY) ?? '';
  $('playlist-form').hidden = false;
}

// Shows the playlist in the state, saves it and gives it an address that survives a reload.
async function showPlaylist() {
  const { id, name } = state.playlist;
  const title = role('playlist-title');
  title.textContent = name;
  title.hidden = !name;
  $('playlist-form').hidden = true;
  $('switch-account').hidden = true;
  $('song-list').hidden = false;
  $('download').disabled = false;
  $('play-playlist').disabled = false;
  document.querySelector('main').dataset.view = 'list';
  renderCardDesign();
  renderAiResearch();
  showSavedFilters();
  renderSongList();
  loadPreviewApi(SPOTIFY_IFRAME_API_URL);
  isStored = savePlaylistNow();
  if (id && isStored) history.replaceState(null, '', `?${new URLSearchParams({ playlist: id })}`);

  const needsCards = !state.songs.every(hasOwnCard);
  await syncCards();
  if (needsCards) refreshSongList();
}

function openSavedPlaylist(saved) {
  if (!isValidSavedPlaylist(saved)) {
    say(t('create.restoreFailed'));
    return;
  }
  restorePlaylist(saved);
  renewCardLinks();
  showPlaylist();
}

function openRequestedPlaylist(id) {
  const entry = findPlaylist(id);
  if (entry) openSavedPlaylist({ ...entry.state, playlistId: entry.id, playlistName: entry.name });
  else say(t('create.savedNotFound'));
}

// ---------- Spotify ----------

const SIGN_IN_PROBLEM_KEYS = {
  cancelled: 'create.signInUnverified',
  unverified: 'create.signInUnverified',
  invalid: 'create.signInInvalid',
  network: 'play.error.network',
  storage: 'common.storageError'
};

function showSignInProblem(error) {
  const key = SIGN_IN_PROBLEM_KEYS[error.code];
  say(key ? t(key) : error.description || t('create.signInFailed'));
}

const signIn = (options = {}) =>
  auth.login({ pending: { [PLAYLIST_URL_KEY]: $('playlist-url').value.trim() }, ...options }).catch(showSignInProblem);

// afterSignIn: do not sign in once more when Spotify rejects the new token, or it would never end.
async function loadPlaylist({ afterSignIn = false } = {}) {
  const url = $('playlist-url').value.trim();
  const id = spotifyPlaylistId(url);
  $('switch-account').hidden = true;
  if (!id) {
    say(t('create.invalidLink'));
    return;
  }
  sessionStore.set(PLAYLIST_URL_KEY, url);
  if (!auth.isSignedIn() && !afterSignIn) {
    await signIn();
    return;
  }
  $('generate').disabled = true;
  say(t('create.loading'));
  try {
    await loadSpotifyPlaylist(request, id, url);
    say('');
    showPlaylist();
  } catch (error) {
    if (error.code === 'auth') {
      auth.forget();
      if (!afterSignIn) {
        await signIn();
        return;
      }
    }
    console.warn('Could not load the playlist.', error);
    say(error.message);
    $('switch-account').hidden = error.code !== 'unregistered';
  } finally {
    $('generate').disabled = false;
  }
}

// Back from Spotify: continues with the playlist the user wanted to load.
async function finishSignIn(params) {
  const url = sessionStore.get(PLAYLIST_URL_KEY);
  if (url) {
    $('playlist-url').value = url;
    say(t('create.loading'));
  }
  try {
    await auth.finishLogin(params);
  } catch (error) {
    showSignInProblem(error);
    return;
  }
  if (url) await loadPlaylist({ afterSignIn: true });
}

// ---------- Download and game ----------

async function download() {
  const songs = selectedSongs();
  if (!songs.length) {
    say(t('create.selectSong'));
    return;
  }
  const button = $('download');
  const hadFocus = button === document.activeElement;
  const progress = t('create.creatingPdf');
  button.disabled = true;
  clearRowMessage(); // may say that an edit is sent again with Download
  say(progress);
  try {
    // Also sends edits that could not be saved before. Only songs that may get another QR code have to wait.
    const synced = syncCards();
    if (!songs.every(hasOwnCard)) await synced;
    if (songs.every(hasCard)) await shareOrDownloadPdf(await createCardsPdf(songs));
    else if ($('status').textContent === progress) say(t('create.downloadSaveFailed'));
  } catch (error) {
    if (error.name !== 'AbortError') { // the share sheet was closed
      console.error('Could not create the PDF.', error);
      say(t('common.error', { message: error.message }));
    }
  } finally {
    // The database may have reported a problem meanwhile.
    if ($('status').textContent === progress) say('');
    button.disabled = false;
    if (hadFocus) button.focus();
  }
}

// Hands the selected songs to the play page, which asks for the teams and runs the game.
function startGame() {
  const songs = selectedSongs().filter(song => song.spotifyId);
  if (!songs.length) {
    say(t('create.selectSongToPlay'));
    return;
  }
  const isHandedOver = localStore.setJson(GAME_DECK_KEY, {
    version: 1,
    playlistId: state.playlist.id,
    playlistName: state.playlist.name,
    cards: songs.map(song => ({ ...cardRow(song), show_month: !state.settings.yearOnly }))
  });
  if (isHandedOver) location.href = GAME_URL;
  else say(t('common.storageError'));
}

// ---------- Start ----------

// The browser can show this page again as it was left. Other pages may have changed the language, removed
// the playlist or fixed one of its cards, and saving the old state would undo that: open it again.
function onPageShow(event) {
  if (!event.persisted) return;
  if (state.songs.length) {
    if (isStored) {
      stopSaving();
      location.reload();
    }
    return;
  }
  refreshLanguage();
  showForm();
}

// The open playlist was replaced by an import in another tab: shows that version.
function onStorage() {
  if (!wasImportedElsewhere()) return;
  stopSaving();
  location.replace(`${REDIRECT_URI}?${new URLSearchParams({ playlist: state.playlist.id })}`);
}

function initPage() {
  apply();
  initCardSync(CARD_URL_PREFIX);
  initCardPreviews();
  initSongList(() => invalidateAiPrompt(t('ai.batchChanged')));
  initCardDesign();
  initAiResearch();
  initLookups();
  initPlaylistExport();
  $('download').addEventListener('click', download);
  $('play-playlist').addEventListener('click', startGame);
  $('switch-account').addEventListener('click', () => signIn({ chooseAccount: true }));
  $('playlist-form').addEventListener('submit', event => {
    event.preventDefault();
    loadPlaylist();
  });
  // Whatever the user changes in the list section is saved.
  ['input', 'change', 'click'].forEach(type => $('song-list').addEventListener(type, scheduleSave));
  window.addEventListener('pagehide', () => { isStored = savePlaylistNow(); });
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('storage', onStorage);
}

async function init() {
  initPage();
  auth = createAuth({
    clientId: SPOTIFY_CLIENT_ID,
    authorizeUrl: SPOTIFY_AUTHORIZE_URL,
    redirectUri: REDIRECT_URI,
    scope: SPOTIFY_SCOPE,
    store: sessionStore,
    keys: { access: 'token', expires: 'expires' }
  });
  request = createSpotifyApi(auth, { maxWaitMs: MAX_RATE_WAIT_MS, rateRetries: RATE_RETRIES });

  const params = new URLSearchParams(location.search);
  if (params.has('code') || params.has('error')) await finishSignIn(params);
  else if (params.has('playlist')) openRequestedPlaylist(params.get('playlist'));
  else if (!params.has('new') && readLegacyPlaylist()) openSavedPlaylist(readLegacyPlaylist());
  // Only now, so the form does not flash before a playlist opens.
  if (!state.songs.length) showForm();
}

init();
