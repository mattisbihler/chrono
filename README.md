# Chrono

Chrono is a lightweight web app for generating and playing a custom music-timeline card game using your own Spotify playlists. Convert any playlist into printable QR-code cards stamped with original release years and optional trivia, then scan them with your phone for blind playback—keeping track titles, artists, and cover art hidden while players guess.

## Card Preview

<!-- Replace the placeholder paths below with your own screenshots or card renders -->
| Card Front | Card Back |
| :---: | :---: |
| ![Card Front](assets/card-front.png) | ![Card Back](assets/card-back.png) |

## Features

- **Printable Card Creator (`/create`)**: Imports tracks from your Spotify playlists, resolves earliest release dates via MusicBrainz and Spotify, and formats cards with optional metadata (track length, custom trivia) for browser printing.
- **Blind QR Scanner (`/play`)**: Scans card QR codes using your phone's camera and triggers playback on your active Spotify device without revealing song details on screen.
- **Zero Backend Server**: Runs entirely as a static site backed by Supabase and Spotify's PKCE OAuth flow.

## Project Structure

```text
.
├── index.html          # Landing page
├── assets/site.css     # UI styling and print layout
├── js/supabase.js      # Supabase client configuration
├── supabase/schema.sql # Database schema and Row-Level Security policies
├── create/             # Playlist import, metadata editor, and print view
├── play/               # QR camera scanner and blind playback controller
├── settings/           # Device and sensor preferences
└── dev/                # Local server with mocks (not deployed)
```

## Running Locally with Mocks

You can click through the whole app without a Spotify account, a Supabase project or network access to MusicBrainz. Requires [Node.js](https://nodejs.org/) 18 or newer; there is nothing to install.

```bash
node dev/server.mjs
```

Then open <http://localhost:8080/> (set `PORT` to use another port). For details, test data and how to extend the mocks, see [docs/mock.md](docs/mock.md).

The server serves the repository unchanged on disk and rewrites a few things on the fly: it loads `dev/mocks.js` into every page instead of the Supabase library, fills in the placeholders in `js/supabase.js` and both `app.js` files, sends Spotify sign-in to a fake consent page, and replaces the Spotify preview player with `dev/spotify-iframe-api.js`. The deploy workflow deletes `dev/` before uploading, and the production HTML never references it. A yellow **MOCK** badge in the corner shows when mocks are active.

What is mocked:

- **Spotify sign-in**: both pages start out signed in. When the app asks for a new sign-in, a local *Mock Spotify sign-in* page offers **Agree** and **Cancel**.
- **Spotify Web API**: any playlist link loads the test playlist *Chrono Mock Mix* (8 songs plus a local file that the app skips, served in pages of 5). It includes a very long title, a song with four artists, a year-only release date and accented names. Devices, playback state, play, pause and device transfer work against a fake player.
- **Supabase**: a fake client stores cards in `localStorage`. Four cards exist from the start: `MockCard01` to `MockCard04`.
- **MusicBrainz**: returns matching recordings (including an earlier *live* version the app should ignore) for all test songs except *Glass Lanterns*, which has no match.
- **Camera**: the scanner sees a generated QR code that cycles through all cards every 5 seconds. Add `?mockcam=MockCard02` to show one card only (`?mockcam=` to cycle again).
- **Song previews**: the preview buttons on the create page work with a silent fake player.

Try these pages:

| Screen | URL |
| :--- | :--- |
| Landing | <http://localhost:8080/> |
| Create (empty) | <http://localhost:8080/create/?new=1>, then paste any playlist link, e.g. `https://open.spotify.com/playlist/MockPlaylist01` |
| Play (scanner) | <http://localhost:8080/play/> |
| Play (card loaded) | <http://localhost:8080/play/?id=MockCard01> |
| Play settings | <http://localhost:8080/play/#settings> |
| Unknown card | <http://localhost:8080/play/?id=Unknown123> |

Error cases are switched with `?mock=` on any page and stay on for the browser tab. Combine them with commas, e.g. `?mock=429,nomatch`.

| `?mock=` | Effect |
| :--- | :--- |
| `401` | Spotify rejects the current access token; the app has to refresh it or sign in again |
| `authfail` | Spotify rejects every token and every sign-in |
| `403` | Spotify answers 403 (no access to the playlist, no Premium) |
| `429` | The first call to each Spotify endpoint answers 429 with `Retry-After: 2` |
| `500` | Every Spotify API call answers 503 |
| `nodevices` | No Spotify playback devices |
| `nomatch` | MusicBrainz finds nothing |
| `mberror` | MusicBrainz answers 503 |
| `dberror` | Every Supabase call fails |
| `unknowncard` | Supabase finds no card for any ID |
| `nocamera` | Camera permission is denied |
| `slow` | Every mocked call takes 1.5 seconds |
| `ok` | Back to normal |
| `reset` | Delete all local Chrono data (playlists, cards, tokens) and start fresh |

## Self-Hosting

Because Spotify apps in **Development Mode** are limited to 5 explicitly allowlisted accounts, any public GitHub Pages preview is view-only for external visitors. To play with your own account, deploy your own instance:

1. **Database (Supabase)**
   - Create a free Supabase project and run `supabase/schema.sql` in the SQL Editor.
   - Add your project URL and **publishable (anon) key** to `js/supabase.js` *(never commit a `service_role` or secret key)*.
2. **Spotify Developer App**
   - Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) *(requires Spotify Premium)* with the **Web API** enabled.
   - Add your exact Redirect URIs (including trailing slashes):
     - `https://<YOUR-HOSTNAME>.github.io/chrono/play/`
     - `https://<YOUR-HOSTNAME>.github.io/chrono/create/`
   - Add up to 5 player emails under **User Management**.
3. **Configure & Deploy**
   - Replace `YOUR_SPOTIFY_CLIENT_ID` in `play/app.js` and `create/app.js` with your Client ID *(never embed a Client Secret)*.
   - Replace `<YOUR-HOSTNAME>` in `create/app.js` with your Domain (if you use GitHub pages its `<your-username>.github.io`

## Legal & Disclaimer

- **Non-Affiliation**: Chrono is an independent, non-commercial open-source project inspired by music-guessing party games such as *Hitster*. It is not affiliated with, endorsed by, sponsored by, or associated with *Hitster* (Jumbo Group) or Spotify AB. All product names, logos, and trademarks are the property of their respective owners.
- **No Copyrighted Content Included**: This repository contains no audio files, album artwork, proprietary rulesets, or pre-made song decks.
- **Third-Party Terms & Personal Use**: Playback relies on each user's own authenticated Spotify Premium account and developer credentials, and release metadata is fetched via MusicBrainz. Users are responsible for complying with the [Spotify Developer Terms](https://developer.spotify.com/terms) and applicable copyright laws, and for restricting generated cards to personal, non-commercial use.

## License

This project is open source and available under the [MIT License](LICENSE).
