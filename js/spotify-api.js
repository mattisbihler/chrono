// Requests to the Spotify Web API, with the retries that Spotify needs.

import { delay } from './dom.js';
import { SpotifyError } from './spotify-auth.js';

const API_URL = 'https://api.spotify.com/v1';
const RETRY_DELAY_MS = 500;
const DEFAULT_RATE_WAIT_MS = 1000;

// Retry-After is a number of seconds or a date.
function retryAfterMs(response) {
  const header = response.headers.get('Retry-After')?.trim();
  if (!header) return DEFAULT_RATE_WAIT_MS;
  const wait = Number.isFinite(Number(header)) ? Number(header) * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(wait) ? Math.max(0, wait) : DEFAULT_RATE_WAIT_MS;
}

// Spotify answers 403 for different reasons that only the text tells apart: the account is not on the
// allowlist of the Spotify app, the command does not fit the state of the player (such as pausing
// paused music), or Premium or access to a playlist is missing.
async function refusal(response) {
  const text = await response.text().catch(() => '');
  if (/not\s+(be\s+)?registered|developer\.spotify\.com/i.test(text)) return 'unregistered';
  return /restriction violated/i.test(text) ? 'restricted' : 'forbidden';
}

async function responseError(response) {
  const { status } = response;
  const code = status === 403 ? await refusal(response) : status === 404 ? 'notfound' : 'fail';
  return new SpotifyError(code, { status });
}

// auth: from spotify-auth.js. Returns request(path, { method, body }), which resolves to the JSON of a GET
// (null for 204, for example without a player) or null, and throws a SpotifyError with the code
// 'network', 'auth', 'rate', 'unregistered', 'restricted', 'forbidden', 'notfound' or 'fail'.
// maxWaitMs and rateRetries limit how long and how often one request waits after 429.
export function createSpotifyApi(auth, { maxWaitMs = 5000, rateRetries = 1 } = {}) {
  // Until then Spotify wants no requests at all.
  let blockedUntil = 0;

  return async function request(path, { method = 'GET', body } = {}) {
    const retries = { network: 1, server: 1, auth: 1, rate: rateRetries };
    const retry = (kind, error) => {
      if (!retries[kind]) throw error;
      retries[kind] -= 1;
    };
    // The next page of a list is a full URL. The token never goes to another address.
    const url = path.startsWith(API_URL) ? path : API_URL + path;
    let waited = 0;
    let rejectedToken = null;

    for (;;) {
      const wait = blockedUntil - Date.now();
      if (wait > 0) {
        if (waited + wait > maxWaitMs) throw new SpotifyError('rate', { status: 429 });
        waited += wait;
        await delay(wait);
      }
      const token = await auth.getToken(rejectedToken);
      let response;
      try {
        response = await fetch(url, {
          method,
          headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
          body: body && JSON.stringify(body)
        });
      } catch {
        retry('network', new SpotifyError('network'));
        await delay(RETRY_DELAY_MS);
        continue;
      }
      const { status } = response;
      if (status === 429) {
        blockedUntil = Date.now() + retryAfterMs(response);
        retry('rate', new SpotifyError('rate', { status }));
      } else if (status === 401) {
        retry('auth', new SpotifyError('auth', { status }));
        rejectedToken = token;
      } else if (status >= 500) {
        retry('server', new SpotifyError('fail', { status }));
        await delay(RETRY_DELAY_MS);
      } else if (!response.ok) {
        throw await responseError(response);
      } else if (method !== 'GET' || status === 204) {
        return null; // answers to commands are empty or not JSON
      } else {
        return response.json().catch(() => { throw new SpotifyError('fail', { status }); });
      }
    }
  };
}
