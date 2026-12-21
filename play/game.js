// Plays a playlist without printed cards: turns, card reveal and result.
// The rules are in game-logic.js, the setup in game-setup.js, the timelines in timeline.js and the music in app.js.

import { $, delay, role } from '../js/dom.js';
import { setLabel, t } from '../js/i18n.js';
import { localStore } from '../js/storage.js';
import { cardStats, drawSmallFront } from './card-view.js';
import * as logic from './game-logic.js';
import { SIDES, createGameSetup, scoresText, tabletScreen, teamName } from './game-setup.js';
import { createTimeline } from './timeline.js';

const GAME_KEY = 'chrono.game';
// After confirming, the card turns over and then lands in the timeline. It stays until Continue is pressed.
const PLACE_DELAY_MS = 700;
const LEAVE_MS = 400;
// How far the timelines around the table are turned, in degrees.
const ANGLES = { bottom: 0, left: 90, top: 180, right: -90 };

// Steps of a turn:
//   changing   the last card is gone, the next one is not there yet
//   thinking   the team looks for the right position
//   revealing  the card was confirmed and turns over
//   revealed   the card reached the timeline (or was discarded), Continue starts the next turn
const CHANGING = 'changing';
const THINKING = 'thinking';
const REVEALING = 'revealing';
const REVEALED = 'revealed';

// The parts of app.js that a game uses: show(view), currentView(), setAddress(address), playCard(card),
// stopMusic(). cardView: see card-view.js.
export function createGameMode({ cardView, messages, show, currentView, setAddress, playCard, stopMusic }) {
  const main = document.querySelector('main');
  const stage = $('play');
  const cardElement = role('play-card');
  const confirmButton = $('btn-confirm');
  const timelineList = role('timelines');

  let game = null;
  let timelines = [];
  let step = CHANGING;
  // Position of the card that was just placed, or null.
  let placed = null;
  // The music waits for the phone to be turned over.
  let isWaiting = false;
  let returnFocus = false;
  // Runs once the play view is shown again, see whenPlayVisible().
  let resumeTurn = null;

  const setup = createGameSetup({ savedGame, onStart: enterGame, onChange: changeOptions });

  const isActive = () => Boolean(game) && !game.finished;
  const activeName = () => teamName(logic.activeTeam(game).name, game.activeTeam);
  const showsAllSides = () => game.allSides && tabletScreen.matches && game.teams.length in SIDES;
  const activeTimeline = () => timelines[timelines.length > 1 ? game.activeTeam : 0];

  function savedGame() {
    const saved = localStore.getJson(GAME_KEY);
    return logic.isValidGame(saved) ? saved : null;
  }

  function save() {
    if (!localStore.setJson(GAME_KEY, game)) messages.show('page', 'common.storageError');
  }

  // ---------- Opening ----------

  function setBackLinks(playlistId) {
    const href = playlistId ? `../create/?playlist=${encodeURIComponent(playlistId)}` : '../create/';
    [$('home'), ...document.querySelectorAll('[data-role="game-back"]')].forEach(link => { link.href = href; });
    setLabel($('home'), 'game.backToPlaylist');
  }

  // text: a message, for example why the Spotify sign-in did not work.
  function openSetup(text = '') {
    game = null;
    messages.clear();
    setAddress('#game-setup');
    setBackLinks(setup.open(text));
    show('game-setup');
    if (text) role('game-setup-status').scrollIntoView({ block: 'center' });
  }

  // Continues the saved game. Without one, the setup opens.
  function resume() {
    const saved = savedGame();
    if (!saved) {
      openSetup();
      return;
    }
    // The page was left while the last card was shown.
    if (saved.revealed) logic.nextTurn(saved);
    enterGame(saved);
  }

  function enterGame(newGame) {
    game = newGame;
    save();
    setAddress('#game');
    setBackLinks(game.playlistId);
    if (game.finished) {
      showResult();
      return;
    }
    show('play');
    void startTurn();
  }

  // Switches the play view between a scanned card and a game.
  function applyMode() {
    const active = isActive();
    const isVisible = active && currentView() === 'play';
    main.classList.toggle('is-game', isVisible);
    main.classList.toggle('is-all-sides', isVisible && showsAllSides());
    $('btn-flip').hidden = active;
    $('btn-next').hidden = active;
    confirmButton.hidden = !active;
    role('game-turn').hidden = !isVisible;
    timelineList.hidden = !isVisible;
  }

  // Called after every change of the view.
  function shown(view) {
    applyMode();
    if (view === 'settings') {
      role('game-settings-slot').hidden = !isActive();
      if (isActive()) setup.showInSettings(game);
    }
    if (view === 'play') resumeTurn?.();
  }

  // The settings can be open when a song is due. It then starts once they are closed.
  async function whenPlayVisible() {
    if (currentView() !== 'play') await new Promise(resolve => { resumeTurn = resolve; });
    resumeTurn = null;
  }

  // Changes in the play settings apply to the running game right away.
  function changeOptions({ names, target, allSides }) {
    names.forEach((name, index) => { game.teams[index].name = name; });
    game.allSides = allSides;
    if (target !== null) game.target = target;
    save();
    render();
  }

  // ---------- Drawing ----------

  function describe(card) {
    const value = cardStats(card).find(({ id }) => id === game.typeId)?.value ?? '';
    return t('game.cardText', { value, title: card.title, artists: card.artists.join(', ') });
  }

  function addTimeline() {
    const timeline = createTimeline({
      element: role('timeline-template').content.firstElementChild.cloneNode(true),
      draw: (canvas, card, size) => drawSmallFront(canvas, card, game.typeId, size),
      describe
    });
    timelineList.append(timeline.element);
    return timeline;
  }

  // One timeline for the team whose turn it is, or one per team around the screen.
  // isNewTurn: start in the middle of the timeline, otherwise the chosen position stays.
  function renderTimelines(isNewTurn) {
    const allSides = showsAllSides();
    const teams = allSides ? game.teams : [logic.activeTeam(game)];
    // The position can be chosen before the card is there.
    const isOpen = step === CHANGING || step === THINKING;
    const sides = allSides ? SIDES[teams.length] : ['bottom'];
    const chosenSlot = isNewTurn ? undefined : activeTimeline()?.slot();
    if (timelines.length !== teams.length) {
      timelines.forEach(timeline => timeline.destroy());
      timelines = teams.map(addTimeline);
    }
    teams.forEach((team, index) => {
      const isActiveTeam = team === logic.activeTeam(game);
      const side = sides[index];
      const timeline = timelines[index];
      if (isActiveTeam) stage.dataset.side = side;
      timeline.element.dataset.side = side;
      timeline.setAngle(ANGLES[side]);
      timeline.setLabel(teamName(team.name, game.teams.indexOf(team)), `${team.timeline.length}/${game.target}`);
      timeline.render(team.timeline.map(card => ({ card: game.cards[card], value: game.keys[card].text })), {
        isOpen: isActiveTeam && isOpen,
        startSlot: (isActiveTeam ? chosenSlot : undefined) ?? Math.ceil(team.timeline.length / 2),
        placed: isActiveTeam ? placed : null
      });
    });
  }

  function render({ isNewTurn = false } = {}) {
    if (!isActive()) return;
    applyMode();
    renderTimelines(isNewTurn);
    const isAlone = game.teams.length === 1;
    role('game-turn-name').textContent = isAlone ? activeName() : t('game.turnOf', { name: activeName() });
    role('game-turn-scores').textContent = isAlone
      ? t('game.cardCount', { count: logic.activeTeam(game).timeline.length, target: game.target })
      : scoresText(game);
  }

  // The same button confirms the position and then continues with the next turn.
  function setStep(next) {
    step = next;
    renderConfirm();
  }

  function renderConfirm() {
    const isConfirm = step === CHANGING || step === THINKING;
    const isDisabled = isWaiting || step === CHANGING || step === REVEALING;
    // Disabling the button takes the keyboard focus away, so it gets it back afterwards.
    if (isDisabled && document.activeElement === confirmButton) returnFocus = true;
    confirmButton.disabled = isDisabled;
    if (!isDisabled && returnFocus) {
      returnFocus = false;
      confirmButton.focus();
    }
    setLabel(confirmButton, isConfirm ? 'game.confirm' : 'game.next');
    role('confirm-icon').textContent = isConfirm ? 'check' : 'skip_next';
  }

  // ---------- Turns ----------

  async function startTurn() {
    // Turn the old card back while it cannot be seen, so the next song is not given away.
    cardElement.classList.add('is-changing');
    cardView.setFlipped(false);
    cardElement.classList.remove('is-correct', 'is-wrong', 'is-leaving');
    messages.clear('game');
    placed = null;
    setStep(CHANGING);
    render({ isNewTurn: true });
    const turnGame = game;
    const { current } = game;
    await delay(LEAVE_MS);
    await whenPlayVisible();
    if (game !== turnGame || !isActive() || game.current !== current) return;
    cardElement.classList.remove('is-changing');
    setStep(THINKING);
    playCard(game.cards[current]);
  }

  async function confirmPosition() {
    const confirmedGame = game;
    setStep(REVEALING);
    const slot = activeTimeline().slot();
    const isCorrect = logic.placeCard(game, slot);
    if (isCorrect) placed = slot;
    save();
    cardView.setFlipped(true);
    cardElement.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
    messages.show('game', () => t(isCorrect ? 'game.correct' : 'game.wrong', {
      name: activeName(), count: logic.activeTeam(game).timeline.length, target: game.target
    }));
    await delay(PLACE_DELAY_MS);
    if (game !== confirmedGame) return;
    setStep(REVEALED);
    render();
  }

  async function continueGame() {
    const continuedGame = game;
    setStep(REVEALING);
    cardElement.classList.add('is-leaving');
    await delay(LEAVE_MS);
    if (game !== continuedGame) return;
    logic.nextTurn(game);
    save();
    if (game.finished) showResult();
    else await startTurn();
  }

  // The left and right arrow keys move the timeline, wherever the focus is.
  function handleKey(event) {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!by || event.altKey || event.ctrlKey || event.metaKey || !isActive() || currentView() !== 'play') return;
    event.preventDefault();
    activeTimeline()?.step(by);
  }

  // ---------- Result ----------

  function showResult() {
    cardView.setFlipped(false);
    cardElement.classList.remove('is-correct', 'is-wrong', 'is-leaving');
    messages.clear();
    stopMusic();
    renderResult();
    show('game-result');
  }

  function renderResult() {
    const count = logic.mostCards(game);
    const names = logic.winners(game).map(team => teamName(team.name, game.teams.indexOf(team))).join(', ');
    const isTie = logic.winners(game).length > 1;
    role('game-winner').textContent = game.teams.length === 1 ? t('game.singleResult', { count })
      : isTie ? t('game.tie', { names, count }) : t('game.winner', { name: names, count });
    const scores = game.teams.map((team, index) => ({ name: teamName(team.name, index), cards: team.timeline.length }))
      .sort((a, b) => b.cards - a.cards);
    role('game-scores').replaceChildren(...scores.map(({ name, cards }) => {
      const row = document.createElement('li');
      row.className = 'game-score';
      const nameText = document.createElement('span');
      nameText.textContent = name;
      const cardsText = document.createElement('strong');
      cardsText.textContent = t('game.cards', { count: cards });
      row.append(nameText, cardsText);
      return row;
    }));
  }

  // ---------- Events ----------

  confirmButton.addEventListener('click', () => (step === THINKING ? confirmPosition() : continueGame()));
  role('game-continue').addEventListener('click', resume);
  role('game-again').addEventListener('click', () => openSetup());
  document.addEventListener('keydown', handleKey);
  tabletScreen.addEventListener('change', () => render());
  window.addEventListener('chrono:languagechange', () => {
    if (game?.finished) renderResult();
    render();
  });

  return {
    isActive,
    openSetup,
    resume,
    shown,
    // Nothing can be confirmed while the music waits for the phone to be turned over.
    setWaiting(value) {
      isWaiting = value;
      renderConfirm();
    }
  };
}
