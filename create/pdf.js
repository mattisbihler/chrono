// Card drawing (via js/card-renderer.js) and the A4 PDF export.

import {
  CARD_COLORS, cardDataEntries, normalizedCardColor, selectedCardDataTypes
} from './card-data.js';
import { state, t } from './state.js';

const PDF_DPI = 600;
const PAGE_WIDTH_MM = 210;
const PAGE_HEIGHT_MM = 297;
const CARDS_PER_ROW = 4;
const QR_SIZE = 0.43;                     // share of the card covered by the QR code
const QR_MODULE_OVERLAP = 0.5;            // px, hides hairlines between modules

// How to play, on the back of the cover card: Material Symbols icon and translation key.
const COVER_STEPS = [
  ['qr_code_scanner', 'cover.scan'],
  ['swap_horiz', 'cover.place'],
  ['flip', 'cover.check'],
  ['emoji_events', 'cover.win']
];
// Stands for the cover card in the list of cards to print.
const COVER = Symbol('cover');

const PIXELS_PER_MM = PDF_DPI / 25.4;
const mmToPixels = millimeters => millimeters * PIXELS_PER_MM;

// Pure print-grid math (section 6 of the project rules). Check it from the console:
// calcPrintGrid({ margin: 6, gap: 4 })
export function calcPrintGrid({ margin, gap }) {
  const cardSize = (PAGE_WIDTH_MM - 2 * margin - (CARDS_PER_ROW - 1) * gap) / CARDS_PER_ROW;
  const rowsPerPage = Math.floor((PAGE_HEIGHT_MM - 2 * margin + gap) / (cardSize + gap));
  return { margin, gap, cardSize, rowsPerPage, cardsPerRow: CARDS_PER_ROW };
}
window.calcPrintGrid = calcPrintGrid;

function printLayout() {
  // Spacing on: printer padding, frame room and bridges from PRINT_SPACING in js/card-renderer.js.
  return calcPrintGrid(state.settings.cardSpacing ? window.chronoCardRenderer.printSpacing() : { margin: 0, gap: 0 });
}

export function cardPixelSize() {
  return Math.round(printLayout().cardSize * PDF_DPI / 25.4);
}

// Waits for the icon font so canvas drawing does not fall back to plain text.
export async function loadCardIconFont(errorMessage = t('common.materialSymbols')) {
  const symbols = [
    ...selectedCardDataTypes().map(type => type.symbol),
    ...(state.settings.coverCard ? COVER_STEPS.map(([icon]) => icon) : [])
  ].join(' ');
  const fonts = await document.fonts.load('300 16px "Material Symbols Sharp"', symbols);
  if (!fonts.length) throw new Error(errorMessage);
}

export function cardDrawingContext() {
  const style = getComputedStyle(document.documentElement);
  const value = name => style.getPropertyValue(name).trim();
  return {
    palette: {
      font: value('--font-sans'),
      qrBackground: value('--qr-background'),
      printBackground: value('--print-bg'),
      printForeground: value('--print-fg')
    },
    iconColor: value('--card-stat-icon-color'),
    types: selectedCardDataTypes()
  };
}

function cardColors(song, palette) {
  if (state.settings.monochrome) {
    return { background: palette.printBackground, foreground: palette.printForeground };
  }
  const background = normalizedCardColor(song.cardColor);
  const known = CARD_COLORS.find(item => item.value === background);
  return { background, foreground: known?.foreground || palette.printForeground };
}

export function drawCardFront(context, song, x, y, size, { palette, iconColor, types }) {
  const { monochrome, singleArtist, yearOnly } = state.settings;
  window.chronoCardRenderer.drawFront(context, {
    song,
    x,
    y,
    size,
    palette,
    iconColor,
    colors: cardColors(song, palette),
    playlistName: state.playlist.name,
    entries: cardDataEntries(song, types, yearOnly),
    artist: singleArtist ? song.primaryArtist : song.artist,
    monochrome
  });
}

function drawCardFrontFrame(context, x, y, size, foldSide = null) {
  if (!state.settings.cardSpacing) return;
  window.chronoCardRenderer.drawFrame(context, { x, y, size, color: '#000000', foldSide });
}

export function drawCardBack(context, song, x, y, size, { palette }) {
  window.chronoCardRenderer.drawBackBase(context, { x, y, size, palette });
  const code = qrcode(0, 'M');
  code.addData(song.url);
  code.make();
  const modules = code.getModuleCount();
  const qrSize = size * QR_SIZE;
  const qrX = x + (size - qrSize) / 2;
  const qrY = y + (size - qrSize) / 2;
  const moduleSize = qrSize / modules;
  context.fillStyle = palette.printForeground;
  for (let row = 0; row < modules; row += 1) {
    for (let column = 0; column < modules; column += 1) {
      if (!code.isDark(row, column)) continue;
      context.fillRect(
        qrX + column * moduleSize - QR_MODULE_OVERLAP,
        qrY + row * moduleSize - QR_MODULE_OVERLAP,
        moduleSize + QR_MODULE_OVERLAP * 2,
        moduleSize + QR_MODULE_OVERLAP * 2
      );
    }
  }
}

// The cover card has the first card color.
const coverColors = palette => cardColors({}, palette);

export function drawCoverFront(context, x, y, size, { palette }) {
  window.chronoCardRenderer.drawCoverFront(context, {
    x, y, size, palette, colors: coverColors(palette), title: state.playlist.name || 'CHRONO'
  });
}

export function drawCoverBack(context, x, y, size, { palette, iconColor }) {
  window.chronoCardRenderer.drawCoverBack(context, {
    x,
    y,
    size,
    palette,
    iconColor,
    colors: coverColors(palette),
    heading: t('cover.heading'),
    steps: COVER_STEPS.map(([icon, key]) => ({ icon, text: t(key) }))
  });
}

// RGB rows with a PNG "none" filter byte each, deflated: the format /Predictor 15 expects.
async function compressPage(canvas) {
  if (typeof CompressionStream === 'undefined') {
    throw new Error(t('create.pdfUnsupported'));
  }
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  const rowLength = width * 3 + 1;
  const rgb = new Uint8Array(rowLength * height);
  for (let row = 0; row < height; row += 1) {
    const outputRow = row * rowLength;
    const inputRow = row * width * 4;
    for (let column = 0; column < width; column += 1) {
      const input = inputRow + column * 4;
      const output = outputRow + 1 + column * 3;
      rgb[output] = rgba[input];
      rgb[output + 1] = rgba[input + 1];
      rgb[output + 2] = rgba[input + 2];
    }
  }
  const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// Minimal PDF: one full-page image per page.
function assemblePdf(images, width, height) {
  const pageWidth = (PAGE_WIDTH_MM * 72 / 25.4).toFixed(3);
  const pageHeight = (PAGE_HEIGHT_MM * 72 / 25.4).toFixed(3);
  const objectCount = 2 + images.length * 3;
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const append = value => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    chunks.push(bytes);
    length += bytes.length;
  };

  append('%PDF-1.5\n');
  offsets[1] = length;
  append('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  offsets[2] = length;
  const kids = images.map((_, index) => `${3 + index * 3} 0 R`).join(' ');
  append(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${images.length} >>\nendobj\n`);

  images.forEach((image, index) => {
    const pageObject = 3 + index * 3;
    const contentObject = pageObject + 1;
    const imageObject = pageObject + 2;
    offsets[pageObject] = length;
    append(`${pageObject} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 ${imageObject} 0 R >> >> /Contents ${contentObject} 0 R >>\nendobj\n`);
    const content = `q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ`;
    offsets[contentObject] = length;
    append(`${contentObject} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
    offsets[imageObject] = length;
    append(`${imageObject} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width} >> /Length ${image.length} >>\nstream\n`);
    append(image);
    append('\nendstream\nendobj\n');
  });

  const xrefOffset = length;
  append(`xref\n0 ${objectCount + 1}\n0000000000 65535 f \n`);
  for (let index = 1; index <= objectCount; index += 1) {
    append(`${String(offsets[index]).padStart(10, '0')} 00000 n \n`);
  }
  append(`trailer\n<< /Size ${objectCount + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return new Blob(chunks, { type: 'application/pdf' });
}

// Double-sided: a page of fronts, then a page of QR backs with every row mirrored.
// Single-sided: [front][QR][front][QR] per row.
// The cover card comes first when it is turned on.
export async function createCardsPdf(songs) {
  await loadCardIconFont(t('create.iconsExport'));
  const { duplex } = state.settings;
  const { margin, gap, cardSize, rowsPerPage, cardsPerRow } = printLayout();
  const cardsPerPage = duplex ? rowsPerPage * cardsPerRow : rowsPerPage * 2;
  const width = Math.round(PAGE_WIDTH_MM * PDF_DPI / 25.4);
  const height = Math.round(PAGE_HEIGHT_MM * PDF_DPI / 25.4);
  const size = mmToPixels(cardSize);
  const slotX = column => mmToPixels(margin + column * (cardSize + gap));
  const slotY = row => mmToPixels(margin + row * (cardSize + gap));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const drawing = cardDrawingContext();
  const clearPage = () => {
    context.fillStyle = drawing.palette.printBackground;
    context.fillRect(0, 0, width, height);
  };
  const drawFront = (card, x, y) => (card === COVER
    ? drawCoverFront(context, x, y, size, drawing)
    : drawCardFront(context, card, x, y, size, drawing));
  const drawBack = (card, x, y) => (card === COVER
    ? drawCoverBack(context, x, y, size, drawing)
    : drawCardBack(context, card, x, y, size, drawing));
  const cards = state.settings.coverCard ? [COVER, ...songs] : songs;
  const images = [];

  for (let start = 0; start < cards.length; start += cardsPerPage) {
    const batch = cards.slice(start, start + cardsPerPage);
    clearPage();
    batch.forEach((card, index) => {
      if (duplex) {
        const row = Math.floor(index / cardsPerRow);
        drawFront(card, slotX(index % cardsPerRow), slotY(row));
        drawCardFrontFrame(context, slotX(index % cardsPerRow), slotY(row), size);
      } else {
        const row = Math.floor(index / 2);
        const column = (index % 2) * 2;
        drawFront(card, slotX(column), slotY(row));
        drawCardFrontFrame(context, slotX(column), slotY(row), size, 'right');
        drawBack(card, slotX(column + 1), slotY(row));
      }
    });
    if (margin > 0) {
      // Single-sided: the line between a front and its QR square is a fold, not a cut.
      window.chronoCardRenderer.drawCutMarks(context, {
        pageWidth: width, pageHeight: height, margin, gap, cardSize, columns: cardsPerRow,
        rows: Math.ceil(batch.length / (duplex ? cardsPerRow : 2)),
        color: drawing.palette.printForeground, foldColumns: duplex ? [] : [1, 3]
      });
    }
    images.push(await compressPage(canvas));

    if (duplex) {
      clearPage();
      batch.forEach((card, index) => {
        const row = Math.floor(index / cardsPerRow);
        const mirroredColumn = cardsPerRow - 1 - index % cardsPerRow;
        drawBack(card, slotX(mirroredColumn), slotY(row));
      });
      images.push(await compressPage(canvas));
    }
  }
  return assemblePdf(images, width, height);
}

// Opens the share sheet where files can be shared (mobile), otherwise downloads.
// Rejects with an AbortError when the user closes the share sheet.
export async function shareOrDownloadPdf(pdf) {
  const file = new File([pdf], 'chrono-cards.pdf', { type: 'application/pdf' });
  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: t('create.shareTitle') });
      return;
    } catch (error) {
      if (error.name !== 'NotAllowedError') throw error;
    }
  }
  const url = URL.createObjectURL(pdf);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
