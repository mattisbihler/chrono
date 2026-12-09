"use strict";

(() => {
  const PDF_DPI = 600;
  const CARD_WORDMARK_FONT_SIZE = 9;
  const CARD_DATA_SYMBOLS = {
    'release-date': 'calendar_today',
    duration: 'hourglass_empty',
    'shazam-tags': 'graphic_eq',
    'spotify-streams': 'smart_display',
    'units-sold': 'sell',
    'peak-chart': 'leaderboard',
    'word-count': 'chat_bubble',
    earnings: 'attach_money'
  };

  function wrapText(context, text, maxWidth, maxLines) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    const lines = [];
    let line = '';
    let truncated = false;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line) {
        lines.push(line);
        line = '';
        if (lines.length === maxLines) {
          truncated = true;
          break;
        }
      }
      for (const character of Array.from(word)) {
        if (line && context.measureText(line + character).width > maxWidth) {
          lines.push(line);
          line = '';
          if (lines.length === maxLines) {
            truncated = true;
            break;
          }
        }
        line += character;
      }
      if (truncated) break;
    }
    if (line && lines.length < maxLines) lines.push(line);
    if (truncated && lines.length) {
      let last = lines[lines.length - 1];
      while (last && context.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
      lines[lines.length - 1] = `${last}…`;
    }
    return lines;
  }

  function drawDataIcon(context, id, x, y, size, color) {
    context.save();
    context.font = `300 ${size}px "Material Symbols Sharp"`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = color;
    context.fillText(CARD_DATA_SYMBOLS[id], x + size / 2, y + size / 2);
    context.restore();
  }

  function drawFront(context, {
    song, x, y, size, palette, iconColor, colors, playlistName, entries, artist, monochrome, markerPosition = 0.5
  }) {
    const scale = PDF_DPI / 96;
    const inset = 16 * scale;
    const padding = 8 * scale;
    context.fillStyle = colors.background;
    context.fillRect(x, y, size, size);

    const centerX = x + size / 2;
    const contentWidth = size - 2 * inset;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = `${CARD_WORDMARK_FONT_SIZE * scale}px ${palette.font}`;
    context.globalAlpha = 0.45;
    context.fillStyle = colors.foreground;
    const playlistTitle = wrapText(context, playlistName, contentWidth, 1)[0] || '';
    context.fillText(
      playlistTitle,
      centerX,
      y + padding + CARD_WORDMARK_FONT_SIZE * scale / 2
    );
    context.globalAlpha = 1;

    const titleFontSize = 12 * 4 / 3 * scale;
    const artistFontSize = 8 * 4 / 3 * scale;
    const titleFont = `${700} ${titleFontSize}px ${palette.font}`;
    const artistFont = `${artistFontSize}px ${palette.font}`;
    const titleLine = 10 * 4 / 3 * scale * 1.2;
    const artistLine = 10 * 4 / 3 * scale * 1.2;
    const statRows = Math.ceil(entries.length / 2);
    const singleStat = entries.length === 1;
    const iconSize = 15 * scale;
    const valueFontSize = (singleStat ? 22 : 10) * 4 / 3 * scale;
    const statRowHeight = Math.max(iconSize, valueFontSize * 1.1);
    const statsHeight = entries.length
          ? statRows * statRowHeight + Math.max(0, statRows - 1) * 4 * scale
          : 0;
        const footerHeight = entries.length ? 6 * scale + 10 * scale + statsHeight : 0; // <-- updated line
        context.font = titleFont;
    const titleLines = wrapText(context, song.title, contentWidth, 2);
    context.font = artistFont;
    const artistLines = wrapText(context, artist, contentWidth, 2);
    const gap = 0 * scale;

    let footerTop;
    let titleTop;
    let artistTop;
    let statCenterY = null;

    if (singleStat) {
          // Equal spacing: wordmark | gap | title+artist | gap | divider | gap | stat | gap | bottom
          const wordmarkBottom = y + padding + CARD_WORDMARK_FONT_SIZE * scale;
          const artistBottomOffset = (artistLine - artistFontSize) / 2;
          const blockHeight =
            titleLines.length * titleLine + gap + artistLines.length * artistLine - artistBottomOffset;
          const markerHeight = 6 * scale;
          const glyphHeight = valueFontSize * 0.72; // approx. digit cap height
          const free = (y + size - padding) - wordmarkBottom - blockHeight - markerHeight - glyphHeight;
          const space = free / 4;

          titleTop = wordmarkBottom + space;
          artistTop = titleTop + titleLines.length * titleLine + gap;
          footerTop = titleTop + blockHeight + space;
          statCenterY = footerTop + markerHeight + space + glyphHeight / 2;
        } else {
          footerTop = y + size - padding - footerHeight;
          const titleTopOffset = (titleLine - titleFontSize) / 2;
          const artistBottomOffset = (artistLine - artistFontSize) / 2;
          const middleHeight =
            titleLines.length * titleLine +
            gap +
            artistLines.length * artistLine -
            titleTopOffset -
            artistBottomOffset;
          const middleY = (y + padding + footerTop) / 2 - middleHeight / 2;
          titleTop = middleY - titleTopOffset;
          artistTop = titleTop + titleLines.length * titleLine + gap;
        }

        context.fillStyle = colors.foreground;
        context.font = titleFont;
        titleLines.forEach((text, index) => context.fillText(text, centerX, titleTop + titleLine * (index + 0.5)));
        context.globalAlpha = monochrome ? 1 : 0.72;
        context.fillStyle = monochrome ? '#444444' : colors.foreground;
        context.font = artistFont;
        artistLines.forEach((text, index) => context.fillText(text, centerX, artistTop + artistLine * (index + 0.5)));
        context.globalAlpha = 1;

        if (entries.length) { // <-- wrap start
                  context.strokeStyle = colors.foreground;
                  context.lineWidth = scale;
                  context.beginPath();
                  context.moveTo(x + inset, footerTop + 3 * scale);
                  context.lineTo(x + size - inset, footerTop + 3 * scale);
                  context.stroke();
                  context.fillStyle = colors.background;
                  context.strokeStyle = colors.foreground;
                  context.lineWidth = scale;
                  const clampedPosition = Math.max(0, Math.min(1, markerPosition));
                  const squareCenterX = x + inset + contentWidth * clampedPosition;
                  context.fillRect(squareCenterX - 2.5 * scale, footerTop + 0.5 * scale, 5 * scale, 5 * scale);
                  context.strokeRect(squareCenterX - 2.5 * scale, footerTop + 0.5 * scale, 5 * scale, 5 * scale);
        }

        context.fillStyle = colors.foreground;
        entries.forEach(({ id, value }, index) => {
          const column = singleStat ? 0 : index % 2;
          const row = singleStat ? 0 : Math.floor(index / 2);
          const columnCount = singleStat ? 1 : 2;
          const cellWidth = contentWidth / columnCount;
          const cellX = x + inset + cellWidth * (column + 0.5);
          const cellTop = footerTop + 16 * scale + row * (statRowHeight + 4 * scale);
          context.font = `600 ${valueFontSize}px ${palette.font}`;
          const iconGap = 6 * scale;
          const valueWidth = singleStat ? cellWidth : cellWidth - 8 * scale - iconSize - iconGap;
          const valueLines = wrapText(context, value, valueWidth, 1);
          const valueText = valueLines[0] || '—';
          if (singleStat) {
            context.textAlign = 'center';
            context.fillText(valueText, cellX, statCenterY);
          } else {
            const left = x + inset + cellWidth * column;
            const iconTop = cellTop + (statRowHeight - iconSize) / 2;
            drawDataIcon(context, id, left, iconTop, iconSize, iconColor);
            context.textAlign = 'left';
            context.fillText(valueText, left + iconSize + iconGap, cellTop + statRowHeight / 2);
            context.textAlign = 'center';
          }
        });
  }

  function drawBackBase(context, { x, y, size, palette }) {
    const scale = PDF_DPI / 96;
    const foreground = palette.printForeground;
    context.fillStyle = palette.qrBackground;
    context.fillRect(x, y, size, size);

    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = foreground;
    context.font = `${CARD_WORDMARK_FONT_SIZE * scale}px ${palette.font}`;
    context.fillText(
      'CHRONO',
      x + size / 2,
      y + 20 * scale + CARD_WORDMARK_FONT_SIZE * scale / 2
    );

    const frameSize = size * 0.43 * 1.4;
    context.strokeStyle = foreground;
    context.lineWidth = scale;
    context.strokeRect(x + (size - frameSize) / 2, y + (size - frameSize) / 2, frameSize, frameSize);
  }

  window.chronoCardRenderer = {
    drawFront,
    drawBackBase,
    pixelsForMillimeters: millimeters => Math.round(millimeters * PDF_DPI / 25.4)
  };
})();
