/** Decibels above the room's noise at which a voice starts to show, and how many more are loud. */
const VOICE_STARTS_DB = 8;
const VOICE_RANGE_DB = 36;
/** How fast the noise of the room may rise, so that a fan fades out but a sentence doesn't. */
const NOISE_RISE_DB_PER_SECOND = 2;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Tells how loud a voice is, 0 to 1, whatever the microphone and the noise of the room. */
export const createLevelReader = () => {
  let noise = -50;
  return (samples: Float32Array, seconds: number) => {
    const power = samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length;
    const loudness = 10 * Math.log10(Math.max(power, 1e-10));
    noise = clamp(Math.min(loudness, noise + NOISE_RISE_DB_PER_SECOND * seconds), -60, -38);
    return clamp((loudness - noise - VOICE_STARTS_DB) / VOICE_RANGE_DB, 0, 1);
  };
};

/**
 * Whether the microphone can be opened a second time beside the browser's recognition. On phones
 * and in Safari the recognition then stops hearing.
 */
const canShareMicrophone = () =>
  /chrome\//i.test(navigator.userAgent) &&
  !/android|mobile/i.test(navigator.userAgent) &&
  Boolean(navigator.mediaDevices && navigator.permissions) &&
  window.matchMedia('(pointer: fine)').matches;

/**
 * Measures the microphone until the returned function is called. The sound stays here: it is
 * neither kept nor sent. Calls nothing where it can't measure.
 */
export const measureMicrophone = (onLevel: (level: number) => void) => {
  let isOver = false;
  let release = () => {};

  const start = async () => {
    // It never asks: recognition has just been allowed, or nothing is measured.
    const { state } = await navigator.permissions.query({ name: 'microphone' });
    if (state !== 'granted' || isOver) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      // These would level out the loudness, and can change the sound for the whole system.
      audio: { autoGainControl: false, echoCancellation: false, noiseSuppression: false },
    });
    const freeMicrophone = () => stream.getTracks().forEach((track) => track.stop());
    if (isOver) return freeMicrophone();
    release = freeMicrophone;
    const context = new AudioContext();
    let frame = 0;
    release = () => {
      cancelAnimationFrame(frame);
      freeMicrophone();
      void context.close();
    };

    const analyser = context.createAnalyser();
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const readLevel = createLevelReader();
    let last = performance.now();
    const measure = (now: number) => {
      analyser.getFloatTimeDomainData(samples);
      onLevel(readLevel(samples, (now - last) / 1000));
      last = now;
      frame = requestAnimationFrame(measure);
    };
    frame = requestAnimationFrame(measure);
  };

  if (canShareMicrophone()) {
    start().catch((error) => {
      console.warn('The microphone could not be measured:', error);
      release();
    });
  }
  return () => {
    if (isOver) return;
    isOver = true;
    release();
  };
};
