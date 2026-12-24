import assert from 'node:assert/strict';
import { test } from './browser.mjs';

const SIZES = [[320, 568], [375, 812], [812, 375], [820, 1180], [1440, 900]];
const CONTROLS = ['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'spinbutton', 'slider', 'DisclosureTriangle'];

// Screens with the steps that open them.
const SCREENS = {
  landing: async page => {
    await page.loadPlaylist();
    await page.leave('@Back to home');
    await page.shown('@Chrono Mock Mix');
  },
  create: async page => {
    await page.loadPlaylist();
    await page.click('@Card design', '@AI research', '@Song statistics', '@Show filters', '[data-card-data][value="earnings"]',
      '#cover-mode', '@Add your own datapoint', '@Copy batch research prompt');
    await page.shown('#ai-years', '[data-role="card-preview"] canvas');
  },
  play: async page => {
    page.allowErrors(/Spotify playback request failed/);
    await page.open('/play/?id=MockCard04&mock=sdkfail');
    await page.see('Could not connect to Spotify.', '#message');
  },
  settings: async page => {
    await page.open('/play/#settings');
    await page.click('@Whole song');
    await page.shown('@Seconds to play');
  },
  'game setup': async page => {
    await page.loadPlaylist();
    await page.leave('@Play without cards');
    await page.shown('#game-setup-view');
  },
  game: async page => {
    await SCREENS['game setup'](page);
    await page.click('@Start game');
    await page.shown('@Pause');
  }
};

// Controls outside the window or covered by something else. Rows that scroll sideways may be wider than the window.
function layoutProblems() {
  const scrolls = element => element !== document.body && (['auto', 'scroll'].includes(getComputedStyle(element).overflowX) || scrolls(element.parentElement));
  const problems = document.documentElement.scrollWidth > innerWidth ? [`the page is ${document.documentElement.scrollWidth} px wide`] : [];
  for (const control of document.querySelectorAll('button, a, input, select, textarea, summary')) {
    if (!testing.isVisible(control) || scrolls(control.parentElement)) continue;
    const { left, right } = control.getBoundingClientRect();
    if (left < -0.5 || right > innerWidth + 0.5) problems.push(`${testing.nameOf(control)}: from ${left} to ${right}`);
    else if (!control.disabled && !testing.aim(control)) problems.push(`${testing.nameOf(control)} is covered`);
  }
  return problems;
}

for (const [name, openScreen] of Object.entries(SCREENS)) {
  test(`Screen: ${name} fits all window sizes and names its controls`, async page => {
    await openScreen(page);
    assert.deepEqual((await page.accessibility()).filter(({ role, name: label }) => CONTROLS.includes(role) && !label), []);
    for (const [width, height] of SIZES) {
      await page.viewport(width, height);
      await page.eval(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      assert.deepEqual(await page.eval(layoutProblems), [], `at ${width}x${height}`);
    }
  });
}

test('Screen: the top bar is as wide on every page of a large window', async page => {
  await page.viewport(1440, 900);
  const left = async path => {
    await page.open(path);
    return page.until(() => [...document.querySelectorAll('.back')].find(testing.isVisible)?.getBoundingClientRect().left);
  };
  const landing = await left('/');
  assert.equal(await left('/play/#settings'), landing);
  assert.equal(await left('/create/?new=1'), landing);
});
