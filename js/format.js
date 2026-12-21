// Parsing and formatting of dates, lengths, numbers, artists and Spotify links. Pure functions.

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const compactCurrency = new Intl.NumberFormat('en', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1
});

// ---------- Release dates ----------

// "YYYY", "YYYY-MM(-DD)", "M/YYYY" or "MM/YYYY" -> { year, month }; month is null when unknown.
// Null for any other text.
export function parseReleaseDate(text) {
  const date = String(text ?? '').trim();
  const iso = date.match(/^(\d{4})(?:-(\d{2})(?:-\d{2})?)?$/);
  const short = date.match(/^(\d{1,2})\/(\d{4})$/);
  if (!iso && !short) return null;
  const [year, month] = iso ? [iso[1], iso[2]] : [short[2], short[1]];
  if (month === undefined) return { year: Number(year), month: null };
  return month >= 1 && month <= 12 ? { year: Number(year), month: Number(month) } : null;
}

// Any supported date -> "MM/YYYY", or "YYYY" when the month is unknown or not wanted.
// Cards can hold free text from older versions: it is shown as it is, but never as a year.
export function formatReleaseDate(text, yearOnly = false) {
  const date = parseReleaseDate(text);
  if (!date) return yearOnly ? '' : String(text ?? '').trim();
  const year = String(date.year).padStart(4, '0');
  return yearOnly || !date.month ? year : `${String(date.month).padStart(2, '0')}/${year}`;
}

// ---------- Lengths and numbers ----------

export function formatDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '';
  const totalSeconds = Math.floor(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

// "m:ss" -> milliseconds, or null.
export function parseDuration(text) {
  const match = String(text ?? '').trim().match(/^(\d+):([0-5]\d)$/);
  return match ? (Number(match[1]) * 60 + Number(match[2])) * 1000 : null;
}

export const formatCompactNumber = value => (Number.isFinite(value) ? compactNumber.format(value) : '');
export const formatCompactCurrency = value => (Number.isFinite(value) ? compactCurrency.format(value) : '');

// ---------- Text ----------

// "A, B" -> ["A", "B"]. Names in `known` may contain commas themselves ("Tyler, The Creator").
export function splitArtists(text, known = []) {
  const withComma = known.filter(name => name.includes(',')).sort((a, b) => b.length - a.length);
  const artists = [];
  let rest = String(text ?? '').trim();
  while (rest) {
    const match = withComma.find(name => rest.startsWith(name) && /^\s*(,|$)/.test(rest.slice(name.length)));
    const artist = match ?? rest.split(',', 1)[0];
    if (artist.trim()) artists.push(artist.trim());
    rest = rest.slice(artist.length).replace(/^\s*,?\s*/, '');
  }
  return artists;
}

// Lower case without accents, for searching: "Café" -> "cafe".
export const foldText = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .normalize('NFC').toLowerCase();

// Only the letters and digits of any script, for comparing titles and artists.
export const normalizeText = text => foldText(text).replace(/[^\p{L}\p{M}\p{N}]/gu, '');

// ---------- Spotify links ----------

const spotifyId = (text, pattern) => String(text ?? '').match(pattern)?.[1] ?? null;

// Links may lack https:// and may contain a language ("intl-de/", "intl-pt-BR/"). Null when there is no ID.
export const spotifyPlaylistId = text =>
  spotifyId(text, /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?playlist\/|spotify:playlist:)([a-z0-9]+)/i);
export const spotifyTrackId = text =>
  spotifyId(text, /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([a-z0-9]{22})/i);
