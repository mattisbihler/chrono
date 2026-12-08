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
  const fontSize = parseFloat(style.fontSize);
  const lineHeight = parseFloat(style.lineHeight);
  const rowGap = parseFloat(getComputedStyle(musicLines).rowGap);
  const rowHeight = (lineHeight < 10 ? fontSize * lineHeight : lineHeight) + rowGap;
  const wordmarkRow = 3;
  const rowCount = Math.max(Math.ceil(window.innerHeight / rowHeight) + 1, wordmarkRow + 7);
  const minimumDuration = parseFloat(style.getPropertyValue('--music-line-duration-min'));
  const maximumDuration = parseFloat(style.getPropertyValue('--music-line-duration-max'));
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas text measurement is unavailable.');
  context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  sampleTrack.remove();

  for (let index = 0; index < rowCount; index += 1) {
    const orderedArtists = artists.slice(index % artists.length).concat(artists.slice(0, index % artists.length));
    const phrase = orderedArtists.join('   ·   ');
    let repetitions = 1;
    while (context.measureText(`${phrase}   ·   `.repeat(repetitions)).width < window.innerWidth * 1.25) {
      repetitions += 1;
    }

    const text = `${phrase}   ·   `.repeat(repetitions);
    const track = document.createElement('div');
    const firstCopy = document.createElement('span');
    const secondCopy = document.createElement('span');
    const duration = minimumDuration + Math.random() * (maximumDuration - minimumDuration);

    track.className = index % 2 === 0
      ? 'music-line-track music-line-track-small'
      : 'music-line-track music-line-track-large';
    if (index === wordmarkRow) {
      track.classList.add('music-line-track-logo-slot');
      track.dataset.role = 'logo-slot';
    }
    track.style.setProperty('--music-duration', `${duration}s`);
    track.style.setProperty('--music-direction', Math.random() < 0.5 ? 'normal' : 'reverse');
    firstCopy.textContent = text;
    secondCopy.textContent = text;
    track.append(firstCopy, secondCopy);
    musicLines.append(track);
  }

  const logoSlot = musicLines.querySelector('[data-role="logo-slot"]');
  if (!logoSlot || !wordmark || !actions) throw new Error('Landing wordmark row or actions could not be found.');

  wordmark.classList.toggle('music-line-track-large', logoSlot.classList.contains('music-line-track-large'));
  wordmark.style.setProperty('--logo-top', `${logoSlot.offsetTop}px`);
  const wordmarkStyle = getComputedStyle(wordmark);
  context.font = `${wordmarkStyle.fontWeight} ${wordmarkStyle.fontSize} ${wordmarkStyle.fontFamily}`;
  const tracks = Array.from(musicLines.children);
  const firstActionSlot = tracks[wordmarkRow + 3];
  const secondActionSlot = tracks[wordmarkRow + 5];
  if (!firstActionSlot || !secondActionSlot) throw new Error('Landing action rows could not be positioned.');
  actions.style.setProperty('--actions-top', `${firstActionSlot.offsetTop}px`);
  actions.style.setProperty(
    '--action-row-gap',
    `${secondActionSlot.offsetTop - firstActionSlot.offsetTop - parseFloat(wordmarkStyle.lineHeight)}px`
  );
  actions.style.setProperty('--action-font-size', wordmarkStyle.fontSize);

  let wordmarkRepetitions = 1;
  const makeWordmark = () => Array(wordmarkRepetitions * 2 + 1).fill('CHRONO').join('   ·   ');
  while (context.measureText(makeWordmark()).width < window.innerWidth * 1.25) {
    wordmarkRepetitions += 1;
  }
  wordmark.firstElementChild.textContent = makeWordmark();

  actions.querySelectorAll('[data-role="landing-action"]').forEach(action => {
    const label = action.getAttribute('aria-label');
    let repetitions = 1;
    const makeActionLine = () => Array(repetitions * 2 + 1).fill(label).join('   ·   ');
    while (context.measureText(makeActionLine()).width < window.innerWidth * 1.25) {
      repetitions += 1;
    }

    action.replaceChildren();
    for (let index = 0; index < repetitions * 2 + 1; index += 1) {
      if (index > 0) {
        const separator = document.createElement('span');
        separator.className = 'landing-action-separator';
        separator.setAttribute('aria-hidden', 'true');
        separator.textContent = '   ·   ';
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
