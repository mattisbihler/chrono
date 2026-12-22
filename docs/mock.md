# Local mocks

Run the whole app locally without a Spotify account or a Supabase project, and without requests to MusicBrainz or LRCLIB. Use it to click through every screen and to check changes before they ship. The automatic tests use the same mocks, see [testing.md](testing.md).

```bash
node dev/server.mjs
```

Open <http://localhost:8080/>. Set `PORT` to use another port. Requires Node.js 18 or newer; nothing to install. Fonts and libraries still come from the internet.

## Files

| File | Purpose |
| :--- | :--- |
| `dev/server.mjs` | Static server (Node built-ins only) that serves the repo and rewrites a few files on the fly. Only `GET` and `HEAD`; hidden files and folders (such as `.git`) and anything outside the repository answer 403 |
| `dev/mocks.js` | Fakes for Spotify (sign-in and Web API), Supabase, MusicBrainz, LRCLIB, the camera and the motion sensor, plus the test data |
| `dev/spotify-iframe-api.js` | Silent fake of the Spotify iFrame API used by the song preview buttons on the create page |

## How it works

The files on disk stay unchanged. `dev/server.mjs` rewrites them while serving:

- **Every HTML page:** removes the Supabase CDN `<script>` and loads `/dev/mocks.js` as the first script in `<head>`, before the modules of the app.
- **`js/supabase.js`:** replaces `YOUR_SUPABASE_URL` and `YOUR_SUPABASE_PUBLISHABLE_KEY` with mock values.
- **`create/app.js` and `play/app.js`:**
  - replaces `YOUR_SPOTIFY_CLIENT_ID` with `mock-client-id`;
  - points the Spotify sign-in URL to `/dev/authorize`, a local fake consent page with **Agree** and **Cancel**;
  - `create/app.js` only: replaces the card URL prefix with `http://localhost:<port>/play/?id=`, and the Spotify iFrame API URL with `/dev/spotify-iframe-api.js`.

`dev/mocks.js` overrides `window.fetch` for `accounts.spotify.com/api/token`, `api.spotify.com`, `musicbrainz.org` and `lrclib.net`, and passes every other request through. It also:

- defines a fake `window.supabase.createClient` backed by `localStorage`;
- replaces `navigator.mediaDevices.getUserMedia`;
- seeds a signed-in Spotify session for both pages (`create` uses `sessionStorage`, `play` uses `localStorage`).

It does nothing unless the host is `localhost`, `127.0.0.1` or `[::1]`. A yellow **MOCK** badge in the corner shows that mocks are active.

These texts have to stay in exactly these files, not in the shared modules in `js/`. If one is renamed or moved, the server prints `[dev] <file>: "<text>" not found` when that file is served. Update the matching entry in `rewrites()` in `dev/server.mjs`.

## What is mocked

**Spotify Web API**

- `GET /v1/playlists/{id}/items`: returns items in pages of at most 5, to exercise paging.
- `GET /v1/playlists/{id}?fields=name`.
- `GET /v1/tracks/{id}`: the test song with that ID, otherwise `404`.
- `GET /v1/me/player/devices`: returns a laptop, a phone and a restricted TV.
- `GET /v1/me/player`: returns `204` until something has played.
- `PUT /v1/me/player`, `/v1/me/player/play` and `/v1/me/player/pause`: drive a fake player that tracks the current song, the active device and progress. It starts empty on every page load.

**Opening the Spotify app:** clicks on links to `spotify:` or `https://open.spotify.com` (the play page's **Open Spotify** link) are intercepted, so the page never leaves. About 1.5 seconds later the mock fires a `visibilitychange` event, as if the user came back from Spotify. Phone browsers (for example the browser pane's mobile viewport) also try a hidden `spotify://` frame, which the mock notices too. Either one makes the devices appear with `?mock=sleepingdevice`.

**Supabase** (`chrono.mock.supabase.cards` in `localStorage`)

- `from('cards').insert(rows).select(columns)`, with and without `.single()`. A duplicate `id` returns `23505`.
- `from('cards').select(columns).eq(column, value).single()`. No row returns `PGRST116`.
- An unknown column returns `42703` (select) or `PGRST204` (insert). `custom_data` and `selected_data` have the same size limits as in `supabase/schema.sql` (`23514`).
- Selecting `session_id` or `*` (also a plain `from('cards')` without `.select()`) returns `42501`, like the real column grants.
- `rpc('get_cards_for_session', { p_session_id })`, `rpc('update_card_if_owner', { p_id, p_session_id, ... })` and `rpc('set_card_data_for_session', { p_session_id, p_selected_data, p_custom_keys })`. An unknown function or argument returns `PGRST202`.

**MusicBrainz:** `GET /ws/2/recording/` finds a song by ISRC or title. For each match it returns the original recording, a later reissue, and an earlier *live* recording that the app must ignore.

**LRCLIB:** `GET /api/get` and `/api/search` return made-up lyrics of 101 words for the first song, 102 for the second, and so on. *Glass Lanterns* has none.

**Camera:** a canvas stream showing the QR code of a card URL. It cycles through every card in the fake database every 5 seconds. `?mockcam=MockCard02` shows one card only; `?mockcam=` goes back to cycling.

**Song previews:** a fake player that sends the same `ready`, `playback_started` and `playback_update` events as the real embed, for a 30-second preview. It plays no audio. Like the real iFrame API, its iframe has `loading="lazy"` and does not load while it is far outside the viewport, every `loadUri()` fires `ready` again after a short load, and `play()` or `pause()` sent during a load are queued until then. `data-mock-state` on each fake iframe shows the loaded track and whether it plays.

## Test data

All test data is at the top of `dev/mocks.js`:

- `PLAYLIST_NAME`: the playlist name, *Chrono Mock Mix*.
- `TRACKS`: 8 fictional songs. They include:
  - a very long title;
  - a song with four artists;
  - a year-only and a month-only release date;
  - accented names;
  - *Glass Lanterns*, which has no MusicBrainz match.
- `PLAYLIST_ITEMS`: the songs in playlist order, plus a local file that the app has to skip.
- `SEED_CARDS`: cards `MockCard01` to `MockCard05`, which exist from the start so the play page works without creating a playlist first. `MockCard05` has two custom datapoints and stored streams that are not selected, so its turned-over card shows year, length, mood and country only. Browsers that opened the mocks before it was added need `?mock=reset`.

Every playlist link loads the same playlist, whatever its ID, for example `https://open.spotify.com/playlist/MockPlaylist01`.

### Adding or changing songs

Add a line to `TRACKS`:

```js
track(9, 'Song title', ['Artist A', 'Artist B'], '1999-05-01', 'day', 215000, '1998-11-20'),
```

The arguments are:

1. A unique number. It becomes the Spotify ID `MockTrack0000000000009` and the ISRC.
2. The title.
3. The artists.
4. The Spotify album release date.
5. The precision of that date: `'day'`, `'month'` or `'year'`.
6. The length in milliseconds.
7. The MusicBrainz first-release date, or `null` for no match.

A song added at the end also belongs to the playlist, because `PLAYLIST_ITEMS` takes all of `TRACKS`. The tests expect the current songs, so adapt them in `dev/tests/` too. Restart the server and open any page with `?mock=reset` so the old cards and the saved playlist are cleared.

## Error cases

Add `?mock=<name>` to any page. The choice is kept for the browser tab (`sessionStorage`), so it survives the app's own redirects. Combine cases with commas, e.g. `?mock=429,nomatch`.

| `?mock=` | Effect |
| :--- | :--- |
| `401` | Spotify rejects access tokens issued before the switch. `play` recovers through the token refresh; `create` goes through the mock sign-in page |
| `authfail` | Spotify rejects every token and every sign-in |
| `403` | Every Spotify API call answers 403 (no access to the playlist, no Premium) |
| `429` | The first call to each Spotify endpoint answers 429 with `Retry-After: 2` |
| `500` | Every Spotify API call answers 503 |
| `unregistered` | Sign-in works, but every Spotify API call answers 403 because the account is not on the Spotify app's allowlist |
| `trackgone` | Spotify no longer has the first song, *Neon Harbor*. Load a playlist on the create page first and open its card to fix it; `MockCard01` belongs to another browser and cannot be fixed. Link of another song: `https://open.spotify.com/track/MockTrack0000000000005` |
| `connectiondrop` | The playing device disappears 5 seconds after playback starts and is back 4 seconds later |
| `connectionlost` | The playing device disappears 5 seconds after playback starts, until **Open Spotify** is used |
| `motion` | A motion sensor. Press **F** (or call `chronoMocks.turnOver()` in the console) to turn the phone over |
| `motionpermission` | Like `motion`, but the sensor needs permission after every page load, which can only be requested by a tap, like on iPhones |
| `motiondenied` | Like `motionpermission`, but the permission is always denied |
| `cameraresize` | The camera starts with a portrait picture and switches to landscape after 0.4 seconds |
| `nodevices` | No Spotify playback devices |
| `sleepingdevice` | No Spotify devices until the app tries to open Spotify (the hidden `spotify://` frame on phones, or the **Open Spotify** link); 1.5 seconds later the devices appear |
| `inactivedevice` | Play commands sent to a device that is not active answer 404 until playback is transferred to it with `PUT /v1/me/player` |
| `silentplay` | The first play command answers 204 but nothing starts playing, like Spotify sometimes does |
| `lateplayer` | Spotify reports a song as playing only 2.5 seconds after it started |
| `verylateplayer` | Like `lateplayer`, but 8 seconds. The app shows an error at first and removes it once Spotify reports the song |
| `relinked` | Spotify plays every song under another track ID, like it does when another version of the song is used in the user's country |
| `playnotfound` | Play commands answer 404, but the song starts anyway |
| `nomatch` | MusicBrainz finds nothing |
| `mberror` | MusicBrainz answers 503 |
| `lyricserror` | LRCLIB answers 503 |
| `dberror` | Every Supabase call fails |
| `oldschema` | Supabase has no `custom_data`, `selected_data`, `set_card_data_for_session` and no way to change the song of a card, like a live database on which the new `supabase/schema.sql` was not run yet |
| `unknowncard` | Supabase finds no card for any ID |
| `nocamera` | Camera permission is denied |
| `slow` | Every mocked call takes 1.5 seconds instead of 120 ms; song previews take 2.5 seconds to load a track |
| `noautoplay` | Song previews ignore `play()`, like Safari refusing playback without a tap inside the embed |
| `ok` | Back to normal |
| `reset` | Delete all local Chrono data (playlists, cards, tokens) and start fresh |

## Screens

| Screen | URL |
| :--- | :--- |
| Landing | <http://localhost:8080/> |
| Create (empty) | <http://localhost:8080/create/?new=1>, then paste any playlist link |
| Create (saved playlist) | Open it from the landing page |
| Play (scanner) | <http://localhost:8080/play/> |
| Play (card loaded) | <http://localhost:8080/play/?id=MockCard01> |
| Play settings | <http://localhost:8080/play/#settings> |
| Game without cards | Open a saved playlist on the create page and press the play button next to Download |
| Unknown card | <http://localhost:8080/play/?id=Unknown123> |

## Two devices

`http://localhost:8080` and `http://127.0.0.1:8080` have separate browser storage, so they act like two devices, for example to export a playlist on one and import it on the other. If `127.0.0.1` does not answer, start a second server for it with `HOST=127.0.0.1 node dev/server.mjs`. The fake database is separate too: copy the `chrono.mock.supabase.cards` entry of `localStorage` to the other address to simulate the shared database.

## Card renderer preview

<http://localhost:8080/js/card-preview.html> draws a set of test cards (long titles, 0 to 8 card-data values, long values, custom datapoints) and a PDF sheet with `js/card-renderer.js`, and redraws them whenever that file is saved. Use it to check card layout changes. Its font, icon color and black-and-white colors are copies, so compare with the create page before relying on them.

## Rules

- Mocks must never reach the live site. The deploy workflow (`.github/workflows/deploy.yml`) deletes `dev/` before the upload. Never reference `dev/` from the HTML, JavaScript or CSS files that get deployed.
- Keep the app code free of mock switches. Fake behaviour belongs in `dev/`, and the server's rewrites connect it to the app.
- Never put real credentials or tokens in the mocks. Keep test data fictional.
- Use plain JavaScript and Node built-ins only: no build step and no dependencies.
- When the app starts calling a new external endpoint, add a mock for it in `dev/mocks.js` and document it here.
