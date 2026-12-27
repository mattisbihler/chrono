// Canvas renderer for Chrono song cards, shared by the landing page (fan of cards), the create page
// (preview and PDF export) and the play page (turned-over card).
//
// Card content is laid out on a reference card and scaled as a whole to the real
// card size, so it looks the same on every size. Edit CARD_STYLE to change it.
//
// Entries are the datapoints on a front: { icon, value }. Cards with two or more need the icon font.

export const PDF_DPI = 600;
const pt = points => points * 4 / 3; // typographic points to CSS pixels

const pxFromMm = millimeters => millimeters * 96 / 25.4;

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
    logoFontSize: 10,
    logoY: 16,
    titleInset: 26,              // front: left and right inset of the playlist name
    title: { fontWeight: 700, fontSize: pt(16), minFontSize: pt(8), maxLines: 4, lineHeightFactor: 1.05 },
    heading: { fontWeight: 700, fontSize: pt(10), minFontSize: pt(7), centerY: 23 },
    dividerTop: 34,              // back: below the heading
    steps: { top: 43, bottom: 12, iconSize: 16, iconWeight: 300, iconGap: 8, fontSize: pt(6), fontWeight: 600, lineHeight: 10, maxLines: 2 }
  }
};

// PDF sheet spacing in millimetres, used when Spacing is on. Edit these values to
// change the export; js/card-preview.html shows the sheet and reloads on save.
export const PRINT_SPACING = {
  margin: 8,             // white page edge that holds the cutting marks
  gap: 4.5,              // white between two cards, cut (or folded) in its centre
  cutMarkLength: 1,      // length of each cutting mark
  cutMarkClearance: 3,   // white between a cutting mark and the cards
  cutMarkWidth: 0.2      // line width of the cutting marks
};

// The colors and the font of the page, from assets/site.css.
export function readPalette() {
  const style = getComputedStyle(document.documentElement);
  const value = name => style.getPropertyValue(name).trim();
  return {
    font: value('--font-sans'),
    qrBackground: value('--qr-background'),
    printBackground: value('--print-bg'),
    printForeground: value('--print-fg'),
    iconColor: value('--card-stat-icon-color')
  };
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
  const result = draw(REFERENCE_SIZE);
  context.restore();
  return result;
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

// Returns where the divider is, as shares of the card: { x, y } of its left end. Null without values.
export function drawFront(context, { x, y, size, ...content }) {
  return onReferenceCard(context, x, y, size, referenceSize => drawFrontContent(context, referenceSize, content));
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

  if (!entries.length) return null;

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
  entries.forEach(({ icon, value }, index) => {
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

  return { x: insetX / size, y: (footerTop + divider.lineY) / size };
}

function drawCoverStripes(context, size, palette, colors, stripeColors) {
  context.fillStyle = colors.background;
  context.fillRect(0, 0, size, size);
  context.save();
  context.beginPath();
  context.rect(0, 0, size, size);
  context.clip();
  const width = size / stripeColors.length;
  const stripeCount = Math.ceil(2 * size / width);
  for (let band = 0; band < stripeCount; band += 1) {
    const index = band % stripeColors.length;
    const color = stripeColors[index];
    context.fillStyle = palette.printBackground === colors.background ? palette.printForeground : color;
    if (palette.printBackground === colors.background) context.globalAlpha = index % 2 ? 0.12 : 0;
    const left = band * width;
    context.beginPath();
    context.moveTo(left, 0);
    context.lineTo(left + width, 0);
    context.lineTo(left + width - size, size);
    context.lineTo(left - size, size);
    context.closePath();
    context.fill();
  }
  context.restore();
}

// Front of the cover card: the playlist name with the CHRONO logo at the top.
export function drawCoverFront(context, { x, y, size, palette, colors, stripeColors, title }) {
  onReferenceCard(context, x, y, size, referenceSize => {
    const style = CARD_STYLE.cover;
    const center = referenceSize / 2;
    drawCoverStripes(context, referenceSize, palette, colors, stripeColors);
    context.font = `400 ${style.logoFontSize}px ${palette.font}`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = colors.foreground;
    context.fillText('CHRONO', center, style.logoY);

    const { style: fitted, font, lines } =
      fitTitle(context, title, referenceSize - 2 * style.titleInset, style.title, palette.font);
    const height = lines.length * fitted.lineHeight;
    const top = center - height / 2;
    context.font = font;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = colors.foreground;
    lines.forEach((text, index) => context.fillText(text, center, top + fitted.lineHeight * (index + 0.5)));
  });
}

// Back of the cover card: a heading and one row with an icon per step. steps: [{ icon, text }].
export function drawCoverBack(context, { x, y, size, palette, colors, stripeColors, iconColor, heading, steps }) {
  onReferenceCard(context, x, y, size, referenceSize => {
    const style = CARD_STYLE.cover;
    const insetX = CARD_STYLE.front.insetX + 5;
    const contentWidth = referenceSize - 2 * insetX;
    drawCoverStripes(context, referenceSize, palette, colors, stripeColors);

    context.fillStyle = colors.foreground;
    context.textAlign = 'center';
    const headingText = fitValue(context, heading, contentWidth, style.heading, palette.font);
    context.textBaseline = 'middle';
    context.fillText(headingText, referenceSize / 2, style.heading.centerY);
    context.strokeStyle = colors.foreground;
    context.lineWidth = 0.6;
    context.beginPath();
    context.moveTo(referenceSize / 2 - contentWidth / 2, style.dividerTop);
    context.lineTo(referenceSize / 2 + contentWidth / 2, style.dividerTop);
    context.stroke();

    const { top, bottom, iconSize, iconWeight, iconGap, fontSize, fontWeight, lineHeight, maxLines } = style.steps;
    const rowHeight = (referenceSize - top - bottom) / steps.length;
    const textLeft = insetX + iconSize + iconGap;
    steps.forEach(({ icon, text, fontSize: stepFontSize = fontSize, lineHeight: stepLineHeight = lineHeight, maxLines: stepMaxLines = maxLines }, index) => {
      const centerY = top + rowHeight * (index + 0.5);
      // An icon fills a square of its font size that stands on the baseline. Its name is not measured:
      // Safari would measure the letters.
      context.font = `${iconWeight} ${iconSize}px "Material Symbols Sharp"`;
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';
      context.fillStyle = iconColor;
      context.fillText(icon, insetX + iconSize / 2, centerY + iconSize / 2);

      context.font = `${fontWeight} ${stepFontSize}px ${palette.font}`;
      context.textAlign = 'left';
      context.fillStyle = colors.foreground;
      const lines = wrapText(context, text, referenceSize - insetX - textLeft, stepMaxLines);
      const baselineOffset = centredBaseline(context, 'x', 0);
      lines.forEach((line, lineIndex) => context.fillText(
        line, textLeft, centerY + (lineIndex - (lines.length - 1) / 2) * stepLineHeight + baselineOffset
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
export function drawBackBase(context, { x, y, size, palette }) {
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
export const pixelsForMillimeters = millimeters => Math.round(mmToPixels(millimeters));

// Cutting marks in the page margin, in line with the centre of every gap and half a gap
// outside the outer cards, so all cut cards end up the same size.
// Lines listed in foldColumns (0 = left edge) are dashed: fold there instead of cutting.
export function drawCutMarks(context, {
  pageWidth, pageHeight, margin, gap, cardSize, columns, rows, color, foldColumns = []
}) {
  const length = mmToPixels(PRINT_SPACING.cutMarkLength);
  const clearance = mmToPixels(PRINT_SPACING.cutMarkClearance);
  const lineAt = index => mmToPixels(margin + index * (cardSize + gap) - gap / 2);
  const startBefore = mmToPixels(margin) - clearance;
  const rightStart = pageWidth - startBefore;
  const bottomStart = mmToPixels(margin + rows * (cardSize + gap) - gap) + clearance;
  const segment = (fromX, fromY, toX, toY) => {
    context.beginPath();
    context.moveTo(fromX, fromY);
    context.lineTo(toX, toY);
    context.stroke();
  };
  context.save();
  context.strokeStyle = color;
  context.lineWidth = mmToPixels(PRINT_SPACING.cutMarkWidth);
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
