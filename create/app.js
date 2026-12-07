const CLIENT_ID = '0fdf3004865545cbbe13d06debb4d77c';
const REDIRECT = new URL('.', location.href).href;
const $ = id => document.getElementById(id);
const form = $('playlist-form');
const status = $('status');
const say = text => { status.textContent = text; };
let songs = [];
let monochrome = true;
let duplex = false;
let singleArtist = false;
let cardSpacing = false;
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

function renderSongList() {
  const list = $('song-list');
  const rows = songs.map((song, index) => {
    const row = document.createElement('article');
    row.className = 'song-row';

    const selected = document.createElement('input');
    selected.type = 'checkbox';
    selected.checked = song.selected;
    selected.setAttribute('aria-label', `Include ${song.title}`);
    selected.addEventListener('change', () => { song.selected = selected.checked; });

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

    const date = document.createElement('span');
    date.className = 'song-date';
    date.textContent = song.releaseDate;

    details.append(title, artist, date);
    row.append(selected, details);
    return row;
  });
  list.replaceChildren(...rows);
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

function makeCircuit() {
  const namespace = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(namespace, 'svg');
  svg.classList.add('card-circuit');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('aria-hidden', 'true');

  [
    'M17 50 H11 V37 H6',
    'M83 50 H89 V63 H94',
    'M50 17 V14 H80 V22',
    'M50 83 V86 H20 V94'
  ].forEach(d => {
    const path = document.createElementNS(namespace, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  });

  const ring = document.createElementNS(namespace, 'circle');
  ring.classList.add('card-circuit-ring');
  ring.setAttribute('cx', '50');
  ring.setAttribute('cy', '50');
  ring.setAttribute('r', '33');
  svg.append(ring);

  [[11, 50], [11, 37], [6, 37], [89, 50], [89, 63], [94, 63],
    [50, 14], [80, 14], [80, 22], [50, 86], [20, 86], [20, 94]]
    .forEach(([cx, cy]) => {
      const node = document.createElementNS(namespace, 'circle');
      node.classList.add('card-circuit-node');
      node.setAttribute('cx', String(cx));
      node.setAttribute('cy', String(cy));
      node.setAttribute('r', '1.6');
      svg.append(node);
    });
  return svg;
}

function makeQrCard(song, className = '') {
  const card = document.createElement('article');
  card.className = `card ${className}`.trim();
  card.dataset.songColor = String(songs.indexOf(song) % 5);
  card.append(makeCircuit(), makeWordmark(), makeQr(song));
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

  const artist = document.createElement('div');
  artist.className = 'card-artist';
  artist.textContent = singleArtist ? song.primaryArtist : song.artist;

  const year = document.createElement('div');
  year.className = 'card-year';
  year.textContent = song.releaseDate;

  const divider = document.createElement('div');
  divider.className = 'card-divider';
  divider.setAttribute('aria-hidden', 'true');

  card.append(wordmark, title, artist, divider, year);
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
        releaseDate: formatReleaseDate(song.album?.release_date),
        selected: true
      };
    });
  if (!songs.length) {
    $('generate').disabled = false;
    say('No playable tracks found.');
    return;
  }
  renderSongList();
  form.hidden = true;
  $('generate').disabled = false;
  $('download').disabled = false;
  status.hidden = true;
  $('song-list').hidden = false;
  document.querySelector('main').dataset.view = 'list';
}

function buildPrintPages() {
  const selectedSongs = songs.filter(song => song.selected);
  if (!selectedSongs.length) {
    say('Select at least one song to download.');
    status.hidden = false;
    return false;
  }

  const margin = cardSpacing ? 3 : 0;
  const gap = cardSpacing ? 2 : 0;
  const cardSize = (210 - 2 * margin - 3 * gap) / 4;
  const rowsPerPage = Math.floor((297 - 2 * margin + gap) / (cardSize + gap));
  const cardsPerRow = 4;
  const slotsPerPage = rowsPerPage * cardsPerRow;
  const songsPerPage = duplex ? slotsPerPage : rowsPerPage * 2;
  const pages = [];
  for (let start = 0; start < selectedSongs.length; start += songsPerPage) {
    const batch = selectedSongs.slice(start, start + songsPerPage);
    const front = document.createElement('section');
    front.className = 'card-page';
    front.setAttribute('aria-label', 'Printable song cards');
    if (duplex) {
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
  cards.style.setProperty('--grid-gap', `${gap}mm`);
  cards.style.setProperty('--card-size', `${cardSize}mm`);
  cards.style.setProperty('--rows-per-page', rowsPerPage);
  cards.replaceChildren(...pages);
  $('output').hidden = false;
  status.hidden = true;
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
$('download').addEventListener('click', () => {
  if (buildPrintPages()) window.setTimeout(() => window.print(), 0);
});
$('back').addEventListener('click', () => {
  location.href = '../';
});

(async () => {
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
