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
    song, x, y, size, palette, iconColor, colors, playlistName, entries, artist, monochrome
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

    const titleFont = `${800} ${10 * 4 / 3 * scale}px ${palette.font}`;
    const artistFont = `${8 * 4 / 3 * scale}px ${palette.font}`;
    const titleLine = 11 * 4 / 3 * scale * 1.2;
    const artistLine = 10 * 4 / 3 * scale * 1.2;
    const count = entries.length;
    const noStats = count === 0;
    const largeStats = count >= 1 && count <= 4; // 1-4 stats: big layout
    const singleStat = count === 1;
    const markerHeight = 6 * scale;
    const gap = 0 * scale;

    context.font = titleFont;
    const titleLines = wrapText(context, song.title, contentWidth, 2);
    context.font = artistFont;
    const artistLines = wrapText(context, artist, contentWidth, 2);
    const blockHeight = titleLines.length * titleLine + gap + artistLines.length * artistLine;

    let footerTop = 0;
    let titleTop;
    let artistTop;

    // Large-stat layout values (1-4 stats)
    let valueFontSize = 0;
    let bigIconSize = 0;
    let bigIconGap = 0;
    let bigRowGap = 0;
    let bigCellHeight = 0;
    let glyphHeight = 0;
    let statsTop = 0;

    // Compact-stat layout values (5+ stats, unchanged)
    const iconSize = 13 * scale;
    const compactFontSize = 8 * 4 / 3 * scale;
    const compactRowHeight = Math.max(iconSize, compactFontSize * 1.1);

    if (noStats) {
      // No stats: no divider, title + artist centred on the card
      titleTop = y + size / 2 - blockHeight / 2;
      artistTop = titleTop + titleLines.length * titleLine + gap;
    } else if (largeStats) {
      const rows = Math.ceil(count / 2);
      bigIconSize = 16 * scale;
      bigIconGap = 3 * scale;
      bigRowGap = 8 * scale;

      if (singleStat) {
        valueFontSize = 22 * 4 / 3 * scale;
      } else {
        // Largest font (up to a cap) at which every value fits its half-width cell
        const maxValueWidth = contentWidth / 2 - 4 * scale;
        const minSize = 8 * 4 / 3 * scale;
        const fits = fontSize => {
          context.font = `700 ${fontSize}px ${palette.font}`;
          return entries.every(({ value }) => context.measureText(String(value || '—')).width <= maxValueWidth);
        };
        valueFontSize = (count === 2 ? 18 : 14) * 4 / 3 * scale;
        while (valueFontSize > minSize && !fits(valueFontSize)) valueFontSize -= 0.5 * scale;
      }

      glyphHeight = valueFontSize * 0.72; // approx. digit cap height
      bigCellHeight = singleStat ? glyphHeight : bigIconSize + bigIconGap + glyphHeight;
      const statsHeight = rows * bigCellHeight + (rows - 1) * bigRowGap;

      // Equal spacing: wordmark | gap | title+artist | gap | divider | gap | stats | gap | bottom
      const wordmarkBottom = y + padding + CARD_WORDMARK_FONT_SIZE * scale;
      const free = (y + size - padding) - wordmarkBottom - blockHeight - markerHeight - statsHeight;
      const space = Math.max(free / 4, 0);

      titleTop = wordmarkBottom + space;
      artistTop = titleTop + titleLines.length * titleLine + gap;
      footerTop = titleTop + blockHeight + space;
      statsTop = footerTop + markerHeight + space;
    } else {
      // 5+ stats: original compact layout
      const statRows = Math.ceil(count / 2);
      const statsHeight = statRows * compactRowHeight + Math.max(0, statRows - 1) * 4 * scale;
      const footerHeight = 6 * scale + 10 * scale + statsHeight;
      footerTop = y + size - padding - footerHeight;
      const middleHeight = 2 * titleLine + gap + 2 * artistLine;
      const middleY = (y + padding + footerTop) / 2 - middleHeight / 2;
      titleTop = middleY + (2 - titleLines.length) * titleLine;
      artistTop = middleY + 2 * titleLine + gap;
    }

    context.fillStyle = colors.foreground;
    context.font = titleFont;
    titleLines.forEach((text, index) => context.fillText(text, centerX, titleTop + titleLine * (index + 0.5)));
    context.globalAlpha = monochrome ? 1 : 0.72;
    context.fillStyle = monochrome ? '#444444' : colors.foreground;
    context.font = artistFont;
    artistLines.forEach((text, index) => context.fillText(text, centerX, artistTop + artistLine * (index + 0.5)));
    context.globalAlpha = 1;

    if (noStats) return;

    // Divider + marker
    context.fillStyle = colors.foreground;
    context.strokeStyle = colors.foreground;
    context.lineWidth = scale;
    context.beginPath();
    context.moveTo(x + inset, footerTop + 3 * scale);
    context.lineTo(x + size - inset, footerTop + 3 * scale);
    context.stroke();
    context.fillStyle = colors.background;
    context.strokeStyle = colors.foreground;
    context.lineWidth = scale;
    context.fillRect(centerX - 2.5 * scale, footerTop + 0.5 * scale, 5 * scale, 5 * scale);
    context.strokeRect(centerX - 2.5 * scale, footerTop + 0.5 * scale, 5 * scale, 5 * scale);

    context.fillStyle = colors.foreground;

    if (largeStats) {
      const cellWidth = contentWidth / 2;
      entries.forEach(({ id, value }, index) => {
        context.font = `700 ${valueFontSize}px ${palette.font}`;
        context.textAlign = 'center';
        const valueText = wrapText(context, value, singleStat ? contentWidth : cellWidth - 4 * scale, 1)[0] || '—';
        if (singleStat) {
          context.fillText(valueText, centerX, statsTop + glyphHeight / 2);
          return;
        }
        const row = Math.floor(index / 2);
        const isLoneLast = count % 2 === 1 && index === count - 1;
        const cellCenterX = isLoneLast ? centerX : x + inset + cellWidth * ((index % 2) + 0.5);
        const cellTop = statsTop + row * (bigCellHeight + bigRowGap);
        drawDataIcon(context, id, cellCenterX - bigIconSize / 2, cellTop, bigIconSize, iconColor);
        context.fillText(valueText, cellCenterX, cellTop + bigIconSize + bigIconGap + glyphHeight / 2);
      });
      return;
    }

    // 5+ stats: original two-column layout
    entries.forEach(({ id, value }, index) => {
      const column = index % 2;
      const row = Math.floor(index / 2);
      const cellWidth = contentWidth / 2;
      const cellTop = footerTop + 16 * scale + row * (compactRowHeight + 4 * scale);
      context.font = `700 ${compactFontSize}px ${palette.font}`;
      const iconGap = 4 * scale;
      const valueWidth = cellWidth - 8 * scale - iconSize - iconGap;
      const valueText = wrapText(context, value, valueWidth, 1)[0] || '—';
      const left = x + inset + cellWidth * column;
      const iconTop = cellTop + (compactRowHeight - iconSize) / 2;
      drawDataIcon(context, id, left, iconTop, iconSize, iconColor);
      context.textAlign = 'left';
      context.fillText(valueText, left + iconSize + iconGap, cellTop + compactRowHeight / 2);
      context.textAlign = 'center';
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
