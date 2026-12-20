// Short error sound for the play page, for when nobody can see the screen.
// Browsers only allow sound after the page was tapped once, so it stays silent before that.
"use strict";

(function () {
  // [frequency in Hz, start in seconds], two falling beeps.
  const BEEPS = [[440, 0], [294, 0.22]];
  const BEEP_SECONDS = 0.18;
  const VOLUME = 0.25;

  let context = null;

  function unlock() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    try {
      context ||= new AudioContext();
      if (context.state !== 'running') context.resume().catch(() => {});
    } catch (error) {
      console.error('Could not prepare the error sound.', error);
    }
  }

  // Resolves true when the sound was played.
  async function play() {
    if (!context) return false;
    try {
      // resume() never settles when the browser still waits for a tap.
      if (context.state !== 'running') {
        await Promise.race([context.resume(), new Promise(resolve => setTimeout(resolve, 500))]);
      }
      if (context.state !== 'running') return false;
      for (const [frequency, start] of BEEPS) {
        const from = context.currentTime + start;
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = 'square';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(VOLUME, from);
        gain.gain.linearRampToValueAtTime(0, from + BEEP_SECONDS);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(from);
        oscillator.stop(from + BEEP_SECONDS);
      }
      return true;
    } catch (error) {
      console.error('Could not play the error sound.', error);
      return false;
    }
  }

  ['touchend', 'click', 'keydown'].forEach(type => {
    document.addEventListener(type, unlock, { capture: true, passive: true });
  });

  window.chronoErrorSound = { play };
})();
