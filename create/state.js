// The playlist on screen and everything the user chose for it. This is the only copy: the page is drawn
// from it, and saved-playlist.js stores it in the browser. No DOM in here.

import { CARD_FIELDS, customField } from '../js/card-fields.js';
import { t } from '../js/i18n.js';

export const DEFAULT_SETTINGS = {
  monochrome: false,
  duplex: false,
  singleArtist: false,
  cardSpacing: false,
  yearOnly: true,
  coverCard: false
};

export const state = {
  // sessionId is the edit secret of the cards. id is null for playlists saved by very old versions.
  playlist: { id: null, sessionId: null, name: '', url: '' },
  // See songFromTrack() in spotify-playlist.js. unsaved: true while the database misses an edit of the song.
  songs: [],
  settings: { ...DEFAULT_SETTINGS },
  // The user's own datapoints: { key, name, icon }. Songs hold their values in customData[key].
  customTypes: [],
  // IDs of the datapoints shown on card fronts.
  selectedIds: ['release-date'],
  // The selection the cards in the database have, and whether custom values are only in this browser
  // because the database was too old for them. See card-sync.js.
  savedCardData: null,
  customDataUnsaved: false,
  // List filters: datapoint ID -> shown value ("release-date" holds the year).
  filters: {},
  songSearch: '',
  distributionTypeId: 'release-date',
  // batch: position of its first song among the selected ones. prompt: the prompt copied last,
  // { selectedTypeIds, yearOnly, songIndices }.
  ai: { batchSize: 'all', batch: 0, prompt: null, response: '', responseVisible: false }
};

// ---------- Datapoints ----------

// The built-in ones, then the user's own, in card order.
export const allFields = () => [...CARD_FIELDS, ...state.customTypes.map(customField)];
export const findField = id => allFields().find(field => field.id === id);
export const selectedFields = () => allFields().filter(field => state.selectedIds.includes(field.id));

// Text keys of a built-in datapoint. The date has others while only years are shown.
export const fieldKeys = field => (state.settings.yearOnly && field.yearOnly) || field;
export const fieldLabel = field => (field.custom ? field.name : t(fieldKeys(field).labelKey));

export const selectedSongs = () => state.songs.filter(song => song.selected);
