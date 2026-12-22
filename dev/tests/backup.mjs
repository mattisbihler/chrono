import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from './browser.mjs';

const SAVED = '/create/?playlist=MockPlaylist01';
const SETTINGS = '/play/#settings';
const FILE_INPUT = '[data-role="backup-file"]';
const STATUS = '[data-role="backup-status"]';
const FIRST_TITLE = '#song-rows [data-field="title"]';
const read = ({ path }) => readFileSync(path, 'utf8');
const savedTitle = page => page.eval(() => JSON.parse(localStorage.getItem('chrono.playlistLibrary')).playlists[0].state.songs[0].title);

test('Backup: everything exported comes back in an empty browser, with the settings and the game', async page => {
  await page.loadPlaylist();
  await page.leave('@Play without cards');
  await page.click('@Start game');
  await page.shown('@Pause');
  const game = await page.eval(() => JSON.parse(localStorage.getItem('chrono.game')));
  await page.open(SETTINGS);
  await page.click('@Whole song');
  await page.fill({ '@Seconds to play': '20' });
  await page.choose('#language-select', 'de');
  const file = await page.download('@Alles exportieren');
  assert.match(file.suggestedFilename, /^chrono-backup-\d{4}-\d\d-\d\d\.json$/);
  const text = read(file);
  assert.doesNotMatch(text, /token/i);
  assert.deepEqual(JSON.parse(text).settings.game, game);

  await page.eval(() => localStorage.clear());
  await page.reload();
  await page.see('Playlists and settings');
  await page.chooseFile(FILE_INPUT, text);
  await page.shown('@Chrono Mock Mix öffnen'); // the language applies at once
  assert.equal(await page.get('@Sekunden abspielen', 'value'), '20');
  assert.deepEqual(await page.eval(() => JSON.parse(localStorage.getItem('chrono.game'))), game);
  await page.chooseFile(FILE_INPUT, text);
  await page.see('Schon aktuell: „Chrono Mock Mix“.', STATUS);
  await page.see('Das nicht beendete Spiel in diesem Browser wurde behalten.', STATUS);
  await page.see('Nicht verfügbar: Dieses Gerät hat keinen zugänglichen Bewegungssensor.'); // moves the link down
  await page.leave('@Chrono Mock Mix öffnen');
  await page.shown('#song-list');
});

test('Backup: a shared playlist replaces another version only after a question', async page => {
  page.allowErrors(/Could not export or import/);
  await page.loadPlaylist();
  await page.fill({ '@Song 1 name': 'Neon Harbour' });
  await page.click('@Share playlist');
  const file = await page.download('@Export playlist'); // waits for the edit
  assert.equal(file.suggestedFilename, 'chrono-chrono-mock-mix.json');
  await page.see('Exported: chrono-chrono-mock-mix.json', '#export-playlist-status');
  await page.fill({ '@Song 1 name': 'Later edit' });
  await page.open(SETTINGS);
  assert.equal(await savedTitle(page), 'Later edit');
  const choose = async () => {
    await page.chooseFile(FILE_INPUT, read(file));
    await page.see('“Chrono Mock Mix” is already in this browser', '#backup-question');
  };
  await choose();
  await page.hidden('@Keep mine, import the rest'); // there is nothing else in the file
  await page.click('@Cancel');
  await page.see('Cancelled: Nothing was imported.', STATUS);
  assert.equal(await savedTitle(page), 'Later edit');
  await choose();
  await page.click('@Replace');
  await page.see('Replaced: “Chrono Mock Mix”.', STATUS);
  assert.equal(await savedTitle(page), 'Neon Harbour');
  await page.chooseFile(FILE_INPUT, '{"app":"other"}');
  await page.see('this file does not come from Chrono', STATUS);
});

test('Backup: an open playlist does not overwrite the version imported in another tab, and shows it', async page => {
  await page.loadPlaylist();
  await page.open(SAVED);
  await page.fill({ '@Song 1 name': 'First edit' });
  await page.until(() => localStorage.getItem('chrono.playlistLibrary').includes('First edit'));
  await page.eval(() => {
    localStorage.setItem('chrono.playlistLibrary', localStorage.getItem('chrono.playlistLibrary').replace('First edit', 'Imported'));
    localStorage.setItem('chrono.lastImport', JSON.stringify({ at: Date.now(), ids: ['MockPlaylist01'] }));
  });
  await page.fill({ '@Song 1 name': 'Second edit' });
  await page.leave(() => page.eval(() => { dispatchEvent(new StorageEvent('storage', { key: 'chrono.lastImport' })); }));
  await page.shown('#song-list');
  assert.equal((await page.values(FIRST_TITLE))[0], 'Imported');
  await page.fill({ '@Song 1 name': 'Third edit' }); // is saved again
  await page.until(() => localStorage.getItem('chrono.playlistLibrary').includes('Third edit'));
});
