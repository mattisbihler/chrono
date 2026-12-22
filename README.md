# Chrono

Chrono is a lightweight web app for generating and playing a custom music-timeline card game using your own Spotify playlists. Convert any playlist into printable QR-code cards stamped with original release years and optional trivia, then scan them with your phone for blind playback—keeping track titles, artists, and cover art hidden while players guess.

## Card Preview

<!-- Replace the placeholder paths below with your own screenshots or card renders -->
| Card Front | Card Back |
| :---: | :---: |
| ![Card Front](assets/card-front.png) | ![Card Back](assets/card-back.png) |

## Features

- **Printable Card Creator (`/create`)**: Imports tracks from your Spotify playlists, looks up earliest release dates via MusicBrainz and word counts via LRCLIB when you ask for it, and lays out cards with optional card data (song length, stats you research with the built-in AI prompt, and datapoints of your own with a name and icon) as a printable A4 PDF.
- **Blind QR Scanner (`/play`)**: Scans card QR codes using your phone's camera and triggers playback on this device (another one can be chosen in the play settings) without revealing song details on screen.
- **Play Without Cards**: Plays the selected songs of a playlist on one device, no printing needed. Teams take turns placing each song in their own timeline; on a tablet, all timelines can be shown around the screen.
- **Export and Import**: Saves all playlists and settings (play settings) or one playlist (create page) as a JSON file, as a backup or to continue on another device. The file includes the secret that allows editing the playlist's cards, so only share it with people you trust. It never contains Spotify sign-in data.
- **Zero Backend Server**: Runs entirely as a static site backed by Supabase and Spotify's PKCE OAuth flow.

## Project Structure

```text
.
├── index.html            # Landing page (landing.js, and landing-fan.js for the song cards)
├── assets/site.css       # UI styling and print layout
├── js/supabase.js        # Supabase client configuration
├── js/card-renderer.js   # Canvas card renderer shared by create and play
├── js/backup.js          # Export files: format, checks and merging, shared by create and play
├── js/card-preview.html  # Dev-only page that live-previews card-renderer.js test cards
├── supabase/schema.sql   # Database schema and Row-Level Security policies
├── create/               # Playlist import, card-data editor, and PDF export
├── play/                 # QR camera scanner, blind playback, play settings (#settings), and games without cards (#game-setup)
├── dev/                  # Local server with mocks (not deployed)
└── docs/mock.md          # How the local mocks work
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
- **Supabase**: a fake client stores cards in `localStorage`. Five cards exist from the start: `MockCard01` to `MockCard05` (the last one has custom datapoints).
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
| `401` | Spotify rejects access tokens issued before the switch; the app has to refresh them or sign in again |
| `authfail` | Spotify rejects every token and every sign-in |
| `403` | Every Spotify API call answers 403 (no access to the playlist, no Premium) |
| `429` | The first call to each Spotify endpoint answers 429 with `Retry-After: 2` |
| `500` | Every Spotify API call answers 503 |
| `nodevices` | No Spotify playback devices |
| `nomatch` | MusicBrainz finds nothing |
| `mberror` | MusicBrainz answers 503 |
| `dberror` | Every Supabase call fails |
| `oldschema` | The database was not updated with the current `supabase/schema.sql` |
| `unknowncard` | Supabase finds no card for any ID |
| `nocamera` | Camera permission is denied |
| `slow` | Every mocked call takes 1.5 seconds instead of 120 ms |
| `ok` | Back to normal |
| `reset` | Delete all local Chrono data (playlists, cards, tokens) and start fresh |

## Self-Hosting

Because Spotify apps in **Development Mode** are limited to 5 explicitly allowlisted accounts, any public GitHub Pages preview is view-only for external visitors. To play with your own account, deploy your own instance:

1. **Database (Supabase)**
   - Create a free Supabase project and run `supabase/schema.sql` in the SQL Editor. The script can be run again after it changes: it upgrades the existing table and keeps all cards. Until then the site still works, but custom datapoints and the selection of shown datapoints are not saved to the database, and cards whose song is gone from Spotify cannot be fixed.
   - Note your project URL and **publishable (anon) key** *(never use a `service_role` or secret key)*.
2. **Spotify Developer App**
   - Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) *(requires Spotify Premium)* with the **Web API** enabled.
   - Add your exact Redirect URIs (including trailing slashes):
     - `https://<YOUR-HOSTNAME>/chrono/play/`
     - `https://<YOUR-HOSTNAME>/chrono/create/`
     - `https://<YOUR-HOSTNAME>/chrono/staging/play/` and `https://<YOUR-HOSTNAME>/chrono/staging/create/`, to sign in on staging (see below)
   - Add up to 5 player emails under **User Management**.
   - The card links assume the site lives under `/chrono/`, so keep the repository name `chrono`.
3. **Configure & Deploy (GitHub Pages)**
   - In the repository settings, add these Actions secrets:
     - `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY`: from step 1.
     - `SPOTIFY_CLIENT_ID`: your Spotify Client ID *(never a Client Secret)*.
     - `HOSTNAME`: the host the site is served from, e.g. `<your-username>.github.io`. It is used for the card QR code links.
   - Set **Pages → Source** to **GitHub Actions**. Every push to `main` runs `.github/workflows/deploy.yml`, which fills these values into the placeholders (`YOUR_SUPABASE_URL`, `YOUR_SUPABASE_PUBLISHABLE_KEY`, `YOUR_SPOTIFY_CLIENT_ID`, `<YOUR-HOSTNAME>`) in `js/supabase.js`, `play/app.js` and `create/app.js`, leaves out the development files, gives the scripts and styles a folder of their own (`v/<commit>/`) so browsers never mix files of two deployments, and publishes the site. Keep the placeholders in the committed files.

### Staging

The most recently updated open pull request is deployed to `https://<YOUR-HOSTNAME>/chrono/staging/`, so it can be tried with the real services before merging. It is updated on every push to the pull request; without an open pull request, staging shows `main`. The summary of the workflow run says which one it shows.

- Staging uses the same database, saved playlists, settings and Spotify sign-in as the live site. Test in a separate browser profile, or export your playlists first.
- Its QR codes open the live site. Its scanner reads all cards.
- Changes to `.github/build-site.mjs`, `deploy.yml` and `supabase/schema.sql` only take effect after merging (and running the schema).
- In a public repository, GitHub blocks the trigger `pull_request_target` until you allow it, and pull requests from forks are never deployed.

## Legal & Disclaimer

- **Non-Affiliation**: Chrono is an independent, non-commercial open-source project inspired by music-guessing party games such as *Hitster*. It is not affiliated with, endorsed by, sponsored by, or associated with *Hitster* (Jumbo Group) or Spotify AB. All product names, logos, and trademarks are the property of their respective owners.
- **No Copyrighted Content Included**: This repository contains no audio files, album artwork, proprietary rulesets, or pre-made song decks.
- **Third-Party Terms & Personal Use**: Playback relies on each user's own authenticated Spotify Premium account and developer credentials, and release metadata is fetched via MusicBrainz. Users are responsible for complying with the [Spotify Developer Terms](https://developer.spotify.com/terms) and applicable copyright laws, and for restricting generated cards to personal, non-commercial use.

## License

This project is open source and available under the [MIT License](LICENSE).
