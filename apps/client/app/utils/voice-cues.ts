/** In Hz, one after the other: rising when the microphone goes on, falling when it goes off. */
const NOTES = { on: [659, 988], off: [784, 523] } as const;
const NOTE_SECONDS = 0.09;
const LOUDNESS = 0.12;
/** A tone that comes later than this says something that is no longer so. */
const LATE_MS = 500;
/** In ms. A failure is felt as two. */
const VIBRATIONS = { on: 20, off: 20, failed: [40, 70, 40] };

let context: AudioContext | undefined;
let playing = 0;

const vibrate = (cue: keyof typeof VIBRATIONS) => {
  // iPhones have no such thing.
  navigator.vibrate?.(VIBRATIONS[cue]);
};

/** Lets the sound output go, unless a tone still plays. */
export const restVoiceCues = () => {
  if (!playing) void context?.suspend().catch(() => undefined);
};

const play = async (notes: readonly number[]) => {
  if (!context) return;
  const sound = context;
  const askedAt = performance.now();
  playing += 1;
  try {
    await sound.resume();
    if (performance.now() - askedAt > LATE_MS) return;
    const start = sound.currentTime + 0.01;
    const ended = notes.map((frequency, index) => {
      const at = start + index * NOTE_SECONDS;
      const tone = new OscillatorNode(sound, { frequency });
      const volume = new GainNode(sound, { gain: 0 });
      // Faded, as a tone that starts or ends at once clicks.
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(LOUDNESS, at + 0.015);
      volume.gain.linearRampToValueAtTime(0, at + NOTE_SECONDS);
      tone.connect(volume).connect(sound.destination);
      tone.start(at);
      tone.stop(at + NOTE_SECONDS);
      return new Promise((resolve) => (tone.onended = resolve));
    });
    await Promise.all(ended);
  } finally {
    playing -= 1;
    restVoiceCues();
  }
};

/** Call it from a press: Safari lets nothing else start a sound, and the tones come later. */
export const prepareVoiceCues = () => {
  try {
    context ??= new AudioContext();
    void context.resume().catch(() => undefined);
  } catch {
    // Voice input works without.
  }
};

/** Tells by ear and by hand that the microphone went on or off, for whoever isn't looking. */
export const cueMicrophone = (isOn: boolean) => {
  const cue = isOn ? 'on' : 'off';
  vibrate(cue);
  play(NOTES[cue]).catch((error) => console.warn('The microphone tone did not play:', error));
};

export const cueVoiceFailed = () => vibrate('failed');
