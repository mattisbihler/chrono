const CLIENT_ID = '0fdf3004865545cbbe13d06debb4d77c';
const REDIRECT = new URL('.', location.href).href;
const $ = id => document.getElementById(id);
const offline = document.querySelector('main').dataset.source === 'offline';
const form = $('playlist-form');
const status = $('status');
const say = text => { status.textContent = text; };
let songs = [];
let monochrome = false;
let duplex = false;
let singleArtist = false;
let cardSpacing = false;
let yearOnly = true;
let selectedYearFilter = null;
let musicBrainzLastRequest = 0;
const encode = value => btoa(String.fromCharCode(...new Uint8Array(value)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const random = size => encode(crypto.getRandomValues(new Uint8Array(size)));

async function login() {
  sessionStorage.verifier = random(48);
  sessionStorage.state = random(12);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sessionStorage.verifier));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: REDIRECT,
    scope: 'playlist-read-private playlist-read-collaborative',
    code_challenge_method: 'S256',
    code_challenge: encode(hash),
    state: sessionStorage.state
  });
}

async function create() {
  const url = $('playlist-url').value.trim();
  const playlist = url.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\/([A-Za-z0-9]+)/);
  if (!playlist) {
    say('Enter a valid Spotify playlist link.');
    return;
  }
  sessionStorage.playlistUrl = url;
  if (!sessionStorage.token || Date.now() > Number(sessionStorage.expires)) {
    await login();
    return;
  }

  $('generate').disabled = true;
  say('Loading playlist…');
  const songs = [];
  let next = `https://api.spotify.com/v1/playlists/${playlist[1]}/items?limit=50`;
  while (next) {
    const response = await fetch(next, {
      headers: { Authorization: 'Bearer ' + sessionStorage.token }
    });
    if (response.status === 401) {
      sessionStorage.removeItem('token');
      await login();
      return;
    }
    if (response.status === 429) {
      await new Promise(resolve => setTimeout(resolve, 1000 * (Number(response.headers.get('Retry-After')) || 5)));
      continue;
    }
    if (response.status === 403) throw new Error('You do not have access to this playlist.');
    if (!response.ok) throw new Error(`Could not load playlist (${response.status}).`);
    const data = await response.json();
    songs.push(...data.items.map(item => item.item || item.track));
    next = data.next;
  }
  render(songs);
}

function formatReleaseDate(releaseDate) {
  const match = releaseDate?.match(/^(\d{4})(?:-(\d{2}))?/);
  if (!match) return '';
  return match[2] ? `${Number(match[2])}/${match[1]}` : match[1];
}

function releaseYear(releaseDate) {
  const date = String(releaseDate || '').trim();
  const match = date.match(/^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/) ||
    date.match(/^\d{1,2}\/(\d{4})$/);
  return match ? match[1] || match[2] : '';
}

function aiReleaseDatePrompt() {
  const dateField = yearOnly ? 'year' : 'release_date';
  const dateDescription = yearOnly
    ? 'the original release year'
    : 'the original release month and year';
  const reissueDescription = yearOnly ? 'year' : 'month and year';
  const dateFormat = yearOnly ? 'a four-digit string' : 'a zero-padded MM/YYYY string';
  const tracks = songs.map((song, index) => ({
    index: index + 1,
    title: song.title,
    artist: song.artist,
    current_release_date: song.releaseDate || null
  }));
  return `Find ${dateDescription} for each song below. Prefer the song's original release ${reissueDescription}, not a later album reissue ${reissueDescription}. Do not guess: use null if you cannot identify it confidently. Return only a JSON array, with one object per song, preserving its index, title, and artist exactly, in this format: [{"index":1,"title":"Song title","artist":"Artist","${dateField}":"${yearOnly ? '1984' : '06/1984'}"}]. The "${dateField}" value must be ${dateFormat} or null.\n\nSongs:\n${JSON.stringify(tracks, null, 2)}`;
}

async function copyAiReleaseDatePrompt() {
  $('ai-response').hidden = false;
  try {
    await navigator.clipboard.writeText(aiReleaseDatePrompt());
    say('Date research prompt copied. Paste it into an AI tool, then paste its JSON response below.');
  } catch {
    say('Could not access the clipboard. Allow clipboard access and try again; the response field is ready below.');
  }
}

function importAiReleaseDates() {
  let records;
  try {
    const response = $('ai-years').value.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '');
    const parsed = JSON.parse(response);
    records = Array.isArray(parsed) ? parsed : parsed?.songs;
  } catch {
    say('Could not parse the response. Paste a JSON array from the AI prompt.');
    return;
  }
  if (!Array.isArray(records) || !records.length) {
    say('No release year records found. Paste a JSON array from the AI prompt.');
    return;
  }

  const seen = new Set();
  const updates = [];
  for (const record of records) {
    const index = Number(record?.index) - 1;
    const song = songs[index];
    const date = yearOnly ? record?.year : record?.release_date;
    const validDate = date === null || (typeof date === 'string' && (yearOnly
      ? /^\d{4}$/.test(date)
      : /^(0[1-9]|1[0-2])\/\d{4}$/.test(date)));
    if (!Number.isInteger(index) || !song || seen.has(index) ||
        record?.title !== song.title || record?.artist !== song.artist || !validDate) {
      say(`Import stopped: each record must have a matching index, title, artist, and ${yearOnly ? 'four-digit year' : 'MM/YYYY release date'} (or null). No songs were changed.`);
      return;
    }
    seen.add(index);
    if (date !== null) updates.push({ song, date });
  }

  updates.forEach(({ song, date }) => {
    song.releaseDate = date;
    song.dateEdited = true;
  });
  renderSongList();
  const dateLabel = yearOnly ? 'release year' : 'release date';
  say(`Imported ${updates.length} ${dateLabel}${updates.length === 1 ? '' : 's'}; ${records.length - updates.length} ${records.length - updates.length === 1 ? 'song was' : 'songs were'} left unchanged.`);
}

function renderYearDistribution() {
  const distribution = $('year-distribution');
  const counts = new Map();
  const allYears = new Set();
  songs.forEach(song => allYears.add(releaseYear(song.releaseDate) || 'Unknown'));
  songs.filter(song => song.selected).forEach(song => {
    const year = releaseYear(song.releaseDate) || 'Unknown';
    counts.set(year, (counts.get(year) || 0) + 1);
  });
  const years = [...allYears].filter(year => year !== 'Unknown').sort((a, b) => Number(b) - Number(a));
  if (allYears.has('Unknown')) years.push('Unknown');

  const chartYears = years.filter(year => counts.has(year));
  const maxCount = Math.max(1, ...chartYears.map(year => counts.get(year)));
  const chart = chartYears.map(year => {
    const row = document.createElement('div');
    row.className = 'year-chart-row';
    row.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.textContent = year;

    const track = document.createElement('span');
    track.className = 'year-chart-track';
    const bar = document.createElement('span');
    bar.className = 'year-chart-bar';
    bar.style.width = `${counts.get(year) / maxCount * 100}%`;
    track.append(bar);

    const count = document.createElement('span');
    count.className = 'year-chart-count';
    count.textContent = String(counts.get(year));
    row.append(label, track, count);
    return row;
  });
  const yearChart = $('year-chart');
  yearChart.replaceChildren(...chart);
  yearChart.setAttribute('aria-label', chartYears.length
    ? `Distribution of selected songs by release year: ${chartYears.map(year => `${year}: ${counts.get(year)}`).join(', ')}`
    : 'No selected songs to show in the release year distribution.');

  const makeFilter = (year, label, count) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'year-filter';
    button.textContent = `${label} ${count}`;
    button.setAttribute('aria-pressed', String(selectedYearFilter === year));
    button.addEventListener('click', () => {
      selectedYearFilter = year;
      renderYearDistribution();
      renderSongRows();
    });
    return button;
  };
  distribution.replaceChildren(
    makeFilter(null, 'All years', songs.filter(song => song.selected).length),
    ...years.map(year => makeFilter(year, year, counts.get(year) || 0))
  );
}

function visibleSongs() {
  const search = $('song-search').value.trim().toLocaleLowerCase();
  return songs.map((song, index) => ({ song, index }))
    .filter(({ song }) => {
      const year = releaseYear(song.releaseDate) || 'Unknown';
      const matchesYear = selectedYearFilter === null || year === selectedYearFilter;
      const matchesSearch = !search ||
        `${song.title} ${song.artist}`.toLocaleLowerCase().includes(search);
      return matchesYear && matchesSearch;
    });
}

function updateVisibleSelectionButton(visible) {
  const button = $('toggle-visible-selection');
  const allSelected = visible.length > 0 && visible.every(({ song }) => song.selected);
  button.textContent = allSelected ? 'Deselect all' : 'Select all';
  button.setAttribute('aria-label', `${allSelected ? 'Deselect' : 'Select'} all visible songs`);
  button.disabled = visible.length === 0;
}

function renderSongRows() {
  const visible = visibleSongs();
  const rows = visible.map(({ song, index }) => {
    const row = document.createElement('article');
    row.className = 'song-row';

    const selected = document.createElement('input');
    selected.type = 'checkbox';
    selected.checked = song.selected;
    selected.setAttribute('aria-label', `Include ${song.title}`);
    selected.addEventListener('change', () => {
      song.selected = selected.checked;
      renderYearDistribution();
      updateVisibleSelectionButton(visibleSongs());
    });

    const details = document.createElement('div');
    details.className = 'song-fields';

    const title = document.createElement('input');
    title.type = 'text';
    title.value = song.title;
    title.setAttribute('aria-label', `Song ${index + 1} name`);
    title.addEventListener('input', () => { song.title = title.value; });

    const artist = document.createElement('input');
    artist.type = 'text';
    artist.value = song.artist;
    artist.setAttribute('aria-label', `Song ${index + 1} artist`);
    artist.addEventListener('input', () => {
      song.artist = artist.value;
      song.primaryArtist = artist.value.split(',')[0].trim();
    });

    const date = document.createElement('input');
    date.className = 'song-date';
    date.type = 'text';
    date.value = song.releaseDate;
    date.placeholder = 'YYYY or MM/YYYY';
    date.setAttribute('aria-label', `Song ${index + 1} release date`);
    date.dataset.songIndex = String(index);
    date.addEventListener('input', () => {
      song.dateEdited = true;
      song.releaseDate = date.value.trim();
    });
    date.addEventListener('change', () => {
      renderYearDistribution();
      renderSongRows();
    });

    details.append(title, artist, date);
    row.append(selected, details);
    return row;
  });
  $('song-rows').replaceChildren(...rows);
  updateVisibleSelectionButton(visible);
}

function renderSongList() {
  renderYearDistribution();
  renderSongRows();
}

function musicBrainzCacheKey(song) {
  return `chrono:musicbrainz:${encodeURIComponent(`${song.isrc}|${song.title}|${song.primaryArtist}`.toLocaleLowerCase())}`;
}

function cachedMusicBrainzDate(song) {
  try {
    return localStorage.getItem(musicBrainzCacheKey(song));
  } catch {
    return null;
  }
}

function cacheMusicBrainzDate(song, date) {
  try {
    localStorage.setItem(musicBrainzCacheKey(song), date || '');
  } catch {}
}

function normalizeText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase().replace(/[^a-z0-9]/g, '');
}

async function findMusicBrainzDate(song) {
  const query = song.isrc
    ? `isrc:${song.isrc}`
    : `recording:"${song.title.replace(/([\\"])/g, '\\$1')}" AND artist:"${song.primaryArtist.replace(/([\\"])/g, '\\$1')}"`;
  const url = new URL('https://musicbrainz.org/ws/2/recording/');
  url.search = new URLSearchParams({ query, fmt: 'json', limit: '25' });
  const response = await fetch(url);
  if (!response.ok) return null;
  const data = await response.json();
  const title = normalizeText(song.title);
  const artist = normalizeText(song.primaryArtist);
  const dates = (data.recordings || []).filter(recording => {
    const credit = (recording['artist-credit'] || [])
      .map(item => normalizeText(item.name || item.artist?.name || ''));
    const disambiguation = normalizeText(recording.disambiguation);
    return normalizeText(recording.title) === title &&
      credit.includes(artist) &&
      !/(live|demo|cover|karaoke|instrumental|remix)/.test(disambiguation) &&
      /^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(recording['first-release-date'] || '');
  });
  return dates.map(recording => recording['first-release-date']).sort()[0] || '';
}

async function enrichOriginalReleaseDates() {
  let updated = 0;
  let checked = 0;
  let unavailable = 0;
  for (const [index, song] of songs.entries()) {
    if (!song.primaryArtist || !song.title) continue;
    const originalDate = song.releaseDate;
    let date = cachedMusicBrainzDate(song);
    if (date === null) {
      const wait = Math.max(0, 1100 - (Date.now() - musicBrainzLastRequest));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      musicBrainzLastRequest = Date.now();
      try {
        date = await findMusicBrainzDate(song);
      } catch {
        date = null;
      }
      if (date !== null) cacheMusicBrainzDate(song, date);
    }
    if (date === null) unavailable += 1;
    checked += 1;
    if (date && !song.dateEdited && song.releaseDate === originalDate) {
      song.releaseDate = formatReleaseDate(date);
      updated += 1;
      const dateInput = $('song-rows').querySelector(`[data-song-index="${index}"]`);
      if (dateInput) dateInput.value = song.releaseDate;
      renderYearDistribution();
      if (!$('song-rows').contains(document.activeElement)) renderSongRows();
    }
    if (checked % 5 === 0 || index === songs.length - 1) {
      say(`Checking original release dates… ${checked}/${songs.length}`);
    }
  }
  if (updated && unavailable) {
    say(`Updated ${updated} original release ${updated === 1 ? 'date' : 'dates'} with MusicBrainz metadata; ${unavailable} lookup${unavailable === 1 ? '' : 's'} unavailable.`);
  } else if (updated) {
    say(`Updated ${updated} original release ${updated === 1 ? 'date' : 'dates'} with MusicBrainz metadata.`);
  } else if (unavailable) {
    say(`MusicBrainz was unavailable for ${unavailable} lookup${unavailable === 1 ? '' : 's'}; Spotify album dates remain as fallback.`);
  } else {
    say('No exact MusicBrainz matches found; Spotify dates are used as fallback.');
  }
  if (!$('song-rows').contains(document.activeElement)) renderSongRows();
}

function makeQr(song) {
  const qr = document.createElement('div');
  qr.className = 'card-qr';
  const code = qrcode(0, 'M');
  code.addData(song.url);
  code.make();
  qr.innerHTML = code.createSvgTag({ scalable: true, margin: 0 });
  return qr;
}

function makeWordmark() {
  const wordmark = document.createElement('div');
  wordmark.className = 'card-wordmark';
  wordmark.textContent = 'CHRONO';
  return wordmark;
}

function makeQrCard(song, className = '') {
  const card = document.createElement('article');
  card.className = `card ${className}`.trim();
  card.dataset.songColor = String(songs.indexOf(song) % 5);
  card.append(makeWordmark(), makeQr(song));
  return card;
}

function makeCard(song) {
  const card = document.createElement('article');
  card.className = 'card';
  card.dataset.songColor = String(songs.indexOf(song) % 5);

  const wordmark = makeWordmark();

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = song.title;

  const middle = document.createElement('div');
  middle.className = 'card-middle';

  const artist = document.createElement('div');
  artist.className = 'card-artist';
  artist.textContent = singleArtist ? song.primaryArtist : song.artist;
  middle.append(title, artist);

  const year = document.createElement('div');
  year.className = 'card-year';
  year.textContent = yearOnly ? releaseYear(song.releaseDate) : song.releaseDate;

  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const divider = document.createElement('div');
  divider.className = 'card-divider';
  divider.setAttribute('aria-hidden', 'true');

  footer.append(divider, year);
  card.append(wordmark, middle, footer);
  return card;
}

function render(allSongs) {
  songs = allSongs
    .filter(song => song?.type === 'track' && !song.is_local && song.external_urls?.spotify)
    .map(song => {
      const artists = (song.artists || []).map(item => item.name).filter(Boolean);
      return {
        url: song.external_urls.spotify,
        title: song.name || '',
        artist: artists.join(', '),
        primaryArtist: artists[0] || '',
        isrc: song.external_ids?.isrc || '',
        releaseDate: formatReleaseDate(song.album?.release_date),
        dateEdited: false,
        selected: true
      };
    });
  if (!songs.length) {
    $('generate').disabled = false;
    say('No playable tracks found.');
    return;
  }
  showSongList();
  say('Checking original release dates…');
  enrichOriginalReleaseDates();
}

function showSongList() {
  selectedYearFilter = null;
  renderSongList();
  form.hidden = true;
  $('generate').disabled = false;
  $('download').disabled = false;
  status.hidden = false;
  $('song-list').hidden = false;
  document.querySelector('main').dataset.view = 'list';
}

async function loadOfflineSongs() {
  try {
    const response = await fetch('../debug/songs.json');
    if (!response.ok) throw new Error(`Could not load local sample data (${response.status}).`);
    const data = await response.json();
    if (!Array.isArray(data) || data.some(song =>
      !Number.isInteger(song.index) ||
      typeof song.title !== 'string' ||
      typeof song.artist !== 'string' ||
      typeof song.current_release_date !== 'string')) {
      throw new Error('Local sample data has an invalid format.');
    }
    songs = data.map(song => ({
      url: '',
      title: song.title,
      artist: song.artist,
      primaryArtist: song.artist.split(',')[0].trim(),
      isrc: '',
      releaseDate: song.current_release_date,
      dateEdited: false,
      selected: true
    }));
    if (!songs.length) throw new Error('Local sample data contains no songs.');
    showSongList();
    say('Offline sample data loaded. Spotify and MusicBrainz lookups are disabled.');
  } catch (error) {
    console.error(error);
    say(`Error: ${error.message}`);
  }
}

function printLayout() {
  const margin = cardSpacing ? 3 : 0;
  const gap = cardSpacing ? 16 * 25.4 / 96 + 2 : 0;
  const cardSize = (210 - 2 * margin - 3 * gap) / 4;
  const rowsPerPage = Math.floor((297 - 2 * margin + gap) / (cardSize + gap));
  const cardsPerRow = 4;
  const slotsPerPage = rowsPerPage * cardsPerRow;
  const songsPerPage = offline || duplex ? slotsPerPage : rowsPerPage * 2;
  return { margin, gap, cardSize, rowsPerPage, cardsPerRow, slotsPerPage, songsPerPage };
}

function isAppleMobileDevice() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function wrapPdfText(context, text, maxWidth, maxLines) {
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

function drawPdfCard(context, song, x, y, size, palette, yearOnly) {
  const scale = 150 / 96;
  const inset = 16 * scale;
  const padding = 20 * scale;
  const colors = palette.color
    ? palette.cards[songs.indexOf(song) % palette.cards.length]
    : { background: palette.printBackground, border: palette.printForeground, foreground: palette.printForeground };
  const borderWidth = 0.2 * 150 / 25.4;
  context.fillStyle = colors.background;
  context.fillRect(x, y, size, size);
  context.strokeStyle = colors.border;
  context.lineWidth = borderWidth;
  context.strokeRect(x + borderWidth / 2, y + borderWidth / 2, size - borderWidth, size - borderWidth);

  const centerX = x + size / 2;
  const contentWidth = size - 2 * inset;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = colors.foreground;
  context.globalAlpha = 0.55;
  context.font = `${9 * scale}px ${palette.font}`;
  context.fillText('CHRONO', centerX, y + padding + 9 * scale / 2);
  context.globalAlpha = 1;

  const titleFont = `${700} ${11 * 4 / 3 * scale}px ${palette.font}`;
  const artistFont = `${10 * 4 / 3 * scale}px ${palette.font}`;
  const titleLine = 11 * 4 / 3 * scale * 1.2;
  const artistLine = 10 * 4 / 3 * scale * 1.2;
  const footerGap = 10 * scale;
  const dateFontSize = 22 * 4 / 3 * scale;
  const footerHeight = 6 * scale + footerGap + dateFontSize;
  const footerTop = y + size - padding - footerHeight;
  context.font = titleFont;
  const titleLines = wrapPdfText(context, song.title, contentWidth, 2);
  context.font = artistFont;
  const artist = singleArtist ? song.primaryArtist : song.artist;
  const artistLines = wrapPdfText(context, artist, contentWidth, 2);

  const middleHeight = titleLines.length * titleLine + 8 * scale + artistLines.length * artistLine;
  let middleY = (y + padding + 9 * scale + footerTop) / 2 - middleHeight / 2;
  context.fillStyle = colors.foreground;
  context.font = titleFont;
  titleLines.forEach((text, index) => context.fillText(text, centerX, middleY + titleLine * (index + 0.5)));
  middleY += titleLines.length * titleLine + 8 * scale;
  context.globalAlpha = palette.color ? 0.72 : 1;
  context.fillStyle = palette.color ? colors.foreground : '#444444';
  context.font = artistFont;
  artistLines.forEach((text, index) => context.fillText(text, centerX, middleY + artistLine * (index + 0.5)));
  context.globalAlpha = 1;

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

  const releaseDate = yearOnly ? releaseYear(song.releaseDate) : song.releaseDate;
  context.fillStyle = colors.foreground;
  context.font = `700 ${dateFontSize}px ${palette.font}`;
  context.fillText(releaseDate, centerX, footerTop + 6 * scale + footerGap + dateFontSize / 2);
}

function drawPdfQrCard(context, song, x, y, size, palette) {
  const printBackground = palette.color ? '#ffffff' : palette.printBackground;
  const foreground = palette.color ? palette.cards[songs.indexOf(song) % palette.cards.length].foreground : palette.printForeground;
  const borderWidth = 0.2 * 150 / 25.4;
  context.fillStyle = printBackground;
  context.fillRect(x, y, size, size);
  context.strokeStyle = foreground;
  context.lineWidth = borderWidth;
  context.strokeRect(x + borderWidth / 2, y + borderWidth / 2, size - borderWidth, size - borderWidth);

  const scale = 150 / 96;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = foreground;
  context.globalAlpha = 0.55;
  context.font = `${9 * scale}px ${palette.font}`;
  context.fillText('CHRONO', x + size / 2, y + 20 * scale + 9 * scale / 2);
  context.globalAlpha = 1;

  const code = qrcode(0, 'M');
  code.addData(song.url);
  code.make();
  const modules = code.getModuleCount();
  const qrSize = size * 0.43;
  const qrX = x + (size - qrSize) / 2;
  const qrY = y + (size - qrSize) / 2;
  const moduleSize = qrSize / modules;
  context.fillStyle = foreground;
  for (let row = 0; row < modules; row += 1) {
    for (let column = 0; column < modules; column += 1) {
      if (code.isDark(row, column)) {
        context.fillRect(qrX + column * moduleSize, qrY + row * moduleSize, moduleSize, moduleSize);
      }
    }
  }
  const frameSize = qrSize * 1.4;
  context.strokeStyle = foreground;
  context.lineWidth = scale;
  context.strokeRect(x + (size - frameSize) / 2, y + (size - frameSize) / 2, frameSize, frameSize);
}

function pdfPalette() {
  const style = getComputedStyle(document.documentElement);
  const value = name => style.getPropertyValue(name).trim();
  return {
    color: document.querySelector('main').dataset.color === 'color',
    font: value('--font-sans'),
    printBackground: value('--print-bg'),
    printForeground: value('--print-fg'),
    cards: [0, 1, 2, 3, 4].map(index => ({
      background: value(`--card-${index}-background`),
      border: value(`--card-${index}-border`),
      foreground: value(`--card-${index}-text`)
    }))
  };
}

async function compressPdfPage(canvas) {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('PDF download is not supported by this browser version. Update Safari and try again.');
  }
  const { width, height } = canvas;
  const rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height).data;
  const rowLength = width * 3;
  const rgb = new Uint8Array((rowLength + 1) * height);
  for (let row = 0; row < height; row += 1) {
    const outputOffset = row * (rowLength + 1);
    const inputOffset = row * width * 4;
    rgb[outputOffset] = 0;
    for (let column = 0; column < width; column += 1) {
      const input = inputOffset + column * 4;
      const output = outputOffset + 1 + column * 3;
      rgb[output] = rgba[input];
      rgb[output + 1] = rgba[input + 1];
      rgb[output + 2] = rgba[input + 2];
    }
  }
  const stream = new Blob([rgb]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function assemblePdf(images, width, height) {
  const pageWidth = (210 * 72 / 25.4).toFixed(3);
  const pageHeight = (297 * 72 / 25.4).toFixed(3);
  const objectCount = 2 + images.length * 3;
  const chunks = [];
  const offsets = [0];
  let length = 0;
  const append = value => {
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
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

async function createCardsPdf(selectedSongs) {
  const layout = printLayout();
  const { margin, gap, cardSize, cardsPerRow, songsPerPage } = layout;
  const width = Math.round(210 * 150 / 25.4);
  const height = Math.round(297 * 150 / 25.4);
  const scale = 150 / 25.4;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  const palette = pdfPalette();
  const images = [];

  for (let start = 0; start < selectedSongs.length; start += songsPerPage) {
    const batch = selectedSongs.slice(start, start + songsPerPage);
    context.fillStyle = palette.printBackground;
    context.fillRect(0, 0, width, height);
    if (offline || duplex) {
      batch.forEach((song, index) => {
        const row = Math.floor(index / cardsPerRow);
        const column = index % cardsPerRow;
        const x = (margin + column * (cardSize + gap)) * scale;
        const y = (margin + row * (cardSize + gap)) * scale;
        drawPdfCard(context, song, x, y, cardSize * scale, palette, yearOnly);
      });
    } else {
      batch.forEach((song, index) => {
        const row = Math.floor(index / 2);
        const pairColumn = (index % 2) * 2;
        const y = (margin + row * (cardSize + gap)) * scale;
        drawPdfCard(context, song, (margin + pairColumn * (cardSize + gap)) * scale, y, cardSize * scale, palette, yearOnly);
        drawPdfQrCard(context, song, (margin + (pairColumn + 1) * (cardSize + gap)) * scale, y, cardSize * scale, palette);
      });
    }
    images.push(await compressPdfPage(canvas));

    if (duplex) {
      context.fillStyle = palette.printBackground;
      context.fillRect(0, 0, width, height);
      for (let rowStart = 0; rowStart < batch.length; rowStart += cardsPerRow) {
        const row = batch.slice(rowStart, rowStart + cardsPerRow);
        for (let column = cardsPerRow - 1; column >= 0; column -= 1) {
          const song = row[column];
          if (!song) continue;
          const rowIndex = Math.floor(rowStart / cardsPerRow);
          const x = (margin + (cardsPerRow - 1 - column) * (cardSize + gap)) * scale;
          const y = (margin + rowIndex * (cardSize + gap)) * scale;
          drawPdfQrCard(context, song, x, y, cardSize * scale, palette);
        }
      }
      images.push(await compressPdfPage(canvas));
    }
  }
  return assemblePdf(images, width, height);
}

async function shareOrDownloadPdf(pdf) {
  const file = new File([pdf], 'chrono-cards.pdf', { type: 'application/pdf' });
  if (navigator.canShare?.({ files: [file] }) && navigator.share) {
    try {
      await navigator.share({ files: [file], title: 'Chrono cards' });
      return;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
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
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function buildPrintPages() {
  const selectedSongs = songs.filter(song => song.selected);
  if (!selectedSongs.length) {
    say('Select at least one song to download.');
    status.hidden = false;
    return false;
  }

  const { margin, gap, cardSize, rowsPerPage, cardsPerRow, songsPerPage } = printLayout();
  const pages = [];
  for (let start = 0; start < selectedSongs.length; start += songsPerPage) {
    const batch = selectedSongs.slice(start, start + songsPerPage);
    const front = document.createElement('section');
    front.className = 'card-page';
    front.setAttribute('aria-label', 'Printable song cards');
    if (offline) {
      batch.forEach(song => front.append(makeCard(song)));
    } else if (duplex) {
      batch.forEach(song => front.append(makeCard(song)));
    } else {
      batch.forEach(song => {
        front.append(makeCard(song), makeQrCard(song, 'qr-only'));
      });
    }
    pages.push(front);

    if (duplex) {
      const back = document.createElement('section');
      back.className = 'card-page back-page';
      back.setAttribute('aria-label', 'QR code backs');
      for (let rowStart = 0; rowStart < batch.length; rowStart += cardsPerRow) {
        const row = batch.slice(rowStart, rowStart + cardsPerRow);
        for (let column = cardsPerRow - 1; column >= 0; column -= 1) {
          const song = row[column];
          if (song) back.append(makeQrCard(song, 'qr-back'));
          else {
            const placeholder = document.createElement('article');
            placeholder.className = 'card card-placeholder';
            placeholder.setAttribute('aria-hidden', 'true');
            back.append(placeholder);
          }
        }
      }
      pages.push(back);
    }
  }

  const cards = $('cards');
  cards.style.setProperty('--print-margin', `${margin}mm`);
  cards.style.setProperty('--grid-gap', cardSpacing ? 'calc(16px + 2mm)' : '0mm');
  cards.style.setProperty('--card-size', `${cardSize}mm`);
  cards.style.setProperty('--rows-per-page', rowsPerPage);
  cards.replaceChildren(...pages);
  $('output').hidden = false;
  return true;
}

async function finishLogin() {
  const params = new URLSearchParams(location.search);
  if (!params.has('code') && !params.has('error')) return false;
  history.replaceState(null, '', REDIRECT);
  if (params.has('error') || params.get('state') !== sessionStorage.state) {
    throw new Error('Spotify sign-in was cancelled or could not be verified.');
  }
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.get('code'),
      redirect_uri: REDIRECT,
      client_id: CLIENT_ID,
      code_verifier: sessionStorage.verifier
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || 'Spotify sign-in failed.');
  sessionStorage.token = data.access_token;
  sessionStorage.expires = Date.now() + data.expires_in * 1000;
  sessionStorage.removeItem('verifier');
  sessionStorage.removeItem('state');
  const savedUrl = sessionStorage.playlistUrl;
  if (savedUrl) {
    $('playlist-url').value = savedUrl;
    await create();
  }
  return true;
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (offline) return;
  create().catch(error => {
    $('generate').disabled = false;
    say(error.message);
  });
});
$('color-mode').addEventListener('click', event => {
  monochrome = !monochrome;
  event.currentTarget.setAttribute('aria-pressed', String(monochrome));
  document.querySelector('main').dataset.color = monochrome ? 'monochrome' : 'color';
});
$('duplex-mode').addEventListener('click', event => {
  duplex = !duplex;
  event.currentTarget.setAttribute('aria-pressed', String(duplex));
});
$('artist-mode').addEventListener('click', event => {
  singleArtist = !singleArtist;
  event.currentTarget.setAttribute('aria-pressed', String(singleArtist));
});
$('spacing-mode').addEventListener('click', event => {
  cardSpacing = !cardSpacing;
  event.currentTarget.setAttribute('aria-pressed', String(cardSpacing));
});
$('year-only-mode').addEventListener('click', event => {
  yearOnly = !yearOnly;
  event.currentTarget.setAttribute('aria-pressed', String(yearOnly));
  event.currentTarget.textContent = yearOnly ? 'Year' : 'Month';
  const label = yearOnly ? 'Show year only on cards' : 'Show month and year on cards';
  event.currentTarget.setAttribute('aria-label', label);
  event.currentTarget.title = label;
});
$('copy-ai-prompt').addEventListener('click', copyAiReleaseDatePrompt);
$('import-ai-years').addEventListener('click', importAiReleaseDates);
$('toggle-visible-selection').addEventListener('click', () => {
  const visible = visibleSongs();
  const shouldSelect = visible.some(({ song }) => !song.selected);
  visible.forEach(({ song }) => { song.selected = shouldSelect; });
  renderSongList();
});
$('download').addEventListener('click', () => {
  if (!isAppleMobileDevice()) {
    if (buildPrintPages()) window.setTimeout(() => window.print(), 0);
    return;
  }
  const selectedSongs = songs.filter(song => song.selected);
  if (!selectedSongs.length) {
    say('Select at least one song to download.');
    status.hidden = false;
    return;
  }
  $('download').disabled = true;
  createCardsPdf(selectedSongs).then(shareOrDownloadPdf).catch(error => {
    if (error.name === 'AbortError') return;
    console.error(error);
    say(`Error: ${error.message}`);
    status.hidden = false;
  }).finally(() => {
    $('download').disabled = false;
  });
});
$('song-search').addEventListener('input', renderSongRows);

(async () => {
  if (offline) {
    await loadOfflineSongs();
    return;
  }
  try {
    const returnedFromLogin = await finishLogin();
    if (!returnedFromLogin && sessionStorage.playlistUrl) {
      $('playlist-url').value = sessionStorage.playlistUrl;
    }
  } catch (error) {
    $('generate').disabled = false;
    say(error.message);
  }
})();
