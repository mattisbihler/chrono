// Device orientation helpers for the optional face-down motion gate on the play page.
"use strict";

(function () {
  const FACE_DOWN_THRESHOLD = -0.75;
  const hasAngles = event => Number.isFinite(event.beta) && Number.isFinite(event.gamma);

  const isFaceDownReading = event =>
    // The z component of the screen normal; near -1 when the screen faces the floor.
    Math.cos(event.beta * Math.PI / 180) * Math.cos(event.gamma * Math.PI / 180) < FACE_DOWN_THRESHOLD;

  let faceDown = false;
  const trackOrientation = event => {
    if (hasAngles(event)) faceDown = isFaceDownReading(event);
  };
  // Keeps isFaceDown() up to date. Called again once the sensor permission is granted.
  function watch() {
    window.removeEventListener('deviceorientation', trackOrientation);
    window.addEventListener('deviceorientation', trackOrientation);
  }

  // Resolves true as soon as the sensor reports an orientation, false after timeoutMs.
  function hasReading(timeoutMs) {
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

  // Waits until the screen faces down. The promise resolves true when it does, false when
  // the sensor sends no reading within sensorTimeoutMs, and null when cancel() is called.
  function waitForFaceDown(sensorTimeoutMs) {
    let cancel;
    const promise = new Promise(resolve => {
      let hasSensorReading = false;
      const finish = result => {
        clearTimeout(timer);
        window.removeEventListener('deviceorientation', onOrientation);
        resolve(result);
      };
      const onOrientation = event => {
        if (!hasAngles(event)) return;
        hasSensorReading = true;
        if (isFaceDownReading(event)) finish(true);
      };
      const timer = setTimeout(() => {
        if (!hasSensorReading) finish(false);
      }, sensorTimeoutMs);
      cancel = () => finish(null);
      window.addEventListener('deviceorientation', onOrientation);
    });
    return { promise, cancel };
  }

  async function requestPermission() {
    const result = await window.DeviceOrientationEvent.requestPermission();
    if (result === 'granted') watch();
    return result;
  }

  watch();

  window.chronoMotion = {
    isSupported: () => typeof window.DeviceOrientationEvent !== 'undefined',
    needsPermission: () => typeof window.DeviceOrientationEvent?.requestPermission === 'function',
    requestPermission,
    isFaceDown: () => faceDown,
    hasReading,
    waitForFaceDown
  };
})();
