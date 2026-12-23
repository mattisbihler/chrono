// Draws the cards of the playlist on a canvas, for the previews and the PDF.

import { CARD_COLORS, cardColors, fieldValue } from '../js/card-fields.js';
import {
  drawBackBase, drawCoverBack, drawCoverFront, drawFront, PRINT_SPACING, readPalette
} from '../js/card-renderer.js';
import { t } from '../js/i18n.js';
import { selectedFields, state } from './state.js';

export const PAGE_WIDTH_MM = 210;
export const PAGE_HEIGHT_MM = 297;
const CARDS_PER_ROW = 4;
const QR_SIZE = 0.43;          // share of the card covered by the QR code
const QR_MODULE_OVERLAP = 0.5; // px, hides hairlines between modules

// Stands for the cover card in a list of songs.
export const COVER = Symbol('cover');
// How to play, on the back of the cover card.
const COVER_STEPS = [
  { icon: 'qr_code_scanner', key: 'cover.scan' },
  { icon: 'swap_horiz', key: 'cover.place' },
  { icon: 'flip', key: 'cover.check' },
  { icon: 'emoji_events', key: 'cover.win' }
];
const COVER_FIELD_STEP = { icon: 'swap_vert', key: 'cover.chooseField', fontSize: 8, lineHeight: 9, maxLines: 3 };

// The print grid (section 6 of the project rules), in mm. Pure; check it from the console:
// calcPrintGrid({ margin: 6, gap: 4 })
export function calcPrintGrid({ margin, gap }) {
  const cardSize = (PAGE_WIDTH_MM - 2 * margin - (CARDS_PER_ROW - 1) * gap) / CARDS_PER_ROW;
  const rowsPerPage = Math.floor((PAGE_HEIGHT_MM - 2 * margin + gap) / (cardSize + gap));
  return { margin, gap, cardSize, rowsPerPage, cardsPerRow: CARDS_PER_ROW };
}
globalThis.calcPrintGrid = calcPrintGrid;

export const printGrid = () => calcPrintGrid(state.settings.cardSpacing ? PRINT_SPACING : { margin: 0, gap: 0 });

// Waits for the icons on the cards, because a canvas would show their names instead.
// A single value has no icon, so those cards do not need the font.
export async function loadCardIcons(errorMessage) {
  const fields = selectedFields();
  const icons = [
    ...(fields.length > 1 ? fields.map(field => field.icon) : []),
    ...(state.settings.coverCard ? [
      ...COVER_STEPS.map(step => step.icon),
      ...(fields.length > 1 ? [COVER_FIELD_STEP.icon] : [])
    ] : [])
  ];
  if (!icons.length) return;
  const fonts = await document.fonts.load('300 16px "Material Symbols Sharp"', icons.join(' ')).catch(() => []);
  if (!fonts.length) throw new Error(errorMessage);
}

function drawQrCode(context, text, x, y, size, color) {
  const code = qrcode(0, 'M'); // the qrcode-generator library, see index.html
  code.addData(text);
  code.make();
  const count = code.getModuleCount();
  const moduleSize = size / count;
  context.fillStyle = color;
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (!code.isDark(row, column)) continue;
      context.fillRect(
        x + column * moduleSize - QR_MODULE_OVERLAP,
        y + row * moduleSize - QR_MODULE_OVERLAP,
        moduleSize + QR_MODULE_OVERLAP * 2,
        moduleSize + QR_MODULE_OVERLAP * 2
      );
    }
  }
}

// Returns front and back(context, card, x, y, size), which draw with the settings of this moment.
// card: a song or COVER.
export function createCardPainter() {
  const palette = readPalette();
  const { iconColor } = palette;
  const { monochrome, singleArtist, yearOnly } = state.settings;
  const fields = selectedFields();
  const playlistName = state.playlist.name;
  const coverColors = cardColors(null, monochrome, palette); // the first card color
  const coverStripes = CARD_COLORS.map(color => color.value);
  if (monochrome) coverStripes.splice(0, coverStripes.length, ...Array(CARD_COLORS.length).fill(palette.printForeground));

  function front(context, card, x, y, size) {
    if (card === COVER) {
      drawCoverFront(context, { x, y, size, palette, colors: coverColors, stripeColors: coverStripes, title: playlistName || 'CHRONO' });
      return;
    }
    drawFront(context, {
      x, y, size, palette, iconColor, monochrome, playlistName,
      song: card,
      artist: singleArtist ? card.primaryArtist : card.artist,
      colors: cardColors(card.cardColor, monochrome, palette),
      entries: fields.map(field => ({
        icon: field.icon,
        value: field.format(fieldValue(card, field), yearOnly) || '—'
      }))
    });
  }

  function back(context, card, x, y, size) {
    if (card === COVER) {
      drawCoverBack(context, {
        x, y, size, palette, iconColor, colors: coverColors,
        stripeColors: coverStripes,
        heading: t('cover.heading'),
        steps: [
          ...COVER_STEPS,
          ...(fields.length > 1 ? [COVER_FIELD_STEP] : [])
        ].map(({ icon, key, fontSize, lineHeight, maxLines }) => ({ icon, text: t(key), fontSize, lineHeight, maxLines }))
      });
      return;
    }
    drawBackBase(context, { x, y, size, palette });
    const qrSize = size * QR_SIZE;
    const inset = (size - qrSize) / 2;
    drawQrCode(context, card.url, x + inset, y + inset, qrSize, palette.printForeground);
  }

  return { front, back, palette };
}
