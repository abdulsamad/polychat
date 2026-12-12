import {
  analyzeAudioSamples,
  evaluateTechnicalChecks,
  type MovieTakeChecks,
  type MovieTakeSettings,
} from 'utils';

/*
 * Free, local checks of a finished take. Frames come from a <video> element drawn to a canvas,
 * audio from Web Audio. Nothing here calls a model or leaves the device.
 */

const waitFor = (target: HTMLMediaElement, event: string, timeoutMs = 10000) =>
  new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanUp();
      reject(new Error(`The video did not respond (${event}).`));
    }, timeoutMs);
    const onEvent = () => {
      cleanUp();
      resolve();
    };
    const onError = () => {
      cleanUp();
      reject(new Error('The video could not be read.'));
    };
    const cleanUp = () => {
      clearTimeout(timeout);
      target.removeEventListener(event, onEvent);
      target.removeEventListener('error', onError);
    };
    target.addEventListener(event, onEvent, { once: true });
    target.addEventListener('error', onError, { once: true });
  });

const seek = async (video: HTMLVideoElement, time: number) => {
  if (Math.abs(video.currentTime - time) < 0.001 && video.readyState >= 2) return;
  const done = waitFor(video, 'seeked');
  video.currentTime = time;
  await done;
};

/** Duration of a loaded video. Recorded WebM files report Infinity until seeked to the end. */
const resolveDuration = async (video: HTMLVideoElement) => {
  if (Number.isFinite(video.duration) && video.duration > 0) return video.duration;
  const changed = waitFor(video, 'durationchange', 5000).catch(() => undefined);
  video.currentTime = Number.MAX_SAFE_INTEGER;
  await changed;
  await seek(video, 0).catch(() => undefined);
  return Number.isFinite(video.duration) ? video.duration : 0;
};

const canvasToBlob = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('A frame could not be saved.'))),
      'image/jpeg',
      quality
    )
  );

const drawFrame = (video: HTMLVideoElement, maxEdge: number) => {
  const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is not available.');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
};

const decodeAudio = async (blob: Blob) => {
  const AudioContextClass = window.OfflineAudioContext;
  if (!AudioContextClass) return null;
  try {
    const context = new AudioContextClass(1, 1, 44100);
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    return buffer.length > 0 && buffer.numberOfChannels > 0 ? buffer : null;
  } catch {
    // A clip without an audio track cannot be decoded.
    return null;
  }
};

export interface MovieTakeAnalysis {
  firstFrame: Blob;
  lastFrame: Blob;
  contactSheet: Blob;
  frameSize: { width: number; height: number };
  checks: MovieTakeChecks;
}

const CONTACT_SHEET_FRAMES = 10;

/** Frames, a contact sheet and the free checks for one finished video take. */
export const analyzeTakeMedia = async (
  blob: Blob,
  requested: Pick<MovieTakeSettings, 'durationSec' | 'resolution' | 'aspectRatio'>
): Promise<MovieTakeAnalysis> => {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  try {
    await waitFor(video, 'loadeddata', 15000);
    const durationSec = await resolveDuration(video);
    const width = video.videoWidth;
    const height = video.videoHeight;

    await seek(video, 0);
    const first = drawFrame(video, 1280);
    const firstFrame = await canvasToBlob(first, 0.9);
    await seek(video, Math.max(0, durationSec - 1 / 24));
    const lastFrame = await canvasToBlob(drawFrame(video, 1280), 0.9);

    const columns = 5;
    const rows = Math.ceil(CONTACT_SHEET_FRAMES / columns);
    const cellWidth = 192;
    const cellHeight = Math.max(1, Math.round((cellWidth * height) / Math.max(1, width)));
    const sheet = document.createElement('canvas');
    sheet.width = cellWidth * columns;
    sheet.height = cellHeight * rows;
    const sheetContext = sheet.getContext('2d');
    if (!sheetContext) throw new Error('Canvas is not available.');
    sheetContext.fillStyle = '#000';
    sheetContext.fillRect(0, 0, sheet.width, sheet.height);
    for (let index = 0; index < CONTACT_SHEET_FRAMES; index++) {
      await seek(
        video,
        Math.min(durationSec, ((index + 0.5) / CONTACT_SHEET_FRAMES) * durationSec)
      );
      sheetContext.drawImage(
        video,
        (index % columns) * cellWidth,
        Math.floor(index / columns) * cellHeight,
        cellWidth,
        cellHeight
      );
    }
    const contactSheet = await canvasToBlob(sheet, 0.8);

    const audioBuffer = await decodeAudio(blob);
    const audio = audioBuffer
      ? analyzeAudioSamples(
          Array.from({ length: audioBuffer.numberOfChannels }, (_, channel) =>
            audioBuffer.getChannelData(channel)
          ),
          audioBuffer.sampleRate
        )
      : undefined;

    return {
      firstFrame,
      lastFrame,
      contactSheet,
      frameSize: { width: first.width, height: first.height },
      checks: {
        technical: evaluateTechnicalChecks(requested, {
          durationSec,
          width,
          height,
          hasAudio: Boolean(audioBuffer),
        }),
        ...(audio ? { audio } : {}),
      },
    };
  } finally {
    URL.revokeObjectURL(url);
    video.removeAttribute('src');
    video.load();
  }
};
