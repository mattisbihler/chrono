// Play page: scans a Chrono card, loads it and plays its song with Spotify, in the page itself.
//   player.js, web-player.js     the music, without DOM access
//   devices.js                   this page or another Spotify device
//   card-view.js, messages.js    the card and the message on screen
//   settings.js, fullscreen.js   play settings
//   backup.js, backup-import.js  export and import of playlists and settings
//   fix-card.js                  the form for cards whose song is gone
//   wake-lock.js                 keeps the screen on while music plays
//   motion.js, error-sound.js    waiting for the phone to be turned over, and errors nobody can see
//   game.js, game-setup.js, game-logic.js, timeline.js    games without printed cards

import { createCardsApi } from '../js/cards-api.js';
import { $, role } from '../js/dom.js';
import { spotifyTrackId } from '../js/format.js';
import { apply, refreshLanguage, setLabel, t } from '../js/i18n.js';
import { createSpotifyApi } from '../js/spotify-api.js';
import { createAuth, SpotifyError } from '../js/spotify-auth.js';
import { localStore } from '../js/storage.js';
import { supabase } from '../js/supabase.js';
import { initBackup } from './backup.js';
import { createCardView } from './card-view.js';
import { createDevices } from './devices.js';
import { playErrorSound } from './error-sound.js';
import { canFixCard, createFixCard } from './fix-card.js';
import { initFullscreen } from './fullscreen.js';
import { createGameMode } from './game.js';
import { createMessages } from './messages.js';
import { createTurnOver, isFaceDown } from './motion.js';
import { createPlayer, findTrack } from './player.js';
import { createScanner } from './scanner.js';
import { createSettings, savedDevice } from './settings.js';
import { keepScreenOn, renewScreenLock } from './wake-lock.js';
import { createWebPlayer, isConnectionError } from './web-player.js';

// The deploy workflow and dev/server.mjs replace the client ID, dev/server.mjs also the address.
const CLIENT_ID = 'YOUR_SPOTIFY_CLIENT_ID';
const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize?';
// streaming, user-read-email and user-read-private are what the player in the page needs.
// user-read-playback-state is for playing on other devices.
const SCOPE = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';
const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
// This page without parameters. Also registered as redirect URI at Spotify.
const PAGE_URL = new URL('.', location.href).href;
const PENDING_KEYS = ['pendingCardId', 'pendingTrack', 'pendingView'];

const CARD_ID = /^[A-Za-z0-9]{10}$/;
// A handled code is ignored for a while, because its card often stays in view of the camera.
const SCAN_COOLDOWN_MS = 10_000;
// Shorter after a connection problem, so that the same card can be tried again.
const SCAN_RETRY_MS = 3000;

const ERROR_KEYS = ['noplayer', 'unsupported', 'notplaying', 'deviceunavailable', 'trackgone', 'premium', 'unregistered', 'playerauth',
  'rate', 'auth', 'storage', 'network', 'fail'];

// ---------- State ----------

// The song on screen: { trackId, card }. card is null for the QR code of a plain Spotify song.
let song = null;
// Loading a card and waiting for the phone take a while. Starting something else makes them outdated.
let latestTask = 0;
let viewAfterSettings = 'scan';
// The address once the settings are closed.
let pageAddress = location.href.replace(/#settings$/, '');
// The settings were opened in the page, so Back can go back in the history.
let settingsInHistory = false;
// The scanner shows why the sign-in failed. That matters more than a problem with the camera.
let hasSignInProblem = false;
let isLoadingScannedCard = false;
// Scanned code -> time until which it is ignored.
const ignoredCodes = new Map();
let progressFrame = null;

function newTask() {
  latestTask += 1;
  const task = latestTask;
  return () => task === latestTask;
}

// ---------- Parts of the page ----------

const main = document.querySelector('main');
const views = {
  scan: $('scan'), play: $('play'), settings: $('play-settings'), fix: $('fix-card'),
  'game-setup': $('game-setup-view'), 'game-result': $('game-result-view')
};
const pauseButton = $('btn-pause');
const settingsLink = role('play-settings-open');
const settingsBack = role('play-settings-back');

const auth = createAuth({
  clientId: CLIENT_ID, authorizeUrl: AUTHORIZE_URL, redirectUri: PAGE_URL, scope: SCOPE,
  store: localStore, keys: { access: 'access', refresh: 'refresh', expires: 'exp', scope: 'scope' }
});
const request = createSpotifyApi(auth);
const cardsApi = createCardsApi(supabase);
const messages = createMessages();
const cardView = createCardView({ onFlip: renderTurned, onSeek: seekTo });
const scanner = createScanner({
  video: $('video'),
  canvas: $('canvas'),
  onCode: handleCode,
  onError: key => { if (!hasSignInProblem) showOnScanner(key); }
});
const web = createWebPlayer({ loadSdk, getToken: () => auth.getToken(), request });
const devices = createDevices({ request, web, choice: savedDevice() });
const player = createPlayer({
  request,
  web: devices,
  onChange: renderPlayer,
  onError: showPlaybackError,
  onRecover: () => messages.clear('connection'),
  onClipEnd: () => messages.show('playback', 'play.clipFinished'),
  onTrack: showTrack
});
const turnOver = createTurnOver({
  messages,
  onChange() {
    game.setWaiting(turnOver.isWaiting());
    renderPlayer();
  }
});
const settings = createSettings({
  player, devices, turnOver, messages, onError: showSettingsError, onPlayError: showPlaybackError
});
const game = createGameMode({
  cardView, messages, show: showNext, currentView, setAddress,
  playCard(card) {
    renderCard(card);
    void playSong(card.spotify_id, card);
  },
  stopMusic: () => void stopSong().catch(logPauseError)
});
const fixCard = createFixCard({
  cardsApi,
  findTrack: trackId => findTrack(request, trackId),
  describeError: errorText,
  onFixed: openCard,
  onClose() {
    show('play');
    showTrackGone();
  }
});

// ---------- Views ----------

function currentView() {
  return main.dataset.view;
}

function show(view) {
  const focused = document.activeElement;
  for (const [name, element] of Object.entries(views)) element.hidden = name !== view;
  const hasTopBar = view === 'scan' || view === 'play';
  role('play-header').hidden = !hasTopBar;
  main.dataset.view = view;
  messages.place(view === 'settings' ? role('settings-message-slot') : game.isActive() ? role('game-message-slot') : null);
  game.shown(view);
  renderTurned();
  // The focused control disappeared: go on at the start of the new view.
  if (!focused?.closest('[hidden]')) return;
  if (!hasTopBar) role(focused === settingsLink ? 'play-settings-back' : 'game-back', views[view])?.focus();
  else (views.settings.contains(focused) ? settingsLink : $('home')).focus();
}

// For views that open on their own. They do not close the settings, but come up afterwards.
function showNext(view) {
  if (currentView() === 'settings') viewAfterSettings = view;
  else show(view);
}

// The settings keep their address while they are open, so that Back works.
function setAddress(address) {
  pageAddress = address;
  if (currentView() !== 'settings') history.replaceState(null, '', address);
}

function openSettings() {
  if (currentView() === 'settings') return;
  // A card that was just scanned does not open over the settings.
  if (scanner.isRunning()) newTask();
  scanner.stop();
  viewAfterSettings = currentView();
  show('settings');
  void settings.refreshDevices({ silent: true });
}

function closeSettings() {
  if (currentView() !== 'settings') return;
  settingsInHistory = false;
  messages.clear('settings');
  show(viewAfterSettings);
  setAddress(pageAddress);
  if (viewAfterSettings === 'scan') void scanner.start();
}

// The settings are the first view, for example from the landing page: Back leads there.
function openSettingsFromHome() {
  settingsBack.href = '../';
  settingsBack.dataset.home = 'true';
  setLabel(settingsBack, 'common.backHome');
  openSettings();
}

// Shows the scanner. problem: why, as a translation key or a function.
function openScanner(problem = null, { isSignInProblem = false } = {}) {
  hasSignInProblem = isSignInProblem;
  song = null;
  messages.clear();
  if (problem) messages.show('page', problem);
  setAddress(PAGE_URL);
  showNext('scan');
  if (currentView() === 'scan') void scanner.start();
}

function showOnScanner(key) {
  messages.clear();
  messages.show('page', key);
}

// ---------- Problems with Spotify ----------

function errorText(error) {
  const code = { forbidden: 'premium', invalid: 'fail' }[error.code] ?? error.code;
  return t(`play.error.${ERROR_KEYS.includes(code) ? code : 'default'}`);
}

const retryAction = {
  unregistered: { key: 'play.switchAccount', run: () => signInAgain({ chooseAccount: true }) },
  playerauth: { key: 'play.signInAgain', run: () => signInAgain() }
};

function showPlaybackError(error) {
  console.error('Spotify playback request failed.', error);
  // Nobody sees the message while the phone lies on its screen, so make it audible.
  if (isFaceDown()) void playErrorSound();
  messages.clear('connection', 'playback');
  if (error.code === 'auth') signInAgain();
  else if (error.code === 'trackgone') showTrackGone();
  else {
    const owner = isConnectionError(error) ? 'connection' : 'playback';
    messages.show(owner, () => errorText(error), { action: retryAction[error.code] ?? null });
  }
}

// Problems with the device list do not touch the message about the song.
function showSettingsError(error) {
  console.error('Could not read the Spotify devices.', error);
  if (error.code === 'auth') signInAgain();
  else messages.show('settings', () => errorText(error), { action: retryAction[error.code] ?? null });
}

const logPauseError = error => console.error('Could not pause the last song.', error);

// Spotify no longer has the song. The browser that created the card can fix it, but not during a game:
// the form would reveal the song.
function showTrackGone() {
  const card = song?.card;
  if (!card || game.isActive()) messages.show('playback', 'play.error.trackgone');
  else if (!canFixCard(card.id)) messages.show('playback', () => `${t('play.error.trackgone')} ${t('fix.notOwner')}`);
  else {
    const openForm = () => {
      messages.clear();
      show('fix');
      fixCard.open(card);
    };
    messages.show('playback', 'play.error.trackgone', { action: { key: 'fix.open', run: openForm } });
  }
}

// ---------- Spotify sign-in ----------

// Goes to Spotify. cardId, trackId, view: what to open after the return.
async function signIn({ cardId = null, trackId = null, view = null, chooseAccount = false }) {
  scanner.stop();
  messages.clear();
  messages.show('page', 'play.connecting');
  await auth.login({ chooseAccount, pending: { pendingCardId: cardId, pendingTrack: trackId, pendingView: view } });
}

// Comes back to the current card, song, settings or game.
function signInAgain({ chooseAccount = false } = {}) {
  const inGame = game.isActive();
  const settingsView = settingsBack.dataset.home ? 'settings-home' : 'settings';
  const target = inGame ? { view: 'game' } : {
    cardId: song?.card?.id,
    trackId: song?.card ? null : song?.trackId,
    view: currentView() === 'settings' ? settingsView : null
  };
  auth.forget();
  signIn({ ...target, chooseAccount }).catch(error => {
    auth.forget();
    void stopSong().catch(logPauseError);
    showSignInProblem(() => errorText(error), inGame);
  });
}

const isGameView = view => view === 'game' || view === 'game-setup';

// text: a function. A game shows the problem in its setup, everything else on the scanner.
function showSignInProblem(text, inGame) {
  if (inGame) game.openSetup(text());
  else openScanner(text, { isSignInProblem: true });
}

// Back from the Spotify sign-in page.
async function finishSignIn(params) {
  const [cardId, trackId, view] = PENDING_KEYS.map(key => localStore.get(key));
  PENDING_KEYS.forEach(key => localStore.remove(key));
  try {
    await auth.finishLogin(params);
  } catch (error) {
    console.warn('Spotify sign-in failed.', error);
    const key = { cancelled: 'play.signInCancelled', unverified: 'play.signInUnverified' }[error.code] ?? 'play.signInFailed';
    showSignInProblem(() => t(key), isGameView(view));
    return;
  }
  pageAddress = PAGE_URL;
  if (cardId) await openCard(cardId);
  else if (trackId) await playSong(trackId);
  else if (view) openView(view);
  else openScanner();
  void connectPlayer();
}

// Connects the player right away, so that the first song starts without a wait and an account that cannot
// be used is told before the first scan. Other problems show up with the first song.
async function connectPlayer() {
  try {
    await devices.connect();
  } catch (error) {
    if (['premium', 'unregistered', 'unsupported', 'playerauth'].includes(error.code)) showPlaybackError(error);
    else console.warn('Could not connect the Spotify player yet.', error);
  }
}

// ---------- Songs ----------

function renderCard(card) {
  try {
    cardView.render(card);
  } catch (error) {
    console.error('Could not draw the card.', error); // the song plays anyway
  }
}

// The details of a plain Spotify song are only known once Spotify plays it.
function showTrack(track) {
  if (!song || song.card || song.isShown) return;
  song.isShown = true;
  renderCard({ title: track.name ?? '', artists: (track.artists ?? []).map(({ name }) => name).filter(Boolean) });
  animateProgress();
}

// Resolves once Spotify paused the song.
function stopSong() {
  newTask();
  turnOver.cancel();
  return player.stop();
}

// Plays a song. Its card was drawn before; card is null for a plain Spotify song.
async function playSong(trackId, card = null) {
  const isCurrent = newTask();
  // It can also run here when the settings were closed while the card of a link was loading.
  scanner.stop();
  turnOver.cancel();
  song = { trackId, card };
  if (!auth.isSignedIn()) {
    signInAgain();
    return;
  }
  messages.clear('connection', 'playback', 'page');
  if (!card) cardView.clear();
  cardView.setFlipped(false);
  const keepCard = () => { if (card?.id && !game.isActive()) setAddress(`?id=${card.id}`); };
  const waits = settings.needsTurnOver();
  // Without waiting, the next song takes over from the last one.
  if (waits) player.stop().catch(logPauseError);
  player.load(`spotify:track:${trackId}`);
  showNext('play');
  if (waits && !await waitForTurnOver()) {
    // No sensor, or the setting was turned off meanwhile: Play tries again.
    if (isCurrent()) keepCard();
    return;
  }
  try {
    await player.start();
  } catch (error) {
    if (!isCurrent()) return;
    const isAboutCard = isConnectionError(error) || ['auth', 'unregistered', 'playerauth', 'trackgone'].includes(error.code);
    if (!isAboutCard && !game.isActive()) {
      ignoreCode(card?.id ?? trackId, error.code === 'network' ? SCAN_RETRY_MS : SCAN_COOLDOWN_MS);
      openScanner();
      showPlaybackError(error);
      return;
    }
    showPlaybackError(error);
  }
  if (isCurrent()) keepCard();
}

// Resolves to true when the phone was turned over.
async function waitForTurnOver() {
  const result = await turnOver.wait();
  if (result === false) messages.show('playback', 'play.motionUnavailable');
  return result === true;
}

async function togglePlayback() {
  const { phase } = player.state();
  // The button shows Play while the song loads, so a tap must not pause it.
  if (phase === 'starting' || phase === 'resuming') return;
  if (phase !== 'playing' && settings.needsTurnOver() && !await waitForTurnOver()) return;
  messages.clear('connection', 'playback', 'page');
  try {
    await (phase === 'playing' ? player.pause() : player.play());
  } catch (error) {
    showPlaybackError(error);
  }
}

// The scanner does not wait until Spotify paused the song.
function nextCard() {
  if (song) ignoreCode(song.card?.id ?? song.trackId, SCAN_COOLDOWN_MS);
  const paused = stopSong();
  const isCurrent = newTask();
  openScanner();
  paused.catch(error => (isCurrent() ? showPlaybackError(error) : logPauseError(error)));
}

// ---------- Cards ----------

// Accepts a bare card ID or any URL with an ?id= parameter.
function parseCardId(value) {
  const text = String(value ?? '').trim();
  if (CARD_ID.test(text)) return text;
  try {
    const id = new URL(text, location.href).searchParams.get('id') ?? '';
    return CARD_ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

async function loadCard(cardId) {
  const card = await cardsApi.fetchCard(cardId);
  const isValid = typeof card?.spotify_id === 'string' && Array.isArray(card.artists) &&
    card.artists.every(artist => typeof artist === 'string');
  if (!isValid) throw new SpotifyError('invalid');
  return card;
}

function cardProblem(error) {
  if (error.code === 'PGRST116') return 'play.cardNotFound';
  console.error('Could not load the Chrono card.', error);
  const keys = { nodatabase: 'play.noSupabase', 42501: 'play.cardAccess', invalid: 'play.cardInvalid' };
  return keys[error.code] ?? 'play.cardLoadFailed';
}

// Opens a card from the page address, after signing in or after fixing it.
async function openCard(cardId) {
  const isCurrent = newTask();
  showNext('scan'); // still covered, without the camera
  try {
    const card = await loadCard(cardId);
    if (!isCurrent()) return;
    renderCard(card);
    void playSong(card.spotify_id, card);
  } catch (error) {
    if (isCurrent()) openScanner(cardProblem(error));
  }
}

// The camera goes on until the card is there, so after a problem another one can be scanned right away.
async function openScannedCard(cardId) {
  const isCurrent = newTask();
  isLoadingScannedCard = true;
  try {
    const card = await loadCard(cardId);
    if (!isCurrent()) return;
    renderCard(card);
    void playSong(card.spotify_id, card);
  } catch (error) {
    const problem = cardProblem(error);
    if (problem === 'play.cardLoadFailed') ignoreCode(cardId, SCAN_RETRY_MS);
    if (isCurrent()) showOnScanner(problem);
  } finally {
    isLoadingScannedCard = false;
  }
}

const ignoreCode = (code, milliseconds) => ignoredCodes.set(code, Date.now() + milliseconds);

function handleCode(text) {
  if (isLoadingScannedCard) return;
  const trackId = spotifyTrackId(text);
  const cardId = trackId ? null : parseCardId(text);
  const code = trackId ?? cardId ?? text;
  if (ignoredCodes.get(code) > Date.now()) return;
  ignoreCode(code, SCAN_COOLDOWN_MS);
  if (cardId) void openScannedCard(cardId);
  else if (trackId) void playSong(trackId);
  else showOnScanner('play.invalidCard');
}

// ---------- Drawing the state of the player ----------

function renderPlayer() {
  const { phase } = player.state();
  const isPlaying = phase === 'playing';
  // The indicator is only there while Spotify has the song.
  const isConnected = ['playing', 'paused', 'resuming'].includes(phase);
  $('pause-icon').textContent = isPlaying ? 'pause' : 'play_arrow';
  pauseButton.setAttribute('aria-label', t(isPlaying ? 'play.pause' : 'play.play'));
  pauseButton.disabled = turnOver.isWaiting();
  const indicator = $('equalizer');
  indicator.classList.toggle('playing', isPlaying);
  indicator.classList.toggle('idle', !isConnected);
  indicator.setAttribute('aria-hidden', String(!isConnected));
  // No message about the connection while the song plays.
  if (isPlaying) messages.clear('connection');
  keepScreenOn(isPlaying);
  renderTurned();
}

// What only the turned-over card has: the progress, and the rest of a song that is cut off.
function renderTurned() {
  $('btn-whole').hidden = !(cardView.isFlipped() && player.isLimited());
  animateProgress();
}

async function seekTo(share) {
  messages.clear('playback');
  try {
    await player.seek(share);
  } catch (error) {
    showPlaybackError(error);
  }
  animateProgress();
}

// Whoever turned the card over knows the song, so it goes on without waiting for the phone.
async function playWholeSong() {
  messages.clear('connection', 'playback', 'page');
  // The button goes away with the play length.
  if (document.activeElement === $('btn-whole')) pauseButton.focus();
  try {
    await player.playWhole();
  } catch (error) {
    showPlaybackError(error);
  }
}

// The marker on the turned-over card shows the progress. It only moves while it can be seen.
function animateProgress() {
  cancelAnimationFrame(progressFrame);
  if (currentView() !== 'play' || !cardView.isFlipped() || !cardView.hasMarker()) return;
  cardView.drawProgress(player.progress());
  if (player.state().phase === 'playing') progressFrame = requestAnimationFrame(animateProgress);
}

// ---------- Startup ----------

// The script of Spotify's player. It calls window.onSpotifyWebPlaybackSDKReady when it is there.
function loadSdk() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    window.onSpotifyWebPlaybackSDKReady = () => resolve(window.Spotify);
    script.src = SDK_URL;
    script.onerror = () => {
      script.remove(); // the next attempt loads it again
      reject(new SpotifyError('noplayer'));
    };
    document.head.append(script);
  });
}

// Back to the page: tries the song again if it could not start.
async function resumeAfterReturn() {
  renewScreenLock();
  await player.sync();
  if (document.hidden || currentView() !== 'play') return;
  if (player.state().retryOnReturn && !turnOver.isWaiting()) await togglePlayback();
}

function bindEvents() {
  // Any tap allows the browser to play sound later, for example after a scan.
  document.addEventListener('click', () => devices.activate(), { capture: true });
  pauseButton.addEventListener('click', () => togglePlayback());
  $('btn-next').addEventListener('click', nextCard);
  $('btn-whole').addEventListener('click', playWholeSong);
  $('btn-flip').addEventListener('click', () => cardView.setFlipped(!cardView.isFlipped()));
  window.addEventListener('chrono:languagechange', renderPlayer);
  // popstate too: hashchange does not come when the other address belongs to another card.
  ['hashchange', 'popstate'].forEach(type => window.addEventListener(type, () => {
    if (location.hash !== '#settings') closeSettings();
    else if (currentView() !== 'settings') {
      settingsInHistory = true;
      openSettings();
    }
  }));
  settingsBack.addEventListener('click', event => {
    if (settingsBack.dataset.home) return;
    event.preventDefault();
    if (settingsInHistory) history.back();
    else closeSettings();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (currentView() === 'scan') scanner.revive();
    if (currentView() === 'play') void resumeAfterReturn();
  });
  window.addEventListener('pagehide', () => scanner.stop());
  // The browser can show the page again as it was left.
  window.addEventListener('pageshow', event => {
    if (!event.persisted) return;
    refreshLanguage();
    if (currentView() === 'scan') void scanner.start();
  });
}

// view: 'settings', 'settings-home' (Back leads to the landing page), 'game' or 'game-setup'.
function openView(view) {
  if (view === 'game') game.resume();
  else if (view === 'game-setup') game.openSetup();
  else {
    history.replaceState(null, '', '#settings');
    if (view === 'settings-home') openSettingsFromHome();
    else openSettings();
  }
}

async function init() {
  apply();
  bindEvents();
  initFullscreen();
  initBackup(settings);
  renderPlayer();

  const params = new URLSearchParams(location.search);
  if (params.has('code') || params.has('error')) {
    await finishSignIn(params);
    return;
  }
  const cardId = parseCardId(params.get('id'));
  const view = { '#settings': 'settings-home', '#game-setup': 'game-setup', '#game': 'game' }[location.hash];
  if (!auth.isSignedIn()) {
    // Sign in right away, then come back to the card or view.
    signIn({ cardId, view }).catch(error => {
      console.error('Could not start the Spotify sign-in.', error);
      const key = error.code === 'storage' ? 'play.error.storage' : 'play.signInNotStarted';
      showSignInProblem(() => t(key), false);
    });
  } else {
    if (cardId) void openCard(cardId);
    else if (params.has('id')) openScanner('play.invalidCard');
    else if (view) openView(view);
    else openScanner();
    void connectPlayer();
  }
}

void init();
