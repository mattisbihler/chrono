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
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const REAL_ROOT = await realpath(ROOT);
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || 'localhost';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.sql': 'text/plain; charset=utf-8'
};
const TEXT = TYPES['.txt'];
const HTML = TYPES['.html'];

const SUPABASE_CDN_TAG = '<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>';
const MOCK_TAG = '<script src="/dev/mocks.js"></script>';

// Text replacements per served file. Keep the left-hand strings in sync with the app code:
// a missing one prints a warning when the file is served.
function rewrites(origin) {
  const spotifySignIn = ['https://accounts.spotify.com/authorize?', '/dev/authorize?'];
  const clientId = ['YOUR_SPOTIFY_CLIENT_ID', 'mock-client-id'];
  return {
    'js/supabase.js': [
      ['YOUR_SUPABASE_URL', 'https://mock.supabase.local'],
      ['YOUR_SUPABASE_PUBLISHABLE_KEY', 'mock-publishable-key']
    ],
    'create/app.js': [
      clientId,
      ['https://<YOUR-HOSTNAME>/chrono/play/?id=', `${origin}/play/?id=`],
      spotifySignIn,
      ['https://open.spotify.com/embed/iframe-api/v1', '/dev/spotify-iframe-api.js']
    ],
    'play/app.js': [clientId, spotifySignIn]
  };
}

function replaceAll(text, pairs, file) {
  for (const [from, to] of pairs) {
    if (!text.includes(from)) console.warn(`[dev] ${file}: "${from}" not found, mock rewrite skipped`);
    text = text.replaceAll(from, to);
  }
  return text;
}

function transform(path, text, origin) {
  if (path.endsWith('.html')) {
    text = text.replace(SUPABASE_CDN_TAG, '');
    return text.includes('<head>')
      ? text.replace('<head>', `<head>\n  ${MOCK_TAG}`)
      : MOCK_TAG + text;
  }
  const pairs = rewrites(origin)[path];
  return pairs ? replaceAll(text, pairs, path) : text;
}

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

// Fake Spotify consent screen. Agree or Cancel goes back to the app's redirect URI.
function authorizePage(url, origin) {
  const state = url.searchParams.get('state') || '';
  let target;
  try {
    target = new URL(url.searchParams.get('redirect_uri') || '');
  } catch {
    return { status: 400, body: 'Invalid redirect_uri' };
  }
  if (target.origin !== origin) return { status: 400, body: 'redirect_uri must be on this server' };
  const withQuery = query => {
    const result = new URL(target);
    result.search = new URLSearchParams({ ...query, state });
    return result.href;
  };
  const approve = withQuery({ code: `mock-code-${Date.now()}` });
  const cancel = withQuery({ error: 'access_denied' });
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
  <a id="mock-approve" href="${escapeHtml(approve)}">Agree</a>
  <a id="mock-cancel" class="cancel" href="${escapeHtml(cancel)}">Cancel</a>
</main></body></html>`;
  return { status: 200, body, type: HTML };
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// True when path is root itself or inside it.
const insideRoot = (path, root = ROOT) => {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

// Maps a URL path to a file in the repository. Rejects paths outside the repository
// (also through symlinks) and hidden files and folders such as .git.
async function resolveFile(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new HttpError(400, 'Bad request');
  }
  if (decoded.includes('\0')) throw new HttpError(400, 'Bad request');
  const segments = decoded.split(/[/\\]+/).filter(Boolean);
  if (segments.some(segment => segment.startsWith('.'))) throw new HttpError(403, 'Forbidden');

  let file = join(ROOT, ...segments);
  if (!insideRoot(file)) throw new HttpError(403, 'Forbidden');
  let info = await stat(file).catch(() => null);
  if (info?.isDirectory()) {
    if (!pathname.endsWith('/')) return { redirect: `${pathname}/` };
    file = join(file, 'index.html');
    info = await stat(file).catch(() => null);
  }
  if (!info?.isFile()) throw new HttpError(404, 'Not found');
  if (!insideRoot(await realpath(file), REAL_ROOT)) throw new HttpError(403, 'Forbidden');
  return { file, path: relative(ROOT, file).split(sep).join('/') };
}

const server = createServer(async (request, response) => {
  const origin = `http://${request.headers.host || `${HOST}:${PORT}`}`;
  const send = (status, body, type = TEXT, headers = {}) => {
    response.writeHead(status, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    });
    response.end(body);
  };
  try {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return send(405, 'Method not allowed', TEXT, { Allow: 'GET, HEAD' });
    }
    const url = new URL(request.url, origin);
    if (url.pathname === '/dev/authorize') {
      const page = authorizePage(url, origin);
      return send(page.status, page.body, page.type);
    }

    const resolved = await resolveFile(url.pathname);
    if (resolved.redirect) return send(301, '', TEXT, { Location: resolved.redirect + url.search });

    const type = TYPES[extname(resolved.file).toLowerCase()] || 'application/octet-stream';
    let body = await readFile(resolved.file);
    if (type.startsWith('text/')) body = transform(resolved.path, body.toString('utf8'), origin);
    send(200, body, type);
  } catch (error) {
    if (error instanceof HttpError) return send(error.status, error.message);
    console.error(error);
    if (!response.headersSent) send(500, 'Server error');
    else response.end();
  }
});

server.on('error', error => {
  console.error(error.code === 'EADDRINUSE'
    ? `Port ${PORT} is already in use. Set PORT to use another port, e.g. PORT=3000 node dev/server.mjs`
    : error);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Chrono with mocks: http://${HOST}:${PORT}/`);
  console.log('Error cases: add ?mock=401|authfail|403|429|500|nodevices|nomatch|mberror|dberror|oldschema|unknowncard|nocamera|slow' +
    ' (comma-separated), ?mock=ok to clear, ?mock=reset to wipe local data. See docs/mock.md.');
});
