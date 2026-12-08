# Chrono

A small static site for creating Spotify song QR cards and playing them with a
phone scanner. The interface uses a minimal monochrome dark theme.

## Project structure

```text
.
├── index.html          # Landing page
├── assets/
│   └── site.css        # Shared design tokens, screen styles, and print layout
├── settings/
│   ├── index.html      # Spotify client ID and playback settings
│   └── app.js           # Saves settings and checks orientation sensor availability
├── play/
│   ├── index.html      # Camera scanner, Spotify sign-in, and playback controls
│   └── app.js          # Scanner and Spotify playback
├── create/
│   ├── index.html      # Playlist input and printable QR-card generation
│   └── app.js          # Spotify playlist editing, card options, and QR generation
└── debug/
    ├── index.html      # Offline version of the playlist editor
    └── songs.json      # Debug-only sample songs
```

The scanner shows only playback controls and a subtle indicator, never the
track's identifying details. Choose **Play on** to use the current Spotify
device, a connected device, or Spotify on the phone. QR cards can be printed
from the browser's print dialog.

The optional `/debug/` view uses the playlist editor with local `songs.json`
sample data. It makes no Spotify or MusicBrainz requests; printable sample
cards omit QR codes because the sample data has no Spotify links. It can be
removed by deleting the `debug/` directory and its landing-page link.

The playlist editor checks MusicBrainz for matching recordings' first-release
dates and falls back to Spotify's album release date when no match is found.
The card-data selector above the song list controls which facts appear below
the divider on the fronts; release year is selected by default. Each selected
value is paired with an accessible 16x16 line icon instead of a text label.
Spotify track data supplies song length. Use **Copy card data research
prompt** to request other selected metrics with sources, then paste the JSON
response into the field that appears. Imported values are checked against each
song's index, title, artist, and selected field types.

Spotify's Web API does not expose stream totals or Shazam recognitions. The
[Spotontrack API](https://www.spotontrack.com/api-documentation) provides some
of these analytics but requires a paid subscription and an API key, which must
not be embedded in this public static site. Sales and earnings may not have
reliable public figures; the research prompt asks for null rather than
unsupported claims. The **Year**/**Month** option switches release dates
between year-only and month/year display.

## Spotify setup

Create a Spotify app with the Web API enabled. In its settings, add the exact
redirect URLs for the scanner and QR-card pages:

- `https://mattisbihler.github.io/chrono/play/`
- `https://mattisbihler.github.io/chrono/create/`

Spotify requires an exact match, including scheme, hostname, path, and trailing
slash. Both pages use the same public client ID. The Settings page can save a
custom client ID in this browser; clearing it restores the default ID from each
page's `app.js`. On supported devices, the Settings page can also enable
face-down playback using the device orientation sensor.

Serve the project over HTTPS (or localhost during development); camera access
and Spotify's authorization flow do not work when opening the pages as `file:`
URLs.

If playback has no available Spotify device, the scanner tries to open the
Spotify app on mobile and retry. Browsers and mobile operating systems control
whether an app can be opened from the background, so this is best-effort.

## Website access

The source repository is private, but the GitHub Pages site is currently public
at <https://mattisbihler.github.io/chrono/>. Making the repository private does
not make its Pages site private. GitHub only offers private Pages sites to
organizations using GitHub Enterprise Cloud. Otherwise, the site needs to be
hosted behind an authentication service; a password prompt added to this
static site's JavaScript would not prevent visitors from accessing its files.

The Spotify client ID is public by design. Do not put a Spotify client secret
in this static site.
