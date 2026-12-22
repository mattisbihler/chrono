import assert from 'node:assert/strict';
import { test } from './browser.mjs';

test('Landing: links lead to play, create and settings, and Back returns', async page => {
  await page.open('/?mock=nocamera'); // so that no card is scanned meanwhile
  await page.see('No imported playlists yet.');
  await page.leave('@Play settings');
  await page.shown('#play-settings');
  await page.leave('@Back to home');
  await page.leave('@Play');
  await page.shown('#scan');
  await page.click('@Play settings', '@Back to play'); // opened from the play page, Back returns there
  await page.shown('#scan');
  await page.leave('@Back to home');
  await page.leave('@Create new');
  await page.shown('#playlist-form');
  await page.leave('@Back to home');
  assert.equal(await page.eval(() => location.pathname), '/');
});

test('Landing: the fan of cards is decoration, stays between pages and changes on reload', async page => {
  const fan = () => page.until(() => {
    const cards = [...document.querySelectorAll('[aria-hidden="true"][data-role="landing-fan"] canvas')];
    return cards.length === 3 && cards.every(card => card.width > 0) && cards.map(card => card.toDataURL()).join();
  });
  await page.open('/');
  const first = await fan();
  await page.leave('@Create new');
  await page.leave('@Back to home');
  assert.ok(await fan() === first, 'the fan changed between pages');
  await page.reload();
  assert.ok(await fan() !== first, 'the fan stayed the same after a reload');
});

test('Landing: lists imported playlists, opens and removes them', async page => {
  await page.loadPlaylist();
  await page.leave('@Back to home');
  await page.leave('@Chrono Mock Mix');
  await page.shown('#song-list');
  await page.leave('@Back to home');
  await page.click('@Remove Chrono Mock Mix', '@Keep', '@Remove Chrono Mock Mix', '@Remove');
  await page.see('No imported playlists yet.');
  page.allowErrors(/playlist library/);
  await page.eval(() => localStorage.setItem('chrono.playlistLibrary', '{broken'));
  await page.reload();
  await page.see('Error: Could not read the saved playlists');
});

test('Language: follows the browser, and the setting applies to every page', async page => {
  await page.open('/play/#settings');
  assert.equal(await page.get('#language-select', 'value'), 'de');
  await page.choose('#language-select', 'en');
  await page.leave('@Back to home');
  await page.see('Create new');
  await page.leave('@Play settings');
  await page.choose('#language-select', 'de');
  await page.leave('@Zurück zur Startseite');
  await page.see('Neu erstellen');
  assert.equal(await page.eval(() => document.documentElement.lang), 'de');
  await page.loadPlaylist();
  await page.see('Kartendesign');
  await page.open('/play/?id=MockCard01');
  await page.shown('@Karte umdrehen');
}, { language: 'de-DE' });

test('Pages: load again, but only once, when a script of theirs no longer exists', async page => {
  page.allowErrors(/ERR_BLOCKED|Failed to load/);
  for (const [path, file] of [['/', '/landing.js'], ['/play/#settings', '/play/scanner.js'], ['/create/', '/js/format.js']]) {
    await page.block(`*${file}`); // the page itself, or a script that another one imports
    await page.open(path);
    await page.until(() => performance.getEntriesByType('navigation')[0].type === 'reload' && document.readyState === 'complete');
    const loadedAt = await page.eval(() => performance.timeOrigin);
    await new Promise(done => setTimeout(done, 500));
    assert.equal(await page.eval(() => performance.timeOrigin), loadedAt, 'reloads in a loop');
    await page.block();
    await page.reload();
    await page.shown({ '/': '@Create new', '/play/#settings': '#play-settings', '/create/': '#playlist-form' }[path]);
  }
});
