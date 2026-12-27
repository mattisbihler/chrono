// The card on the play page. Its back is the back of the printed card with the playing indicator instead
// of the QR code, its front is drawn like on the create page.

import { MAX_CARD_DATA, cardColors, rowValue, shownFields } from '../js/card-fields.js';
import { drawBackBase, drawFront, pixelsForMillimeters, readPalette } from '../js/card-renderer.js';
import { $, role } from '../js/dom.js';
import { setLabel, t } from '../js/i18n.js';

const CARD_SIZE_MM = 52.5;
const MIN_PIXEL_RATIO = 2; // keeps small text smooth on 1x screens
const ICON_FONT = '300 16px "Material Symbols Sharp"';

// What a card shows below the divider: [{ id, label, icon, value, raw }]. value is the text on the card.
// Only cards of a game can show months.
export function cardStats(card) {
  return shownFields(card).map(field => {
    const raw = rowValue(card, field);
    return {
      id: field.id,
      icon: field.icon,
      label: field.custom ? field.name : t(field.statLabelKey),
      value: field.format(raw, !card.show_month),
      raw
    };
  }).filter(({ value }) => value).slice(0, MAX_CARD_DATA);
}

function frontContent(card, entries) {
  const palette = readPalette();
  const monochrome = Boolean(card.is_black_and_white);
  return {
    x: 0,
    y: 0,
    song: { title: card.title },
    artist: card.show_single_artist ? card.artists[0] ?? '' : card.artists.join(', '),
    playlistName: card.playlist ?? '',
    entries,
    palette,
    iconColor: palette.iconColor,
    colors: cardColors(card.card_color, monochrome, palette),
    monochrome
  };
}

function resize(canvas, size) {
  canvas.width = size;
  canvas.height = size;
  return size;
}

// Draws a front with a single value, for the timelines of a game. cssSize: shown width in pixels.
export function drawSmallFront(canvas, card, entryId, cssSize) {
  const size = resize(canvas, Math.round(cssSize * Math.max(window.devicePixelRatio, MIN_PIXEL_RATIO)));
  const entries = cardStats(card).filter(({ id }) => id === entryId);
  drawFront(canvas.getContext('2d'), { ...frontContent(card, entries), size });
}

// onFlip(): the card was turned. onSeek(share): the marker on the divider was moved there, 0 to 1.
export function createCardView({ onFlip, onSeek }) {
  const cardElement = role('play-card');
  const backFace = role('play-card-back');
  const frontFace = role('play-card-front');
  const frontCanvas = role('play-card-front-render');
  const backCanvas = role('play-card-back-render');
  const slider = role('play-card-seek');

  let shownCard = null;
  let front = null;
  let progress = 0;
  let hasIconFont = false;

  // progress: position of the marker on the divider, 0 to 1. Only cards with values have it.
  function drawProgress(position) {
    progress = position;
    if (!front) return;
    // Without the font, the canvas would show the names of the icons as text.
    const entries = hasIconFont ? front.entries : front.entries.map(entry => ({ ...entry, icon: '' }));
    const divider = drawFront(frontCanvas.getContext('2d'), { ...front, entries, markerPosition: progress });
    slider.hidden = !divider;
    if (!divider) return;
    slider.value = String(progress);
    // The slider lies on the divider.
    cardElement.style.setProperty('--seek-x', `${divider.x * 100}%`);
    cardElement.style.setProperty('--seek-y', `${divider.y * 100}%`);
  }

  function drawBack() {
    const size = resize(backCanvas, pixelsForMillimeters(CARD_SIZE_MM));
    drawBackBase(backCanvas.getContext('2d'), { x: 0, y: 0, size, palette: readPalette() });
  }

  // The song must not wait for the font server, so the icons are added when they are there.
  async function loadIconFont(entries) {
    if (hasIconFont || !entries.length) return;
    try {
      const fonts = await document.fonts.load(ICON_FONT, entries.map(({ icon }) => icon).join(' '));
      hasIconFont = fonts.length > 0;
    } catch (error) {
      console.warn('Could not load the icons of the card.', error);
    }
    if (hasIconFont) drawProgress(progress);
  }

  // card: { title, artists, playlist, show_single_artist, is_black_and_white, card_color, ...datapoints }
  function render(card) {
    const entries = cardStats(card);
    shownCard = card;
    isSeeking = false;
    front = { ...frontContent(card, entries), size: resize(frontCanvas, pixelsForMillimeters(CARD_SIZE_MM)) };
    labelFront();
    drawProgress(0);
    drawBack();
    void loadIconFont(entries);
  }

  // Empties the front until the song is known. The back does not depend on it.
  function clear() {
    shownCard = null;
    front = null;
    slider.hidden = true;
    frontCanvas.getContext('2d').clearRect(0, 0, frontCanvas.width, frontCanvas.height);
    frontCanvas.setAttribute('aria-label', t('play.cardFront'));
    drawBack();
  }

  function labelFront() {
    if (!shownCard) return;
    frontCanvas.setAttribute('aria-label', t('play.cardFrontNamed', {
      playlist: shownCard.playlist,
      title: shownCard.title,
      artists: shownCard.artists.join(', '),
      stats: cardStats(shownCard).map(({ label, value }) => `${label}: ${value}`).join(', ')
    }));
  }
  window.addEventListener('chrono:languagechange', labelFront);

  // While the marker is held, it follows the finger and not the song.
  let isSeeking = false;
  slider.addEventListener('input', () => {
    isSeeking = true;
    drawProgress(Number(slider.value));
  });
  slider.addEventListener('change', () => {
    isSeeking = false;
    onSeek(Number(slider.value));
  });

  const isFlipped = () => cardElement.classList.contains('is-flipped');

  function setFlipped(flipped) {
    cardElement.classList.toggle('is-flipped', flipped);
    backFace.setAttribute('aria-hidden', String(flipped));
    frontFace.setAttribute('aria-hidden', String(!flipped));
    frontFace.inert = !flipped;
    const button = $('btn-flip');
    button.setAttribute('aria-pressed', String(flipped));
    setLabel(button, flipped ? 'play.turnBack' : 'play.turnOver');
    onFlip();
  }

  const showProgress = position => { if (!isSeeking) drawProgress(position); };

  return { render, clear, drawProgress: showProgress, setFlipped, isFlipped, hasMarker: () => Boolean(front?.entries.length) };
}
