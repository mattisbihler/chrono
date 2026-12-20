// The turnable previews in Card design: a song card and, when turned on, the cover card.

import {
  cardDrawingContext, cardPixelSize, drawCardBack, drawCardFront, drawCoverBack, drawCoverFront, loadCardIconFont
} from './pdf.js';
import { sayAt, state, t } from './state.js';

const KEYBOARD_STEP_DEGREES = 30;
const DRAG_DEGREES_PER_WIDTH = 200;

let renderId = 0;
let frameRequest = 0;

function makeFace(className, size, label) {
  const canvas = document.createElement('canvas');
  canvas.className = `card-preview-face ${className}`;
  canvas.width = size;
  canvas.height = size;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', label);
  return canvas;
}

async function renderCardPreview() {
  const scene = document.querySelector('[data-role="card-preview-scene"]');
  const song = state.songs.find(item => item.selected) || state.songs[0];
  const coverPreview = document.querySelector('[data-role="cover-preview"]');
  const coverScene = document.querySelector('[data-role="cover-preview-scene"]');
  const currentRender = ++renderId;
  coverPreview.hidden = !song || !state.settings.coverCard;
  if (!song) {
    scene.replaceChildren();
    return;
  }
  try {
    await loadCardIconFont();
    if (currentRender !== renderId) return;
    const size = cardPixelSize();
    const drawing = cardDrawingContext();
    const playlistName = state.playlist.name;
    const front = makeFace('card-preview-front', size,
      t('create.previewFront', { playlist: playlistName, title: song.title, artist: song.artist }));
    drawCardFront(front.getContext('2d', { alpha: false }), song, 0, 0, size, drawing);
    const back = makeFace('card-preview-back', size, t('create.previewBack', { title: song.title, artist: song.artist }));
    drawCardBack(back.getContext('2d', { alpha: false }), song, 0, 0, size, drawing);
    scene.replaceChildren(front, back);
    if (coverPreview.hidden) {
      coverScene.replaceChildren();
      return;
    }
    const coverFront = makeFace('card-preview-front', size, t('create.coverFront', { playlist: playlistName }));
    drawCoverFront(coverFront.getContext('2d', { alpha: false }), 0, 0, size, drawing);
    const coverBack = makeFace('card-preview-back', size, t('create.coverBack'));
    drawCoverBack(coverBack.getContext('2d', { alpha: false }), 0, 0, size, drawing);
    coverScene.replaceChildren(coverFront, coverBack);
  } catch (error) {
    console.error('Could not render the card preview.', error);
    sayAt('card-preview-status', t('common.error', { message: error.message }));
  }
}

// Redraws the preview once per frame at most (it is redrawn while typing).
export function scheduleCardPreview() {
  if (frameRequest) return;
  frameRequest = requestAnimationFrame(() => {
    frameRequest = 0;
    renderCardPreview();
  });
}

// Drag horizontally (or hold an arrow key) to turn the card; release to return to the front.
export function initCardPreviewInteraction() {
  ['card-preview', 'cover-preview'].forEach(name => makeTurnable(
    document.querySelector(`[data-role="${name}"]`),
    document.querySelector(`[data-role="${name}-scene"]`)
  ));
}

function makeTurnable(preview, scene) {
  let pointerId = null;
  let pointerStartX = 0;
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
    if (pointerId !== null) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerId = event.pointerId;
    pointerStartX = event.clientX;
    preview.classList.add('is-dragging');
    preview.setPointerCapture(pointerId);
  });
  preview.addEventListener('pointermove', event => {
    if (event.pointerId !== pointerId) return;
    const degreesPerPixel = DRAG_DEGREES_PER_WIDTH / Math.max(preview.clientWidth, 1);
    setAngle((event.clientX - pointerStartX) * degreesPerPixel);
  });
  const endDrag = event => {
    if (event.pointerId === pointerId) returnToFront();
  };
  preview.addEventListener('pointerup', endDrag);
  preview.addEventListener('pointercancel', endDrag);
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
