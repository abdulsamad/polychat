import type { SpeechProblem } from '../types';
import worklet from './microphone-worklet.js?raw';

interface MicrophoneOptions {
  /** Pieces of 40 ms, 16,000 samples a second. */
  onSamples: (samples: Float32Array<ArrayBuffer>) => void;
  /** Called once, when it really hears. One that gives no sound at all may be opened again first. */
  onLive: () => void;
  /** It couldn't be opened. */
  onProblem: (problem: SpeechProblem) => void;
  /** It was unplugged, or the system took it back. */
  onEnd: () => void;
}

const problems: Record<string, SpeechProblem> = {
  NotAllowedError: 'blocked',
  NotFoundError: 'no-microphone',
  NotReadableError: 'no-microphone',
};

/** Without the browser's own processing, as TinyASR's demo records. In noise it heard far better. */
const RAW: MediaTrackConstraints = {
  autoGainControl: false,
  echoCancellation: false,
  noiseSuppression: false,
};
/** Some microphones give no sound at all this way: after 2 seconds without any, it is opened again. */
const NO_SOUND_SAMPLES = 32_000;
const NO_SOUND_LEVEL = 1e-4;

/** Opens the microphone, until the returned function is called. Call it from a press. */
export const openMicrophone = ({ onSamples, onLive, onProblem, onEnd }: MicrophoneOptions) => {
  let isClosed = false;
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  const close = () => {
    isClosed = true;
    stream?.getTracks().forEach((track) => track.stop());
    stream = undefined;
    void context?.close();
    context = undefined;
  };

  const fail = (error: DOMException) => {
    if (isClosed) return;
    console.error('The microphone could not be opened:', error);
    close();
    onProblem(problems[error?.name] ?? 'failed');
  };

  const listenTo = async (
    audio: AudioContext,
    node: AudioNode,
    sound: MediaTrackConstraints | true
  ) => {
    const opened = await navigator.mediaDevices.getUserMedia({ audio: sound });
    if (isClosed) return opened.getTracks().forEach((track) => track.stop());
    stream = opened;
    opened.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (!isClosed) onEnd();
    });
    audio.createMediaStreamSource(opened).connect(node);
  };

  const open = async () => {
    // Before anything is waited for: Safari lets only a press start one.
    const audio = new AudioContext();
    context = audio;
    const address = URL.createObjectURL(new Blob([worklet], { type: 'text/javascript' }));
    try {
      await audio.audioWorklet.addModule(address);
    } finally {
      URL.revokeObjectURL(address);
    }
    if (isClosed) return;
    const node = new AudioWorkletNode(audio, 'microphone', {
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    let silentSamples = 0;
    let isLive = false;
    const goLive = () => {
      if (isLive || isClosed) return;
      isLive = true;
      onLive();
    };
    node.port.onmessage = ({ data }: MessageEvent<Float32Array<ArrayBuffer>>) => {
      if (isClosed) return;
      if (data.some((sample) => Math.abs(sample) > NO_SOUND_LEVEL)) {
        silentSamples = Infinity;
        goLive();
      }
      silentSamples += data.length;
      onSamples(data);
      if (silentSamples < NO_SOUND_SAMPLES || silentSamples === Infinity) return;
      silentSamples = Infinity;
      stream?.getTracks().forEach((track) => track.stop());
      listenTo(audio, node, true).then(goLive).catch(fail);
    };
    await listenTo(audio, node, RAW);
    if (isClosed) return;
    if (audio.state === 'suspended') await audio.resume();
  };

  open().catch(fail);
  return close;
};
