// Rules of the game without printed cards: pure functions, no DOM access and no storage.
// A game is a plain object, so it can be saved as JSON. Cards are referred to by their index in game.cards.
"use strict";

(function () {
  const VERSION = 1;
  const MAX_TEAMS = 8;
  const DEFAULT_TARGET = 10;
  const MIN_TARGET = 2;
  const MAX_TARGET = 100;

  // "YYYY", "YYYY-MM(-DD)" or "M/YYYY" -> { year, month }, month is null when unknown.
  function parseDate(text) {
    const date = String(text ?? '').trim();
    const iso = date.match(/^(\d{4})(?:-(\d{2})(?:-\d{2})?)?$/);
    if (iso) return { year: Number(iso[1]), month: iso[2] ? Number(iso[2]) : null };
    const short = date.match(/^(\d{1,2})\/(\d{4})$/);
    return short ? { year: Number(short[2]), month: Number(short[1]) } : null;
  }

  // Custom datapoints are free text. Only plain numbers can be sorted: "12", "-3.5", "3,5", "1.250.000".
  function parseNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    const text = String(value ?? '').trim();
    if (/^-?[1-9]\d{0,2}(?:([.,])\d{3})(?:\1\d{3})*$/.test(text)) return Number(text.replace(/[.,]/g, ''));
    return /^-?\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : null;
  }

  function parseDuration(text) {
    const match = String(text ?? '').match(/^(\d+):([0-5]\d)$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  }

  // What a card is sorted by: { text, value, month }, or null when the stored value cannot be sorted.
  // text is the value as shown on the card.
  function sortKey(typeId, raw, text, showMonth = false) {
    if (!text) return null;
    if (typeId === 'release-date') {
      const date = parseDate(raw);
      return date && { text, value: date.year, month: showMonth ? date.month : null };
    }
    const value = typeId === 'duration' ? parseDuration(raw) : parseNumber(raw);
    return value === null ? null : { text, value, month: null };
  }

  // Values that look the same on the cards count as equal, and so does a year without a month
  // compared to a month of that year.
  function compareKeys(a, b) {
    if (a.text === b.text) return 0;
    if (a.value !== b.value) return a.value - b.value;
    return a.month !== null && b.month !== null ? a.month - b.month : 0;
  }

  // True when the card belongs at this position (0 = before the first card) of the timeline.
  function fits(keys, timeline, card, slot) {
    return timeline.every((other, index) => (index < slot
      ? compareKeys(keys[other], keys[card]) <= 0
      : compareKeys(keys[card], keys[other]) <= 0));
  }

  function shuffled(items, random = Math.random) {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const other = Math.floor(random() * (index + 1));
      [result[index], result[other]] = [result[other], result[index]];
    }
    return result;
  }

  // Every team starts with one card, and at least one song has to be left to play.
  const songsNeeded = teamCount => teamCount + 1;

  // cards and keys (see sortKey) have the same order. names: one per team.
  function createGame({ cards, keys, typeId, names, target, allSides, playlistId, playlistName }, random) {
    const deck = shuffled(cards.keys(), random);
    const teams = names.map(name => ({ name, timeline: [deck.shift()] }));
    return {
      version: VERSION,
      playlistId,
      playlistName,
      typeId,
      cards,
      keys,
      teams,
      target,
      allSides,
      activeTeam: 0,
      current: deck.shift(),
      deck,
      // True between confirming a position and the next turn.
      revealed: false,
      finished: false
    };
  }

  const activeTeam = game => game.teams[game.activeTeam];

  // Places the current card. A wrong card is discarded. Returns whether it was right.
  function placeCard(game, slot) {
    const { timeline } = activeTeam(game);
    const correct = fits(game.keys, timeline, game.current, slot);
    if (correct) timeline.splice(slot, 0, game.current);
    game.revealed = true;
    return correct;
  }

  // After placeCard: ends the game or gives the next team the next song.
  function nextTurn(game) {
    game.revealed = false;
    if (activeTeam(game).timeline.length >= game.target || !game.deck.length) {
      game.finished = true;
      return;
    }
    game.activeTeam = (game.activeTeam + 1) % game.teams.length;
    game.current = game.deck.shift();
  }

  const mostCards = game => Math.max(...game.teams.map(({ timeline }) => timeline.length));
  const winners = game => game.teams.filter(({ timeline }) => timeline.length === mostCards(game));

  const isTarget = value => Number.isInteger(value) && value >= MIN_TARGET && value <= MAX_TARGET;

  // Checks a game read from browser storage.
  function isValidGame(game) {
    if (game?.version !== VERSION || !Array.isArray(game.cards) || !Array.isArray(game.keys) ||
        game.cards.length !== game.keys.length || !Array.isArray(game.teams) || !Array.isArray(game.deck)) return false;
    const isCard = index => Number.isInteger(index) && index >= 0 && index < game.cards.length;
    return game.teams.length >= 1 && game.teams.length <= MAX_TEAMS && isTarget(game.target) &&
      game.cards.every(card => typeof card?.spotify_id === 'string' && Array.isArray(card.artists)) &&
      game.keys.every(key => typeof key?.text === 'string' && Number.isFinite(key.value)) &&
      game.teams.every(team => typeof team?.name === 'string' && Array.isArray(team.timeline) &&
        team.timeline.length > 0 && team.timeline.every(isCard)) &&
      Number.isInteger(game.activeTeam) && game.activeTeam >= 0 && game.activeTeam < game.teams.length &&
      isCard(game.current) && game.deck.every(isCard);
  }

  window.chronoGameLogic = {
    MAX_TEAMS,
    DEFAULT_TARGET,
    MIN_TARGET,
    MAX_TARGET,
    sortKey,
    compareKeys,
    fits,
    songsNeeded,
    createGame,
    activeTeam,
    placeCard,
    nextTurn,
    mostCards,
    winners,
    isTarget,
    isValidGame
  };
})();
