import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { PLAYLIST_URL, test } from './browser.mjs';

const SAVED = '/create/?playlist=MockPlaylist01';
const SONGS = 8;
const titles = page => page.values('#song-rows [data-field="title"]');
const dates = page => page.values('#song-rows [data-field="release-date"]');
const included = page => page.eval(() => [...document.querySelectorAll('#song-rows [data-role="song-include"]')].map(input => Number(input.checked)).join(''));
const waitForRows = (page, count) => page.until(wanted => document.querySelectorAll('#song-rows [data-role="song-row"]').length === wanted, count);
const datapoint = type => `[data-card-data][value="${type}"]`;
// Waits until the card of a song in the mock database has these values, and returns the cards of the playlist.
const savedCards = (page, title, values) => page.until((name, wanted) => {
  const cards = JSON.parse(localStorage.getItem('chrono.mock.supabase.cards')).filter(card => card.session_id !== 'mock-seed-session');
  const song = cards.find(card => card.title === name);
  return song && Object.entries(wanted).every(([column, value]) => JSON.stringify(song[column]) === JSON.stringify(value)) && cards;
}, title, values);

// Opens the saved playlist with its songs repeated or shortened to this number.
async function openWithSongs(page, count, query = '') {
  await page.open('/README.md'); // the create page saves its state when it is left
  await page.eval(wanted => {
    const library = JSON.parse(localStorage.getItem('chrono.playlistLibrary'));
    const { state } = library.playlists[0];
    state.songs = Array.from({ length: wanted }, (_, index) => ({ ...state.songs[index % state.songs.length], selected: true }));
    localStorage.setItem('chrono.playlistLibrary', JSON.stringify(library));
  }, count);
  await page.open(SAVED + query);
  await page.shown('#song-list');
}

// Downloads the PDF, checks its structure and returns one function per page that reads the color at a position in mm.
async function downloadPdf(page) {
  const { suggestedFilename, path } = await page.download('@Download');
  assert.equal(suggestedFilename, 'chrono-cards.pdf');
  await page.shown('#download:enabled');
  const bytes = readFileSync(path);
  const text = bytes.toString('latin1');
  assert.match(text, /^%PDF-1\.\d/);
  const xref = Number(text.match(/startxref\s+(\d+)\s+%%EOF\s*$/)[1]);
  [...text.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].forEach(([, offset], index) => assert.ok(text.startsWith(`${index + 1} 0 obj`, Number(offset))));
  const images = [...text.matchAll(/\/Subtype \/Image \/Width (\d+) \/Height (\d+)[^\n]*\/Length (\d+) >>\nstream\n/g)];
  assert.equal(text.match(/\/Type \/Page\b/g).length, images.length);
  return images.map(({ index, 0: head, 1: width, 2: height, 3: length }) => {
    let pixels = null;
    return (x, y) => {
      pixels ||= inflateSync(bytes.subarray(index + head.length, index + head.length + Number(length)));
      const start = Math.round(y / 297 * height) * (width * 3 + 1) + 1 + Math.round(x / 210 * width) * 3;
      return `#${pixels.subarray(start, start + 3).toString('hex')}`;
    };
  });
}

test('Create: loads a playlist by link and keeps it', async page => {
  await page.open('/create/?new=1');
  await page.fill({ '#playlist-url': 'https://example.com/other' });
  assert.ok(await page.get('#download', 'disabled') && await page.get('#play-playlist', 'disabled'));
  await page.click('#generate');
  await page.see('Enter a valid Spotify playlist link.', '#status');
  await page.fill({ '#playlist-url': PLAYLIST_URL });
  await page.click('#generate');
  await page.see('Chrono Mock Mix', 'h1');
  await page.hidden('#playlist-form');
  const names = await titles(page);
  assert.deepEqual([names.length, names[0], names[7]], [SONGS, 'Neon Harbor', 'Saltwater Radio']); // two pages, no local file
  assert.match(await page.get('@Song 3 artist', 'value'), /^Luna Ortiz, DJ Kestrel, The Hollow Pines, Featuring/);
  // The dates of the Spotify albums; nothing is looked up without a click.
  assert.deepEqual(await dates(page), ['06/1984', '02/2001', '03/2019', '1967', '10/1991', '04/2003', '05/1975', '08/2012']);
  assert.deepEqual([...await page.requests('musicbrainz'), ...await page.requests('lrclib')], []);
  const ids = async () => (await savedCards(page, 'Neon Harbor', { selected_data: ['release-date'] })).map(({ id }) => id);
  const cards = await ids();
  assert.ok(cards.length === SONGS && cards.every(id => /^[A-Za-z0-9]{10}$/.test(id)));
  await page.open(SAVED);
  assert.deepEqual(await titles(page), names);
  await page.loadPlaylist(); // loading it again reuses its cards
  assert.deepEqual(await ids(), cards);
  await page.open('/create/?playlist=Unknown');
  await page.see('This saved playlist could not be found', '#status');
});

test('Create: a reload right after loading keeps the playlist on screen', async page => {
  await page.loadPlaylist();
  await page.reload();
  await page.until(() => testing.find('#song-list') || testing.find('#playlist-form'));
  assert.ok(await page.eval(() => Boolean(testing.find('#song-list'))));
});

test('Create: search and filters limit the list and Select all', async page => {
  await page.loadPlaylist();
  await page.fill({ '#song-search': 'luna ortiz' });
  await waitForRows(page, 1);
  await page.click('@Deselect all visible songs', '@Clear search');
  await waitForRows(page, SONGS);
  assert.equal(await included(page), '11011111');
  await page.click('@Show filters', '@1967*');
  assert.deepEqual(await titles(page), ['Dust and Copper']);
  await page.click('@Deselect all visible songs', '@All years*');
  assert.equal(await included(page), '11001111');
  // One filter row per selected datapoint; the release year is always there.
  await page.click('@Card design', datapoint('duration'), datapoint('release-date'));
  assert.deepEqual(await page.eval(() => [...document.querySelectorAll('#year-distribution [role="group"]')].map(row => row.ariaLabel)), ['Release year', 'Length']);
  await page.click('@4:01*', '@1967*');
  assert.deepEqual(await titles(page), []);
  await page.click('@All years*', '[aria-label="Length"] @All*', '@Select all visible songs', '@Include Neon Harbor', '@Hide filters');
  assert.equal(await included(page), '01111111');
  await page.click('@Song statistics');
  await page.choose('#distribution-type', 'duration');
  await page.click('@Filter by length: 2:55, 1 selected');
  assert.deepEqual(await titles(page), ['Dust and Copper']);
  await page.hidden('@Filter by length: 4:01*'); // not selected
});

test('Create: edits are checked, saved and kept', async page => {
  await page.loadPlaylist();
  await page.click('@Card design', datapoint('duration'), datapoint('spotify-streams'), datapoint('earnings'));
  await page.fill({ '@Song 1 name': 'Neon Harbour' });
  await savedCards(page, 'Neon Harbour', {});
  await page.fill({ '@Song 1 artist': 'Static, Guest' });
  await savedCards(page, 'Neon Harbour', { artists: ['Static', 'Guest'] });
  await page.fill({ '@Song 1 release date': '11/1983', '@Song 1 song length': '3:59', '@Song 1 Streams': '1234567', '@Song 1 Est. USD': '99.5' });
  await savedCards(page, 'Neon Harbour', {
    release_date: '11/1983', song_length: '3:59', spotify_streams: 1234567, estimated_earnings: 99.5,
    selected_data: ['release-date', 'duration', 'spotify-streams', 'earnings']
  });
  for (const [field, text, problem, old] of [
    ['@Song 1 name', '', 'Song titles cannot be empty', 'Neon Harbour'],
    ['@Song 1 release date', '13/1999', 'a year (YYYY) or a date (MM/YYYY)', '11/1983'],
    ['@Song 1 song length', '99', 'a duration in m:ss format', '3:59'],
    ['@Song 1 Streams', '-5', 'a non-negative whole number', '1234567']
  ]) {
    await page.fill({ [field]: text });
    await page.see(problem, '[data-role="song-row"]');
    assert.equal(await page.get(field, 'value'), old);
  }
  await page.fill({ '@Song 2 name': 'Short Title' }); // kept although the page is left right away
  await page.open(SAVED);
  assert.deepEqual((await page.values('#song-rows [data-field]')).slice(0, 7), ['Neon Harbour', 'Static, Guest', '11/1983', '3:59', '1234567', '99.5', 'Short Title']);
});

test('Create: an artist entered while the previous edit is being saved is kept', async page => {
  await page.loadPlaylist();
  await page.open(`${SAVED}&mock=slow`);
  await page.fill({ '@Song 1 name': 'Neon Harbour', '@Song 1 artist': 'New Artist', '@Song 1 release date': '1980' });
  const [{ artists }] = await savedCards(page, 'Neon Harbour', { release_date: '1980' });
  assert.deepEqual(artists, ['New Artist']);
});

test('Create: an edit that could not be saved is sent again after a reload', async page => {
  page.allowErrors(/Supabase|card database/);
  await page.loadPlaylist();
  await page.open(`${SAVED}&mock=dberror`);
  await page.fill({ '@Song 1 name': 'Neon Harbour' });
  await page.see('Your change is kept in this browser', '[data-role="song-row"]');
  await page.open(`${SAVED}&mock=ok`);
  await savedCards(page, 'Neon Harbour', {});
});

test('Create: importing again keeps the design and the cards, also of a song that is there twice', async page => {
  const load = async () => {
    await page.open('/create/?new=1');
    await page.eval(() => {
      const answer = window.fetch;
      window.fetch = async (...request) => {
        const response = await answer(...request);
        if (!String(request[0]).includes('/items')) return response;
        const list = await response.json();
        return Response.json(list.next ? list : { ...list, items: [...list.items, list.items[0]] });
      };
    });
    await page.fill({ '#playlist-url': PLAYLIST_URL });
    await page.click('#generate');
    await waitForRows(page, SONGS + 1);
  };
  const songs = () => page.eval(() => JSON.parse(localStorage.getItem('chrono.playlistLibrary')).playlists[0].state.songs.map(({ id, isrc, title }) => ({ id, isrc, title })));
  const pressed = () => page.eval(() => [...document.querySelectorAll('.toolbar-toggle')].map(button => button.ariaPressed));
  await load();
  await page.click('@Card design', '#color-mode', '#duplex-mode', '#spacing-mode');
  await page.fill({ [`@Song ${SONGS} name`]: 'Twice' });
  await savedCards(page, 'Twice', { is_black_and_white: true });
  await page.open(SAVED);
  const [before, design] = [await songs(), await pressed()];
  assert.equal(new Set(before.map(({ id }) => id)).size, SONGS + 1);
  await load();
  assert.deepEqual([await songs(), await pressed()], [before, design]);
});

test('Create: one to eight datapoints, and own ones that can be added and deleted', async page => {
  await page.loadPlaylist();
  await page.click('@Card design', datapoint('release-date'));
  await page.see('Select at least one datapoint', '#export-settings-status');
  await page.click('@Add your own datapoint');
  await page.fill({ '#custom-data-name': 'song length' });
  await page.click('@Add datapoint');
  await page.see('already a datapoint with this name', '#custom-data-status');
  await page.fill({ '#custom-data-name': 'Country' });
  await page.click('@Globe', '@Add datapoint');
  await page.fill({ '@Song 1 Country': 'Iceland' });
  const { key, ...entry } = await page.until(() => JSON.parse(localStorage.getItem('chrono.mock.supabase.cards')).at(-8).custom_data?.[0]);
  assert.deepEqual(entry, { name: 'Country', icon: 'public', value: 'Iceland' });
  await savedCards(page, 'Neon Harbor', { selected_data: ['release-date', key] });
  await page.click(...['duration', 'shazam-tags', 'spotify-streams', 'units-sold', 'peak-chart', 'word-count', 'earnings'].map(datapoint));
  await page.see('A card has room for 8 datapoints', '#export-settings-status');
  assert.equal(await page.get(datapoint('earnings'), 'checked'), false);
  await savedCards(page, 'Neon Harbor', { selected_data: ['release-date', 'duration', 'shazam-tags', 'spotify-streams', 'units-sold', 'peak-chart', 'word-count', key] });
  await page.open(SAVED);
  assert.equal(await page.get('@Song 1 Country', 'value'), 'Iceland');
  await page.click('@Card design', '@Delete Country');
  await page.see('Delete “Country”? Its values in 1 song will be lost.');
  await page.click('@Keep', '@Delete Country', '@Delete');
  await page.hidden('@Song 1 Country');
  await savedCards(page, 'Neon Harbor', { custom_data: [] });
});

test('Create: card options start off, change the previews and are kept', async page => {
  const options = () => page.eval(() => ['color', 'duplex', 'artist', 'spacing', 'cover', 'year-only']
    .map(name => document.getElementById(`${name}-mode`)).map(button => button.ariaPressed[0]).join('') + document.getElementById('year-only-mode').textContent);
  const cornerColors = () => page.eval(() => [...document.querySelectorAll('[data-role$="-preview"] canvas')]
    .map(canvas => [...canvas.getContext('2d').getImageData(9, 9, 1, 1).data.slice(0, 3)].join()));
  // Waits until the side of the card with this label faces the user.
  const facing = label => page.until(wanted => [...document.querySelectorAll('[data-role$="-preview"]')].filter(testing.isVisible).some(preview => {
    const { left, top, width, height } = preview.getBoundingClientRect();
    return document.elementFromPoint(left + width / 2, top + height / 2)?.ariaLabel?.startsWith(wanted);
  }), label);
  await page.loadPlaylist();
  await page.click('@Card design', '[data-role="card-preview"]');
  assert.equal(await options(), 'ffffftYear');
  await facing('Chrono Mock Mix: Front of Neon Harbor by The Velvet Static');
  assert.deepEqual(await cornerColors(), ['232,241,248', '255,255,255']);
  for (let turn = 0; turn < 6; turn += 1) await page.key('ArrowRight', ['keyDown']);
  await facing('QR code for Neon Harbor');
  await page.key('ArrowRight', ['keyUp']);
  await facing('Chrono Mock Mix: Front of');
  await page.click('#cover-mode');
  await page.hidden('[data-role="cover-preview"]');
  assert.equal(await page.eval(() => document.querySelectorAll('[data-role="card-preview"] canvas').length), 2);
  await page.click('#color-mode', '#duplex-mode', '#artist-mode', '#spacing-mode', '@Show year only on cards');
  await savedCards(page, 'Saltwater Radio', { is_black_and_white: true, show_single_artist: true });
  await page.open(SAVED);
  await page.click('@Card design');
  assert.equal(await options(), 'tttttfMonth');
  await page.shown('@Show month and year on cards', '[data-role="card-preview"] canvas');
  assert.deepEqual(await cornerColors(), Array(2).fill('255,255,255'));
});

test('Create: the AI prompt follows the batch, the datapoints and the date format', async page => {
  const copy = async status => {
    await page.click('@Copy batch research prompt');
    await page.see(status, '#ai-prompt-status');
    const prompt = await page.eval(() => testing.clipboard());
    return { prompt, songs: JSON.parse(prompt.slice(prompt.lastIndexOf('SONGS\n') + 6)) };
  };
  await page.loadPlaylist();
  await page.click('@Card design', datapoint('duration'), datapoint('shazam-tags'), '@Include Paper Satellites', '@AI research');
  await page.hidden('#ai-years');
  let { prompt, songs } = await copy('Batch 1 of 1 copied');
  await page.shown('#ai-years');
  assert.deepEqual(songs.map(({ id }) => id), [1, 2, 4, 5, 6, 7, 8]); // positions in the playlist
  assert.deepEqual(songs[0], { id: 1, name: 'Neon Harbor', artist: 'The Velvet Static' });
  assert.match(prompt, /- Release year: year\n- Shazams: shazam_tags\n[^]*String "YYYY"/);
  assert.doesNotMatch(prompt, /duration|length|Do not search/i);
  await page.click('#year-only-mode'); // another date format needs another prompt
  await page.hidden('#ai-years');
  await page.choose('#ai-batch-size', '5');
  await page.choose('#ai-batch', '5');
  ({ prompt, songs } = await copy('Batch 2 of 2 copied'));
  assert.deepEqual(songs.map(({ id }) => id), [7, 8]);
  assert.match(prompt, /- Release date: release_date\n[^]*String "MM\/YYYY"/);
  await page.click(datapoint('shazam-tags'), datapoint('release-date'));
  await page.hidden('#ai-years');
  await copy('Select at least one datapoint the AI can research');
  // More than 20 songs: no searching, and the years of the original works.
  await page.click(datapoint('release-date'), '#year-only-mode');
  await page.choose('#ai-batch-size', 'all');
  await openWithSongs(page, 24);
  await page.click('@AI research');
  ({ prompt, songs } = await copy('copied'));
  assert.equal(songs.length, 24);
  assert.match(prompt, /Do not search the web[^]*earliest known year the underlying musical work was originally composed or first released/);
});

test('Create: AI answers are merged only when they match the copied batch', async page => {
  const merge = async (answer, message) => {
    await page.fill({ '#ai-years': typeof answer === 'string' ? answer : JSON.stringify(answer) });
    await page.click('@Merge batch data');
    await page.see(message, '#ai-import-status');
    await page.eval(() => { document.getElementById('ai-import-status').textContent = ''; });
  };
  await page.loadPlaylist();
  await page.click('@Card design', datapoint('peak-chart'), '@AI research');
  await page.choose('#ai-batch-size', '5');
  await page.click('@Copy batch research prompt');
  const first = { id: 1, name: 'Neon Harbor', artist: 'The Velvet Static', year: '1983', peak_chart_position: 7 };
  const fourth = { id: 4, name: 'Dust and Copper', artist: 'Old Mill Choir', year: null, peak_chart_position: null };
  const otherBatch = { id: 7, name: 'Café Señorita', artist: 'Los Relámpagos', year: '1974', peak_chart_position: 1 };
  await merge('not json', 'Could not parse the response');
  for (const wrong of [{ name: 'Neon Harbour' }, { artist: 'Someone' }, { id: 2 }, { year: 1983 }, { year: undefined }, { peak_chart_position: 0 }, otherBatch]) {
    await merge([fourth, { ...first, ...wrong }], 'Import stopped');
  }
  assert.equal(await page.get('@Song 1 release date', 'value'), '06/1984');
  await merge(`\`\`\`json\n${JSON.stringify([first, fourth])}\n\`\`\``, 'Imported 2 selected data values across 2 songs.');
  assert.deepEqual((await dates(page)).slice(0, 4), ['1983', '02/2001', '03/2019', '1967']);
  await savedCards(page, 'Neon Harbor', { release_date: '1983', peak_chart_position: 7 });
});

test('Create: release dates are looked up after a confirmation, one per second', async page => {
  await page.loadPlaylist();
  await page.click('@Card design', '@Look up release years');
  await page.see('all 8 songs', '#data-pull-confirm');
  await page.click('#data-pull-cancel');
  await page.hidden('#data-pull-confirm');
  assert.deepEqual(await page.requests('musicbrainz'), []);
  await page.click('@Look up release years', '@Replace data');
  await page.shown('[role="progressbar"]');
  await page.see('Done: 4 songs updated, 1 without a match.', '#data-pull-status');
  assert.deepEqual(await dates(page), ['11/1983', '02/2001', '03/2019', '1966', '09/1991', '04/2003', '12/1974', '08/2012']);
  const times = (await page.requests('musicbrainz')).map(({ time }) => time);
  assert.ok(times.slice(1).every((time, index) => time - times[index] > 990), `requests at ${times}`);
});

test('Create: lookups report songs without a match and services that are down', async page => {
  const lookUp = async (name, result) => {
    await page.click('@Card design', name, '@Replace data');
    await page.see(result, '#data-pull-status');
  };
  await page.loadPlaylist();
  await page.click('@Card design', datapoint('word-count'), '@Card design');
  await lookUp('@Look up word counts', 'Done: 7 songs updated, 1 without a match.');
  assert.deepEqual(await page.values('#song-rows [data-field="word-count"]'), ['101', '102', '103', '104', '105', '', '107', '108']);
  await openWithSongs(page, 2, '&mock=mberror');
  await lookUp('@Look up release years', 'Done: 0 songs updated, 2 could not be looked up.');
  await page.open(`${SAVED}&mock=nomatch`);
  await lookUp('@Look up release years', 'Done: 0 songs updated, 2 without a match.');
  assert.deepEqual(await dates(page), ['06/1984', '02/2001']);
});

test('Create: Download makes a one-sided PDF and leaves the list alone', async page => {
  await page.loadPlaylist();
  const list = () => page.eval(() => [document.getElementById('song-list').innerText, document.getElementById('song-list').offsetTop,
    document.querySelector('[data-role="song-row"]').isSameRow]);
  await page.eval(() => { document.querySelector('[data-role="song-row"]').isSameRow = true; });
  const before = await list();
  const pages = await downloadPdf(page);
  assert.deepEqual(await list(), before);
  // Squares of 52.5 mm in the order front, QR, front, QR.
  assert.equal(pages.length, 1);
  assert.deepEqual([1, 54, 106, 159].map(x => pages[0](x, 1)), ['#e8f1f8', '#ffffff', '#f8e9e9', '#ffffff']);
  assert.deepEqual([1, 106].map(x => pages[0](x, 209)), ['#f8e9e9', '#f1f0d9']); // songs 7 and 8
  assert.equal(pages[0](1, 211), '#ffffff');
  await page.click('@Deselect all visible songs', '@Download');
  await page.see('Select at least one song to download.', '#status');
});

test('Create: two-sided, spaced and cover PDFs have mirrored backs and the right pages', async page => {
  await page.loadPlaylist();
  await page.click('@Card design', '#duplex-mode', '#cover-mode');
  const [, backOneField] = await downloadPdf(page);
  await page.click(datapoint('duration'));
  const [front, back, ...more] = await downloadPdf(page);
  assert.equal(more.length, 0);
  // The cover comes first; both sides use several diagonal pastel stripes.
  const stripeSamples = color => new Set(Array.from({ length: 9 }, (_, index) => color(5 + index * 5, 5 + index * 5)));
  assert.ok(stripeSamples(front).size > 1);
  // The cover's back is in the last column, behind its front.
  const coverBack = (x, y) => back(157.5 + x, y);
  assert.ok(stripeSamples(coverBack).size > 1);
  const bottomRightStripeSamples = color => new Set(Array.from({ length: 5 }, (_, index) =>
    color(32 + index * 3, 35 + index * 2)
  ));
  assert.ok(bottomRightStripeSamples(front).size > 1);
  assert.ok(bottomRightStripeSamples(coverBack).size > 1);
  const instructionPixelsChanged = Array.from({ length: 25 }, (_, y) => Array.from({ length: 25 }, (_, x) =>
    coverBack(2 + x * 2, 2 + y * 2) !== backOneField(159.5 + x * 2, 2 + y * 2)
  ).filter(Boolean).length).reduce((sum, changed) => sum + changed, 0);
  assert.ok(instructionPixelsChanged > 10);
  // The ninth card is alone in the third row, with its QR code in the last column.
  const printed = color => [0, 1, 2, 3].filter(column => Array.from({ length: 50 }, (_, x) => color(column * 52.5 + x + 1, 131)).some(value => value !== '#ffffff'));
  assert.deepEqual([printed(front), printed(back)], [[0], [3]]);
  // 24 songs and the cover: 20 per sheet two-sided, 10 per page one-sided.
  await openWithSongs(page, 24);
  await page.click('@Card design', '#spacing-mode', '#color-mode');
  const spaced = await downloadPdf(page);
  assert.deepEqual([spaced.length, spaced[0](1, 1)], [4, '#ffffff']);
  await page.click('#duplex-mode');
  assert.equal((await downloadPdf(page)).length, 3);
});

test('Create: song previews play one at a time', async page => {
  await page.loadPlaylist();
  await page.click('@Play preview of Neon Harbor');
  await page.shown('@Pause preview of Neon Harbor');
  await page.click('@Play preview of Dust and Copper');
  await page.shown('@Pause preview of Dust and Copper', '@Play preview of Neon Harbor');
  await page.until(() => document.querySelectorAll('[data-mock-state$=" playing"]').length === 1); // see dev/spotify-iframe-api.js
  await page.click('@Pause preview of Dust and Copper');
  await page.shown('@Play preview of Dust and Copper');
});

test('Create: explains why a playlist did not load, and waits when Spotify is busy', async page => {
  page.allowErrors(/Supabase/);
  for (const [mock, message] of [['403', 'You do not have access to this playlist.'], ['500', 'Could not load playlist (503).'],
    ['dberror', 'Could not verify card ownership in Supabase']]) {
    await page.open(`/create/?new=1&mock=${mock}`);
    await page.fill({ '#playlist-url': PLAYLIST_URL });
    await page.click('#generate');
    await page.see(message, '#status');
    await page.shown('#generate:enabled');
  }
  // An account that is not on the allowlist can be exchanged.
  await page.open('/create/?new=1&mock=unregistered');
  await page.fill({ '#playlist-url': PLAYLIST_URL });
  await page.click('#generate');
  await page.see('This Spotify account is not approved for Chrono.', '#status');
  await page.leave('@Use another account');
  assert.match(await page.eval(() => location.search), /show_dialog=true/);
  await page.loadPlaylist('&mock=429');
  const [first, second] = await page.requests('/items');
  assert.ok(second.time - first.time >= 2000, 'Retry-After was ignored');
  await waitForRows(page, SONGS);
});

test('Create: works with a database that was not updated', async page => {
  await page.loadPlaylist('&mock=oldschema');
  await page.click('@Card design', '@Add your own datapoint');
  await page.fill({ '#custom-data-name': 'Mood' });
  await page.click('@Add datapoint');
  await page.fill({ '@Song 1 Mood': 'Happy' });
  await page.see('Not saved to the database: your own datapoints are only kept in this browser');
  await page.open(`${SAVED}&mock=ok`); // after the update, the values are saved after all
  assert.equal(await page.get('@Song 1 Mood', 'value'), 'Happy');
  await page.until(() => localStorage.getItem('chrono.mock.supabase.cards').includes('"value":"Happy"'));
});

test('Create: signs in to Spotify again and then loads the playlist', async page => {
  await page.open('/create/?new=1&mock=401');
  await page.fill({ '#playlist-url': PLAYLIST_URL });
  await page.click('#generate', '#mock-cancel');
  await page.see('Spotify sign-in was cancelled or could not be verified.', '#status');
  assert.equal(await page.get('#playlist-url', 'value'), PLAYLIST_URL);
  await page.click('#generate', '#mock-approve');
  await waitForRows(page, SONGS);
  assert.doesNotMatch(await page.eval(() => location.search), /code=|state=/);
});

test('Create: says so when the browser storage is blocked', async page => {
  await page.beforeLoad(() => ['getItem', 'setItem', 'removeItem'].forEach(name => {
    const original = Storage.prototype[name];
    Storage.prototype[name] = function (...args) {
      if (!new Error().stack.includes('/dev/mocks.js')) throw new Error('blocked');
      return original.apply(this, args);
    };
  }));
  await page.open('/create/?new=1');
  await page.fill({ '#playlist-url': PLAYLIST_URL });
  await page.click('#generate');
  await page.see('Browser storage is unavailable.', '#status');
});
