// "Bok, bok, ba-GAWK", made on the spot so there's no sound file to download.
// Each note is [start, length, pitch at the start, pitch at the end].
const NOTES: [number, number, number, number][] = [
  [0, 0.07, 520, 380],
  [0.15, 0.07, 540, 390],
  [0.3, 0.06, 560, 430],
  [0.38, 0.26, 620, 980],
];

let voicebox: AudioContext | null = null;

// Call this from a tap if a cluck may come after it. Browsers only let sound start from a tap, and so
// should we.
export const clearThroat = () => {
  try {
    voicebox ??= new AudioContext();
    if (voicebox.state === 'suspended') voicebox.resume().catch(() => {});
  } catch { /* no sound here: she still flaps */ }
};

export const cluck = () => {
  clearThroat();
  if (!voicebox) return;
  try {
    for (const [start, length, from, to] of NOTES) {
      const at = voicebox.currentTime + start;
      const voice = voicebox.createOscillator();
      const throat = voicebox.createBiquadFilter();
      const volume = voicebox.createGain();
      voice.type = 'sawtooth';
      voice.frequency.setValueAtTime(from, at);
      voice.frequency.exponentialRampToValueAtTime(to, at + length);
      throat.type = 'bandpass';
      throat.frequency.value = 1300;
      throat.Q.value = 2;
      volume.gain.setValueAtTime(0.0001, at);
      volume.gain.exponentialRampToValueAtTime(0.12, at + 0.015);
      volume.gain.exponentialRampToValueAtTime(0.0001, at + length);
      voice.connect(throat).connect(volume).connect(voicebox.destination);
      voice.start(at);
      voice.stop(at + length);
    }
  } catch { /* she still flaps */ }
};
