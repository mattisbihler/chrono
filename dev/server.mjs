// Local development server with mocked Spotify, Supabase and MusicBrainz.
//
//   node dev/server.mjs            -> http://localhost:8080/
//   PORT=3000 node dev/server.mjs
//
// Serves the repository as it is and rewrites a few things on the fly, so the
// files on disk (and the deployed site) never contain mock code:
//   - every HTML page loads dev/mocks.js first, instead of the Supabase CDN script
//   - js/supabase.js and both app.js files get local placeholder values
//   - Spotify sign-in redirects go to /dev/authorize instead of accounts.spotify.com
//   - the Spotify iFrame API is replaced with dev/spotify-iframe-api.js
// Plain Node.js, no dependencies. The dev/ folder is not deployed.

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || 'localhost';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8'
};

const SUPABASE_CDN_TAG = '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>';

function replaceAll(text, pairs, file) {
  for (const [from, to] of pairs) {
    if (!text.includes(from)) console.warn(`[dev] ${file}: "${from}" not found, mock rewrite skipped`);
    text = text.replaceAll(from, to);
  }
  return text;
}

function transform(path, text, origin) {
  if (path.endsWith('.html')) {
    const mockTag = '<script src="/dev/mocks.js"></script>';
    text = text.replace(SUPABASE_CDN_TAG, '');
    return text.includes('<head>')
      ? text.replace('<head>', `<head>\n  ${mockTag}`)
      : mockTag + text;
  }
  if (path === 'js/supabase.js') {
    return replaceAll(text, [
      ['YOUR_SUPABASE_URL', 'https://mock.supabase.local'],
      ['YOUR_SUPABASE_PUBLISHABLE_KEY', 'mock-publishable-key']
    ], path);
  }
  if (path === 'create/app.js') {
    return replaceAll(text, [
      ['YOUR_SPOTIFY_CLIENT_ID', 'mock-client-id'],
      ['https://<YOUR-HOSTNAME>/chrono/play/?id=', `${origin}/play/?id=`],
      ['https://accounts.spotify.com/authorize?', '/dev/authorize?'],
      ['https://open.spotify.com/embed/iframe-api/v1', '/dev/spotify-iframe-api.js']
    ], path);
  }
  if (path === 'play/app.js') {
    return replaceAll(text, [
      ['YOUR_SPOTIFY_CLIENT_ID', 'mock-client-id'],
      ['https://accounts.spotify.com/authorize?', '/dev/authorize?']
    ], path);
  }
  return text;
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

// Fake Spotify consent screen. Approve or cancel goes back to the app's redirect URI.
function authorizePage(url, origin) {
  const redirect = url.searchParams.get('redirect_uri') || '';
  const state = url.searchParams.get('state') || '';
  let target;
  try {
    target = new URL(redirect);
  } catch {
    return { status: 400, body: 'Invalid redirect_uri' };
  }
  if (target.origin !== origin) return { status: 400, body: 'redirect_uri must be on this server' };
  const approve = new URL(target);
  approve.search = new URLSearchParams({ code: `mock-code-${Date.now()}`, state });
  const cancel = new URL(target);
  cancel.search = new URLSearchParams({ error: 'access_denied', state });
  const body = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mock Spotify sign-in</title>
<style>
  body { font: 16px system-ui, sans-serif; background: #111; color: #eee; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  main { max-width: 360px; padding: 24px; border: 1px solid #444; }
  a { display: block; text-align: center; padding: 12px; margin-top: 12px; color: #111; background: #1ed760; text-decoration: none; font-weight: 600; }
  a.cancel { background: #333; color: #eee; }
  code { color: #aaa; word-break: break-all; }
</style></head>
<body><main>
  <h1>Mock Spotify sign-in</h1>
  <p>Local mock. No data leaves this machine.</p>
  <p>Scopes: <code>${escapeHtml(url.searchParams.get('scope') || '')}</code></p>
  <a id="mock-approve" href="${escapeHtml(approve.href)}">Agree</a>
  <a id="mock-cancel" class="cancel" href="${escapeHtml(cancel.href)}">Cancel</a>
</main></body></html>`;
  return { status: 200, body, type: TYPES['.html'] };
}

const server = createServer(async (request, response) => {
  const origin = `http://${request.headers.host || `${HOST}:${PORT}`}`;
  const send = (status, body, type = TYPES['.txt'], headers = {}) => {
    response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
    response.end(body);
  };
  try {
    const url = new URL(request.url, origin);
    if (url.pathname === '/dev/authorize') {
      const page = authorizePage(url, origin);
      return send(page.status, page.body, page.type);
    }

    let relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const filePath = normalize(join(ROOT, relative));
    if (!(filePath + sep).startsWith(ROOT) || relative.split('/').some(part => part.startsWith('.'))) {
      return send(403, 'Forbidden');
    }
    let file = filePath;
    let info = await stat(file).catch(() => null);
    if (info?.isDirectory()) {
      if (!url.pathname.endsWith('/')) {
        return send(301, '', TYPES['.txt'], { Location: url.pathname + '/' + url.search });
      }
      file = join(file, 'index.html');
      relative = join(relative, 'index.html');
      info = await stat(file).catch(() => null);
    }
    if (!info?.isFile()) return send(404, 'Not found');

    const relativePath = relative.split(sep).join('/');
    const type = TYPES[extname(file).toLowerCase()] || 'application/octet-stream';
    let body = await readFile(file);
    if (type.startsWith('text/')) body = transform(relativePath, body.toString('utf8'), origin);
    send(200, body, type);
  } catch (error) {
    console.error(error);
    send(500, 'Server error');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Chrono with mocks: http://${HOST}:${PORT}/`);
  console.log('Error cases: add ?mock=401|403|429|500|nodevices|nomatch|dberror|unknowncard|nocamera, ?mock=ok to clear, ?mock=reset to wipe local data.');
});
