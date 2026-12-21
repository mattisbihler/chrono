// Create page entry point: Spotify sign-in, playlist loading, export settings and Download.
// The literals below are rewritten by .github/workflows/deploy.yml and dev/server.mjs: keep them here.

import { aiPromptTypes, initAiExport, invalidateAiPrompt, isBatchSize, renderAiBatches, resetAiPrompt } from './ai-prompt.js';
import { CARD_DATA_TYPES, defaultCardColor, readCustomValues } from './card-data.js';
import { initCardPreviewInteraction, scheduleCardPreview } from './card-preview.js';
import {
  cardRowFromSong, linkCards, persistSongs, playlistSessionId, rememberSessionId, saveCard, savesSettled, scheduleCardDataSync, syncCardData
} from './cards-db.js';
import { initCardDataOptions, setCardDataTypes } from './custom-data.js';
import { initDataPull } from './data-pull.js';
import { formatReleaseDate, spotifyPlaylistId, spotifyTrackIdFromUrl, splitArtists } from './format.js';
import { createCardsPdf, shareOrDownloadPdf } from './pdf.js';
import { initPlaylistExport } from './playlist-export.js';
import { loadPreviewApi } from './preview-player.js';
import { initSongList, refreshSongList, renderSongList, sanitizeFilters } from './song-list.js';
import { $, cardUrl, clearRowMessage, config, say, sayAt, state, t } from './state.js';
import {
  isValidSavedState, markImportsSeen, readLegacyPlaylistState, readPlaylistLibrary, replacedByImport, savePlaylistState, scheduleSave
} from './storage.js';

const DEFAULT_CLIENT_ID = 'YOUR_SPOTIFY_CLIENT_ID';
const CLIENT_ID = readClientId();
const CARD_URL_PREFIX = 'https://<YOUR-HOSTNAME>/chrono/play/?id=';
const SPOTIFY_AUTHORIZE_URL = 'https://accounts.spotify.com/authorize?';
const SPOTIFY_TOKEN_URL = 'https://accounts.spotify.com/api/token';
const SPOTIFY_API_URL = 'https://api.spotify.com/v1';
const SPOTIFY_IFRAME_API_URL = 'https://open.spotify.com/embed/iframe-api/v1';
const SPOTIFY_SCOPES = 'playlist-read-private playlist-read-collaborative';
const REDIRECT = new URL('.', location.href).href;
// The songs handed to the play page for a game without printed cards, and the page that sets it up.
const GAME_DECK_KEY = 'chrono.gameDeck';
const GAME_URL = new URL('../play/#game-setup', location.href).href;
const DEFAULT_RETRY_AFTER_SECONDS = 5;

// ---- Spotify sign-in (PKCE) -----------------------------------------------

// A client ID saved in this browser overrides the deployed one.
function readClientId() {
  try {
    return localStorage.getItem('chrono.spotifyClientId')?.trim() || DEFAULT_CLIENT_ID;
  } catch {
    return DEFAULT_CLIENT_ID;
  }
}

// Tokens of another client ID are useless: drop them.
function forgetOtherClientSession() {
  const previous = sessionStorage.getItem('chrono.spotifyClientIdUsed');
  if ((previous && previous !== CLIENT_ID) || (!previous && CLIENT_ID !== DEFAULT_CLIENT_ID)) {
    ['token', 'expires', 'verifier', 'state', 'playlistUrl'].forEach(key => sessionStorage.removeItem(key));
  }
  sessionStorage.setItem('chrono.spotifyClientIdUsed', CLIENT_ID);
}

const base64Url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = size => base64Url(crypto.getRandomValues(new Uint8Array(size)));

function hasValidToken() {
  return Boolean(sessionStorage.token) && Date.now() < Number(sessionStorage.expires);
}

// The page is about to go to Spotify: do not show the playlist form for that moment.
let leavingForSignIn = false;

async function login() {
  leavingForSignIn = true;
  sessionStorage.verifier = randomString(48);
  sessionStorage.state = randomString(12);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionStorage.verifier));
  location.href = SPOTIFY_AUTHORIZE_URL + new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT,
    scope: SPOTIFY_SCOPES,
    code_challenge_method: 'S256',
    code_challenge: base64Url(hash),
    state: sessionStorage.state
  });
}

// Handles the redirect back from Spotify. Returns false when this is not a sign-in redirect.
async function finishLogin(params) {
  if (!params.has('code') && !params.has('error')) return false;
  const verifier = sessionStorage.verifier;
  const expectedState = sessionStorage.state;
  try {
    history.replaceState(null, '', REDIRECT);
    if (params.has('error') || params.get('state') !== expectedState) {
      throw new Error(t('create.signInUnverified'));
    }
    const response = await fetch(SPOTIFY_TOKEN_URL, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.get('code'),
        redirect_uri: REDIRECT,
        client_id: CLIENT_ID,
        code_verifier: verifier
      })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error_description || t('create.signInFailed'));
    if (typeof data?.access_token !== 'string' || !Number.isFinite(data.expires_in)) {
      throw new Error(t('create.signInInvalid'));
    }
    sessionStorage.token = data.access_token;
    sessionStorage.expires = Date.now() + data.expires_in * 1000;
  } finally {
    sessionStorage.removeItem('verifier');
    sessionStorage.removeItem('state');
  }
  if (sessionStorage.playlistUrl) {
    $('playlist-url').value = sessionStorage.playlistUrl;
    await loadPlaylist();
  }
  return true;
}

// ---- Playlist loading -----------------------------------------------------

class SignInRequired extends Error {}

const sleep = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

// GET from the Spotify Web API. Waits and retries on 429; throws SignInRequired on 401.
async function spotifyGet(url, failureMessage) {
  for (;;) {
    const response = await fetch(url, { headers: { Authorization: `Bearer ${sessionStorage.token}` } });
    if (response.status === 429) {
      await sleep(1000 * (Number(response.headers.get('Retry-After')) || DEFAULT_RETRY_AFTER_SECONDS));
      continue;
    }
    if (response.status === 401) throw new SignInRequired();
    if (response.status === 403) throw new Error(t('create.noAccess'));
    if (!response.ok) throw new Error(t('create.requestFailed', { message: failureMessage, status: response.status }));
    return response.json();
  }
}

async function fetchPlaylist(playlistId) {
  const tracks = [];
  let next = `${SPOTIFY_API_URL}/playlists/${playlistId}/items?limit=50`;
  while (next) {
    const page = await spotifyGet(next, t('create.playlistFailed'));
    tracks.push(...page.items.map(item => item.item || item.track));
    next = page.next;
  }
  const details = await spotifyGet(`${SPOTIFY_API_URL}/playlists/${playlistId}?fields=name`,
    t('create.detailsFailed'));
  if (typeof details.name !== 'string' || !details.name.trim()) {
    throw new Error(t('create.noName'));
  }
  return { tracks, name: details.name.trim() };
}

function songFromSpotifyTrack(track, playlistName) {
  const artists = (track.artists || []).map(artist => artist.name).filter(Boolean);
  return {
    spotifyId: track.id,
    url: '',
    title: track.name || '',
    artists,
    artist: artists.join(', '),
    primaryArtist: artists[0] || '',
    isrc: track.external_ids?.isrc || '',
    durationMs: track.duration_ms,
    releaseDate: formatReleaseDate(track.album?.release_date),
    dateEdited: false,
    shazamTags: null,
    spotifyStreams: null,
    unitsSold: null,
    peakChartPosition: null,
    wordCount: null,
    estimatedEarningsUsd: null,
    cardColor: '',
    showSingleArtist: state.settings.singleArtist,
    isBlackAndWhite: state.settings.monochrome,
    sessionId: null,
    playlist: playlistName,
    selected: true
  };
}

const isPlayableTrack = track =>
  track?.type === 'track' && !track.is_local && /^[A-Za-z0-9]+$/.test(track.id || '');

// Loading a playlist again keeps its datapoints: from this browser if it is saved here,
// otherwise from its cards in the database.
function previousCardData(playlistId) {
  let saved = null;
  try {
    saved = readPlaylistLibrary().playlists.find(item => item.id === playlistId)?.state;
  } catch {}
  return isValidSavedState(saved) ? saved : null;
}

function adoptCardDataTypes(saved, rows) {
  if (saved) {
    setCardDataTypes(saved.settings?.customDataTypes, saved.settings?.cardDataTypes || []);
    return;
  }
  const customEntries = rows.flatMap(row => (Array.isArray(row.custom_data) ? row.custom_data : []));
  setCardDataTypes(customEntries, rows.find(row => Array.isArray(row.selected_data))?.selected_data || []);
}

// Custom values that never reached the database come back from the saved playlist.
function adoptCustomValues(saved, songs) {
  const unsaved = saved?.settings?.customDataUnsaved === true;
  const savedValues = new Map(saved?.songs.map(song => [song.spotifyId, readCustomValues(song.customData)]));
  songs.forEach(song => {
    const values = savedValues.get(song.spotifyId) || {};
    if (!Object.keys(values).length || (!unsaved && Object.keys(song.customData || {}).length)) return;
    song.customData = values;
    state.customDataUnsaved = true;
  });
}

async function loadPlaylist() {
  const url = $('playlist-url').value.trim();
  const playlistId = spotifyPlaylistId(url);
  if (!playlistId) {
    say(t('create.invalidLink'));
    return;
  }
  sessionStorage.playlistUrl = url;
  if (!hasValidToken()) {
    await login();
    return;
  }

  $('generate').disabled = true;
  try {
    say(t('create.loading'));
    const { tracks, name } = await fetchPlaylist(playlistId);
    const songs = tracks.filter(isPlayableTrack).map(track => songFromSpotifyTrack(track, name));
    if (!songs.length) {
      say(t('create.noTracks'));
      return;
    }
    const sessionId = playlistSessionId(playlistId);
    const saved = previousCardData(playlistId);
    state.savedCardData = null;
    state.customDataUnsaved = false;
    await persistSongs(songs, {
      sessionId, playlistName: name, onOwnedRows: rows => adoptCardDataTypes(saved, rows)
    });
    adoptCustomValues(saved, songs);
    // Saved in Supabase: only now replace the active playlist.
    state.loadRevision += 1;
    state.playlist = { id: playlistId, sessionId, name, url };
    markImportsSeen();
    state.songs = songs;
    clearRowMessage();
    resetFilters();
    resetAiPrompt();
    renderAiBatches();
    showSongList();
    savePlaylistState();
    // persistSongs may have left a message about the database.
    if ($('status').textContent === t('create.loading')) say('');
    await syncCardData();
  } catch (error) {
    if (!(error instanceof SignInRequired)) throw error;
    sessionStorage.removeItem('token');
    await login();
  } finally {
    $('generate').disabled = false;
  }
}

// ---- Restoring a saved playlist ---------------------------------------------

function resetFilters() {
  state.filters = {};
  state.distributionTypeId = 'release-date';
}

function playlistKey() {
  return state.playlist.id || state.playlist.name.toLocaleLowerCase().replace(/[^a-z0-9]+/g, '-');
}

function restoreSettings(settings) {
  setCardDataTypes(settings.customDataTypes,
    Array.isArray(settings.cardDataTypes) ? settings.cardDataTypes : ['release-date']);
  state.savedCardData = typeof settings.savedCardData === 'string' ? settings.savedCardData : null;
  state.customDataUnsaved = settings.customDataUnsaved === true;
  state.settings = {
    monochrome: settings.monochrome === true,
    duplex: settings.duplex === true,
    singleArtist: settings.singleArtist === true,
    cardSpacing: settings.cardSpacing === true,
    yearOnly: settings.yearOnly !== false,
    coverCard: settings.coverCard === true
  };
  state.filters = sanitizeFilters(settings.selectedYearFilter, settings.selectedDataFilters);
  state.distributionTypeId = typeof settings.distributionTypeId === 'string'
    ? settings.distributionTypeId
    : 'release-date';
  syncSettingButtons();

  $('song-search').value = typeof settings.songSearch === 'string' ? settings.songSearch : '';

  $('ai-years').value = typeof settings.aiResponse === 'string' ? settings.aiResponse : '';
  $('ai-batch-size').value = isBatchSize(settings.aiBatchSize) ? settings.aiBatchSize : 'all';
  renderAiBatches();
  if ([...$('ai-batch').options].some(option => option.value === settings.aiBatch)) {
    $('ai-batch').value = settings.aiBatch;
  }
  const prompt = settings.aiPromptState;
  const validPrompt = prompt && Array.isArray(prompt.selectedTypeIds) && Array.isArray(prompt.songIndices) &&
    prompt.songIndices.every(index => Number.isInteger(index) && index >= 0 && index < state.songs.length);
  state.aiPrompt = validPrompt
    ? {
        selectedTypes: aiPromptTypes(CARD_DATA_TYPES.filter(type => prompt.selectedTypeIds.includes(type.id))),
        yearOnly: prompt.yearOnly !== false,
        songIndices: prompt.songIndices
      }
    : null;
  $('ai-response').hidden = settings.aiResponseVisible !== true;
}

// Fills in fields that older saved states do not have.
function upgradeSavedSong({ peakChartName, ...song }, index) {
  song.spotifyId ||= spotifyTrackIdFromUrl(song.url);
  // The link in the QR code always belongs to the card, also in a playlist imported from a file.
  if (song.id) song.url = cardUrl(song.id);
  song.artists = Array.isArray(song.artists)
    ? song.artists.filter(artist => typeof artist === 'string')
    : splitArtists(song.artist);
  song.customData = readCustomValues(song.customData);
  song.cardColor ||= defaultCardColor(index);
  song.showSingleArtist = song.showSingleArtist === true ||
    (!Object.hasOwn(song, 'showSingleArtist') && state.settings.singleArtist);
  song.isBlackAndWhite = song.isBlackAndWhite === true ||
    (!Object.hasOwn(song, 'isBlackAndWhite') && state.settings.monochrome);
  return song;
}

// libraryEntry overrides the ID and name stored inside the state.
function restorePlaylist(saved, libraryEntry = null) {
  state.loadRevision += 1;
  if (!saved) return false;
  if (!isValidSavedState(saved)) {
    console.error('The saved playlist state has an invalid format.');
    say(t('create.restoreFailed'));
    return false;
  }
  const savedString = value => typeof value === 'string' ? value : '';
  state.playlist = {
    id: libraryEntry?.id || savedString(saved.playlistId) || null,
    sessionId: null,
    name: libraryEntry?.name ?? savedString(saved.playlistName),
    url: savedString(saved.playlistUrl)
  };
  state.songs = saved.songs;
  restoreSettings(saved.settings || {});
  state.songs = saved.songs.map(upgradeSavedSong);

  const key = playlistKey();
  const savedSessionId = savedString(saved.sessionId);
  state.playlist.sessionId = savedSessionId || (key ? playlistSessionId(key) : crypto.randomUUID());
  if (key) rememberSessionId(key, state.playlist.sessionId);

  showSongList();
  savePlaylistState();
  if (key) linkUnsavedSongs();
  syncCardData();
  return true;
}

// Songs saved before cards were stored in Supabase get their cards now. The list is usable meanwhile.
async function linkUnsavedSongs() {
  const unsaved = state.songs.filter(song => (!song.id || !song.sessionId) && song.spotifyId);
  if (!unsaved.length || !window.chronoSupabase) return;
  try {
    await linkCards(unsaved, { sessionId: state.playlist.sessionId, playlistName: state.playlist.name });
    refreshSongList();
    savePlaylistState();
  } catch (error) {
    console.error('Could not sync saved playlist with Supabase.', error);
  }
}

function restoreRequestedPlaylist(playlistId) {
  const entry = readPlaylistLibrary().playlists.find(item => item.id === playlistId);
  if (!entry) {
    say(t('create.savedNotFound'));
    return false;
  }
  return restorePlaylist(entry.state, entry);
}

// The form starts hidden, so it never flashes before a saved playlist opens.
function showPlaylistForm() {
  if (!$('song-list').hidden) return;
  if (!$('playlist-url').value && sessionStorage.playlistUrl) $('playlist-url').value = sessionStorage.playlistUrl;
  $('playlist-form').hidden = false;
}

function showSongList() {
  $('playlist-form').hidden = true;
  const title = document.querySelector('[data-role="playlist-title"]');
  title.textContent = state.playlist.name;
  title.hidden = !state.playlist.name;
  $('download').disabled = false;
  $('play-playlist').disabled = false;
  $('song-list').hidden = false;
  document.querySelector('main').dataset.view = 'list';
  renderSongList();
  loadPreviewApi(SPOTIFY_IFRAME_API_URL);
}

// ---- Export settings --------------------------------------------------------

function syncSettingButtons() {
  const { monochrome, duplex, singleArtist, cardSpacing, yearOnly, coverCard } = state.settings;
  document.querySelector('main').dataset.color = monochrome ? 'monochrome' : 'color';
  $('color-mode').setAttribute('aria-pressed', String(monochrome));
  $('duplex-mode').setAttribute('aria-pressed', String(duplex));
  $('artist-mode').setAttribute('aria-pressed', String(singleArtist));
  $('spacing-mode').setAttribute('aria-pressed', String(cardSpacing));
  $('cover-mode').setAttribute('aria-pressed', String(coverCard));
  const yearButton = $('year-only-mode');
  const dateLabel = t(yearOnly ? 'create.yearLabel' : 'create.monthLabel');
  yearButton.setAttribute('aria-pressed', String(yearOnly));
  yearButton.textContent = t(yearOnly ? 'create.year' : 'create.month');
  yearButton.setAttribute('aria-label', dateLabel);
  yearButton.title = dateLabel;
}

// Black & white and "1 artist" are stored with every card, so the play page shows them too.
function setCardWideSetting(setting, songField) {
  state.settings[setting] = !state.settings[setting];
  state.songs.forEach(song => {
    song[songField] = state.settings[setting];
    saveCard(song, text => sayAt('export-settings-status', text));
  });
  syncSettingButtons();
  scheduleCardPreview();
}

function toggleSetting(setting) {
  state.settings[setting] = !state.settings[setting];
  syncSettingButtons();
  scheduleCardPreview();
}

function initExportSettings() {
  $('color-mode').addEventListener('click', () => setCardWideSetting('monochrome', 'isBlackAndWhite'));
  $('artist-mode').addEventListener('click', () => setCardWideSetting('singleArtist', 'showSingleArtist'));
  $('duplex-mode').addEventListener('click', () => toggleSetting('duplex'));
  $('spacing-mode').addEventListener('click', () => toggleSetting('cardSpacing'));
  $('cover-mode').addEventListener('click', () => toggleSetting('coverCard'));
  $('year-only-mode').addEventListener('click', () => {
    toggleSetting('yearOnly');
    invalidateAiPrompt(t('create.dateFormatChanged'), 'export-settings-status');
    renderSongList(); // labels of the date field change
  });
  initCardDataOptions(() => {
    if (!invalidateAiPrompt(t('create.datapointsChanged'), 'export-settings-status')) {
      sayAt('export-settings-status', '');
    }
    renderSongList();
    scheduleCardDataSync(text => sayAt('export-settings-status', text));
  });
}

// ---- Download ---------------------------------------------------------------

async function download() {
  const selected = state.songs.filter(song => song.selected);
  if (!selected.length) {
    say(t('create.selectSong'));
    return;
  }
  $('download').disabled = true;
  try {
    const hasCard = song => song.id && song.url;
    if (!selected.every(hasCard)) await savesSettled();
    if (!selected.every(hasCard)) {
      const key = playlistKey() || crypto.randomUUID();
      await persistSongs(selected, {
        sessionId: state.playlist.sessionId || playlistSessionId(key),
        playlistName: state.playlist.name
      });
      savePlaylistState();
      if (!selected.every(hasCard)) throw new Error(t('create.downloadSaveFailed'));
    }
    syncCardData(); // retries if the shown datapoints could not be saved before
    await shareOrDownloadPdf(await createCardsPdf(selected));
  } catch (error) {
    if (error.name === 'AbortError') return; // share sheet closed
    console.error(error);
    say(t('common.error', { message: error.message }));
  } finally {
    $('download').disabled = false;
  }
}

// ---- Game without printed cards ---------------------------------------------

// Hands the selected songs to the play page, which asks for the teams and runs the game.
function playPlaylist() {
  const selected = state.songs.filter(song => song.selected && song.spotifyId);
  if (!selected.length) {
    say(t('create.selectSongToPlay'));
    return;
  }
  const { id: playlistId, name: playlistName } = state.playlist;
  const cards = selected.map(song => {
    const { session_id: sessionId, ...card } = cardRowFromSong(song, { playlistName });
    return { ...card, show_month: !state.settings.yearOnly };
  });
  try {
    localStorage.setItem(GAME_DECK_KEY, JSON.stringify({ version: 1, playlistId, playlistName, cards }));
  } catch (error) {
    console.error('Could not hand the songs to the play page.', error);
    say(t('common.storageError'));
    return;
  }
  location.href = GAME_URL;
}

// ---- Imports in another tab ---------------------------------------------------

// Shows the imported version when the open playlist was replaced while this page was open.
function showImportedVersion() {
  if (replacedByImport()) location.replace(`${REDIRECT}?playlist=${encodeURIComponent(state.playlist.id)}`);
}

// ---- Start ----------------------------------------------------------------

async function init() {
  config.cardUrlPrefix = CARD_URL_PREFIX;
  forgetOtherClientSession();
  initCardPreviewInteraction();
  initSongList();
  initAiExport();
  initExportSettings();
  initDataPull();
  initPlaylistExport(playlistKey);
  // Every edit inside the list section is saved (debounced); Download saves on its own.
  ['input', 'change', 'click'].forEach(type => $('song-list').addEventListener(type, scheduleSave));
  window.addEventListener('pagehide', savePlaylistState);
  $('download').addEventListener('click', download);
  $('play-playlist').addEventListener('click', playPlaylist);
  $('playlist-form').addEventListener('submit', event => {
    event.preventDefault();
    loadPlaylist().catch(error => say(error.message));
  });

  // Back from the Spotify sign-in page, restored by the browser.
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    showPlaylistForm();
    showImportedVersion();
  });
  window.addEventListener('storage', showImportedVersion);

  const params = new URLSearchParams(location.search);
  const fromSignIn = params.has('code') || params.has('error');
  try {
    if (params.has('playlist')) {
      restoreRequestedPlaylist(params.get('playlist'));
    } else if (!params.has('new') && !fromSignIn) {
      restorePlaylist(readLegacyPlaylistState());
    }
    if (fromSignIn && sessionStorage.playlistUrl) say(t('create.loading'));
    else showPlaylistForm();
    await finishLogin(params);
  } catch (error) {
    leavingForSignIn = false;
    say(error.message);
  }
  if (!leavingForSignIn) showPlaylistForm();
}

init();
