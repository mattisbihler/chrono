# Project rules - Chrono

Read this file before changing anything. It records decisions the user has already made: treat them as requirements, not suggestions. For the module map and the commands, see [AGENTS.md](../AGENTS.md).

1. Check every change against section 2. If a request would undo a protected decision, or conflicts with another rule here, stop, name the rule and ask. Do not revert or "improve" a decision silently.
2. Do only what was requested. Section 3 describes the workflow.
3. Where the rules and the app differ today, section 11 lists it as an open question, marked (Q1) to (Q5) in the text. Do not change either side before the user answers.
4. If the user states a new rule, record it as described in section 12.

## 1. Project overview

Chrono is a small static website that turns Spotify playlists into QR song cards and plays them by scanning the cards with a phone.

- Stack: HTML, CSS and vanilla JavaScript modules. No framework, no build step, no package manager.
- Hosting: GitHub Pages at https://mattisbihler.github.io/chrono/ (the repository is private, but the site is public). The most recently updated open pull request is at `/chrono/staging/`, on the same domain and with the same database (see README, Staging).
- Pages: `index.html` (landing), `play/` (scanner, playback, play settings, games without cards), `create/` (playlist editor, card design, PDF).
- Services: Spotify (sign-in, Web API, Web Playback SDK, embeds), Supabase (cards), MusicBrainz (release dates), LRCLIB (word counts).

## 2. Protected decisions

Each item is a decision the user made. Do not reverse it.

### 2.1 Scanner and playback (play page)

- After scanning, a distinct card preview replaces the camera square, in the same square. Its back shows the playing indicator instead of a QR code; its turned-over side shows the title, the artist and the card's selected, non-null card stats. Below it are square icon-only controls for turning over the card, play/pause and next card.
- The camera viewfinder and the card preview are at the same screen position. The inner square of the viewfinder matches the square around the playing indicator.
- The turned-over front is drawn with the renderer shared with the create preview, from the Supabase card data. The back keeps the styling of the QR-card back, with the centered playing indicator instead of the QR code.
- The normal/back-side view shows only the playback controls and the subtle playing indicator, never song details. The turned-over card shows only title, artist and non-null card stats; never show play or cover art.
- Play and pause use Material Symbols Sharp (`play_arrow` and `pause`), centered horizontally and vertically in the button. The play icon has square corners and matches the pause icon in shape and visual weight. No icon has rounded corners.
- The play button stands out: it is filled like a primary button, `--text` background with a `--bg` icon (issue #93).
- The controls below the card are large (`--action-size`), so they are easy to tap.
- The playing indicator uses the same pastel colors as the song cards. Card-data icons use the muted slate-blue color (section 7.6).
- The back button on the create page uses the same component and styling as on the play page. The play page is the reference.
- By default the website plays the songs itself with Spotify's Web Playback SDK and shows up in Spotify as the device Chrono. That is "This device", and it needs no Spotify app (issue #86).
- The play settings can choose another Spotify device instead, such as a speaker. They list This device and the devices that Spotify currently has, without an Automatic choice. A chosen device that is no longer listed gives way to This device when the settings are open.
- Playback is as seamless as possible. A lost connection is first restored silently at the same position, and Play sends the song again when the player forgot it during a break. Music starts on its own. Where the browser does not allow that without a tap, the Play button waits, without a message. The screen stays on while music plays.
- Never show a connection error while the song is playing: remove it once the song plays.
- If playback fails while the phone lies face down, play a short error sound. Browsers only allow this after the page was tapped once.
- If Spotify no longer has the song of a scanned card, say so and keep the card on screen with a Fix card button. The form takes the Spotify link of the right song and optionally new values for the card's selected datapoints, and updates the card in Supabase; the printed title, artists and QR code stay. Only the browser that created the playlist can fix its cards, because `session_id` is the edit secret; elsewhere the message says so.
- While a song loads, the button shows the play icon. The playing indicator is hidden while loading or without a Spotify connection, expands from nothing when the music starts, and shows small grey bars when paused. The music counts as started when Spotify accepts the play command, because Spotify can report the song as playing seconds later. If it turns out that nothing plays, the indicator is hidden again.

### 2.2 Spotify authentication

- Redirect URIs must match exactly, including scheme, host, path and trailing slash: `https://mattisbihler.github.io/chrono/play/` and `https://mattisbihler.github.io/chrono/create/`, and the same two under `/chrono/staging/`. The code uses the address of the page. Do not change this without asking, because the URIs must also match the Spotify dashboard.
- The play page asks for the permissions of the Web Playback SDK. A sign-in with other permissions is renewed. `user-read-playback-state` is for playing on other devices.
- The client ID is public and belongs in each `app.js`, committed as the placeholder `YOUR_SPOTIFY_CLIENT_ID` (section 9). Never add a client secret.
- When Spotify rejects an account that is not on the app's allowlist, say so, keep the card on screen and offer another account. Do not show the Premium message.
- Do not log tokens, display tokens, or put tokens in URLs.

### 2.3 Create page (playlist editor)

Layout, top to bottom:
- Top bar: Back (left), the name of the imported playlist, Play without cards and Download (right, in this order). Play without cards and Download are icon-only squares with the size of the Back button, filled with `--text`.
- Three menus, collapsed by default: Card design (card options and card-data selection), AI research (prompt and JSON import) and Song statistics (distribution chart).
- Card options, in this order and in two rows of three: Black & white, 2-sided, 1 artist, Spacing, Month, Cover.
- The card-data selector is above the song list, with release year selected by default. After it come the prompt-batch selector and the "Copy batch research prompt" button.
- Year filters stay in one horizontally scrollable row.

Defaults: Black & white, Month, Spacing and Cover are off. Year-only display is the default; turning Month on shows MM/YYYY (Q1).

Playlists:
- The active playlist and its song edits persist across reloads and navigation. Replace them only after a new playlist is explicitly started and successfully loaded.
- New playlists are started from the landing page; there is no New Playlist button on the create page.

Song list:
- The list is flat and compact: no border around the year field, all text fields look the same.
- Selected card-data fields are editable in place, with their icons. Two data fields sit next to each other; title and artist each keep a full row. Placeholders say what to enter.
- Songs can be filtered by year and searched by title or artist. The filter area shows one horizontally scrollable row for every selected datapoint, all like the release-year row, which comes first and is always there. There is no datapoint selector.
- The select-all toggle selects or deselects all songs currently shown, respecting any active filter or search.
- A distribution chart of all selected songs, by default of their years, is above the list, in Song statistics.
- Keep the space of the status message above the list when the message is empty, including after Download is pressed.

Card design:
- Card color mode, black-and-white and primary-artist display are playlist-wide settings, not per-song controls.
- "1 artist" keeps its current behavior: cards show only the primary artist.
- The card-data selector controls which facts appear below the divider on card fronts: at most 8, the number that fits. The selection is saved with the cards in Supabase (`selected_data`), so the turned-over play card hides stored values that are not selected. Cards without a saved selection show every non-null value.
- The user can add datapoints of their own, with a name and an icon from a fixed list, and delete them; deleting asks first when songs have values for it. They behave like the built-in datapoints (list fields, filters, card fronts, play card) but are never part of the AI prompt or JSON import. They are saved in Supabase (`custom_data`).
- The site must keep working with a database on which the current `supabase/schema.sql` was not run yet. Custom datapoints then stay in the browser and the user is told so.
- Cover adds one cover card as the first card of the PDF. It is not shown in the on-screen card preview. Its front has a smaller playlist name and one CHRONO logo at the top, with no divider. Both sides have diagonal stripes in several pastel colors, with extra space between content and the edges. The back has a short how-to-play with icons in the page language; when multiple data fields are selected, it tells players to choose which field they will order by before the game. The text is smaller. Black-and-white mode keeps the stripes in grayscale.

Dates and lookups:
- Loading a playlist uses the Spotify album release dates. Original release dates (MusicBrainz first-release date of the matched recording) and word counts (LRCLIB) are never looked up automatically: a button beside the datapoint in "Show on card fronts" explains that existing values are replaced, asks for confirmation, and then shows a progress bar. Songs without a match keep their value.

AI research:
- "Copy batch research prompt" copies the prompt for the current batch and the selected data types. Song length comes from Spotify and is never part of an AI prompt. The AI receives only each song's original one-based playlist ID, name and artist.
- The prompt wording changes depending on whether Month or year-only is selected.
- For batches larger than 20 songs, the prompt tells the AI not to search and to answer only from its existing knowledge. For year-only prompts in this mode, the year is the earliest known year the underlying musical work was composed or first released, not the year of a specific performance, recording, cover or arrangement.
- The field for pasting JSON appears only after a prompt is copied.
- Merged JSON is limited to the copied batch and matches songs by their original playlist IDs. It is validated against the batch's IDs, names, artists and selected field types. Mismatches are reported, never applied silently.

### 2.4 Export and print

- Download never changes, replaces or re-renders the on-screen list, and its output is never shown on the page. The app creates a PDF.
- The divider line between artist and card data must be visible in color and in black-and-white mode, and look the same in both.
- The back of each QR card is white, even when the front is colorful.
- QR card decoration is limited to the logo and a single circle around the QR code (Q3). Do not bring back `makeCircuit()` or circuit decorations.
- Card fronts and backs have no outer outline.
- Cards and print squares have no rounded corners.
- Print layouts follow section 6 exactly.

### 2.5 Song card front (Q2)

- The front has no logo; the CHRONO logo is only on the back, above the QR code (Q3). The playlist name is at the top of the front, in the same small size as the back's logo.
- Padding is `20px 16px`; content is centered and spread over the height of the card. The grid gap between cards on screen is `16px`.
- Middle: title and artist, `8px` apart. Each reserves the height of two lines, so all cards have consistent name and artist areas. A one-line title sits at the bottom of its reserved area, so its gap to the artist matches a two-line title. The title has `line-height: 1.2`, so two-line titles stay compact and centered.
- Bottom: the divider line, the existing small square icon, and the selected values in a compact grid. Several values each get a 16x16 line icon; exactly one value has no icon and keeps the prominent sizing. Release date is MM/YYYY, or YYYY in year-only mode. No large empty space above the divider.
- Title and data values are bold. The artist is lighter in weight or in a muted color (`#444`).

### 2.6 Visual theme

- Dark, flat, monochrome. Full spec in section 7.
- Pastel colors appear only on song cards, the playing indicator and the confetti of a game result. Card-data icons use the muted slate-blue icon color.

### 2.7 Play settings and motion-gated playback

- The settings can require the phone to be turned face down before playback starts. Use device orientation events, and disable the setting when no accessible orientation sensor is available.
- When the setting is on but the browser forgot the sensor permission (for example after a reload on an iPhone), ask for it again with a button on the card screen. Do not go back to the camera.
- The play length is either the whole song or a custom whole number of seconds, starting at 1.
- On phones and tablets whose browser supports it, a play setting shows the play page in full screen, without the address bar.
- Play settings use the same bordered blocks as the export settings (Card design) on the create page.
- Play settings do not confirm that a change was saved. Show a message only when something went wrong.

### 2.8 Language

- The interface is available in English and German. The language setting is in the play settings and applies to the landing, play and create pages.

### 2.9 Game without printed cards

- The play button on the create page, left of Download, starts a game with the selected songs on one device. It is part of the play page (`play/#game-setup`, `play/#game`), so the Spotify redirect URIs stay as they are.
- The setup asks for the number of players or teams (1 to 8), their names, the cards to win (10 by default) and one datapoint per game. Only datapoints selected in Card design that can be sorted are offered; the user's own ones only when all their values are numbers.
- Every team has its own timeline, which starts with one random card that counts towards the cards to win. Teams take turns; each song is played once.
- The game looks like the play page with a timeline at the bottom. The middle of the timeline is where the new card goes. Cards grow near the middle, like in the Apple dock. Timeline cards are large enough to read, also around the screen; the card in the middle of the screen leaves them the room. There are no indicators above the timeline.
- At the start of a game the cards sway briefly, to show that the timeline can be dragged (not with reduced motion).
- The timeline moves calmly: it follows a finger more slowly than one to one, and a flick moves it only a little further. With a mouse, buttons at both ends, the wheel and the arrow keys move it by one position. Phones that support it vibrate very briefly at each new position.
- There is no button for turning over the card. A confirm button replaces Next card. Confirming turns the card over: a correct card gets a green frame, a wrong one a red frame; no text says so. The confirm button then becomes a Continue button. The timeline does not change while the card is turned over. Pressing Continue moves the cards aside (animated) for a correct card, then moves it from the middle into its place with a short, playful animation, or discards a wrong one, and starts the next song.
- A timeline stays where its team left it. It does not go back to its middle when the next round starts.
- One row at the top lists all teams with their number of cards. The team whose turn it is is highlighted; no text says whose turn it is.
- Only the order counts. With equal values (as shown on the cards), both sides are correct.
- The first team with enough cards wins. When all songs are played, the team with the most cards wins.
- The result page has no "Game over" title. It shows the winning team large, with one short and calm shower of pastel confetti (none with reduced motion).
- Turning the phone over before playback and the play length also apply to games.
- Names, cards to win and the timeline layout can be changed in the play settings during a game. The setting for showing all timelines is hidden where the screen is too small for it, such as on phones; elsewhere it explains itself when it is not available (issue #93).
- On tablets, all timelines can be shown around the screen all the time: two teams opposite each other, up to four teams on four sides. The card is exactly in the middle of the screen and faces the team whose turn it is.

### 2.10 Export and import of saved data

- Play settings have one block to export everything (all playlists, the play settings and an unfinished game) and to import a file. The create page exports only the open playlist, in the menu Share playlist, which is closed by default, without any settings.
- The file contains the session ID of each playlist, so another browser can edit the same cards. The text next to every export says that anyone with the file can edit the cards.
- Never export Spotify tokens or sign-in data, the client ID, the playback device or cached lookups. Only the fields listed in `js/backup.js` (playlists) and `play/backup-import.js` (settings and game) are written and read.
- Imported files are checked completely before anything is written, and an import that cannot be saved is undone completely.
- An import adds playlists and never removes any. It asks before replacing a playlist with different content, and warns when this browser would lose the right to edit its current cards. An unfinished game in this browser is kept.

## 3. Working rules

- Make the smallest change that satisfies the request. Do not refactor, rename, reformat or "tidy up" unrelated code.
- Do not remove or change a feature unless asked. If code looks unused, ask before deleting it.
- Do not change visible text (labels, copy, prompts) unless asked. New text is needed in English and German (`js/i18n.js`).
- Do not rename stored keys, or change saved formats, card URLs or the JSON import format, without asking. Saved playlists, printed cards and the AI prompt depend on them.
- Do not add dependencies, frameworks, build tools, analytics, trackers or new third-party network calls without asking.
- When the user lists several changes, do them in the order given, one at a time, and confirm each one before starting the next.
- A change in behavior comes with a test for it, and all tests pass before you finish. See section 10.
- After each change, report the files changed, what changed (1 to 3 lines), and anything you could not do or verify. Do not describe a visual result as verified unless you looked at it.
- After completing and verifying a requested change, create a git commit with a very short message explaining the change. Commit only files related to the request.
- Do not credit AI tools as author or co-author in commits, issues or pull requests.

## 4. HTML

- Use semantic structure (`<header>`, `<main>`, `<section>`) and one `<h1>` per page. Restyling changes appearance, not the page structure.
- Use `<button type="button">` for actions and `<a href>` for navigation, never a `<div>` or `<span>`.
- Every form control has a visible `<label>` or an `aria-label`. Icon-only buttons have both `aria-label` and `title`. Decorative icons get `aria-hidden="true"`.
- Mark static text for translation with `data-i18n` and its variants, see the top of `js/i18n.js`.
- Show and hide UI with the `hidden` attribute, not with inline styles. No inline event handlers and no inline `style=` attributes; JavaScript may set a dynamic CSS custom property (for example `--pct`).
- Use `<template>` for repeated markup and clone it in JavaScript.
- JavaScript finds elements by `id` or `data-*` (for example `data-role="play-card"`), never by a class that is used for styling.

## 5. CSS

- One stylesheet, `assets/site.css`, in this order: 1 tokens, 2 base, 3 shared components, 4 play page, 5 create page, 6 song cards, 7 print.
- Colors, spacing, font sizes and borders come from the custom properties in `:root`. Do not write color values anywhere else. When a new value is needed, add a token.
- The same component uses the same class on every page. Class names are lowercase, hyphenated and prefixed by component, for example `play-card` or `song-row`.
- Use `gap` for spacing between flex and grid children, not margins.
- No ID selectors, no selectors nested more than three levels deep, and no `!important` (the one exception is the `[hidden]` rule).

## 6. Print layout (A4)

The PDF is laid out in `create/pdf.js`. `calcPrintGrid({ margin, gap })` in `create/card-drawing.js` computes the grid; do not hardcode its results.

### 6.1 Geometry

- Page: 210 mm by 297 mm, always 4 columns. `m` is the outer margin, `g` the gap between squares.
- Spacing off (default): `m = 0`, `g = 0`. Cards sit flush edge to edge.
- Spacing on: `PRINT_SPACING` in `js/card-renderer.js`, `m = 8 mm` and `g = 4.5 mm`, with cutting marks in the margin.
- Square size: `s = (210 − 2m − 3g) / 4`. Rows: `r = floor((297 − 2m + g) / (s + g))`. That is 52.5 mm without and about 45.1 mm with Spacing, and 5 rows (20 squares) per page in both cases.
- Every square is an exact square and never splits across pages.

### 6.2 Double-sided

- Front page: fronts, left to right and top to bottom. Back page: the QR codes of the same cards with each row's column order reversed (column `c` goes to `3 − c`), so each QR code is directly behind its front.
- Alternate front and back pages until all cards are printed.
- If the last row is incomplete, its missing slots stay empty and invisible. Do not shift cards to fill them.

### 6.3 Single-sided

- Each row holds 2 pairs, `[Text][QR][Text][QR]`, so `2r` cards per page.

## 7. Design guide

### 7.1 Colors and tokens

- The tokens and their values are in `:root` in `assets/site.css`.
- Never use pure `#000` or `#fff`, except for the white of printed paper (`--print-bg`) and `--qr-background`, because QR scanners need maximum contrast.
- No colors beyond the pastel palette (`--card-0-*` to `--card-4-*`, the same as `CARD_COLORS` in `js/card-fields.js`), the slate-blue `--card-stat-icon-color`, and the green and red (`--result-correct`, `--result-wrong`) used only for the card reveal of a game, always with a check or cross icon.

### 7.2 Shape and depth

- `border-radius: 0` everywhere. No `box-shadow`, gradients, glows or blur.
- Separate elements with 1px solid borders and surface color only.

### 7.3 Typography

- System sans-serif stack (`--font-sans`). No web fonts except Material Symbols Sharp for icons.
- Body text is 16px in regular weight, titles and chip labels are bold, secondary text (labels, counts, placeholders) is `--text-muted`.

### 7.4 Components

- Inputs: `--surface` background, 1px `--border`, generous padding. No border on an input inside an already bordered container.
- Buttons: transparent or `--surface` background, 1px `--border`. Primary buttons: `--text` background, `--bg` text.
- Filter chips and toggles look alike: transparent or `--surface`, 1px `--border`; active: 1px `--text` border.
- Checkboxes: custom square. Unchecked: 1px `--border`. Checked: `--text` fill with a `--bg` checkmark.
- Bar charts: 8px bars filled with `--text`, on a `--surface` track. The bar of an active filter is slate-blue.
- List rows: compact height, separated by 1px `--border`.
- Top bar: every button looks like the Back button (icon-only square, transparent background, 1px `--border`), except Play without cards and Download on the create page, which are filled like primary buttons to be found easily (issue #93). A page title sits centered in the top bar and keeps its own styling. The landing page has no top-bar title.

### 7.5 States and accessibility

- Hover: the border changes to `--border-hover`.
- Keyboard focus: a clearly visible 2px `--text` outline. Never remove it.
- Disabled: `--disabled-opacity` with `cursor: not-allowed`. The control must still be readable.
- Errors and success messages must be understandable without color. Use a word or icon, for example "Error:".
- Text contrast meets WCAG AA: at least 4.5:1 for normal text, 3:1 for large text, UI graphics and the card divider line (in color and in grayscale).

### 7.6 Song cards

- The layout is in section 2.5. `js/card-renderer.js` draws the cards on every page and in the PDF.
- Background: one pastel color per song card. Title and data are in `--bg`, the artist in `--card-artist` (Q2). Cover cards use the separate striped design in section 2.4.
- Icons are Material Symbols Sharp, unfilled, with a thin consistent weight, in the slate-blue icon color, without rounded or circular decoration around them: `calendar_today`, `schedule`, `search`, `play_arrow`, `album`, `leaderboard`, `lyrics` and `attach_money`, in that order. Custom datapoints follow in the order they were added, with an icon from `CUSTOM_DATA_ICONS` in `js/card-fields.js`.
- Every icon must also be in the sorted `icon_names` list of the Google Fonts link of each page that uses it; card icons in those of create and play.
- The values stay readable for screen readers through the label of the card.

### 7.7 QR card (back)

- White background, a 1px outline around the QR code as on the play button, and the logo. Nothing else (Q3).

### 7.8 Playing indicator

- Square shapes in the pastel colors of the song cards.

### 7.9 Screen and print consistency

- Colors and borders look the same on screen and in print. When black-and-white mode changes the look, check both versions.

### 7.10 Landing page

- Black background from the dark theme, in the column and look of the create page. Top to bottom: Settings button at the top left, a large CHRONO wordmark about as wide as the column, a fan of three song cards, Play, Create New, the list of imported playlists. In a tall window, the content below the Settings button is centered vertically.
- The fan shows three popular songs, drawn with the shared card renderer so they look identical to generated cards. Its lower corners tuck behind Play; the cards never cover a control or text.
- Songs and pastel colors of the fan are random without duplicates. They change on every reload of the landing page and stay the same when moving between pages. The songs are a fixed list in `landing-fan.js`.
- The fan is decoration: hidden from screen readers, not focusable or clickable, without animation.
- The Settings button opens the play settings (`play/#settings`). It uses the play page's `settings` icon and sits where Back sits on other pages. Back from play settings opened this way leads to the landing page; opened from the play page, it returns to play.
- Play, Create New and the playlist rows are full-width `--surface` blocks with a 1px `--border`, as high as other app buttons. Every landing button and playlist link shows the hover border.
- Keep the layout simple and consistent with the rest of the app.

### 7.11 Screen sizes

- The site must be usable on all common screens: phones (from 320 px wide, upright and sideways), tablets and computers. Nothing is cut off, overlaps or scrolls sideways, except rows that are meant to scroll.
- The song list has as many columns as fit. The order of the create page stays the same on every screen.
- The top bar is the same on every page: it spans the page up to `--container-wide`, with its buttons at both edges. Other content stays in a centered column; in wide windows the play settings and the game setup use two columns.

## 8. Data, APIs and security

- Spotify: when it answers HTTP 429, respect the `Retry-After` header. Web API requests go through `js/spotify-api.js`, which does this.
- MusicBrainz: at most about one request per second, one after the other, never in parallel. Answers are cached.
- Supabase: only `js/cards-api.js` talks to the database. `session_id` is the edit secret of a playlist's cards: never select, show or log it. Use only the publishable (anon) key.
- `supabase/schema.sql` must stay safe to run again on a live database, and keep all cards.
- Insert external text (titles, artists, album names) with `textContent`, never `innerHTML`.
- Validate imported JSON and saved data before using it. Show a readable error that lists the problems.
- Never put tokens or personal data in URLs, committed files or console output.

## 9. JavaScript and architecture

- Every script is an ES module with one entry per page (`landing.js`, `play/app.js`, `create/app.js`) and one `init()`. The only classic scripts are the CDN libraries (Supabase, QR code) and `js/reload-outdated.js`, which has to run before everything else. No globals for communication between modules.
- Code that more than one page needs is in `js/`. These modules do not touch the page or the browser storage while they are imported, so tests can load them in Node.js.
- These literals are replaced by `.github/build-site.mjs` (run by `deploy.yml`) or `dev/server.mjs`. Keep them, unchanged, in these files:
  - `js/supabase.js`: `YOUR_SUPABASE_URL`, `YOUR_SUPABASE_PUBLISHABLE_KEY`
  - `play/app.js` and `create/app.js`: `YOUR_SPOTIFY_CLIENT_ID`, `https://accounts.spotify.com/authorize?`
  - `create/app.js`: `https://<YOUR-HOSTNAME>/chrono/play/?id=`, `https://open.spotify.com/embed/iframe-api/v1`
- Each deployment has its own folder for scripts and styles (`v/<commit>/`, made by `build-site.mjs`), so browsers never mix two versions. Load scripts, styles and modules only with relative paths. `js/reload-outdated.js` stays outside that folder and reloads a page whose folder is gone.
- Create and play have separate Spotify sign-ins: different scopes, token keys and storage (`sessionStorage` and `localStorage`).
- Race rule: something newer can start during every `await` (another card, another song, leaving the view). Async flows remember which task they belong to, and check after each `await` that it is still the current one before they change state or the page.
- Saving queue: on the create page, requests that change cards run one after the other through the queue in `create/card-sync.js`. An edit stays marked as `unsaved` until the database has its latest values, so it is sent again later when saving failed.
- Export files: a new field of a saved playlist, song, setting or game has to be added in `js/backup.js` or `play/backup-import.js`, otherwise exports lose it. The `unsaved` mark of songs is left out on purpose: an old file must not overwrite newer cards. Files exported by older versions must still import.
- Simple over clever: small functions, named constants at the top, no options or abstractions with a single user. Prefer pure functions for calculations.
- Comments explain why, not what. Keep the ones about quirks of Spotify, Safari, iOS and Android: each stands for a bug that was fixed.
- Use `async`/`await` with `try/catch`. Show a short, plain message in the page and log details with `console.error`, without tokens.

## 10. Before reporting a change as done

1. After any code change, run `node --test dev/tests/*.test.mjs`. All tests must pass; see [docs/testing.md](../docs/testing.md).
2. For anything visible, open the changed screen with the mocks ([docs/mock.md](../docs/mock.md)) and look at it, at 375 px width and on a wide window.
3. For cards or the PDF, open the PDF in the changed modes: one- and two-sided, Spacing off and on, color and black and white. The divider is visible in all of them.
4. Tab through new controls: the focus outline is visible. Check the contrast of new colors.
5. No console errors.

## 11. Open questions (ask before changing either side)

- **Q1, Month button:** the rules describe a toggle named Month that is off by default. In the app the button is labelled "Year" and looks pressed by default; pressing it shows "Month", not pressed. Which one should stay?
- **Q2, card front:** the renderer differs from sections 2.5 and 7.6. Title and artist take only the lines they need and the title shrinks until it fits. On the 45 mm reference card the padding is 8 px (top, bottom) and 16 px (sides), icons are 14 px, and the playlist name is 8 px while the logo is 9 px. Text is in a dark shade of the card color; `#444` is used only in black and white. There is no grid of cards on screen any more. Keep the renderer and update the rules?
- **Q3, card back:** the rules say one circle around the QR code and the logo above it. The app draws one square frame with a CHRONO logo in each of its four sides. Keep the frame and update the rules?
- **Q4, settings and sign-in:** the play settings need a Spotify sign-in, even when they are opened from the landing page only to change the language. Should they open without it?
- **Q5, text without a database:** when the Supabase library cannot be loaded, visitors read an instruction for developers ("Set SUPABASE_URL …"). Should there be a text for visitors?

## 12. Extending this file

- Add a rule only when the user explicitly states something new in their own message: a decision, preference or constraint. Do not add rules based on your own preferences, on code you read, or on your suggestions.
- Put the rule in the most relevant section, and add one line with the date and a short summary to [docs/decisions.md](../docs/decisions.md).
- If a new rule conflicts with an existing one, ask the user which one should apply. Then update the old rule and log the change. Do not keep both.
- Never remove a protected decision (section 2) unless the user explicitly asks.
- When the user answers an open question in section 11, move the answer into the right section and remove the question.
