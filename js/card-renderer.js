"use strict";

// Canvas renderer for Chrono song cards, shared by the create page (preview and
// PDF export) and the play page (turned-over card). Exposes window.chronoCardRenderer.
//
// Card content is laid out on a reference card and scaled as a whole to the real
// card size, so it looks the same on every size. Edit CARD_STYLE to change it.
(() => {
  const PDF_DPI = 600;
  const pt = points => points * 4 / 3; // typographic points to CSS pixels

  const pxFromMm = millimeters => millimeters * 96 / 25.4;

  // Card width in mm at which the values in CARD_STYLE appear at their true size.
  // Set this to the card width of the PDF export with Spacing on.
  // Card width in mm at which the values in CARD_STYLE appear at their true size.
  // Set this to the card width of the PDF export with Spacing on.
  const REFERENCE_CARD_MM = 45;
  const REFERENCE_SIZE = pxFromMm(REFERENCE_CARD_MM);

  // Lengths are CSS pixels (96 dpi) on the reference card, font sizes use pt().
  const CARD_STYLE = {
    front: {
      insetX: 16,                  // left and right content inset
      paddingTop: 8,               // card edge to playlist name
      paddingBottom: 8,            // last stat to card edge
      textOffsetY: 0,              // moves title and artist; positive is down
      playlist: { fontSize: 8, alpha: 0.40 },
      // Title and artist font size by number of data rows (0 to 3).
      textSizes: {
        0: { title: pt(20), artist: pt(10) },
        1: { title: pt(16), artist: pt(8) },  // one or two values
        2: { title: pt(16), artist: pt(8) },  // three or four values
        3: { title: pt(12), artist: pt(6) }   // five or more values
      },
      // The title shrinks from its textSizes value down to minFontSize until it fits.
      title: { fontWeight: 700, maxLines: 2, lineHeightFactor: 1, minFontSize: pt(8) }, // line height relative to font size
      artist: { maxLines: 2, alpha: 0.72, monochromeColor: '#444444', lineHeightFactor: 1 },
      titleArtistGap: pt(2), // title and artist lines
      divider: {
        height: 6,                 // space reserved for line and marker
        lineY: 3,                  // line position inside that space
        lineWidth: 1,
        markerSize: 5,
        markerY: 0.5               // marker top inside that space
      },
      stats: {                     // two or more values
        fontSize: pt(10),
        fontWeight: 600,
        top: 16,                   // divider top to first row
        rowGap: 4,
        rowHeightFactor: 1.1,      // row height relative to fontSize (at least iconSize)
        iconSize: 14,
        iconWeight: 300,
        iconGap: 3,                // icon to value
        cellPadding: 3,            // free space between the left and right column
        minFontSize: pt(7)         // long values shrink down to this before being cut
      },
      singleStat: {                // exactly one value
        fontSize: pt(22),
        minFontSize: pt(14),       // long values shrink down to this before being cut
        fontWeight: 600,
        capHeight: 0.72            // approximate digit height relative to fontSize
      }
    },
    back: {
      qrSize: 0.43,                // share of the card; keep equal to the QR drawn by the caller
      frameScale: 1.4,             // frame size relative to the QR code
      lineWidth: 1,
      logo: {
        text: 'CHRONO',
        fontSize: 9,
        fontWeight: 400,
        padding: 4,                // free space between the logo and each line end
        offset: 0                  // moves the logos outwards (+) or inwards (-)
      }
    },
    cover: {                       // optional first card of a deck: playlist name, and how to play on its back
      frameSize: 0.84,             // front: share of the card inside the logo frame
      logoFontSize: 13,
      titleInset: 24,              // front: left and right inset of the playlist name
      title: { fontWeight: 700, fontSize: pt(22), minFontSize: pt(9), maxLines: 4, lineHeightFactor: 1.05 },
      titleDividerGap: 10,
      dividerWidth: 64,
      heading: { fontWeight: 700, fontSize: pt(12), minFontSize: pt(8), centerY: 22 },
      dividerTop: 35,              // back: below the heading
      steps: { top: 46, bottom: 8, iconSize: 20, iconWeight: 300, iconGap: 9, fontSize: pt(8), fontWeight: 600, lineHeight: 12.5, maxLines: 2 }
    }
  };

  // PDF sheet spacing in millimetres, used when Spacing is on. Edit these values to
  // change the export; js/card-preview.html shows the sheet and reloads on save.
  // Row of a sheet: padding | frame | frameGap | card | frameGap | frame | bridge | frame | ...
  const PRINT_SPACING = {
    printerPadding: 8,     // white page edge that holds the cutting marks
    frameGap: 0,           // white between a card front and its frame
    frameWidth: 0,         // black frame around card fronts; 0 draws none
    frameBleed: 0,         // extra black past the cut line, so an off cut shows no white; layout unchanged
    bridge: 4.5,             // white between two frames, cut (or folded) in its centre
    foldClearance: 1,      // white between the frame and a fold line (single-sided); no bleed there
    cutMarkLength: 1,      // length of each cutting mark
    cutMarkClearance: 3, // white between a cutting mark and the frame area
    cutMarkWidth: 0.2      // line width of the cutting marks
  };

  // Page margin and gap (mm) for the print grid: each card keeps room for its frame.
  function printSpacing(spacing = PRINT_SPACING) {
    const around = spacing.frameGap + spacing.frameWidth;
    return { margin: spacing.printerPadding + around, gap: 2 * around + spacing.bridge };
  }

  // Material Symbols Sharp ligature per card-data field.
  const CARD_DATA_SYMBOLS = {
    'release-date': 'calendar_today',
    duration: 'schedule',
    'shazam-tags': 'search',
    'spotify-streams': 'play_arrow',
    'units-sold': 'album',
    'peak-chart': 'leaderboard',
    'word-count': 'lyrics',
    earnings: 'attach_money'
  };

  // Material Symbols Sharp names a user can give to a custom datapoint. Every name must also be in
  // the icon_names list of the Google Fonts link in create/index.html and play/index.html.
  const CUSTOM_DATA_ICONS = [
    'star', 'favorite', 'mood', 'thumb_up', 'person', 'group', 'public', 'translate',
    'location_on', 'flag', 'music_note', 'piano', 'mic', 'headphones', 'radio', 'tv',
    'movie', 'theater_comedy', 'celebration', 'emoji_events', 'speed', 'bolt', 'local_fire_department', 'category'
  ];
  const FALLBACK_DATA_ICON = 'category';
  const CUSTOM_DATA_LIMITS = { name: 30, value: 60 }; // characters
  const MAX_CARD_DATA = 8;                            // values that fit on a card front

  // Custom datapoints from the database or browser storage: [{ key, name, icon, value }].
  // Drops invalid and repeated entries and replaces icons that are not in the list above.
  function readCustomData(entries) {
    const text = (value, length) => (typeof value === 'string' ? Array.from(value.trim()).slice(0, length).join('') : '');
    const seen = new Set();
    return (Array.isArray(entries) ? entries : []).flatMap(entry => {
      const key = entry?.key;
      const name = text(entry?.name, CUSTOM_DATA_LIMITS.name);
      if (typeof key !== 'string' || !/^custom-[a-z0-9]{1,32}$/.test(key) || !name || seen.has(key)) return [];
      seen.add(key);
      return [{
        key,
        name,
        icon: CUSTOM_DATA_ICONS.includes(entry.icon) ? entry.icon : FALLBACK_DATA_ICON,
        value: text(entry.value, CUSTOM_DATA_LIMITS.value)
      }];
    });
  }

  const fits = (context, text, maxWidth) => context.measureText(text).width <= maxWidth;

  // Splits text into at most maxLines lines no wider than maxWidth, breaking at spaces
  // and, for words wider than a line, between characters. Adds an ellipsis when cut.
  function wrapText(context, text, maxWidth, maxLines) {
    const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    const pushLine = () => {
      lines.push(line);
      line = '';
      return lines.length === maxLines;
    };

    let truncated = false;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(context, candidate, maxWidth)) {
        line = candidate;
        continue;
      }
      if (line && pushLine()) {
        truncated = true;
        break;
      }
      for (const character of Array.from(word)) {
        if (line && !fits(context, line + character, maxWidth) && pushLine()) {
          truncated = true;
          break;
        }
        line += character;
      }
      if (truncated) break;
    }
    if (line) lines.push(line);

    if (truncated) {
      const last = Array.from(lines[lines.length - 1]);
      while (last.length && !fits(context, `${last.join('')}…`, maxWidth)) last.pop();
      lines[lines.length - 1] = `${last.join('')}…`;
    }
    return lines;
  }

  // Fits a stat value on one line: shrinks the font down to minFontSize, then cuts
  // between characters (not at spaces, which would drop whole words) and adds an
  // ellipsis. Leaves context.font set to the size to draw with.
  function fitValue(context, value, maxWidth, { fontWeight, fontSize, minFontSize }, fontFamily) {
    const text = String(value ?? '').trim().replace(/\s+/g, ' ');
    let size = fontSize;
    for (;;) {
      context.font = `${fontWeight} ${size}px ${fontFamily}`;
      if (fits(context, text, maxWidth)) return text || '—';
      if (size <= minFontSize) break;
      size = Math.max(minFontSize, size - 0.5);
    }
    const characters = Array.from(text);
    const cut = () => `${characters.join('').trimEnd()}…`;
    while (characters.length && !fits(context, cut(), maxWidth)) characters.pop();
    return cut();
  }

  // Alphabetic baseline that puts the visible shape of `sample` (in the current font)
  // in the middle of centerY. The 'middle' baseline can't be used for this: it centres
  // the font's em box, which sits differently in every font.
  function centredBaseline(context, sample, centerY) {
    context.textBaseline = 'alphabetic';
    const { actualBoundingBoxAscent, actualBoundingBoxDescent } = context.measureText(sample);
    return centerY + (actualBoundingBoxAscent - actualBoundingBoxDescent) / 2;
  }

  // An icon fills a square of its font size that stands on the baseline. The text is not measured,
  // because Safari measures the letters of the icon's name instead of the icon.
  function drawDataIcon(context, symbol, x, centerY, color) {
    if (!symbol) return;
    context.save();
    const { iconSize, iconWeight } = CARD_STYLE.front.stats;
    context.font = `${iconWeight} ${iconSize}px "Material Symbols Sharp"`;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.fillStyle = color;
    context.fillText(symbol, x + iconSize / 2, centerY + iconSize / 2);
    context.restore();
  }

  // Runs draw(size) in reference card coordinates, scaled to a card of `size` at x, y.
  function onReferenceCard(context, x, y, size, draw) {
    context.save();
    context.translate(x, y);
    context.scale(size / REFERENCE_SIZE, size / REFERENCE_SIZE);
    draw(REFERENCE_SIZE);
    context.restore();
  }

  // Title and artist styles with font size and line height for this many values.
  function textStyles(entryCount) {
    const { textSizes, title, artist } = CARD_STYLE.front;
    const sizes = textSizes[Math.min(3, Math.ceil(entryCount / 2))];
    const sized = (style, fontSize) => ({ ...style, fontSize, lineHeight: fontSize * style.lineHeightFactor });
    return { title: sized(title, sizes.title), artist: sized(artist, sizes.artist) };
  }

  // Largest title size at which the text fits into maxLines without splitting a word.
  // At minFontSize, wrapText splits long words and adds an ellipsis as a last resort.
  function fitTitle(context, text, maxWidth, title, fontFamily) {
    const words = String(text ?? '').trim().split(/\s+/).filter(Boolean);
    let fontSize = title.fontSize;
    for (;;) {
      context.font = `${title.fontWeight} ${fontSize}px ${fontFamily}`;
      const fitsCompletely = words.every(word => fits(context, word, maxWidth))
        && wrapText(context, text, maxWidth, Infinity).length <= title.maxLines;
      if (fitsCompletely || fontSize <= title.minFontSize) break;
      fontSize = Math.max(title.minFontSize, fontSize - 0.5);
    }
    return {
      style: { ...title, fontSize, lineHeight: fontSize * title.lineHeightFactor },
      font: context.font,
      lines: wrapText(context, text, maxWidth, title.maxLines)
    };
  }

  // Vertical positions of the title block, divider and (single) stat value.
  function frontLayout({ size, title, titleLineCount, artistLineCount, entryCount, statRowHeight }) {
    const { paddingTop, paddingBottom, textOffsetY, titleArtistGap, playlist, divider, stats, singleStat } = CARD_STYLE.front;
    const { artist } = textStyles(entryCount);
    const titleHeight = titleLineCount * title.lineHeight;
    const gap = artistLineCount ? titleArtistGap : 0;
    const artistHeight = artistLineCount * artist.lineHeight;
    const artistBottomOffset = (artist.lineHeight - artist.fontSize) / 2;
    const bottom = size - paddingBottom;

    if (entryCount === 1) {
      // Equal spacing: wordmark | space | title+artist | space | divider | space | stat | space | bottom
      const wordmarkBottom = paddingTop + playlist.fontSize;
      const blockHeight = titleHeight + gap + artistHeight - artistBottomOffset;
      const glyphHeight = singleStat.fontSize * singleStat.capHeight;
      const space = (bottom - wordmarkBottom - blockHeight - divider.height - glyphHeight) / 4;
      const titleTop = wordmarkBottom + space + textOffsetY;
      const footerTop = wordmarkBottom + space + blockHeight + space;
      return {
        titleTop,
        artistTop: titleTop + titleHeight + gap,
        footerTop,
        statCenterY: footerTop + divider.height + space + glyphHeight / 2
      };
    }

    const statRows = Math.ceil(entryCount / 2);
    const footerHeight = entryCount
      ? stats.top + statRows * statRowHeight + (statRows - 1) * stats.rowGap
      : 0;
    const footerTop = bottom - footerHeight;
    const titleTopOffset = (title.lineHeight - title.fontSize) / 2;
    const middleHeight = titleHeight + gap + artistHeight - titleTopOffset - artistBottomOffset;
    const titleTop = (paddingTop + footerTop) / 2 - middleHeight / 2 - titleTopOffset + textOffsetY;
    return { titleTop, artistTop: titleTop + titleHeight + gap, footerTop, statCenterY: null };
  }

  function drawFront(context, { x, y, size, ...content }) {
    onReferenceCard(context, x, y, size, referenceSize => drawFrontContent(context, referenceSize, content));
  }

  function drawFrontContent(context, size, {
    song, palette, iconColor, colors, playlistName, entries, artist, monochrome, markerPosition = 0.5
  }) {
    const style = CARD_STYLE.front;
    const { divider, stats, insetX } = style;
    const centerX = size / 2;
    const contentWidth = size - 2 * insetX;
    const singleStat = entries.length === 1;
    const statRowHeight = Math.max(stats.iconSize, stats.fontSize * stats.rowHeightFactor);
    const { title: baseTitle, artist: artistStyle } = textStyles(entries.length);
    const artistFont = `${artistStyle.fontSize}px ${palette.font}`;

    context.fillStyle = colors.background;
    context.fillRect(0, 0, size, size);
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    // Playlist name at the top.
    context.font = `${style.playlist.fontSize}px ${palette.font}`;
    context.globalAlpha = style.playlist.alpha;
    context.fillStyle = colors.foreground;
    const playlistTitle = wrapText(context, playlistName, contentWidth, 1)[0] || '';
    context.fillText(playlistTitle, centerX, style.paddingTop + style.playlist.fontSize / 2);
    context.globalAlpha = 1;

    const { style: title, font: titleFont, lines: titleLines } =
      fitTitle(context, song.title, contentWidth, baseTitle, palette.font);
    context.font = artistFont;
    const artistLines = wrapText(context, artist, contentWidth, artistStyle.maxLines);
    const { titleTop, artistTop, footerTop, statCenterY } = frontLayout({
      size,
      title,
      titleLineCount: titleLines.length,
      artistLineCount: artistLines.length,
      entryCount: entries.length,
      statRowHeight
    });

    context.fillStyle = colors.foreground;
    context.font = titleFont;
    titleLines.forEach((text, index) => context.fillText(text, centerX, titleTop + title.lineHeight * (index + 0.5)));
    context.globalAlpha = monochrome ? 1 : style.artist.alpha;
    context.fillStyle = monochrome ? style.artist.monochromeColor : colors.foreground;
    context.font = artistFont;
    artistLines.forEach((text, index) => context.fillText(text, centerX, artistTop + artistStyle.lineHeight * (index + 0.5)));
    context.globalAlpha = 1;

    if (!entries.length) return;

    // Divider with the small square marker (playback progress on the play page).
    context.strokeStyle = colors.foreground;
    context.lineWidth = divider.lineWidth;
    context.beginPath();
    context.moveTo(insetX, footerTop + divider.lineY);
    context.lineTo(size - insetX, footerTop + divider.lineY);
    context.stroke();
    const markerX = insetX + contentWidth * Math.max(0, Math.min(1, markerPosition)) - divider.markerSize / 2;
    const markerY = footerTop + divider.markerY;
    context.fillStyle = colors.background;
    context.fillRect(markerX, markerY, divider.markerSize, divider.markerSize);
    context.strokeRect(markerX, markerY, divider.markerSize, divider.markerSize);

    // Card data: one large centered value, or a two-column grid of icon + value.
    context.fillStyle = colors.foreground;
    if (singleStat) {
      const valueText = fitValue(context, entries[0].value, contentWidth, style.singleStat, palette.font);
      context.fillText(valueText, centerX, statCenterY);
      return;
    }
    const cellWidth = contentWidth / 2;
    const valueWidth = cellWidth - stats.cellPadding - stats.iconSize - stats.iconGap;
    context.textAlign = 'left';
    // Custom datapoints bring their own icon.
    entries.forEach(({ id, icon = CARD_DATA_SYMBOLS[id], value }, index) => {
      const left = insetX + cellWidth * (index % 2);
      const cellTop = footerTop + stats.top + Math.floor(index / 2) * (statRowHeight + stats.rowGap);
      // A last value without a neighbour may use the whole row.
      const alone = index % 2 === 0 && index === entries.length - 1;
      const valueText = fitValue(context, value, valueWidth + (alone ? cellWidth : 0), stats, palette.font);
      // Measured on a digit, so commas or descenders in a value don't move its baseline.
      const valueBaselineOffset = centredBaseline(context, '0', 0);
      const rowCenter = cellTop + statRowHeight / 2;
      drawDataIcon(context, icon, left, rowCenter, iconColor);
      context.fillText(valueText, left + stats.iconSize + stats.iconGap, rowCenter + valueBaselineOffset);
    });
  }

  // The line with the small square marker in its middle, as on the card fronts.
  function drawCoverDivider(context, centerX, top, width, colors) {
    const { divider } = CARD_STYLE.front;
    context.strokeStyle = colors.foreground;
    context.lineWidth = divider.lineWidth;
    context.beginPath();
    context.moveTo(centerX - width / 2, top + divider.lineY);
    context.lineTo(centerX + width / 2, top + divider.lineY);
    context.stroke();
    const marker = [centerX - divider.markerSize / 2, top + divider.markerY, divider.markerSize, divider.markerSize];
    context.fillStyle = colors.background;
    context.fillRect(...marker);
    context.strokeRect(...marker);
  }

  // Front of the cover card: the playlist name inside the frame with the CHRONO logos.
  function drawCoverFront(context, { x, y, size, palette, colors, title }) {
    onReferenceCard(context, x, y, size, referenceSize => {
      const style = CARD_STYLE.cover;
      const center = referenceSize / 2;
      context.fillStyle = colors.background;
      context.fillRect(0, 0, referenceSize, referenceSize);
      drawLogoFrame(context, center, referenceSize * style.frameSize / 2, style.logoFontSize, colors.foreground, palette);

      const { style: fitted, font, lines } =
        fitTitle(context, title, referenceSize - 2 * style.titleInset, style.title, palette.font);
      const { divider } = CARD_STYLE.front;
      const height = lines.length * fitted.lineHeight + style.titleDividerGap + divider.height;
      const top = center - height / 2;
      context.font = font;
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillStyle = colors.foreground;
      lines.forEach((text, index) => context.fillText(text, center, top + fitted.lineHeight * (index + 0.5)));
      drawCoverDivider(context, center, top + height - divider.height, style.dividerWidth, colors);
    });
  }

  // Back of the cover card: a heading and one row with an icon per step. steps: [{ icon, text }].
  function drawCoverBack(context, { x, y, size, palette, colors, iconColor, heading, steps }) {
    onReferenceCard(context, x, y, size, referenceSize => {
      const style = CARD_STYLE.cover;
      const { insetX } = CARD_STYLE.front;
      const contentWidth = referenceSize - 2 * insetX;
      context.fillStyle = colors.background;
      context.fillRect(0, 0, referenceSize, referenceSize);

      context.fillStyle = colors.foreground;
      context.textAlign = 'center';
      const headingText = fitValue(context, heading, contentWidth, style.heading, palette.font);
      context.textBaseline = 'middle';
      context.fillText(headingText, referenceSize / 2, style.heading.centerY);
      drawCoverDivider(context, referenceSize / 2, style.dividerTop, contentWidth, colors);

      const { top, bottom, iconSize, iconWeight, iconGap, fontSize, fontWeight, lineHeight, maxLines } = style.steps;
      const rowHeight = (referenceSize - top - bottom) / steps.length;
      const textLeft = insetX + iconSize + iconGap;
      steps.forEach(({ icon, text }, index) => {
        const centerY = top + rowHeight * (index + 0.5);
        // An icon fills a square of its font size that stands on the baseline. Its name is not measured:
        // Safari would measure the letters.
        context.font = `${iconWeight} ${iconSize}px "Material Symbols Sharp"`;
        context.textAlign = 'center';
        context.textBaseline = 'alphabetic';
        context.fillStyle = iconColor;
        context.fillText(icon, insetX + iconSize / 2, centerY + iconSize / 2);

        context.font = `${fontWeight} ${fontSize}px ${palette.font}`;
        context.textAlign = 'left';
        context.fillStyle = colors.foreground;
        const lines = wrapText(context, text, referenceSize - insetX - textLeft, maxLines);
        const baselineOffset = centredBaseline(context, 'x', 0);
        lines.forEach((line, lineIndex) => context.fillText(
          line, textLeft, centerY + (lineIndex - (lines.length - 1) / 2) * lineHeight + baselineOffset
        ));
      });
    });
  }

  // A square frame around the card centre with a CHRONO logo set into each side, identical after
  // every 90° turn. half: distance from the centre to a side.
  function drawLogoFrame(context, center, half, fontSize, color, palette) {
    const { lineWidth, logo } = CARD_STYLE.back;
    context.save();
    context.fillStyle = color;
    context.strokeStyle = color;
    context.lineWidth = lineWidth;
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.font = `${logo.fontWeight} ${fontSize}px ${palette.font}`;

    const metrics = context.measureText(logo.text);
    const cutout = metrics.width / 2 + logo.padding; // half the opening
    // Centres the capital letters on the frame line.
    const baseline = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;

    context.translate(center, center);
    for (let side = 0; side < 4; side += 1) {
      // One corner (top left) and the top logo, then turn by 90°.
      context.beginPath();
      context.moveTo(-cutout, -half);
      context.lineTo(-half, -half);
      context.lineTo(-half, -cutout);
      context.stroke();
      context.fillText(logo.text, 0, -half - logo.offset + baseline);
      context.rotate(Math.PI / 2);
    }
    context.restore();
  }

  // White QR card back: a frame around the QR code with a CHRONO logo set into each
  // side, identical after every 90° turn.
  // The caller draws the QR code (create) or the playing indicator (play) inside the frame.
  function drawBackBase(context, { x, y, size, palette }) {
    const { qrSize, frameScale, logo } = CARD_STYLE.back;
    const foreground = palette.printForeground;

    onReferenceCard(context, x, y, size, referenceSize => {
      context.fillStyle = palette.qrBackground;
      context.fillRect(0, 0, referenceSize, referenceSize);

      drawLogoFrame(context, referenceSize / 2, referenceSize * qrSize * frameScale / 2, logo.fontSize, foreground, palette);
    });

    // Leave these set for the caller, which draws inside the frame next.
    context.fillStyle = foreground;
    context.strokeStyle = foreground;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
  }

  const mmToPixels = millimeters => millimeters * PDF_DPI / 25.4;

  // Black square frame frameGap outside a card, reaching frameBleed past the cut line.
  // On foldSide ('left', 'right', 'top' or 'bottom') it stops foldClearance short of the
  // fold line instead, so no black wraps onto the QR side. Draws nothing at width 0.
  function drawFrame(context, { x, y, size, color = '#000000', foldSide = null, spacing = PRINT_SPACING }) {
    if (spacing.frameWidth <= 0) return;
    const inner = mmToPixels(spacing.frameGap);
    const reach = mmToPixels(spacing.frameGap + spacing.frameWidth + spacing.frameBleed);
    const foldLine = mmToPixels(spacing.frameGap + spacing.frameWidth + spacing.bridge / 2);
    const foldReach = Math.max(inner, foldLine - mmToPixels(spacing.foldClearance));
    const sideReach = side => (side === foldSide ? Math.min(reach, foldReach) : reach);
    const left = x - sideReach('left');
    const top = y - sideReach('top');
    const right = x + size + sideReach('right');
    const bottom = y + size + sideReach('bottom');
    context.save();
    context.fillStyle = '#000000';
    context.beginPath();
    context.rect(left, top, right - left, bottom - top);
    context.rect(x - inner, y - inner, size + 2 * inner, size + 2 * inner);
    context.fill('evenodd');
    context.restore();
  }

  // Cutting marks in the printer padding, in line with the centre of every bridge and
  // half a gap outside the outer cards, so all cut cards end up the same size.
  // Lines listed in foldColumns (0 = left edge) are dashed: fold there instead of cutting.
  function drawCutMarks(context, {
    pageWidth, pageHeight, margin, gap, cardSize, columns, rows, color, foldColumns = [], spacing = PRINT_SPACING
  }) {
    // Marks stay clear of the frame including its bleed.
    const around = spacing.frameGap + (spacing.frameWidth > 0 ? spacing.frameWidth + spacing.frameBleed : 0);
    const length = mmToPixels(spacing.cutMarkLength);
    const clearance = mmToPixels(spacing.cutMarkClearance);
    const lineAt = index => mmToPixels(margin + index * (cardSize + gap) - gap / 2);
    const startBefore = mmToPixels(margin - around) - clearance;
    const rightStart = pageWidth - startBefore;
    const bottomStart = mmToPixels(margin + rows * (cardSize + gap) - gap + around) + clearance;
    const segment = (fromX, fromY, toX, toY) => {
      context.beginPath();
      context.moveTo(fromX, fromY);
      context.lineTo(toX, toY);
      context.stroke();
    };
    context.save();
    context.strokeStyle = color;
    context.lineWidth = mmToPixels(spacing.cutMarkWidth);
    for (let column = 0; column <= columns; column += 1) {
      const lineX = lineAt(column);
      context.setLineDash(foldColumns.includes(column) ? [length / 6, length / 6] : []);
      segment(lineX, Math.max(0, startBefore - length), lineX, startBefore);
      segment(lineX, bottomStart, lineX, Math.min(pageHeight, bottomStart + length));
    }
    context.setLineDash([]);
    for (let row = 0; row <= rows; row += 1) {
      const lineY = lineAt(row);
      segment(Math.max(0, startBefore - length), lineY, startBefore, lineY);
      segment(rightStart, lineY, Math.min(pageWidth, rightStart + length), lineY);
    }
    context.restore();
  }

  window.chronoCardRenderer = {
    drawFront,
    drawBackBase,
    drawCoverFront,
    drawCoverBack,
    drawFrame,
    drawCutMarks,
    printSpacing,
    PRINT_SPACING,
    CUSTOM_DATA_ICONS,
    CUSTOM_DATA_LIMITS,
    MAX_CARD_DATA,
    readCustomData,
    pixelsForMillimeters: millimeters => Math.round(millimeters * PDF_DPI / 25.4)
  };
})();
