// One team's timeline in a game without printed cards: a strip of placed cards that is moved sideways
// by dragging, with the buttons at its ends, the mouse wheel or the arrow keys. The gap in its middle is
// where the new card goes. Cards near the middle grow, like in a dock.
// The strip never scrolls on its own, so it moves at the same calm speed in every browser.

import { delay, role } from '../js/dom.js';
import { t } from '../js/i18n.js';

const MAX_SCALE = 1.75;
// Cards closer to the middle than this grow.
const GROW_RADIUS = 180;
// Extra space on each side of the middle gap.
const GAP = 12;
// How far the strip follows a finger (1 = exactly). Below 1, positions are easier to hit.
const TOUCH_SPEED = 0.7;
// After a flick, the strip moves on as far as it would in this time.
const FLICK_MS = 120;
const GLIDE_MS = 250;
// Time the cards take to move aside for a new one.
const SPREAD_MS = 350;
// The wheel moves one position per this many pixels, and not faster than the interval.
const WHEEL_STEP = 80;
const WHEEL_LINE = 40;
const WHEEL_INTERVAL_MS = 90;
const VIBRATE_MS = 8;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const growth = x => (Math.abs(x) < GROW_RADIUS ? (Math.cos(Math.PI * x / GROW_RADIUS) + 1) / 2 : 0);

// How far a card x pixels from the middle moves outwards, so the grown cards do not overlap.
function shift(x, halfPitch, gap) {
  const inside = Math.min(Math.abs(x), GROW_RADIUS);
  const grown = (inside + GROW_RADIUS / Math.PI * Math.sin(Math.PI * inside / GROW_RADIUS)) / 2;
  return Math.sign(x) * ((MAX_SCALE - 1) * grown + gap * Math.min(1, Math.abs(x) / halfPitch));
}

// element: a clone of the timeline template. draw(canvas, card, cssSize) draws a card front.
// describe(card) returns its text for screen readers. angle: how far the timeline is turned, in degrees.
export function createTimeline({ element, draw, describe }) {
  const part = name => role(name, element);
  const track = part('timeline-track');
  const previousButton = part('timeline-previous');
  const nextButton = part('timeline-next');

  let cards = [];
  let cardElements = [];
  let slotElements = [];
  let slot = 0;
  let open = false;
  // Frozen between Confirm and Continue, without looking different.
  let locked = false;
  let angle = 0;
  let frame = null;
  let glideFrame = null;
  let dragging = false;
  let wheelDistance = 0;
  let wheelMovedAt = 0;

  const middleOf = item => item.offsetLeft + item.offsetWidth / 2;
  const scrollFor = item => middleOf(item) - track.clientWidth / 2;

  function layout() {
    frame = null;
    if (!track.clientWidth || !slotElements.length) return;
    const middle = track.scrollLeft + track.clientWidth / 2;
    const pitch = slotElements[1].offsetLeft - slotElements[0].offsetLeft;
    cardElements.forEach(card => {
      const x = middleOf(card) - middle;
      card.style.setProperty('--timeline-shift', `${shift(x, pitch / 2, open ? GAP : 0)}px`);
      card.style.setProperty('--timeline-scale', String(1 + (MAX_SCALE - 1) * growth(x)));
    });
  }

  const scheduleLayout = () => { frame ??= requestAnimationFrame(layout); };

  function showSlot() {
    previousButton.disabled = !open || slot === 0;
    nextButton.disabled = !open || slot === cards.length;
    track.setAttribute('aria-valuenow', String(slot));
    track.setAttribute('aria-valuetext', positionText());
  }

  // "Before 1984", "Between 1984 and 1991" or "After 1991".
  function positionText() {
    const before = cards[slot - 1]?.value;
    const after = cards[slot]?.value;
    if (before === undefined) return t('game.positionBefore', { after });
    if (after === undefined) return t('game.positionAfter', { before });
    return t('game.positionBetween', { before, after });
  }

  // The position in the middle when the strip is scrolled to left.
  function slotAt(left) {
    const middle = left + track.clientWidth / 2;
    return cardElements.filter(card => middleOf(card) < middle).length;
  }

  // Chooses a position, with a short vibration on phones that support it.
  function choose(next) {
    if (!open || next === slot) return;
    slot = next;
    showSlot();
    navigator.vibrate?.(VIBRATE_MS);
  }

  function stopGlide() {
    if (glideFrame !== null) cancelAnimationFrame(glideFrame);
    glideFrame = null;
  }

  function glideTo(left) {
    stopGlide();
    if (reducedMotion.matches) {
      track.scrollLeft = left;
      return;
    }
    const from = track.scrollLeft;
    const startedAt = performance.now();
    const step = now => {
      const done = Math.min(1, Math.max(0, now - startedAt) / GLIDE_MS);
      track.scrollLeft = from + (left - from) * (1 - (1 - done) ** 3);
      glideFrame = done < 1 ? requestAnimationFrame(step) : null;
    };
    glideFrame = requestAnimationFrame(step);
  }

  // The position counts right away, even while the strip still moves there.
  function moveTo(next) {
    const target = Math.max(0, Math.min(cards.length, next));
    choose(target);
    glideTo(scrollFor(slotElements[target]));
  }

  // Moves by one or more positions, when a card can be placed here.
  function step(by) {
    if (open && !dragging) moveTo(slot + by);
  }

  // cards: [{ card, value }] in timeline order. isOpen: a card can be placed here now.
  // placed: index of the card that was just placed; it is shown in the middle and marked.
  // arriving: that card is still on its way, so only its gap is shown until land().
  // glide: move to the position from where the strip is now, instead of jumping there.
  function render(nextCards, { isOpen, startSlot = 0, placed = null, arriving = false, glide = false }) {
    const previousLeft = track.scrollLeft;
    cards = nextCards;
    open = isOpen;
    locked = false;
    element.classList.toggle('is-open', open);
    element.classList.toggle('is-placing', placed !== null);
    element.classList.toggle('is-arriving', arriving);
    track.tabIndex = open ? 0 : -1;
    track.setAttribute('aria-valuemax', String(cards.length));
    const addSlot = () => {
      const item = document.createElement('span');
      item.className = 'timeline-slot';
      return item;
    };
    slotElements = [addSlot()];
    cardElements = cards.map(({ card }, index) => {
      const canvas = document.createElement('canvas');
      canvas.className = 'timeline-card';
      canvas.classList.toggle('is-new', index === placed);
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', describe(card));
      slotElements.push(addSlot());
      return canvas;
    });
    track.replaceChildren(slotElements[0], ...cardElements.flatMap((card, index) => [card, slotElements[index + 1]]));
    slot = Math.max(0, Math.min(cards.length, startSlot));
    redraw();
    showSlot();
    if (!glide || placed !== null || !track.clientWidth) {
      settle(placed);
      return;
    }
    track.scrollLeft = previousLeft;
    layout();
    glideTo(scrollFor(slotElements[slot]));
  }

  const isPlacedCard = card => card.classList.contains('is-new');

  // Sways the cards, to show that the strip can be dragged.
  function hint() {
    element.classList.add('is-hinting');
  }
  const endHint = () => element.classList.remove('is-hinting');

  function lock() {
    stopGlide();
    open = false;
    locked = true;
  }

  // Where each card is drawn now: its distance from the left edge of the strip and its size.
  const drawnCards = () => cardElements.map(card => ({
    x: middleOf(card) - track.scrollLeft + parseFloat(card.style.getPropertyValue('--timeline-shift') || 0),
    scale: card.style.getPropertyValue('--timeline-scale') || '1'
  }));

  // Draws the timeline with the new card at index placed, still hidden. The other cards move aside for it.
  async function insert(nextCards, options) {
    const before = drawnCards();
    render(nextCards, options);
    if (reducedMotion.matches || !track.clientWidth) return;
    const moves = before.map(({ x, scale }, index) => {
      const card = cardElements[index < options.placed ? index : index + 1];
      const from = x - (middleOf(card) - track.scrollLeft);
      const to = card.style.getPropertyValue('--timeline-shift') || '0px';
      return card.animate([
        { transform: `translateX(${from}px) scale(${scale})` },
        { transform: `translateX(${to}) scale(${card.style.getPropertyValue('--timeline-scale') || 1})` }
      ], { duration: SPREAD_MS, easing: 'ease-in-out' }).finished.catch(() => {});
    });
    // Browsers pause animations of pages in the background, so do not wait for them forever.
    await Promise.race([Promise.all(moves), delay(2 * SPREAD_MS)]);
  }

  // The place of the card that was just placed: its middle on the screen and its width, or null.
  function placedPosition() {
    const box = cardElements.find(isPlacedCard)?.getBoundingClientRect();
    if (!box?.width) return null;
    return { x: box.left + box.width / 2, y: box.top + box.height / 2, size: cardSize() * MAX_SCALE };
  }

  const cardSize = () => parseFloat(getComputedStyle(element).getPropertyValue('--timeline-card-size'));
  const redraw = () => cards.forEach(({ card }, index) => draw(cardElements[index], card, cardSize() * MAX_SCALE));

  // Scrolls to the current position without animation, for example after the size changed.
  function settle(placed = cardElements.findIndex(isPlacedCard)) {
    if (!track.clientWidth || !slotElements.length) return;
    stopGlide();
    const target = placed !== null && placed >= 0 ? cardElements[placed] : slotElements[slot];
    track.scrollLeft = scrollFor(target);
    layout();
  }

  // The strip can be dragged with a finger or the mouse.
  function startDrag(event) {
    if (dragging || locked || event.button !== 0 || element.classList.contains('is-placing')) return;
    const radians = angle * Math.PI / 180;
    const along = pointer => pointer.clientX * Math.cos(radians) + pointer.clientY * Math.sin(radians);
    const speed = event.pointerType === 'mouse' ? 1 : TOUCH_SPEED;
    const { pointerId } = event;
    let last = { x: along(event), time: event.timeStamp };
    let velocity = 0;
    let moved = false;
    // Kept apart from scrollLeft, which some browsers round.
    let left = track.scrollLeft;
    dragging = true;
    stopGlide();
    const move = pointer => {
      if (pointer.pointerId !== pointerId) return;
      const x = along(pointer);
      const distance = (last.x - x) * speed;
      velocity = (velocity + distance / Math.max(1, pointer.timeStamp - last.time)) / 2;
      last = { x, time: pointer.timeStamp };
      left = Math.max(0, Math.min(track.scrollWidth - track.clientWidth, left + distance));
      moved = true;
      track.classList.add('is-dragging');
      track.scrollLeft = left;
      choose(slotAt(left));
    };
    const end = pointer => {
      if (pointer.pointerId !== pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      dragging = false;
      track.classList.remove('is-dragging');
      // The position was confirmed, or the timeline drawn anew, meanwhile.
      if (locked || element.classList.contains('is-placing')) return;
      // Holding still before letting go is not a flick.
      const flick = moved && pointer.timeStamp - last.time < FLICK_MS ? velocity * FLICK_MS : 0;
      moveTo(slotAt(left + flick));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }

  function handleWheel(event) {
    if (!open || event.ctrlKey) return;
    event.preventDefault();
    const delta = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) *
      (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : WHEEL_LINE);
    if (event.timeStamp - wheelMovedAt < WHEEL_INTERVAL_MS) return;
    if (Math.sign(delta) !== Math.sign(wheelDistance)) wheelDistance = 0;
    wheelDistance += delta;
    if (Math.abs(wheelDistance) < WHEEL_STEP) return;
    step(Math.sign(wheelDistance));
    wheelDistance = 0;
    wheelMovedAt = event.timeStamp;
  }

  function handleKey(event) {
    const targets = { Home: 0, End: cards.length };
    if (!open || !(event.key in targets)) return;
    event.preventDefault();
    moveTo(targets[event.key]);
  }

  track.addEventListener('scroll', scheduleLayout, { passive: true });
  track.addEventListener('pointerdown', startDrag);
  track.addEventListener('pointerdown', endHint);
  track.addEventListener('animationend', endHint);
  track.addEventListener('wheel', handleWheel, { passive: false });
  track.addEventListener('keydown', handleKey);
  previousButton.addEventListener('click', () => step(-1));
  nextButton.addEventListener('click', () => step(1));
  const observer = new ResizeObserver(() => settle());
  observer.observe(track);

  return {
    element,
    render,
    insert,
    lock,
    hint,
    step,
    slot: () => slot,
    placedPosition,
    land: () => element.classList.remove('is-arriving'),
    setAngle: value => { angle = value; },
    setLabel(name, count) {
      part('timeline-name').textContent = name;
      part('timeline-count').textContent = count;
      element.setAttribute('aria-label', t('game.timelineOf', { name }));
    },
    destroy() {
      observer.disconnect();
      stopGlide();
      if (frame !== null) cancelAnimationFrame(frame);
      element.remove();
    }
  };
}
