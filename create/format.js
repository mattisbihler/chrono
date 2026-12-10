// Pure parsing and formatting helpers. No DOM access, no state.

const compactNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const compactCurrency = new Intl.NumberFormat('en', {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1
});

// Spotify / MusicBrainz "YYYY", "YYYY-MM" or "YYYY-MM-DD" -> "M/YYYY" or "YYYY".
export function formatReleaseDate(isoDate) {
  const match = isoDate?.match(/^(\d{4})(?:-(\d{2}))?/);
  if (!match) return '';
  return match[2] ? `${Number(match[2])}/${match[1]}` : match[1];
}

// Year of a stored release date ("YYYY", "YYYY-MM(-DD)" or "M/YYYY"), or ''.
export function releaseYear(releaseDate) {
  const date = String(releaseDate || '').trim();
  const match = date.match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/) || date.match(/^\d{1,2}\/(\d{4})$/);
  return match ? match[1] : '';
}

export function formatDuration(durationMs) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '';
  const totalSeconds = Math.floor(durationMs / 1000);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

// "m:ss" -> milliseconds, or null when the text is not in that format.
export function parseDuration(text) {
  const match = String(text || '').match(/^(\d+):([0-5]\d)$/);
  return match ? (Number(match[1]) * 60 + Number(match[2])) * 1000 : null;
}

export function formatCompactNumber(value) {
  return Number.isFinite(value) ? compactNumber.format(value) : '';
}

export function formatCompactCurrency(value) {
  return Number.isFinite(value) ? compactCurrency.format(value) : '';
}

export function nullableText(value) {
  if (value == null) return null;
  return String(value).trim() || null;
}

export function nullableNumber(value, integer = false) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && (!integer || Number.isInteger(number)) ? number : null;
}

export function splitArtists(text) {
  return String(text || '').split(',').map(artist => artist.trim()).filter(Boolean);
}

export function spotifyPlaylistId(url) {
  return url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/([A-Za-z0-9]+)/)?.[1] || null;
}

export function spotifyTrackIdFromUrl(url) {
  return String(url || '').match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9]+)/)?.[1] || '';
}

// Lower-case ASCII letters and digits only, used to compare titles and artists.
export function normalizeText(value) {
  return String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}
