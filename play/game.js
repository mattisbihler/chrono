// Plays a playlist without printed cards: setup, turns, card reveal and result.
// The rules are in game-logic.js, the timelines in timeline.js. Playback stays in app.js.
"use strict";

(function () {
  const DECK_KEY = 'chrono.gameDeck';
  const GAME_KEY = 'chrono.game';
  const OPTIONS_KEY = 'chrono.gameOptions';
  const SETUP_HASH = '#game-setup';
  const GAME_HASH = '#game';
  const MIN_SORTABLE_SONGS = 2;

  // After confirming: the card turns over, then it lands in the timeline. It stays until Continue is pressed.
  const PLACE_DELAY_MS = 700;
  const LEAVE_MS = 400;

  // Sides of the table by number of teams, for the view that shows all timelines. Clockwise.
  const SIDES = { 2: ['bottom', 'top'], 3: ['bottom', 'left', 'top'], 4: ['bottom', 'left', 'top', 'right'] };
  const ANGLES = { bottom: 0, left: 90, top: 180, right: -90 };
  // A tablet (or larger window) has room for all timelines.
  const tabletScreen = window.matchMedia('(min-width: 700px) and (min-height: 600px)');

  const logic = window.chronoGameLogic;
  const { t } = window.chronoI18n;
  const role = name => document.querySelector(`[data-role="${name}"]`);
  const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

  // store: { get, set, del }. The other functions are the parts of app.js that a game uses:
  // show(view), currentView(), message(text), flipCard(flipped), playCard(card), stopMusic().
  function create({ store, show, currentView, message, flipCard, playCard, stopMusic }) {
    const cardPreview = window.chronoCardPreview;
    const ui = {
      main: document.querySelector('main'),
      home: document.getElementById('home'),
      stage: document.getElementById('play'),
      card: role('play-card'),
      flipButton: document.getElementById('btn-flip'),
      nextButton: document.getElementById('btn-next'),
      confirmButton: document.getElementById('btn-confirm'),
      confirmIcon: role('confirm-icon'),
      turn: role('game-turn'),
      turnName: role('game-turn-name'),
      turnScores: role('game-turn-scores'),
      timelines: role('timelines'),
      timelineTemplate: role('timeline-template'),
      options: role('game-options'),
      setupSlot: role('game-setup-slot'),
      settingsSlot: role('game-settings-slot'),
      names: role('game-names'),
      nameTemplate: role('game-name-template'),
      target: role('game-target'),
      allSides: role('game-all-sides'),
      sidesHelp: role('game-sides-help'),
      optionsStatus: role('game-options-status'),
      continueGroup: role('game-continue-group'),
      continueText: role('game-continue-text'),
      continueButton: role('game-continue'),
      playlistName: role('game-playlist-name'),
      teamCount: role('game-team-count'),
      datapoint: role('game-datapoint'),
      setupStatus: role('game-setup-status'),
      startButton: role('game-start'),
      winner: role('game-winner'),
      scores: role('game-scores'),
      againButton: role('game-again'),
      backLinks: document.querySelectorAll('[data-role="game-back"]')
    };

    let game = null;
    // The songs handed over by the create page, for the setup.
    let deck = null;
    let timelines = [];
    // The card was confirmed and is shown. Nothing can be placed meanwhile.
    let revealing = false;
    // The shown card reached the timeline (or was discarded), so the next turn can start.
    let canContinue = false;
    // Position of the card that was just placed, or null.
    let placed = null;
    // Playback waits for the phone to be turned over.
    let waiting = false;
    // Runs once the play view is shown again, see whenPlayVisible().
    let resumeTurn = null;

    const isActive = () => Boolean(game) && !game.finished;
    const teamName = (name, index) => name.trim() || t('game.teamNumber', { number: index + 1 });
    const currentTeamName = () => teamName(logic.activeTeam(game).name, game.activeTeam);
    const isRunning = () => Boolean(game) && currentView() !== 'game-setup';

    // ---------- Storage ----------

    function readJson(key) {
      try {
        return JSON.parse(store.get(key));
      } catch {
        return null;
      }
    }

    function save() {
      if (!store.set(GAME_KEY, JSON.stringify(game))) message(t('common.storageError'));
    }

    function savedGame() {
      const saved = readJson(GAME_KEY);
      return logic.isValidGame(saved) ? saved : null;
    }

    function savedDeck() {
      const saved = readJson(DECK_KEY);
      const valid = saved?.version === 1 && Array.isArray(saved.cards) &&
        saved.cards.every(card => typeof card?.spotify_id === 'string' && Array.isArray(card.artists));
      return valid ? saved : null;
    }

    // ---------- Options: shared by the setup and the play settings ----------

    const nameInputs = () => [...ui.names.querySelectorAll('input')];

    function savedOptions() {
      const saved = readJson(OPTIONS_KEY) || {};
      return {
        names: Array.isArray(saved.names) ? saved.names.filter(name => typeof name === 'string') : [],
        target: logic.isTarget(saved.target) ? saved.target : logic.DEFAULT_TARGET,
        allSides: saved.allSides === true,
        teamCount: saved.teamCount >= 1 && saved.teamCount <= logic.MAX_TEAMS ? Math.floor(saved.teamCount) : 2
      };
    }

    function renderNames(names) {
      ui.names.replaceChildren(...names.map((name, index) => {
        const row = ui.nameTemplate.content.firstElementChild.cloneNode(true);
        const input = row.querySelector('input');
        input.value = name;
        input.dataset.index = String(index);
        labelName(input);
        return row;
      }));
    }

    function labelName(input) {
      const label = t('game.teamNumber', { number: Number(input.dataset.index) + 1 });
      input.placeholder = label;
      input.setAttribute('aria-label', t('game.nameOf', { team: label }));
    }

    function renderOptions({ names, target, allSides }) {
      renderNames(names);
      ui.target.value = String(target);
      ui.target.setAttribute('aria-invalid', 'false');
      ui.allSides.checked = allSides;
      ui.optionsStatus.textContent = '';
      renderSidesSetting();
    }

    function renderSidesSetting() {
      const teamCount = nameInputs().length;
      const possible = teamCount in SIDES;
      const available = possible && tabletScreen.matches;
      ui.allSides.disabled = !available;
      ui.allSides.parentElement.classList.toggle('is-disabled', !available);
      if (!possible) ui.sidesHelp.textContent = t('game.allSidesUnavailable');
      else ui.sidesHelp.textContent = t(available ? 'game.allSidesHelp' : 'game.allSidesTooSmall');
    }

    // While playing, the target has to stay above the cards a team already has. The current target is
    // always fine, also while the card that wins the game is still shown.
    const lowestTarget = () => (isRunning()
      ? Math.max(logic.MIN_TARGET, Math.min(game.target, logic.mostCards(game) + 1))
      : logic.MIN_TARGET);

    // The entered target, or null with a message when it cannot be used.
    function readTarget() {
      const target = Number(ui.target.value);
      const valid = logic.isTarget(target) && target >= lowestTarget();
      ui.target.setAttribute('aria-invalid', String(!valid));
      ui.optionsStatus.textContent = valid
        ? ''
        : t('game.targetInvalid', { min: Math.min(lowestTarget(), logic.MAX_TARGET), max: logic.MAX_TARGET });
      return valid ? target : null;
    }

    // Changes in the play settings apply to the running game right away.
    function changeOptions() {
      const target = readTarget();
      if (!isRunning()) return;
      if (target !== null) game.target = target;
      nameInputs().forEach((input, index) => { game.teams[index].name = input.value; });
      game.allSides = ui.allSides.checked;
      save();
      if (target !== null) ui.optionsStatus.textContent = t('game.optionsSaved');
      renderLayout();
      renderTurn();
    }

    // ---------- Setup ----------

    // Datapoints that can be sorted, with their songs: [{ id, label, songs: [{ card, key }] }].
    function playableDatapoints() {
      const found = new Map();
      const unsortable = new Set();
      (deck?.cards || []).forEach(card => cardPreview.statEntries(card).forEach(({ id, label, value, raw }) => {
        const key = logic.sortKey(id, raw, value, card.show_month);
        if (!key) {
          unsortable.add(id);
          return;
        }
        if (!found.has(id)) found.set(id, { id, label, songs: [] });
        found.get(id).songs.push({ card, key });
      }));
      // A datapoint of the user's own with some text values, such as moods, has no order.
      return [...found.values()].filter(({ id, songs }) =>
        songs.length >= MIN_SORTABLE_SONGS && !(id.startsWith('custom-') && unsortable.has(id)));
    }

    function renderDatapoints() {
      const selected = ui.datapoint.value;
      const datapoints = playableDatapoints();
      ui.datapoint.replaceChildren(...datapoints.map(({ id, label, songs }) =>
        new Option(t('game.datapointOption', { label, count: songs.length }), id, false, id === selected)));
      ui.datapoint.disabled = !datapoints.length;
      ui.startButton.disabled = !datapoints.length;
      if (datapoints.length) return;
      ui.setupStatus.textContent = t(deck ? 'game.noDatapoints' : 'game.noDeck');
    }

    function renderContinue() {
      const saved = savedGame();
      const unfinished = saved && !saved.finished;
      ui.continueGroup.hidden = !unfinished;
      if (!unfinished) return;
      ui.continueText.textContent = t('game.unfinished', {
        playlist: saved.playlistName,
        scores: scoresText(saved)
      });
    }

    // text: a message, for example why the Spotify sign-in did not work.
    function openSetup(text = '') {
      game = null;
      deck = savedDeck();
      history.replaceState({}, '', SETUP_HASH);
      ui.setupSlot.append(ui.options);
      const options = savedOptions();
      ui.teamCount.value = String(options.teamCount);
      renderOptions({ ...options, names: Array.from({ length: options.teamCount }, (_, index) => options.names[index] || '') });
      ui.playlistName.textContent = deck?.playlistName || '';
      ui.setupStatus.textContent = text;
      setBackLinks(deck?.playlistId);
      renderContinue();
      renderDatapoints();
      applyMode();
      show('game-setup');
      if (text) ui.setupStatus.scrollIntoView({ block: 'center' });
    }

    function changeTeamCount() {
      const names = nameInputs().map(input => input.value);
      const remembered = savedOptions().names;
      renderNames(Array.from({ length: Number(ui.teamCount.value) }, (_, index) => names[index] ?? remembered[index] ?? ''));
      renderSidesSetting();
      ui.setupStatus.textContent = '';
    }

    function startGame() {
      const target = readTarget();
      if (target === null) {
        ui.target.focus();
        return;
      }
      const names = nameInputs().map(input => input.value);
      const { songs } = playableDatapoints().find(({ id }) => id === ui.datapoint.value);
      const needed = logic.songsNeeded(names.length);
      if (songs.length < needed) {
        ui.setupStatus.textContent = t('game.notEnoughSongs', { needed, count: songs.length });
        return;
      }
      const allSides = ui.allSides.checked;
      // Names of teams that sit out this game are remembered for the next one.
      const allNames = [...names, ...savedOptions().names.slice(names.length)];
      store.set(OPTIONS_KEY, JSON.stringify({ names: allNames, target, allSides, teamCount: names.length }));
      game = logic.createGame({
        cards: songs.map(({ card }) => card),
        keys: songs.map(({ key }) => key),
        typeId: ui.datapoint.value,
        names,
        target,
        allSides,
        playlistId: deck.playlistId,
        playlistName: deck.playlistName
      });
      save();
      void enterGame();
    }

    // Continues the saved game. Without one, the setup opens.
    function resume() {
      game = savedGame();
      if (!game) {
        openSetup();
        return;
      }
      if (game.revealed) {
        // The page was left while the last card was shown.
        logic.nextTurn(game);
        save();
      }
      void enterGame();
    }

    async function enterGame() {
      history.replaceState({}, '', GAME_HASH);
      ui.settingsSlot.append(ui.options);
      setBackLinks(game.playlistId);
      if (game.finished) {
        showResult();
        return;
      }
      applyMode();
      show('play');
      await startTurn();
    }

    // ---------- Playing ----------

    const describe = card => {
      const entry = cardPreview.statEntries(card).find(({ id }) => id === game.typeId);
      return t('game.cardText', { value: entry?.value || '', title: card.title, artists: card.artists.join(', ') });
    };

    const scoresText = ({ teams }) => teams
      .map(({ name, timeline }, index) => `${teamName(name, index)}: ${timeline.length}`).join(' · ');

    const showsAllSides = () => game.allSides && tabletScreen.matches && game.teams.length in SIDES;

    // Switches the play view between a scanned card and a game.
    function applyMode() {
      const active = isActive();
      const visible = active && currentView() === 'play';
      ui.main.classList.toggle('is-game', visible);
      ui.main.classList.toggle('is-all-sides', visible && showsAllSides());
      ui.flipButton.hidden = active;
      ui.nextButton.hidden = active;
      ui.confirmButton.hidden = !active;
      ui.turn.hidden = !visible;
      ui.timelines.hidden = !visible;
    }

    function setBackLinks(playlistId) {
      const href = playlistId ? `../create/?playlist=${encodeURIComponent(playlistId)}` : '../create/';
      [ui.home, ...ui.backLinks].forEach(link => { link.href = href; });
      ui.home.dataset.i18nAriaLabel = 'game.backToPlaylist';
      ui.home.dataset.i18nTitle = 'game.backToPlaylist';
      ui.home.setAttribute('aria-label', t('game.backToPlaylist'));
      ui.home.title = t('game.backToPlaylist');
    }

    function createTimeline() {
      const timeline = window.chronoTimeline.create({
        element: ui.timelineTemplate.content.firstElementChild.cloneNode(true),
        draw: (canvas, card, size) => cardPreview.drawSmallFront(canvas, card, game.typeId, size),
        describe
      });
      ui.timelines.append(timeline.element);
      return timeline;
    }

    // One timeline for the team whose turn it is, or one per team around the screen.
    // newTurn: start in the middle of the timeline, otherwise the chosen position stays.
    function renderLayout({ newTurn = false } = {}) {
      if (!isActive()) return;
      const allSides = showsAllSides();
      const teams = allSides ? game.teams : [logic.activeTeam(game)];
      const active = allSides ? game.activeTeam : 0;
      const slot = newTurn ? undefined : activeTimeline()?.slot();
      if (timelines.length !== teams.length) {
        timelines.forEach(timeline => timeline.destroy());
        timelines = teams.map(createTimeline);
      }
      applyMode();
      const sides = allSides ? SIDES[teams.length] : ['bottom'];
      ui.stage.dataset.side = sides[active];
      teams.forEach((team, index) => {
        const timeline = timelines[index];
        timeline.element.dataset.side = sides[index];
        timeline.setAngle(ANGLES[sides[index]]);
        timeline.setLabel(teamName(team.name, game.teams.indexOf(team)), `${team.timeline.length}/${game.target}`);
        timeline.render(
          team.timeline.map(index => ({ card: game.cards[index], value: game.keys[index].text })),
          {
            isOpen: index === active && !revealing,
            startSlot: (index === active ? slot : undefined) ?? Math.ceil(team.timeline.length / 2),
            placed: index === active ? placed : null
          }
        );
      });
    }

    const activeTimeline = () => timelines[timelines.length > 1 ? game.activeTeam : 0];

    function renderTurn() {
      if (!isActive()) return;
      ui.turnName.textContent = game.teams.length > 1
        ? t('game.turnOf', { name: currentTeamName() })
        : currentTeamName();
      ui.turnScores.textContent = game.teams.length > 1
        ? scoresText(game)
        : t('game.cardCount', { count: logic.activeTeam(game).timeline.length, target: game.target });
    }

    // The same button confirms the position and then continues with the next turn.
    function updateConfirm() {
      const label = revealing ? 'game.next' : 'game.confirm';
      ui.confirmButton.disabled = waiting || (revealing && !canContinue);
      ui.confirmButton.dataset.i18nAriaLabel = label;
      ui.confirmButton.dataset.i18nTitle = label;
      ui.confirmButton.setAttribute('aria-label', t(label));
      ui.confirmButton.title = t(label);
      ui.confirmIcon.textContent = revealing ? 'skip_next' : 'check';
    }

    // The settings can be open when the next turn is due. It then starts once they are closed.
    function whenPlayVisible() {
      if (currentView() === 'play') return Promise.resolve();
      return new Promise(resolve => { resumeTurn = resolve; });
    }

    function shown(view) {
      applyMode();
      if (view !== 'play' || !resumeTurn) return;
      resumeTurn();
      resumeTurn = null;
    }

    async function startTurn() {
      // Turn the old card back while it cannot be seen, so the next song is not given away.
      ui.card.classList.add('is-changing');
      flipCard(false);
      ui.card.classList.remove('is-correct', 'is-wrong', 'is-leaving');
      revealing = false;
      canContinue = false;
      placed = null;
      renderLayout({ newTurn: true });
      renderTurn();
      updateConfirm();
      const turn = game.current;
      await delay(LEAVE_MS);
      await whenPlayVisible();
      if (!isActive() || game.current !== turn) return;
      ui.card.classList.remove('is-changing');
      await playCard(game.cards[turn]);
    }

    async function confirmPosition() {
      if (!isActive() || revealing || waiting) return;
      const confirmedGame = game;
      // Disabling the button takes the keyboard focus away.
      const hadFocus = document.activeElement === ui.confirmButton;
      revealing = true;
      updateConfirm();
      const slot = activeTimeline().slot();
      const name = currentTeamName();
      const correct = logic.placeCard(game, slot);
      placed = correct ? slot : null;
      save();
      flipCard(true);
      ui.card.classList.add(correct ? 'is-correct' : 'is-wrong');
      message(t(correct ? 'game.correct' : 'game.wrong', {
        name,
        count: logic.activeTeam(game).timeline.length,
        target: game.target
      }));
      await delay(PLACE_DELAY_MS);
      if (game !== confirmedGame) return;
      renderLayout();
      renderTurn();
      canContinue = true;
      updateConfirm();
      if (hadFocus) ui.confirmButton.focus();
    }

    async function continueGame() {
      if (!isActive() || !canContinue || waiting) return;
      const continuedGame = game;
      canContinue = false;
      updateConfirm();
      ui.card.classList.add('is-leaving');
      await delay(LEAVE_MS);
      if (game !== continuedGame) return;
      logic.nextTurn(game);
      save();
      if (game.finished) {
        showResult();
        return;
      }
      await startTurn();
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
      revealing = false;
      flipCard(false);
      message();
      void stopMusic();
      renderResult();
      applyMode();
      show('game-result');
    }

    function renderResult() {
      const best = logic.winners(game);
      const names = best.map(team => teamName(team.name, game.teams.indexOf(team)));
      const count = logic.mostCards(game);
      if (game.teams.length === 1) ui.winner.textContent = t('game.singleResult', { count });
      else if (names.length === 1) ui.winner.textContent = t('game.winner', { name: names[0], count });
      else ui.winner.textContent = t('game.tie', { names: names.join(', '), count });
      const rows = game.teams.map((team, index) => ({ name: teamName(team.name, index), count: team.timeline.length }))
        .sort((a, b) => b.count - a.count);
      ui.scores.replaceChildren(...rows.map(({ name, count: cards }) => {
        const row = document.createElement('li');
        const nameText = document.createElement('span');
        const countText = document.createElement('strong');
        row.className = 'game-score';
        nameText.textContent = name;
        countText.textContent = t('game.cards', { count: cards });
        row.append(nameText, countText);
        return row;
      }));
    }

    // ---------- Events ----------

    // Called when the play settings open, so they show the running game.
    function openSettings() {
      ui.settingsSlot.hidden = !isActive();
      if (!isActive()) return;
      renderOptions({ names: game.teams.map(({ name }) => name), target: game.target, allSides: game.allSides });
    }

    function relabel() {
      nameInputs().forEach(labelName);
      renderSidesSetting();
      if (currentView() === 'game-setup') {
        renderContinue();
        renderDatapoints();
      }
      if (game?.finished) renderResult();
      renderTurn();
      renderLayout();
    }

    ui.teamCount.append(...Array.from({ length: logic.MAX_TEAMS }, (_, index) => new Option(String(index + 1))));
    ui.confirmButton.addEventListener('click', () => (revealing ? continueGame() : confirmPosition()));
    ui.startButton.addEventListener('click', startGame);
    ui.continueButton.addEventListener('click', resume);
    ui.againButton.addEventListener('click', () => openSetup());
    ui.teamCount.addEventListener('change', changeTeamCount);
    ui.names.addEventListener('input', changeOptions);
    ui.target.addEventListener('input', changeOptions);
    ui.allSides.addEventListener('change', changeOptions);
    window.addEventListener('chrono:languagechange', relabel);
    tabletScreen.addEventListener('change', () => {
      renderSidesSetting();
      renderLayout();
    });
    document.addEventListener('keydown', handleKey);

    return {
      isActive,
      openSetup,
      resume,
      shown,
      openSettings,
      setWaiting(value) {
        waiting = value;
        updateConfirm();
      }
    };
  }

  window.chronoGame = { create, SETUP_HASH, GAME_HASH };
})();
