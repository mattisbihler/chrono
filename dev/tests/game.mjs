import assert from 'node:assert/strict';
import { test } from './browser.mjs';

const YEARS = [1984, 2001, 2019, 1967, 1991, 2003, 1975, 2012]; // of the mock songs 1 to 8

async function openSetup(page) {
  await page.loadPlaylist();
  await page.leave('@Play without cards');
  await page.shown('#game-setup-view');
}

// Waits until song number `count` since the page was loaded plays. Returns its year and the years in the team's timeline.
async function nextSong(page, count) {
  const body = await page.until(wanted => {
    const played = testing.requests.filter(({ url }) => url.includes('/me/player/play'));
    return played.length === wanted && played.at(-1).body;
  }, count);
  await page.shown('@Pause');
  const timeline = await page.eval(() => [...document.querySelectorAll('[role="slider"] [role="img"]')].map(card => parseInt(card.ariaLabel, 10)));
  return { year: YEARS[body.match(/MockTrack0*(\d+)/)[1] - 1], timeline };
}

// Moves the timeline to a right or wrong position with the arrow keys and confirms it.
async function place(page, { year, timeline }, correct) {
  const right = timeline.filter(other => other < year).length;
  const wanted = correct ? right : (right + 1) % (timeline.length + 1);
  const slot = () => page.eval(() => Number(document.querySelector('[role="slider"]').ariaValueNow));
  for (let now = await slot(); now !== wanted; now = await slot()) await page.key(now < wanted ? 'ArrowRight' : 'ArrowLeft');
  await page.click('@Confirm position');
}

// Waits until the row at the top highlights this team with its number of cards.
const seeTurn = (page, text) => page.see(text, '[data-role="game-turn"] [aria-current="true"]');
// What a screen reader is told about a turn, and the frame around the card.
const seeResult = async (page, text) => {
  await page.see(text, '[data-role="game-announcement"]');
  await page.until(name => document.querySelector('[data-role="play-card"]').classList.contains(name), `is-${text.toLowerCase()}`);
};

test('Game: teams take turns until one has enough cards', async page => {
  await openSetup(page);
  assert.equal(await page.get('@Cards to win', 'value'), '10');
  await page.fill({ '@Name of Team 1': 'Ada', '@Cards to win': '1' });
  await page.click('@Start game');
  await page.see('enter a whole number from 2 to 100');
  await page.fill({ '@Cards to win': '3' });
  await page.click('@Start game');
  await seeTurn(page, 'Ada 1');
  await page.see('Ada 1 Team 2 1', '[data-role="game-turn"]');
  const first = await nextSong(page, 1);
  await page.hidden('@Turn over card', '@Next Card');
  assert.ok(!(await page.accessibility()).some(({ name }) => name.includes(first.year)), 'the song is given away');
  await place(page, first, true);
  await seeResult(page, 'Correct');
  await seeTurn(page, 'Ada 2');
  assert.equal(await page.get('#message', 'textContent'), ''); // the frame says enough
  const slot = () => page.get('[role="slider"]', 'ariaValueNow');
  const chosen = await slot();
  assert.ok((await page.accessibility()).some(({ name }) => name.includes(`Release date: ${first.year}`)), 'the card is not turned over');
  assert.equal((await page.requests('/me/player/play')).length, 1); // the next song waits for Continue
  const shownCards = () => page.eval(() => document.querySelectorAll('[role="slider"] [role="img"]').length);
  assert.equal(await shownCards(), first.timeline.length); // the timeline changes only after Continue
  await page.click('@Continue');
  await seeTurn(page, 'Team 2 1');
  await place(page, await nextSong(page, 2), false);
  await seeResult(page, 'Wrong');
  await seeTurn(page, 'Team 2 1');
  await page.click('@Continue');
  const third = await nextSong(page, 3);
  // The timeline is where the team left it: right behind the card it placed.
  assert.equal(await slot(), String(Number(chosen) + 1));
  assert.deepEqual(third.timeline, [first.year, ...first.timeline].sort());
  await place(page, third, true);
  await page.click('@Continue');
  await page.see('Ada wins with 3 cards!');
  assert.equal(await page.eval(() => document.querySelectorAll('[data-role="game-confetti"] span').length), 36);
  assert.equal(await page.eval(() => document.querySelector('#game-result-view h2')), null);
  await page.click('@New game');
  assert.equal(await page.get('@Name of Team 1', 'value'), 'Ada');
  await page.leave('@Back to playlist');
  await page.see('Chrono Mock Mix', 'h1');
});

test('Game: can be changed in the settings and continued after leaving', async page => {
  await openSetup(page);
  await page.click('@Start game');
  const song = await nextSong(page, 1);
  await page.click('@Play settings');
  await page.fill({ '@Name of Team 1': 'Grace', '@Cards to win': '5' });
  await page.click('@Back to play');
  await seeTurn(page, 'Grace 1');
  await page.reload();
  assert.deepEqual(await nextSong(page, 1), song);
  await place(page, song, true);
  await seeResult(page, 'Correct');
  await page.open('/play/#game-setup'); // left while the card was shown: the next team continues
  await page.see('Unfinished game: Chrono Mock Mix (Grace: 2 · Team 2: 1)');
  await page.click('@Continue game');
  await seeTurn(page, 'Team 2 1');
  assert.notEqual((await nextSong(page, 1)).year, song.year);
});

test('Game: explains what is missing', async page => {
  await page.open('/play/#game-setup');
  await page.see('Open a playlist and press Play without cards there.');
  await openSetup(page);
  await page.choose('#game-team-count', '8');
  await page.click('@Start game');
  await page.see('Not enough songs: this game needs at least 9, but only 8 have this datapoint.');
  await page.open('/create/?playlist=MockPlaylist01');
  await page.click('@Deselect all visible songs', '@Play without cards');
  await page.see('Select at least one song to play.');
});

test('Game: shows all timelines around the screen of a tablet, with the card in the middle', async page => {
  await page.viewport(1180, 820);
  await openSetup(page);
  await page.choose('#game-team-count', '4');
  await page.click('@Show all timelines around the screen', '@Start game');
  await nextSong(page, 1);
  assert.equal(await page.eval(() => [...document.querySelectorAll('[role="slider"]')].filter(testing.isVisible).length), 4);
  const { x, y } = await page.eval(() => testing.aim(document.querySelector('[data-role="play-card"]')));
  assert.ok(Math.abs(x - 590) < 2 && Math.abs(y - 410) < 2, `the middle of the card is at ${x}, ${y}`);
});
