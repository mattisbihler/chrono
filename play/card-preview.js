// Post-scan card preview on the play page: the turned-over front is drawn with the
// shared create-preview renderer, the back uses the QR-card back without the QR code.
"use strict";

(function () {
  const CARD_SIZE_MM = 52.5;
  const MIN_PIXEL_RATIO = 2; // keeps small text smooth on 1x screens

  const formatNumber = value => {
    const number = Number(value);
    return Number.isFinite(number)
      ? new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(number)
      : String(value);
  };
  const formatYear = value => {
    const date = String(value || '').trim();
    const match = date.match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/) || date.match(/^\d{1,2}\/(\d{4})$/);
    return match ? match[1] : '';
  };
  const formatDate = (value, card) => (card.show_month ? String(value).trim() : formatYear(value));
  const formatEarnings = value => new Intl.NumberFormat('en', {
    style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1
  }).format(value);

  // [card column, renderer icon id, label translation key, Material Symbols icon, formatter], in card order.
  const STAT_FIELDS = [
    ['release_date', 'release-date', 'play.stat.releaseDate', 'calendar_today', formatDate],
    ['song_length', 'duration', 'play.stat.songLength', 'schedule', value => value],
    ['shazam_searches', 'shazam-tags', 'play.stat.shazam', 'search', formatNumber],
    ['spotify_streams', 'spotify-streams', 'play.stat.streams', 'play_arrow', formatNumber],
    ['units_sold', 'units-sold', 'play.stat.unitsSold', 'album', formatNumber],
    ['peak_chart_position', 'peak-chart', 'play.stat.peakChart', 'leaderboard', formatNumber],
    ['song_word_count', 'word-count', 'play.stat.wordCount', 'lyrics', formatNumber],
    ['estimated_earnings', 'earnings', 'play.stat.earnings', 'attach_money', formatEarnings]
  ];
  const { t } = window.chronoI18n;

  const role = name => document.querySelector(`[data-role="${name}"]`);
  const cardElement = role('play-card');
  const backFace = role('play-card-back');
  const frontFace = role('play-card-front');
  const frontCanvas = role('play-card-front-render');
  const backCanvas = role('play-card-back-render');
  const renderer = () => window.chronoCardRenderer;

  // Options of the rendered front, kept so the progress marker can be redrawn.
  let frontOptions = null;
  // The rendered card, kept so its label can follow a language change.
  let labelledCard = null;

  // Non-null stats and custom datapoints of the card. selected_data lists the shown ones in order;
  // cards saved without it show everything they have.
  // `value` is the text on the card, `raw` the stored value.
  function statEntries(card) {
    const entries = STAT_FIELDS.flatMap(([key, id, label, icon, format]) => {
      const value = card[key];
      if (value === null || value === undefined || value === '') return [];
      return [{ id, label: t(label), icon, value: format(value, card), raw: value }];
    }).concat(renderer().readCustomData(card.custom_data)
      .filter(({ value }) => value)
      .map(({ key, name, icon, value }) => ({ id: key, label: name, icon, value, raw: value })));
    const shown = Array.isArray(card.selected_data)
      ? [...new Set(card.selected_data)].flatMap(id => entries.find(entry => entry.id === id) || [])
      : entries;
    return shown.slice(0, renderer().MAX_CARD_DATA);
  }

  // The datapoints shown on the card with their stored values, for editing: { id, column, label, value }.
  // Custom datapoints have no column. Unlike statEntries, selected datapoints without a value are included.
  function dataFields(card) {
    const fields = STAT_FIELDS.map(([column, id, label]) => ({ id, column, label: t(label), value: card[column] }))
      .concat(renderer().readCustomData(card.custom_data)
        .map(({ key, name, value }) => ({ id: key, column: null, label: name, value })));
    return Array.isArray(card.selected_data)
      ? fields.filter(({ id }) => card.selected_data.includes(id))
      : fields.filter(({ value }) => value !== null && value !== undefined && value !== '');
  }

  function readPalette() {
    const style = getComputedStyle(document.documentElement);
    const value = name => style.getPropertyValue(name).trim();
    return {
      font: value('--font-sans'),
      qrBackground: value('--qr-background'),
      printBackground: value('--print-bg'),
      printForeground: value('--print-fg'),
      iconColor: value('--card-stat-icon-color'),
      cards: [0, 1, 2, 3, 4].map(index => ({
        background: value(`--card-${index}-background`),
        foreground: value(`--card-${index}-text`)
      }))
    };
  }

  function cardColors(card, palette) {
    if (card.is_black_and_white) {
      return { background: palette.printBackground, foreground: palette.printForeground };
    }
    const background = /^#[\da-f]{6}$/i.test(card.card_color || '')
      ? card.card_color.toLowerCase()
      : palette.cards[0].background;
    const known = palette.cards.find(item => item.background.toLowerCase() === background);
    return { background, foreground: known?.foreground || palette.printForeground };
  }

  function sizeCanvas(canvas) {
    const size = renderer().pixelsForMillimeters(CARD_SIZE_MM);
    canvas.width = size;
    canvas.height = size;
    return size;
  }

  function drawBack(palette) {
    const size = sizeCanvas(backCanvas);
    renderer().drawBackBase(backCanvas.getContext('2d'), { x: 0, y: 0, size, palette });
  }

  const frontStyle = (card, entries, palette) => ({
    song: { title: card.title },
    x: 0,
    y: 0,
    palette,
    iconColor: palette.iconColor,
    colors: cardColors(card, palette),
    playlistName: card.playlist || '',
    entries,
    artist: card.show_single_artist ? card.artists[0] || '' : card.artists.join(', '),
    monochrome: Boolean(card.is_black_and_white)
  });

  // Draws a card front with a single value, for the timelines of a game. cssSize: shown width in pixels.
  function drawSmallFront(canvas, card, entryId, cssSize) {
    const size = Math.round(cssSize * Math.max(window.devicePixelRatio, MIN_PIXEL_RATIO));
    canvas.width = size;
    canvas.height = size;
    const entries = statEntries(card).filter(({ id }) => id === entryId);
    renderer().drawFront(canvas.getContext('2d'), { ...frontStyle(card, entries, readPalette()), size });
  }

  // card: { title, artists, playlist, show_single_artist, is_black_and_white, card_color, ...stats }
  async function render(card) {
    const palette = readPalette();
    const entries = statEntries(card);
    if (entries.length) {
      const fonts = await document.fonts.load(
        '300 16px "Material Symbols Sharp"',
        entries.map(({ icon }) => icon).join(' ')
      );
      if (!fonts.length) throw new Error(t('common.materialSymbols'));
    }

    labelledCard = card;
    labelFront();
    const size = sizeCanvas(frontCanvas);
    frontOptions = { ...frontStyle(card, entries, palette), size };
    drawFront(0);
    drawBack(palette);
  }

  function labelFront() {
    if (!labelledCard) return;
    const statsLabel = statEntries(labelledCard).map(({ label, value }) => `${label}: ${value}`).join(', ');
    frontCanvas.setAttribute('aria-label', t('play.cardFrontNamed', {
      playlist: labelledCard.playlist,
      title: labelledCard.title,
      artists: labelledCard.artists.join(', '),
      stats: statsLabel
    }));
  }
  window.addEventListener('chrono:languagechange', labelFront);

  // Empties the front until the track details are known. The back does not depend on the track.
  function clear() {
    frontOptions = null;
    frontCanvas.getContext('2d').clearRect(0, 0, frontCanvas.width, frontCanvas.height);
    drawBack(readPalette());
  }

  // The marker on the card divider shows playback progress (0 to 1). Only cards with stats have it.
  // drawFront redraws the whole front with the marker at that position.
  const hasMarker = () => Boolean(frontOptions?.entries.length);

  function drawFront(markerPosition) {
    if (!frontOptions) return;
    renderer().drawFront(frontCanvas.getContext('2d'), { ...frontOptions, markerPosition });
  }

  function setFlipped(flipped) {
    cardElement.classList.toggle('is-flipped', flipped);
    backFace.setAttribute('aria-hidden', String(flipped));
    frontFace.setAttribute('aria-hidden', String(!flipped));
  }

  window.chronoCardPreview = {
    render,
    dataFields,
    clear,
    statEntries,
    drawSmallFront,
    hasMarker,
    drawFront,
    setFlipped,
    isFlipped: () => cardElement.classList.contains('is-flipped')
  };
})();
