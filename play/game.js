// Plays a playlist without printed cards: turns, card reveal and result.
// The rules are in game-logic.js, the setup in game-setup.js, the timelines in timeline.js and the music in app.js.

import { $, delay, role } from '../js/dom.js';
import { setLabel, t } from '../js/i18n.js';
import { localStore } from '../js/storage.js';
import { cardStats, drawSmallFront } from './card-view.js';
import * as logic from './game-logic.js';
import { SIDES, createGameSetup, tabletScreen, teamName } from './game-setup.js';
import { SETTING_KEYS } from './saved-settings.js';
import { createTimeline } from './timeline.js';

// After confirming, the card turns over and the timeline stays as it is until Continue is pressed. Then the
// cards move aside for a correct card, which flies into the gap, and a wrong one leaves.
const PLACE_DELAY_MS = 700;
const LEAVE_MS = 400;
const FLY_MS = 650;
const LANDED_MS = 450;
const CONFETTI_PIECES = 36;
// How far the timelines around the table are turned, in degrees.
const ANGLES = { bottom: 0, left: 90, top: 180, right: -90 };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Steps of a turn:
//   changing   the last card is gone, the next one is not there yet
//   thinking   the team looks for the right position
//   revealing  the card was confirmed and turns over, or it leaves after Continue
//   revealed   the card shows whether it was right, Continue goes on
// isHeld: from Confirm until Continue the timeline looks as it did when the position was confirmed.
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
  const teamList = role('game-turn');
  const timelineList = role('timelines');

  let game = null;
  let timelines = [];
  let step = CHANGING;
  // Position of the card that was just placed, or null.
  let placed = null;
  let isHeld = false;
  // That card reached the timeline.
  let hasLanded = false;
  // The music waits for the phone to be turned over.
  let isWaiting = false;
  let returnFocus = false;
  // Runs once the play view is shown again, see whenPlayVisible().
  let resumeTurn = null;
  // A new game shows once that the timeline can be dragged.
  let needsHint = false;

  const setup = createGameSetup({ savedGame, onStart: enterGame, onChange: changeOptions });

  const isActive = () => Boolean(game) && !game.finished;
  const activeName = () => teamName(logic.activeTeam(game).name, game.activeTeam);
  const showsAllSides = () => game.allSides && tabletScreen.matches && game.teams.length in SIDES;
  const activeTimeline = () => timelines[timelines.length > 1 ? game.activeTeam : 0];

  function savedGame() {
    const saved = localStore.getJson(SETTING_KEYS.game);
    return logic.isValidGame(saved) ? saved : null;
  }

  function save() {
    if (!localStore.setJson(SETTING_KEYS.game, game)) messages.show('page', 'common.storageError');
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
    needsHint = game.teams.every(team => team.timeline.length === 1);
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
    teamList.hidden = !isVisible;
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

  // Where the team left its timeline, or the middle before its first turn.
  const lastSlot = team => (Number.isInteger(team.slot) ? team.slot : Math.ceil(team.timeline.length / 2));

  // One timeline for the team whose turn it is, or one per team around the screen.
  // isNewTurn: start where the team left its timeline, otherwise the chosen position stays.
  // isInserting: the cards move aside for the placed one.
  function renderTimelines(isNewTurn, isInserting = false) {
    const allSides = showsAllSides();
    const teams = allSides ? game.teams : [logic.activeTeam(game)];
    // The position can be chosen before the card is there.
    const isOpen = step === CHANGING || step === THINKING || isHeld;
    const sides = allSides ? SIDES[teams.length] : ['bottom'];
    const chosenSlot = isNewTurn ? undefined : activeTimeline()?.slot();
    const showsSameTeams = timelines.length === teams.length && (allSides || game.teams.length === 1);
    if (timelines.length !== teams.length) {
      timelines.forEach(timeline => timeline.destroy());
      timelines = teams.map(addTimeline);
    }
    return Promise.all(teams.map((team, index) => {
      const isActiveTeam = team === logic.activeTeam(game);
      const side = sides[index];
      const timeline = timelines[index];
      if (isActiveTeam) stage.dataset.side = side;
      timeline.element.dataset.side = side;
      timeline.setAngle(ANGLES[side]);
      timeline.setLabel(teamName(team.name, game.teams.indexOf(team)), `${team.timeline.length}/${game.target}`);
      // The confirmed card is added only after Continue.
      const isWithheld = isActiveTeam && isHeld && placed !== null;
      const cards = (isWithheld ? team.timeline.filter((_, position) => position !== placed) : team.timeline)
        .map(card => ({ card: game.cards[card], value: game.keys[card].text }));
      const options = {
        isOpen: isActiveTeam && isOpen,
        startSlot: (isActiveTeam ? (isHeld ? placed ?? chosenSlot : chosenSlot) : undefined) ?? lastSlot(team),
        placed: isActiveTeam && !isHeld ? placed : null,
        arriving: isActiveTeam && placed !== null && !hasLanded,
        glide: isNewTurn && showsSameTeams
      };
      if (isInserting && isActiveTeam) return timeline.insert(cards, options);
      timeline.render(cards, options);
      if (isActiveTeam && isHeld) timeline.lock();
      return undefined;
    }));
  }

  // One row with all teams and their number of cards.
  function renderTeams() {
    const items = game.teams.map((team, index) => {
      const item = document.createElement('li');
      item.className = 'game-team';
      if (index === game.activeTeam) item.setAttribute('aria-current', 'true');
      const name = document.createElement('span');
      name.className = 'game-team-name';
      name.textContent = teamName(team.name, index);
      const count = document.createElement('span');
      count.textContent = game.teams.length > 1 ? team.timeline.length : `${team.timeline.length}/${game.target}`;
      item.append(name, count);
      return item;
    });
    teamList.replaceChildren(...items);
    // With many teams the row scrolls: keep the team whose turn it is in the middle.
    const active = items[game.activeTeam];
    teamList.scrollLeft = active.offsetLeft + active.offsetWidth / 2 - teamList.clientWidth / 2;
  }

  // Only for screen readers: everybody else sees the highlighted team and the frame around the card.
  function announce(text) {
    role('game-announcement').textContent = text;
  }

  function render({ isNewTurn = false } = {}) {
    if (!isActive()) return;
    applyMode();
    renderTimelines(isNewTurn);
    renderTeams();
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
    placed = null;
    isHeld = false;
    hasLanded = false;
    setStep(CHANGING);
    render({ isNewTurn: true });
    if (game.teams.length > 1) announce(t('game.turnOf', { name: activeName() }));
    const turnGame = game;
    const { current } = game;
    await delay(LEAVE_MS);
    await whenPlayVisible();
    if (game !== turnGame || !isActive() || game.current !== current) return;
    cardElement.classList.remove('is-changing');
    setStep(THINKING);
    if (needsHint) activeTimeline().hint();
    needsHint = false;
    playCard(game.cards[current]);
  }

  async function confirmPosition() {
    const confirmedGame = game;
    setStep(REVEALING);
    messages.clear();
    const slot = activeTimeline().slot();
    const isCorrect = logic.placeCard(game, slot);
    if (isCorrect) placed = slot;
    isHeld = true;
    activeTimeline().lock();
    // The timeline stays where it is until the team's next turn.
    logic.activeTeam(game).slot = isCorrect ? slot + 1 : slot;
    save();
    cardView.setFlipped(true);
    cardElement.classList.add(isCorrect ? 'is-correct' : 'is-wrong');
    announce(t(isCorrect ? 'game.correct' : 'game.wrong'));
    await delay(PLACE_DELAY_MS);
    if (game !== confirmedGame) return;
    setStep(REVEALED);
    renderTeams();
  }

  // Moves a copy of the card from the middle to its place in the timeline: a small jump, then a landing.
  async function fly(target) {
    const box = cardElement.getBoundingClientRect();
    const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    const size = cardElement.offsetWidth;
    const angle = ANGLES[stage.dataset.side];
    const front = role('play-card-front-render');
    const copy = document.createElement('canvas');
    copy.className = 'flying-card';
    copy.width = front.width;
    copy.height = front.height;
    copy.getContext('2d').drawImage(front, 0, 0);
    copy.style.setProperty('--flying-size', `${size}px`);
    document.body.append(copy);
    cardElement.classList.add('is-changing');
    const at = ({ x, y }, scale, tilt = 0) =>
      ({ transform: `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${angle + tilt}deg) scale(${scale})` });
    const flight = copy.animate([
      { ...at(middle, 1), easing: 'ease-out' },
      { ...at(middle, 1.06, -3), offset: 0.25, easing: 'cubic-bezier(0.5, 0, 0.3, 1)' },
      at(target, target.size / size)
    ], { duration: FLY_MS, fill: 'forwards' });
    // Browsers pause animations of pages in the background, so do not wait for this one forever.
    await Promise.race([flight.finished.catch(() => {}), delay(2 * FLY_MS)]);
    copy.remove();
  }

  async function flyToTimeline() {
    const flyingGame = game;
    await renderTimelines(false, true);
    if (game !== flyingGame) return;
    const target = activeTimeline().placedPosition();
    if (target && cardElement.offsetWidth && !reducedMotion.matches) await fly(target);
    cardElement.classList.add('is-changing');
    hasLanded = true;
    activeTimeline().land();
    await delay(LANDED_MS);
  }

  async function continueGame() {
    const continuedGame = game;
    setStep(REVEALING);
    isHeld = false;
    if (placed !== null) await flyToTimeline();
    else {
      cardElement.classList.add('is-leaving');
      await delay(LEAVE_MS);
    }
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
    dropConfetti();
    show('game-result');
  }

  // One short shower behind the result. New pieces each time, so the animation starts again.
  function dropConfetti() {
    role('game-confetti').replaceChildren(...Array.from({ length: CONFETTI_PIECES }, (_, index) => {
      const piece = document.createElement('span');
      // Spread evenly across the width, with some chance, so there are no clumps.
      piece.style.setProperty('--confetti-x', `${(index + Math.random()) / CONFETTI_PIECES * 100}%`);
      piece.style.setProperty('--confetti-delay', `${Math.random()}s`);
      piece.style.setProperty('--confetti-drift', `${Math.random() * 80 - 40}px`);
      piece.style.setProperty('--confetti-turn', `${Math.random() * 720 - 360}deg`);
      return piece;
    }));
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
