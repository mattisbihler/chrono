// The turnable previews in Card design: a song card and, when turned on, the cover card.

import { pixelsForMillimeters } from '../js/card-renderer.js';
import { role } from '../js/dom.js';
import { t } from '../js/i18n.js';
import { COVER, createCardPainter, loadCardIcons, printGrid } from './card-drawing.js';
import { sayAt } from './messages.js';
import { selectedSongs, state } from './state.js';

const KEYBOARD_STEP_DEGREES = 30;
const DRAG_DEGREES_PER_WIDTH = 200;

let renderId = 0;
let frameRequest = 0;

function makeFace(side, label, draw) {
  const size = pixelsForMillimeters(printGrid().cardSize);
  const canvas = document.createElement('canvas');
  canvas.className = `card-preview-face card-preview-${side}`;
  canvas.width = size;
  canvas.height = size;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  draw(canvas.getContext('2d', { alpha: false }), size);
  return canvas;
}

async function renderCardPreviews() {
  const currentRender = ++renderId;
  const song = selectedSongs()[0] ?? state.songs[0];
  const { coverCard } = state.settings;
  role('cover-preview').hidden = !coverCard;
  try {
    await loadCardIcons(t('common.materialSymbols'));
    if (currentRender !== renderId) return;
    const painter = createCardPainter();
    const { title, artist } = song;
    const playlist = state.playlist.name;
    const makeFaces = (card, frontLabel, backLabel) => [
      makeFace('front', frontLabel, (context, size) => painter.front(context, card, 0, 0, size)),
      makeFace('back', backLabel, (context, size) => painter.back(context, card, 0, 0, size))
    ];
    role('card-preview-scene').replaceChildren(
      ...makeFaces(song, t('create.previewFront', { playlist, title, artist }), t('create.previewBack', { title, artist }))
    );
    role('cover-preview-scene').replaceChildren(
      ...(coverCard ? makeFaces(COVER, t('create.coverFront', { playlist }), t('create.coverBack')) : [])
    );
    sayAt('card-preview-status', '');
  } catch (error) {
    if (currentRender !== renderId) return;
    console.error('Could not render the card preview.', error);
    sayAt('card-preview-status', t('common.error', { message: error.message }));
  }
}

// Redraws the previews once per frame at most, because they change while the user types,
// and only while Card design is open. Opening it draws them again.
export function scheduleCardPreview() {
  frameRequest ||= requestAnimationFrame(() => {
    frameRequest = 0;
    if (state.songs.length && role('card-preview').closest('details').open) renderCardPreviews();
  });
}

// Drag horizontally or hold an arrow key to turn the card; release to return to the front.
function makeTurnable(preview, scene) {
  let pointerId = null;
  let startX = 0;
  let keyboardAngle = 0;
  const setAngle = angle => scene.style.setProperty('--preview-angle', `${angle}deg`);
  const returnToFront = () => {
    pointerId = null;
    keyboardAngle = 0;
    preview.classList.remove('is-dragging');
    setAngle(0);
  };
  const isArrowKey = event => event.key === 'ArrowLeft' || event.key === 'ArrowRight';

  preview.addEventListener('pointerdown', event => {
    if (pointerId !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    preview.classList.add('is-dragging');
    preview.setPointerCapture(pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (event.pointerId === pointerId) setAngle((event.clientX - startX) * DRAG_DEGREES_PER_WIDTH / preview.clientWidth);
  });
  ['pointerup', 'pointercancel'].forEach(type => preview.addEventListener(type, event => {
    if (event.pointerId === pointerId) returnToFront();
  }));
  preview.addEventListener('keydown', event => {
    if (!isArrowKey(event)) return;
    event.preventDefault();
    preview.classList.add('is-dragging');
    keyboardAngle += event.key === 'ArrowRight' ? KEYBOARD_STEP_DEGREES : -KEYBOARD_STEP_DEGREES;
    setAngle(keyboardAngle);
  });
  preview.addEventListener('keyup', event => {
    if (isArrowKey(event)) returnToFront();
  });
  preview.addEventListener('blur', returnToFront);
}

export function initCardPreviews() {
  makeTurnable(role('card-preview'), role('card-preview-scene'));
  makeTurnable(role('cover-preview'), role('cover-preview-scene'));
  role('card-preview').closest('details').addEventListener('toggle', scheduleCardPreview);
}
