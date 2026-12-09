# Chrono

A small static site for creating Spotify song QR cards and playing them with a
phone scanner. The interface uses a minimal monochrome dark theme.

## Project structure

```text
.
├── index.html          # Landing page
├── assets/
│   └── site.css        # Shared design tokens, screen styles, and print layout
├── js/
│   └── supabase.js     # Shared Supabase URL and publishable-key configuration
├── supabase/
│   └── schema.sql      # Cards table, RLS policies, and owner-checked update RPC
├── settings/
│   ├── index.html      # Spotify client ID and playback settings
│   └── app.js           # Saves settings and checks orientation sensor availability
├── play/
│   ├── index.html      # Camera scanner, Spotify sign-in, and playback controls
│   └── app.js          # Scanner and Spotify playback
├── create/
│   ├── index.html      # Playlist input and printable QR-card generation
│   └── app.js          # Spotify playlist editing, card options, and QR generation
```

The scanner shows only playback controls and a subtle indicator, never the
track's identifying details. Choose **Play on** to use the current Spotify
device, a connected device, or Spotify on the phone. QR cards can be printed
from the browser's print dialog.

When a playlist is loaded, Spotify track data supplies duration and a fallback
album release date; the browser checks MusicBrainz for each matching recording's
first-release date. The card-data selector above the song list controls which
facts appear below the divider on the fronts; release year is selected by
default. Each selected value is paired with an accessible 16x16 line icon
instead of a text label.

Use **Songs per batch** to put the entire playlist into one research prompt or
choose a size of 5, 10, 20, or 50 songs. When using multiple batches, select a
**Prompt batch** to copy a prompt for the selected datapoints. Paste each JSON
array into the response box and merge it into the matching playlist songs.
Imported records are checked against the original playlist index, title, artist,
current batch, and selected fields; song length is excluded because Spotify
provides it. Selected card-data fields can also be edited directly in the list,
with a matching icon.

Spotify's Web API does not expose stream totals or Shazam recognitions. The
[Spotontrack API](https://www.spotontrack.com/api-documentation) provides some
of these analytics but requires a paid subscription and an API key, which must
not be embedded in this public static site. Sales and earnings may not have
reliable public figures; the research prompt asks for null rather than
unsupported claims. The **Year**/**Month** option switches release dates
between year-only and month/year display.

## Supabase setup

Run `supabase/schema.sql` in the Supabase SQL Editor. Then paste the project URL
and publishable key into `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in
`js/supabase.js`; the same shared file is loaded by the create and play pages.
Use only the publishable key in this public site, never a `service_role` or
`sb_secret_` key. Generated QR cards point to `/chrono/play/?id=<card_id>` and
load their card data from Supabase.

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
