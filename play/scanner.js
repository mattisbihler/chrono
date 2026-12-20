// Camera QR scanner for the play page.
// Uses the native BarcodeDetector when available and falls back to jsQR.
"use strict";

(function () {
  const SCAN_SIZE = 480;
  const SCAN_INTERVAL_MS = 100;
  // iPhones change the picture size shortly after the camera starts. The preview stays
  // covered until the size has been the same for this long, but never longer than the limit.
  const STABLE_PICTURE_MS = 300;
  const STABLE_PICTURE_LIMIT_MS = 2000;
  const JSQR_URL = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
  const DECODER_ERROR = 'QR scanner failed to load.';
  const CAMERA_ERROR = 'Camera access is unavailable.';
  const CAMERA_CONSTRAINTS = {
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30, max: 30 }
    },
    audio: false
  };

  let jsQrPromise = null;

  // The error constants above are internal; the user sees them in the page language.
  const userMessage = error => window.chronoI18n.t(error === DECODER_ERROR ? 'scanner.decoderError' : 'scanner.cameraError');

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

  // Resolves once the video shows frames of a size that no longer changes.
  function pictureSettled(video) {
    return new Promise(resolve => {
      const started = performance.now();
      let size = '';
      let since = started;
      const check = () => {
        const now = performance.now();
        const current = video.readyState >= video.HAVE_CURRENT_DATA ? `${video.videoWidth}x${video.videoHeight}` : '';
        if (current !== size) {
          size = current;
          since = now;
        }
        if ((size && now - since >= STABLE_PICTURE_MS) || now - started >= STABLE_PICTURE_LIMIT_MS) resolve();
        else requestAnimationFrame(check);
      };
      check();
    });
  }

  // onCode(text) is called for every decoded QR code while the scanner runs.
  // onError(message) receives a short user-facing message when scanning fails.
  function create({ video, canvas, onCode, onError }) {
    const viewfinder = video.parentElement;
    let stream = null;
    // Bumped on every start and stop, so work from an older run can tell it is stale.
    let runId = 0;

    function stop() {
      runId += 1;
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
        if (camera.status === 'rejected') throw new Error(CAMERA_ERROR);
        stream = camera.value;
        if (decoder.status === 'rejected') throw decoder.reason;

        const activeStream = stream;
        video.srcObject = activeStream;
        await video.play();
        if (id !== runId) return false;
        void pictureSettled(video).then(() => {
          if (id === runId) viewfinder.classList.add('is-ready');
        });
        const state = { id, native: Boolean(nativeDetector), decoder: decoder.value, lastScan: 0 };
        requestAnimationFrame(() => tick(state));
        return true;
      } catch (error) {
        if (id !== runId) return false;
        stop();
        onError(userMessage(error.message === DECODER_ERROR ? DECODER_ERROR : CAMERA_ERROR));
        return false;
      }
    }

    function decodeWithJsQr(decode) {
      if (canvas.width !== SCAN_SIZE || canvas.height !== SCAN_SIZE) {
        canvas.width = SCAN_SIZE;
        canvas.height = SCAN_SIZE;
      }
      const context = canvas.getContext('2d', { willReadFrequently: true });
      // Decode the centered square of the video, which is what the viewfinder shows.
      const cropSize = Math.min(video.videoWidth, video.videoHeight);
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
      return decodeWithJsQr(state.decoder);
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
            onError(userMessage(DECODER_ERROR));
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

    return { start, stop, isRunning: () => stream !== null };
  }

  window.chronoScanner = { create };
})();
