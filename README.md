# Chrono

A small static site for creating Spotify song QR cards and playing them with a
phone scanner. The interface uses a minimal monochrome dark theme.

## Project structure

```text
.
├── index.html          # Landing page
├── assets/
│   └── site.css        # Shared design tokens, screen styles, and print layout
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
track's identifying details. QR cards can be printed from the browser's print
dialog.

The optional `/debug/` view uses the playlist editor with local `songs.json`
sample data. It makes no Spotify or MusicBrainz requests; printable sample
cards omit QR codes because the sample data has no Spotify links. It can be
removed by deleting the `debug/` directory and its landing-page link.

The playlist editor checks MusicBrainz for matching recordings' first-release
dates and falls back to Spotify's album release date when no match is found.
Dates can be edited in the song list. Use **Copy date research prompt** to copy
a prompt and the playlist's song details to an AI tool; the JSON response field
appears afterward. Imported results are checked against each song's index,
title, and artist. The **Year**/**Month** option switches printed cards between
year-only and month/year display.

## Spotify setup

Create a Spotify app with the Web API enabled. In its settings, add the exact
redirect URLs for the scanner and QR-card pages:

- `https://mattisbihler.github.io/chrono/play/`
- `https://mattisbihler.github.io/chrono/create/`

Spotify requires an exact match, including scheme, hostname, path, and trailing
slash. Both pages use the same public client ID configured in their respective
`app.js` files.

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
