// Shared create-page state and tiny DOM helpers used by every module.

export const $ = id => document.getElementById(id);

export function say(text) {
  $('status').textContent = text;
}

export const config = {
  // Set once by app.js; the literal lives there because deploy and dev tooling rewrite it.
  cardUrlPrefix: ''
};

export const state = {
  songs: [],
  playlist: { id: null, sessionId: null, name: '', url: '' },
  settings: {
    monochrome: false,
    duplex: false,
    singleArtist: false,
    cardSpacing: false,
    yearOnly: true
  },
  // Active list filters: card-data type id -> value ("release-date" holds the year filter).
  filters: {},
  distributionTypeId: 'release-date',
  // The batch whose prompt was copied last: { selectedTypes, yearOnly, songIndices }.
  aiPrompt: null,
  // Bumped whenever another playlist becomes active, so stale async work can stop.
  loadRevision: 0
};

export function cardUrl(id) {
  return `${config.cardUrlPrefix}${encodeURIComponent(id)}`;
}
