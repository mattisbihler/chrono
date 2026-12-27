import assert from 'node:assert/strict';
import { test } from './browser.mjs';

const CARD = '/play/?id=MockCard01'; // Neon Harbor by The Velvet Static, 1984
const SONG = /Neon|Velvet|1984|4:01/;
const names = async page => (await page.accessibility()).map(({ name }) => name).join('\n');
const plays = page => page.requests('/me/player/play');
const waitForPlays = (page, count) => page.until(wanted => testing.requests.filter(({ url }) => url.includes('/me/player/play')).length >= wanted, count);
const musicShown = page => page.until(() => document.getElementById('equalizer').ariaHidden === 'false');
const waitForCard = (page, id) => page.until(wanted => location.search === `?id=${wanted}`, id);
const expectPlaybackErrors = page => page.allowErrors(/Spotify playback request failed/);

test('Play: a card link plays the song and shows it only on the turned-over card', async page => {
  await page.open(CARD);
  await page.shown('@Play'); // while it loads
  await page.shown('@Pause');
  await musicShown(page);
  const [{ url, body }] = await plays(page);
  assert.match(url + body, /device_id=mock-chrono.*spotify:track:MockTrack0000000000001/); // in the page itself
  assert.doesNotMatch(await names(page) + await page.eval(() => document.title + document.body.innerText), SONG);
  await page.click('@Pause');
  await page.shown('@Play');
  await page.click('@Play', '@Pause', '@Turn over card');
  await page.shown('@Turn card back');
  assert.match(await names(page), /Front of Neon Harbor by The Velvet Static\. Release date: 1984, Song length: 4:01, Spotify streams: 1\.3M/);
  await page.click('@Turn card back');
  await page.shown('@Turn over card');
  assert.doesNotMatch(await names(page), SONG);
  await page.open('/play/?id=MockCard05'); // its streams are stored, but not selected
  await page.click('@Turn over card');
  assert.match(await names(page), /Midnight Arcade by Synth Cartel\. Release date: 1991, Song length: 4:23, Mood: Nostalgic, Country: Iceland$/m);
});

test('Play: scans one card after the other', async page => {
  await page.open('/play/?mockcam=MockCard02');
  await waitForCard(page, 'MockCard02');
  assert.match((await plays(page))[0].body, /MockTrack0000000000003/);
  await page.eval(() => sessionStorage.setItem('chrono.mock.camera', 'MockCard03'));
  await page.click('@Next Card');
  await waitForCard(page, 'MockCard03');
  assert.doesNotMatch(await names(page), /Dust and Copper/);
});

test('Play: a song that does not start is not scanned again and again', async page => {
  expectPlaybackErrors(page);
  await page.beforeLoad(() => { // the code of a plain Spotify song stays in view of the camera
    window.BarcodeDetector = class {
      static async getSupportedFormats() { return ['qr_code']; }
      async detect() { return [{ rawValue: 'https://open.spotify.com/track/MockTrack0000000000001' }]; }
    };
  });
  await page.open('/play/?mock=403');
  await page.see('Spotify Premium is required for playback.', '#message');
  await page.shown('#scan');
  await new Promise(done => setTimeout(done, 2500));
  assert.equal((await page.requests('/me/player/play')).length, 0);
});

test('Play: explains unknown cards, a missing camera, database and Premium', async page => {
  page.allowErrors(/Chrono card|Spotify/);
  for (const [address, message] of [
    ['?mock=nocamera', 'Camera access is unavailable.'],
    ['?mock=ok&mockcam=Unknown123', 'No Chrono card was found for this ID.'],
    ['?id=Unknown123', 'No Chrono card was found for this ID.'],
    ['?id=nonsense&mockcam=nonsense', 'does not contain a valid Chrono card ID'],
    ['?id=MockCard01&mock=dberror&mockcam=MockCard01', 'Could not load this card.'],
    ['?id=MockCard01&mock=403', 'Spotify Premium is required for playback.']
  ]) {
    await page.open(`/play/${address}`);
    await page.see(message, '#message');
    await page.shown('#scan');
  }
});

test('Play: without a connection to Spotify it says so, and Play tries again', async page => {
  expectPlaybackErrors(page);
  await page.open(`${CARD}&mock=sdkfail`);
  await page.see('Could not connect to Spotify.', '#message');
  await page.shown('@Play');
  assert.equal(await page.eval(() => document.getElementById('equalizer').ariaHidden), 'true');
  assert.deepEqual(await plays(page), []);
  await page.eval(() => sessionStorage.removeItem('chrono.mock.scenario'));
  await page.open(CARD);
  await page.shown('@Pause');
});

test('Play: a browser that wants a tap starts the music with Play', async page => {
  await page.open(`${CARD}&mock=autoplayblocked`);
  await waitForPlays(page, 1);
  await musicShown(page);
  await page.shown('@Play');
  assert.equal(await page.get('#message', 'textContent'), ''); // the button says it
  await page.click('@Play');
  await page.shown('@Pause');
  await musicShown(page);
  assert.equal(await page.get('#message', 'textContent'), '');
  assert.equal((await plays(page)).length, 1); // the song was already there
});

test('Play: goes on after a break in which Spotify forgot the song', async page => {
  await page.open(`${CARD}&mock=longpause`);
  await musicShown(page);
  await new Promise(done => setTimeout(done, 1200));
  await page.click('@Pause', '@Play');
  await waitForPlays(page, 2);
  await musicShown(page);
  await page.shown('@Pause');
  assert.ok(JSON.parse((await plays(page)).at(-1).body).position_ms > 500, 'the song started over');
  assert.equal(await page.get('#message', 'textContent'), '');
});

test('Play: signs in again when the last sign-in did not allow the player', async page => {
  await page.open('/play/?mock=ok');
  await page.eval(() => localStorage.setItem('scope', 'user-modify-playback-state'));
  await page.open(CARD);
  await page.shown('#mock-approve');
  assert.match(await page.eval(() => decodeURIComponent(location.search)), /scope=streaming\+user-read-email\+user-read-private/);
  await page.click('#mock-approve');
  await waitForCard(page, 'MockCard01');
  await page.shown('@Pause');
});

test('Play: refreshes the sign-in, waits when Spotify is busy, and tries again when nothing plays', async page => {
  await page.open(`${CARD}&mock=401`);
  await page.shown('@Pause');
  assert.equal((await page.requests('/api/token')).length, 1);
  await page.open(`${CARD}&mock=429`);
  await page.shown('@Pause');
  const [first, second] = await plays(page);
  assert.ok(second.time - first.time >= 2000, 'Retry-After was ignored');
  await page.open(`${CARD}&mock=silentplay`);
  await waitForPlays(page, 2);
  await musicShown(page);
});

test('Play: shows no error while the song plays, whatever Spotify answers', async page => {
  for (const mock of ['lateplayer', 'relinked']) {
    await page.open(`${CARD}&mock=${mock}`);
    await musicShown(page);
    await page.until(() => document.getElementById('pause-icon').textContent === 'pause' && !document.getElementById('message').textContent);
  }
});

test('Play: signs in with another account, or explains that it was cancelled', async page => {
  expectPlaybackErrors(page);
  const changeAccount = async () => {
    await page.open(`${CARD}&mock=unregistered,nocamera`);
    await page.see('This Spotify account is not approved for Chrono.', '#message');
    await page.shown('#play');
    await page.click('@Use another account');
    await page.shown('#mock-approve');
  };
  await changeAccount();
  assert.match(await page.eval(() => decodeURIComponent(location.search)),
    /client_id=mock-client-id&.*redirect_uri=http:\/\/localhost:\d+\/play\/&code_challenge_method=S256&.*show_dialog=true/);
  await page.eval(() => sessionStorage.removeItem('chrono.mock.scenario'));
  await page.click('#mock-approve');
  await waitForCard(page, 'MockCard01');
  await page.shown('@Pause');
  await changeAccount();
  await page.click('#mock-cancel');
  await page.see('Spotify sign-in was cancelled.', '#message');
  await page.open('/play/?code=forged&state=forged');
  await page.see('Spotify sign-in could not be verified.', '#message');
});

test('Play: the scanner also looks closer at the middle of the picture', async page => {
  await page.beforeLoad(() => {
    delete window.BarcodeDetector;
    window.scannedSizes = [];
    const { drawImage } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
      if (source instanceof HTMLVideoElement) window.scannedSizes.push(args[2]);
      return drawImage.call(this, source, ...args);
    };
    window.jsQR = () => null; // nothing is ever found, so scanning goes on
  });
  await page.open('/play/');
  const sizes = await page.until(() => window.scannedSizes.length > 3 && window.scannedSizes);
  assert.deepEqual([...new Set(sizes)].sort((a, b) => a - b), [312, 480]); // of the 640 x 480 mock camera
});

test('Play: a card whose song is gone can be fixed in the browser that made it', async page => {
  expectPlaybackErrors(page);
  const link = number => ({ '[data-role="fix-link"]': `https://open.spotify.com/track/MockTrack000000000000${number}` });
  await page.open(`${CARD}&mock=trackgone`);
  await page.see('Spotify no longer has the song behind this card. To fix the card, open it in the browser', '#message');
  await page.hidden('@Fix card');
  await page.loadPlaylist();
  await page.leave('@Back to home');
  const id = await page.eval(() => JSON.parse(localStorage.getItem('chrono.playlistLibrary')).playlists[0].state.songs[0].id);
  await page.open(`/play/?id=${id}`);
  await page.click('@Fix card');
  await page.fill({ '[data-role="fix-link"]': 'https://example.com' });
  await page.click('@Save and play');
  await page.see('Enter a Spotify song link');
  await page.fill(link(1));
  await page.see('Spotify does not have this song');
  await page.fill(link(5));
  await page.see('Found: Midnight Arcade – Synth Cartel');
  await page.click('@Also update the datapoints');
  await page.fill({ '@Release date': 'soon' });
  await page.click('@Save and play');
  await page.see('Release date must be a year (YYYY) or a date (MM/YYYY).');
  await page.fill({ '@Release date': '9/1991' });
  await page.click('@Save and play');
  await page.shown('@Pause');
  const card = await page.eval(wanted => JSON.parse(localStorage.getItem('chrono.mock.supabase.cards')).find(item => item.id === wanted), id);
  assert.deepEqual([card.spotify_id, card.title, card.release_date], ['MockTrack0000000000005', 'Neon Harbor', '09/1991']);
  await page.open('/create/?playlist=MockPlaylist01');
  assert.equal(await page.get('@Song 1 release date', 'value'), '09/1991');
});

test('Settings: plays on the chosen Spotify device, and on this one again', async page => {
  await page.open(CARD);
  await musicShown(page);
  await page.click('@Play settings');
  const options = () => [...document.getElementById('device-select').options].map(option => option.text);
  await page.until(() => document.getElementById('device-select').options.length > 1);
  assert.deepEqual(await page.eval(options), ['This device', 'Mock Speaker', 'Mock Phone · phone']); // no restricted TV, no Chrono
  await page.choose('#device-select', 'mock-speaker');
  await waitForPlays(page, 2); // the music moves there
  const moved = (await plays(page)).at(-1);
  assert.match(moved.url, /device_id=mock-speaker/);
  assert.ok(JSON.parse(moved.body).position_ms > 0, 'the song started over');
  await page.click('@Back to play', '@Pause', '@Play', '@Pause');
  await page.shown('@Play');
  assert.equal((await page.requests('/me/player/pause?device_id=mock-speaker')).length, 2); // and nothing was sent twice
  assert.equal((await plays(page)).length, 3);
  await page.open(CARD); // the choice stays
  await musicShown(page);
  assert.match((await plays(page)).at(-1).url, /device_id=mock-speaker/);
  await page.click('@Play settings');
  await page.until(() => document.getElementById('device-select').value === 'mock-speaker');
  await page.choose('#device-select', 'own');
  await waitForPlays(page, 2);
  assert.match((await plays(page)).at(-1).url, /device_id=mock-chrono/);
});

test('Settings: a chosen device that is gone says so, and gives way to this one', async page => {
  expectPlaybackErrors(page);
  await page.open('/play/#settings');
  await page.shown('#play-settings');
  await page.eval(() => localStorage.setItem('chrono.playDevice', 'mock-gone'));
  await page.open(CARD);
  await page.see('That Spotify device is unavailable.', '#message');
  await page.click('@Play settings');
  await page.until(() => document.getElementById('device-select').value === 'own' &&
    localStorage.getItem('chrono.playDevice') === 'own');
  await page.click('@Back to play', '@Play');
  await page.shown('@Pause');
  assert.match((await plays(page)).at(-1).url, /device_id=mock-chrono/);
});

test('Settings: stay open while a card loads and starts', async page => {
  await page.open(`${CARD}&mock=slow`);
  await page.click('@Play settings');
  await waitForPlays(page, 1);
  await page.until(() => !document.getElementById('play-settings').hidden && document.getElementById('pause-icon').textContent === 'pause');
  await page.click('@Back to play');
  await page.shown('@Pause');
  await waitForCard(page, 'MockCard01');
});

test('Settings: closed while a card loads, they leave no camera running behind the card', async page => {
  await page.open(`${CARD}&mock=slow&mockcam=nonsense`);
  await page.click('@Play settings', '@Back to play');
  await page.shown('@Pause');
  assert.equal(await page.eval(() => document.getElementById('video').srcObject), null);
  await page.hidden('#scan');
});

test('Settings: a play length stops the song, and Play starts it again', async page => {
  await page.open('/play/#settings');
  await page.click('@Whole song');
  await page.fill({ '@Seconds to play': '0' });
  await page.see('Not saved: enter a whole number from 1 to 3600.');
  await page.fill({ '@Seconds to play': '1' });
  await page.open('/play/#settings');
  assert.equal(await page.get('@Seconds to play', 'value'), '1');
  await page.open(CARD);
  await page.see('Time is up. Press play to hear the start again.');
  await page.click('@Play');
  await waitForPlays(page, 2);
  assert.doesNotMatch((await plays(page))[1].body, /position_ms/);
});

test('Settings: the turned-over card offers the whole song after a play length', async page => {
  await page.open('/play/#settings');
  await page.click('@Whole song');
  await page.fill({ '@Seconds to play': '1' });
  await page.open(CARD);
  await page.see('Time is up.');
  await page.hidden('@Play whole song'); // only on the turned-over card
  await page.click('@Turn over card', '@Play whole song');
  await page.shown('@Pause');
  await page.hidden('@Play whole song');
  assert.equal(await page.get('#message', 'textContent'), '');
  assert.ok(JSON.parse((await plays(page))[0].body).uris, 'no song was sent');
  await new Promise(done => setTimeout(done, 1500));
  await page.shown('@Pause'); // the play length does not stop it again
  assert.equal((await plays(page)).length, 1); // it went on instead of starting over
});

test('Play: the marker on the turned-over card moves to another place in the song', async page => {
  const slide = share => page.eval(value => {
    const slider = document.querySelector('[data-role="play-card-seek"]');
    slider.value = value;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  }, share);
  const position = () => page.eval(() => Number(document.querySelector('[data-role="play-card-seek"]').value));
  await page.open(CARD);
  await musicShown(page);
  assert.doesNotMatch(await names(page), /Position in the song/); // not on the back
  await page.click('@Turn over card');
  await page.shown('@Position in the song');
  await slide(0.5);
  await new Promise(done => setTimeout(done, 3000)); // the player is read again
  assert.ok(await position() >= 0.5);
  await page.click('@Pause');
  await slide(0.1);
  await new Promise(done => setTimeout(done, 3000));
  assert.ok(Math.abs(await position() - 0.1) < 0.02);
  await page.shown('@Play');
  await page.open('/play/#settings');
  await page.shown('#play-settings');
  await page.eval(() => localStorage.setItem('chrono.playDevice', 'mock-speaker'));
  await page.open(CARD);
  await musicShown(page);
  await page.click('@Turn over card');
  // A speaker says a little later how long the song is.
  await page.until(() => testing.requests.some(({ url }) => url.endsWith('/me/player?market=from_token')));
  await new Promise(done => setTimeout(done, 500));
  await slide(0.5);
  await page.until(() => testing.requests.some(({ url }) => url.includes('/me/player/seek?position_ms=1')));
});

test('Settings: full screen comes back with the next tap, and leaving it turns the setting off', async page => {
  await page.open('/play/#settings');
  await page.shown('#play-settings');
  await page.hidden('@Full screen'); // only for touch screens
  await page.beforeLoad(() => {
    const original = window.matchMedia;
    window.matchMedia = query => (query === '(any-pointer: coarse)' ? { matches: true } : original.call(window, query));
  });
  await page.reload();
  const isFull = wanted => page.until(state => Boolean(document.fullscreenElement) === state, wanted);
  await page.click('@Full screen');
  await isFull(true);
  await page.reload();
  await isFull(false);
  await page.click('#play-settings .settings-title');
  await isFull(true);
  await page.eval(() => document.exitFullscreen());
  await page.until(() => localStorage.getItem('chrono.fullscreen') === 'false');
  assert.equal(await page.get('@Full screen', 'checked'), false);
});

test('Settings: say whether the phone can be turned over, also when that is known at once', async page => {
  await page.open('/play/?mock=motionpermission#settings'); // like iPhones
  await page.see('When enabled, turn the screen face down to start playback.');
  await page.beforeLoad(() => { delete window.DeviceOrientationEvent; });
  await page.open('/play/?mock=ok#settings');
  await page.see('Unavailable: this device has no accessible motion sensor.');
});

test('Settings: the music waits until the phone is turned over', async page => {
  const turnOn = async mock => {
    await page.open(`/play/?mock=${mock}#settings`);
    await page.click('[data-role="flip-to-play"]:enabled');
    await page.until(() => localStorage.getItem('chrono.flipToPlay') === 'true');
    await page.open(CARD);
  };
  const turnPhoneOver = async () => {
    await page.see('Turn your phone face down to start playback.', '#message');
    assert.deepEqual(await plays(page), []);
    await page.key('f'); // see ?mock=motion in docs/mock.md
    await page.shown('@Pause');
  };
  await page.open('/play/#settings');
  await page.see('Unavailable: this device has no accessible motion sensor.');
  assert.equal(await page.get('[data-role="flip-to-play"]', 'disabled'), true);
  await turnOn('motion');
  await turnPhoneOver();
  await page.eval(() => localStorage.removeItem('chrono.flipToPlay'));
  await turnOn('motionpermission');
  await page.see('Your browser needs your permission', '#message'); // forgotten since the settings page
  await page.click('@Play settings', '@Back to play'); // must not remove the question on the card
  await page.click('@Allow motion sensor');
  await turnPhoneOver();
  await page.open(`${CARD}&mock=motiondenied`);
  await page.click('@Allow motion sensor');
  await page.see('Motion sensor access was denied.', '#message');
});

test('Play: reconnects silently after a short drop', async page => {
  await page.open(`${CARD}&mock=connectiondrop`);
  await musicShown(page);
  await page.eval(() => {
    window.messages = '';
    const message = document.getElementById('message');
    new MutationObserver(() => { window.messages += message.textContent; }).observe(message, { childList: true, characterData: true, subtree: true });
  });
  await waitForPlays(page, 2);
  await musicShown(page);
  const { body } = (await plays(page)).at(-1);
  assert.ok(JSON.parse(body).position_ms > 1000, 'the song started over');
  assert.equal(await page.eval(() => window.messages), '');
});

test('Play: says so when the connection stays lost, and continues with Play', async page => {
  expectPlaybackErrors(page);
  await page.open(`${CARD}&mock=connectionlost`);
  await musicShown(page);
  await page.see('Could not connect to Spotify.', '#message');
  await page.click('@Play');
  await page.shown('@Pause');
});
