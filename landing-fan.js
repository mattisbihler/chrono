// Decorative fan of song cards on the landing page, drawn with the shared card renderer.
"use strict";

(() => {
  const FAN_KEY = 'chrono.landingFan';
  const CARD_COUNT = 3;
  const COLOR_COUNT = 5; // --card-0-* to --card-4-* in assets/site.css
  const MIN_PIXEL_RATIO = 2; // keeps the small rotated text smooth on 1x screens
  const CARD_LABEL = 'CHRONO'; // shown where a generated card has its playlist name

  // [title, artist, original release year]
  const SONGS = [
    ['Jailhouse Rock', 'Elvis Presley', 1957],
    ['Johnny B. Goode', 'Chuck Berry', 1958],
    ['Good Vibrations', 'The Beach Boys', 1966],
    ['Respect', 'Aretha Franklin', 1967],
    ['Hey Jude', 'The Beatles', 1968],
    ['Imagine', 'John Lennon', 1971],
    ['Superstition', 'Stevie Wonder', 1972],
    ['Bohemian Rhapsody', 'Queen', 1975],
    ['Dancing Queen', 'ABBA', 1976],
    ['Stayin\' Alive', 'Bee Gees', 1977],
    ['Africa', 'TOTO', 1982],
    ['Purple Rain', 'Prince', 1984],
    ['Livin\' on a Prayer', 'Bon Jovi', 1986],
    ['Like a Prayer', 'Madonna', 1989],
    ['Smells Like Teen Spirit', 'Nirvana', 1991],
    ['Wonderwall', 'Oasis', 1995],
    ['Hey Ya!', 'OutKast', 2003],
    ['Crazy in Love', 'Beyoncé, JAY-Z', 2003],
    ['Viva la Vida', 'Coldplay', 2008],
    ['Rolling in the Deep', 'Adele', 2010],
    ['Get Lucky', 'Daft Punk', 2013],
    ['Shake It Off', 'Taylor Swift', 2014],
    ['Blinding Lights', 'The Weeknd', 2019]
  ];

  // ---------- Selection ----------

  // `count` different random numbers from 0 to total - 1.
  function randomIndexes(total, count) {
    const pool = Array.from({ length: total }, (_, index) => index);
    return Array.from({ length: count }, () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
  }

  // Songs run from old to new, left to right, like a finished Chrono timeline.
  function randomFan() {
    return {
      songs: randomIndexes(SONGS.length, CARD_COUNT).sort((a, b) => SONGS[a][2] - SONGS[b][2]),
      colors: randomIndexes(COLOR_COUNT, CARD_COUNT)
    };
  }

  function areIndexes(values, total) {
    return Array.isArray(values) && values.length === CARD_COUNT && new Set(values).size === CARD_COUNT &&
      values.every(value => Number.isInteger(value) && value >= 0 && value < total);
  }

  // The fan of this browser tab, or null if there is none or storage is blocked or damaged.
  function savedFan() {
    try {
      const fan = JSON.parse(sessionStorage.getItem(FAN_KEY));
      return areIndexes(fan?.songs, SONGS.length) && areIndexes(fan?.colors, COLOR_COUNT) ? fan : null;
    } catch {
      return null;
    }
  }

  // A reload deals new cards; moving between pages and back keeps them.
  function currentFan() {
    const isReload = performance.getEntriesByType('navigation')[0]?.type === 'reload';
    const saved = isReload ? null : savedFan();
    if (saved) return saved;
    const fan = randomFan();
    try {
      sessionStorage.setItem(FAN_KEY, JSON.stringify(fan));
    } catch {
      // Storage is blocked: the cards are then random on every visit.
    }
    return fan;
  }

  // ---------- Rendering ----------

  function drawCard(canvas, songIndex, colorIndex) {
    const style = getComputedStyle(document.documentElement);
    const value = name => style.getPropertyValue(name).trim();
    const background = value(`--card-${colorIndex}-background`);
    if (!background) return; // assets/site.css is still loading

    const size = Math.round(canvas.clientWidth * Math.max(window.devicePixelRatio, MIN_PIXEL_RATIO));
    if (!size || canvas.width === size) return;
    canvas.width = size;
    canvas.height = size;

    const [title, artist, year] = SONGS[songIndex];
    window.chronoCardRenderer.drawFront(canvas.getContext('2d', { alpha: false }), {
      x: 0,
      y: 0,
      size,
      song: { title },
      artist,
      playlistName: CARD_LABEL,
      entries: [{ id: 'release-date', value: String(year) }],
      palette: { font: value('--font-sans') },
      iconColor: value('--card-stat-icon-color'),
      colors: {
        background,
        foreground: value(`--card-${colorIndex}-text`)
      },
      monochrome: false
    });
  }

  function init() {
    const container = document.querySelector('[data-role="landing-fan"]');
    const fan = currentFan();
    const cards = fan.songs.map((_, index) => {
      const canvas = document.createElement('canvas');
      canvas.className = 'landing-fan-card';
      canvas.style.setProperty('--fan-position', index - (CARD_COUNT - 1) / 2);
      return canvas;
    });
    const draw = () => cards.forEach((canvas, index) => drawCard(canvas, fan.songs[index], fan.colors[index]));

    container.replaceChildren(...cards);
    // Some browsers (Safari) run this script before assets/site.css has loaded. The observer draws
    // once the cards have their size, and again whenever it changes.
    const observer = new ResizeObserver(draw);
    cards.forEach(canvas => observer.observe(canvas));
    // Browser zoom can change the pixel ratio without changing the card size.
    window.addEventListener('resize', draw);
  }

  init();
})();
