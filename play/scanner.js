// Camera QR scanner for the play page.
// Uses the native BarcodeDetector when available and falls back to jsQR.

import { delay } from '../js/dom.js';

const SCAN_SIZE = 480;
const SCAN_INTERVAL_MS = 60;
// jsQR looks at the whole viewfinder and, every other time, only at its middle. There a code has more
// pixels, so it is read from further away, where phone cameras can still focus.
const MIDDLE_CROP = 0.65;
// iPhones change the picture size shortly after the camera starts. The preview stays
// covered until the size has been the same for this long, but never longer than the limit.
const STABLE_PICTURE_MS = 500;
const STABLE_PICTURE_LIMIT_MS = 2000;
const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
// Translation keys, for onError.
const DECODER_ERROR = 'scanner.decoderError';
const CAMERA_ERROR = 'scanner.cameraError';
const CAMERA_BLOCKED = 'scanner.cameraBlocked';
const CAMERA_CONSTRAINTS = {
  video: {
    facingMode: { ideal: 'environment' },
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30, max: 30 }
  },
  audio: false
};

let jsQrPromise = null;

function loadJsQr() {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  if (!jsQrPromise) {
    jsQrPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = JSQR_URL;
      script.addEventListener('load', () => resolve(window.jsQR));
      script.addEventListener('error', () => {
        jsQrPromise = null;
        script.remove();
        reject(new Error(DECODER_ERROR));
      });
      document.head.append(script);
    });
  }
  return jsQrPromise;
}

function createNativeDetector() {
  try {
    if (typeof window.BarcodeDetector === 'function') {
      return new window.BarcodeDetector({ formats: ['qr_code'] });
    }
  } catch {}
  return null;
}

const stopTracks = stream => stream.getTracks().forEach(track => track.stop());

// Asks cameras that can do it, mostly on Android, to keep refocusing. Scanning works without.
function keepFocusing(stream) {
  const [track] = stream.getVideoTracks();
  if (track?.getCapabilities?.().focusMode?.includes('continuous')) {
    track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
  }
}

// A blocked camera is not asked for again by the browser, only its settings can change that. Not every
// browser can tell.
const isBlocked = () => navigator.permissions?.query({ name: 'camera' })
  .then(({ state }) => state === 'denied', () => false) ?? Promise.resolve(false);

// Resolves once the video shows frames of a size that no longer changes.
async function pictureSettled(video) {
  const started = performance.now();
  let size = '';
  let since = started;
  for (;;) {
    const now = performance.now();
    const current = video.readyState >= video.HAVE_CURRENT_DATA ? `${video.videoWidth}x${video.videoHeight}` : '';
    if (current !== size) {
      size = current;
      since = now;
    }
    if ((size && now - since >= STABLE_PICTURE_MS) || now - started >= STABLE_PICTURE_LIMIT_MS) return;
    await delay(50);
  }
}

// onCode(text) is called for every decoded QR code while the scanner runs.
// onError(key) receives the translation key of the problem when scanning fails. The camera is off then.
// onReady(): the camera runs.
export function createScanner({ video, canvas, onCode, onError, onReady }) {
  const viewfinder = video.parentElement;
  let stream = null;
  // Bumped on every start and stop, so work from an older run can tell it is stale.
  let runId = 0;
  // The last start did not work.
  let hasFailed = false;

  function stop() {
    runId += 1;
    hasFailed = false;
    viewfinder.classList.remove('is-ready');
    if (stream) {
      stopTracks(stream);
      stream = null;
    }
    video.srcObject = null;
  }

  // Resolves true when the camera runs, false when it failed or a newer start/stop took over.
  async function start() {
    stop();
    const id = runId;
    try {
      const nativeDetector = createNativeDetector();
      const [camera, decoder] = await Promise.allSettled([
        navigator.mediaDevices.getUserMedia(CAMERA_CONSTRAINTS),
        nativeDetector || loadJsQr()
      ]);
      if (id !== runId) {
        if (camera.status === 'fulfilled') stopTracks(camera.value);
        return false;
      }
      if (camera.status === 'rejected') {
        const blocked = await isBlocked();
        if (id !== runId) return false;
        throw new Error(blocked ? CAMERA_BLOCKED : CAMERA_ERROR);
      }
      stream = camera.value;
      // The browser can take the camera away while it runs, for example when the permission ends.
      stream.getVideoTracks()[0]?.addEventListener('ended', () => {
        if (id === runId && !document.hidden) void start();
      });
      keepFocusing(stream);
      if (decoder.status === 'rejected') throw decoder.reason;

      const activeStream = stream;
      video.srcObject = activeStream;
      await video.play();
      if (id !== runId) return false;
      void pictureSettled(video).then(() => {
        if (id === runId) viewfinder.classList.add('is-ready');
      });
      const state = { id, native: Boolean(nativeDetector), decoder: decoder.value, lastScan: 0, middle: false };
      requestAnimationFrame(() => tick(state));
      onReady();
      return true;
    } catch (error) {
      if (id !== runId) return false;
      stop();
      hasFailed = true;
      const known = [DECODER_ERROR, CAMERA_BLOCKED];
      onError(known.includes(error.message) ? error.message : CAMERA_ERROR);
      return false;
    }
  }

  function decodeWithJsQr(decode, part) {
    if (canvas.width !== SCAN_SIZE || canvas.height !== SCAN_SIZE) {
      canvas.width = SCAN_SIZE;
      canvas.height = SCAN_SIZE;
    }
    const context = canvas.getContext('2d', { willReadFrequently: true });
    // Decode a centered square of the video: all the viewfinder shows (part 1), or its middle.
    const cropSize = Math.min(video.videoWidth, video.videoHeight) * part;
    const left = (video.videoWidth - cropSize) / 2;
    const top = (video.videoHeight - cropSize) / 2;
    context.drawImage(video, left, top, cropSize, cropSize, 0, 0, SCAN_SIZE, SCAN_SIZE);
    const image = context.getImageData(0, 0, SCAN_SIZE, SCAN_SIZE);
    return decode(image.data, SCAN_SIZE, SCAN_SIZE, { inversionAttempts: 'dontInvert' })?.data;
  }

  async function decodeFrame(state) {
    if (state.native) {
      try {
        const codes = await state.decoder.detect(video);
        return codes[0]?.rawValue;
      } catch {
        // The native detector can fail at runtime; switch to jsQR for the rest of this run.
        state.native = false;
        state.decoder = await loadJsQr();
        if (state.id !== runId) return undefined;
      }
    }
    state.middle = !state.middle;
    return decodeWithJsQr(state.decoder, state.middle ? MIDDLE_CROP : 1);
  }

  async function tick(state) {
    if (state.id !== runId) return;
    const now = performance.now();
    if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth &&
        now - state.lastScan >= SCAN_INTERVAL_MS) {
      state.lastScan = now;
      let data;
      try {
        data = await decodeFrame(state);
      } catch (error) {
        if (state.id !== runId) return;
        if (error.message === DECODER_ERROR) {
          stop();
          hasFailed = true;
          onError(DECODER_ERROR);
          return;
        }
        console.error('Could not decode the camera frame.', error);
      }
      if (state.id !== runId) return;
      if (data) onCode(data);
      if (state.id !== runId) return;
    }
    requestAnimationFrame(() => tick(state));
  }

  // iPhones can end or freeze the camera while the page is in the background.
  // A camera that failed is tried again too: it may have been allowed meanwhile.
  function revive() {
    if (hasFailed) void start();
    if (!stream) return;
    const [track] = stream.getVideoTracks();
    if (track?.readyState !== 'live' || video.paused) void start();
  }

  return { start, stop, revive, isRunning: () => stream !== null };
}
