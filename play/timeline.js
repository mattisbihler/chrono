// One team's timeline in a game without printed cards: a strip of placed cards that is scrolled
// sideways. The gap in its middle is where the new card goes. Cards near the middle grow, like in a dock.
"use strict";

(function () {
  const MAX_SCALE = 1.75;
  // Cards closer to the middle than this grow.
  const GROW_RADIUS = 160;
  // Extra space on each side of the middle gap.
  const GAP = 12;
  const DRAG_SETTLE_MS = 400;
  const { t } = window.chronoI18n;

  const growth = x => (Math.abs(x) < GROW_RADIUS ? (Math.cos(Math.PI * x / GROW_RADIUS) + 1) / 2 : 0);

  // How far a card x pixels from the middle moves outwards, so the grown cards do not overlap.
  function shift(x, halfPitch, gap) {
    const inside = Math.min(Math.abs(x), GROW_RADIUS);
    const grown = (inside + GROW_RADIUS / Math.PI * Math.sin(Math.PI * inside / GROW_RADIUS)) / 2;
    return Math.sign(x) * ((MAX_SCALE - 1) * grown + gap * Math.min(1, Math.abs(x) / halfPitch));
  }

  // element: a clone of the timeline template. draw(canvas, card, cssSize) draws a card front.
  // describe(card) returns its text for screen readers. angle: how far the timeline is turned, in degrees.
  function create({ element, draw, describe }) {
    const part = name => element.querySelector(`[data-role="${name}"]`);
    const track = part('timeline-track');
    const dots = part('timeline-dots');
    const preview = part('timeline-preview');
    const caret = document.createElement('span');
    caret.className = 'timeline-caret';
    caret.setAttribute('aria-hidden', 'true');

    let cards = [];
    let cardElements = [];
    let slotElements = [];
    let slot = 0;
    let open = false;
    let angle = 0;
    let previewIndex = null;
    let frame = null;
    let dragEndTimer = 0;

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

    function placeCaret() {
      caret.hidden = !open;
      dots.insertBefore(caret, dots.querySelectorAll('button')[slot] || null);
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

    function onScroll() {
      if (!track.clientWidth) return;
      scheduleLayout();
      if (!open) return;
      const middle = track.scrollLeft + track.clientWidth / 2;
      const next = cardElements.filter(card => middleOf(card) < middle).length;
      if (next === slot) return;
      slot = next;
      placeCaret();
    }

    function moveTo(next, smooth = true) {
      slot = Math.max(0, Math.min(cards.length, next));
      track.scrollTo({ left: scrollFor(slotElements[slot]), behavior: smooth ? 'smooth' : 'instant' });
      placeCaret();
      scheduleLayout();
    }

    function closePreview() {
      if (previewIndex === null) return;
      dots.querySelectorAll('button')[previewIndex]?.setAttribute('aria-expanded', 'false');
      previewIndex = null;
      preview.hidden = true;
    }

    // Shows one placed card large above its indicator.
    function togglePreview(index) {
      const wasOpen = previewIndex === index;
      closePreview();
      if (wasOpen) return;
      const dot = dots.querySelectorAll('button')[index];
      previewIndex = index;
      dot.setAttribute('aria-expanded', 'true');
      preview.hidden = false;
      const size = preview.offsetWidth;
      const dotMiddle = dots.offsetLeft + dot.offsetLeft + dot.offsetWidth / 2;
      const left = Math.max(0, Math.min(element.clientWidth - size, dotMiddle - size / 2));
      preview.style.setProperty('--preview-left', `${left}px`);
      preview.style.setProperty('--preview-origin', `${dotMiddle - left}px`);
      preview.setAttribute('aria-label', describe(cards[index].card));
      draw(preview, cards[index].card, size);
    }

    function renderDots() {
      dots.replaceChildren(...cards.map(({ card }, index) => {
        const dot = document.createElement('button');
        dot.type = 'button';
        dot.className = 'timeline-dot';
        dot.dataset.index = String(index);
        dot.setAttribute('aria-expanded', 'false');
        dot.setAttribute('aria-label', t('game.showCard', { card: describe(card) }));
        return dot;
      }));
    }

    // cards: [{ card, value }] in timeline order. isOpen: a card can be placed here now.
    // placed: index of the card that was just placed; it is shown in the middle and marked.
    function render(nextCards, { isOpen, startSlot = 0, placed = null }) {
      closePreview();
      cards = nextCards;
      open = isOpen;
      element.classList.toggle('is-open', open);
      element.classList.toggle('is-placing', placed !== null);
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
      renderDots();
      slot = Math.max(0, Math.min(cards.length, startSlot));
      redraw();
      placeCaret();
      settle(placed);
    }

    const cardSize = () => parseFloat(getComputedStyle(element).getPropertyValue('--timeline-card-size'));
    const redraw = () => cards.forEach(({ card }, index) => draw(cardElements[index], card, cardSize() * MAX_SCALE));

    // Scrolls to the current position without animation, for example after the size changed.
    function settle(placed = cardElements.findIndex(card => card.classList.contains('is-new'))) {
      if (!track.clientWidth || !slotElements.length) return;
      const target = placed !== null && placed >= 0 ? cardElements[placed] : slotElements[slot];
      track.scrollTo({ left: scrollFor(target), behavior: 'instant' });
      layout();
    }

    // Touch and trackpads scroll on their own. With a mouse, the strip can be dragged.
    function startDrag(event) {
      if (event.pointerType !== 'mouse' || event.button !== 0 || element.classList.contains('is-placing')) return;
      const radians = angle * Math.PI / 180;
      const along = pointer => pointer.clientX * Math.cos(radians) + pointer.clientY * Math.sin(radians);
      const startX = along(event);
      const startScroll = track.scrollLeft;
      clearTimeout(dragEndTimer);
      const move = pointer => {
        track.classList.add('is-dragging');
        track.scrollLeft = startScroll + startX - along(pointer);
      };
      const end = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        if (!track.classList.contains('is-dragging')) return;
        onScroll();
        if (open) moveTo(slot);
        // Snapping would cut the smooth scroll short.
        dragEndTimer = setTimeout(() => track.classList.remove('is-dragging'), DRAG_SETTLE_MS);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    }

    function handleKey(event) {
      const steps = { ArrowLeft: slot - 1, ArrowRight: slot + 1, Home: 0, End: cards.length };
      if (!open || !(event.key in steps)) return;
      event.preventDefault();
      moveTo(steps[event.key]);
    }

    track.addEventListener('scroll', onScroll, { passive: true });
    track.addEventListener('scroll', closePreview, { passive: true });
    track.addEventListener('pointerdown', startDrag);
    track.addEventListener('keydown', handleKey);
    dots.addEventListener('click', event => {
      const dot = event.target.closest('button');
      if (dot) togglePreview(Number(dot.dataset.index));
    });
    const observer = new ResizeObserver(() => {
      closePreview();
      settle();
    });
    observer.observe(track);

    return {
      element,
      render,
      closePreview,
      slot: () => slot,
      setAngle: value => { angle = value; },
      setLabel(name, count) {
        part('timeline-name').textContent = name;
        part('timeline-count').textContent = count;
        element.setAttribute('aria-label', t('game.timelineOf', { name }));
      },
      destroy() {
        observer.disconnect();
        if (frame !== null) cancelAnimationFrame(frame);
        element.remove();
      }
    };
  }

  window.chronoTimeline = { create };
})();
