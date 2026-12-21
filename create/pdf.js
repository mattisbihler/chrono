// The A4 PDF with the cards of the selected songs, written by hand: one lossless picture per page.

import { drawCutMarks, PDF_DPI, pixelsForMillimeters } from '../js/card-renderer.js';
import { t } from '../js/i18n.js';
import {
  COVER, createCardPainter, loadCardIcons, PAGE_HEIGHT_MM, PAGE_WIDTH_MM, printGrid
} from './card-drawing.js';
import { state } from './state.js';

const FILE_NAME = 'chrono-cards.pdf';
const PAGE_WIDTH = pixelsForMillimeters(PAGE_WIDTH_MM);
const PAGE_HEIGHT = pixelsForMillimeters(PAGE_HEIGHT_MM);
// Pages are drawn in bands: a canvas for a whole page (35 million pixels) stays empty on iPhones that
// allow at most 16.7 million, and it needs a lot of memory.
const BAND_HEIGHT = 1024;
const URL_LIFETIME_MS = 60_000;

// ---------- Pages ----------

// The places of the cards, as a list of pages: { cards: [{ card, side, column, row }], rows, hasMarks }.
// Two-sided: a page of fronts, then their backs with every row mirrored. One-sided: front, back, front, back.
function layOutPages(cards, { rowsPerPage, cardsPerRow }) {
  const { duplex } = state.settings;
  const perRow = duplex ? cardsPerRow : cardsPerRow / 2;
  const perPage = perRow * rowsPerPage;
  const pages = [];
  for (let start = 0; start < cards.length; start += perPage) {
    const places = cards.slice(start, start + perPage)
      .map((card, index) => ({ card, column: index % perRow, row: Math.floor(index / perRow) }));
    const rows = Math.ceil(places.length / perRow);
    if (duplex) {
      pages.push({ rows, hasMarks: true, cards: places.map(place => ({ ...place, side: 'front' })) });
      pages.push({ rows, cards: places.map(place => ({ ...place, side: 'back', column: cardsPerRow - 1 - place.column })) });
    } else {
      pages.push({
        rows,
        hasMarks: true,
        cards: places.flatMap(place => [
          { ...place, side: 'front', column: place.column * 2 },
          { ...place, side: 'back', column: place.column * 2 + 1 }
        ])
      });
    }
  }
  return pages;
}

// The part of a page from `top` down. The context is moved, so everything is drawn at its place on the page.
function drawBand(context, page, top, grid, painter) {
  const { margin, gap, cardSize, cardsPerRow } = grid;
  const pixels = millimeters => millimeters * PDF_DPI / 25.4;
  const size = pixels(cardSize);
  const position = index => pixels(margin + index * (cardSize + gap));
  context.setTransform(1, 0, 0, 1, 0, -top);
  context.fillStyle = painter.palette.printBackground;
  context.fillRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  page.cards.forEach(({ card, side, column, row }) => {
    const y = position(row);
    if (y + size >= top && y <= top + BAND_HEIGHT) painter[side](context, card, position(column), y, size);
  });
  if (margin > 0 && page.hasMarks) {
    drawCutMarks(context, {
      pageWidth: PAGE_WIDTH, pageHeight: PAGE_HEIGHT, margin, gap, cardSize,
      columns: cardsPerRow, rows: page.rows, color: painter.palette.printForeground,
      // One-sided: the line between a front and its QR code is a fold, not a cut.
      foldColumns: state.settings.duplex ? [] : [1, 3]
    });
  }
}

// RGB rows, each after a filter byte (0 = none) of PNG: the format of /Predictor 15.
function readRows(context, height) {
  const { data } = context.getImageData(0, 0, PAGE_WIDTH, height);
  const rows = new Uint8Array((PAGE_WIDTH * 3 + 1) * height);
  let input = 0;
  let output = 0;
  for (let row = 0; row < height; row += 1) {
    output += 1;
    for (let column = 0; column < PAGE_WIDTH; column += 1) {
      rows[output] = data[input];
      rows[output + 1] = data[input + 1];
      rows[output + 2] = data[input + 2];
      input += 4;
      output += 3;
    }
  }
  return rows;
}

async function drawPage(context, page, grid, painter) {
  const compression = new CompressionStream('deflate');
  const compressed = new Response(compression.readable).arrayBuffer();
  const writer = compression.writable.getWriter();
  for (let top = 0; top < PAGE_HEIGHT; top += BAND_HEIGHT) {
    drawBand(context, page, top, grid, painter);
    await writer.write(readRows(context, Math.min(BAND_HEIGHT, PAGE_HEIGHT - top)));
  }
  await writer.close();
  return new Uint8Array(await compressed);
}

// ---------- File ----------

// images: compressed rows of the pages. Objects of page n: page, its content and its picture.
function writePdf(images) {
  const width = (PAGE_WIDTH_MM * 72 / 25.4).toFixed(3);
  const height = (PAGE_HEIGHT_MM * 72 / 25.4).toFixed(3);
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [];
  let length = 0;
  const add = (...values) => values.forEach(value => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    parts.push(bytes);
    length += bytes.length;
  });
  const addObject = (...content) => {
    offsets.push(length);
    add(`${offsets.length} 0 obj\n`, ...content, '\nendobj\n');
  };
  const pageObject = index => 3 + index * 3;

  add('%PDF-1.5\n');
  addObject('<< /Type /Catalog /Pages 2 0 R >>');
  addObject(`<< /Type /Pages /Kids [${images.map((_, index) => `${pageObject(index)} 0 R`).join(' ')}] /Count ${images.length} >>`);
  images.forEach((image, index) => {
    const content = `q\n${width} 0 0 ${height} 0 0 cm\n/Im0 Do\nQ`;
    addObject(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] ` +
      `/Resources << /XObject << /Im0 ${pageObject(index) + 2} 0 R >> >> /Contents ${pageObject(index) + 1} 0 R >>`);
    addObject(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    addObject(`<< /Type /XObject /Subtype /Image /Width ${PAGE_WIDTH} /Height ${PAGE_HEIGHT} /ColorSpace /DeviceRGB ` +
      `/BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 ` +
      `/Columns ${PAGE_WIDTH} >> /Length ${image.length} >>\nstream\n`, image, '\nendstream');
  });

  const xref = length;
  const size = offsets.length + 1;
  add(`xref\n0 ${size}\n0000000000 65535 f \n`,
    offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join(''),
    `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

export async function createCardsPdf(songs) {
  if (typeof CompressionStream === 'undefined') throw new Error(t('create.pdfUnsupported'));
  await loadCardIcons(t('create.iconsExport'));
  const grid = printGrid();
  const painter = createCardPainter();
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_WIDTH;
  canvas.height = BAND_HEIGHT;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const cards = state.settings.coverCard ? [COVER, ...songs] : songs;
  const images = [];
  for (const page of layOutPages(cards, grid)) images.push(await drawPage(context, page, grid, painter));
  return writePdf(images);
}

// Opens the share sheet on phones and tablets, where downloads are hard to find, and downloads elsewhere.
// Rejects with an AbortError when the user closes the share sheet.
export async function shareOrDownloadPdf(pdf) {
  const file = new File([pdf], FILE_NAME, { type: pdf.type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: t('create.shareTitle') });
      return;
    } catch (error) {
      // The tap was too long ago for sharing: download the file instead.
      if (error.name !== 'NotAllowedError') throw error;
    }
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(pdf);
  link.download = FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), URL_LIFETIME_MS);
}
