// Keeps the screen on while music plays. The page plays the music itself, and a phone that locks itself
// can stop it. Best effort: not every browser can do this.

let wanted = false;
let lock = null;
let request = null;

async function update() {
  if (!wanted) {
    void lock?.release();
    lock = null;
    return;
  }
  // The browser takes the lock away whenever the page is hidden.
  if ((lock && !lock.released) || request || document.hidden || !navigator.wakeLock) return;
  request = navigator.wakeLock.request('screen');
  try {
    lock = await request;
  } catch (error) {
    console.info('The screen can not be kept on.', error);
    return;
  } finally {
    request = null;
  }
  if (!wanted) void update();
}

export function keepScreenOn(value) {
  wanted = value;
  void update();
}

export const renewScreenLock = () => void update();
