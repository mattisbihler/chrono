const CLIENT_ID = '0fdf3004865545cbbe13d06debb4d77c';
const REDIRECT = new URL('.', location.href).href;
const $ = id => document.getElementById(id);
const form = $('playlist-form');
const status = $('status');
const say = text => { status.textContent = text; };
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

function makeCard(song) {
  const card = document.createElement('article');
  card.className = 'card';

  const qr = document.createElement('div');
  qr.className = 'card-qr';
  const code = qrcode(0, 'M');
  code.addData(song.external_urls.spotify);
  code.make();
  qr.innerHTML = code.createSvgTag({ scalable: true, margin: 0 });

  const year = document.createElement('div');
  year.className = 'card-year';
  year.textContent = song.album?.release_date?.slice(0, 4) || '';

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = song.name;

  const artist = document.createElement('div');
  artist.className = 'card-artist';
  artist.textContent = song.artists.map(item => item.name).join(', ');

  card.append(qr, year, title, artist);
  return card;
}

function render(allSongs) {
  const songs = allSongs.filter(song => song?.type === 'track' && !song.is_local && song.external_urls?.spotify);
  if (!songs.length) {
    $('generate').disabled = false;
    say('No playable tracks found.');
    return;
  }
  const pages = [];
  songs.forEach((song, index) => {
    if (index % 12 === 0) {
      const page = document.createElement('section');
      page.className = 'card-page';
      page.setAttribute('aria-label', 'Printable QR cards');
      pages.push(page);
    }
    pages[pages.length - 1].append(makeCard(song));
  });
  $('cards').replaceChildren(...pages);
  form.hidden = true;
  status.hidden = true;
  $('output').hidden = false;
  $('print').hidden = false;
  document.querySelector('main').dataset.view = 'output';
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
$('print').addEventListener('click', () => window.print());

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
