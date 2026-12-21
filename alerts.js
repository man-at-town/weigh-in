// Tells the person on the scale, by sound and vibration, that they can step off.
let audio = null;
let lock = null;

// Call from a tap: browsers only allow sound after one.
export function prepareAlerts() {
  // Lets an iPhone beep while its silent switch is on. It cannot vibrate from a web page.
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* Not essential. */ }
  audio ??= window.AudioContext ? new AudioContext() : null;
  audio?.resume();
}

function beep(at, pitch, length) {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.frequency.value = pitch;
  volume.gain.setValueAtTime(0, at);
  volume.gain.linearRampToValueAtTime(0.6, at + 0.01);
  volume.gain.setValueAtTime(0.6, at + length - 0.03);
  volume.gain.linearRampToValueAtTime(0, at + length);
  tone.connect(volume).connect(audio.destination);
  tone.start(at);
  tone.stop(at + length);
}

// Two rising beeps when everything arrived, one low beep when something is missing.
export function alertDone(complete) {
  navigator.vibrate?.(complete ? [200, 100, 400] : 600);
  if (!audio) return;
  audio.resume();
  const now = audio.currentTime + 0.02;
  if (complete) { beep(now, 880, 0.16); beep(now + 0.22, 1320, 0.35); } else beep(now, 440, 0.5);
}

// Keeps the screen on during a weigh-in, because a sleeping page gets no packets.
export async function keepAwake(on) {
  try {
    // Bluefy has its own switch: false stops the screen from dimming.
    await navigator.bluetooth?.setScreenDimEnabled?.(!on);
  } catch { /* Not essential. */ }
  try {
    if (on) lock = await navigator.wakeLock?.request('screen');
    else { await lock?.release(); lock = null; }
  } catch { /* Not essential. */ }
}
