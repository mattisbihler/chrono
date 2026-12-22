// Loads a playlist from Spotify and gives its songs cards in the database.

import { CARD_FIELDS, defaultCardColor } from '../js/card-fields.js';
import { formatReleaseDate } from '../js/format.js';
import { t } from '../js/i18n.js';
import { findPlaylist, playlistSessionId } from '../js/library.js';
import { fetchCards, linkCards, takeFirst } from './card-sync.js';
import { isValidSavedPlaylist, restorePlaylist } from './saved-playlist.js';
import { state } from './state.js';

const PROBLEM_KEYS = {
  auth: 'play.error.auth',
  network: 'play.error.network',
  rate: 'play.error.rate',
  unregistered: 'play.error.unregistered',
  forbidden: 'create.noAccess',
  restricted: 'create.noAccess'
};

// ---------- Spotify ----------

// The code of the original error is kept, because app.js signs in again after 'auth'.
function spotifyProblem(error, failureKey) {
  const key = PROBLEM_KEYS[error.code];
  const message = key ? t(key) : t('create.requestFailed', { message: t(failureKey), status: error.status });
  return Object.assign(new Error(message, { cause: error }), { code: error.code });
}

// Local files, podcast episodes and songs that Spotify removed have no usable ID.
const isPlayable = track => track?.type === 'track' && !track.is_local && /^[A-Za-z0-9]+$/.test(track.id ?? '');

// request: see js/spotify-api.js.
async function fetchPlaylist(request, id) {
  const get = (path, failureKey) => request(path).catch(error => { throw spotifyProblem(error, failureKey); });
  const tracks = [];
  let next = `/playlists/${id}/items?limit=50`;
  while (next) {
    const page = await get(next, 'create.playlistFailed');
    tracks.push(...page.items.map(entry => entry.item ?? entry.track).filter(isPlayable));
    next = page.next;
  }
  const { name } = await get(`/playlists/${id}?fields=name`, 'create.detailsFailed');
  if (!name?.trim()) throw new Error(t('create.noName'));
  if (!tracks.length) throw new Error(t('create.noTracks'));
  return { name: name.trim(), tracks };
}

// A song as it is saved in the browser. card-sync.js adds id, url and sessionId of its card.
function songFromTrack(track, index) {
  const artists = (track.artists ?? []).map(artist => artist.name).filter(Boolean);
  return {
    ...Object.fromEntries(CARD_FIELDS.map(field => [field.property, field.empty])),
    spotifyId: track.id,
    url: '',
    title: track.name || '',
    artists,
    artist: artists.join(', '),
    primaryArtist: artists[0] ?? '',
    isrc: track.external_ids?.isrc || '',
    durationMs: track.duration_ms,
    releaseDate: formatReleaseDate(track.album?.release_date),
    dateEdited: false,
    customData: {},
    cardColor: defaultCardColor(index),
    showSingleArtist: state.settings.singleArtist,
    isBlackAndWhite: state.settings.monochrome,
    sessionId: null,
    playlist: state.playlist.name,
    selected: true
  };
}

// ---------- Importing again ----------

// The card design of a playlist that is not saved in this browser any more, from its cards.
function settingsFromCards(rows) {
  return {
    monochrome: rows.length > 0 && rows.every(row => row.is_black_and_white),
    singleArtist: rows.length > 0 && rows.every(row => row.show_single_artist),
    customDataTypes: rows.flatMap(row => row.custom_data ?? []),
    cardDataTypes: rows.find(row => Array.isArray(row.selected_data))?.selected_data
  };
}

// The database has the latest values of all songs, except of edits that never reached it.
function keepUnsavedEdits(songs, savedSongs) {
  const left = [...savedSongs];
  songs.forEach(song => {
    const saved = takeFirst(left, item => item.id === song.id) ?? takeFirst(left, item => item.spotifyId === song.spotifyId);
    if (!saved) return;
    if (saved.unsaved) {
      const { id, url, sessionId, isrc } = song;
      Object.assign(song, saved, { id, url, sessionId, isrc, selected: true });
    } else if (Object.keys(saved.customData ?? {}).length && (state.customDataUnsaved || !Object.keys(song.customData).length)) {
      song.customData = saved.customData;
      state.customDataUnsaved = true;
    }
  });
}

// Search, filters, statistics and the AI prompt start afresh. savedCardData: the selection is sent again,
// because the cards may come from another version of the design.
const NEW_VIEW = {
  selectedYearFilter: null, selectedDataFilters: null, songSearch: '', distributionTypeId: null,
  aiBatchSize: 'all', aiBatch: '0', aiPromptState: null, aiResponse: '', aiResponseVisible: false, savedCardData: null
};

// Replaces the state with a playlist from Spotify. A playlist that was imported before keeps its cards,
// their values and its design. Only the songs make a playlist active: when something fails before the last
// line, nothing is shown or saved. Throws errors with a message for the user.
export async function loadSpotifyPlaylist(request, id, url) {
  const { name, tracks } = await fetchPlaylist(request, id);
  const saved = findPlaylist(id)?.state;
  const known = isValidSavedPlaylist(saved) ? saved : null;
  const sessionId = playlistSessionId(id, known?.sessionId);
  const rows = await fetchCards(sessionId);
  const settings = { ...(known?.settings ?? settingsFromCards(rows)), ...NEW_VIEW };
  restorePlaylist({ playlistId: id, sessionId, playlistName: name, playlistUrl: url, settings, songs: [] });

  const songs = tracks.map(songFromTrack);
  // In the order of the saved songs, so a song that is in the playlist twice gets the same two cards again.
  const savedOrder = new Map(known?.songs.map((song, index) => [song.id, index]));
  const order = row => savedOrder.get(row.id) ?? savedOrder.size;
  await linkCards(songs, [...rows].sort((a, b) => order(a) - order(b)));
  keepUnsavedEdits(songs, known?.songs ?? []);
  state.songs = songs;
}
