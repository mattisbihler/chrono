# Hitster

Two static web apps for Spotify-powered song QR cards:

- `/scanner/` scans a card and starts playback without showing track details.
- `/qrcode/` creates printable QR cards from a Spotify playlist.

## Spotify setup

Create a Spotify app with the Web API enabled. In its settings, add both exact
redirect URLs shown in the setup details on the scanner and QR-card pages.
Spotify requires an exact match, including scheme, hostname, path, and trailing
slash. The scanner uses the client ID configured in `scanner/index.html`; enter
that same client ID on the QR-card page.

Serve the project over HTTPS (or localhost during development); camera access
and Spotify's authorization flow do not work when opening the pages as `file:`
URLs.
