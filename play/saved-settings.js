// Where the play settings and the game are saved in the browser, and which values they can have.

import { LANGUAGE_KEY } from '../js/i18n.js';

// The names are those in export files, see backup-import.js.
export const SETTING_KEYS = {
  language: LANGUAGE_KEY,
  clipSeconds: 'chrono.clipSeconds',
  flipToPlay: 'chrono.flipToPlay',
  gameOptions: 'chrono.gameOptions',
  game: 'chrono.game'
};

export const MAX_CLIP_SECONDS = 3600;
export const MAX_TEAM_NAME = 24; // the maxlength of the names in index.html

// The saved play length is 0 for the whole song.
export const isClipLength = seconds => Number.isInteger(seconds) && seconds >= 1 && seconds <= MAX_CLIP_SECONDS;
