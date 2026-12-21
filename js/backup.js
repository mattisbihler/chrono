// Export files of saved playlists and play settings, shared by the create and play pages.
// Exposed as window.chronoBackup. Everything except saveFile() works without the DOM.
//
// A file is JSON: { app: "chrono", kind, version, exportedAt, playlists: [{ id, name, state }], settings? }.
// kind is "backup" (all playlists and the settings) or "playlist" (one playlist, no settings).
// state is the saved state of create/storage.js and holds the session ID, the secret that allows
// editing the playlist's cards. Only the fields listed here are ever written or read, so Spotify
// tokens cannot get into a file and unknown data in a file cannot get into the browser.
"use strict";

(() => {
  const APP = 'chrono';
  const VERSION = 1;
  const MAX_FILE_BYTES = 20 * 1024 * 1024; // more than browsers store for one site
  const MAX_CUSTOM_TYPES = 12;
  const MAX_CLIP_SECONDS = 3600;
  const MAX_TEAM_NAME = 24;

  const LIBRARY_KEY = 'chrono.playlistLibrary';
  const SESSION_KEY_PREFIX = 'chrono_session_';
  // Tells other open create pages which playlists an import has just written.
  const LAST_IMPORT_KEY = 'chrono.lastImport';
  // Setting in the file -> storage key.
  const SETTING_KEYS = {
    language: 'chrono.language',
    clipSeconds: 'chrono.clipSeconds',
    flipToPlay: 'chrono.flipToPlay',
    gameOptions: 'chrono.gameOptions',
    game: 'chrono.game'
  };

  const PLAYLIST_ID = /^[A-Za-z0-9-]{1,300}$/;
  const SESSION_ID = /^[A-Za-z0-9-]{8,100}$/;
  const CARD_ID = /^[A-Za-z0-9]{10}$/;
  const SPOTIFY_ID = /^[A-Za-z0-9]{1,64}$/;
  const CARD_COLOR = /^#[\da-f]{6}$/i;
  const CUSTOM_KEY = /^custom-[a-z0-9]{1,32}$/;
  const DATAPOINT_ID = /^[a-z0-9-]{1,40}$/;
  const SOURCE_FIELD = /^[a-z_]{1,40}$/;

  // code: the end of a translation key (backup.error.<code>).
  class BackupError extends Error {
    constructor(code, cause) {
      super(`Import or export failed: ${code}`, { cause });
      this.name = 'BackupError';
      this.code = code;
    }
  }

  // ---------- Reading single values ----------

  const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
  const isMissing = value => value === undefined || value === null || value === '';
  const text = value => (typeof value === 'string' ? value : '');
  const count = value => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
  const strings = value => (Array.isArray(value) ? value.filter(item => typeof item === 'string') : []);
  const matching = (value, pattern) => (typeof value === 'string' && pattern.test(value) ? value : '');

  function assertValid(condition) {
    if (!condition) throw new BackupError('invalid');
  }

  // An ID that may be missing, but must not have another format.
  function optionalId(value, pattern) {
    if (isMissing(value)) return null;
    assertValid(matching(value, pattern));
    return value;
  }

  // The entries of an object whose key and value pass, sorted by key.
  const pickEntries = (value, accepts) => Object.fromEntries(
    (isObject(value) ? Object.entries(value) : []).filter(([key, item]) => accepts(key, item)).sort(([a], [b]) => (a < b ? -1 : 1))
  );

  // ---------- Playlists ----------

  // The required fields are those of isValidSavedState() in create/storage.js: one playlist without
  // them could not be opened. Other fields fall back to "no value".
  function readSong(song) {
    assertValid(isObject(song) &&
      ['url', 'title', 'artist', 'primaryArtist', 'releaseDate'].every(field => typeof song[field] === 'string') &&
      typeof song.dateEdited === 'boolean' && typeof song.selected === 'boolean');
    const limit = window.chronoCardRenderer.CUSTOM_DATA_LIMITS.value;
    const customData = pickEntries(song.customData, (key, value) => CUSTOM_KEY.test(key) && typeof value === 'string' && value);
    Object.keys(customData).forEach(key => { customData[key] = Array.from(customData[key]).slice(0, limit).join(''); });
    const sources = pickEntries(song.dataSources, (key, value) => SOURCE_FIELD.test(key) && typeof value === 'string');
    return {
      id: optionalId(song.id, CARD_ID),
      spotifyId: optionalId(song.spotifyId, SPOTIFY_ID),
      // Opening the playlist writes the card link again for songs with a card ID.
      url: /^https?:\/\//i.test(song.url) ? song.url : '',
      title: song.title,
      ...(Array.isArray(song.artists) ? { artists: strings(song.artists) } : {}),
      artist: song.artist,
      primaryArtist: song.primaryArtist,
      isrc: text(song.isrc),
      durationMs: count(song.durationMs),
      releaseDate: song.releaseDate,
      dateEdited: song.dateEdited,
      shazamTags: count(song.shazamTags),
      spotifyStreams: count(song.spotifyStreams),
      unitsSold: count(song.unitsSold),
      peakChartPosition: count(song.peakChartPosition),
      wordCount: count(song.wordCount),
      estimatedEarningsUsd: count(song.estimatedEarningsUsd),
      customData,
      ...(Object.keys(sources).length ? { dataSources: sources } : {}),
      cardColor: matching(song.cardColor, CARD_COLOR),
      ...(typeof song.showSingleArtist === 'boolean' ? { showSingleArtist: song.showSingleArtist } : {}),
      ...(typeof song.isBlackAndWhite === 'boolean' ? { isBlackAndWhite: song.isBlackAndWhite } : {}),
      sessionId: optionalId(song.sessionId, SESSION_ID),
      playlist: text(song.playlist),
      selected: song.selected
    };
  }

  function readAiPrompt(prompt) {
    if (!isObject(prompt) || !Array.isArray(prompt.songIndices)) return null;
    return {
      selectedTypeIds: strings(prompt.selectedTypeIds).filter(id => DATAPOINT_ID.test(id)),
      yearOnly: prompt.yearOnly !== false,
      songIndices: prompt.songIndices.filter(index => Number.isInteger(index) && index >= 0)
    };
  }

  // The search and the filters are left out: whoever opens the file should see all songs.
  function readCardSettings(settings) {
    const saved = isObject(settings) ? settings : {};
    return {
      monochrome: saved.monochrome === true,
      duplex: saved.duplex === true,
      singleArtist: saved.singleArtist === true,
      cardSpacing: saved.cardSpacing === true,
      yearOnly: saved.yearOnly !== false,
      coverCard: saved.coverCard === true,
      customDataTypes: window.chronoCardRenderer.readCustomData(saved.customDataTypes)
        .slice(0, MAX_CUSTOM_TYPES)
        .map(({ key, name, icon }) => ({ key, name, icon })),
      cardDataTypes: Array.isArray(saved.cardDataTypes)
        ? strings(saved.cardDataTypes).filter(id => DATAPOINT_ID.test(id))
        : ['release-date']
    };
  }

  // Parts of the page state that are kept but do not make two versions of a playlist different.
  function readPageState(settings) {
    const saved = isObject(settings) ? settings : {};
    return {
      distributionTypeId: matching(saved.distributionTypeId, DATAPOINT_ID) || 'release-date',
      savedCardData: typeof saved.savedCardData === 'string' ? saved.savedCardData : null,
      customDataUnsaved: saved.customDataUnsaved === true,
      aiBatchSize: text(saved.aiBatchSize),
      aiBatch: text(saved.aiBatch),
      aiResponse: text(saved.aiResponse),
      aiResponseVisible: saved.aiResponseVisible === true,
      aiPromptState: readAiPrompt(saved.aiPromptState)
    };
  }

  // A library entry with known fields only. Throws a BackupError when it could not be opened.
  function readPlaylist(entry) {
    assertValid(isObject(entry) && matching(entry.id, PLAYLIST_ID) && typeof entry.name === 'string');
    const { state } = entry;
    assertValid(isObject(state) && state.version === 1 && Array.isArray(state.songs) && state.songs.length > 0);
    return {
      id: entry.id,
      name: entry.name,
      state: {
        version: 1,
        playlistId: entry.id,
        sessionId: optionalId(state.sessionId, SESSION_ID),
        playlistName: entry.name,
        playlistUrl: /^https:\/\/open\.spotify\.com\//.test(state.playlistUrl) ? state.playlistUrl : '',
        songs: state.songs.map(readSong),
        settings: { ...readCardSettings(state.settings), ...readPageState(state.settings) }
      }
    };
  }

  function readPlaylistOrNull(entry) {
    try {
      return readPlaylist(entry);
    } catch (error) {
      if (error instanceof BackupError) return null;
      throw error;
    }
  }

  // Text that is equal for two versions of a playlist with the same content.
  const contentOf = ({ name, state }) =>
    JSON.stringify([name, state.sessionId, state.songs, readCardSettings(state.settings)]);

  // ---------- Settings ----------

  // Works for the unfinished game only on the play page, which has the rules of the game.
  function readGame(game) {
    assertValid(window.chronoGameLogic.isValidGame(game) && !game.finished);
    const { version, typeId, cards, keys, teams, target, allSides, activeTeam, current, deck, revealed } = game;
    const readCardNumber = value => (typeof value === 'string' ? value : count(value));
    return {
      version,
      playlistId: optionalId(game.playlistId, PLAYLIST_ID),
      playlistName: text(game.playlistName),
      typeId: matching(typeId, DATAPOINT_ID),
      cards: cards.map(card => ({
        id: optionalId(card.id, CARD_ID),
        spotify_id: optionalId(card.spotify_id, SPOTIFY_ID) || '',
        title: text(card.title),
        artists: strings(card.artists),
        playlist: text(card.playlist),
        card_color: matching(card.card_color, CARD_COLOR),
        show_single_artist: card.show_single_artist === true,
        is_black_and_white: card.is_black_and_white === true,
        release_date: text(card.release_date) || null,
        song_length: text(card.song_length) || null,
        shazam_searches: readCardNumber(card.shazam_searches),
        spotify_streams: readCardNumber(card.spotify_streams),
        units_sold: readCardNumber(card.units_sold),
        peak_chart_position: readCardNumber(card.peak_chart_position),
        song_word_count: readCardNumber(card.song_word_count),
        estimated_earnings: readCardNumber(card.estimated_earnings),
        custom_data: window.chronoCardRenderer.readCustomData(card.custom_data),
        selected_data: Array.isArray(card.selected_data) ? strings(card.selected_data) : null,
        show_month: card.show_month === true
      })),
      keys: keys.map(key => ({ text: key.text, value: key.value, month: Number.isInteger(key.month) ? key.month : null })),
      teams: teams.map(({ name, timeline }) => ({ name, timeline: [...timeline] })),
      target,
      allSides: allSides === true,
      activeTeam,
      current,
      deck: [...deck],
      revealed: revealed === true,
      finished: false
    };
  }

  const SETTING_READERS = {
    language(value) {
      assertValid(window.chronoI18n.languages.includes(value));
      return value;
    },
    clipSeconds(value) {
      assertValid(Number.isInteger(value) && value >= 0 && value <= MAX_CLIP_SECONDS);
      return value;
    },
    flipToPlay(value) {
      assertValid(typeof value === 'boolean');
      return value;
    },
    gameOptions(value) {
      const { MAX_TEAMS, isTarget } = window.chronoGameLogic;
      assertValid(isObject(value) && Array.isArray(value.names) && value.names.length <= MAX_TEAMS &&
        value.names.every(name => typeof name === 'string' && name.length <= MAX_TEAM_NAME) &&
        isTarget(value.target) && typeof value.allSides === 'boolean' &&
        Number.isInteger(value.teamCount) && value.teamCount >= 1 && value.teamCount <= MAX_TEAMS);
      return { names: [...value.names], target: value.target, allSides: value.allSides, teamCount: value.teamCount };
    },
    game: readGame
  };

  // Known settings that are present.
  function readSettings(settings) {
    assertValid(isObject(settings));
    return Object.fromEntries(Object.entries(SETTING_READERS)
      .filter(([name]) => settings[name] !== undefined && settings[name] !== null)
      .map(([name, read]) => [name, read(settings[name])]));
  }

  // For the export: leaves out settings that an import would refuse.
  function usableSettings(settings) {
    return Object.assign({}, ...Object.entries(settings).map(([name, value]) => {
      try {
        return readSettings({ [name]: value });
      } catch {
        return {};
      }
    }));
  }

  // ---------- Files ----------

  // Splits library entries into { playlists, skipped }: skipped is the number that cannot be exported.
  // storage: localStorage, for the session IDs that older saved playlists do not contain.
  function collectPlaylists(entries, storage) {
    const playlists = entries.map(readPlaylistOrNull).filter(Boolean);
    playlists.forEach(({ id, state }) => {
      state.sessionId ||= matching(storage.getItem(SESSION_KEY_PREFIX + id), SESSION_ID) || null;
    });
    return { playlists, skipped: entries.length - playlists.length };
  }

  function createFile({ playlists, settings = null, date = new Date() }) {
    const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map(part => String(part).padStart(2, '0')).join('-');
    // Letters and digits of any language; everything else could be a problem in a file name.
    const slug = settings ? '' : Array.from(playlists[0].name.normalize('NFC').toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')).slice(0, 60).join('').replace(/^-+|-+$/g, '');
    const name = settings ? `chrono-backup-${day}.json` : `chrono-${slug || 'playlist'}.json`;
    const content = {
      app: APP,
      kind: settings ? 'backup' : 'playlist',
      version: VERSION,
      exportedAt: date.toISOString(),
      playlists,
      ...(settings ? { settings: usableSettings(settings) } : {})
    };
    return new File([JSON.stringify(content)], name, { type: 'application/json' });
  }

  // The checked content of a file: { playlists, settings }. Throws a BackupError.
  function parse(fileText) {
    let content;
    try {
      content = JSON.parse(fileText);
    } catch {
      // Without the original error: its message can quote the file, and the console must not show session IDs.
      throw new BackupError('unreadable');
    }
    if (!isObject(content) || content.app !== APP) throw new BackupError('foreign');
    assertValid(Number.isInteger(content.version) && content.version >= 1);
    if (content.version > VERSION) throw new BackupError('newer');
    assertValid(['backup', 'playlist'].includes(content.kind) && Array.isArray(content.playlists));
    const playlists = content.playlists.map(readPlaylist);
    assertValid(new Set(playlists.map(({ id }) => id)).size === playlists.length);
    const settings = content.kind === 'backup' ? readSettings(content.settings ?? {}) : {};
    if (!playlists.length && !Object.keys(settings).length) throw new BackupError('empty');
    return { playlists, settings };
  }

  async function readFile(file) {
    if (file.size > MAX_FILE_BYTES) throw new BackupError('tooLarge');
    let fileText;
    try {
      fileText = await file.text();
    } catch (error) {
      throw new BackupError('unreadable', error);
    }
    return parse(fileText);
  }

  // ---------- Importing ----------

  // The library of storage as { version, playlists }. Throws a BackupError when it is damaged.
  function readLibrary(storage) {
    const saved = storage.getItem(LIBRARY_KEY);
    if (!saved) return { version: 1, playlists: [] };
    let library = null;
    try {
      library = JSON.parse(saved);
    } catch {}
    const valid = library?.version === 1 && Array.isArray(library.playlists) &&
      library.playlists.every(entry => isObject(entry) && typeof entry.id === 'string' &&
        typeof entry.name === 'string' && isObject(entry.state));
    if (!valid) throw new BackupError('library');
    return library;
  }

  // Compares a file with this browser: { added, identical, changed }, lists of playlists from the file.
  // changed: [{ playlist, currentName, losesAccess }]; losesAccess: this browser holds another
  // session ID, so after replacing the playlist it cannot edit its current cards any more.
  function compare({ playlists }, storage) {
    const current = new Map(readLibrary(storage).playlists.map(entry => [entry.id, entry]));
    const result = { added: [], identical: [], changed: [] };
    playlists.forEach(playlist => {
      const entry = current.get(playlist.id);
      if (!entry) {
        result.added.push(playlist);
        return;
      }
      const own = readPlaylistOrNull(entry);
      const sessionId = text(entry.state.sessionId) || storage.getItem(SESSION_KEY_PREFIX + playlist.id);
      if (own) own.state.sessionId = sessionId || null;
      if (own && contentOf(own) === contentOf(playlist)) result.identical.push(playlist);
      else {
        result.changed.push({
          playlist,
          currentName: entry.name,
          losesAccess: Boolean(sessionId) && sessionId !== playlist.state.sessionId
        });
      }
    });
    return result;
  }

  // What to write for an import, as [[key, text]]. Playlists that are not in the list stay.
  function changesFor({ playlists, settings }, storage) {
    const changes = [];
    if (playlists.length) {
      const imported = new Map(playlists.map(playlist => [playlist.id, playlist]));
      const kept = readLibrary(storage).playlists.map(entry => {
        const replacement = imported.get(entry.id);
        imported.delete(entry.id);
        return replacement || entry;
      });
      changes.push([LIBRARY_KEY, JSON.stringify({ version: 1, playlists: [...kept, ...imported.values()] })]);
      // Both places that hold the session ID change together, so an old one cannot be used again.
      playlists.filter(({ state }) => state.sessionId)
        .forEach(({ id, state }) => changes.push([SESSION_KEY_PREFIX + id, state.sessionId]));
      changes.push([LAST_IMPORT_KEY, JSON.stringify({ at: Date.now(), ids: playlists.map(({ id }) => id) })]);
    }
    Object.entries(settings).forEach(([name, value]) => {
      changes.push([SETTING_KEYS[name], typeof value === 'object' ? JSON.stringify(value) : String(value)]);
    });
    return changes;
  }

  // Writes all changes, or none: when one fails, the earlier ones are undone.
  function write(changes, storage) {
    const before = changes.map(([key]) => [key, storage.getItem(key)]);
    try {
      changes.forEach(([key, value]) => storage.setItem(key, value));
    } catch (error) {
      // New keys first, so there is room for the old values.
      before.filter(([, value]) => value === null).forEach(([key]) => storage.removeItem(key));
      before.filter(([, value]) => value !== null).forEach(([key, value]) => storage.setItem(key, value));
      throw new BackupError('storage', error);
    }
  }

  // ---------- Saving a file ----------

  // Opens the share sheet on phones and tablets that can share the file, otherwise downloads it.
  // Resolves to false when the user closed the share sheet.
  async function saveFile(file) {
    if (window.matchMedia('(pointer: coarse)').matches && navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file] });
        return true;
      } catch (error) {
        if (error.name === 'AbortError') return false;
        console.error('Could not share the file, downloading it instead.', error);
      }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return true;
  }

  window.chronoBackup = {
    LIBRARY_KEY,
    LAST_IMPORT_KEY,
    SETTING_KEYS,
    BackupError,
    readLibrary,
    collectPlaylists,
    createFile,
    parse,
    readFile,
    compare,
    changesFor,
    write,
    saveFile
  };
})();
