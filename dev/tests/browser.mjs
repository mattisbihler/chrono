// Starts dev/server.mjs and headless Chrome, and drives pages over the DevTools protocol. Needs Node.js 22.7 or newer.
// CHRONO_ROOT: copy of the app to test. CHROME_PATH: browser to use. CHRONO_SCREENSHOTS: folder for pictures of failed tests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, suite, test as nodeTest } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(process.env.CHRONO_ROOT || fileURLToPath(new URL('../..', import.meta.url)));
const WAIT_MS = 15_000;
// The only hosts the app may load files from. Everything else is mocked.
const CDN_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com', 'cdnjs.cloudflare.com', 'cdn.jsdelivr.net'];
const CHROME_PATHS = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
export const PLAYLIST_URL = 'https://open.spotify.com/playlist/MockPlaylist01';
const sleep = ms => new Promise(done => setTimeout(done, ms));

// ---------- Server and Chrome ----------

const profile = mkdtempSync(join(tmpdir(), 'chrono-tests-'));
const children = [];
// Starts a program and resolves with the first match in its output.
const start = (command, args, pattern, env = {}) => new Promise((done, fail) => {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let output = '';
  const read = chunk => {
    output += chunk;
    const match = output.match(pattern);
    if (match) done(match[1]);
  };
  [child.stdout, child.stderr].forEach(stream => stream.on('data', read));
  child.on('error', fail);
  child.stopped = new Promise(stopped => child.once('exit', () => stopped(fail(new Error(`${command} stopped: ${output}`)))));
  children.push(child);
});
function stop() {
  children.forEach(child => {
    child.kill('SIGKILL');
    [child.stdout, child.stderr].forEach(stream => stream.destroy()); // Chrome's helpers can keep them open
  });
  return Promise.all(children.map(child => child.stopped));
}
const deleteProfile = () => rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
process.once('exit', () => { stop(); deleteProfile(); });
['SIGINT', 'SIGTERM', 'SIGHUP'].forEach(signal => process.once(signal, () => process.exit(1)));

const port = await new Promise(done => {
  const probe = createServer().listen(0, 'localhost', () => {
    const { port: free } = probe.address();
    probe.close(() => done(free));
  });
});
export const ORIGIN = await start(process.execPath, [join(ROOT, 'dev/server.mjs')], /(http:\/\/localhost:\d+)/, { PORT: port });
const chromePath = CHROME_PATHS.find(path => path && existsSync(path));
if (!chromePath) throw new Error('Google Chrome was not found. Set CHROME_PATH.');
const socket = new WebSocket(await start(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--disable-extensions', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio',
  '--use-mock-keychain', ...(process.env.CI ? ['--no-sandbox'] : [])], /DevTools listening on (ws:\S+)/));
await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail; });

// ---------- DevTools protocol ----------

const pending = new Map();
const listeners = new Set();
socket.onmessage = ({ data }) => {
  const { id, error, result, ...event } = JSON.parse(data);
  if (!id) return listeners.forEach(listener => listener(event));
  const { done, fail, method } = pending.get(id);
  pending.delete(id);
  if (error) fail(new Error(`${method}: ${error.message}`));
  else done(result);
};
let lastId = 0;
const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
  pending.set(++lastId, { done, fail, method });
  socket.send(JSON.stringify({ id: lastId, method, params, sessionId }));
});

// Fonts and libraries are downloaded once and then shared by all tests.
const cdnFiles = new Map();
async function download({ url, headers }) {
  const response = await fetch(url, { headers: { 'User-Agent': headers['User-Agent'] } }).catch(() => fetch(url));
  const responseHeaders = ['content-type', 'access-control-allow-origin'].filter(name => response.headers.has(name))
    .map(name => ({ name, value: response.headers.get(name) }));
  return { responseCode: response.status, responseHeaders, body: Buffer.from(await response.arrayBuffer()).toString('base64') };
}

// ---------- Inside the page: window.testing ----------

function installInPage() {
  // Records every request of the app, including the ones answered by dev/mocks.js.
  const requests = [];
  let currentFetch = window.fetch;
  const record = mocked => (input, init = {}) => {
    requests.push({ time: performance.now(), url: String(input.url || input), body: String(init.body || '') });
    return mocked(input, init);
  };
  Object.defineProperty(window, 'fetch', { get: () => currentFetch, set: mocked => { currentFetch = record(mocked); } });
  // Tests must not touch the clipboard or open the share sheet of this computer.
  let clipboard = '';
  if (navigator.clipboard) navigator.clipboard.writeText = async text => { clipboard = text; };
  Object.defineProperty(Navigator.prototype, 'share', { value: undefined });
  // Newer versions of Chrome ask for permission, like iPhones. Tests of that use ?mock=motionpermission.
  if (window.DeviceOrientationEvent) delete DeviceOrientationEvent.requestPermission;

  const isVisible = element => element.checkVisibility({ visibilityProperty: true }) && element.getBoundingClientRect().width > 0;
  const textOf = node => (node.nodeType === Node.TEXT_NODE ? node.textContent
    : node.nodeType !== Node.ELEMENT_NODE || node.matches('[aria-hidden="true"], select') ? '' : [...node.childNodes].map(textOf).join(''));
  const nameOf = element => (element.getAttribute('aria-label') || [...element.labels || []].map(textOf).join(' ') || textOf(element))
    .replace(/\s+/g, ' ').trim();
  // Finds a CSS selector, or "@Name": a visible control with this accessible name. "@Nam*" also finds longer
  // names, and ".scope @Name" only looks inside other elements.
  const findAll = target => {
    const [, scope, name] = target.match(/^(?:(.*) )?@(.*)$/) || [];
    if (!name) return [...document.querySelectorAll(target)];
    const isNamed = text => (name.endsWith('*') ? text.startsWith(name.slice(0, -1)) : text === name);
    return [...document.querySelectorAll('a, button, input, select, textarea, summary, [role]')]
      .filter(element => (!scope || element.closest(scope)) && isVisible(element) && isNamed(nameOf(element)));
  };
  const find = target => findAll(target).find(isVisible) || null;
  // The middle of a control (or of its label), or null while it is disabled or covered.
  const aim = element => {
    if (!element || element.disabled) return null;
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    for (const box of [element, ...element.labels || []]) {
      const { left, top, width, height } = box.getBoundingClientRect();
      const point = { x: left + width / 2, y: top + height / 2 };
      const hit = document.elementFromPoint(point.x, point.y);
      if (hit && (element.contains(hit) || hit.closest('label')?.control === element)) return point;
    }
    return null;
  };
  window.testing = { requests, clipboard: () => clipboard, isVisible, nameOf, findAll, find, aim };
}

// ---------- Pages ----------

const KEY_CODES = { Delete: 46, ArrowLeft: 37, ArrowRight: 39, f: 70 };

// A page with its own empty storage.
async function newPage({ language = 'en-US', userAgent = '' }) {
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  const { frameTree } = await call('Page.getFrameTree');
  const { userAgent: chromeAgent } = await send('Browser.getVersion');
  const errors = [];
  const allowed = [/favicon\.ico/];
  const downloads = [];

  const handlers = {
    'Runtime.exceptionThrown': ({ exceptionDetails: { exception, text } }) => errors.push(exception?.description || text),
    'Runtime.consoleAPICalled': ({ type, args }) => {
      if (type === 'error') errors.push(args.map(arg => arg.description || arg.value).join(' '));
    },
    'Log.entryAdded': ({ entry }) => { if (entry.level === 'error') errors.push(`${entry.text} ${entry.url}`); },
    'Fetch.requestPaused': async ({ requestId, request }) => {
      const { url } = request;
      const isCdn = CDN_HOSTS.includes(new URL(url).hostname);
      if (!isCdn) errors.push(`Request to an unexpected host: ${url}`);
      else if (!cdnFiles.has(url)) cdnFiles.set(url, download(request));
      const file = isCdn && await cdnFiles.get(url).catch(() => null);
      await call(file ? 'Fetch.fulfillRequest' : 'Fetch.failRequest', { requestId, ...(file || { errorReason: 'Failed' }) }).catch(() => {});
    }
  };
  const onEvent = ({ sessionId: source, method, params }) => {
    if (source === sessionId) handlers[method]?.(params);
    if (method === 'Browser.downloadWillBegin' && params.frameId === frameTree.frame.id) downloads.push(params);
    if (method === 'Browser.downloadProgress' && params.state === 'completed') {
      downloads.filter(({ guid }) => guid === params.guid).forEach(file => { file.path = join(profile, file.guid); });
    }
  };
  listeners.add(onEvent);

  const page = {
    // Console errors that a test causes on purpose.
    allowErrors: pattern => allowed.push(pattern),
    checkErrors: () => assert.deepEqual(errors.filter(error => !allowed.some(pattern => pattern.test(error))), [], 'console errors'),
    viewport: (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }),
    async open(path) {
      await call('Page.navigate', { url: 'about:blank' }); // so that another #hash also loads the page
      await page.leave(() => call('Page.navigate', { url: ORIGIN + path }));
    },
    // Runs a function in every page opened from now on, before the scripts of the app.
    beforeLoad: run => call('Page.addScriptToEvaluateOnNewDocument', { source: `(${run})()` }),
    // Makes files fail to load, as if they no longer existed. No arguments: none any more.
    block: (...urls) => call('Network.setBlockedURLs', { urls }),
    // Gives a file input this text as its file.
    chooseFile: (selector, text) => page.eval((name, content) => {
      const files = new DataTransfer();
      files.items.add(new File([content], 'file.json', { type: 'application/json' }));
      const input = document.querySelector(name);
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }, selector, text),
    reload: () => page.leave(() => call('Page.reload')),
    // Runs an action, or clicks a target, that loads another page, and waits for that page.
    async leave(action) {
      await page.eval(() => { window.isOldPage = true; });
      await (typeof action === 'string' ? page.click(action) : action());
      await page.until(() => !window.isOldPage && location.href !== 'about:blank' && document.readyState === 'complete');
    },
    // Runs a function in the page. Its arguments and its result have to be JSON.
    async eval(run, ...args) {
      const expression = `(${run})(...${JSON.stringify(args)})`;
      const { result, exceptionDetails: problem } = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (problem) throw new Error(`${problem.exception?.description || problem.text}\nin ${run}`);
      return result.value;
    },
    // Repeats a function in the page until its result is truthy, and returns that.
    async until(run, ...args) {
      let problem = '';
      for (const deadline = Date.now() + WAIT_MS; Date.now() < deadline; await sleep(25)) {
        // It fails while another page loads.
        const value = await page.eval(run, ...args).catch(error => { problem = error.message; });
        if (value) return value;
      }
      const text = await page.eval(() => `${location.href}\n${document.body.innerText}`).catch(() => '');
      assert.fail(`Waited too long for ${run} with ${JSON.stringify(args)}\n${problem}\nConsole: ${errors.join('\n')}\nPage: ${text}`);
    },
    shown: (...targets) => page.until(names => names.every(testing.find), targets),
    hidden: (...targets) => page.until(names => !names.some(testing.find), targets),
    // Waits until an element shows a text.
    see: (text, selector = 'body') => page.until((wanted, scope) => [...document.querySelectorAll(scope)]
      .some(element => element.innerText.replace(/\s+/g, ' ').includes(wanted)), text, selector),
    get: (target, property) => page.eval((name, key) => testing.findAll(name)[0][key], target, property),
    values: selector => page.eval(name => [...document.querySelectorAll(name)].map(input => input.value), selector),
    requests: part => page.eval(wanted => testing.requests.filter(({ url }) => url.includes(wanted)), part),
    // Everything a screen reader finds: [{ role, name }].
    async accessibility() {
      const { nodes } = await call('Accessibility.getFullAXTree');
      return nodes.filter(node => !node.ignored).map(({ role, name }) => ({ role: role?.value, name: name?.value?.trim() || '' }));
    },

    // Real mouse clicks, each once the control is there, enabled, not covered and not moving.
    async click(...targets) {
      for (const target of targets) {
        const point = await page.until(async name => {
          const before = testing.aim(testing.find(name));
          await new Promise(requestAnimationFrame);
          const now = testing.aim(testing.find(name));
          return before && now && before.x === now.x && before.y === now.y && now;
        }, target);
        const mouse = (type, button) => call('Input.dispatchMouseEvent', { type, ...point, button, clickCount: 1 });
        await Promise.all([mouse('mouseMoved', 'none'), mouse('mousePressed', 'left'), mouse('mouseReleased', 'left')]);
      }
    },
    async key(key, types = ['keyDown', 'keyUp']) {
      for (const type of types) await call('Input.dispatchKeyEvent', { type, key, windowsVirtualKeyCode: KEY_CODES[key] });
    },
    // Replaces the texts of fields and leaves them: { target: text }.
    async fill(texts) {
      for (const [target, text] of Object.entries(texts)) {
        await page.click(target);
        await page.eval(name => testing.find(name).select(), target);
        await (text ? call('Input.insertText', { text }) : page.key('Delete'));
        await page.eval(() => document.activeElement.blur());
      }
    },
    choose: (target, option) => page.until((name, value) => {
      const select = testing.find(name);
      if (!select) return false;
      select.value = value;
      return select.dispatchEvent(new Event('change', { bubbles: true }));
    }, target, option),
    // Clicks and waits for the downloaded file: { suggestedFilename, path }.
    async download(target) {
      const count = downloads.length;
      await page.click(target);
      for (const deadline = Date.now() + WAIT_MS; !downloads[count]?.path; await sleep(25)) assert.ok(Date.now() < deadline, 'nothing was downloaded');
      return downloads[count];
    },
    // Loads the mock playlist on the create page.
    async loadPlaylist(query = '') {
      await page.open(`/create/?new=1${query}`);
      await page.fill({ '#playlist-url': PLAYLIST_URL });
      await page.click('#generate');
      await page.shown('#song-list');
    },
    screenshot: async file => writeFileSync(file, Buffer.from((await call('Page.captureScreenshot')).data, 'base64')),
    async close() {
      listeners.delete(onEvent);
      await send('Target.disposeBrowserContext', { browserContextId });
    }
  };
  await Promise.all([
    ...['Page', 'Runtime', 'Log', 'Network'].map(domain => call(`${domain}.enable`)),
    call('Fetch.enable', { patterns: [{ urlPattern: 'https://*' }] }),
    call('Emulation.setUserAgentOverride', { userAgent: userAgent || chromeAgent.replace('Headless', ''), acceptLanguage: language }),
    call('Emulation.setFocusEmulationEnabled', { enabled: true }),
    call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installInPage})()` }),
    send('Browser.setDownloadBehavior', { behavior: 'allowAndName', browserContextId, downloadPath: profile, eventsEnabled: true }),
    page.viewport(1280, 900)
  ]);
  return page;
}

// ---------- Tests ----------

const tests = [];
// run(page) gets a new page. options: { language, userAgent, todo }.
export const test = (name, run, options = {}) => tests.push({ name, run, options });

export function runTests() {
  suite('Chrono', { concurrency: Math.min(10, 2 * availableParallelism()) }, () => tests.forEach(({ name, run, options }) => {
    nodeTest(name, { timeout: 60_000, ...options }, async () => {
      const page = await newPage(options);
      try {
        await run(page);
        page.checkErrors();
      } catch (error) {
        const folder = process.env.CHRONO_SCREENSHOTS;
        if (folder) {
          mkdirSync(folder, { recursive: true });
          await page.screenshot(join(folder, `${name.replace(/\W+/g, '-')}.png`)).catch(() => {});
        }
        throw error;
      } finally {
        await page.close();
      }
    });
  }));
  after(async () => {
    await stop();
    socket.close();
    deleteProfile();
  });
}
