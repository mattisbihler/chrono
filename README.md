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
└── settings/           # Device and sensor preferences
```
## Self-Hosting

Because Spotify apps in **Development Mode** are limited to 5 explicitly allowlisted accounts, any public GitHub Pages preview is view-only for external visitors. To play with your own account, deploy your own instance:

1. **Database (Supabase)**
   - Create a free Supabase project and run `supabase/schema.sql` in the SQL Editor.
   - Add your project URL and **publishable (anon) key** to `js/supabase.js` *(never commit a `service_role` or secret key)*.
2. **Spotify Developer App**
   - Create an app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) *(requires Spotify Premium)* with the **Web API** enabled.
   - Add your exact Redirect URIs (including trailing slashes):
     - `https://<your-username>.github.io/chrono/play/`
     - `https://<your-username>.github.io/chrono/create/`
   - Add up to 5 player emails under **User Management**.
3. **Configure & Deploy**
   - Replace `YOUR_SPOTIFY_CLIENT_ID` in `play/app.js` and `create/app.js` with your Client ID *(never embed a Client Secret)*.
   - Update the `/chrono/play/` route if hosting under a different repository name or custom domain, and serve over `HTTPS` (or `localhost` for local testing).

## Legal & Disclaimer

- **Non-Affiliation**: Chrono is an independent, non-commercial open-source project inspired by music-guessing party games such as *Hitster*. It is not affiliated with, endorsed by, sponsored by, or associated with *Hitster* (Jumbo Group) or Spotify AB. All product names, logos, and trademarks are the property of their respective owners.
- **No Copyrighted Content Included**: This repository contains no audio files, album artwork, proprietary rulesets, or pre-made song decks.
- **Third-Party Terms & Personal Use**: Playback relies on each user's own authenticated Spotify Premium account and developer credentials, and release metadata is fetched via MusicBrainz. Users are responsible for complying with the [Spotify Developer Terms](https://developer.spotify.com/terms) and applicable copyright laws, and for restricting generated cards to personal, non-commercial use.

## License

This project is open source and available under the [MIT License](LICENSE).
