# Chrono

**A music guessing party game made from your own Spotify playlists.**

You hear a song, but you don't see which one. When was it released? Put it in the right place among the songs you already have, so that your row of cards runs from the oldest to the newest. Whoever collects enough cards first wins.

| Card Front | Card Back |
| :---: | :---: |
| ![Card Front](assets/card-front.png) | ![Card Back](assets/card-back.png) |

## What is this?

Chrono is a website that turns a Spotify playlist into a game. You can play it in two ways:

- **With printed cards:** Chrono makes a PDF of cards to print and cut out. One side of a card has a QR code (a square pattern your phone's camera can read), the other side the title, the artist and the year. Someone scans the code with a phone, the song starts, and nobody can see its name until the card is turned over.
- **Without cards:** Everyone plays on one phone or tablet. The app plays a song, the team chooses where it belongs in its row, and the app says whether that was right.

### How a game night works

1. Choose a Spotify playlist, for example your favorite party songs.
2. Load it into Chrono. It fills in the title, artist and release date of every song, and you can correct them.
3. Print the cards, or skip printing and start a game right away.
4. Play: listen, guess, place the card.

### What you need

- A **Spotify Premium** account to play the music.
- A phone, tablet or computer with a web browser. There is no app to install.
- A printer and scissors, only if you want real cards.

Spotify only lets a few invited accounts use a small app like this one. To play with your own account, someone has to set up their own copy of Chrono, see [Self-Hosting](#self-hosting). It takes some technical knowledge.

## Features

- **Card creator:** loads a playlist and makes a printable A4 PDF. Cards can also show facts such as song length, chart position or your own entries, and an optional cover card with the rules.
- **Scanner:** reads a card with the camera and plays its song right on the website, or on another Spotify device such as a speaker, without showing what it is.
- **Game without cards:** for 1 to 8 players or teams. On a tablet, every team can see its row of cards around the screen.
- **Backup and sharing:** saves your playlists and settings as a file, to keep or to open on another device. Anyone with that file can change your cards, so only share it with people you trust. It never contains your Spotify sign-in.
- **English and German.**

## Built with Claude Code

This project was built using [Claude Code](https://claude.com/claude-code), Anthropic's AI coding tool.

## For developers

Chrono is a static website in plain HTML, CSS and JavaScript modules: no framework, no build step and no dependencies to install. It has no server of its own.

| Service | What Chrono uses it for |
| :--- | :--- |
| Spotify | Sign-in (OAuth with PKCE), loading playlists and playing songs |
| Supabase | Database of the cards behind the QR codes |
| MusicBrainz | Original release dates, on request |
| LRCLIB | Word counts of lyrics, on request |
| GitHub Pages | Hosting |

The pages are the landing page (`index.html`), the card creator (`create/`) and the scanner and game (`play/`). [AGENTS.md](AGENTS.md) describes what each file does.

## Project Structure

Plain HTML, CSS and JavaScript modules, without a build step or dependencies to install.

```text
.
├── index.html            # Landing page, with landing.js and landing-fan.js
├── create/               # Playlist import, card-data editor and PDF export
├── play/                 # Scanner, playback, play settings and games without cards
├── js/                   # Modules shared by the pages: Spotify, database, card drawing, texts
├── assets/               # Styles (site.css) and the pictures of this README
├── supabase/schema.sql   # Database schema and Row-Level Security policies
├── dev/                  # Local server with mocks, and the tests (not deployed)
├── docs/                 # Mocks, tests and the decision log (not deployed)
└── AGENTS.md             # Starting point for contributors and AI agents
```

## Running Locally

You can click through the whole app without a Spotify account or a Supabase project. Spotify, Supabase, MusicBrainz, LRCLIB and the camera are replaced with mocks. This requires [Node.js](https://nodejs.org/) 18 or newer and internet access for fonts and libraries; there is nothing to install.

```bash
node dev/server.mjs
```

Then open <http://localhost:8080/>. [docs/mock.md](docs/mock.md) lists the screens, the test data and the error cases you can switch on.

## Testing

The tests need Node.js 22.7 or newer, Google Chrome and internet access:

```bash
node --test dev/tests/*.test.mjs
```

They also run on GitHub for every pull request. See [docs/testing.md](docs/testing.md).

## Self-Hosting

Because Spotify apps in **Development Mode** are limited to 5 explicitly allowlisted accounts, any public GitHub Pages preview is view-only for external visitors. To play with your own account, deploy your own instance:

1. **Database (Supabase)**
   - Create a free Supabase project and run `supabase/schema.sql` in the SQL Editor. The script can be run again after it changes: it upgrades the existing table and keeps all cards. Until then the site still works, but custom datapoints and the selection of shown datapoints are not saved to the database, and cards whose song is gone from Spotify cannot be fixed.
   - Note your project URL and **publishable (anon) key** *(never use a `service_role` or secret key)*.
2. **Spotify Developer App**
   - Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) *(requires Spotify Premium)* with the **Web API** and the **Web Playback SDK** enabled.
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

The most recently updated open pull request is deployed to `https://<YOUR-HOSTNAME>/chrono/staging/`, so it can be tried with the real services before merging. It is updated on every push to the pull request; without an open pull request, staging shows `main`. A label at the top of each staging page and the summary of the workflow run say which one it shows.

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
