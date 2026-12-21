// The research prompt for an AI assistant. Pure, and always English, whatever the page language:
// the wording and the JSON keys are protected, see .github/copilot-instructions.md.

const NO_SEARCH_BATCH_SIZE = 20; // larger batches must be answered without searching

// The label and JSON key of a datapoint in the prompt.
export const promptTexts = (field, yearOnly) => (yearOnly && field.yearOnly) || field;

// tracks: [{ id, name, artist }], id is the position in the playlist from 1.
// fields: datapoints from CARD_FIELDS that have an aiKey.
export function buildAiPrompt({ tracks, fields, yearOnly }) {
  const keys = fields.map(field => promptTexts(field, yearOnly).aiKey);
  const requestedData = fields.map(field => `- ${promptTexts(field, yearOnly).aiLabel}: ${promptTexts(field, yearOnly).aiKey}`);

  const sampleValues = { year: '1984', release_date: '06/1984', peak_chart_position: 5, estimated_earnings_usd: 100000 };
  const sample = {
    id: tracks[0]?.id || 1,
    name: 'Song title',
    artist: 'Artist',
    ...Object.fromEntries(keys.map(key => [key, sampleValues[key] ?? 1000]))
  };

  const hasDate = keys.includes('year') || keys.includes('release_date');
  const hasOtherData = keys.length > Number(hasDate);
  const noSearch = tracks.length > NO_SEARCH_BATCH_SIZE;
  const dateField = yearOnly ? 'year' : 'release_date';
  const dateFormat = yearOnly ? 'YYYY' : 'MM/YYYY';
  const researchRules = noSearch
    ? [
      '- Do not search the web, use external sources, or perform any other research. Answer using only your existing knowledge.',
      '- If you do not know a value or are not confident in it, make a guess as good as possible'
    ]
    : [
      hasDate && `- Release date: For well-known songs, answer from your own knowledge without searching${yearOnly ? '' : ' if you are sure of both month and year'}. Search only if you are unsure, the song is obscure, or it may be newer than your knowledge.`,
      hasOtherData && '- Other data: Use your knowledge only for stable facts you are confident about. Search for anything that changes over time (counts, sales, chart positions, earnings), preferring official sources.',
      '- Answer what you know first, then search only to fill gaps.',
      '- If you do not know a value or are not confident in it, make a guess as good as possible'
    ];

  const fieldRules = [
    hasDate && noSearch && yearOnly
      ? '- year: String "YYYY". Always use the earliest known year the underlying musical work was originally composed or first released, not the year of this specific performance, recording, cover, or orchestral arrangement.'
      : hasDate && `- ${dateField}: String "${dateFormat}". The date this artist's version was first released, not a reissue, remaster or compilation. A cover or new arrangement gets its own date, not the date the work was composed.`,
    keys.includes('word_count') && '- Word count: count the words in the lyrics. Never quote or return lyrics.',
    keys.includes('shazam_tags') && '- Shazam: cumulative recognitions, if publicly available.',
    keys.includes('units_sold') && '- Units sold: documented sales or certifications, not estimates.',
    keys.includes('peak_chart_position') && '- Chart: best peak position only, as a positive integer.',
    keys.includes('estimated_earnings_usd') && '- Earnings: USD, only if a credible public estimate exists.',
    '- Numeric values are plain JSON numbers without commas or suffixes.'
  ];

  const lines = rules => rules.filter(Boolean).join('\n');

  return `Fill in the selected data fields for each song below.

SELECTED FIELDS (label: JSON keys)
${requestedData.join('\n')}

HOW TO GET THE DATA
${lines(researchRules)}

FIELD RULES
${lines(fieldRules)}

OUTPUT
Return only a JSON array with one object per input song, in the same order. Copy id, name and artist exactly from the input. The id is the song's original one-based playlist position. Include every selected field with its updated value. Do not include extra fields, sources, explanations or Markdown.

Example: ${JSON.stringify([sample])}

SONGS
${JSON.stringify(tracks, null, 2)}`;
}
