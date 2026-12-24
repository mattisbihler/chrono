# Tests

```bash
node --test dev/tests/*.test.mjs                                          # everything, about a minute
node --test dev/tests/unit.test.mjs dev/tests/player.test.mjs             # only unit tests, under a second
node --test --test-name-pattern="Game" dev/tests/app.test.mjs             # only browser tests with this name
```

They use the test runner of Node.js; there is nothing to install. Requirements:

- Node.js 22.7 or newer.
- Google Chrome or Chromium for the browser tests. They start it without a window and with an empty profile, so your own Chrome is not touched.
- Internet access for the browser tests: fonts and libraries come from their CDNs. Everything else is mocked, see [mock.md](mock.md).

`.github/workflows/test.yml` runs all tests for every pull request; it can also be started by hand.

## What is covered

| File in `dev/tests/` | Content |
| :--- | :--- |
| `unit.test.mjs` | Shared modules in `js/`: formats, datapoints, database access, saved playlists, export files, storage, Spotify requests and sign-in, both languages complete; the staging label of the site build |
| `player.test.mjs` | `play/player.js`, `play/web-player.js` and `play/devices.js` with a fake Spotify and mocked time |
| `app.test.mjs` | Starts the browser tests in the files below |
| `landing.mjs`, `create.mjs`, `play.mjs`, `game.mjs` | What a user does on each page, including saved data, the PDF and error cases |
| `backup.mjs` | Export, import and playlists changed in another tab |
| `screens.mjs` | Every main screen in five window sizes: nothing cut off, covered or without a name for screen readers |
| `browser.mjs` | Not a test: starts the mock server and Chrome, and has the helpers |

Every browser test also fails on console errors and on requests to unexpected hosts.

**Not covered**, so check it yourself when you change it: how things look, real Spotify accounts and devices, the real database, printing, and real phones (camera, motion sensor, Safari).

## Settings

Environment variables for the browser tests:

- `CHROME_PATH`: the browser to use, if Chrome is not found.
- `CHRONO_ROOT`: another copy of the repository to test, for example an old version to compare with. It needs its own `dev/server.mjs`.
- `CHRONO_SCREENSHOTS`: a folder for pictures of failed tests.

```bash
CHRONO_SCREENSHOTS=/tmp/chrono-failed node --test dev/tests/app.test.mjs
```

## Adding a test

- For a calculation or a shared module, add a `test(…)` to `unit.test.mjs`.
- For something a user does, add it to the file of the page. Extend an existing test when it already walks through that part; every test loads its own page and takes a few seconds.

```js
test('Play: the card can be turned over', async page => {
  await page.open('/play/?id=MockCard01');       // error cases: &mock=sdkfail, see mock.md
  await page.click('@Turn over card');           // "@Name" finds a visible control by its accessible name
  await page.see('…');                           // waits until this text is on the page
});
```

- Every test gets an empty browser storage. `page.loadPlaylist()` loads the test playlist on the create page.
- Test what the user sees and what is saved, not how the code does it. Wait with `page.shown`, `page.see` or `page.until`, never for a fixed time.
- When a test causes console errors on purpose, allow them with `page.allowErrors(/…/)`.
- The other helpers are explained in `browser.mjs`.
