// Rules of the game without printed cards: pure functions, no DOM access and no storage.
// A game is a plain object, so it can be saved as JSON. Cards are referred to by their index in game.cards.

import { parseReleaseDate } from '../js/format.js';

const VERSION = 1;
export const MAX_TEAMS = 8;
export const DEFAULT_TARGET = 10;
export const MIN_TARGET = 2;
export const MAX_TARGET = 100;

// Custom datapoints are free text. Only plain numbers can be sorted: "12", "-3.5", "3,5", "1.250.000".
function parseNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = String(value ?? '').trim();
  if (/^-?[1-9]\d{0,2}(?:([.,])\d{3})(?:\1\d{3})*$/.test(text)) return Number(text.replace(/[.,]/g, ''));
  return /^-?\d+(?:[.,]\d+)?$/.test(text) ? Number(text.replace(',', '.')) : null;
}

// What a card is sorted by: { text, value, month }, or null when its value cannot be sorted.
// raw is the value in the form of card-fields.js (a length in milliseconds), text as shown on the card.
export function sortKey(typeId, raw, text, showMonth = false) {
  if (!text) return null;
  if (typeId === 'release-date') {
    const date = parseReleaseDate(raw);
    return date && { text, value: date.year, month: showMonth ? date.month : null };
  }
  const value = parseNumber(raw);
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
export function fits(keys, timeline, card, slot) {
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
export const songsNeeded = teamCount => teamCount + 1;

// cards and keys (see sortKey) have the same order. names: one per team.
export function createGame({ cards, keys, typeId, names, target, allSides, playlistId, playlistName }, random) {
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

export const activeTeam = game => game.teams[game.activeTeam];

// Places the current card. A wrong card is discarded. Returns whether it was right.
export function placeCard(game, slot) {
  const { timeline } = activeTeam(game);
  const correct = fits(game.keys, timeline, game.current, slot);
  if (correct) timeline.splice(slot, 0, game.current);
  game.revealed = true;
  return correct;
}

// After placeCard: ends the game or gives the next team the next song.
export function nextTurn(game) {
  game.revealed = false;
  if (activeTeam(game).timeline.length >= game.target || !game.deck.length) {
    game.finished = true;
    return;
  }
  game.activeTeam = (game.activeTeam + 1) % game.teams.length;
  game.current = game.deck.shift();
}

export const mostCards = game => Math.max(...game.teams.map(({ timeline }) => timeline.length));
export const winners = game => game.teams.filter(({ timeline }) => timeline.length === mostCards(game));

export const isTarget = value => Number.isInteger(value) && value >= MIN_TARGET && value <= MAX_TARGET;

// Checks a game read from browser storage.
export function isValidGame(game) {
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
