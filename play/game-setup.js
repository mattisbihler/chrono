// The setup of a game without printed cards, and its options, which can also be changed in the play
// settings while the game runs.

import { role } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { localStore } from '../js/storage.js';
import { cardStats } from './card-view.js';
import * as logic from './game-logic.js';
import { SETTING_KEYS } from './saved-settings.js';

const DECK_KEY = 'chrono.gameDeck';
const MIN_SORTABLE_SONGS = 2;

// Sides of the table by number of teams, clockwise, for the view that shows all timelines.
export const SIDES = { 2: ['bottom', 'top'], 3: ['bottom', 'left', 'top'], 4: ['bottom', 'left', 'top', 'right'] };
// A tablet (or a larger window) has room for all timelines.
export const tabletScreen = window.matchMedia('(min-width: 700px) and (min-height: 600px)');

export const teamName = (name, index) => name.trim() || t('game.teamNumber', { number: index + 1 });
const scoresText = ({ teams }) => teams
  .map(({ name, timeline }, index) => `${teamName(name, index)}: ${timeline.length}`).join(' · ');

// The songs handed over by the create page, or null.
function savedDeck() {
  const deck = localStore.getJson(DECK_KEY);
  const isValid = deck?.version === 1 && Array.isArray(deck.cards) &&
    deck.cards.every(card => typeof card?.spotify_id === 'string' && Array.isArray(card.artists));
  return isValid ? deck : null;
}

function savedOptions() {
  const saved = localStore.getJson(SETTING_KEYS.gameOptions) ?? {};
  return {
    names: Array.isArray(saved.names) ? saved.names.filter(name => typeof name === 'string') : [],
    target: logic.isTarget(saved.target) ? saved.target : logic.DEFAULT_TARGET,
    allSides: saved.allSides === true,
    teamCount: saved.teamCount >= 1 && saved.teamCount <= logic.MAX_TEAMS ? Math.floor(saved.teamCount) : 2
  };
}

// Datapoints that can be sorted, with their songs: [{ id, label, songs: [{ card, key }] }].
function sortableDatapoints(cards) {
  const found = new Map();
  const unsortable = new Set();
  cards.forEach(card => cardStats(card).forEach(({ id, label, value, raw }) => {
    const key = logic.sortKey(id, raw, value, card.show_month);
    if (!found.has(id)) found.set(id, { id, label, songs: [] });
    if (key) found.get(id).songs.push({ card, key });
    else unsortable.add(id);
  }));
  // A datapoint of the user's own with some text values, such as moods, has no order.
  return [...found.values()].filter(({ id, songs }) =>
    songs.length >= MIN_SORTABLE_SONGS && !(id.startsWith('custom-') && unsortable.has(id)));
}

// savedGame(): the game in browser storage, or null. onStart(game): a new game begins.
// onChange({ names, target, allSides }): options of the running game changed; target is null while invalid.
export function createGameSetup({ savedGame, onStart, onChange }) {
  const options = role('game-options');
  const names = role('game-names');
  const target = role('game-target');
  const allSides = role('game-all-sides');
  const optionsStatus = role('game-options-status');
  const teamCount = role('game-team-count');
  const datapoint = role('game-datapoint');
  const status = role('game-setup-status');
  const startButton = role('game-start');

  let deck = null;
  // The game whose options are shown in the play settings, or null in the setup.
  let runningGame = null;

  // ---------- Options ----------

  const nameInputs = () => [...names.querySelectorAll('input')];
  const enteredNames = () => nameInputs().map(input => input.value);

  function labelNames() {
    nameInputs().forEach((input, index) => {
      const team = t('game.teamNumber', { number: index + 1 });
      input.placeholder = team;
      input.setAttribute('aria-label', t('game.nameOf', { team }));
    });
  }

  function renderNames(values) {
    names.replaceChildren(...values.map(value => {
      const row = role('game-name-template').content.firstElementChild.cloneNode(true);
      row.querySelector('input').value = value;
      return row;
    }));
    labelNames();
    renderSidesOption();
  }

  function renderSidesOption() {
    const isPossible = nameInputs().length in SIDES;
    const isAvailable = isPossible && tabletScreen.matches;
    // A phone has no room for it at all.
    role('game-sides-group').hidden = !tabletScreen.matches;
    allSides.disabled = !isAvailable;
    allSides.parentElement.classList.toggle('is-disabled', !isAvailable);
    role('game-sides-help').textContent = t(isPossible ? 'game.allSidesHelp' : 'game.allSidesUnavailable');
  }

  function renderOptions(values) {
    renderNames(values.names);
    target.value = String(values.target);
    target.setAttribute('aria-invalid', 'false');
    allSides.checked = values.allSides;
    optionsStatus.textContent = '';
  }

  // The entered number of cards to win, or null with a message when it cannot be used. A running game
  // needs more than any team has, but its current target always stays valid.
  function readTarget() {
    const value = Number(target.value);
    const min = runningGame
      ? Math.max(logic.MIN_TARGET, Math.min(runningGame.target, logic.mostCards(runningGame) + 1))
      : logic.MIN_TARGET;
    const isValid = logic.isTarget(value) && value >= min;
    target.setAttribute('aria-invalid', String(!isValid));
    optionsStatus.textContent = isValid ? '' : t('game.targetInvalid', { min, max: logic.MAX_TARGET });
    return isValid ? value : null;
  }

  function changeOptions() {
    const newTarget = readTarget();
    if (runningGame) onChange({ names: enteredNames(), target: newTarget, allSides: allSides.checked });
  }

  // Shows the options of a running game in the play settings.
  function showInSettings(game) {
    runningGame = game;
    role('game-settings-slot').append(options);
    renderOptions({ names: game.teams.map(({ name }) => name), target: game.target, allSides: game.allSides });
  }

  // ---------- Setup ----------

  function renderDatapoints() {
    const selected = datapoint.value;
    const datapoints = sortableDatapoints(deck?.cards ?? []);
    datapoint.replaceChildren(...datapoints.map(({ id, label, songs }) =>
      new Option(t('game.datapointOption', { label, count: songs.length }), id, false, id === selected)));
    datapoint.disabled = !datapoints.length;
    startButton.disabled = !datapoints.length;
    if (!datapoints.length) status.textContent = t(deck ? 'game.noDatapoints' : 'game.noDeck');
  }

  function renderContinue() {
    const game = savedGame();
    const isUnfinished = Boolean(game) && !game.finished;
    role('game-continue-group').hidden = !isUnfinished;
    if (!isUnfinished) return;
    role('game-continue-text').textContent = t('game.unfinished', { playlist: game.playlistName, scores: scoresText(game) });
  }

  // text: a message, for example why the Spotify sign-in did not work. Returns the ID of the playlist.
  function open(text = '') {
    runningGame = null;
    deck = savedDeck();
    const saved = savedOptions();
    role('game-setup-slot').append(options);
    teamCount.value = String(saved.teamCount);
    renderOptions({ ...saved, names: Array.from({ length: saved.teamCount }, (_, index) => saved.names[index] ?? '') });
    role('game-playlist-name').textContent = deck?.playlistName ?? '';
    status.textContent = text;
    renderContinue();
    renderDatapoints();
    return deck?.playlistId;
  }

  function changeTeamCount() {
    const entered = enteredNames();
    const remembered = savedOptions().names;
    renderNames(Array.from({ length: Number(teamCount.value) }, (_, index) => entered[index] ?? remembered[index] ?? ''));
    status.textContent = '';
  }

  function start() {
    const chosenTarget = readTarget();
    if (chosenTarget === null) {
      target.focus();
      return;
    }
    const teams = enteredNames();
    const { songs } = sortableDatapoints(deck.cards).find(({ id }) => id === datapoint.value);
    const needed = logic.songsNeeded(teams.length);
    if (songs.length < needed) {
      status.textContent = t('game.notEnoughSongs', { needed, count: songs.length });
      return;
    }
    const chosen = { target: chosenTarget, allSides: allSides.checked };
    // Names of teams that sit out this game are kept for the next one.
    const allNames = [...teams, ...savedOptions().names.slice(teams.length)];
    localStore.setJson(SETTING_KEYS.gameOptions, { ...chosen, names: allNames, teamCount: teams.length });
    onStart(logic.createGame({
      ...chosen,
      names: teams,
      cards: songs.map(({ card }) => card),
      keys: songs.map(({ key }) => key),
      typeId: datapoint.value,
      playlistId: deck.playlistId,
      playlistName: deck.playlistName
    }));
  }

  teamCount.append(...Array.from({ length: logic.MAX_TEAMS }, (_, index) => new Option(String(index + 1))));
  teamCount.addEventListener('change', changeTeamCount);
  startButton.addEventListener('click', start);
  names.addEventListener('input', changeOptions);
  target.addEventListener('input', changeOptions);
  allSides.addEventListener('change', changeOptions);
  tabletScreen.addEventListener('change', renderSidesOption);
  window.addEventListener('chrono:languagechange', () => {
    labelNames();
    renderSidesOption();
    if (runningGame) optionsStatus.textContent = '';
    else {
      renderContinue();
      renderDatapoints();
    }
  });

  return { open, showInSettings };
}
