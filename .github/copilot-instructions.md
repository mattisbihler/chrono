# .rules - Chrono

Read this whole file before changing anything.

## 0. How to work with this file

1. These rules record decisions the user has already made. Treat them as requirements, not suggestions.
2. Before any change, check it against section 2. If a request would undo a protected decision, stop and ask. Do not silently revert or "improve" it.
3. Apply only the change that was requested. Section 3 describes the workflow.
4. If the user adds a new rule, record it as described in section 13.

## 1. Project overview

Chrono is a small static website that creates Spotify song QR cards and plays them with a phone camera scanner.

- Stack: HTML, CSS, vanilla JavaScript. No framework, no build step, no package manager.
- Hosting: GitHub Pages at https://mattisbihler.github.io/chrono/ (the repository is private, but the Pages site is public). The most recently updated open pull request is at `/chrono/staging/`, on the same domain and with the same database (see README, Staging).
- Pages: `index.html` (landing), `play/` (scanner and Spotify playback), `create/` (playlist editor, card options, printing).
- Shared styles: `assets/site.css` (design tokens, screen styles, print layout).
- The Spotify client ID is public and lives in `play/app.js` and `create/app.js`. Never add a client secret.

## 2. Protected decisions

Each item below is a decision the user made. Do not reverse it.

### 2.1 Scanner (play page)

- After scanning, replace the camera square with a distinct card preview in the same square. Its back side shows the play indicator instead of a QR code; its turned-over side shows the track title, artist, and the card's selected, non-null card stats. Below it, show square icon-only controls for turning over the card, play/pause, and next card.
- Keep the camera viewfinder and post-scan card preview at the same screen position. Match the viewfinder's inner square to the square around the card-back playing indicator.
- Render the turned-over play-card front with the shared create-preview renderer and Supabase card data. Keep the create QR-card back styling, replacing the QR code with the centered playing indicator.
- In the normal/back-side view, show only playback controls and the subtle playing indicator. When the card is turned over, show the track title, artist, and any non-null card stats; never show play or cover art.
- Play and pause use Material Symbols Sharp (`play_arrow` and `pause`) and are centered horizontally and vertically in the button.
- The play button has a 1px `--border` outline, like the frame around the QR code.
- The play icon has square corners and matches the pause icon in shape and visual weight. No icon has rounded corners.
- The playing indicator uses the same pastel colors as the song cards. Card-data icons use the muted slate-blue color specified in section 7.6.
- The back button on the create page uses the same component and styling as the back button on the play page. The play page is the reference.
- Playback goes to this device by default. The app never searches for or switches to other devices then. If Spotify is missing from the start, it shows the error and Open Spotify right away, and says that another device or Automatic can be chosen in the play settings. Only when a connection that already worked drops, it first retries the same device silently for a few seconds.
- Never show a device error while the song is playing. Before showing one, the app asks Spotify whether the song plays after all, and it keeps checking while the error is shown and removes the error once the song plays.
- If playback fails while the phone lies face down, play a short error sound. Browsers only allow this after the page was tapped once.
- If Spotify no longer has the song of a scanned card, say so and keep the card on screen with a Fix card button. The form takes the Spotify link of the right song, optionally new values for the card's selected datapoints, and updates the card in Supabase; the printed title, artists and QR code stay. Only the browser that created the playlist can fix its cards, because `session_id` is the edit secret; elsewhere the message says so.
- Only with Automatic selected: if no Spotify device is available, the app tries to open the Spotify app and retry. This is best effort; do not promise it will work.
- While a song loads, the button shows the play icon. The playing indicator is hidden while loading or without a Spotify connection, expands from nothing when the music starts, and shows small grey bars when paused. The music counts as started when Spotify accepts the play command, because Spotify can report the song as playing seconds later. If it turns out that nothing plays, the indicator is hidden again.

### 2.2 Spotify authentication

- Redirect URIs must match exactly, including scheme, host, path, and trailing slash: `https://mattisbihler.github.io/chrono/play/` and `https://mattisbihler.github.io/chrono/create/`, and the same two under `/chrono/staging/`. Do not change them in code without asking, because they must also match the Spotify dashboard.
- Keep the public client ID in each `app.js`. Never add a secret.
- When Spotify rejects an account that is not on the app's allowlist, say so, keep the card on screen and offer another account. Do not show the Premium message.
- Do not log tokens, display tokens, or put tokens in URLs.

### 2.3 Create page (playlist editor)

Control layout, top to bottom:
- Top row: Back (left), Play without cards and Download (right, in this order).
- Download is an icon-only square matching the Back button's dimensions and look (see the top bar rule in section 7.4).
- Card options and card-data selection are grouped in a collapsed-by-default menu titled Card design.
- AI research-prompt and JSON import tools are grouped in a separate collapsed-by-default dropdown titled AI research. The distribution chart is in one titled Song statistics.
- Controls row, in this order: Black & white, 2-sided, 1 artist, Spacing, Month, Cover. They are shown in two rows of three.
- The card-data selector appears above the song list, with release year selected by default.
- Then the prompt-batch selector and "Copy batch research prompt" button.
- Year filters stay in one horizontally scrollable row.

Defaults:
- Black & white: off.
- Month: off. Year-only display is the default. Turning Month on shows MM/YYYY.
- Spacing: off.
- Cover: off.

Behavior:
- The select-all toggle selects or deselects all songs currently shown in the list, respecting any active filter or search.
- Card color mode, black-and-white, and primary-artist display are playlist-wide export settings, not per-song list-item controls.
- A year distribution of all selected songs is shown at the top of the list.
- The card-data selector controls which facts appear below the divider on card fronts: at most 8, the number that fits. The selection is saved with the cards in Supabase (`selected_data`), so the turned-over play card hides stored values that are not selected. Cards without a saved selection show every non-null value.
- The user can add datapoints of their own in Card design, with a name and an icon from a fixed list, and delete them; deleting asks first when songs have values for it. They behave like the built-in datapoints (list fields, filters, card fronts, play card) but are never part of the AI prompt or JSON import. They are saved in Supabase (`custom_data`).
- The site must keep working with a database on which the current `supabase/schema.sql` was not run yet. Custom datapoints then stay in the browser and the user is told so.
- Songs can be filtered by year and searched by song title or artist.
- Selected card-data fields are editable in place in the list, with their corresponding icons. Two data fields sit next to each other; title and artist each keep a full row. Placeholders say what to enter.
- The filter area shows one horizontally scrollable row for every selected datapoint, all like the release-year row, which comes first and is always there. There is no datapoint selector.
- The active playlist and song-data edits persist across reloads and navigation. Replace them only after a new playlist is explicitly started and successfully loaded.
- Opening an imported playlist shows its name in the create-page top bar.
- New playlists are started from the landing page; do not show a New Playlist button on the create page.
- Loading a playlist uses the Spotify album release dates. Original release dates (MusicBrainz first-release date of the matched recording) and song word counts (LRCLIB) are never looked up automatically: a button beside the datapoint in "Show on card fronts" explains that existing values are replaced, asks for confirmation, and then shows a progress bar. Songs without a match keep their value.
- "Copy batch research prompt" copies the prompt with the current batch and selected data types, except song length, which is provided by Spotify and must never be included in an AI prompt. The AI receives only each song's original one-based playlist ID, name, and artist. For batches larger than 20 songs, the prompt tells the AI not to search and to answer only from its existing knowledge. For year-only prompts in this no-search mode, the year is the earliest known year the underlying musical work was composed or first released, not the year of a specific performance, recording, cover, or arrangement. The field for pasting JSON appears only after a prompt is copied. Merged JSON is limited to the copied batch and matches songs by their original playlist IDs.
- Imported JSON is validated against the copied batch's playlist IDs, names, artists, and selected field types. Mismatches are reported to the user. They are not applied silently.
- The AI prompt wording changes depending on whether Month or Year-only is selected.
- The list is flat and compact: no border around the year field, all text fields look the same.
- The "1 artist" option keeps its current behavior.
- The Cover option adds one cover card as the first card of the PDF, with its own preview in Card design. Its front shows the playlist name inside the CHRONO logo frame, its back a very short how-to-play with icons, in the page language. Both sides use the first pastel color, or black and white.
- Keep the status-message area above the list in place when its message is empty, including after Download is pressed.

### 2.4 Export and print

- Clicking Download never changes, replaces, or re-renders the on-screen list. Print output is built in a hidden print container (or a print-only view) and is never shown on screen.
- The divider line between artist and selected card data on the card front must be visible in both color and black-and-white mode, and must look the same in both.
- The back of each QR card has a white background, even when the front is colorful.
- QR card decoration is limited to the logo and a single circle around the QR code.
- Generated card fronts and backs have no outer card outline.
- Cards and print squares have `border-radius: 0`.
- Print layouts follow section 6 exactly.

### 2.5 Song card layout (front)

Each card uses `display: flex; flex-direction: column; justify-content: space-between; align-items: center; text-align: center; padding: 20px 16px;`. The front has no logo; show the CHRONO logo only on the back, above the QR code. Show the playlist name at the top of the front, in the same small size as the back's CHRONO logo. The front has two content zones:

- Middle: title and artist in a wrapper with `margin: auto 0` and `gap: 8px`. Each reserves the height of two lines, so all cards have consistent name and artist areas. Align a one-line title to the bottom of its reserved area so its visible gap to the artist matches a two-line title. The title is bold with `line-height: 1.2`, so two-line titles stay compact and centered.
- Bottom: the divider line, the existing small square icon, and selected data values in a compact grid. When multiple values are selected, pair each with a 16x16 line icon; when exactly one value is selected, omit its icon and keep the prominent sizing. Release date is MM/YYYY, or YYYY in year-only mode. No large empty space above the divider.

Typography on the card: title and selected data values are bold. The artist is a lighter weight or muted color (`#444`).

The grid gap between cards on screen is `16px`.

### 2.6 Visual theme

- Dark, flat, monochrome. Full spec in section 7.
- Pastel colors appear only on song cards and the playing indicator. Card-data icons use the muted slate-blue icon color.

### 2.7 Motion-gated playback

- The Settings page can require the phone to be turned face down before playback starts. Use device orientation events, and disable the setting when no accessible orientation sensor is available.
- When the setting is on but the browser forgot the sensor permission (for example after a reload on an iPhone), ask for it again with a button on the card screen. Do not go back to the camera.
- The play length is either the whole song or a custom whole number of seconds, starting at 1.
- Play settings use the same bordered blocks as the export settings on the create page.
- On phones and tablets whose browser supports it, a play setting shows the play page in full screen, without the address bar.
- Play settings do not confirm that a change was saved. Show a message only when something went wrong.

### 2.8 Language

- The interface is available in English and German. The language setting is in play settings and applies to the landing, play and create pages.

### 2.9 Game without printed cards

- The play button on the create page, left of Download, starts a game with the selected songs on one device. It is part of the play page (`play/#game-setup`, `play/#game`), so the Spotify redirect URIs stay as they are.
- The setup asks for the number of players or teams (1 to 8), their names, the cards to win (10 by default) and one datapoint per game. Only datapoints selected in Export settings that can be sorted are offered; the user's own ones only when all their values are numbers.
- Every team has its own timeline, which starts with one random card that counts towards the cards to win. Teams take turns; each song is played once.
- The game looks like the play page with a timeline at the bottom. The middle of the timeline is where the new card goes. Cards grow near the middle, like in the Apple dock. There are no indicators above the timeline.
- The timeline moves calmly: it follows a finger more slowly than one to one, and a flick moves it only a little further. With a mouse, buttons at both ends, the wheel and the arrow keys move it by one position. Phones that support it vibrate very briefly at each new position.
- There is no button for turning over the card. A confirm button replaces Next card. Confirming turns the card over: a correct card gets a green frame, a wrong one a red frame; no text says so. The confirm button then becomes a Continue button. Pressing it moves a correct card from the middle into its place in the timeline with a short, playful animation, or discards a wrong one, and starts the next song.
- A timeline stays where its team left it. It does not go back to its middle when the next round starts.
- One row at the top lists all teams with their number of cards. The team whose turn it is is highlighted; no text says whose turn it is.
- Only the order counts. With equal values (as shown on the cards), both sides are correct.
- The first team with enough cards wins. When all songs are played, the team with the most cards wins.
- Turning the phone over before playback and the play length also apply to games.
- Names, cards to win and the timeline layout can be changed in the play settings during a game. The setting for showing all timelines is always visible, and explains itself when it is not available.
- On tablets, all timelines can be shown around the screen all the time: two teams opposite each other, up to four teams on four sides. The card is exactly in the middle of the screen and faces the team whose turn it is.

### 2.10 Export and import of saved data

- Play settings have one block to export everything (all playlists, the play settings and an unfinished game) and to import a file. The create page exports only the open playlist, in the collapsed-by-default menu Share playlist, without any settings.
- The file contains the session ID of each playlist, so another browser can edit the same cards. The text next to every export says that anyone with the file can edit the cards.
- Never export Spotify tokens or sign-in data, the client ID, the playback device or cached lookups. Only the fields listed in `js/backup.js` are written and read.
- Imported files are checked completely before anything is written, and an import that cannot be saved is undone completely.
- An import adds playlists and never removes any. It asks before replacing a playlist with different content, and warns when this browser would lose the right to edit its current cards. An unfinished game in this browser is kept.

## 3. Working rules for the agent

- Make the smallest change that satisfies the request. Do not refactor, rename, reformat, reorder, or "tidy up" unrelated code.
- Do not remove or change a feature unless asked. If code looks unused, ask before deleting it.
- Do not change visible text (labels, copy, prompts) unless asked. Rename a button only when the user asks for it.
- Do not rename stored keys or change the JSON import/export format without asking. Saved data and the AI prompt depend on them.
- When the user lists several changes, do them in the order given, one at a time, and confirm each one before starting the next.
- Do not add dependencies, frameworks, build tools, analytics, trackers, or new third-party network calls without asking.
- If a request conflicts with a rule in this file, stop, name the rule, and ask. Do not pick one silently.
- After each change, report: the files changed, what changed (1 to 3 lines), and anything you could not do or could not verify.
- After completing and verifying a requested change, create a git commit with a very short message explaining the change. Commit only files related to the request.
- Do not describe a visual result as verified unless you actually checked it (print preview, screenshot, or browser test).

## 4. HTML practices

- Use semantic structure: `<header>`, `<main>`, `<section>`, `<footer>`. One `<h1>` per page.
- Use `<button type="button">` for actions and `<a href>` for navigation. Never use a `<div>` or `<span>` as a button.
- Every form control has a visible `<label>` or an `aria-label`. Icon-only buttons have both `aria-label` and `title`.
- Show and hide UI with the `hidden` attribute, not with inline styles.
- Use `<template>` for repeated markup (song rows, print cards) and clone it in JavaScript.
- Decorative SVG and icons get `aria-hidden="true"`. Meaningful images get `alt` text.
- Load scripts with `defer`: `<script src="app.js" defer></script>`. No inline `<script>` blocks containing logic, and no inline event handlers such as `onclick=`.
- No inline `style=` attributes, except when JavaScript sets a single dynamic CSS custom property (for example `--pct`).
- JavaScript hooks use `data-*` attributes (for example `data-role="play"`). Do not select elements by classes that are used for styling.
- Each page includes `<meta name="viewport" content="width=device-width, initial-scale=1">`.
- Keep the existing page structure when restyling. Restyling changes appearance, not structure.

## 5. CSS practices

- One stylesheet: `assets/site.css`. Organize it in this order, with a comment header for each section: 1 tokens, 2 base, 3 shared components, 4 play page, 5 create page, 6 song cards, 7 print.
- All colors, spacing, font sizes, and borders come from custom properties defined in `:root`. Do not write hex, rgb, or hsl values outside `:root`. The only exception is the values already defined in `:root`.
- Use the token names from section 7.1. When a new value is needed, add a token to `:root` and use it. Do not hardcode a new value.
- Apply `box-sizing: border-box` to everything.
- Use `gap` for spacing between flex and grid children, not margins.
- Do not use `!important`, ID selectors for styling, or selectors nested more than three levels deep.
- Class names are lowercase, hyphenated, and prefixed by component: `card-title`, `play-button`, `filter-chip`.
- Never write `outline: none` without a visible replacement.
- Use `rem`, `%`, and `fr` for screen layout. Use `mm` only for print.
- The same component uses the same class on every page. For example, the back button on play and create share one class.
- No decorative effects: no `border-radius`, `box-shadow`, gradients, blur, or glow.

## 6. Print layout (A4)

### 6.1 Geometry

- Page: 210 mm by 297 mm. Use `@page { size: A4; margin: 0; }`.
- `m` is the outer page margin and `g` is the gap between squares.
- Default (Spacing off): `m = 0 mm`, `g = 0 mm`. Cards sit flush edge to edge.
- Spacing on: use `--print-margin` and `--print-gap`. Suggested starting values are 5 mm and 3 mm unless the code already defines them (see section 12).
- Always 4 columns. Square size: `s = (210 − 2m − 3g) / 4`.
- Rows per page: `r = floor((297 − 2m + g) / (s + g))`.
- Check: `2m + r·s + (r − 1)·g ≤ 297`. If this fails, reduce `r`.
- Default values: `s = 52.5 mm`, `r = 5`, so 20 squares per page.
- Spacing on with 5 mm and 3 mm: `s ≈ 47.75 mm`, `r = 5`.
- Compute these values in JavaScript from `m` and `g`, using one pure function such as `calcPrintGrid({ margin, gap })`. Do not hardcode the numbers, so the spacing toggle scales the squares correctly.
- Every square is an exact square (equal width and height) with `border-radius: 0`.

### 6.2 Double-sided layout (mirrored)

- Front page: text squares, filled left to right and top to bottom, 4 per row, `r` rows.
- Back page: the QR codes for the same items on the same sheet, with each row's column order reversed (column `c` goes to column `3 − c`). Each QR code then sits directly behind its text square.
- If the last row is incomplete, leave the missing slots as empty placeholders. Do not shift items to fill them. The reversal still aligns the back page correctly.
- Alternate front and back pages until all items are printed.
- Placeholder slots are invisible: no background, no border.

### 6.3 Single-sided layout

- Each row holds 4 squares in 2 pairs: `[Text][QR][Text][QR]`. Each text square sits next to its matching QR square on the same sheet.
- Items per page: `2r`.

### 6.4 Print details

- Apply `-webkit-print-color-adjust: exact; print-color-adjust: exact;` to the print container and card elements, so backgrounds and borders print.
- Use `break-inside: avoid` and explicit page breaks between sheets. A square must never split across pages.
- The print container is hidden on screen and shown only inside `@media print`.

## 7. Design guide

### 7.1 Tokens

Define these in `:root` in `assets/site.css`:

```css
:root {
  /* Colors (monochrome). Never use pure #000 or #fff. */
  --bg: #111111;
  --surface: #1a1a1a;
  --border: #2e2e2e;
  --border-hover: #555555;
  --text: #e6e6e6;
  --text-muted: #8f8f8f;
  --card-stat-icon-color: #52687e;

  /* Card colors */
  --card-artist: #444444;      /* artist text on pastel cards */
  --result-correct: #5fae83;   /* card reveal of a game only, see section 2.9 */
  --result-wrong: #d9706c;     /* card reveal of a game only, see section 2.9 */
  --qr-background: #ffffff;    /* exception: QR scanners need maximum contrast. Do not change. */
  /* Pastel accents: --pastel-1 ... --pastel-n. Copy the existing values here (see section 12). */

  /* Shape */
  --radius: 0;                 /* keep at 0. Do not introduce other radii. */
  --border-width: 1px;
  --focus-width: 2px;

  /* Spacing */
  --space-1: 4px;
  --space-2: 8px;
  --space-3: 12px;
  --space-4: 16px;
  --space-5: 20px;
  --space-6: 24px;

  /* Type */
  --font-sans: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --fs-body: 16px;
  --fs-small: 14px;

  /* Components */
  --bar-height: 8px;
  --disabled-opacity: 0.4;
}
```

### 7.2 Shape and depth

- `border-radius: 0` everywhere: buttons, chips, inputs, checkboxes, dropdowns, modals, images, progress bars, QR cards, and print squares.
- No `box-shadow`, gradients, glows, or blur.
- Separate elements with 1px solid borders and surface color only.

### 7.3 Typography

- Use the system sans-serif stack (`--font-sans`). No web fonts except Material Symbols Sharp for icons. No decorative fonts.
- Body text: 16px, regular weight.
- Titles and chip labels: bold.
- Secondary text (labels, counts, placeholders): `--text-muted`.

### 7.4 Components

- Cards: `--surface` background, 1px `--border`, about 16px padding, 8px gap between items. Song cards follow section 2.5 instead.
- Inputs: `--surface` background, 1px `--border`, generous padding. Focus shows a 2px `--text` outline. Do not place a border on an input inside an already bordered container.
- Buttons: transparent or `--surface` background, 1px `--border`.
- Primary buttons: `--text` background, `--bg` text.
- Filter chips: transparent or `--surface`, 1px `--border`. Active state: 1px `--text` border.
- Toggles: same visual language as chips.
- Checkboxes: custom square. Unchecked: 1px `--border`. Checked: `--text` fill with a `--bg` checkmark.
- Bar charts (year distribution): 8px bars filled with `--text`, on a `--surface` track.
- List rows: compact height, separated by 1px `--border`. No radius.
- Top bar: every top-bar button looks like the Back button (icon-only square, transparent background, 1px `--border`). A page title sits centered in the top bar and keeps its own styling. The landing page has no top-bar title.

### 7.5 States and accessibility

- Hover: the border changes to `--border-hover`.
- Keyboard focus: a clearly visible 2px `--text` outline. Never remove it.
- Disabled: `opacity: var(--disabled-opacity)`, with `cursor: not-allowed`. The control must still be readable.
- Errors and success messages must be understandable without color. Use a word or icon, for example "Error:" or "Saved:".
- Text contrast meets WCAG AA: at least 4.5:1 for normal text and 3:1 for large text and UI graphics. `--text-muted` on `--bg` is about 5.8:1, and on `--surface` about 5.4:1.
- The card divider line must have at least 3:1 contrast against the card background, in color and in grayscale.

### 7.6 Song cards (on screen and as print fronts)

- Layout is defined in section 2.5.
- Background: one pastel accent per card, taken from the pastel tokens. Pastel is the only color accent.
- Text on pastel: title and selected data in `--bg`, artist in `--card-artist`. Check contrast against every pastel value.
- The divider line has the same color and thickness in color and black-and-white modes. It must stay visible in grayscale.
- The small square icon has no radius.
- When multiple card-data values are shown, use Material Symbols Sharp icons: `calendar_today`, `schedule`, `search`, `play_arrow`, `album`, `leaderboard`, `lyrics`, and `attach_money`, in that order. Custom datapoints follow in the order they were added, with an icon from `CUSTOM_DATA_ICONS` in `js/card-renderer.js`; every icon must also be in the sorted `icon_names` list of the Google Fonts links of the create and play pages. Omit the data icon when exactly one value is shown. Icons are unfilled, sharp, and 16x16px, with a consistent thin weight and muted slate-blue color. Do not use rounded corners or circular elements. Keep the data values visible and provide accessible icon labels when icons are present.
- Grid gap between cards on screen: `16px`.

### 7.7 QR card (back)

- Background: `--qr-background` (white). This is the one exception to the "no pure #fff" rule.
- A 1px `--border` outline frames the QR code, as on the play button.
- Decoration: the logo and one circle around the QR code. Nothing else.

### 7.8 Playing indicator

- Square shapes, no radius.
- Uses the same pastel colors as the song cards.

### 7.9 Screen and print consistency

- Colors and borders must look the same on screen and in print. When black-and-white mode changes the look, check both versions.

### 7.10 Landing page
- Use a black background from the existing dark theme.
- Show a large CHRONO wordmark above the fan, about as wide as the column. In a tall window, the content below the Settings button is centered vertically.
- Between the wordmark and Play, show a clean fan of three popular-song cards, drawn with the shared card renderer so they look identical to generated cards. The lower corners tuck behind Play; the cards never cover a control or text.
- Songs and pastel colors of the fan are random without duplicates. They change on every reload of the landing page and stay the same when moving between pages. The songs are a fixed list in `landing-fan.js`.
- The fan is decoration: hidden from screen readers, not focusable or clickable, without animation.
- Show a Settings button at the top-left, followed by Play and Create New beneath the wordmark and the imported-playlist list.
- The landing Settings button opens play settings (`play/#settings`). It uses the play page's `settings` icon and sits where the Back buttons sit on other pages. Back from play settings opened this way leads to the landing page; opened from the play page, it returns to play.
- Landing action buttons use the same height as other app buttons.
- The landing page uses the create page's column and look: Play, Create New and the imported-playlist rows are full-width `--surface` blocks with a 1px `--border`, all the same width. Every landing button and playlist link shows the hover border.
- Keep the layout simple and consistent with the rest of the app.

### 7.11 Screen sizes

- The site must be usable on all common screens: phones (from 320 px wide, upright and sideways), tablets and computers. Nothing is cut off, overlaps or scrolls sideways, except rows that are meant to scroll.
- The song list has as many columns as fit. The order of the create page stays the same on every screen.

## 8. Data, APIs, and security

- Spotify: use the Web API with the public client ID. When Spotify returns HTTP 429, respect the `Retry-After` header.
- MusicBrainz: stay at or below about one request per second. Queue requests and never send them in parallel. Cache results in memory, and in storage only if the existing code already does.
- Insert external text (titles, artists, album names) with `textContent`, never `innerHTML`.
- Imported JSON: wrap `JSON.parse` in `try/catch`. Validate the structure. Check that each item's index, title, and artist match the song list. Show a readable error that lists the mismatches.
- Dates (recommended): store the year, the month if known, and the source (for example `musicbrainz`, `spotify`, `ai`, or `manual`). Display as YYYY or MM/YYYY depending on the current mode.
- Never put tokens or personal data in URLs, in committed files, or in console output.
- Do not add third-party scripts or trackers without asking.

## 9. JavaScript practices

- Start each `app.js` with `"use strict";` or wrap it in an IIFE. Avoid accidental globals.
- Prefer `const`. Use `let` only when the value is reassigned.
- Run one `init()` function on load.
- Put constants at the top of each file: client ID, redirect URI, MusicBrainz base URL, print values.
- Separate the work into layers: data (fetching, parsing, date resolution), state, and rendering.
- Keep layout math (the print grid) in pure functions that can be checked from the browser console.
- Attach event listeners in JavaScript. Use event delegation for lists.
- Use `async`/`await` with `try/catch`. Show a short, plain message in the UI and log details with `console.error`.

## 10. Verification checklist

Run this before reporting a change as done:

- Play page: metadata is visible only on the turned-over card, with title, artist, and non-null card stats. Play and pause are centered. The layout works at a 375 px width.
- Create page: Download keeps the list on screen. Select-all works with filters active. Search and year filters work. Dates are editable. The JSON field appears only after the prompt has been copied.
- Create list status spacing remains in place after Download, even when the status message is empty.
- Print preview on A4, margins none, background graphics on, for:
  - single-sided and double-sided layouts
  - Spacing off and on
  - Black & white on and off
  - Check: 4 per row, no overflow, no split squares, no radius, divider line visible in black and white. For double-sided, pages 1 and 2 must align when held up to a light.
- Keyboard: Tab through every control. The focus outline is visible.
- Contrast check for any new color.
- No console errors.

## 11. Summary of prohibited changes

- Showing track metadata on the scanner or normal/back-side view; the turned-over card may show only title, artist, and non-null card stats.
- Adding a Spotify client secret, or changing the redirect URIs.
- Making Download replace or alter the on-screen list.
- Adding any border-radius, box-shadow, or gradient.
- Using pure #000 or #fff, except `--qr-background`.
- Adding colors beyond the pastel palette, the muted slate-blue card-data icon color, and the green and red used only for the card reveal of a game (always with a check or cross icon).
- Reintroducing `makeCircuit()` or circuit decorations.
- Adding frameworks, libraries, or a build step.
- Changing the page structure while restyling.

## 12. Open questions (ask before implementing)

- Pastel palette: copy the existing pastel values into `--pastel-*` tokens. Do not invent new ones.
- "1 artist" option: confirm its current behavior before changing anything about it.
- Print margin and gap: confirm the values (5 mm and 3 mm are suggestions).
- Card spacing: music cards use `20px 16px` padding and a `16px` grid gap (section 2.5). Other cards follow the design guide (16px padding, 8px gap). Confirm this split.
- QR background: this file treats the white QR background as an exception to the "no pure #fff" rule. Confirm.

## 13. Extending this file

- Add a rule only when the user explicitly states something new in their own message: a decision, preference, or constraint. Do not add rules based on your own preferences, on code you read, or on your suggestions.
- Put the rule in the most relevant section. Add one line to section 14 with the date and a short summary.
- If a new rule conflicts with an existing one, ask the user which one should apply. Then update the old rule and log the change. Do not keep both.
- Never remove a protected decision (section 2) unless the user explicitly asks.
- When the user answers an open question in section 12, move the answer into the right section and remove the question from section 12.

## 14. Decision log

- 2026-12-08: Initial rules file created from the project brief and README.
- 2026-12-08: Commit completed requested changes with a short message.
- 2026-12-08: Keep create-list status spacing after Download.
- 2026-12-08: Card fronts show selected song data below the existing divider and icon.
- 2026-12-08: Replace visible card-data labels with consistent sharp 16x16 line icons.
- 2026-12-08: Add slow drifting artist lines behind the landing logo; names live in assets/artists.json.
- 2026-12-08: Add an optional face-down motion gate before playback, unavailable without an accessible orientation sensor.
- 2026-12-08: Show the CHRONO logo only on QR card backs, above the QR code.
- 2026-12-08: Reserve consistent two-line heights for song names and artists on every card.
- 2026-12-08: Slow the landing artist-name drift.
- 2026-12-08: Vary landing artist-line sizes and add vertical spacing to prevent overlap.
- 2026-12-08: Center a larger static white CHRONO wordmark with repeats on both sides.
- 2026-12-08: Replace one moving artist line with a stationary white CHRONO wordmark using the same font size.
- 2026-12-08: Omit the card-data icon when exactly one value is selected and bottom-align one-line titles in their reserved area.
- 2026-12-08: Keep Spotify-provided song length out of every AI prompt.
- 2026-12-08: Remove the debug view and its offline sample mode.
- 2026-12-08: Use Material Symbols Sharp for card-data and playback icons.
- 2026-12-08: Generate card-data research prompts in batches of 10 and merge responses by playlist index.
- 2026-12-08: Place the landing wordmark on the top line with one CHRONO word centered horizontally.
- 2026-12-08: Send only song ID, name, and artist to card-data prompts; require those identifiers in responses and prohibit searching for batches over 20.
- 2026-12-08: In no-search year prompts, use the original musical work's composition or first-release year, not the year of the listed performance or arrangement.
- 2026-12-08: Remove outer outlines from generated card fronts and backs while keeping the QR frame.
- 2026-12-09: Remove the independent 4 mm printer-margin setting.
- 2026-12-08: Keep the active playlist and its data edits persistent until a new playlist is explicitly loaded.
- 2026-12-08: Keep landing background text sizes fixed across window widths.
- 2026-12-08: Add icons and compact styling to the landing actions.
- 2026-12-08: Show landing actions as logo-like repeated text rows with only the center label bright and no icons.
- 2026-12-08: Replace circular landing-word separators with squares.
- 2026-12-08: Keep landing artist text static on one line and action labels smaller than CHRONO.
- 2026-12-08: Replace the landing artist backdrop and repeated-text actions with three compact icon buttons beneath a modest CHRONO wordmark.
- 2026-12-08: Group card options and card-data selection in collapsed export settings, keep AI tools in a separate dropdown, keep year filters in one scrollable row, and improve spacing between sections.
- 2026-12-08: Separate AI prompt and JSON import tools into their own collapsed dropdown.
- 2026-12-08: Match landing action button height to the shared button height.
- 2026-12-08: Replace the create-page New Playlist button with landing-page Create New.
- 2026-12-08: Place the landing Settings button at the top-left.
- 2026-12-08: Place Create New below Play and above the imported-playlist list.
- 2026-12-08: Show the selected playlist name in the create-page top bar.
- 2026-12-08: Make Download a square icon button the same size as Back.
- 2026-12-09: Show the playlist name above the song title on each card front, at the same size as the back wordmark.
- 2026-12-09: Allow only song title and artist on the turned-over play-page card preview.
- 2026-12-09: Replace the scanner square after scanning with a distinct flip-card preview and three square icon controls.
- 2026-12-09: Show Supabase card stats on the turned-over play-page card.
- 2026-12-09: Use the create-preview card renderer for play-card fronts and QR-card back styling with a centered playing indicator.
- 2026-12-09: Keep card color mode, black-and-white, and primary-artist settings playlist-wide in Export settings.
- 2026-12-09: Align the camera viewfinder with the post-scan card preview and match their inner squares.
- 2026-12-10: Make every top-bar button look like Back and move page titles into the top bar (none on the landing page).
- 2026-12-10: Open play settings from a landing Settings button at the Back button position; Back from there returns to the landing page.
- 2026-12-10: Redesign the landing page to match the create page, with full-width actions and playlist rows and hover borders on every button.
- 2026-12-10: Add English and German interface languages with a language setting in play settings (issue #7).
- 2026-12-12: Play on this device by default and search for devices only with Automatic; hide the playing indicator and show the play icon until the music starts.
- 2026-12-20: Let the browser that created a card fix its Spotify song and datapoints when the song is gone (issue #45).
- 2026-12-20: When a working Spotify connection drops with This device selected, retry the same device silently for a few seconds before showing the error; never switch to another device (issue #38).
- 2026-12-20: Explain accounts that are not on the Spotify allowlist and offer another account (issue #36).
- 2026-12-20: Rename the create-page sections to Card design, AI research and Song statistics (issue #43).
- 2026-12-20: Ask for motion sensor access again after a reload instead of returning to the camera (issue #37).
- 2026-12-20: Look up release dates and word counts only with a button, a confirmation and a progress bar (issue #41).
- 2026-12-20: Play an error sound when playback fails while the phone lies face down (issue #38).
- 2026-12-20: Give every selected datapoint its own filter row instead of one row with a datapoint selector; replaces the layout of issue #30 (issue #42).
- 2026-12-20: Replace the play length list with a whole-song toggle and a number of seconds (issue #34).
- 2026-12-20: Show the playing indicator as soon as Spotify accepts the play command (issue #40).
- 2026-12-21: Do not show a device error while the song is playing, and remove it once the song plays (issue #62).
- 2026-12-20: In games, remove the indicators above the timeline, continue with a button, calm the timeline and add mouse controls and vibration, and center the card between all timelines (issue #54).
- 2026-12-21: In games, keep the timeline position between rounds, move a correct card into the timeline, show all teams in one row, and remove the messages for correct, wrong and saved; add a full screen setting (issue #60).
- 2026-12-20: Group play settings in the same bordered blocks as the export settings (issue #29).
- 2026-12-20: Do not confirm saved play settings with a message (issue #46).
- 2026-12-20: Show a fan of three random popular-song cards on the landing page, chosen anew on every reload but kept when moving between pages (issue #28).
- 2026-12-21: Enlarge the landing wordmark to about the column width, keep the fan's lower corners behind Play on wide screens, and center the content in tall windows (issue #61).
- 2026-12-20: Show song data fields two per row below full-width title and artist, with placeholders that name the field, and use one filter row with a datapoint selector below the year filters (issue #30).
- 2026-12-20: Add an optional cover card with the playlist name and how to play (issue #56).
- 2026-12-20: Let users add and delete their own datapoints with a name and icon, and save them with the cards in Supabase (issue #18).
- 2026-12-21: Export and import saved playlists and settings as a file, including the right to edit the cards (issue #63).
- 2026-12-20: Save which datapoints are shown with the cards; the turned-over play card shows only selected, non-null values, at most 8 (issue #18).
- 2026-12-20: Add a game without printed cards (section 2.9), with green and red for its card reveal (issue #44).
- 2026-12-21: Make the site usable on all common phones, tablets and computers (section 7.11).
- 2026-12-22: Deploy the most recently updated open pull request to `/chrono/staging/` on the live domain, so it can be tried before merging.
