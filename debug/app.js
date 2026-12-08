"use strict";

const role = name => document.querySelector(`[data-role="${name}"]`);
let songs = [];
let showMonth = false;

function displayDate(date) {
  if (showMonth || !date.includes('/')) return date;
  return date.split('/')[1];
}

function cloneTemplate(name, song) {
  const fragment = role(name).content.cloneNode(true);
  const fields = fragment.querySelectorAll('[data-field]');
  fields.forEach(field => {
    const value = field.dataset.field === 'index'
      ? String(song.index)
      : field.dataset.field === 'date'
        ? displayDate(song.current_release_date)
        : song[field.dataset.field];
    field.textContent = value;
  });
  if (name === 'card-template') {
    fragment.querySelector('[data-role="preview-card"]').dataset.songColor = String((song.index - 1) % 5);
  }
  return fragment;
}

function render() {
  const query = role('song-search').value.trim().toLocaleLowerCase();
  const visible = songs.filter(song =>
    `${song.title} ${song.artist}`.toLocaleLowerCase().includes(query));
  role('song-count').textContent = `(${visible.length} of ${songs.length})`;
  role('song-list').replaceChildren(...visible.map(song => cloneTemplate('song-template', song)));
  role('cards').replaceChildren(...visible.map(song => cloneTemplate('card-template', song)));
}

async function init() {
  role('song-search').addEventListener('input', render);
  role('date-mode').addEventListener('click', event => {
    showMonth = !showMonth;
    event.currentTarget.textContent = showMonth ? 'Show year' : 'Show month';
    event.currentTarget.setAttribute('aria-pressed', String(showMonth));
    render();
  });

  try {
    const response = await fetch('songs.json');
    if (!response.ok) throw new Error(`Could not load local sample data (${response.status}).`);
    const data = await response.json();
    if (!Array.isArray(data) || data.some(song =>
      !Number.isInteger(song.index) ||
      typeof song.title !== 'string' ||
      typeof song.artist !== 'string' ||
      typeof song.current_release_date !== 'string')) {
      throw new Error('Local sample data has an invalid format.');
    }
    songs = data;
    role('status').textContent = '';
    render();
  } catch (error) {
    console.error(error);
    role('status').textContent = `Error: ${error.message}`;
  }
}

init();
