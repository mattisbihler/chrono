// The "Fix card" form on the play page, for cards whose song Spotify no longer has: takes the link
// of the right song and, if wanted, new values for the datapoints the card shows.
// Cards can only be changed with the session ID of their playlist, which is kept in the browser
// that created it, so the form is only offered there.
"use strict";

(function () {
  const LIBRARY_KEY = 'chrono.playlistLibrary';
  const UNKNOWN_FUNCTION_CODE = 'PGRST202';

  const DATE = /^(?:\d{4}|(?:0?[1-9]|1[0-2])\/\d{4})$/;
  const DURATION = /^\d+:[0-5]\d$/;
  const toMilliseconds = text => {
    const [minutes, seconds] = text.split(':').map(Number);
    return (minutes * 60 + seconds) * 1000;
  };

  // Card column -> accepted text, the problem shown for other text, and the field of the same value
  // in the playlist saved by the create page.
  const COUNT = { pattern: /^\d+$/, problem: 'list.problemWholeNumber', number: true };
  const FIELDS = {
    release_date: { pattern: DATE, problem: 'fix.problemDate', placeholder: 'data.datePlaceholder', local: 'releaseDate' },
    song_length: {
      pattern: DURATION, problem: 'list.problemDuration', placeholder: 'data.lengthPlaceholder', local: 'durationMs', toLocal: toMilliseconds
    },
    shazam_searches: { ...COUNT, local: 'shazamTags' },
    spotify_streams: { ...COUNT, local: 'spotifyStreams' },
    units_sold: { ...COUNT, local: 'unitsSold' },
    peak_chart_position: { ...COUNT, pattern: /^[1-9]\d*$/, problem: 'fix.problemPosition', local: 'peakChartPosition' },
    song_word_count: { ...COUNT, local: 'wordCount' },
    estimated_earnings: { pattern: /^\d+(?:\.\d+)?$/, problem: 'list.problemNumber', number: true, decimal: true, local: 'estimatedEarningsUsd' }
  };

  const { t } = window.chronoI18n;
  const role = name => document.querySelector(`[data-role="${name}"]`);

  function readLibrary() {
    try {
      const library = JSON.parse(localStorage.getItem(LIBRARY_KEY));
      return library?.version === 1 && Array.isArray(library.playlists) ? library : null;
    } catch {
      return null;
    }
  }

  function findSong(library, cardId) {
    for (const playlist of library?.playlists || []) {
      const song = Array.isArray(playlist?.state?.songs) && playlist.state.songs.find(item => item?.id === cardId);
      if (song) return { song, sessionId: song.sessionId || playlist.state.sessionId };
    }
    return null;
  }

  // The secret that allows changing the card, or null when it was created in another browser.
  const sessionIdOf = cardId => findSong(readLibrary(), cardId)?.sessionId || null;

  // Keeps the playlist on the create page in step, or its next edit would bring the old values back.
  function updateLibrary(cardId, spotifyId, values, customData) {
    const library = readLibrary();
    const song = findSong(library, cardId)?.song;
    if (!song) return;
    song.spotifyId = spotifyId;
    song.isrc = ''; // belongs to the old track
    Object.entries(values).forEach(([column, value]) => {
      const { local, toLocal } = FIELDS[column];
      if (value === null) song[local] = column === 'release_date' ? '' : null;
      else song[local] = toLocal ? toLocal(value) : value;
      if (column === 'release_date') song.dateEdited = true;
    });
    if (customData) song.customData = Object.fromEntries(customData.map(({ key, value }) => [key, value]));
    try {
      localStorage.setItem(LIBRARY_KEY, JSON.stringify(library));
    } catch (error) {
      console.error('Could not update the saved playlist.', error);
    }
  }

  // parseTrack: link -> track ID or null. fetchTrack: track ID -> Spotify track, or null when
  // Spotify does not have it. onFixed: runs with the card ID after saving. onClose: Back was pressed.
  function create({ parseTrack, fetchTrack, describeError, onFixed, onClose }) {
    const ui = {
      form: role('fix-form'),
      cardName: role('fix-card-name'),
      link: role('fix-link'),
      found: role('fix-found'),
      dataOption: role('fix-data-option'),
      updateData: role('fix-update-data'),
      fields: role('fix-fields'),
      save: role('fix-save'),
      status: role('fix-status')
    };
    let card = null;
    let fields = [];
    // The last link that was looked up: { id, track }, with the running or finished request.
    let lookup = null;

    const say = (text = '') => { ui.status.textContent = text; };

    function makeField({ id, column, label, value }) {
      const spec = FIELDS[column];
      const row = document.createElement('label');
      row.className = 'fix-field';
      const name = document.createElement('span');
      name.textContent = label;
      const input = document.createElement('input');
      input.type = 'text';
      input.autocomplete = 'off';
      input.value = value ?? '';
      if (spec?.number) input.inputMode = spec.decimal ? 'decimal' : 'numeric';
      if (spec?.placeholder) input.placeholder = t(spec.placeholder);
      if (!spec) input.maxLength = window.chronoCardRenderer.CUSTOM_DATA_LIMITS.value;
      row.append(name, input);
      return { id, column, label, spec, input, initial: input.value, row };
    }

    function open(brokenCard) {
      card = brokenCard;
      lookup = null;
      ui.form.reset();
      ui.cardName.textContent = `${card.title} – ${card.artists.join(', ')}`;
      ui.found.textContent = '';
      ui.link.removeAttribute('aria-invalid');
      say();
      fields = window.chronoCardPreview.dataFields(card).map(makeField);
      ui.fields.replaceChildren(...fields.map(field => field.row));
      ui.fields.hidden = true;
      ui.dataOption.hidden = !fields.length;
      ui.link.focus();
    }

    // Looks up the song of the link once and shows its name, so a wrong link is noticed before saving.
    function lookUpLink() {
      const id = parseTrack(ui.link.value.trim());
      if (lookup && lookup.id === id) return lookup.track;
      ui.found.textContent = '';
      if (!id) {
        lookup = null;
        return null;
      }
      const current = { id, track: fetchTrack(id) };
      lookup = current;
      current.track.then(track => {
        if (lookup !== current) return;
        ui.found.textContent = track
          ? t('fix.found', { title: track.name, artists: (track.artists || []).map(artist => artist.name).join(', ') })
          : t('fix.notFound');
      }, () => {
        // Not remembered, so saving or editing the link tries again.
        if (lookup === current) lookup = null;
      });
      return current.track;
    }

    // The changed datapoints as { values: { column: value }, customData }, or null for invalid input.
    function readFields() {
      const values = {};
      let customData = null;
      if (!ui.updateData.checked) return { values, customData };
      fields.forEach(({ input }) => input.removeAttribute('aria-invalid'));
      for (const { id, spec, column, label, input, initial } of fields) {
        const text = input.value.trim();
        if (text === initial.trim()) continue;
        if (!spec) {
          customData ||= window.chronoCardRenderer.readCustomData(card.custom_data);
          customData = text
            ? customData.map(entry => (entry.key === id ? { ...entry, value: text } : entry))
            : customData.filter(entry => entry.key !== id);
        } else if (text && !spec.pattern.test(text)) {
          input.setAttribute('aria-invalid', 'true');
          input.focus();
          say(t('fix.invalidValue', { label, problem: t(spec.problem) }));
          return null;
        } else {
          values[column] = !text ? null : spec.number ? Number(text) : text;
        }
      }
      return { values, customData };
    }

    async function save() {
      const target = card;
      const track = await lookUpLink();
      ui.link.setAttribute('aria-invalid', String(!track));
      if (!track) {
        say(t(parseTrack(ui.link.value.trim()) ? 'fix.notFound' : 'fix.invalidLink'));
        ui.link.focus();
        return;
      }
      const changes = readFields();
      if (!changes) return;
      const spotifyId = parseTrack(ui.link.value.trim());
      const sessionId = sessionIdOf(target.id);
      const row = { ...target, ...changes.values };
      const { data, error } = sessionId
        ? await window.chronoSupabase.rpc('update_card_if_owner', {
            p_id: target.id,
            p_session_id: sessionId,
            p_title: row.title,
            p_artists: row.artists,
            p_card_color: row.card_color,
            p_show_single_artist: row.show_single_artist,
            p_is_black_and_white: row.is_black_and_white,
            p_release_date: row.release_date,
            p_song_length: row.song_length,
            p_shazam_searches: row.shazam_searches,
            p_spotify_streams: row.spotify_streams,
            p_units_sold: row.units_sold,
            p_peak_chart_position: row.peak_chart_position,
            p_song_word_count: row.song_word_count,
            p_estimated_earnings: row.estimated_earnings,
            p_custom_data: changes.customData,
            p_selected_data: null,
            p_spotify_id: spotifyId
          })
        : { data: false, error: null };
      if (error) {
        console.error('Could not fix the card.', error);
        say(t(error.code === UNKNOWN_FUNCTION_CODE ? 'fix.oldDatabase' : 'fix.saveFailed'));
        return;
      }
      if (data !== true) {
        say(t('fix.notOwner'));
        return;
      }
      updateLibrary(target.id, spotifyId, changes.values, changes.customData);
      if (card === target) onFixed(target.id);
    }

    ui.link.addEventListener('input', () => {
      ui.link.removeAttribute('aria-invalid');
      say();
      void lookUpLink();
    });
    ui.updateData.addEventListener('change', () => { ui.fields.hidden = !ui.updateData.checked; });
    role('fix-back').addEventListener('click', event => {
      event.preventDefault();
      const closed = card;
      card = null;
      onClose(closed);
    });
    ui.form.addEventListener('submit', async event => {
      event.preventDefault();
      if (ui.save.disabled) return;
      ui.save.disabled = true;
      say(t('fix.saving'));
      try {
        await save();
      } catch (error) {
        console.error('Could not fix the card.', error);
        say(describeError(error));
      } finally {
        ui.save.disabled = false;
      }
    });

    return { open, canFix: cardId => Boolean(sessionIdOf(cardId)) };
  }

  window.chronoFixCard = { create };
})();
