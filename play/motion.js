// The optional motion gate of the play page: music waits until the phone lies on its screen.

const FACE_DOWN_THRESHOLD = -0.75;
// Without any reading for this long, the sensor counts as missing.
const SENSOR_TIMEOUT_MS = 2500;

// Desktop browsers send one event without angles.
const hasAngles = event => Number.isFinite(event.beta) && Number.isFinite(event.gamma);

const isFaceDownReading = event =>
  // The z component of the screen normal; near -1 when the screen faces the floor.
  Math.cos(event.beta * Math.PI / 180) * Math.cos(event.gamma * Math.PI / 180) < FACE_DOWN_THRESHOLD;

let faceDown = false;
const trackOrientation = event => {
  if (hasAngles(event)) faceDown = isFaceDownReading(event);
};
// Keeps isFaceDown() up to date. Called again once the sensor permission is granted, because
// listeners from before get no events.
function watch() {
  window.removeEventListener('deviceorientation', trackOrientation);
  window.addEventListener('deviceorientation', trackOrientation);
}
watch();

export const isFaceDown = () => faceDown;
export const isSupported = () => typeof window.DeviceOrientationEvent !== 'undefined';

// Safari on iPhones forgets the permission on every page load, and only asks for it after a tap:
// without one, requestPermission() throws.
let granted = false;
export const needsPermission = () => !granted && typeof window.DeviceOrientationEvent?.requestPermission === 'function';
export async function requestPermission() {
  granted = await window.DeviceOrientationEvent.requestPermission() === 'granted';
  if (granted) watch();
  return granted;
}

// Resolves to true as soon as the sensor reports an orientation, false after timeoutMs.
export function hasReading(timeoutMs) {
  return new Promise(resolve => {
    const finish = available => {
      clearTimeout(timer);
      window.removeEventListener('deviceorientation', onOrientation);
      resolve(available);
    };
    const onOrientation = event => {
      if (hasAngles(event)) finish(true);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    window.addEventListener('deviceorientation', onOrientation);
  });
}

// Calls onResult(true) once the screen faces down, or onResult(false) when the sensor sends nothing.
// Returns a function that stops listening.
function listenForFaceDown(onResult) {
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    window.removeEventListener('deviceorientation', onOrientation);
    document.removeEventListener('visibilitychange', waitForReading);
  };
  const finish = result => {
    stop();
    onResult(result);
  };
  const onOrientation = event => {
    if (!hasAngles(event)) return;
    // There is a sensor, so from now on there is no time limit.
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', waitForReading);
    if (isFaceDownReading(event)) finish(true);
  };
  // Pages in the background get no readings, so only the time in front counts.
  function waitForReading() {
    clearTimeout(timer);
    if (!document.hidden) timer = setTimeout(() => finish(false), SENSOR_TIMEOUT_MS);
  }
  waitForReading();
  window.addEventListener('deviceorientation', onOrientation);
  document.addEventListener('visibilitychange', waitForReading);
  return stop;
}

// Waits until the phone is turned over and shows what to do meanwhile.
// onChange runs when the waiting starts and ends.
export function createTurnOver({ messages, onChange }) {
  let cancelWait = null;
  const cancel = () => cancelWait?.();

  // Resolves to true (turned over), false (no sensor) or null (cancelled).
  function wait() {
    cancel();
    return new Promise(resolve => {
      let stopListening = null;
      const finish = result => {
        cancelWait = null;
        stopListening?.();
        messages.clear('motion');
        onChange();
        resolve(result);
      };
      const cancelThis = () => finish(null);
      const listen = () => {
        messages.show('motion', 'play.faceDown');
        stopListening = listenForFaceDown(finish);
      };
      const askPermission = async () => {
        let problem = 'play.motionPermission';
        try {
          if (!await requestPermission()) problem = 'play.motionDenied';
        } catch {
          // Not tapped yet: the button below provides the tap.
        }
        if (cancelWait !== cancelThis) return;
        if (granted) listen();
        else messages.show('motion', problem, { action: { key: 'play.allowMotion', run: askPermission } });
      };
      cancelWait = cancelThis;
      onChange();
      if (needsPermission()) void askPermission();
      else listen();
    });
  }

  return { wait, cancel, isWaiting: () => cancelWait !== null };
}
