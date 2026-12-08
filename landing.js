"use strict";

const musicLines = document.querySelector('[data-role="music-lines"]');
const wordmark = document.querySelector('[data-role="landing-wordmark"]');
const actions = document.querySelector('.landing-actions');

async function loadArtists() {
  const response = await fetch('assets/artists.json');
  if (!response.ok) {
    throw new Error(`Artist list request failed: ${response.status}`);
  }

  const artists = await response.json();
  if (!Array.isArray(artists) || artists.some(artist => typeof artist !== 'string' || !artist.trim())) {
    throw new Error('Artist list must be an array of non-empty names.');
  }

  return artists.map(artist => artist.trim());
}

function renderMusicLines(artists) {
  musicLines.replaceChildren();
  if (artists.length === 0) return;

  const sampleTrack = document.createElement('div');
  sampleTrack.className = 'music-line-track music-line-track-small';
  musicLines.append(sampleTrack);
  const style = getComputedStyle(sampleTrack);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas text measurement is unavailable.');
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  sampleTrack.remove();

  const phrase = artists.join('   ▪   ');
  let repetitions = 1;
  while (context.measureText(`${phrase}   ▪   `.repeat(repetitions)).width < window.innerWidth * 1.25) {
    repetitions += 1;
  }
  const track = document.createElement('div');
  track.className = 'music-line-track music-line-track-small';
  track.textContent = `${phrase}   ▪   `.repeat(repetitions);
  musicLines.append(track);

  if (!wordmark || !actions) throw new Error('Landing wordmark or actions could not be found.');

  let wordmarkRepetitions = 1;
  const wordmarkStyle = getComputedStyle(wordmark);
  context.font = `${wordmarkStyle.fontWeight} ${wordmarkStyle.fontSize} ${wordmarkStyle.fontFamily}`;
  const makeWordmark = () => Array(wordmarkRepetitions * 2 + 1).fill('CHRONO').join('   ▪   ');
  while (context.measureText(makeWordmark()).width < window.innerWidth * 1.25) {
    wordmarkRepetitions += 1;
  }
  wordmark.firstElementChild.textContent = makeWordmark();

  actions.querySelectorAll('[data-role="landing-action"]').forEach(action => {
    const label = action.getAttribute('aria-label');
    const actionStyle = getComputedStyle(action);
    context.font = `${actionStyle.fontWeight} ${actionStyle.fontSize} ${actionStyle.fontFamily}`;
    let repetitions = 1;
    const makeActionLine = () => Array(repetitions * 2 + 1).fill(label).join('   ▪   ');
    while (context.measureText(makeActionLine()).width < window.innerWidth * 1.25) {
      repetitions += 1;
    }

    action.replaceChildren();
    for (let index = 0; index < repetitions * 2 + 1; index += 1) {
      if (index > 0) {
        const separator = document.createElement('span');
        separator.className = 'landing-action-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.textContent = '   ▪   ';
        action.append(separator);
      }

      const word = document.createElement('span');
      word.className = index === repetitions
        ? 'landing-action-word landing-action-word-center'
        : 'landing-action-word';
      word.setAttribute('aria-hidden', 'true');
      word.textContent = label;
      action.append(word);
    }
  });
}

async function init() {
  if (!musicLines) throw new Error('Landing music-lines container was not found.');

  const artists = await loadArtists();
  renderMusicLines(artists);

  let resizeTimer;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => renderMusicLines(artists), 150);
  });
}

init().catch(error => console.error('Unable to render landing artist names.', error));
