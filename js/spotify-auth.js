// Spotify sign-in: Authorization Code with PKCE, without a client secret. Never log the tokens.

import { localStore } from './storage.js';

const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const CLIENT_ID_OVERRIDE_KEY = 'chrono.spotifyClientId'; // set by hand, for all pages
const CLIENT_ID_USED_KEY = 'chrono.spotifyClientIdUsed';
const REDIRECT_TIMEOUT_MS = 5000;
const EXPIRY_MARGIN_MS = 60_000;

// code of sign-in problems: 'storage', 'cancelled', 'unverified', 'auth' (sign in again), 'network',
// 'fail', 'invalid' (unusable answer). spotify-api.js adds more. description: Spotify's own words, if any.
export class SpotifyError extends Error {
  constructor(code, { status = null, description = '' } = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.description = description;
  }
}

const base64Url = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = size => base64Url(crypto.getRandomValues(new Uint8Array(size)));

// store: where the page keeps its tokens (storage.js). keys: { access, expires, refresh, scope }, the names in
// that store; without `refresh`, the user signs in again when the token expires. With `scope`, the user
// signs in again when the page needs other permissions than those of the last sign-in.
export function createAuth({ clientId: defaultClientId, authorizeUrl, redirectUri, scope, store, keys }) {
  const clientId = localStore.get(CLIENT_ID_OVERRIDE_KEY)?.trim() || defaultClientId;
  const secretKeys = [keys.access, keys.expires, keys.refresh, keys.scope, 'verifier', 'state'].filter(Boolean);
  let redirecting = false;
  let refreshRequest = null;

  // Back from Spotify without signing in, on the page as it was left: the next click must work at once.
  globalThis.addEventListener?.('pageshow', event => {
    if (event.persisted) redirecting = false;
  });

  // Not while a redirect runs: the page would lose what it needs to verify the return.
  const forget = () => {
    if (!redirecting) secretKeys.forEach(key => store.remove(key));
  };

  // Tokens of another client ID are useless.
  const usedClientId = store.get(CLIENT_ID_USED_KEY) || defaultClientId;
  if (usedClientId !== clientId) forget();
  store.set(CLIENT_ID_USED_KEY, clientId);
  // Only the tokens: on the way back from a sign-in, the page still needs what verifies it.
  if (keys.scope && store.get(keys.refresh) && store.get(keys.scope) !== scope) {
    [keys.access, keys.expires, keys.refresh, keys.scope].forEach(key => store.remove(key));
  }

  const hasValidToken = () => Boolean(store.get(keys.access)) && Number(store.get(keys.expires)) > Date.now();
  const isSignedIn = () => (keys.refresh ? Boolean(store.get(keys.refresh)) : hasValidToken());

  // Goes to Spotify. pending: values to find in the store after the return, falsy ones are removed.
  // chooseAccount: without it, Spotify signs the same account in again without asking.
  async function login({ pending = {}, chooseAccount = false } = {}) {
    if (redirecting) return;
    redirecting = true;
    // The navigation may never happen, for example when the user stops it.
    setTimeout(() => { redirecting = false; }, REDIRECT_TIMEOUT_MS);
    try {
      const verifier = randomString(48);
      const state = randomString(24);
      const saved = Object.entries({ ...pending, verifier, state })
        .map(([key, value]) => (value ? store.set(key, value) : store.remove(key) || true));
      // Without storage the page could not verify the return.
      if (saved.includes(false)) throw new SpotifyError('storage');
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
      location.href = authorizeUrl + new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        code_challenge_method: 'S256',
        code_challenge: base64Url(hash),
        scope,
        state,
        ...(chooseAccount ? { show_dialog: 'true' } : {})
      });
    } catch (error) {
      redirecting = false;
      throw error;
    }
  }

  async function requestTokens(params) {
    let response;
    try {
      response = await fetch(TOKEN_URL, {
        method: 'POST',
        body: new URLSearchParams({ client_id: clientId, ...params })
      });
    } catch {
      throw new SpotifyError('network');
    }
    const { status } = response;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const code = status === 400 || status === 401 ? 'auth' : status === 429 || status >= 500 ? 'network' : 'fail';
      throw new SpotifyError(code, { status, description: data?.error_description });
    }
    if (typeof data?.access_token !== 'string') throw new SpotifyError('invalid', { status });
    store.set(keys.access, data.access_token);
    if (keys.refresh && data.refresh_token) store.set(keys.refresh, data.refresh_token);
    store.set(keys.expires, Date.now() + (Number(data.expires_in) || 3600) * 1000 - EXPIRY_MARGIN_MS);
  }

  // Handles the return from Spotify. Resolves to false when the URL parameters are not from a sign-in.
  async function finishLogin(params) {
    if (!params.has('code') && !params.has('error')) return false;
    const verifier = store.get('verifier');
    const state = store.get('state');
    store.remove('verifier');
    store.remove('state');
    // At once, so a reload does not use the code again.
    history.replaceState(null, '', redirectUri);
    if (!state || params.get('state') !== state) throw new SpotifyError('unverified');
    if (!params.get('code')) throw new SpotifyError('cancelled');
    await requestTokens({
      grant_type: 'authorization_code', code: params.get('code'), redirect_uri: redirectUri, code_verifier: verifier
    });
    if (keys.scope) store.set(keys.scope, scope);
    return true;
  }

  async function refreshTokens() {
    const sent = keys.refresh && store.get(keys.refresh);
    if (!sent) throw new SpotifyError('auth');
    const request = token => requestTokens({ grant_type: 'refresh_token', refresh_token: token });
    try {
      await request(sent);
    } catch (error) {
      // Spotify replaces refresh tokens: another tab may have used this one and stored its successor.
      const newer = store.get(keys.refresh);
      if (error.code !== 'auth' || !newer || newer === sent) throw error;
      if (!hasValidToken()) await request(newer);
    }
  }

  // A valid access token, refreshed if necessary. Concurrent callers share one request.
  // rejected: a token Spotify just refused; it is not returned again.
  async function getToken(rejected = null) {
    if (!hasValidToken() || store.get(keys.access) === rejected) {
      refreshRequest ??= refreshTokens().finally(() => { refreshRequest = null; });
      await refreshRequest;
    }
    return store.get(keys.access);
  }

  return { login, finishLogin, isSignedIn, getToken, forget };
}
