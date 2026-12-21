// The "Fix card" form for cards whose song Spotify no longer has: takes the link of the right song and,
// if wanted, new values for the datapoints the card shows.
// The database only accepts changes with the edit secret of the playlist, which is kept in the browser
// that created it, so the form is only offered there.

import { isOldSchemaError } from '../js/cards-api.js';
import { CUSTOM_DATA_LIMITS, readCustomData, rowValue, setFieldValue, shownFields } from '../js/card-fields.js';
import { role } from '../js/dom.js';
import { spotifyTrackId } from '../js/format.js';
import { t } from '../js/i18n.js';
import { findSavedCard, updateSavedCard } from '../js/library.js';

const labelOf = field => (field.custom ? field.name : t(field.statLabelKey));

export const canFixCard = cardId => Boolean(findSavedCard(cardId)?.sessionId);

// findTrack(trackId): the Spotify track, or null when Spotify does not have it. describeError(error): text
// for a failed request. onFixed(cardId): the card was saved. onClose(): Back was pressed.
export function createFixCard({ cardsApi, findTrack, describeError, onFixed, onClose }) {
  const form = role('fix-form');
  const link = role('fix-link');
  const found = role('fix-found');
  const updateData = role('fix-update-data');
  const fieldList = role('fix-fields');
  const saveButton = role('fix-save');
  const status = role('fix-status');

  let card = null;
  // The inputs of the datapoints: [{ field, input, initial }].
  let inputs = [];
  // The last link that was looked up, as { id, track }. track is a promise.
  let lookup = null;

  function makeInput(field) {
    const row = document.createElement('label');
    row.className = 'fix-field';
    const name = document.createElement('span');
    name.textContent = labelOf(field);
    const input = document.createElement('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.inputMode = field.inputMode;
    if (field.inputMode === 'text' && field.placeholderKey) input.placeholder = t(field.placeholderKey);
    if (field.custom) input.maxLength = CUSTOM_DATA_LIMITS.value;
    input.value = field.toText(rowValue(card, field));
    row.append(name, input);
    fieldList.append(row);
    return { field, input, initial: input.value };
  }

  function open(brokenCard) {
    card = brokenCard;
    lookup = null;
    form.reset();
    role('fix-card-name').textContent = `${card.title} – ${card.artists.join(', ')}`;
    found.textContent = '';
    status.textContent = '';
    link.removeAttribute('aria-invalid');
    fieldList.replaceChildren();
    fieldList.hidden = true;
    inputs = shownFields(card).map(makeInput);
    role('fix-data-option').hidden = !inputs.length;
    link.focus();
  }

  // Shows the song of the link while typing, so that a wrong link is noticed before saving.
  function lookUpLink() {
    const id = spotifyTrackId(link.value);
    if (lookup?.id === id) return lookup.track;
    found.textContent = '';
    const current = { id, track: id ? findTrack(id) : Promise.resolve(null) };
    lookup = current;
    current.track.then(track => {
      if (lookup !== current || !id) return;
      found.textContent = track
        ? t('fix.found', { title: track.name, artists: (track.artists ?? []).map(({ name }) => name).join(', ') })
        : t('fix.notFound');
    }, () => {
      // Forgotten, so that saving or editing the link tries again.
      if (lookup === current) lookup = null;
    });
    return current.track;
  }

  function refuse(input, text) {
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    status.textContent = text;
  }

  // The changed datapoints as [{ field, value }], or null after showing what is invalid.
  function readChanges() {
    if (!updateData.checked) return [];
    inputs.forEach(({ input }) => input.removeAttribute('aria-invalid'));
    const changes = [];
    for (const { field, input, initial } of inputs) {
      if (input.value.trim() === initial.trim()) continue;
      const value = field.parse(input.value);
      if (value === undefined) {
        refuse(input, t('fix.invalidValue', { label: labelOf(field), problem: t(field.problemKey) }));
        return null;
      }
      changes.push({ field, value });
    }
    return changes;
  }

  // The full row, because the database erases what is missing. Null keeps the custom datapoints and the selection.
  function changedRow(changes) {
    const row = { ...card, custom_data: null, selected_data: null };
    let customData = readCustomData(card.custom_data);
    changes.forEach(({ field, value }) => {
      if (!field.custom) {
        row[field.column] = field.toColumn(value);
        return;
      }
      customData = customData.map(entry => (entry.key === field.id ? { ...entry, value } : entry)).filter(entry => entry.value);
      row.custom_data = customData;
    });
    return row;
  }

  // Keeps the saved playlist in step, or its next edit on the create page would bring the old values back.
  function updatePlaylist(cardId, spotifyId, changes) {
    try {
      updateSavedCard(cardId, song => {
        song.spotifyId = spotifyId;
        song.isrc = ''; // belongs to the old song
        changes.forEach(({ field, value }) => setFieldValue(song, field, value));
      });
    } catch (error) {
      console.error('Could not update the saved playlist.', error);
    }
  }

  async function save() {
    const target = card;
    const spotifyId = spotifyTrackId(link.value);
    const track = await lookUpLink();
    if (card !== target) return;
    if (!track) {
      refuse(link, t(spotifyId ? 'fix.notFound' : 'fix.invalidLink'));
      return;
    }
    const changes = readChanges();
    if (!changes) return;
    const sessionId = findSavedCard(target.id)?.sessionId;
    try {
      if (!sessionId || !await cardsApi.updateCard(changedRow(changes), sessionId, spotifyId)) {
        status.textContent = t('fix.notOwner');
        return;
      }
    } catch (error) {
      console.error('Could not fix the card.', error);
      status.textContent = t(isOldSchemaError(error) ? 'fix.oldDatabase' : 'fix.saveFailed');
      return;
    }
    updatePlaylist(target.id, spotifyId, changes);
    if (card === target) onFixed(target.id);
  }

  link.addEventListener('input', () => {
    link.removeAttribute('aria-invalid');
    status.textContent = '';
    void lookUpLink();
  });
  updateData.addEventListener('change', () => { fieldList.hidden = !updateData.checked; });
  role('fix-back').addEventListener('click', event => {
    event.preventDefault();
    card = null;
    onClose();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (saveButton.disabled) return;
    saveButton.disabled = true;
    status.textContent = t('fix.saving');
    try {
      await save();
    } catch (error) {
      console.error('Could not look up the song.', error);
      status.textContent = describeError(error);
    } finally {
      saveButton.disabled = false;
    }
  });

  return { open };
}
