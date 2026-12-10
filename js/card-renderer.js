"use strict";

// Canvas renderer for Chrono song cards, shared by the create page (preview and
// PDF export) and the play page (turned-over card). Exposes window.chronoCardRenderer.
//
// All sizes are CSS pixels at 96 dpi, scaled to the 600 dpi export resolution.
(() => {
  const PDF_DPI = 600;
  const SCALE = PDF_DPI / 96;
  const pt = points => points * 4 / 3; // typographic points to CSS pixels

  const WORDMARK_FONT_SIZE = 9 * SCALE;
  const INSET = 16 * SCALE;   // horizontal content inset
  const PADDING = 8 * SCALE;  // vertical padding (front)
  const BACK_WORDMARK_TOP = 8 * SCALE;

  const TITLE_FONT_SIZE = pt(12) * SCALE;
  const ARTIST_FONT_SIZE = pt(8) * SCALE;
  const TEXT_LINE_HEIGHT = pt(10) * SCALE * 1.2;
  const MONOCHROME_ARTIST_COLOR = '#444444';
  const ARTIST_ALPHA = 0.72;
  const PLAYLIST_ALPHA = 0.45;

  // PDF sheet spacing in millimetres, used when Spacing is on. Edit these values to
  // change the export; js/card-preview.html shows the sheet and reloads on save.
  // Row of a sheet: padding | frame | frameGap | card | frameGap | frame | bridge | frame | ...
  const PRINT_SPACING = {
    printerPadding: 6,     // white page edge that holds the cutting marks
    frameGap: 0,           // white between a card front and its frame
    frameWidth: 2,         // black frame around card fronts; 0 draws none
    frameBleed: 2,         // extra black past the cut line, so an off cut shows no white; layout unchanged
    bridge: 0,             // white between two frames, cut (or folded) in its centre
    foldClearance: 1,      // white between the frame and a fold line (single-sided); no bleed there
    cutMarkLength: 3,      // length of each cutting mark
    cutMarkClearance: 0, // white between a cutting mark and the frame area
    cutMarkWidth: 0.2      // line width of the cutting marks
  };

  // Page margin and gap (mm) for the print grid: each card keeps room for its frame.
  function printSpacing(spacing = PRINT_SPACING) {
    const around = spacing.frameGap + spacing.frameWidth;
    return { margin: spacing.printerPadding + around, gap: 2 * around + spacing.bridge };
  }

  const MARKER_HEIGHT = 6 * SCALE;
  const MARKER_SIZE = 5 * SCALE;
  const STATS_OFFSET = 16 * SCALE;  // divider top to first stat row
  const STAT_ROW_GAP = 4 * SCALE;
  const ICON_SIZE = 15 * SCALE;
  const ICON_GAP = 6 * SCALE;
  const ICON_CELL_PADDING = 8 * SCALE;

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

  function drawDataIcon(context, id, x, y, color) {
    const symbol = CARD_DATA_SYMBOLS[id];
    if (!symbol) return;
    context.save();
    context.font = `300 ${ICON_SIZE}px "Material Symbols Sharp"`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = color;
    context.fillText(symbol, x + ICON_SIZE / 2, y + ICON_SIZE / 2);
    context.restore();
  }

  // Vertical positions of the title block, divider and (single) stat value.
  function frontLayout({ y, size, titleLineCount, artistLineCount, entryCount, valueFontSize, statRowHeight }) {
    const titleHeight = titleLineCount * TEXT_LINE_HEIGHT;
    const artistBottomOffset = (TEXT_LINE_HEIGHT - ARTIST_FONT_SIZE) / 2;
    const bottom = y + size - PADDING;

    if (entryCount === 1) {
      // Equal spacing: wordmark | space | title+artist | space | divider | space | stat | space | bottom
      const wordmarkBottom = y + PADDING + WORDMARK_FONT_SIZE;
      const blockHeight = titleHeight + artistLineCount * TEXT_LINE_HEIGHT - artistBottomOffset;
      const glyphHeight = valueFontSize * 0.72; // approximate digit cap height
      const space = (bottom - wordmarkBottom - blockHeight - MARKER_HEIGHT - glyphHeight) / 4;
      const titleTop = wordmarkBottom + space;
      const footerTop = titleTop + blockHeight + space;
      return {
        titleTop,
        artistTop: titleTop + titleHeight,
        footerTop,
        statCenterY: footerTop + MARKER_HEIGHT + space + glyphHeight / 2
      };
    }

    const statRows = Math.ceil(entryCount / 2);
    const statsHeight = entryCount
      ? statRows * statRowHeight + Math.max(0, statRows - 1) * STAT_ROW_GAP
      : 0;
    const footerHeight = entryCount ? MARKER_HEIGHT + 10 * SCALE + statsHeight : 0;
    const footerTop = bottom - footerHeight;
    const titleTopOffset = (TEXT_LINE_HEIGHT - TITLE_FONT_SIZE) / 2;
    const middleHeight = titleHeight + artistLineCount * TEXT_LINE_HEIGHT - titleTopOffset - artistBottomOffset;
    const titleTop = (y + PADDING + footerTop) / 2 - middleHeight / 2 - titleTopOffset;
    return { titleTop, artistTop: titleTop + titleHeight, footerTop, statCenterY: null };
  }

  function drawFront(context, {
    song, x, y, size, palette, iconColor, colors, playlistName, entries, artist, monochrome, markerPosition = 0.5
  }) {
    const centerX = x + size / 2;
    const contentWidth = size - 2 * INSET;
    const singleStat = entries.length === 1;
    const valueFontSize = pt(singleStat ? 22 : 10) * SCALE;
    const statRowHeight = Math.max(ICON_SIZE, valueFontSize * 1.1);
    const titleFont = `700 ${TITLE_FONT_SIZE}px ${palette.font}`;
    const artistFont = `${ARTIST_FONT_SIZE}px ${palette.font}`;

    context.fillStyle = colors.background;
    context.fillRect(x, y, size, size);
    context.textAlign = 'center';
    context.textBaseline = 'middle';

    // Playlist name at the top, in the size of the back wordmark.
    context.font = `${WORDMARK_FONT_SIZE}px ${palette.font}`;
    context.globalAlpha = PLAYLIST_ALPHA;
    context.fillStyle = colors.foreground;
    const playlistTitle = wrapText(context, playlistName, contentWidth, 1)[0] || '';
    context.fillText(playlistTitle, centerX, y + PADDING + WORDMARK_FONT_SIZE / 2);
    context.globalAlpha = 1;

    context.font = titleFont;
    const titleLines = wrapText(context, song.title, contentWidth, 2);
    context.font = artistFont;
    const artistLines = wrapText(context, artist, contentWidth, 2);
    const { titleTop, artistTop, footerTop, statCenterY } = frontLayout({
      y,
      size,
      titleLineCount: titleLines.length,
      artistLineCount: artistLines.length,
      entryCount: entries.length,
      valueFontSize,
      statRowHeight
    });

    context.fillStyle = colors.foreground;
    context.font = titleFont;
    titleLines.forEach((text, index) => context.fillText(text, centerX, titleTop + TEXT_LINE_HEIGHT * (index + 0.5)));
    context.globalAlpha = monochrome ? 1 : ARTIST_ALPHA;
    context.fillStyle = monochrome ? MONOCHROME_ARTIST_COLOR : colors.foreground;
    context.font = artistFont;
    artistLines.forEach((text, index) => context.fillText(text, centerX, artistTop + TEXT_LINE_HEIGHT * (index + 0.5)));
    context.globalAlpha = 1;

    if (!entries.length) return;

    // Divider with the small square marker (playback progress on the play page).
    context.strokeStyle = colors.foreground;
    context.lineWidth = SCALE;
    context.beginPath();
    context.moveTo(x + INSET, footerTop + 3 * SCALE);
    context.lineTo(x + size - INSET, footerTop + 3 * SCALE);
    context.stroke();
    const markerX = x + INSET + contentWidth * Math.max(0, Math.min(1, markerPosition)) - MARKER_SIZE / 2;
    const markerY = footerTop + 0.5 * SCALE;
    context.fillStyle = colors.background;
    context.fillRect(markerX, markerY, MARKER_SIZE, MARKER_SIZE);
    context.strokeRect(markerX, markerY, MARKER_SIZE, MARKER_SIZE);

    // Card data: one large centered value, or a two-column grid of icon + value.
    context.fillStyle = colors.foreground;
    context.font = `600 ${valueFontSize}px ${palette.font}`;
    if (singleStat) {
      const valueText = wrapText(context, entries[0].value, contentWidth, 1)[0] || '—';
      context.fillText(valueText, x + INSET + contentWidth * 0.5, statCenterY);
      return;
    }
    const cellWidth = contentWidth / 2;
    const valueWidth = cellWidth - ICON_CELL_PADDING - ICON_SIZE - ICON_GAP;
    context.textAlign = 'left';
    entries.forEach(({ id, value }, index) => {
      const left = x + INSET + cellWidth * (index % 2);
      const cellTop = footerTop + STATS_OFFSET + Math.floor(index / 2) * (statRowHeight + STAT_ROW_GAP);
      const valueText = wrapText(context, value, valueWidth, 1)[0] || '—';
      drawDataIcon(context, id, left, cellTop + (statRowHeight - ICON_SIZE) / 2, iconColor);
      context.fillText(valueText, left + ICON_SIZE + ICON_GAP, cellTop + statRowHeight / 2);
    });
    context.textAlign = 'center';
  }

  // White QR card back with the CHRONO wordmark and the frame around the QR code.
  // The caller draws the QR code (create) or the playing indicator (play) inside the frame.
  function drawBackBase(context, { x, y, size, palette }) {
    const foreground = palette.printForeground;
    context.fillStyle = palette.qrBackground;
    context.fillRect(x, y, size, size);

    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = foreground;
    context.font = `${WORDMARK_FONT_SIZE}px ${palette.font}`;
    context.fillText('CHRONO', x + size / 2, y + BACK_WORDMARK_TOP + WORDMARK_FONT_SIZE / 2);

    const frameSize = size * 0.43 * 1.4; // QR code is 43% of the card
    context.strokeStyle = foreground;
    context.lineWidth = SCALE;
    context.strokeRect(x + (size - frameSize) / 2, y + (size - frameSize) / 2, frameSize, frameSize);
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
    drawFrame,
    drawCutMarks,
    printSpacing,
    PRINT_SPACING,
    pixelsForMillimeters: millimeters => Math.round(millimeters * PDF_DPI / 25.4)
  };
})();
