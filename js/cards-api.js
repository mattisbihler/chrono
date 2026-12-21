// Cards in Supabase: the only module that knows the table, its functions and its columns.
// supabase/schema.sql describes them. Never select * or session_id: the edit secret is not readable.

import { CARD_FIELDS, normalizeCardColor, readCustomData } from './card-fields.js';

const COLUMNS = ['id', 'spotify_id', 'title', 'artists', 'playlist', 'show_single_artist', 'is_black_and_white',
  'card_color', ...CARD_FIELDS.map(field => field.column)].join(', ');
const CARD_DATA_COLUMNS = ', custom_data, selected_data';
const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const ID_LENGTH = 10;
const DUPLICATE_KEY = '23505';
const INSERT_ATTEMPTS = 5;
// Unknown column (Postgres, PostgREST) and unknown function or arguments (PostgREST).
const OLD_SCHEMA_CODES = ['42703', 'PGRST204', 'PGRST202'];

// code: a Postgres or PostgREST code ('PGRST116': no such card), or 'nodatabase', 'missingInserted',
// 'invalidOwnership', 'invalidArtists'. message is English and may be shown as details.
export class CardsError extends Error {
  constructor(code, message = code) {
    super(message);
    this.code = code;
  }
}

function cardsError({ code, message, hint }) {
  const details = [code, hint && `hint: ${hint}`].filter(Boolean).join(', ');
  return new CardsError(code, details ? `${message} (${details})` : message);
}

export const isOldSchemaError = error => OLD_SCHEMA_CODES.includes(error?.code);

const newCardId = () => Array.from(crypto.getRandomValues(new Uint8Array(ID_LENGTH)),
  byte => ID_ALPHABET[byte % ID_ALPHABET.length]).join('');

// ---------- Rows and songs ----------

// What the database knows about a song. The create page adds url, isrc, selected and so on.
export function songFromRow(row) {
  if (!Array.isArray(row.artists) || !row.artists.every(artist => typeof artist === 'string')) {
    throw new CardsError('invalidArtists', row.id);
  }
  return {
    id: row.id,
    spotifyId: row.spotify_id,
    title: row.title,
    artists: [...row.artists],
    artist: row.artists.join(', '),
    primaryArtist: row.artists[0] ?? '',
    playlist: row.playlist,
    cardColor: normalizeCardColor(row.card_color),
    showSingleArtist: row.show_single_artist === true,
    isBlackAndWhite: row.is_black_and_white === true,
    ...Object.fromEntries(CARD_FIELDS.map(field => [field.property, field.fromColumn(row[field.column])])),
    customData: Object.fromEntries(readCustomData(row.custom_data)
      .filter(({ value }) => value).map(({ key, value }) => [key, value]))
  };
}

// customTypes: the user's datapoints [{ key, name, icon }]. selectedIds: IDs of the shown fields, in order.
export function rowFromSong(song, { playlistName, customTypes, selectedIds }) {
  return {
    id: song.id,
    spotify_id: song.spotifyId,
    title: song.title.trim(),
    artists: song.artists.map(artist => artist.trim()).filter(Boolean),
    playlist: playlistName,
    card_color: normalizeCardColor(song.cardColor),
    show_single_artist: song.showSingleArtist === true,
    is_black_and_white: song.isBlackAndWhite === true,
    ...Object.fromEntries(CARD_FIELDS.map(field => [field.column, field.toColumn(song[field.property])])),
    custom_data: customTypes.filter(({ key }) => song.customData?.[key])
      .map(({ key, name, icon }) => ({ key, name, icon, value: song.customData[key] })),
    selected_data: selectedIds
  };
}

// ---------- Requests ----------

// db: the Supabase client, or null when there is none; then every request fails with 'nodatabase'.
export function createCardsApi(db) {
  // False once the database turns out to be older than supabase/schema.sql. Cards are then read and
  // saved without custom_data and selected_data for as long as the page is open.
  let hasCardData = true;

  function database() {
    if (!db) throw new CardsError('nodatabase');
    return db;
  }

  // Runs request(true) with custom_data and selected_data, or request(false) without them.
  async function withCardData(request) {
    if (!hasCardData) return request(false);
    const result = await request(true);
    if (!isOldSchemaError(result.error)) return result;
    const oldResult = await request(false);
    if (!isOldSchemaError(oldResult.error)) hasCardData = false;
    return oldResult;
  }

  const columns = full => (full ? COLUMNS + CARD_DATA_COLUMNS : COLUMNS);

  async function fetchCard(id) {
    const { data, error } = await withCardData(full => database().from('cards')
      .select(columns(full)).eq('id', id).single());
    if (error) throw cardsError(error);
    return data;
  }

  // All cards of a playlist, oldest first.
  async function cardsOfSession(sessionId) {
    const { data, error } = await database().rpc('get_cards_for_session', { p_session_id: sessionId });
    if (error) throw cardsError(error);
    const age = row => Date.parse(row.created_at) || 0;
    return [...(data ?? [])].sort((a, b) => age(a) - age(b));
  }

  // Creates cards with new IDs. Returns the saved rows in the same order.
  async function insertCards(rows, sessionId) {
    if (!rows.length) return [];
    for (let attempt = 1; ; attempt += 1) {
      const cards = rows.map(row => ({ ...row, id: newCardId(), session_id: sessionId }));
      const { data, error } = await withCardData(full => database().from('cards')
        .insert(full ? cards : cards.map(({ custom_data, selected_data, ...card }) => card))
        .select(columns(full)));
      // An ID is taken: draw new ones for the whole batch.
      if (error?.code === DUPLICATE_KEY && attempt < INSERT_ATTEMPTS) continue;
      if (error) throw cardsError(error);
      return cards.map(({ id }) => {
        const saved = data?.find(row => row.id === id);
        if (!saved) throw new CardsError('missingInserted');
        return saved;
      });
    }
  }

  // Saves a full row: null erases a value, except in custom_data and selected_data, where null keeps it.
  // Resolves to false when the card does not belong to this session.
  // newSpotifyId replaces the song. An old database cannot do that: isOldSchemaError(error) is true then.
  async function updateCard(row, sessionId, newSpotifyId = null) {
    const card = {
      p_id: row.id,
      p_session_id: sessionId,
      p_title: row.title,
      p_artists: row.artists,
      p_card_color: row.card_color,
      p_show_single_artist: row.show_single_artist,
      p_is_black_and_white: row.is_black_and_white,
      ...Object.fromEntries(CARD_FIELDS.map(({ column }) => [`p_${column}`, row[column] ?? null]))
    };
    const cardData = { p_custom_data: row.custom_data ?? null, p_selected_data: row.selected_data ?? null };
    const update = values => database().rpc('update_card_if_owner', values);
    const { data, error } = newSpotifyId
      ? await update({ ...card, ...cardData, p_spotify_id: newSpotifyId })
      : await withCardData(full => update(full ? { ...card, ...cardData } : card));
    if (error) throw cardsError(error);
    if (typeof data !== 'boolean') throw new CardsError('invalidOwnership');
    return data;
  }

  // Saves the shown fields to all cards of a playlist and deletes values of other custom datapoints.
  // Resolves to false when the database is too old to store them.
  async function setCardData(sessionId, selectedIds, customKeys) {
    if (hasCardData) {
      const { error } = await database().rpc('set_card_data_for_session', {
        p_session_id: sessionId, p_selected_data: selectedIds, p_custom_keys: customKeys
      });
      if (isOldSchemaError(error)) hasCardData = false;
      else if (error) throw cardsError(error);
    }
    return hasCardData;
  }

  return {
    fetchCard, cardsOfSession, insertCards, updateCard, setCardData,
    // False once a request showed that custom datapoints cannot be stored.
    storesCardData: () => hasCardData
  };
}
