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
let previewVisible = false;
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

function makeCard(song, showQr) {
  const card = document.createElement('article');
  card.className = 'card';
  if (showQr) card.append(makeQr(song));

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = song.title;

  const artist = document.createElement('div');
  artist.className = 'card-artist';
  artist.textContent = singleArtist ? song.primaryArtist : song.artist;

  const year = document.createElement('div');
  year.className = 'card-year';
  year.textContent = song.releaseDate;

  card.append(title, artist, year);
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

function buildPreview() {
  const selectedSongs = songs.filter(song => song.selected);
  if (!selectedSongs.length) {
    say('Select at least one song to download.');
    status.hidden = false;
    return false;
  }

  const pages = [];
  for (let start = 0; start < selectedSongs.length; start += 12) {
    const batch = selectedSongs.slice(start, start + 12);
    const front = document.createElement('section');
    front.className = 'card-page';
    front.setAttribute('aria-label', 'Printable song cards');
    batch.forEach(song => front.append(makeCard(song, !duplex)));
    pages.push(front);

    if (duplex) {
      const back = document.createElement('section');
      back.className = 'card-page back-page';
      back.setAttribute('aria-label', 'QR code backs');
      batch.forEach(song => {
        const card = document.createElement('article');
        card.className = 'card qr-back';
        card.append(makeQr(song));
        back.append(card);
      });
      pages.push(back);
    }
  }

  $('cards').replaceChildren(...pages);
  $('song-list').hidden = true;
  $('output').hidden = false;
  status.hidden = true;
  previewVisible = true;
  document.querySelector('main').dataset.view = 'preview';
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
$('download').addEventListener('click', () => {
  if (buildPreview()) window.setTimeout(() => window.print(), 0);
});
$('back').addEventListener('click', () => {
  if (previewVisible) {
    previewVisible = false;
    $('output').hidden = true;
    $('song-list').hidden = false;
    document.querySelector('main').dataset.view = 'list';
    return;
  }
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
