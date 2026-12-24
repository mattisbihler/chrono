# AGENTS.md

Chrono is a small static website (HTML, CSS, vanilla JavaScript modules; no build step, no dependencies, nothing to install). It turns Spotify playlists into printable QR song cards and plays them by scanning the cards, or as a game without printed cards.

**Before changing anything, read [.github/copilot-instructions.md](.github/copilot-instructions.md).** It holds the user's decisions and the full rules.

## Commands

```bash
node dev/server.mjs                        # run the app with mocks: http://localhost:8080/
node --test dev/tests/*.test.mjs           # all tests, about a minute
node --test dev/tests/unit.test.mjs dev/tests/player.test.mjs             # only unit tests, under a second
node --test --test-name-pattern="Game" dev/tests/app.test.mjs             # only browser tests with this name
```

The tests need Node.js 22.7 or newer, Google Chrome and internet access. More: [docs/testing.md](docs/testing.md).

## Most important rules

1. Do only what was asked, with the smallest change. If a request conflicts with a documented decision, stop and ask.
2. Keep everything compatible that already exists outside the code: printed QR codes, playlists saved in browsers, the live database, the redirect URIs.
3. Never commit secrets. The placeholders (`YOUR_…`, `<YOUR-HOSTNAME>`) in `js/supabase.js`, `play/app.js` and `create/app.js` stay in the files; the deploy workflow fills them in.
4. No frameworks, libraries, build tools or new network calls without asking.
5. Every visible text exists in English and German, in `js/i18n.js`.
6. After each `await`, check that the work is still wanted (another card, song or view can be on screen by then).
7. No rounded corners, shadows or gradients, and colors only from the tokens in `assets/site.css`.

**Before finishing:** run all tests, add a test for changed behavior, look at visible changes in the browser with mocks, and commit with a very short message. Do not credit AI tools in commits, issues or pull requests.

## Where things are

| Path | Content |
| :--- | :--- |
| `index.html`, `landing.js`, `landing-fan.js` | Landing page: imported playlists, decorative fan of cards |
| `create/` | Playlist editor. `app.js` starts the page, `state.js` holds all data, `song-list.js` and `filters.js` the list, `card-design.js` the options, `ai-*.js` the AI research, `lookup*.js` MusicBrainz and LRCLIB, `card-sync.js` saves cards to the database, `saved-playlist.js` to the browser, `playlist-export.js` to a file, `pdf.js` makes the PDF |
| `play/` | Scanner and playback. `app.js` starts the page and connects the parts, `player.js` and `web-player.js` play the music with Spotify's Web Playback SDK, `devices.js` on another Spotify device instead, `scanner.js` the camera, `settings.js` the play settings, `fullscreen.js` full screen, `backup.js` and `backup-import.js` export and import, `fix-card.js` repairs a card, `game*.js` and `timeline.js` the game |
| `js/` | Shared by several pages: Spotify (`spotify-auth.js`, `spotify-api.js`), database (`supabase.js`, `cards-api.js`), datapoints (`card-fields.js`), card drawing (`card-renderer.js`), saved playlists (`library.js`), export files (`backup.js`), texts (`i18n.js`), `reload-outdated.js` for pages from before a deployment, small helpers |
| `assets/site.css` | All styles and design tokens |
| `supabase/schema.sql` | Database schema and access rules |
| `dev/` | Mock server, mocks and tests; not deployed |

Every script of the app starts with a comment that says what it does.

## Documentation

- [.github/copilot-instructions.md](.github/copilot-instructions.md): decisions, design, print layout, architecture, open questions
- [docs/mock.md](docs/mock.md): mocks, test data, error cases
- [docs/testing.md](docs/testing.md): automatic tests, and what they cannot cover
- [docs/decisions.md](docs/decisions.md): decision log
- [README.md](README.md): features and self-hosting
