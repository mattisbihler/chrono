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
  const BACK_WORDMARK_TOP = 20 * SCALE;

  const TITLE_FONT_SIZE = pt(12) * SCALE;
  const ARTIST_FONT_SIZE = pt(8) * SCALE;
  const TEXT_LINE_HEIGHT = pt(10) * SCALE * 1.2;
  const MONOCHROME_ARTIST_COLOR = '#444444';
  const ARTIST_ALPHA = 0.72;
  const PLAYLIST_ALPHA = 0.45;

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

  window.chronoCardRenderer = {
    drawFront,
    drawBackBase,
    pixelsForMillimeters: millimeters => Math.round(millimeters * PDF_DPI / 25.4)
  };
})();
