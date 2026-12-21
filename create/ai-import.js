// Reads the JSON answer of the AI and checks it against the prompt that was copied. Nothing is applied
// unless every record fits, because a shifted answer would put wrong data on many cards.

import { fieldValue, setFieldValue } from '../js/card-fields.js';
import { formatReleaseDate } from '../js/format.js';
import { t } from '../js/i18n.js';
import { promptTexts } from './ai-prompt.js';

const LISTED_PROBLEMS = 3;

function parseJson(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

// The first array of objects in a text. The text after it may contain brackets too, such as links.
function findArray(text) {
  const start = text.search(/\[\s*\{/);
  let array;
  for (let end = text.lastIndexOf(']'); start >= 0 && end > start && !array; end = text.lastIndexOf(']', end - 1)) {
    array = parseJson(text.slice(start, end + 1));
  }
  return array;
}

// The records of an array or of { songs: [...] }, also inside a code block or between other text.
// Undefined when there is no JSON.
export function readRecords(text) {
  const plain = text.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
  const answer = parseJson(plain) ?? findArray(plain);
  return answer?.songs ?? answer;
}

// AIs like to change quotes and spaces when they copy a name.
const comparable = text => (typeof text === 'string'
  ? text.normalize('NFC').replace(/[‘’‚‛`´′]/g, "'").replace(/[“”„‟″]/g, '"').replace(/\s+/g, ' ').trim()
  : null);

function isWebAddress(text) {
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    return false;
  }
}

// Optional: { JSON key of a requested datapoint: address or null }.
const areValidSources = (sources, keys) => sources === undefined || (
  Boolean(sources) && typeof sources === 'object' && !Array.isArray(sources) &&
  Object.entries(sources).every(([key, source]) => keys.includes(key) &&
    (source === null || (typeof source === 'string' && isWebAddress(source)))));

const DATE_FORMATS = { year: /^\d{4}$/, release_date: /^(0[1-9]|1[0-2])\/\d{4}$/ };

function isValidValue(value, key, field) {
  if (value === null) return true;
  return DATE_FORMATS[key] ? typeof value === 'string' && DATE_FORMATS[key].test(value) : field.isValid(value);
}

// fields and yearOnly: as in the prompt. songIndices: the songs of the copied batch.
// Returns updates [{ song, record }] and the problems as sentences for the user.
export function checkRecords(records, { fields, yearOnly, songIndices }, songs) {
  const keys = fields.map(field => promptTexts(field, yearOnly).aiKey);
  const seen = new Set();
  const updates = [];
  const problems = [];
  records.forEach((record, position) => {
    const id = Number(record?.id);
    const song = songs[id - 1];
    if (!songIndices.includes(id - 1) || !song) {
      problems.push(t('ai.problem.id', { number: position + 1 }));
      return;
    }
    const check = (isValid, problem, params) => {
      if (!isValid) problems.push(t(`ai.problem.${problem}`, { id, ...params }));
    };
    check(!seen.has(id), 'duplicate');
    seen.add(id);
    check(comparable(record.name) === comparable(song.title), 'name', { expected: song.title });
    check(comparable(record.artist) === comparable(song.artist), 'artist', { expected: song.artist });
    fields.forEach((field, index) => {
      const key = keys[index];
      if (Object.hasOwn(record, key)) check(isValidValue(record[key], key, field), 'value', { field: key });
      else check(false, 'missing', { field: key });
    });
    check(areValidSources(record.sources, keys), 'sources');
    updates.push({ song, record });
  });
  return { updates, problems };
}

// The first problems, and how many more there are.
export function describeProblems(problems) {
  const listed = problems.slice(0, LISTED_PROBLEMS);
  const more = problems.length - listed.length;
  if (more) listed.push(t('ai.mismatchMore', { count: more }));
  return t('ai.mismatchDetails', { problems: listed.join(' ') });
}

// Writes the values into the songs. null keeps the old value. Returns the number of values.
export function applyRecords(updates, { fields, yearOnly }) {
  let count = 0;
  updates.forEach(({ song, record }) => {
    fields.forEach(field => {
      const key = promptTexts(field, yearOnly).aiKey;
      const value = record[key];
      if (value === null) return;
      count += 1;
      // A year does not replace a date with a month in the same year.
      if (key === 'year' && formatReleaseDate(fieldValue(song, field), true) === value) return;
      setFieldValue(song, field, value);
    });
    if (record.sources) song.dataSources = { ...song.dataSources, ...record.sources };
  });
  return count;
}
